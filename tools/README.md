# tools/ — OSM 再取得ツール (Step 2-A)

Kiro Web のサンドボックスは外部ネットワーク遮断(`INTEGRATIONS_ONLY`)のため
Overpass API に直接アクセスできません。これらのスクリプトは **あなたの Windows PC**
で実行して JSON を生成し、その出力をコミットする運用です。

依存: 標準ライブラリのみ(`urllib`)。Python 3.9〜3.13 でそのまま動作。

## Phase 0: 座標系の逆キャリブレーション — `calibrate.py`

既存 `buildings0/1.json` はメートル単位のローカル投影だが、原点 lat0/lon0・
メートル換算・軸の向きが不明。これを OSM 建物重心との点群登録で推定する。

```bash
# 取得して推定(生データも保存しておくと再実行が速い)
python tools/calibrate.py --save-raw raw_calib.json

# すでに生データがある場合(ネット不要)
python tools/calibrate.py --raw raw_calib.json
```

出力の「推定結果」ブロック(lat0/lon0/S/sgnZ)と「残差」を Kiro に貼り付ける。
残差中央値が数 m 以内なら原点確定 → `fetch_osm.py` にこの値を埋め込む。

Phase 0 の確定値(2026 時点の推定):
`LAT0=31.234970, LON0=121.500014, S=110974.8, sgnZ=-1`(回転なし・純 WGS84)。
`tools/fetch_osm.py` の先頭定数に既定値として埋め込み済み。CLI でも上書き可。

## Phase 1: タグ付きデータ取得 — `fetch_osm.py`

確定した投影で building / building:part / 公園 / 道路種別などを取得し、
既存を壊さない別ファイル(`buildings_osm.json` / `roads_osm.json` /
`parks_osm.json`)へ変換出力する。

```bash
# 取得＋生データ保存＋変換(初回)
python tools/fetch_osm.py --save-raw raw_osm.json

# 投影候補の端ズレ比較だけ(ファイルは書かない)
python tools/fetch_osm.py --raw raw_osm.json --check-align

# 生データから変換だけやり直す(ネット不要。変換ロジック修正後など)
python tools/fetch_osm.py --raw raw_osm.json

# 投影を手で差し替えて試す
python tools/fetch_osm.py --raw raw_osm.json --lat0 31.235 --lon0 121.5 --scale 111320
```

- 生レスポンス `raw_osm.json` は `.gitignore` 済み(再叩き回避用にローカル保持)。
- 出力 3 ファイルはコミット対象(既存 buildings*/roads*/river.json は残す)。
- 親 `building` に `building:part` が内包される場合 `hasParts: true` を付与(二重描画防止)。
- Overpass は POST + 明示 User-Agent、3 クエリ(建物/道路/公園)を 1 件ずつ実行。
