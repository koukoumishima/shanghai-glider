// 4大ランドマーク：東方明珠塔・上海中心大厦・環球金融中心(SWFC)・金茂大厦。
// 形状・材質・数値は 1-A のまま（金茂クラウンの琥珀発光、上海中心のエッジ緩和を含む）。
import * as THREE from 'three';
import { mulberry32, makeGlowColor, applyPseudoAO } from './util.js';
import { makeGlassCurtainMaterial, metricUVGenerator } from './facades.js';
import { addBeacon } from './beacons.js';

// ランドマークの配置定義（単一の真実の源）。
// 座標・向きは buildings_osm.json の実フットプリント/parts から実測した OSM 実座標。
// excludeR は「自分の parts を確実に消しつつ隣接実在ビルを巻き込まない」タイト半径。
//   pearl: own parts ~54.6m / 隣接 87.8m → 65
//   shanghaiTower: own ~20.8m / 隣接 48.7m → 32
//   swfc: own ~33.6m / 隣接 27.5m(近接) → 38
//   jinMao: own ~40.3m / 隣接 66.8m → 45
// rotDeg は OSM フットプリント長辺の向き（B の刷新で実向きに合わせる際の基準）。
export const LANDMARK_DEFS = {
  pearl:         { x: -450.5, z: -766.6, excludeR: 65, rotDeg: 0 },
  shanghaiTower: { x: 119.1,  z: -63.9,  excludeR: 32, rotDeg: 130.6 },
  swfc:          { x: 289.0,  z: -176.9, excludeR: 38, rotDeg: 175.0 },
  jinMao:        { x: 132.5,  z: -251.7, excludeR: 45, rotDeg: -90.0 },
};

export const SWFC_ROT_Y = -0.87; // 約 -50°（初期カメラから正面開口部が約 32° 斜めに見える角度）

export function buildLandmarks(scene){
  buildPearl(scene);
  buildShanghaiTower(scene);
  buildSWFC(scene);
  buildJinMao(scene);
}

// ---- 共通ヘルパー ----------------------------------------------------------
function addStrut(parent, p1, p2, rTop, rBot, mat){
  const v1 = new THREE.Vector3(...p1), v2 = new THREE.Vector3(...p2);
  const diff = new THREE.Vector3().subVectors(v2, v1);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rTop, rBot, diff.length(), 10), mat);
  mesh.position.addVectors(v1, v2).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diff.normalize());
  parent.add(mesh);
  return mesh;
}

// ---- 1. 東方明珠塔（OSM実座標 -450.5, 0, -766.6）-------------------------
function makePearlSphereTexture(){
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#bc4c79';
  g.fillRect(0, 0, 256, 128);
  const pr = mulberry32(701);
  for (let y = 0; y < 128; y += 8) {
    for (let x = 0; x < 256; x += 8) {
      const shade = (pr() - 0.5) * 24;
      g.fillStyle = `rgb(${Math.round(190 + shade)},${Math.round(78 + shade * 0.5)},${Math.round(122 + shade * 0.65)})`;
      g.fillRect(x, y, 7, 7);
    }
  }
  g.strokeStyle = 'rgba(255,216,232,0.26)';
  g.lineWidth = 1;
  for (let y = 0; y <= 128; y += 16) { g.beginPath(); g.moveTo(0, y); g.lineTo(256, y); g.stroke(); }
  g.fillStyle = '#331c2b'; g.fillRect(0, 56, 256, 14);
  for (let x = 2; x < 256; x += 6) {
    g.fillStyle = pr() < 0.65 ? '#f5dca8' : '#ffa8cd';
    g.fillRect(x, 60, 4, 6);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function buildPearl(scene){
  const pearl = new THREE.Group();
  const sphereMat = new THREE.MeshPhysicalMaterial({
    map: makePearlSphereTexture(),
    roughness: 0.19,
    metalness: 0.62,
    clearcoat: 0.88,
    clearcoatRoughness: 0.14,
    emissive: 0x3b0f26,
    emissiveIntensity: 0.30,
    envMapIntensity: 1.55
  });
  const colMat = new THREE.MeshStandardMaterial({ color: 0xd9d2cc, roughness: 0.34, metalness: 0.42, envMapIntensity: 1.05 });
  const ringMat = new THREE.MeshStandardMaterial({ color: 0xe8e2ec, roughness: 0.22, metalness: 0.72, envMapIntensity: 1.35 });
  const softGlowBand = new THREE.MeshBasicMaterial({ color: makeGlowColor(0xffb5ce, 1.35), toneMapped: false });

  const baseRing = new THREE.Mesh(new THREE.CylinderGeometry(39, 44, 14, 32), colMat);
  baseRing.position.y = 7; pearl.add(baseRing);

  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3;
    addStrut(pearl, [Math.cos(a) * 34, 10, Math.sin(a) * 34], [Math.cos(a) * 11.5, 112, Math.sin(a) * 11.5], 4.9, 6.8, colMat);
    addStrut(pearl, [Math.cos(a) * 11.5, 118, Math.sin(a) * 11.5], [Math.cos(a) * 11.5, 260, Math.sin(a) * 11.5], 4.8, 4.8, colMat);
    const na = ((i + 1) % 3) * Math.PI * 2 / 3;
    addStrut(pearl, [Math.cos(a) * 28, 36, Math.sin(a) * 28], [Math.cos(na) * 21, 68, Math.sin(na) * 21], 2.0, 2.3, ringMat);
    addStrut(pearl, [Math.cos(a) * 21, 68, Math.sin(a) * 21], [Math.cos(na) * 14, 96, Math.sin(na) * 14], 1.8, 2.0, ringMat);
  }
  [152, 186, 222].forEach((y, ri) => {
    const tor = new THREE.Mesh(new THREE.TorusGeometry(12.2, 1.5, 10, 24), ringMat);
    tor.rotation.x = Math.PI / 2; tor.position.y = y; pearl.add(tor);
    if (ri < 2) {
      for (let i = 0; i < 3; i++) {
        const a1 = i * Math.PI * 2 / 3, a2 = ((i + 1) % 3) * Math.PI * 2 / 3;
        addStrut(pearl, [Math.cos(a1) * 11.5, y, Math.sin(a1) * 11.5], [Math.cos(a2) * 11.5, y + 34, Math.sin(a2) * 11.5], 1.2, 1.2, ringMat);
      }
    }
  });
  const miniGeo = new THREE.SphereGeometry(5.6, 16, 12);
  [162, 198, 232].forEach((y, i) => {
    const a = i * Math.PI * 2 / 3 + 0.5;
    const ms = new THREE.Mesh(miniGeo, sphereMat);
    ms.position.set(Math.cos(a) * 15, y, Math.sin(a) * 15); pearl.add(ms);
  });

  const lower = new THREE.Mesh(new THREE.SphereGeometry(26, 36, 24), sphereMat);
  lower.position.y = 112; pearl.add(lower);
  const lowerRing = new THREE.Mesh(new THREE.TorusGeometry(26.6, 1.3, 12, 40), softGlowBand);
  lowerRing.rotation.x = Math.PI / 2; lowerRing.position.y = 112; pearl.add(lowerRing);

  const upper = new THREE.Mesh(new THREE.SphereGeometry(22.5, 36, 24), sphereMat);
  upper.position.y = 263; pearl.add(upper);
  const upperRing = new THREE.Mesh(new THREE.TorusGeometry(23.1, 1.2, 12, 40), softGlowBand);
  upperRing.rotation.x = Math.PI / 2; upperRing.position.y = 263; pearl.add(upperRing);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 7.6, 68, 16), colMat);
  neck.position.y = 315; pearl.add(neck);
  const topBall = new THREE.Mesh(new THREE.SphereGeometry(8.6, 24, 16), sphereMat);
  topBall.position.y = 351; pearl.add(topBall);
  // 赤白っぽく上品に輝く段階的アンテナ
  const antWhite = new THREE.MeshStandardMaterial({ color: 0xebe6ea, roughness: 0.28, metalness: 0.55 });
  const antRose = new THREE.MeshStandardMaterial({ color: 0xc24c74, roughness: 0.28, metalness: 0.52, emissive: 0x451226, emissiveIntensity: 0.28 });
  const ant1 = new THREE.Mesh(new THREE.CylinderGeometry(3.0, 4.4, 42, 12), antWhite); ant1.position.y = 378; pearl.add(ant1);
  const ant2 = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 2.7, 38, 12), antRose); ant2.position.y = 416; pearl.add(ant2);
  const ant3 = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 1.4, 34, 10), antWhite); ant3.position.y = 451; pearl.add(ant3);
  [372, 398, 426, 444].forEach((y, idx) => {
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(5.2 - idx * 0.9, 5.2 - idx * 0.9, 1.3, 18), idx % 2 ? softGlowBand : ringMat);
    disc.position.y = y; pearl.add(disc);
  });
  addBeacon(pearl, 0, 469, 0, 1.15, 0.2);

  pearl.position.set(LANDMARK_DEFS.pearl.x, 0, LANDMARK_DEFS.pearl.z);
  scene.add(pearl);
}

// ---- 2. 上海中心大厦（OSM実座標 119.1, 0, -63.9）二重皮膜＋光沢エッジライン ---------------
function buildShanghaiTower(scene){
  const stGroup = new THREE.Group();
  const H = 632;

  const coreMat = makeGlassCurtainMaterial([56, 84, 114], '#2c4157', 0.14, 511, 46, 52, {
    rows: 16, cols: 18, metalness: 0.55, envMapIntensity: 0.9, emissiveIntensity: 0.36, mechEvery: 8, noAO: true
  });
  const coreMesh = new THREE.Mesh(new THREE.CylinderGeometry(14.5, 27.5, H - 30, 32, 1), coreMat);
  coreMesh.position.y = (H - 30) * 0.5;
  coreMesh.renderOrder = 1;
  stGroup.add(coreMesh);

  const gardenBandMat = new THREE.MeshStandardMaterial({
    color: 0xcbd8e4, emissive: 0xf4cfa0, emissiveIntensity: 0.16, roughness: 0.38, metalness: 0.42
  });
  const mechBandMat = new THREE.MeshStandardMaterial({ color: 0x36495c, roughness: 0.48, metalness: 0.55 });
  for (let z = 1; z <= 8; z++) {
    const t = z / 9, y = t * (H - 34), rr = 27.5 * (1 - t) + 14.5 * t + 1.4;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(rr, rr, 6.5, 32), mechBandMat);
    band.position.y = y; band.renderOrder = 1; stGroup.add(band);
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(rr + 0.5, rr + 0.5, 2.2, 32), gardenBandMat);
    ring.position.y = y + 4.4; ring.renderOrder = 1; stGroup.add(ring);
  }

  const pts = [], uvs = [];
  const seg = 72, levels = 52;
  for (let j = 0; j <= levels; j++) {
    const t = j / levels, scale = 1 - 0.52 * Math.pow(t, 0.94), rot = t * 2.18;
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const tri = 1 + 0.16 * Math.cos(a * 3);
      const notch = 1 - 0.035 * Math.exp(-Math.pow(((a + Math.PI) % (Math.PI * 2)) - Math.PI, 2) / 0.015);
      const r = 45 * scale * tri * notch;
      const crownMax = H - 28 * t * (0.5 - 0.5 * Math.cos(a));
      pts.push(Math.cos(a + rot) * r, t * crownMax, Math.sin(a + rot) * r);
      uvs.push(i / seg, t);
    }
  }
  const idx = [], stride = seg + 1;
  for (let j = 0; j < levels; j++) {
    for (let i = 0; i < seg; i++) {
      const a = j * stride + i, b = a + 1, c = a + stride, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const shellGeo = new THREE.BufferGeometry();
  shellGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  shellGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  shellGeo.setIndex(idx);
  shellGeo.computeVertexNormals();

  const shellTex = makeGlassCurtainMaterial([128, 170, 198], '#7c9eb5', 0.05, 512, 1 / 3, 1 / 9, {
    rows: 20, cols: 16, horizontalDominant: true, mechEvery: 5,
    metalness: 0.66, envMapIntensity: 1.38, emissiveIntensity: 0.16,
    transparent: true, opacity: 0.56, depthWrite: false, noAO: true
  });
  shellTex.side = THREE.DoubleSide;
  const shellMesh = new THREE.Mesh(shellGeo, shellTex);
  shellMesh.renderOrder = 3;
  stGroup.add(shellMesh);

  // 水平フレームリング & 頂上エッジ。至近で白いエッジ線が目立つため控えめに。
  const ribMat = new THREE.LineBasicMaterial({ color: 0xa9c4d6, transparent: true, opacity: 0.24 });
  const crownEdgeMat = new THREE.LineBasicMaterial({ color: makeGlowColor(0xbcd6ea, 1.05), transparent: true, opacity: 0.8, toneMapped: false });
  for (let z = 1; z <= 9; z++) {
    const t = z / 9, scale = 1 - 0.52 * Math.pow(t, 0.94), rot = t * 2.18;
    const rPts = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const r = 45.25 * scale * (1 + 0.16 * Math.cos(a * 3));
      const crownMax = H - 28 * t * (0.5 - 0.5 * Math.cos(a));
      rPts.push(new THREE.Vector3(Math.cos(a + rot) * r, t * crownMax, Math.sin(a + rot) * r));
    }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(rPts), z === 9 ? crownEdgeMat : ribMat);
    line.renderOrder = 4;
    stGroup.add(line);
  }
  // らせん状の外殻リッジ光沢ライン（3本）
  for (let k = 0; k < 3; k++) {
    const a = k * Math.PI * 2 / 3;
    const ePts = [];
    for (let j = 0; j <= levels; j++) {
      const t = j / levels, scale = 1 - 0.52 * Math.pow(t, 0.94), rot = t * 2.18;
      const r = 45.35 * scale * (1 + 0.16 * Math.cos(a * 3));
      const crownMax = H - 28 * t * (0.5 - 0.5 * Math.cos(a));
      ePts.push(new THREE.Vector3(Math.cos(a + rot) * r, t * crownMax, Math.sin(a + rot) * r));
    }
    const rLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(ePts), new THREE.LineBasicMaterial({ color: 0xadcfe6, transparent: true, opacity: 0.30 }));
    rLine.renderOrder = 4;
    stGroup.add(rLine);
  }

  addBeacon(stGroup, 0, H + 2, 0, 1.25, 1.1);
  stGroup.position.set(LANDMARK_DEFS.shanghaiTower.x, 0, LANDMARK_DEFS.shanghaiTower.z);
  scene.add(stGroup);
}

// ---- 3. 環球金融中心 SWFC（OSM実座標 289.0, 0, -176.9）斜め回転・全周ガラス・開口部照明 ----
function buildSWFC(scene){
  const swfc = new THREE.Group();
  const shape = new THREE.Shape();
  shape.moveTo(-34, 0);
  shape.lineTo(34, 0);
  shape.lineTo(10, 492);
  shape.lineTo(-10, 492);
  shape.closePath();

  const hole = new THREE.Path();
  hole.moveTo(-13, 405);
  hole.lineTo(13, 405);
  hole.lineTo(8, 470);
  hole.lineTo(-8, 470);
  hole.closePath();
  shape.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(shape, { depth: 52, bevelEnabled: false, UVGenerator: metricUVGenerator });
  geo.translate(0, 0, -26);

  // 正面も側面もダークブルー〜銀のカーテンウォール反射ガラス＆細かい水平マリオンで統一
  const swfcGlass = makeGlassCurtainMaterial([68, 108, 146], '#314b63', 0.10, 601, 36, 84, {
    rows: 24, cols: 14, horizontalDominant: true, mechEvery: 6,
    metalness: 0.80, envMapIntensity: 1.68, emissiveIntensity: 0.30
  });
  const swfcSideGlass = makeGlassCurtainMaterial([58, 92, 126], '#293e54', 0.06, 602, 36, 84, {
    rows: 24, cols: 10, horizontalDominant: true, mechEvery: 6,
    metalness: 0.82, envMapIntensity: 1.60, emissiveIntensity: 0.18
  });
  swfc.add(new THREE.Mesh(geo, [swfcGlass, swfcSideGlass]));

  swfc.add(new THREE.LineSegments(
    new THREE.EdgesGeometry(geo, 18),
    new THREE.LineBasicMaterial({ color: 0xaac6de, transparent: true, opacity: 0.56 })
  ));

  // 斜め・横フレーム線（前後面）
  const bracePts = [];
  const halfWidthAtY = y => 34 - (24 * (y / 492));
  for (let y = 40; y < 400; y += 60) {
    const w = halfWidthAtY(y) + 0.35;
    bracePts.push(-w, y, 26.35, w, y, 26.35, -w, y, -26.35, w, y, -26.35);
    if (y + 60 <= 400) {
      const w2 = halfWidthAtY(y + 60) + 0.35;
      bracePts.push(-w, y, 26.35, w2, y + 60, 26.35, w, y, 26.35, -w2, y + 60, 26.35);
      bracePts.push(-w, y, -26.35, w2, y + 60, -26.35, w, y, -26.35, -w2, y + 60, -26.35);
    }
  }
  const braceGeo = new THREE.BufferGeometry();
  braceGeo.setAttribute('position', new THREE.Float32BufferAttribute(bracePts, 3));
  swfc.add(new THREE.LineSegments(braceGeo, new THREE.LineBasicMaterial({ color: 0xa2c0da, transparent: true, opacity: 0.44 })));

  // 台形開口部の内縁に青白〜暖白の建築照明アクセント
  const holeGlowMat = new THREE.MeshBasicMaterial({ color: makeGlowColor(0xdbeeff, 1.35), toneMapped: false });
  [26.15, -26.15].forEach(zPos => {
    addStrut(swfc, [-13, 405, zPos], [13, 405, zPos], 0.55, 0.55, holeGlowMat);
    addStrut(swfc, [13, 405, zPos], [8, 470, zPos], 0.45, 0.45, holeGlowMat);
    addStrut(swfc, [8, 470, zPos], [-8, 470, zPos], 0.55, 0.55, holeGlowMat);
    addStrut(swfc, [-8, 470, zPos], [-13, 405, zPos], 0.45, 0.45, holeGlowMat);
  });

  addBeacon(swfc, -9.5, 493, 0, 1.0, 0.5);
  addBeacon(swfc, 9.5, 493, 0, 1.0, 2.0);
  swfc.position.set(LANDMARK_DEFS.swfc.x, 0, LANDMARK_DEFS.swfc.z);
  swfc.rotation.y = SWFC_ROT_Y;
  scene.add(swfc);
}

// ---- 4. 金茂大厦（OSM実座標 132.5, 0, -251.7）仏塔セットバック＋頂上クラウンの暖色照明 ----
function makeJinMaoMaterial(){
  const W = 512, H = 512;
  const colC = document.createElement('canvas'); colC.width = W; colC.height = H;
  const emiC = document.createElement('canvas'); emiC.width = W; emiC.height = H;
  const gc = colC.getContext('2d');
  const ge = emiC.getContext('2d');
  const r = mulberry32(777);

  gc.fillStyle = '#435262';
  gc.fillRect(0, 0, W, H);
  ge.fillStyle = '#000';
  ge.fillRect(0, 0, W, H);

  const rows = 14, cols = 20;
  const rh = H / rows, cw = W / cols;
  for (let row = 0; row < rows; row++) {
    const fLit = r() < 0.36 ? 1.6 : 0.4;
    for (let col = 0; col < cols; col++) {
      if (r() < 0.08 * fLit) {
        const wc = r() > 0.4 ? '#ead0a0' : '#dce3e9';
        gc.fillStyle = wc; gc.fillRect(col * cw + 4, row * rh + 6, cw - 8, rh - 12);
        ge.fillStyle = wc; ge.fillRect(col * cw + 4, row * rh + 6, cw - 8, rh - 12);
      }
    }
    gc.fillStyle = '#9aa1a4'; gc.fillRect(0, row * rh, W, 3);
  }
  for (let col = 0; col < cols; col++) {
    gc.fillStyle = '#cfc3a7'; gc.fillRect(col * cw, 0, 5, H);
    gc.fillStyle = '#8b816f'; gc.fillRect(col * cw + 5, 0, 2, H);
  }
  const map = new THREE.CanvasTexture(colC);
  const emi = new THREE.CanvasTexture(emiC);
  [map, emi].forEach(t => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1.2, 0.9);
    t.colorSpace = THREE.SRGBColorSpace;
  });
  return applyPseudoAO(new THREE.MeshStandardMaterial({
    map, emissive: 0xffffff, emissiveMap: emi, emissiveIntensity: 0.32,
    roughness: 0.28, metalness: 0.72, envMapIntensity: 1.5
  }), 20.0, 0.66);
}

function buildJinMao(scene){
  const jm = new THREE.Group();
  const finMat = makeJinMaoMaterial();
  const metalTrimMat = new THREE.MeshStandardMaterial({
    color: 0xd4c8ae, roughness: 0.24, metalness: 0.80, envMapIntensity: 1.55
  });
  // クラウンの暖色ライトアップ。Bloom(threshold 0.84)で白〜黄に飛びやすいため
  // 発光を抑え(0.95→0.6)、落ち着いた琥珀色へ寄せる。
  const crownGlowMat = new THREE.MeshStandardMaterial({
    color: 0xe8cd9a, emissive: 0xe0a24e, emissiveIntensity: 0.6, roughness: 0.3, metalness: 0.45
  });

  const weights = [];
  for (let i = 0; i < 13; i++) weights.push(Math.pow(0.895, i));
  const wSum = weights.reduce((a, b) => a + b, 0);
  const shaftTotalH = 342;
  let curY = 0, curW = 54;
  for (let i = 0; i < 13; i++) {
    const h = (weights[i] / wSum) * shaftTotalH;
    const b1 = new THREE.Mesh(new THREE.BoxGeometry(curW, h, curW * 0.70), finMat);
    b1.position.y = curY + h * 0.5; jm.add(b1);
    const b2 = new THREE.Mesh(new THREE.BoxGeometry(curW * 0.70, h, curW), finMat);
    b2.position.y = curY + h * 0.5; jm.add(b2);
    const rim = new THREE.Mesh(new THREE.BoxGeometry(curW * 0.90, 1.8, curW * 0.90), i >= 11 ? crownGlowMat : metalTrimMat);
    rim.position.y = curY + h - 0.9; jm.add(rim);
    curY += h; curW *= 0.935;
  }

  // 頂上クラウン＋控えめな暖色ライトアップアクセント＋尖塔
  const crownBase = new THREE.Mesh(new THREE.BoxGeometry(curW * 0.92, 16, curW * 0.92), metalTrimMat);
  crownBase.position.y = curY + 8; jm.add(crownBase);
  const crownGlowCore = new THREE.Mesh(new THREE.BoxGeometry(curW * 0.72, 12, curW * 0.72), crownGlowMat);
  crownGlowCore.position.y = curY + 19; jm.add(crownGlowCore);
  const crownMid = new THREE.Mesh(new THREE.BoxGeometry(curW * 0.58, 12, curW * 0.58), metalTrimMat);
  crownMid.position.y = curY + 25; jm.add(crownMid);
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    const rib = new THREE.Mesh(new THREE.BoxGeometry(1.4, 24, 1.4), metalTrimMat);
    rib.position.set(Math.cos(a) * curW * 0.42, curY + 20, Math.sin(a) * curW * 0.42);
    jm.add(rib);
  }
  const spireH = 420.5 - (curY + 31);
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 3.2, spireH, 10), metalTrimMat);
  spire.position.y = curY + 31 + spireH * 0.5; jm.add(spire);
  addBeacon(jm, 0, 421.5, 0, 1.1, 1.8);

  jm.position.set(LANDMARK_DEFS.jinMao.x, 0, LANDMARK_DEFS.jinMao.z);
  scene.add(jm);
}
