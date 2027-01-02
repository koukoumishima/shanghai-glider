// Step 2-B-① : OSM タグ付きデータ(buildings_osm.json)から一般ビルを描画する。
// 旧 buildings.js(buildings0/1.json)の置き換え。既存4大ランドマークは除外し、
// hasParts 親は二重描画を避けて描かず、building:part は min_height..height で立体化する。
//
// ①の範囲: フットプリント差し替え・parts 立体化・ランドマーク除外・高さ推定・FPS確認まで。
// 素材/色フォールバックの精緻化・roof 形状・窓明かり等は ② 以降。今は既存 facades.js の
// 外灘/陸家嘴ルール(石造 / ガラス / 中低層)をそのまま流用する。
import * as THREE from 'three';
import { rand, mulberry32 } from './util.js';
import { createBuildingMaterials } from './facades.js';
import { addBeacon } from './beacons.js';
import { polyStats, shouldExcludeBuilding } from './buildings.js';

// data/overrides.json: buildings_osm.json を汚さず osm_id 単位で上書きする受け皿。
// 形式: [{ "osm_id":"way/123", "h":260, "colour":"#c9b79a", "material":"glass",
//          "roof":{"shape":"pyramidal","colour":"#4b8f7b"} }]
// 未配置(404)・空配列でもエラーなく動作。
async function loadOverrides(){
  try {
    const res = await fetch('data/overrides.json');
    if (!res.ok) return new Map();
    const list = await res.json();
    if (!Array.isArray(list)) return new Map();
    return new Map(list.filter(o => o && o.osm_id).map(o => [o.osm_id, o]));
  } catch (_) {
    return new Map();
  }
}

// カーテンウォール用の「完全不透明」color テクスチャ(白〜淡色ベース)と、
// 「点き始め」窓明かりの emissive テクスチャをペアで生成する。
//   ★ color は必ず不透明で塗りつぶす(透明領域 RGB=0 による黒潰れを防ぐ)。白基調なので
//     material.color を掛けても暗くならず、ガラスらしいフロア帯・方立・パネルのムラが出る。
let _winCache = null;
function curtainTextures(warm){
  const W = 256, H = 256;
  const colC = document.createElement('canvas'); colC.width = W; colC.height = H;
  const emiC = document.createElement('canvas'); emiC.width = W; emiC.height = H;
  const gc = colC.getContext('2d'), ge = emiC.getContext('2d');
  // color ベース: 不透明な淡色(ほぼ白)。material.color で着色される前提。
  gc.fillStyle = warm ? '#ece7df' : '#dfe6ee';
  gc.fillRect(0, 0, W, H);
  ge.fillStyle = '#000'; ge.fillRect(0, 0, W, H);

  const r = mulberry32(warm ? 7321 : 4517);
  const rows = 22, cols = 16, rh = H / rows, cw = W / cols;

  // パネルごとの明度ムラ(ガラスの反射の濃淡)
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const shade = 200 + Math.floor(r() * 46); // 200..245(不透明・明るめ)
      const tintB = warm ? shade - 6 : shade + 6;
      gc.fillStyle = `rgb(${shade},${shade},${tintB})`;
      gc.fillRect(col * cw + 1.2, row * rh + 1.2, cw - 2.4, rh - 2.4);
    }
  }
  // 水平マリオン(フロア帯): やや濃いライン
  gc.fillStyle = warm ? 'rgba(120,112,98,0.85)' : 'rgba(96,108,124,0.85)';
  for (let row = 0; row <= rows; row++) gc.fillRect(0, row * rh, W, 1.6);
  // 縦方立: 細め
  gc.fillStyle = warm ? 'rgba(130,122,108,0.55)' : 'rgba(104,116,132,0.55)';
  for (let col = 0; col <= cols; col++) gc.fillRect(col * cw, 0, 1.2, H);

  // 窓明かり(emissive): コントラスト・密度を上げ、明るい外壁でも光って見えるように。
  for (let row = 0; row < rows; row++) {
    const floorLit = r() < 0.45 ? 1.8 : 0.5;
    for (let col = 0; col < cols; col++) {
      const wx = col * cw + cw * 0.16, wy = row * rh + rh * 0.20;
      const ww = cw * 0.68, wh = rh * 0.56;
      if (r() < 0.2 * floorLit) {
        const pal = warm ? ['#ffd89a', '#ffe6bc', '#f7c983'] : ['#ffe0a6', '#cfe4f5', '#eadcba'];
        const c = pal[Math.floor(r() * pal.length)];
        ge.fillStyle = c; ge.globalAlpha = 0.75 + r() * 0.25;
        ge.fillRect(wx, wy, ww, wh); ge.globalAlpha = 1;
      }
    }
  }

  const map = new THREE.CanvasTexture(colC);
  const emi = new THREE.CanvasTexture(emiC);
  [map, emi].forEach(t => { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; });
  return { map, emi };
}
function getWindowTex(warm){
  if (!_winCache) _winCache = { warm: curtainTextures(true), cool: curtainTextures(false) };
  return warm ? _winCache.warm : _winCache.cool;
}

// OSM の building:colour / building:material からマテリアルを作る(キャッシュ)。
// glass 系は反射強め・金属感＋寒色窓、brick/stone/concrete はマット＋暖色小窓。
// 窓は emissive マップで「点き始め」を表現(薄暮で映える)。実寸 repeat で密度を出す。
const _osmMatCache = new Map();
// テクスチャ 1 タイル = 16 列 × 22 行の窓。実寸でパネル ~4m 角相当に割り当てる。
const TILE_W_M = 16 * 4.0;   // 1 タイルの実寸幅(m)  = 64m
const TILE_H_M = 22 * 3.6;   // 1 タイルの実寸高(m)  = 約79m(3.6m/フロア)
function osmTagMaterial(colour, material, h, area){
  const m = (material || '').toLowerCase();
  const isGlass = /glass|curtain|metal|steel|alumin/.test(m);
  // 高さビンは撤去(UV が実寸なので高さで分ける必要なし)。色・素材だけで共有=バケット削減。
  const key = `${colour || ''}|${m}|${isGlass ? 'g' : 's'}`;
  if (_osmMatCache.has(key)) return _osmMatCache.get(key);
  let color;
  try { color = new THREE.Color(colour || (isGlass ? '#9fb6c8' : '#b8b0a4')); }
  catch (_) { color = new THREE.Color(isGlass ? '#9fb6c8' : '#b8b0a4'); }
  // 明度・彩度の正規化: 暗すぎは黒沈み、鮮やかすぎはプラスチック感。薄暮のガラス向けに調整。
  const hsl = { h: 0, s: 0, l: 0 }; color.getHSL(hsl);
  let s = hsl.s, l = hsl.l;
  if (l < 0.30) l = 0.36;                       // 暗すぎ→底上げ
  if (isGlass && s > 0.45) s = 0.45;            // 鮮やかすぎ(#CFB53B 等)→彩度を落とす
  if (isGlass) l = Math.min(Math.max(l, 0.5), 0.74); // ガラスは明るめレンジへ
  color.setHSL(hsl.h, s, l);

  const tex = getWindowTex(!isGlass);           // 石造系=暖色窓、ガラス=寒色窓
  // ★ buildWallGeo の UV は実寸メートル(U=外周m, V=worldY)。よって repeat は 1/タイル実寸。
  //   facades.js と同じ実寸基準。以前は repeat=3〜数百で大量タイル化しミップ潰れ→無地化していた。
  const repU = 1 / TILE_W_M, repV = 1 / TILE_H_M;
  const map = tex.map.clone(); map.needsUpdate = true; map.repeat.set(repU, repV);
  const emi = tex.emi.clone(); emi.needsUpdate = true; emi.repeat.set(repU, repV);
  const mat = new THREE.MeshStandardMaterial({
    color, map,
    emissive: 0xffffff, emissiveMap: emi,
    // 夜景: 窓 emissive をやや抑えて均一な明るさを緩和(黄金寄り窓＋落ち着いたガラス)
    emissiveIntensity: isGlass ? 0.7 : 0.6,
    roughness: isGlass ? 0.26 : (/brick|stone/.test(m) ? 0.88 : 0.72),
    metalness: isGlass ? 0.52 : 0.08,
    envMapIntensity: isGlass ? 1.2 : 0.45,
    vertexColors: true,   // 頂点カラー疑似AO を反映
  });
  _osmMatCache.set(key, mat);
  return mat;
}

// height が無い建物の推定。h_src/levels/面積/エリアから決定論的に決める。
// 1) levels あり → levels × 階高 + 基礎。中国の実階高はやや高め(3.5m)に。
// 2) levels も無し → エリア×フットプリント面積のゆるい推定(単調さ回避に微小乱数)。
const LEVEL_H = 3.5;   // 1 層あたり(m)
const BASE_H = 4.0;    // 1 階ぶんの下駄(m)

function estimateHeight(rec, st, isBund){
  // 実測 height はそのまま
  if (rec.h != null && rec.h_src === 'height') return rec.h;
  // levels 由来(fetch 側は 3.2 換算だったので、ここで levels から 3.5 で再計算)
  const levels = rec.levels;
  if (levels != null && levels > 0) return Math.round(levels * LEVEL_H + BASE_H);
  // h が levels 由来で levels 欠損のレアケースは、その h を尊重
  if (rec.h != null) return rec.h;
  // 面積ベースの推定(決定論乱数で自然なばらつき)
  const a = st.area;
  const jitter = 0.85 + rand() * 0.5; // 0.85〜1.35
  if (isBund) {
    // 外灘(西岸)歴史建築帯: 低め 14〜48m
    return Math.round(Math.min(48, Math.max(14, 14 + Math.sqrt(a) * 0.55)) * jitter);
  }
  // 陸家嘴/その他: 面積が大きいほど高層寄り 15〜95m
  return Math.round(Math.min(95, Math.max(15, 12 + Math.sqrt(a) * 0.9)) * jitter);
}

// 壁と屋根を「それぞれ単一マテリアルの別ジオメトリ」として作る。
// こうすると mergeGeometries(...,false) で安全にマージでき、2マテリアルグループの
// materialIndex 連番化によるメッシュ脱落バグ(約2,200棟消失)を回避できる。
// 壁 UV は metricUVGenerator と同じ実寸(U=外周距離, V=ワールドY)で帯テクスチャを合わせる。
// ワールド座標規約(旧 addExtruded 相当):
//   旧: shape(x,-z) を ExtrudeGeometry → rotateX(-π/2) でワールド (x, 高さ, +z) に写る。
//   → OSM の z はワールド z にそのまま対応。屋根はこの規約。
//   壁も同じ『ワールド Z = +z』に合わせる(以前は -z で屋根と南北反転し、壁が屋根から
//   ズレて浮く/川にまたがる原因になっていた)。
function signedArea(poly){
  let a = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % n];
    a += x1 * z2 - x2 * z1;
  }
  return a * 0.5;
}

function buildWallGeo(poly, yBottom, yTop){
  if (!(yTop > yBottom)) return null;             // 高さ反転/ゼロはスキップ
  const depth = yTop - yBottom;
  if (depth <= 0.5) return null;

  // 巻き順を CCW に正規化。この座標系(+Z が手前, +Y 俯瞰)では signedArea<0 が CCW。
  //   辺 A->B, dx=bx-ax, dz=bz-az の外向き法線は (-dz, 0, dx)/len。
  //   三角形 (a0,b0,b1),(a0,b1,a1)(a0/b0=yBottom, a1/b1=yTop) で外向き面になる(数値検証済)。
  let ring = poly;
  if (signedArea(poly) > 0) ring = poly.slice().reverse();  // ★ >0 のとき反転して <0(CCW)へ

  const pos = [], nor = [], uv = [], col = [], idx = [];
  let perim = 0;
  const n = ring.length;
  // 頂点カラー疑似AO: y=0 で 0.42、y>=AO_TOP(22m) で 1.0 の明度。接地を重く見せる。
  const AO_TOP = 22, AO_MIN = 0.42;
  const aoAt = (y) => AO_MIN + (1 - AO_MIN) * Math.min(Math.max((y - 0) / AO_TOP, 0), 1);
  for (let i = 0; i < n; i++) {
    const [x1, z1] = ring[i];
    const [x2, z2] = ring[(i + 1) % n];
    if (!Number.isFinite(x1) || !Number.isFinite(z1) ||
        !Number.isFinite(x2) || !Number.isFinite(z2)) continue; // NaN/Inf 防御
    const ax = x1, az = z1, bx = x2, bz = z2;     // ワールド Z = +z(屋根と一致)
    const dx = bx - ax, dz = bz - az;
    const segLen = Math.hypot(dx, dz);
    if (!(segLen > 1e-4)) continue;               // 重複頂点/極短辺スキップ(0割り防止)
    const nx = -dz / segLen, nz = dx / segLen;    // 外向き法線(Y=0)
    const u0 = perim, u1 = perim + segLen;
    perim += segLen;
    const base = pos.length / 3;
    const cb = aoAt(yBottom), ct = aoAt(yTop);    // 下端/上端の AO 明度
    // a0,b0(下) a1,b1(上)
    pos.push(ax, yBottom, az,  bx, yBottom, bz,  bx, yTop, bz,  ax, yTop, az);
    nor.push(nx, 0, nz,  nx, 0, nz,  nx, 0, nz,  nx, 0, nz);
    uv.push(u0, yBottom,  u1, yBottom,  u1, yTop,  u0, yTop);
    col.push(cb, cb, cb,  cb, cb, cb,  ct, ct, ct,  ct, ct, ct);
    // 外向き三角形: (a0,b0,b1),(a0,b1,a1) = base,base+1,base+2 / base,base+2,base+3
    idx.push(base, base + 1, base + 2,  base, base + 2, base + 3);
  }
  if (pos.length === 0) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); // 頂点カラー疑似AO
  g.setIndex(idx);
  return finalizeGeo(g, 'wall');
}

function buildRoofGeo(poly, yTop){
  if (!Number.isFinite(yTop)) return null;
  // 旧 addExtruded と同じ shape(x,-z)+rotateX(-π/2) でワールド (x, yTop, +z)。屋根は不変。
  const shape = new THREE.Shape();
  poly.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(-Math.PI / 2);
  g.translate(0, yTop, 0);
  return finalizeGeo(g, 'roof');
}

// NaN 検査 ＋ boundingSphere。NaN があれば警告し null(破損ジオメトリを混ぜない)。
function finalizeGeo(g, kind){
  const attrs = [g.getAttribute('position'), g.getAttribute('normal'), g.getAttribute('uv')];
  for (const attr of attrs) {
    if (!attr) continue;
    const a = attr.array;
    for (let i = 0; i < a.length; i++) {
      if (!Number.isFinite(a[i])) {
        console.warn(`buildingsOsm: ${kind} geometry に NaN/Inf を検出→破棄`);
        g.dispose && g.dispose();
        return null;
      }
    }
  }
  g.computeBoundingSphere();
  return g;
}

export async function buildBuildingsOsm(scene, river){
  const { getRiverEdgesAtZ } = river;
  const { bundRoofMat, ljzRoofMat, bundWallMats, ljzHighWallMats, ljzMidLowWallMats }
    = createBuildingMaterials();
  // 壁マテリアルは頂点カラー疑似AOを反映(屋根マテリアルは color 属性を持たないので触らない)。
  for (const wm of [...bundWallMats, ...ljzHighWallMats, ...ljzMidLowWallMats]) {
    wm.vertexColors = true; wm.needsUpdate = true;
  }
  const { mergeGeometries } = await import('three/addons/utils/BufferGeometryUtils.js');

  // 切り分けスイッチ: URL に ?nomerge=1 があればマージせず個別メッシュで描画する。
  const NO_MERGE = (typeof location !== 'undefined')
    && /(?:^|[?&])nomerge=1(?:&|$)/.test(location.search || '');

  const data = await (await fetch('buildings_osm.json')).json();
  const overrides = await loadOverrides();

  // ドローコール削減 ＋ 消失バグ回避:
  // 壁と屋根を「単一マテリアルのバケット」に分けて貯め、mergeGeometries(geos, false)
  // でマテリアルごとに 1 メッシュへマージする(2マテリアルグループのマージは使わない)。
  const buckets = new Map(); // material -> { mat, kind, geos:[] }
  function bucketFor(mat, kind){
    let b = buckets.get(mat);
    if (!b) { b = { mat, kind, geos: [] }; buckets.set(mat, b); }
    return b;
  }
  let queuedWall = 0, queuedRoof = 0, pairSkipped = 0;
  // 壁と屋根はペアで追加。壁が作れない(null/頂点0/NaN破棄)場合は屋根も追加せず、
  // 屋根だけが空中に孤立しないようにする。戻り値: 壁が成立したか(屋上ディテールの可否)。
  function queueExtruded(poly, yBottom, yTop, wallMat, roofMat){
    const wg = buildWallGeo(poly, yBottom, yTop);
    if (!wg) { pairSkipped++; return false; }     // 壁不成立 → 屋根もスキップ
    bucketFor(wallMat, 'wall').geos.push(wg); queuedWall++;
    const rg = buildRoofGeo(poly, yTop);
    if (rg) { bucketFor(roofMat, 'roof').geos.push(rg); queuedRoof++; }
    return true;
  }

  const parapetTransforms = [];
  const hvacTransforms = [];
  const hvacColors = [];
  const bundCopperCandidates = [];
  let excludedCount = 0;
  let skippedParents = 0;
  let drawnPlain = 0;
  let drawnParts = 0;
  let overriddenCount = 0;
  let taggedMatCount = 0;
  let roofShapes = 0;
  const roofShapeGroups = [];   // {shape, cx, cz, radius, h, angle, colour}

  function pushParapetEdges(poly, h, thickness, pHeight, minLen = 8){
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const [x1, z1] = poly[i], [x2, z2] = poly[(i + 1) % n];
      const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
      if (len < minLen) continue;
      parapetTransforms.push({
        x: (x1 + x2) * 0.5, y: h + pHeight * 0.5, z: (z1 + z2) * 0.5,
        sx: len + thickness * 0.4, sy: pHeight, sz: thickness, ry: -Math.atan2(dz, dx)
      });
    }
  }

  // 外壁・屋根マテリアル選択。
  // 優先順: ① building:colour/material(実タグ or override) → ② エリア/高さのフォールバック。
  function chooseMaterials(rec, h, isBund){
    const colour = rec.colour;
    const material = rec.material;
    if (colour || material) {
      taggedMatCount++;
      const wallMat = osmTagMaterial(colour, material, h, rec.__area || 0);
      return { roofMat: isBund ? bundRoofMat : ljzRoofMat, wallMat };
    }
    if (isBund) {
      return { roofMat: bundRoofMat, wallMat: bundWallMats[Math.floor(rand() * bundWallMats.length)] };
    } else if (h >= 75) {
      return { roofMat: ljzRoofMat, wallMat: ljzHighWallMats[Math.floor(rand() * ljzHighWallMats.length)] };
    }
    return { roofMat: ljzRoofMat, wallMat: ljzMidLowWallMats[Math.floor(rand() * ljzMidLowWallMats.length)] };
  }

  for (let idx = 0; idx < data.length; idx++) {
    let rec = data[idx];
    // overrides.json による上書き(osm_id 一致。本体 JSON は汚さない)
    const ov = rec.osm_id && overrides.get(rec.osm_id);
    if (ov) { rec = { ...rec, ...ov, roof: ov.roof || rec.roof }; overriddenCount++; }
    // hasParts 親は part 群で表現されるので描かない(二重描画防止)
    if (rec.hasParts) { skippedParents++; continue; }

    const poly = rec.p;
    if (!poly || poly.length < 3) continue;
    const st = polyStats(poly);

    // 既存4大ランドマークと重なる OSM ビルは除外(手作りモデルと二重化しない)
    if (shouldExcludeBuilding(poly, st.cx, st.cz)) { excludedCount++; continue; }

    const edges = getRiverEdgesAtZ(st.cz);
    const isBund = !!(edges && st.cx < edges[0]);
    const distFromWestBank = isBund ? (edges[0] - st.cx) : Infinity;

    const h = estimateHeight(rec, st, isBund);
    if (h == null || h <= 0) continue;

    if (rec.part) {
      // building:part: min_height..height を立体化(床を浮かせる)
      const yBottom = (rec.min_h != null) ? rec.min_h : 0;
      const pm = chooseMaterials(rec, h, isBund);
      if (queueExtruded(poly, yBottom, h, pm.wallMat, pm.roofMat)) drawnParts++;
      // part 群は親の屋上扱いが難しいので ① では屋上ディテールを付けない
      continue;
    }

    const { roofMat, wallMat } = chooseMaterials(rec, h, isBund);
    // 壁が成立しなければ屋上ディテールも付けない(孤立パラペット防止)
    if (!queueExtruded(poly, 0, h, wallMat, roofMat)) continue;
    drawnPlain++;

    // roof:shape があれば屋根形状を記録(後でまとめて生成)
    const rshape = rec.roof && rec.roof.shape;
    if (rshape && /pyramidal|dome|gabled|hipped|conical|onion/.test(rshape)
        && st.spanX >= 8 && st.spanZ >= 8) {
      roofShapeGroups.push({
        shape: rshape, cx: st.cx, cz: st.cz,
        radius: Math.min(st.spanX, st.spanZ) * 0.5,
        h, angle: st.angle,
        colour: rec.roof.colour || (rec.roof.material === 'copper' ? '#4b8f7b' : '#556070'),
        roofHeight: rec.roof.height || null,
      });
      roofShapes++;
    }

    // 屋上ディテール(既存 buildings.js と同等のルール)
    if (isBund) {
      if (st.area > 180) pushParapetEdges(poly, h, 1.3, 1.8, 7);
      if (st.area > 420 && rand() < 0.65) {
        hvacTransforms.push({
          x: st.cx + (rand() - 0.5) * 4, y: h + 2.2, z: st.cz + (rand() - 0.5) * 4,
          sx: Math.min(12, Math.sqrt(st.area) * 0.24), sy: 3.4 + rand() * 3.0,
          sz: Math.min(10, Math.sqrt(st.area) * 0.20), ry: -st.angle
        });
        hvacColors.push(0x9a9184);
      }
      // 外灘川沿いの緑青(銅)屋根・時計塔アクセント候補(旧 buildings.js から復活)
      if (distFromWestBank < 260 && h >= 16 && h <= 52 && st.area >= 320 && st.area <= 4200
          && st.spanX >= 16 && st.spanZ >= 16) {
        bundCopperCandidates.push({ ...st, h });
      }
    } else if (h >= 75) {
      pushParapetEdges(poly, h, 1.8, 3.2, 8);
      const coreW = Math.min(16, Math.sqrt(st.area) * 0.28);
      hvacTransforms.push({ x: st.cx, y: h + 3.0, z: st.cz, sx: coreW, sy: 5.5 + rand() * 4.5, sz: coreW * 0.85, ry: -st.angle });
      hvacColors.push(0x69707a);
      addBeacon(scene, st.cx, h + 9.5, st.cz, 0.95, idx * 0.7);
    } else if (st.area > 180) {
      const count = st.area > 1100 ? 3 : st.area > 500 ? 2 : 1;
      const baseScale = Math.sqrt(st.area);
      for (let k = 0; k < count; k++) {
        const off = (k - (count - 1) * 0.5) * Math.min(10, baseScale * 0.22);
        hvacTransforms.push({
          x: st.cx + Math.cos(st.angle) * off + (rand() - 0.5) * 2.5,
          y: h + 1.4,
          z: st.cz + Math.sin(st.angle) * off + (rand() - 0.5) * 2.5,
          sx: 3.2 + rand() * 4.8, sy: 2.2 + rand() * 2.6, sz: 3.0 + rand() * 4.2, ry: -st.angle
        });
        hvacColors.push(rand() > 0.5 ? 0x868d96 : 0x626972);
      }
    }
  }

  // マージ前の厳格化: バケット内の全ジオメトリの属性(position/uv)と index 有無を統一。
  // 1 つでも index なしがあれば全て非 index 化し、mergeGeometries の失敗要因を潰す。
  function normalizeBucket(geos){
    const anyNoIndex = geos.some(g => !g.index);
    // バケット内で color 属性の有無が混在すると merge が壊れる。統一する。
    const anyColor = geos.some(g => g.getAttribute('color'));
    return geos.map(g => {
      if (anyNoIndex && g.index) g = g.toNonIndexed();
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      // color が一部だけにある場合、無い側へ白(1,1,1)の color を補ってバッファ構成を揃える。
      if (anyColor && !g.getAttribute('color')) {
        const cnt = g.getAttribute('position').count;
        const arr = new Float32Array(cnt * 3).fill(1);
        g.setAttribute('color', new THREE.Float32BufferAttribute(arr, 3));
      }
      // 属性は position/normal/uv(+color) のみに統一
      const keep = anyColor ? ['position', 'normal', 'uv', 'color'] : ['position', 'normal', 'uv'];
      for (const name of Object.keys(g.attributes)) {
        if (!keep.includes(name)) g.deleteAttribute(name);
      }
      return g;
    });
  }

  function geoHasNaN(g){
    for (const name of ['position', 'normal', 'uv']) {
      const attr = g.getAttribute(name);
      if (!attr) continue;
      const a = attr.array;
      for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return true;
    }
    return false;
  }
  function triCount(g){
    const idx = g.index ? g.index.count : (g.getAttribute('position')?.count || 0);
    return Math.floor(idx / 3);
  }

  // マテリアル(単一)ごとにマージ。?nomerge=1 なら個別メッシュで描画(切り分け用)。
  let mergedMeshes = 0, mergedTris = 0, mergedGeosTotal = 0, individualMeshes = 0;
  const bucketReport = [];
  for (const bucket of buckets.values()) {
    if (bucket.geos.length === 0) continue;
    mergedGeosTotal += bucket.geos.length;
    const mat = bucket.mat;
    const matName = mat.name || mat.uuid.slice(0, 8);
    const geos = normalizeBucket(bucket.geos);
    const hasNaN = geos.some(geoHasNaN);
    let verts = 0; geos.forEach(g => { verts += g.getAttribute('position')?.count || 0; });

    let mergedOk = false, sphereRadius = 0;
    if (!NO_MERGE && !hasNaN) {
      let merged = null;
      try { merged = mergeGeometries(geos, false); }
      catch (e) { console.warn('buildingsOsm: mergeGeometries 例外', matName, e); merged = null; }
      if (merged) {
        merged.computeBoundingSphere();
        sphereRadius = merged.boundingSphere ? merged.boundingSphere.radius : 0;
        scene.add(new THREE.Mesh(merged, mat));
        mergedMeshes++; mergedOk = true;
        mergedTris += triCount(merged);
        geos.forEach(g => g.dispose && g.dispose());
      } else {
        console.warn(`buildingsOsm: merge 失敗→個別メッシュへ (mat=${matName}, geos=${geos.length})`);
      }
    }
    if (!mergedOk) {
      // NO_MERGE / NaN / merge失敗 はすべて個別メッシュで確実に描画(脱落させない)。
      geos.forEach(g => { scene.add(new THREE.Mesh(g, mat)); mergedTris += triCount(g); });
      individualMeshes += geos.length;
    }
    bucketReport.push({
      kind: bucket.kind, matName, geos: geos.length, verts,
      merged: mergedOk, hasNaN,
      sphereRadius: +sphereRadius.toFixed(1),
      transparent: !!mat.transparent, side: mat.side,
    });
  }
  // 脱落していないことの検証ログ。console.log で確実に出す(Info フィルタに依存しない)。
  console.log('buildingsOsm merge:', {
    noMerge: NO_MERGE, drawnPlain, drawnParts, queuedWall, queuedRoof, pairSkipped,
    mergeSourceGeos: mergedGeosTotal, mergedMeshes, individualMeshes, mergedTris
  });
  // バケット一覧は console.table で見やすく(未対応環境は console.log にフォールバック)。
  if (typeof console.table === 'function') console.table(bucketReport);
  else console.log('buildingsOsm buckets', bucketReport);

  if (parapetTransforms.length > 0) {
    const inst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0x7a7874, roughness: 0.82, metalness: 0.14 }),
      parapetTransforms.length
    );
    const d = new THREE.Object3D();
    parapetTransforms.forEach((p, i) => {
      d.position.set(p.x, p.y, p.z); d.rotation.set(0, p.ry, 0); d.scale.set(p.sx, p.sy, p.sz); d.updateMatrix();
      inst.setMatrixAt(i, d.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    scene.add(inst);
  }
  if (hvacTransforms.length > 0) {
    const inst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.72, metalness: 0.22 }),
      hvacTransforms.length
    );
    const d = new THREE.Object3D(), c = new THREE.Color();
    hvacTransforms.forEach((p, i) => {
      d.position.set(p.x, p.y, p.z); d.rotation.set(0, p.ry, 0); d.scale.set(p.sx, p.sy, p.sz); d.updateMatrix();
      inst.setMatrixAt(i, d.matrix); c.setHex(hvacColors[i]); inst.setColorAt(i, c);
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    scene.add(inst);
  }

  buildBundCopperAccents(scene, bundCopperCandidates);
  buildRoofShapes(scene, roofShapeGroups);

  return {
    totalRecords: data.length,
    drawnPlain, drawnParts,
    skippedParents, excludedCount,
    overriddenCount, taggedMatCount, roofShapes,
    copperAccents: Math.min(6, bundCopperCandidates.length),
    mergedMeshes
  };
}

// roof:shape 群をまとめて生成。pyramidal/conical→コーン, dome/onion→半球, gabled/hipped→簡易寄棟。
function buildRoofShapes(scene, groups){
  if (groups.length === 0) return;
  for (const r of groups) {
    let mat;
    try { mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(r.colour), roughness: 0.7, metalness: 0.25, envMapIntensity: 0.7 }); }
    catch (_) { mat = new THREE.MeshStandardMaterial({ color: 0x556070, roughness: 0.7, metalness: 0.25 }); }
    const rh = r.roofHeight || Math.min(r.radius * 1.1, 18);
    let mesh;
    if (/dome|onion/.test(r.shape)) {
      mesh = new THREE.Mesh(new THREE.SphereGeometry(r.radius, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), mat);
      mesh.position.set(r.cx, r.h, r.cz);
    } else if (/gabled|hipped/.test(r.shape)) {
      // 簡易寄棟: 底面 2R 角錐を少し潰した四角錐
      mesh = new THREE.Mesh(new THREE.ConeGeometry(r.radius * 1.05, rh, 4), mat);
      mesh.position.set(r.cx, r.h + rh * 0.5, r.cz);
      mesh.rotation.y = -r.angle + Math.PI / 4;
    } else { // pyramidal / conical
      const seg = /conical/.test(r.shape) ? 16 : 4;
      mesh = new THREE.Mesh(new THREE.ConeGeometry(r.radius, rh, seg), mat);
      mesh.position.set(r.cx, r.h + rh * 0.5, r.cz);
      if (seg === 4) mesh.rotation.y = -r.angle + Math.PI / 4;
    }
    scene.add(mesh);
  }
}

// 外灘川沿いの緑青(銅)ピラミッド屋根・時計塔風アクセント(最大6棟)。旧 buildings.js 相当。
function buildBundCopperAccents(scene, cands){
  if (cands.length === 0) return;
  const copperMat = new THREE.MeshStandardMaterial({ color: 0x4b8f7b, roughness: 0.42, metalness: 0.38, envMapIntensity: 0.9 });
  const stoneAccentMat = new THREE.MeshStandardMaterial({ color: 0xd0c2a9, roughness: 0.78, metalness: 0.08 });
  const clockFaceMat = new THREE.MeshStandardMaterial({ color: 0xf4dfb4, emissive: 0xffd17c, emissiveIntensity: 0.52, roughness: 0.5 });

  cands.sort((a, b) => a.cz - b.cz);
  const chosen = [];
  for (const c of cands) {
    if (chosen.every(o => Math.hypot(o.cx - c.cx, o.cz - c.cz) > 165)) {
      chosen.push(c);
      if (chosen.length >= 6) break;
    }
  }
  chosen.forEach((b, i) => {
    const g = new THREE.Group();
    g.position.set(b.cx, b.h, b.cz); g.rotation.y = -b.angle;
    const baseR = Math.min(11, Math.sqrt(b.area) * 0.24);
    if (i === 1 || i === 4) {
      const towerH = 18;
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(baseR * 1.15, towerH, baseR * 1.15), stoneAccentMat);
      shaft.position.y = towerH * 0.5; g.add(shaft);
      const faceGeo = new THREE.CircleGeometry(baseR * 0.34, 16);
      const fd = baseR * 0.59;
      [[0, 0, fd, 0], [0, 0, -fd, Math.PI], [fd, 0, 0, Math.PI / 2], [-fd, 0, 0, -Math.PI / 2]].forEach(([x, y, z, ry]) => {
        const f = new THREE.Mesh(faceGeo, clockFaceMat);
        f.position.set(x, towerH - 5.2, z); f.rotation.y = ry; g.add(f);
      });
      const cap = new THREE.Mesh(new THREE.ConeGeometry(baseR * 0.92, 13, 4), copperMat);
      cap.position.y = towerH + 6.5; cap.rotation.y = Math.PI / 4; g.add(cap);
    } else {
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(baseR * 1.55, 3.2, baseR * 1.55), stoneAccentMat);
      plinth.position.y = 1.6; g.add(plinth);
      const pyr = new THREE.Mesh(new THREE.ConeGeometry(baseR * 1.25, 16, 4), copperMat);
      pyr.position.y = 3.2 + 8; pyr.rotation.y = Math.PI / 4; g.add(pyr);
      const finial = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.7, 5.5, 6), copperMat);
      finial.position.y = 3.2 + 16 + 2.5; g.add(finial);
    }
    scene.add(g);
  });
}
