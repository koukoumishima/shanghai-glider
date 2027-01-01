#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
calibrate.py  —  Step 2-A / Phase 0 : 座標系(投影・原点)の逆キャリブレーション(v3)

背景:
  既存 buildings0/1.json はメートル単位のローカル投影だが原点・換算・軸向きが不明。
  v1(原点仮置き→最近傍)は局所解(S=112000 端張り付き, 一致率4%)に陥った。
  合成データでの検証から、正しい投影は「回転なし・スケール~1の equirectangular」で、
  inlier 数の最適点は鋭い山になっていることが判明。そこで:

v3 の方式:
  Stage A: OSM と既存の重心を bbox 中心で粗く合わせ、相互最近傍(MNN)対応から
           per-axis 線形フィットで ~数十 m 精度まで寄せる(初期アライメント)。
  Stage B: (lat0, lon0, S) を多段の細かいグリッドで走査し、最近傍 inlier 数を
           最大化する点を探す(鋭い最適点を確実に捕捉)。sgnZ は両方試す。
  変換式: X=(lon-lon0)*S*cos(lat0), Z=sgnZ*(lat-lat0)*S   (回転なし)

  さらに:
   - 残差ヒストグラム(二峰なら GCJ-02 混入や部分オフセットの疑い)
   - 既存ランドマーク座標 (-214,-453) 等に写る OSM の検算
   - GCJ-02 概略シフトでインライアが増えるかの確認

依存: 標準ライブラリのみ。Python 3.9〜3.13。
使い方:
    python tools/calibrate.py --raw raw_calib.json        # 保存済み生データ再利用(推奨)
    python tools/calibrate.py --save-raw raw_calib.json   # 取得して保存
    python tools/calibrate.py --tau 8                      # インライア許容半径(m)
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

CALIB_BBOX = (31.225, 121.485, 31.250, 121.515)  # s,w,n,e
OVERPASS_MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
]
USER_AGENT = "shanghai-glider-calibrate/0.3 (https://github.com/koukoumishima/shanghai-glider)"
TIMEOUT_QL = 60
HTTP_TIMEOUT = 90
RETRIES = 3
RETRY_WAIT = 5
M_PER_DEG = 111320.0
CELL = 20.0  # 最近傍探索グリッドのセル幅(m)


# ---- Overpass --------------------------------------------------------------
def build_query(bbox):
    s, w, n, e = bbox
    return (f"[out:json][timeout:{TIMEOUT_QL}];\n"
            f"( way[\"building\"]({s},{w},{n},{e}); );\n"
            f"out center tags;\n")


def fetch_overpass(query):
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


# ---- データ ----------------------------------------------------------------
def _root():
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_json(fn):
    with open(os.path.join(_root(), fn), encoding="utf-8") as f:
        return json.load(f)


def centroid(poly):
    sx = sz = 0.0
    for x, z in poly:
        sx += x
        sz += z
    return sx / len(poly), sz / len(poly)


def load_existing():
    pts = []
    for fn in ("buildings0.json", "buildings1.json"):
        for b in load_json(fn):
            pts.append(centroid(b["p"]))
    return pts


def osm_centroids(osm):
    out = []
    for el in osm.get("elements", []):
        c = el.get("center")
        if c:
            out.append((c["lat"], c["lon"]))
    return out


# ---- 最近傍グリッド --------------------------------------------------------
def build_grid(pts):
    g = {}
    for (x, z) in pts:
        g.setdefault((int(x // CELL), int(z // CELL)), []).append((x, z))
    return g


def nn_dist2(grid, x, z):
    kx, kz = int(x // CELL), int(z // CELL)
    best = 1e18
    for dx in (-1, 0, 1):
        for dz in (-1, 0, 1):
            for (ex, ez) in grid.get((kx + dx, kz + dz), ()):
                d = (ex - x) ** 2 + (ez - z) ** 2
                if d < best:
                    best = d
    return best


def project(la, lo, lat0, lon0, S, sgnZ):
    return ((lo - lon0) * S * math.cos(math.radians(lat0)),
            sgnZ * (la - lat0) * S)


def count_inliers(osm_ll, grid, lat0, lon0, S, sgnZ, tau, sample=None):
    cos0 = math.cos(math.radians(lat0))
    t2 = tau * tau
    n = 0
    src = osm_ll if sample is None else osm_ll[:sample]
    for (la, lo) in src:
        x = (lo - lon0) * S * cos0
        z = sgnZ * (la - lat0) * S
        if nn_dist2(grid, x, z) <= t2:
            n += 1
    return n


# ---- Stage A: MNN 初期アライメント -----------------------------------------
def linfit(xs, ys):
    n = len(xs)
    mx = sum(xs) / n
    my = sum(ys) / n
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    den = sum((x - mx) ** 2 for x in xs)
    if abs(den) < 1e-12:
        return None
    a = num / den
    return a, my - a * mx


def coarse_align(osm_ll, exist, grid_exist):
    gidx_exist = grid_index_from_pts(exist)
    exs = [p[0] for p in exist]
    ezs = [p[1] for p in exist]
    las = [p[0] for p in osm_ll]
    los = [p[1] for p in osm_ll]
    lat0 = sum(las) / len(las)
    lon0 = sum(los) / len(los)
    cos0 = math.cos(math.radians(lat0))
    S = (max(exs) - min(exs)) / ((max(los) - min(los)) * cos0)
    sgnZ = -1
    # 重心を合わせる
    ox = sum(project(la, lo, lat0, lon0, S, sgnZ)[0] for la, lo in osm_ll) / len(osm_ll)
    oz = sum(project(la, lo, lat0, lon0, S, sgnZ)[1] for la, lo in osm_ll) / len(osm_ll)
    lon0 -= (sum(exs) / len(exs) - ox) / (S * cos0)
    lat0 -= sgnZ * (sum(ezs) / len(ezs) - oz) / S

    # MNN 対応で per-axis フィットを数回
    for it in range(6):
        P = [project(la, lo, lat0, lon0, S, sgnZ) for la, lo in osm_ll]
        gidx_osm = grid_index_from_pts(P)
        tau = 80 if it < 3 else 30
        cand = []
        for oi, (x, z) in enumerate(P):
            ei = nearest_index(exist, gidx_exist, x, z)
            if ei < 0:
                continue
            ex, ez = exist[ei]
            if (ex - x) ** 2 + (ez - z) ** 2 > tau * tau:
                continue
            # 逆方向 NN(既存→OSM)が自分に戻るか(相互最近傍)
            oj = nearest_index(P, gidx_osm, ex, ez)
            if oj == oi:
                cand.append((osm_ll[oi][0], osm_ll[oi][1], ex, ez))
        if len(cand) < 12:
            break
        fx = linfit([c[1] for c in cand], [c[2] for c in cand])
        fz = linfit([c[0] for c in cand], [c[3] for c in cand])
        if not fx or not fz:
            break
        A, _Bx = fx
        C, _Dz = fz
        cos0 = math.cos(math.radians(lat0))
        S = ((A / cos0) + abs(C)) / 2
        sgnZ = 1 if C > 0 else -1
        lon0 = -_Bx / A
        lat0 = -_Dz / C
    return lat0, lon0, S, sgnZ


# 既存点のインデックス付きグリッド(逆 NN 用)
def grid_index_from_pts(pts):
    g = {}
    for i, (x, z) in enumerate(pts):
        g.setdefault((int(x // CELL), int(z // CELL)), []).append(i)
    return g


def nearest_index(pts, gindex, x, z):
    kx, kz = int(x // CELL), int(z // CELL)
    best = 1e18
    bi = -1
    for dx in (-1, 0, 1):
        for dz in (-1, 0, 1):
            for i in gindex.get((kx + dx, kz + dz), ()):
                ex, ez = pts[i]
                d = (ex - x) ** 2 + (ez - z) ** 2
                if d < best:
                    best = d
                    bi = i
    return bi


# ---- Stage B: 多段グリッド走査で inlier 最大化 ------------------------------
def polish(osm_ll, grid_exist, lat0, lon0, S, sgnZ, tau):
    best = (count_inliers(osm_ll, grid_exist, lat0, lon0, S, sgnZ, tau,
                          sample=400), lat0, lon0, S)
    schedule = [
        (0.0025, 0.0025, 3000, 0.00025, 300),
        (0.0008, 0.0008, 800, 0.00006, 80),
        (0.00025, 0.00025, 200, 0.00002, 25),
        (0.00008, 0.00008, 60, 0.000008, 8),
    ]
    for (rlat, rlon, rS, step_deg, stepS) in schedule:
        la0, lo0, S0 = best[1], best[2], best[3]
        nla = int(rlat / step_deg)
        nlo = int(rlon / step_deg)
        nS = int(rS / stepS)
        cur = best
        for i in range(-nla, nla + 1):
            for j in range(-nlo, nlo + 1):
                for k in range(-nS, nS + 1):
                    c = count_inliers(osm_ll, grid_exist,
                                      la0 + i * step_deg, lo0 + j * step_deg,
                                      S0 + k * stepS, sgnZ, tau, sample=400)
                    if c > cur[0]:
                        cur = (c, la0 + i * step_deg, lo0 + j * step_deg,
                               S0 + k * stepS)
        best = cur

    # 最終: tau を半分にして鋭い山で lat0/lon0/S を締める(S の取り違えを防ぐ)
    tau_s = max(3.0, tau * 0.5)
    la0, lo0, S0 = best[1], best[2], best[3]
    fine = (count_inliers(osm_ll, grid_exist, la0, lo0, S0, sgnZ, tau_s),
            la0, lo0, S0)
    for i in range(-10, 11):
        for j in range(-10, 11):
            for k in range(-20, 21):
                c = count_inliers(osm_ll, grid_exist,
                                  la0 + i * 0.000008, lo0 + j * 0.000008,
                                  S0 + k * 6, sgnZ, tau_s, sample=500)
                if c > fine[0]:
                    fine = (c, la0 + i * 0.000008, lo0 + j * 0.000008,
                            S0 + k * 6)
    return fine[1], fine[2], fine[3]


# ---- 残差 & 検算 -----------------------------------------------------------
def residuals(osm_ll, grid_exist, lat0, lon0, S, sgnZ):
    cos0 = math.cos(math.radians(lat0))
    out = []
    for (la, lo) in osm_ll:
        x = (lo - lon0) * S * cos0
        z = sgnZ * (la - lat0) * S
        out.append(math.sqrt(nn_dist2(grid_exist, x, z)))
    out.sort()
    return out


def histogram(res, binw=2.0, top=40):
    from collections import Counter
    c = Counter(min(int(r // binw) * int(binw), top) for r in res)
    return dict(sorted(c.items()))


def verify_landmark(osm_ll, lat0, lon0, S, sgnZ, target, label):
    cos0 = math.cos(math.radians(lat0))
    best = None
    for (la, lo) in osm_ll:
        x = (lo - lon0) * S * cos0
        z = sgnZ * (la - lat0) * S
        d = math.dist((x, z), target)
        if best is None or d < best[0]:
            best = (d, (x, z), (la, lo))
    d, xz, ll = best
    print(f"  {label}: 既存{target} に最も近い投影 OSM =({xz[0]:.1f},{xz[1]:.1f}) "
          f"d={d:.1f}m lat/lon=({ll[0]:.5f},{ll[1]:.5f})")


def gcj_check(osm_ll, grid_exist, lat0, lon0, S, sgnZ, tau):
    base = count_inliers(osm_ll, grid_exist, lat0, lon0, S, sgnZ, tau)
    print(f"  無補正(WGS84): インライア {base}/{len(osm_ll)}")
    for dlat, dlon, name in [(+0.0013, +0.0008, "GCJ02近似(北東へ+)"),
                             (-0.0013, -0.0008, "逆シフト(南西へ-)")]:
        shifted = [(la + dlat, lo + dlon) for (la, lo) in osm_ll]
        c = count_inliers(shifted, grid_exist, lat0, lon0, S, sgnZ, tau)
        flag = "  <-- 増加(要検討)" if c > base * 1.15 else ""
        print(f"  {name}: インライア {c}/{len(osm_ll)}{flag}")


# ---- main ------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw")
    ap.add_argument("--save-raw")
    ap.add_argument("--tau", type=float, default=8.0)
    args = ap.parse_args()

    if args.raw:
        print(f"[info] 生データ再利用: {args.raw}", file=sys.stderr)
        with open(args.raw, encoding="utf-8") as f:
            osm_raw = json.load(f)
    else:
        osm_raw = fetch_overpass(build_query(CALIB_BBOX))
        if args.save_raw:
            with open(args.save_raw, "w", encoding="utf-8") as f:
                json.dump(osm_raw, f)
            print(f"[info] 生データ保存: {args.save_raw}", file=sys.stderr)

    osm_ll = osm_centroids(osm_raw)
    exist = load_existing()
    print(f"[info] OSM {len(osm_ll)} 件 / 既存 {len(exist)} 件", file=sys.stderr)
    if len(osm_ll) < 50 or len(exist) < 50:
        raise SystemExit("[error] サンプル不足。bbox を確認してください。")

    grid_exist = build_grid(exist)

    # 両方の sgnZ で coarse→polish を試し、最終 inlier が多い方を採用
    best_overall = None
    for sgn_try in (-1, +1):
        la0, lo0, S0, _ = coarse_align(osm_ll, exist, grid_exist)
        la, lo, S = polish(osm_ll, grid_exist, la0, lo0, S0, sgn_try, args.tau)
        inl = count_inliers(osm_ll, grid_exist, la, lo, S, sgn_try, args.tau)
        if best_overall is None or inl > best_overall[0]:
            best_overall = (inl, la, lo, S, sgn_try)

    inl, lat0, lon0, S, sgnZ = best_overall
    res = residuals(osm_ll, grid_exist, lat0, lon0, S, sgnZ)
    med = res[len(res) // 2]
    p90 = res[int(len(res) * 0.9)]
    t4 = sum(1 for r in res if r <= 4)
    cos0 = math.cos(math.radians(lat0))
    S_lat = S
    S_lon_eff = S  # 回転なし前提。実効 deg->m。

    print("\n================= 推定結果(v3) =================")
    print(f"  インライア(<= {args.tau:.0f}m)  {inl}/{len(osm_ll)}"
          f"  (<=4m: {t4})")
    print(f"  残差中央値 {med:.2f}m / 90%点 {p90:.2f}m")
    print(f"  lat0 = {lat0:.6f}")
    print(f"  lon0 = {lon0:.6f}")
    print(f"  S(deg->m) = {S:.1f}   sgnZ = {sgnZ:+d}")
    print(f"  変換式: X=(lon-lon0)*S*cos(lat0), Z=sgnZ*(lat-lat0)*S  (回転なし)")
    print(f"  参考: cos(lat0)={cos0:.5f}, X係数=S*cos(lat0)={S * cos0:.1f}")

    print("\n--- 残差ヒストグラム(2m ビン, 40m+ は末尾に集約) ---")
    print(f"  {histogram(res)}")
    print("  ※ 0〜数 m に集中＝良好。二峰(例: 0付近 と 150付近)なら")
    print("     データに部分オフセット/GCJ-02 混入の疑い。")

    print("\n--- 検算: 既存ランドマーク座標に写る OSM 建物 ---")
    verify_landmark(osm_ll, lat0, lon0, S, sgnZ, (-214.0, -453.5),
                    "東方明珠塔(-214,-453)")
    verify_landmark(osm_ll, lat0, lon0, S, sgnZ, (124.0, -60.0),
                    "上海中心(124,-60)")
    verify_landmark(osm_ll, lat0, lon0, S, sgnZ, (284.0, -177.0),
                    "SWFC(284,-177)")

    print("\n--- 既存 river/roads の範囲(投影建物と同じ座標系か目視確認用) ---")
    try:
        rv = load_json("river.json")
        _rng("river.json", [p for poly in rv for p in poly])
        rd = []
        for fn in ("roads0.json", "roads1.json", "roads2.json"):
            rd += load_json(fn)
        _rng("roads*.json", [p for seg in rd for p in seg])
        bx = [p for fn in ("buildings0.json", "buildings1.json")
              for b in load_json(fn) for p in b["p"]]
        _rng("buildings*.json", bx)
    except Exception as ex:  # noqa: BLE001
        print(f"  (スキップ: {ex})")

    print("\n--- GCJ-02 ズレ混入チェック ---")
    gcj_check(osm_ll, grid_exist, lat0, lon0, S, sgnZ, args.tau)

    print("\n[次の手順] 上の『推定結果』『残差ヒストグラム』『検算』『GCJ チェック』を")
    print("           Kiro(Muse) に貼り付けてください。インライアが大半(例: 1000/1400 超)で")
    print("           残差中央値が数 m 以内なら原点確定 → fetch_osm.py へ進みます。")


def _rng(name, pts):
    xs = [p[0] for p in pts]
    zs = [p[1] for p in pts]
    print(f"  {name}: X[{min(xs):.0f},{max(xs):.0f}] Z[{min(zs):.0f},{max(zs):.0f}]")


if __name__ == "__main__":
    main()
