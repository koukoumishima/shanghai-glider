# assets/models/ — 外部 .glb ランドマークモデル

ここに `.glb` を置くと、コード生成モデルに代わって表示されます（無ければ自動でコードモデルにフォールバック）。ビルド不要・`python -m http.server` で動作します。

## 4大ランドマークの差し替え

ファイル名を固定で置くだけ（`src/landmarks.js` の `LANDMARK_DEFS` に登録済み）:

| ランドマーク | ファイル名 | 目標高さ(targetHeight) |
|---|---|---|
| 東方明珠塔 | `pearl.glb` | 468 m |
| 上海中心大厦 | `shanghai_tower.glb` | 632 m |
| 環球金融中心(森ビル) | `swfc.glb` | 487.4 m |
| 金茂大厦 | `jin_mao.glb` | 420.5 m |

配置時の自動処理（`src/glbLoader.js`）:
- 底面を `y=0` に接地、`targetHeight` へ等比スケール、水平中心を原点へ。
- `rotDeg + yawOffset`（度）で回転。向きがズレる場合は `LANDMARK_DEFS` の `yawOffset` を調整。
- 影・環境マップ反射（薄暮 PMREM）を自動適用。

## 追加の外部建築（和平飯店・海関大楼など）

`extras.json` に列挙するだけで座標配置できます（未配置・空配列 `[]` でもエラーなく動作）:

```json
[
  { "modelPath": "assets/models/peace_hotel.glb",
    "x": -520, "z": 900, "targetHeight": 77, "rotDeg": 30, "yawOffset": 0,
    "credit": "Peace Hotel by Author (CC BY 4.0)" }
]
```

`x,z` は本プロジェクトのローカル投影座標（`tools/` のキャリブレーション済み。
`X=(lon-121.5)*S*cos(31.235)`, `Z=-(lat-31.235)*S`, `S=π*6371000/180`）。

## ライセンス表記

各モデルの作者/ライセンス（CC BY 等）は次のいずれかで表示されます（右下クレジット欄に追記）:
- `extras.json` の `credit` フィールド
- 4大ランドマークは `LANDMARK_DEFS` の `credit`、または `.glb` の `asset.extras.credit`

Google Earth 由来・無断写真テクスチャ・企業ロゴや実在看板文字を含むモデルは使用しないこと。

## 性能の目安（60fps 維持）

- 1 棟あたり **~50k〜150k 三角**、ファイル **~2〜6 MB** を目安（4棟で 200〜600k 三角程度）。
- テクスチャは 2K 以下推奨。過大なら表示は動くが読み込みが重くなる。
- **Draco 圧縮 `.glb` に対応済み**（`glbLoader.js` が three r160 同梱デコーダを自動設定）。
  ファイルが大きい場合は Draco でジオメトリを圧縮するとダウンロードが軽くなる（必須ではない）。
