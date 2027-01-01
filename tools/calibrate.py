#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
calibrate.py  —  Step 2-A / Phase 0 : 座標系(投影・原点)の逆キャリブレーション

目的:
  既存の buildings0/1.json はメートル単位のローカル投影(陸家嘴・外灘中心)だが、
  それを生成した原点 lat0/lon0・メートル換算・軸の向きが不明。
  本スクリプトは OSM(Overpass) から同エリアの建物フットプリントを取得し、
  「OSM の緯度経度 → 既存 JSON の X/Z」へ変換する投影パラメータを推定する。

方式:
  equirectangular(正距円筒)近似:
      X = (lon - lon0) * S * cos(lat0)
      Z = sgnZ * (lat - lat0) * S
  未知数: lon0, lat0, S(deg->m), sgnZ(+1/-1)
  既存建物の重心集合と OSM 建物の重心集合を点群登録(ICP 的な総当たり+最近傍)で
  合わせ込み、残差(ズレ)が最小になる (lon0, lat0, S, sgnZ) を探索して報告する。

使い方(あなたの Windows PC で実行):
    python tools/calibrate.py
  ネットワーク不要で手元の生データを使う場合:
    python tools/calibrate.py --raw raw_calib.json
  取得した生データを保存(再キャリブレーション用):
    python tools/calibrate.py --save-raw raw_calib.json

依存: 標準ライブラリのみ(urllib)。Python 3.9〜3.13 で動作。
出力: 推定した lat0/lon0/S/sgnZ と、サンプル建物ごとの残差(メートル)。
      この数値を Kiro(Muse)に貼り付けて原点を確定する。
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

# ---- 設定 ------------------------------------------------------------------
# 既存データがカバーするおおよその実世界 bbox(陸家嘴・外灘)。
# 建物重心を十分に含む広さに取る(キャリブレーション用)。
# south, west, north, east (WGS84)
CALIB_BBOX = (31.225, 121.485, 31.250, 121.515)

OVERPASS_MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]
USER_AGENT = "shanghai-glider-calibrate/0.1 (https://github.com/koukoumishima/shanghai-glider)"
TIMEOUT_QL = 60          # Overpass [timeout:]
HTTP_TIMEOUT = 90        # socket timeout
RETRIES = 3
RETRY_WAIT = 5           # 秒

M_PER_DEG_LAT = 111320.0  # 緯度1度あたりのメートル(近似の初期値)


# ---- Overpass 取得 ---------------------------------------------------------
def build_query(bbox):
    s, w, n, e = bbox
    # 建物の way を重心付きで取得(軽量化のため center 出力)
    return (
        f"[out:json][timeout:{TIMEOUT_QL}];\n"
        f"( way[\"building\"]({s},{w},{n},{e}); );\n"
        f"out center tags;\n"
    )


def fetch_overpass(query):
    data = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last_err = None
    for mirror in OVERPASS_MIRRORS:
        for attempt in range(1, RETRIES + 1):
            try:
                req = urllib.request.Request(
                    mirror, data=data,
                    headers={"User-Agent": USER_AGENT,
                             "Accept": "application/json"},
                    method="POST",
                )
                print(f"[fetch] {mirror} (try {attempt}/{RETRIES}) ...",
                      file=sys.stderr)
                with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
                    raw = resp.read().decode("utf-8")
                return json.loads(raw)
            except (urllib.error.URLError, urllib.error.HTTPError,
                    TimeoutError, json.JSONDecodeError) as ex:
                last_err = ex
                print(f"[warn] {mirror} failed: {ex}", file=sys.stderr)
                time.sleep(RETRY_WAIT)
    raise SystemExit(f"[error] all Overpass mirrors failed: {last_err}")


# ---- 既存データ読み込み ----------------------------------------------------
def load_existing_centroids():
    here = os.path.dirname(os.path.abspath(__file__))
    root = os.path.dirname(here)
    pts = []
    areas = []
    for fn in ("buildings0.json", "buildings1.json"):
        path = os.path.join(root, fn)
        with open(path, encoding="utf-8") as f:
            for b in json.load(f):
                poly = b["p"]
                cx, cz, area = centroid_area(poly)
                pts.append((cx, cz))
                areas.append((area, b.get("h", 0)))
    return pts, areas


def centroid_area(poly):
    sx = sz = a2 = 0.0
    n = len(poly)
    for i in range(n):
        x, z = poly[i]
        nx, nz = poly[(i + 1) % n]
        sx += x
        sz += z
        a2 += x * nz - nx * z
    return sx / n, sz / n, abs(a2) * 0.5


# ---- OSM 重心抽出 ----------------------------------------------------------
def osm_centroids(osm):
    out = []
    for el in osm.get("elements", []):
        c = el.get("center")
        if c is None:
            continue
        out.append((c["lat"], c["lon"]))
    return out


# ---- 投影 & 点群登録 -------------------------------------------------------
def project(lat, lon, lat0, lon0, S, sgnZ):
    x = (lon - lon0) * S * math.cos(math.radians(lat0))
    z = sgnZ * (lat - lat0) * S
    return x, z


def nn_residual(osm_ll, exist_xz, lat0, lon0, S, sgnZ, max_match=6.0,
                sample=None):
    """OSM 重心を投影し、既存重心の最近傍までの距離の中央値と一致数を返す。
    exist_xz はグリッド索引で最近傍探索を高速化。"""
    # 既存点をグリッドに入れる(セル 40m)
    cell = 40.0
    grid = {}
    for (x, z) in exist_xz:
        key = (int(x // cell), int(z // cell))
        grid.setdefault(key, []).append((x, z))

    dists = []
    matched = 0
    src = osm_ll if sample is None else osm_ll[:sample]
    for (la, lo) in src:
        x, z = project(la, lo, lat0, lon0, S, sgnZ)
        kx, kz = int(x // cell), int(z // cell)
        best = 1e18
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                for (ex, ez) in grid.get((kx + dx, kz + dz), ()):
                    d = (ex - x) ** 2 + (ez - z) ** 2
                    if d < best:
                        best = d
        best = math.sqrt(best)
        dists.append(best)
        if best <= max_match:
            matched += 1
    dists.sort()
    med = dists[len(dists) // 2] if dists else 1e18
    return med, matched, len(src)


def coarse_then_fine(osm_ll, exist_xz):
    """sgnZ と原点・スケールを粗探索→微調整して最良パラメータを返す。"""
    # 初期推定: 既存点と OSM 点の bbox 中心同士を対応づける
    exs = [p[0] for p in exist_xz]
    ezs = [p[1] for p in exist_xz]
    ex_cx, ex_cz = (min(exs) + max(exs)) / 2, (min(ezs) + max(ezs)) / 2
    las = [p[0] for p in osm_ll]
    los = [p[1] for p in osm_ll]
    la_c, lo_c = (min(las) + max(las)) / 2, (min(los) + max(los)) / 2

    best = None
    # S 候補(deg->m): 標準値付近を振る
    S_cands = [110500, 110900, 111195, 111320, 111700, 112000]
    for sgnZ in (+1, -1):
        for S in S_cands:
            # 原点を「OSM中心が既存中心に写る」ように設定
            # X: (lo_c-lon0)*S*cos(la_c) = ex_cx -> lon0 = lo_c - ex_cx/(S*cos)
            # Z: sgnZ*(la_c-lat0)*S = ex_cz -> lat0 = la_c - sgnZ*ex_cz/S
            lon0 = lo_c - ex_cx / (S * math.cos(math.radians(la_c)))
            lat0 = la_c - sgnZ * ex_cz / S
            med, matched, total = nn_residual(
                osm_ll, exist_xz, lat0, lon0, S, sgnZ, sample=800)
            score = (matched / total, -med)
            if best is None or score > best[0]:
                best = (score, sgnZ, S, lat0, lon0, med, matched, total)

    _, sgnZ, S, lat0, lon0, med, matched, total = best
    # 微調整: lat0/lon0 を小刻みに動かして残差最小化
    step = 0.00050
    for _ in range(6):
        improved = False
        for dlat in (-step, 0, step):
            for dlon in (-step, 0, step):
                m, mt, tt = nn_residual(
                    osm_ll, exist_xz, lat0 + dlat, lon0 + dlon, S, sgnZ,
                    sample=800)
                if (mt, -m) > (matched, -med):
                    lat0 += dlat
                    lon0 += dlon
                    med, matched = m, mt
                    improved = True
        step *= 0.5
        if not improved:
            step *= 0.5
    return sgnZ, S, lat0, lon0, med, matched, total


# ---- 残差レポート ----------------------------------------------------------
def report_residuals(osm_ll, exist_xz, lat0, lon0, S, sgnZ, k=12):
    cell = 40.0
    grid = {}
    for (x, z) in exist_xz:
        key = (int(x // cell), int(z // cell))
        grid.setdefault(key, []).append((x, z))
    rows = []
    for (la, lo) in osm_ll:
        x, z = project(la, lo, lat0, lon0, S, sgnZ)
        kx, kz = int(x // cell), int(z // cell)
        best = 1e18
        bp = None
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                for (ex, ez) in grid.get((kx + dx, kz + dz), ()):
                    d = (ex - x) ** 2 + (ez - z) ** 2
                    if d < best:
                        best = d
                        bp = (ex, ez)
        if bp:
            rows.append((math.sqrt(best), (x, z), bp, (la, lo)))
    rows.sort()
    print("\n=== 最も一致する建物 上位(残差 小さい順) ===")
    for d, (x, z), (ex, ez), (la, lo) in rows[:k]:
        print(f"  残差 {d:5.1f}m  OSM->({x:8.1f},{z:8.1f})  既存({ex:8.1f},{ez:8.1f})"
              f"  lat/lon=({la:.5f},{lo:.5f})")
    allres = [r[0] for r in rows]
    allres.sort()
    if allres:
        p50 = allres[len(allres) // 2]
        p90 = allres[int(len(allres) * 0.9)]
        print(f"\n  残差中央値 {p50:.1f}m / 90%点 {p90:.1f}m / サンプル {len(allres)}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", help="保存済み Overpass 生データ(JSON)を使う")
    ap.add_argument("--save-raw", help="取得した生データをこのパスに保存")
    args = ap.parse_args()

    if args.raw:
        print(f"[info] 生データを読み込み: {args.raw}", file=sys.stderr)
        with open(args.raw, encoding="utf-8") as f:
            osm = json.load(f)
    else:
        q = build_query(CALIB_BBOX)
        print("[info] Overpass へ問い合わせ中(建物 way の center)...",
              file=sys.stderr)
        osm = fetch_overpass(q)
        if args.save_raw:
            with open(args.save_raw, "w", encoding="utf-8") as f:
                json.dump(osm, f)
            print(f"[info] 生データを保存: {args.save_raw}", file=sys.stderr)

    osm_ll = osm_centroids(osm)
    print(f"[info] OSM 建物重心 {len(osm_ll)} 件", file=sys.stderr)
    exist_xz, _ = load_existing_centroids()
    print(f"[info] 既存建物重心 {len(exist_xz)} 件", file=sys.stderr)
    if len(osm_ll) < 50 or len(exist_xz) < 50:
        raise SystemExit("[error] サンプルが少なすぎます。bbox を確認してください。")

    sgnZ, S, lat0, lon0, med, matched, total = coarse_then_fine(
        osm_ll, exist_xz)

    print("\n================= 推定結果 =================")
    print(f"  lat0 (原点緯度)     = {lat0:.6f}")
    print(f"  lon0 (原点経度)     = {lon0:.6f}")
    print(f"  S (deg->m 換算)     = {S:.1f}")
    print(f"  sgnZ (Z 軸の向き)   = {sgnZ:+d}   "
          f"(+1: 北がZ+, -1: 北がZ-)")
    print(f"  変換式: X=(lon-lon0)*S*cos(lat0), Z=sgnZ*(lat-lat0)*S")
    print(f"  一致率(<=6m) {matched}/{total}  残差中央値(サンプル) {med:.1f}m")
    report_residuals(osm_ll, exist_xz, lat0, lon0, S, sgnZ)
    print("\n[次の手順] 上の『推定結果』ブロックと『残差』出力を Kiro(Muse) に貼り付けてください。")


if __name__ == "__main__":
    main()
