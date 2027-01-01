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
- `hideMaterials` 指定のマテリアルを持つメッシュを**除去**（巨大地面プレート等）。
- **除去後の本体のみ**の `Box3` で X/Z 中心を原点へ、底面 `min.y` を 0 に接地。
- `targetHeight` へ等比スケール、`rotDeg + yawOffset`（度）で回転。向きズレは `yawOffset` で調整。
- ガラス/半透明補正（`doubleSide`/`glassMode`/`glassOpacity` 等）を適用。
- 影・環境マップ反射（薄暮 PMREM）を自動適用。

### `LANDMARK_DEFS` / `extras.json` で指定できるオプション
- `hideMaterials`: 除去するマテリアル名の配列（メッシュ名ではなく**マテリアル名**で判定）。
- `doubleSide`: `true` で対象(または全)マテリアルを両面描画に。
- `glassMode`: `'keep'`(透明度維持・色/質感のみ) / `'opaque'`(不透明化) / `'smoked'`(スモーク半透明)。
- `glassOpacity`: `'smoked'` 時の不透明度（既定 0.55）。
- `glassColor` / `glassRoughness` / `glassMetalness` / `glassEnvIntensity`: ガラス補正値。
- `targetMaterials`: ガラス補正/両面を適用するマテリアル名の配列（省略時は「元々半透明」のものが対象）。
- `credit`: クレジット欄に出す作者/ライセンス表記。

読み込み時、除去したメッシュ/マテリアル・正規化後の Box3 サイズ/中心・元から半透明だった
マテリアル名とパラメータを `console.info` に出力（配置確認用）。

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
