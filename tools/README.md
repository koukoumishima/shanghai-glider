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

## Phase 1: タグ付きデータ取得 — `fetch_osm.py`(Phase 0 確定後に作成)

確定した投影で building / building:part / 公園 / 道路種別などを取得し、
既存を壊さない別ファイル(`buildings_osm.json` / `roads_osm.json` /
`parks_osm.json`)へ変換出力する。生レスポンスは `raw_osm.json` に保存し
`.gitignore` 済み(変換ロジック修正時に Overpass を再叩きしないため)。
