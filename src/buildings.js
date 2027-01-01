// 一般ビル：OSM フットプリント(p=ポリゴン, h=高さ)を押し出し、外灘/陸家嘴のルールで
// 外壁・屋根マテリアルを割り当て、屋上ディテール（パラペット・HVAC・障害灯）を付ける。
// さらに外灘川沿いの緑青ピラミッド屋根・時計塔風アクセント（6棟）を配置する。
//
// 【Step 2 拡張メモ】
// buildings0/1.json は現状 p(座標) と h(高さ) のみ。今後 Overpass から
// building:part / 名前 / 外壁色・素材 / 屋根形状 を取り込む際は:
//   - 各建物 b に color/material/roof 等の属性を持たせ、pickWallMaterial() を属性駆動にする
//   - 1棟個別再現は overrides（id または座標で一致）で wallMat/高さ/ディテールを差し替える
// という拡張点をこのモジュールに集約する。下記 chooseMaterials() がその起点。
import * as THREE from 'three';
import { rand, pointInPoly, makeGlowColor } from './util.js';
import { metricUVGenerator, createBuildingMaterials } from './facades.js';
import { addBeacon } from './beacons.js';

// 4大ランドマーク（重複 OSM ビルの除外に使用）
export const LANDMARKS = [
  { name: 'pearl', x: -214, z: -453, excludeRadius: 50 },
  { name: 'shanghaiTower', x: 124, z: -60, excludeRadius: 52 },
  { name: 'swfc', x: 284, z: -177, excludeRadius: 42 },
  { name: 'jinMao', x: 132, z: -251, excludeRadius: 45 },
];

export function polyStats(poly){
  let sx = 0, sz = 0, area2 = 0, minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  let bestLen = 0, bestAng = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const [x, z] = poly[i], [nx, nz] = poly[(i + 1) % n];
    sx += x; sz += z; area2 += x * nz - nx * z;
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    const len = Math.hypot(nx - x, nz - z);
    if (len > bestLen) { bestLen = len; bestAng = Math.atan2(nz - z, nx - x); }
  }
  return { cx: sx / n, cz: sz / n, area: Math.abs(area2) * 0.5, spanX: maxX - minX, spanZ: maxZ - minZ, angle: bestAng };
}

export function shouldExcludeBuilding(poly, cx, cz){
  for (const lm of LANDMARKS) {
    if (pointInPoly(lm.x, lm.z, poly)) return lm.name;
    if (Math.hypot(cx - lm.x, cz - lm.z) < lm.excludeRadius) return lm.name;
  }
  return null;
}

export async function buildBuildings(scene, river){
  const { getRiverEdgesAtZ } = river;
  const mats = createBuildingMaterials();
  const { bundRoofMat, ljzRoofMat, bundWallMats, ljzHighWallMats, ljzMidLowWallMats } = mats;

  const buildings = [
    ...(await (await fetch('buildings0.json')).json()),
    ...(await (await fetch('buildings1.json')).json())
  ];

  const parapetTransforms = [];
  const hvacTransforms = [];
  const hvacColors = [];
  const bundCopperCandidates = [];
  let excludedCount = 0;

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

  // 外壁・屋根マテリアルの選択（Step 2 で属性/overrides 駆動にする拡張起点）
  function chooseMaterials(b, isBund){
    if (isBund) {
      return { roofMat: bundRoofMat, wallMat: bundWallMats[Math.floor(rand() * bundWallMats.length)] };
    } else if (b.h >= 75) {
      return { roofMat: ljzRoofMat, wallMat: ljzHighWallMats[Math.floor(rand() * ljzHighWallMats.length)] };
    }
    return { roofMat: ljzRoofMat, wallMat: ljzMidLowWallMats[Math.floor(rand() * ljzMidLowWallMats.length)] };
  }

  for (let idx = 0; idx < buildings.length; idx++) {
    const b = buildings[idx];
    const st = polyStats(b.p);
    if (shouldExcludeBuilding(b.p, st.cx, st.cz)) { excludedCount++; continue; }

    const edges = getRiverEdgesAtZ(st.cz);
    const isBund = !!(edges && st.cx < edges[0]);
    const distFromWestBank = isBund ? (edges[0] - st.cx) : Infinity;

    const { roofMat, wallMat } = chooseMaterials(b, isBund);

    const shape = new THREE.Shape();
    b.p.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
    const geo = new THREE.ExtrudeGeometry(shape, { depth: b.h, bevelEnabled: false, UVGenerator: metricUVGenerator });
    geo.rotateX(-Math.PI / 2);
    scene.add(new THREE.Mesh(geo, [roofMat, wallMat]));

    if (isBund) {
      if (st.area > 180) pushParapetEdges(b.p, b.h, 1.3, 1.8, 7);
      if (st.area > 420 && rand() < 0.65) {
        hvacTransforms.push({
          x: st.cx + (rand() - 0.5) * 4, y: b.h + 2.2, z: st.cz + (rand() - 0.5) * 4,
          sx: Math.min(12, Math.sqrt(st.area) * 0.24), sy: 3.4 + rand() * 3.0, sz: Math.min(10, Math.sqrt(st.area) * 0.20), ry: -st.angle
        });
        hvacColors.push(0x9a9184);
      }
      if (distFromWestBank < 260 && b.h >= 16 && b.h <= 52 && st.area >= 320 && st.area <= 4200 && st.spanX >= 16 && st.spanZ >= 16) {
        bundCopperCandidates.push({ ...st, h: b.h });
      }
    } else if (b.h >= 75) {
      pushParapetEdges(b.p, b.h, 1.8, 3.2, 8);
      const coreW = Math.min(16, Math.sqrt(st.area) * 0.28);
      hvacTransforms.push({ x: st.cx, y: b.h + 3.0, z: st.cz, sx: coreW, sy: 5.5 + rand() * 4.5, sz: coreW * 0.85, ry: -st.angle });
      hvacColors.push(0x69707a);
      addBeacon(scene, st.cx, b.h + 9.5, st.cz, 0.95, idx * 0.7);
    } else if (st.area > 180) {
      const count = st.area > 1100 ? 3 : st.area > 500 ? 2 : 1;
      const baseScale = Math.sqrt(st.area);
      for (let k = 0; k < count; k++) {
        const off = (k - (count - 1) * 0.5) * Math.min(10, baseScale * 0.22);
        hvacTransforms.push({
          x: st.cx + Math.cos(st.angle) * off + (rand() - 0.5) * 2.5,
          y: b.h + 1.4,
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

  buildBundCopperAccents(scene, bundCopperCandidates);

  return { totalBuildings: buildings.length, excludedCount };
}

// 外灘川沿いの緑青ピラミッド屋根・時計塔風アクセント（6棟）
function buildBundCopperAccents(scene, bundCopperCandidates){
  const copperMat = new THREE.MeshStandardMaterial({ color: 0x4b8f7b, roughness: 0.42, metalness: 0.38, envMapIntensity: 0.9 });
  const stoneAccentMat = new THREE.MeshStandardMaterial({ color: 0xd0c2a9, roughness: 0.78, metalness: 0.08 });
  const clockFaceMat = new THREE.MeshStandardMaterial({ color: 0xf4dfb4, emissive: 0xffd17c, emissiveIntensity: 0.52, roughness: 0.5 });

  bundCopperCandidates.sort((a, b) => a.cz - b.cz);
  const chosen = [];
  for (const c of bundCopperCandidates) {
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
