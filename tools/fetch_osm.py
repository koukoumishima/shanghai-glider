#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
fetch_osm.py  —  Step 2-A / Phase 1 : OSM タグ付きデータの取得・変換

Phase 0(calibrate.py v3)で確定した投影:
    X = (lon - LON0) * S * cos(LAT0)
    Z = SGNZ * (lat - LAT0) * S          (回転なし / 純 WGS84)
を用いて、Overpass から建物(building / building:part)・道路・公園緑地を取得し、
既存を壊さない別ファイルへ変換出力する。

出力(既存の buildings*.json / roads*.json / river.json はそのまま残す):
    buildings_osm.json  … [{osm_id,type,p,h,min_h,levels,min_level,name,name_en,
                            colour,material,roof:{shape,colour,material,height,
                            orientation,direction},part(bool),hasParts(bool),
                            relation(bool)}...]
    roads_osm.json      … [{osm_id,pts,highway,name,lanes,bridge}...]
    parks_osm.json      … [{osm_id,p,kind,name}...]
    raw_osm.json        … Overpass 生レスポンス(.gitignore 済み。--raw で再変換可)

運用:
    python tools/fetch_osm.py --save-raw raw_osm.json      # 取得＋保存＋変換
    python tools/fetch_osm.py --raw raw_osm.json           # 生データから再変換のみ
    python tools/fetch_osm.py --raw raw_osm.json --check-align
        → 推定投影 と (LAT0=31.235, LON0=121.5)+標準定数 の端ズレを比較出力

依存: 標準ライブラリのみ(urllib)。Python 3.9〜3.13。
Overpass: POST + 明示 User-Agent、1 クエリずつ、リトライ＋ミラー切替。
"""
import argparse
import json
import math
import os
import sys
import time
import urllib.request
import urllib.error
import urllib.parse

# ============================================================================
# 投影パラメータ(Phase 0 の推定値をデフォルト。CLI で上書き可)
# ============================================================================
# Phase 0 で確定。元スクリプトは (31.235, 121.5) + 球面定数 pi*R/180 (R=6371000)。
# --check-align で残差中央値 1.80m(最小)を確認済み。
LAT0 = 31.235
LON0 = 121.5
S = math.pi * 6371000 / 180.0  # ≈ 111194.93 (deg -> m)
SGNZ = -1

# 比較用: キリの良い原点 + 標準 deg->m 定数
ALT_LAT0 = 31.235
ALT_LON0 = 121.500
ALT_S_CANDIDATES = {
    "111320 (spherical)": 111320.0,
    "111195 (pi*R/180, R=6371000)": math.pi * 6371000 / 180.0,
}

# 取得 bbox: 既存 buildings*.json の範囲 X[-1555,1492] Z[-1154,1160] に余裕(+~200m)
# → 投影の逆変換で緯度経度 bbox を算出(下の compute_bbox)。
MARGIN_M = 200.0
EXIST_X = (-1555.2, 1492.1)
EXIST_Z = (-1154.4, 1160.5)

# ============================================================================
OVERPASS_MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]
USER_AGENT = "shanghai-glider-fetch/0.1 (https://github.com/koukoumishima/shanghai-glider)"
TIMEOUT_QL = 60
HTTP_TIMEOUT = 180
RETRIES = 3
RETRY_WAIT = 6
PAUSE_BETWEEN = 3  # クエリ間の待機(サーバ負荷に配慮)


def _root():
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


# ---- 投影 ------------------------------------------------------------------
def project(lat, lon, lat0=LAT0, lon0=LON0, s=S, sgnz=SGNZ):
    x = (lon - lon0) * s * math.cos(math.radians(lat0))
    z = sgnz * (lat - lat0) * s
    return x, z


def unproject(x, z, lat0=LAT0, lon0=LON0, s=S, sgnz=SGNZ):
    lat = lat0 + z / (sgnz * s)
    lon = lon0 + x / (s * math.cos(math.radians(lat0)))
    return lat, lon


def compute_bbox():
    """既存建物範囲 + 余白を緯度経度 bbox (s,w,n,e) に逆変換。"""
    corners = [
        (EXIST_X[0] - MARGIN_M, EXIST_Z[0] - MARGIN_M),
        (EXIST_X[1] + MARGIN_M, EXIST_Z[1] + MARGIN_M),
        (EXIST_X[0] - MARGIN_M, EXIST_Z[1] + MARGIN_M),
        (EXIST_X[1] + MARGIN_M, EXIST_Z[0] - MARGIN_M),
    ]
    lats, lons = [], []
    for x, z in corners:
        la, lo = unproject(x, z)
        lats.append(la)
        lons.append(lo)
    return (min(lats), min(lons), max(lats), max(lons))


# ---- Overpass --------------------------------------------------------------
def build_queries(bbox):
    s, w, n, e = bbox
    b = f"{s},{w},{n},{e}"
    # 重要: relation のメンバー・ジオメトリ(outer/inner/outline/part)を確実に得るため
    # `out geom;` を使う(geom はタグも含む)。`out geom tags;` だと一部 Overpass で
    # relation の members が省かれる(実際に members 空・geom 0/78 になった)ため不可。
    # さらに `>;`(recurse down)でメンバー way/node も結果集合に含め、取りこぼしを防ぐ。
    q_buildings = (
        f"[out:json][timeout:{TIMEOUT_QL}];\n"
        f"(\n"
        f"  way[\"building\"]({b});\n"
        f"  way[\"building:part\"]({b});\n"
        f"  relation[\"building\"]({b});\n"
        f"  relation[\"building:part\"]({b});\n"
        f"  relation[\"type\"=\"building\"]({b});\n"
        f");\n"
        f"out geom;\n"
        f">;\n"
        f"out geom;\n"
    )
    q_roads = (
        f"[out:json][timeout:{TIMEOUT_QL}];\n"
        f"( way[\"highway\"]({b}); );\n"
        f"out geom;\n"
    )
    q_parks = (
        f"[out:json][timeout:{TIMEOUT_QL}];\n"
        f"(\n"
        f"  way[\"leisure\"=\"park\"]({b});\n"
        f"  way[\"leisure\"=\"garden\"]({b});\n"
        f"  way[\"landuse\"=\"grass\"]({b});\n"
        f"  way[\"landuse\"=\"recreation_ground\"]({b});\n"
        f"  way[\"landuse\"=\"forest\"]({b});\n"
        f"  way[\"natural\"=\"wood\"]({b});\n"
        f"  relation[\"leisure\"=\"park\"]({b});\n"
        f");\n"
        f"out geom;\n"
        f">;\n"
        f"out geom;\n"
    )
    return {"buildings": q_buildings, "roads": q_roads, "parks": q_parks}


def fetch_one(query):
    data = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last = None
    for mirror in OVERPASS_MIRRORS:
        for attempt in range(1, RETRIES + 1):
            try:
                req = urllib.request.Request(
                    mirror, data=data,
                    headers={"User-Agent": USER_AGENT,
                             "Accept": "application/json"},
                    method="POST")
                print(f"[fetch] {mirror} (try {attempt}/{RETRIES})",
                      file=sys.stderr)
                with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as r:
                    return json.loads(r.read().decode("utf-8"))
            except Exception as ex:  # noqa: BLE001
                last = ex
                print(f"[warn] {mirror}: {ex}", file=sys.stderr)
                time.sleep(RETRY_WAIT)
    raise SystemExit(f"[error] all mirrors failed: {last}")


def fetch_all(bbox):
    """3 クエリを 1 件ずつ順に実行して 1 つの生データにまとめる。"""
    queries = build_queries(bbox)
    combined = {"bbox": bbox, "queries": {}}
    for key, q in queries.items():
        print(f"[info] Overpass 取得: {key} ...", file=sys.stderr)
        combined["queries"][key] = fetch_one(q)
        time.sleep(PAUSE_BETWEEN)
    return combined


# ---- ジオメトリ抽出 --------------------------------------------------------
def ring_xy(geometry):
    """Overpass の geometry([{lat,lon}...]) を投影して [[x,z],...] に。"""
    pts = []
    for nd in geometry:
        if nd is None or "lat" not in nd:
            continue
        x, z = project(nd["lat"], nd["lon"])
        pts.append([round(x, 1), round(z, 1)])
    return pts


def poly_centroid_latlon(geometry):
    la = sum(nd["lat"] for nd in geometry if nd and "lat" in nd)
    lo = sum(nd["lon"] for nd in geometry if nd and "lon" in nd)
    n = sum(1 for nd in geometry if nd and "lat" in nd)
    return (la / n, lo / n) if n else None


def num_or_none(v):
    if v is None:
        return None
    try:
        # "52 m" / "52m" / "52" に対応
        s = str(v).strip().lower().replace("m", "").replace("meter", "").strip()
        return float(s)
    except ValueError:
        return None


def height_from_tags(tags):
    """height(m) を優先。なければ building:levels から概算(1 層 ~3.2m)。"""
    h = num_or_none(tags.get("height"))
    if h is not None:
        return h, "height"
    lv = num_or_none(tags.get("building:levels"))
    if lv is not None:
        return round(lv * 3.2, 1), "levels"
    return None, None


# ---- 変換: 建物 ------------------------------------------------------------
def convert_buildings(osm):
    els = osm.get("elements", [])
    by_id = {(e["type"], e["id"]): e for e in els}

    out = []
    # 親候補(building) の外周ポリゴンを集め、part の重心がどの親に入るか後で判定
    building_polys = []  # (osm_id, outer_rings[list of [[x,z]...]])
    # building relation の outer/outline に使われた way は、relation 記録で表現済み
    # なので standalone building としては描画しない(重複回避)。
    consumed_outer_ways = set()

    # multipolygon の外周とみなすロール(inner は穴なので今回は描画外周に使わない)
    OUTER_ROLES = ("outer", "outline", "", None)

    def member_geometry(m):
        """メンバーのジオメトリを取得。インライン geometry が無ければ
        `>;`(recurse down)で結果に入った top-level way を ref で解決する。"""
        g = m.get("geometry")
        if g:
            return g
        if m.get("type") == "way" and m.get("ref") is not None:
            w = by_id.get(("way", m["ref"]))
            if w:
                return w.get("geometry")
        return None

    def outer_rings_of(el):
        """way: 単一リング。relation: outer/outline ロールのリング群。"""
        if el["type"] == "way":
            g = el.get("geometry")
            return [ring_xy(g)] if g else []
        rings = []
        for m in el.get("members", []):
            if m.get("type") == "way" and m.get("role") in OUTER_ROLES:
                g = member_geometry(m)
                if g:
                    r = ring_xy(g)
                    if r:
                        rings.append(r)
        return rings

    def make_record(osm_id, eltype, is_relation, is_part, rings, tags):
        h, h_src = height_from_tags(tags)
        rec = {
            "osm_id": osm_id,
            "type": eltype,
            "relation": is_relation,
            "part": bool(is_part),
            "p": rings[0],
            "rings": rings if len(rings) > 1 else None,
            "h": h if h is not None else None,
            # h_src: "height"=実測タグ由来 / "levels"=building:levels 換算由来 / None=未確定。
            # Step 2-B で階高係数を変える再変換が綺麗に効くよう由来を保持。
            "h_src": h_src,
            "min_h": num_or_none(tags.get("min_height")),
            "levels": num_or_none(tags.get("building:levels")),
            "min_level": num_or_none(tags.get("building:min_level")),
            "name": tags.get("name"),
            "name_en": tags.get("name:en"),
            "colour": tags.get("building:colour"),
            "material": tags.get("building:material"),
            "roof": {
                "shape": tags.get("roof:shape"),
                "colour": tags.get("roof:colour"),
                "material": tags.get("roof:material"),
                "height": num_or_none(tags.get("roof:height")),
                "orientation": tags.get("roof:orientation"),
                "direction": tags.get("roof:direction"),
            },
        }
        if all(v is None for v in rec["roof"].values()):
            rec["roof"] = None
        return rec

    for el in els:
        tags = el.get("tags", {}) or {}
        is_part = "building:part" in tags
        is_building = "building" in tags or tags.get("type") == "building"
        if not (is_part or is_building):
            continue
        rings = outer_rings_of(el)
        is_relation = el["type"] == "relation"

        if rings and rings[0]:
            rec = make_record(f"{el['type']}/{el['id']}", el["type"],
                              is_relation, is_part, rings, tags)
            out.append(rec)
            if is_building and not is_part:
                building_polys.append((rec["osm_id"], rings))

        # Simple-3D-Buildings / building relation のメンバー part を取り込む。
        # (part ジオメトリが relation のメンバー way 側に乗っているケース)
        if is_relation:
            for m in el.get("members", []):
                ref = m.get("ref")
                if m.get("role") in OUTER_ROLES and ref is not None:
                    consumed_outer_ways.add(f"way/{ref}")
                # メンバー way の tags は top-level 側にあることが多いので参照
                wel = by_id.get(("way", ref)) if ref is not None else None
                mtags = (m.get("tags") or (wel.get("tags") if wel else None) or {})
                mrole = m.get("role")
                is_mpart = ("building:part" in mtags) or (mrole == "part")
                if not is_mpart:
                    continue
                g = member_geometry(m)
                if not g:
                    continue
                mr = ring_xy(g)
                if len(mr) < 3:
                    continue
                prec = make_record(f"way/{ref}", "way", False, True, [mr], mtags)
                out.append(prec)

    # building relation の外周に使われた way を standalone building から除外(重複描画回避)。
    # ただし building:part の way は part として残す(part は relation 記録に含まれないため)。
    out = [r for r in out
           if not (r["osm_id"] in consumed_outer_ways and not r["part"])]

    # 重複除去: 同じ osm_id が「standalone way」と「relation メンバー」の両方で
    # 拾われることがあるため、情報量(タグ数)が多い方を残す。
    dedup = {}
    for rec in out:
        key = rec["osm_id"]
        prev = dedup.get(key)
        if prev is None:
            dedup[key] = rec
        else:
            def info(r):
                return sum(1 for k in ("h", "name", "colour", "material", "roof")
                           if r.get(k) is not None)
            if info(rec) > info(prev):
                dedup[key] = rec
    out = list(dedup.values())

    # part → 親 building 判定(part 重心が親外周内なら hasParts を立てる)
    def centroid(ring):
        sx = sz = 0.0
        for x, z in ring:
            sx += x
            sz += z
        return sx / len(ring), sz / len(ring)

    def point_in_ring(px, pz, ring):
        inside = False
        n = len(ring)
        j = n - 1
        for i in range(n):
            xi, zi = ring[i]
            xj, zj = ring[j]
            if ((zi > pz) != (zj > pz)) and \
               (px < (xj - xi) * (pz - zi) / ((zj - zi) or 1e-12) + xi):
                inside = not inside
            j = i
        return inside

    parents_with_parts = set()
    for rec in out:
        if not rec["part"]:
            continue
        cx, cz = centroid(rec["p"])
        for pid, rings in building_polys:
            if any(point_in_ring(cx, cz, r) for r in rings):
                parents_with_parts.add(pid)
                break
    for rec in out:
        if (not rec["part"]) and rec["osm_id"] in parents_with_parts:
            rec["hasParts"] = True
    return out, len(parents_with_parts)


# ---- 変換: 道路 ------------------------------------------------------------
def convert_roads(osm):
    out = []
    for el in osm.get("elements", []):
        if el.get("type") != "way":
            continue
        tags = el.get("tags", {}) or {}
        if "highway" not in tags:
            continue
        g = el.get("geometry")
        if not g:
            continue
        pts = ring_xy(g)
        if len(pts) < 2:
            continue
        out.append({
            "osm_id": f"way/{el['id']}",
            "pts": pts,
            "highway": tags.get("highway"),
            "name": tags.get("name"),
            "lanes": num_or_none(tags.get("lanes")),
            "bridge": tags.get("bridge"),
        })
    return out


# ---- 変換: 公園 ------------------------------------------------------------
def convert_parks(osm):
    els = osm.get("elements", [])
    by_id = {(e["type"], e["id"]): e for e in els}
    out = []
    for el in els:
        tags = el.get("tags", {}) or {}
        kind = (tags.get("leisure") or tags.get("landuse")
                or tags.get("natural"))
        if not kind:
            continue
        if el["type"] == "way":
            g = el.get("geometry")
            if not g:
                continue
            pts = ring_xy(g)
            if len(pts) < 3:
                continue
            out.append({"osm_id": f"way/{el['id']}", "p": pts,
                        "kind": kind, "name": tags.get("name")})
        elif el["type"] == "relation":
            for m in el.get("members", []):
                if m.get("type") == "way" and m.get("role") in ("outer", "", None):
                    g = m.get("geometry")
                    if not g and m.get("ref") is not None:
                        w = by_id.get(("way", m["ref"]))
                        g = w.get("geometry") if w else None
                    if g:
                        pts = ring_xy(g)
                        if len(pts) >= 3:
                            out.append({"osm_id": f"rel/{el['id']}", "p": pts,
                                        "kind": kind, "name": tags.get("name")})
    return out


# ---- --check-align ---------------------------------------------------------
def check_alignment(raw):
    """新規取得した建物の重心(頂点平均)を既存 buildings*.json の重心集合と
    照合し、推定投影 と (ALT_LAT0,ALT_LON0)+標準定数 の端ズレを比較する。"""
    # 既存重心
    exist = []
    for fn in ("buildings0.json", "buildings1.json"):
        with open(os.path.join(_root(), fn), encoding="utf-8") as f:
            for b in json.load(f):
                xs = [p[0] for p in b["p"]]
                zs = [p[1] for p in b["p"]]
                exist.append((sum(xs) / len(xs), sum(zs) / len(zs)))
    cell = 25.0
    grid = {}
    for (x, z) in exist:
        grid.setdefault((int(x // cell), int(z // cell)), []).append((x, z))

    def nn(x, z):
        kx, kz = int(x // cell), int(z // cell)
        best = 1e18
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                for (ex, ez) in grid.get((kx + dx, kz + dz), ()):
                    d = (ex - x) ** 2 + (ez - z) ** 2
                    if d < best:
                        best = d
        return math.sqrt(best)

    # 新規建物(way building のみ)の緯度経度重心
    osm = raw["queries"]["buildings"]
    osm_ll = []
    for el in osm.get("elements", []):
        if el.get("type") != "way":
            continue
        tags = el.get("tags", {}) or {}
        if "building" not in tags:
            continue
        g = el.get("geometry")
        if not g:
            continue
        ll = poly_centroid_latlon(g)
        if ll:
            osm_ll.append(ll)

    def eval_proj(lat0, lon0, s, label):
        res = []
        for (la, lo) in osm_ll:
            x = (lo - lon0) * s * math.cos(math.radians(lat0))
            z = SGNZ * (la - lat0) * s
            res.append(nn(x, z))
        res.sort()
        inl = sum(1 for r in res if r <= 8)
        med = res[len(res) // 2] if res else -1
        print(f"  {label}: インライア(<=8m) {inl}/{len(res)}  残差中央値 {med:.2f}m")

    print("\n=== --check-align: 投影候補の比較(ポリゴン重心ベース) ===")
    print(f"  OSM building way 重心 {len(osm_ll)} 件 / 既存重心 {len(exist)} 件")
    eval_proj(LAT0, LON0, S, f"推定値(LAT0={LAT0},LON0={LON0},S={S:.1f})")
    for name, s in ALT_S_CANDIDATES.items():
        eval_proj(ALT_LAT0, ALT_LON0, s,
                  f"キリ値(LAT0={ALT_LAT0},LON0={ALT_LON0},S={name})")
    print("  ※ 端までズレが最小の投影を採用。推定値が最小なら先頭定数のままで確定。")


# ---- 出力 ------------------------------------------------------------------
def inspect_raw(raw):
    """生データの建物 way/relation 件数、relation のタグ種別・メンバーのロール分布を集計。
    relation:0 の原因(Overpass が返していない vs パーサ取りこぼし)の切り分けに使う。"""
    from collections import Counter
    osm = raw["queries"]["buildings"]
    els = osm.get("elements", [])
    type_cnt = Counter(e.get("type") for e in els)
    print("=== inspect-raw: buildings クエリの生データ集計 ===")
    print(f"  element type 件数: {dict(type_cnt)}")

    rels = [e for e in els if e.get("type") == "relation"]
    print(f"  relation 総数: {len(rels)}")
    rel_tag_kinds = Counter()
    role_cnt = Counter()
    member_type_cnt = Counter()
    rel_with_geom = 0
    rel_part_members = 0
    for e in rels:
        t = e.get("tags", {}) or {}
        if "building" in t:
            rel_tag_kinds["building"] += 1
        if "building:part" in t:
            rel_tag_kinds["building:part"] += 1
        if t.get("type"):
            rel_tag_kinds[f"type={t.get('type')}"] += 1
        has_geom = False
        for m in e.get("members", []):
            member_type_cnt[m.get("type")] += 1
            role_cnt[m.get("role") or "(empty)"] += 1
            if m.get("geometry"):
                has_geom = True
            mt = m.get("tags", {}) or {}
            if ("building:part" in mt) or (m.get("role") == "part"):
                rel_part_members += 1
        if has_geom:
            rel_with_geom += 1
    print(f"  relation タグ種別: {dict(rel_tag_kinds)}")
    print(f"  メンバー type 分布: {dict(member_type_cnt)}")
    print(f"  メンバー role 分布: {dict(role_cnt)}")
    print(f"  ジオメトリ付き relation: {rel_with_geom}/{len(rels)}")
    print(f"  part とみなせるメンバー数: {rel_part_members}")
    # `>;`(recurse down)で引き込んだメンバー way が top-level に居るか
    top_ways = sum(1 for e in els if e.get("type") == "way")
    print(f"  top-level way 件数(メンバー解決に使用): {top_ways}")
    if len(rels) == 0:
        print("  => Overpass が building relation を返していない"
              "(このエリアに存在しない可能性が高い)。")
    elif rel_with_geom == 0 and top_ways > 0:
        print("  => relation のインライン geometry は無いが、`>;` で引き込んだ"
              " top-level way から ref 解決する。変換サマリの relation 件数で確認。")
    else:
        print("  => relation は存在。変換サマリの relation 件数で取り込み確認。")


def write_json(name, obj):
    path = os.path.join(_root(), name)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    print(f"[info] 出力: {name} ({len(obj)} 件)")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", help="保存済み生データ(JSON)から再変換")
    ap.add_argument("--save-raw", help="取得した生データをこのパスに保存")
    ap.add_argument("--check-align", action="store_true",
                    help="投影候補の端ズレ比較のみ行い、ファイルは書かない")
    ap.add_argument("--inspect-raw", action="store_true",
                    help="生データの relation/part 構造を集計して診断表示(変換しない)")
    ap.add_argument("--lat0", type=float, default=None)
    ap.add_argument("--lon0", type=float, default=None)
    ap.add_argument("--scale", type=float, default=None, help="S(deg->m)")
    ap.add_argument("--sgnz", type=int, default=None, choices=(-1, 1))
    args = ap.parse_args()

    global LAT0, LON0, S, SGNZ
    if args.lat0 is not None:
        LAT0 = args.lat0
    if args.lon0 is not None:
        LON0 = args.lon0
    if args.scale is not None:
        S = args.scale
    if args.sgnz is not None:
        SGNZ = args.sgnz

    if args.raw:
        print(f"[info] 生データ再利用: {args.raw}", file=sys.stderr)
        with open(args.raw, encoding="utf-8") as f:
            raw = json.load(f)
    else:
        bbox = compute_bbox()
        print(f"[info] 取得 bbox (s,w,n,e) = {bbox}", file=sys.stderr)
        raw = fetch_all(bbox)
        if args.save_raw:
            with open(args.save_raw, "w", encoding="utf-8") as f:
                json.dump(raw, f)
            print(f"[info] 生データ保存: {args.save_raw}", file=sys.stderr)

    if args.inspect_raw:
        inspect_raw(raw)
        return

    if args.check_align:
        check_alignment(raw)
        return

    buildings, n_parents = convert_buildings(raw["queries"]["buildings"])
    roads = convert_roads(raw["queries"]["roads"])
    parks = convert_parks(raw["queries"]["parks"])

    write_json("buildings_osm.json", buildings)
    write_json("roads_osm.json", roads)
    write_json("parks_osm.json", parks)

    nparts = sum(1 for b in buildings if b.get("part"))
    nrel = sum(1 for b in buildings if b.get("relation"))
    nnamed = sum(1 for b in buildings if b.get("name"))
    nheight = sum(1 for b in buildings if b.get("h") is not None)
    ncolour = sum(1 for b in buildings if b.get("colour"))
    nroof = sum(1 for b in buildings if b.get("roof"))
    print("\n=== 変換サマリ ===")
    print(f"  建物: {len(buildings)} (うち part {nparts} / relation {nrel} / "
          f"hasParts 親 {n_parents})")
    print(f"        height 有 {nheight} / 名前有 {nnamed} / 外壁色有 {ncolour} / "
          f"屋根情報有 {nroof}")
    print(f"  道路: {len(roads)}")
    print(f"  公園・緑地: {len(parks)}")
    print("\n[次の手順] 上の『変換サマリ』と、必要なら --check-align の出力を Kiro に貼り、")
    print("           整合 OK なら feat/osm-tags へコミット → Step 2-B(描画対応)へ。")


if __name__ == "__main__":
    main()
