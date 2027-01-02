# data/ — 上書き・補正データ

## overrides.json

`buildings_osm.json` 本体を汚さずに、建物単位で属性を上書きする受け皿。
`osm_id` で一致させ、指定したフィールドだけを差し替えます（未配置・空配列 `[]` でも無害）。

```json
[
  { "osm_id": "way/423304682", "h": 260, "colour": "#c9b79a", "material": "glass" },
  { "osm_id": "way/164968674", "h": 249.9, "material": "glass",
    "roof": { "shape": "flat", "colour": "#2b3340" } }
]
```

対応フィールド: `h`(高さ m) / `colour`(CSS色) / `material`(glass,brick,stone,concrete,…) /
`roof`({shape,colour,material,height,orientation,direction})。

用途: 陸家嘴・外灘1列目の実高さ/壁色/屋根を、OSM タグが無い/誤っている建物に対して
少数だけ手当てして「ジオラマ感」を抑える。`osm_id` は `buildings_osm.json` 各要素の
`osm_id` をそのまま使う。
