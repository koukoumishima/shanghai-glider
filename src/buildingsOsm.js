// Step 2-B-① : OSM タグ付きデータ(buildings_osm.json)から一般ビルを描画する。
// 旧 buildings.js(buildings0/1.json)の置き換え。既存4大ランドマークは除外し、
// hasParts 親は二重描画を避けて描かず、building:part は min_height..height で立体化する。
//
// ①の範囲: フットプリント差し替え・parts 立体化・ランドマーク除外・高さ推定・FPS確認まで。
// 素材/色フォールバックの精緻化・roof 形状・窓明かり等は ② 以降。今は既存 facades.js の
// 外灘/陸家嘴ルール(石造 / ガラス / 中低層)をそのまま流用する。
import * as THREE from 'three';
import { rand } from './util.js';
import { metricUVGenerator, createBuildingMaterials } from './facades.js';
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

// OSM の building:colour / building:material からマテリアルを作る(キャッシュ)。
// glass 系は反射強め・金属感、brick/stone/concrete はマット。色は CSS 色を採用。
const _osmMatCache = new Map();
function osmTagMaterial(colour, material){
  const key = `${colour || ''}|${material || ''}`;
  if (_osmMatCache.has(key)) return _osmMatCache.get(key);
  const m = (material || '').toLowerCase();
  const isGlass = /glass|curtain|metal|steel|alumin/.test(m);
  let color;
  try { color = new THREE.Color(colour || (isGlass ? '#8fb0c8' : '#b8b0a4')); }
  catch (_) { color = new THREE.Color(isGlass ? '#8fb0c8' : '#b8b0a4'); }
  const mat = new THREE.MeshStandardMaterial({
    color,
    roughness: isGlass ? 0.18 : (/brick|stone/.test(m) ? 0.88 : 0.72),
    metalness: isGlass ? 0.72 : 0.08,
    envMapIntensity: isGlass ? 1.5 : 0.5,
    emissive: 0x000000,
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

function addExtruded(scene, poly, yBottom, yTop, wallMat, roofMat){
  const depth = yTop - yBottom;
  if (depth <= 0.5) return null;
  const shape = new THREE.Shape();
  poly.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: false, UVGenerator: metricUVGenerator
  });
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, [roofMat, wallMat]);
  mesh.position.y = yBottom; // 押し出しは 0..depth を作るので床面へ平行移動
  scene.add(mesh);
  return mesh;
}

export async function buildBuildingsOsm(scene, river){
  const { getRiverEdgesAtZ } = river;
  const { bundRoofMat, ljzRoofMat, bundWallMats, ljzHighWallMats, ljzMidLowWallMats }
    = createBuildingMaterials();

  const data = await (await fetch('buildings_osm.json')).json();
  const overrides = await loadOverrides();

  const parapetTransforms = [];
  const hvacTransforms = [];
  const hvacColors = [];
  let excludedCount = 0;
  let skippedParents = 0;
  let drawnPlain = 0;
  let drawnParts = 0;
  let overriddenCount = 0;
  let taggedMatCount = 0;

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
      const wallMat = osmTagMaterial(colour, material);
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

    const h = estimateHeight(rec, st, isBund);
    if (h == null || h <= 0) continue;

    if (rec.part) {
      // building:part: min_height..height を立体化(床を浮かせる)
      const yBottom = (rec.min_h != null) ? rec.min_h : 0;
      const pm = chooseMaterials(rec, h, isBund);
      addExtruded(scene, poly, yBottom, h, pm.wallMat, pm.roofMat);
      drawnParts++;
      // part 群は親の屋上扱いが難しいので ① では屋上ディテールを付けない
      continue;
    }

    const { roofMat, wallMat } = chooseMaterials(rec, h, isBund);
    addExtruded(scene, poly, 0, h, wallMat, roofMat);
    drawnPlain++;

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

  return {
    totalRecords: data.length,
    drawnPlain, drawnParts,
    skippedParents, excludedCount,
    overriddenCount, taggedMatCount
  };
}
