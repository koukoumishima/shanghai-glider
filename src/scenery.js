// 演出系：外灘(西岸)の黄金護岸ライト＋遊歩道ライト、東岸(陸家嘴)の公園緑地帯、
// 黄浦江の観光船、遠景ダミー街区。建物・道路・ランドマークには含めない装飾要素。
// 数値・色味・配置は 1-A のまま（rand の消費順も元の index.html と同一に保つ）。
import * as THREE from 'three';
import { mulberry32, rand, makeGlowColor } from './util.js';

// 明珠環島: 東方明珠塔の足元を囲む円形の立体歩道橋(リング＋支柱＋暖色の縁ライト)。
// center=[x,z] は塔の実座標。半径・高さは実物(直径約170m・高さ約6m)を参考に控えめに。
export function buildPearlRing(scene, center){
  const [cx, cz] = center;
  const g = new THREE.Group();
  g.position.set(cx, 0, cz);
  const R = 62, deckY = 6.5, deckW = 7;
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x8a8f98, roughness: 0.7, metalness: 0.2, envMapIntensity: 0.6 });
  // リングデッキ(平たいトーラス)
  const deck = new THREE.Mesh(new THREE.TorusGeometry(R, deckW * 0.5, 8, 72), deckMat);
  deck.rotation.x = Math.PI / 2; deck.position.y = deckY; deck.scale.y = 0.28; g.add(deck);
  // 縁の暖色ライト(発光リング)
  const ledMat = new THREE.MeshBasicMaterial({ color: makeGlowColor(0xffd79a, 1.4), toneMapped: false });
  const led = new THREE.Mesh(new THREE.TorusGeometry(R + deckW * 0.5, 0.5, 6, 80), ledMat);
  led.rotation.x = Math.PI / 2; led.position.y = deckY + 1.0; g.add(led);
  // 支柱(放射状)
  const colMat = new THREE.MeshStandardMaterial({ color: 0x6b7079, roughness: 0.6, metalness: 0.35 });
  const colGeo = new THREE.CylinderGeometry(0.9, 1.1, deckY, 8);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const c = new THREE.Mesh(colGeo, colMat);
    c.position.set(Math.cos(a) * R, deckY * 0.5, Math.sin(a) * R);
    g.add(c);
  }
  // 塔へ渡る連絡ブリッジ 4 本(内側へ)
  const brGeo = new THREE.BoxGeometry(deckW * 0.8, 0.8, R * 0.5);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4;
    const br = new THREE.Mesh(brGeo, deckMat);
    br.position.set(Math.cos(a) * R * 0.75, deckY, Math.sin(a) * R * 0.75);
    br.rotation.y = -a;
    g.add(br);
  }
  scene.add(g);
  return g;
}

// 4大ランドマークの軽量ネオン装飾(加算発光の細線/バンド)。glb 本体の実座標・高さに合わせる。
// defs: landmarks.js の LANDMARK_DEFS(x,z,targetHeight,rotDeg)。
export function buildLandmarkNeon(scene, defs){
  const glow = (hex, mul) => new THREE.MeshBasicMaterial({
    color: new THREE.Color(hex).multiplyScalar(mul), toneMapped: false,
    transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false
  });

  // --- SWFC: クールブルーの水平 LED ライン(約4m間隔)＋頂部開口エッジ ---
  {
    const d = defs.swfc, H = d.targetHeight;
    const g = new THREE.Group();
    g.position.set(d.x, 0, d.z);
    g.rotation.y = THREE.MathUtils.degToRad((d.rotDeg || 0) + (d.yawOffset || 0));
    const ledMat = glow(0x3fb8ff, 2.2);
    const halfAt = y => (30 * (1 - y / H) + 2) ; // 下太・上細の台形半幅(概算)
    const ringGeo = [];
    for (let y = 30; y < H - 20; y += 4) {       // 約4m間隔
      const w = halfAt(y);
      ringGeo.push(makeThinRing(w, y, 1.0));
    }
    addMerged(g, ringGeo, ledMat);
    // 頂部開口部エッジ(横長)を一段明るく
    const ap = glow(0x8fe0ff, 2.8);
    addMerged(g, [makeThinRing(halfAt(H*0.9), H*0.9, 1.6)], ap);
    scene.add(g);
  }

  // --- Shanghai Tower: 最上部クラウンのシアン〜白金バンド ---
  {
    const d = defs.shanghaiTower, H = d.targetHeight;
    const g = new THREE.Group(); g.position.set(d.x, 0, d.z);
    const crown = glow(0x9fe6ff, 2.6);
    const rings = [];
    for (let k = 0; k < 3; k++) rings.push(makeTorus(26 - k*2, H - 14 - k*10, 0.9));
    addMerged(g, rings, crown);
    scene.add(g);
  }

  // --- Jin Mao: 段差外周のシャンパンゴールド発光バンド ---
  {
    const d = defs.jinMao, H = d.targetHeight;
    const g = new THREE.Group(); g.position.set(d.x, 0, d.z);
    g.rotation.y = THREE.MathUtils.degToRad((d.rotDeg || 0));
    const gold = glow(0xffcf7a, 2.2);
    const bands = [];
    // 16 段相当のセットバック位置に細い八角リング(下ほど太い)
    for (let i = 0; i < 14; i++) {
      const t = i / 14;
      const y = 20 + t * (H - 60);
      const r = 30 * (1 - t * 0.55);
      bands.push(makeOctRing(r, y, 0.8));
    }
    // 尖塔クラウン
    bands.push(makeOctRing(6, H - 30, 1.2));
    addMerged(g, bands, gold);
    scene.add(g);
  }
}

// 薄い矩形リング(XZ 平面, 半幅 w, 高さ y, 太さ t) の position 配列を返す
function makeThinRing(w, y, t){
  const pos = [];
  const pts = [[-w,-w],[w,-w],[w,w],[-w,w]];
  for (let i = 0; i < 4; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i+1)%4];
    pos.push(ax, y-t, az,  bx, y-t, bz,  bx, y+t, bz,
             ax, y-t, az,  bx, y+t, bz,  ax, y+t, az);
  }
  return pos;
}
function makeOctRing(r, y, t){
  const pos = []; const N = 8;
  for (let i = 0; i < N; i++) {
    const a0 = i/N*Math.PI*2, a1 = (i+1)/N*Math.PI*2;
    const ax = Math.cos(a0)*r, az = Math.sin(a0)*r, bx = Math.cos(a1)*r, bz = Math.sin(a1)*r;
    pos.push(ax, y-t, az,  bx, y-t, bz,  bx, y+t, bz,
             ax, y-t, az,  bx, y+t, bz,  ax, y+t, az);
  }
  return pos;
}
function makeTorus(r, y, t){
  const pos = []; const N = 40;
  for (let i = 0; i < N; i++) {
    const a0 = i/N*Math.PI*2, a1 = (i+1)/N*Math.PI*2;
    const ax = Math.cos(a0)*r, az = Math.sin(a0)*r, bx = Math.cos(a1)*r, bz = Math.sin(a1)*r;
    pos.push(ax, y-t, az,  bx, y-t, bz,  bx, y+t, bz,
             ax, y-t, az,  bx, y+t, bz,  ax, y+t, az);
  }
  return pos;
}
function addMerged(group, posArrays, mat){
  const all = [];
  for (const p of posArrays) for (const v of p) all.push(v);
  if (all.length === 0) return;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(all, 3));
  group.add(new THREE.Mesh(g, mat));
}

// 外灘の黄金ライトアップ遊歩道 & 東岸の公園緑地帯
export function buildShorefront(scene, river){
  const { getRiverEdgesAtZ } = river;
  let bundLightCount = 0;

  const stripPos = [];
  const bundLamps = [];
  const parkPos = [];
  const treeCoords = [];
  const samples = [];

  for (let z = -1050; z <= 750; z += 22) {
    const e = getRiverEdgesAtZ(z);
    if (!e) continue;
    samples.push({ z, west: e[0], east: e[1] });
  }

  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i], b = samples[i + 1];
    // 西岸（外灘）黄金色の護岸ライン（細い発光ストリップ）
    const wA = a.west - 3.0, wB = b.west - 3.0;
    const dx = wB - wA, dz = b.z - a.z;
    const l = Math.hypot(dx, dz) || 1;
    const nx = -dz / l, nz = dx / l;
    const hw = 1.6, ly = 1.3;
    stripPos.push(
      wA + nx * hw, ly, a.z + nz * hw,
      wB + nx * hw, ly, b.z + nz * hw,
      wB - nx * hw, ly, b.z - nz * hw,
      wA + nx * hw, ly, a.z + nz * hw,
      wB - nx * hw, ly, b.z - nz * hw,
      wA - nx * hw, ly, a.z - nz * hw
    );
    if (i % 1 === 0) bundLamps.push([a.west - 8.5, a.z]);

    // 東岸（陸家嘴）の落ち着いた暗緑色の緑地帯・公園ベース
    if (a.z >= -760 && a.z <= 520) {
      const eA0 = a.east + 1.5, eA1 = a.east + 36.0;
      const eB0 = b.east + 1.5, eB1 = b.east + 36.0;
      const py = -1.35;
      parkPos.push(
        eA0, py, a.z, eB0, py, b.z, eB1, py, b.z,
        eA0, py, a.z, eB1, py, b.z, eA1, py, a.z
      );
      if (i % 2 === 0 && rand() < 0.85) {
        treeCoords.push([a.east + 10 + rand() * 20, a.z + (rand() - 0.5) * 14, 3.2 + rand() * 2.8]);
      }
    }
  }

  // 外灘護岸の黄金ストリップ
  if (stripPos.length > 0) {
    const sGeo = new THREE.BufferGeometry();
    sGeo.setAttribute('position', new THREE.Float32BufferAttribute(stripPos, 3));
    sGeo.computeVertexNormals();
    const sMat = new THREE.MeshBasicMaterial({
      color: makeGlowColor(0xffc768, 1.55),
      side: THREE.DoubleSide,
      toneMapped: false
    });
    scene.add(new THREE.Mesh(sGeo, sMat));
  }
  // 外灘遊歩道の暖色ライト点列
  if (bundLamps.length > 0) {
    const bGeo = new THREE.SphereGeometry(1.15, 6, 5);
    const bMat = new THREE.MeshBasicMaterial({
      color: makeGlowColor(0xffd07f, 1.75),
      toneMapped: false
    });
    const inst = new THREE.InstancedMesh(bGeo, bMat, bundLamps.length);
    const d = new THREE.Object3D();
    bundLamps.forEach(([x, z], i) => {
      d.position.set(x, 4.4, z);
      d.updateMatrix();
      inst.setMatrixAt(i, d.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    scene.add(inst);
    bundLightCount = bundLamps.length;
  }
  // 東岸の公園緑地帯 & 小さな木群
  if (parkPos.length > 0) {
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute('position', new THREE.Float32BufferAttribute(parkPos, 3));
    pGeo.computeVertexNormals();
    const pMat = new THREE.MeshStandardMaterial({
      color: 0x263c33, roughness: 0.95, metalness: 0.02, envMapIntensity: 0.25, side: THREE.DoubleSide
    });
    scene.add(new THREE.Mesh(pGeo, pMat));
  }
  if (treeCoords.length > 0) {
    const tGeo = new THREE.SphereGeometry(1, 7, 5);
    const tMat = new THREE.MeshStandardMaterial({ color: 0x21362c, roughness: 0.95, metalness: 0.0 });
    const inst = new THREE.InstancedMesh(tGeo, tMat, treeCoords.length);
    const d = new THREE.Object3D();
    treeCoords.forEach(([x, z, r], i) => {
      d.position.set(x, r * 0.55, z);
      d.scale.set(r, r * 0.72, r);
      d.updateMatrix();
      inst.setMatrixAt(i, d.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    scene.add(inst);
  }

  return { bundLightCount };
}

// 黄浦江の観光船・フェリー（5隻が中心線をゆっくり往復）。返り値をループで動かす。
export function buildBoats(scene){
  const boats = [];
  const BOAT_COUNT = 5;

  const hullMat = new THREE.MeshStandardMaterial({ color: 0x1c2530, roughness: 0.65, metalness: 0.25 });
  const deckMat = new THREE.MeshStandardMaterial({ color: 0xd8dce2, roughness: 0.55, metalness: 0.1 });
  const winGlowMat = new THREE.MeshBasicMaterial({ color: makeGlowColor(0xffd796, 1.55), toneMapped: false });
  const wakeMat = new THREE.MeshBasicMaterial({ color: 0x9ec0d8, transparent: true, opacity: 0.20, depthWrite: false });
  const navRedMat = new THREE.MeshBasicMaterial({ color: makeGlowColor(0xff4242, 1.6), toneMapped: false });
  const navGrnMat = new THREE.MeshBasicMaterial({ color: makeGlowColor(0x52ffa0, 1.4), toneMapped: false });

  for (let i = 0; i < BOAT_COUNT; i++) {
    const bg = new THREE.Group();
    const scale = 0.85 + (i % 3) * 0.18;

    const hull = new THREE.Mesh(new THREE.BoxGeometry(5.6, 2.2, 21), hullMat);
    hull.position.y = 0.6;
    bg.add(hull);
    const bow = new THREE.Mesh(new THREE.ConeGeometry(3.2, 5.2, 4), hullMat);
    bow.rotation.x = Math.PI / 2;
    bow.rotation.y = Math.PI / 4;
    bow.position.set(0, 0.6, 12.6);
    bg.add(bow);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.4, 15.5), deckMat);
    deck.position.set(0, 2.8, -0.5);
    bg.add(deck);
    // 明るい暖色窓のシルエット帯
    const winBand = new THREE.Mesh(new THREE.BoxGeometry(4.56, 0.9, 13.8), winGlowMat);
    winBand.position.set(0, 2.9, -0.5);
    bg.add(winBand);
    const upperBand = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.7, 9.2), winGlowMat);
    upperBand.position.set(0, 4.4, -0.8);
    bg.add(upperBand);
    // 航行灯
    const lRed = new THREE.Mesh(new THREE.SphereGeometry(0.42, 6, 5), navRedMat);
    lRed.position.set(-2.7, 2.2, 9.2);
    bg.add(lRed);
    const lGrn = new THREE.Mesh(new THREE.SphereGeometry(0.42, 6, 5), navGrnMat);
    lGrn.position.set(2.7, 2.2, 9.2);
    bg.add(lGrn);
    // 薄い航跡
    const wake = new THREE.Mesh(new THREE.PlaneGeometry(8.2, 34), wakeMat);
    wake.rotation.x = -Math.PI / 2;
    wake.position.set(0, -0.75, -24);
    bg.add(wake);

    bg.scale.setScalar(scale);
    scene.add(bg);
    boats.push({
      mesh: bg,
      t: 0.10 + (i / BOAT_COUNT) * 0.80,
      dir: i % 2 === 0 ? 1 : -1,
      speed: 0.011 + (i % 3) * 0.003,
      laneOffset: (i % 2 === 0 ? -1 : 1) * (35 + (i % 3) * 18)
    });
  }
  return boats;
}

// 遠景ダミー街区（「島」っぽさ解消・InstancedMesh 1回描画）
export function buildDummyCity(scene, river){
  const { isPointInRiver } = river;
  let dummyCityCount = 0;

  const dr = mulberry32(9901);
  const placements = [];
  const TARGET = 520;
  let attempts = 0;
  while (placements.length < TARGET && attempts < 4000) {
    attempts++;
    const x = (dr() * 2 - 1) * 3550;
    const z = (dr() * 2 - 1) * 3550;
    const dist = Math.hypot(x, z);
    if (dist > 3650) continue;
    // 既存 OSM 建物の密な矩形範囲内は避ける
    if (x > -1620 && x < 1560 && z > -1220 && z < 1230) continue;
    if (isPointInRiver(x, z)) continue;
    const w = 28 + dr() * 48;
    const d = 26 + dr() * 44;
    const h = 14 + Math.pow(dr(), 1.6) * 62;
    placements.push({ x, z, w, d, h, ry: (dr() - 0.5) * 0.45 });
  }
  if (placements.length > 0) {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    g.fillStyle = '#3d4656'; g.fillRect(0, 0, 64, 64);
    const ec = document.createElement('canvas'); ec.width = 64; ec.height = 64;
    const eg = ec.getContext('2d');
    eg.fillStyle = '#000'; eg.fillRect(0, 0, 64, 64);
    for (let y = 4; y < 64; y += 8) {
      g.fillStyle = '#2d3542'; g.fillRect(0, y, 64, 2);
      if (dr() < 0.35) {
        eg.fillStyle = dr() < 0.6 ? 'rgba(220,185,130,0.45)' : 'rgba(180,200,220,0.35)';
        eg.fillRect(4 + dr() * 14, y + 3, 18 + dr() * 22, 2);
      }
    }
    const map = new THREE.CanvasTexture(c); map.colorSpace = THREE.SRGBColorSpace;
    const emi = new THREE.CanvasTexture(ec); emi.colorSpace = THREE.SRGBColorSpace;
    const dMat = new THREE.MeshStandardMaterial({
      map, emissive: 0xffffff, emissiveMap: emi, emissiveIntensity: 0.24,
      roughness: 0.85, metalness: 0.12, envMapIntensity: 0.4
    });
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), dMat, placements.length);
    const obj = new THREE.Object3D();
    placements.forEach((p, i) => {
      obj.position.set(p.x, p.h * 0.5 - 3, p.z);
      obj.rotation.set(0, p.ry, 0);
      obj.scale.set(p.w, p.h, p.d);
      obj.updateMatrix();
      inst.setMatrixAt(i, obj.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    scene.add(inst);
    dummyCityCount = placements.length;
  }
  return { dummyCityCount };
}
