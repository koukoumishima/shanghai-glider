# 上海グライダー（仮）
- 外灘・陸家嘴をグライダーで飛ぶ。目的はただ飛ぶだけ。
- 操作は画面ドラッグ。
- Three.js + OpenStreetMap建物データ。
- 学び中心。Gemini=設計壁打ち/勉強説明、本人=感覚の決定。
- 実装・確認・GitHub は Kiro Web で進める。main は直接触らず、作業ブランチ→PR でレビュー可能にする。
- 動作確認は `python -m http.server 8000` → `http://localhost:8000`（ビルドツールなしの素の ES モジュール）。

## コード構成（1-B でモジュール分割）
- `index.html` … DOM/HUD/スティック UI・importmap・`src/main.js` の読み込みのみ。
- `src/main.js` … シーン/レンダラー/カメラと各モジュールの組み立て統括＋アニメーションループ。
- `src/environment.js` … 空ドーム・PMREM環境マップ・霧・ライト・地面。昼/夕/夜の切り替えに備え
  `TWILIGHT` プリセット（空・霧・ライトのパラメータ一式）として集約。
- `src/river.js` … 黄浦江の水面、川の内外判定・岸エッジ取得、観光船用の中心線カーブ。
- `src/scenery.js` … 外灘の黄金護岸/遊歩道ライト、東岸の公園緑地帯、観光船、遠景ダミー街区。
- `src/roads.js` … 道路リボン（川横断除外）＋街灯。
- `src/facades.js` … 外壁/屋根マテリアル生成群・共有マテリアル一式・UVジェネレータ。
- `src/buildings.js` … 一般ビル描画＋屋上ディテール＋外灘の緑青屋根/時計塔アクセント。
  Step 2（OSMタグ拡張・overrides.json での1棟個別再現）の拡張起点は `chooseMaterials()`。
- `src/landmarks.js` … 4大ランドマーク（東方明珠塔/上海中心/SWFC/金茂）。
- `src/beacons.js` … 航空障害灯（追加ヘルパー＋ループでの点滅・距離減衰）。
- `src/glider.js` … グライダー機体。
- `src/controls.js` … 引っ張りスティック＋矢印/WASD 入力（操作感は維持対象）。
- `src/postfx.js` … トーンマッピング設定と Bloom（失敗時フォールバック）。
- `src/util.js` … 乱数・色・擬似AO・ポリゴン内判定。
- 注：`buildings.json` はコード未使用の統合前データ（そのまま保持）。
