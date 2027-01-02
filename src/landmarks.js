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
// modelPath: assets/models/*.glb があれば差し替え(無ければコードモデルへ自動フォールバック)。
// targetHeight: .glb を実寸へ正規化する目標高さ(m)。yawOffset: .glb の向き微調整(度)。
export const LANDMARK_DEFS = {
  pearl:         { x: -450.5, z: -766.6, excludeR: 65, rotDeg: 0,
                   modelPath: 'assets/models/pearl.glb',          targetHeight: 468,   yawOffset: 0,
                   // 夜景: 赤球をピンク〜マゼンタで自己発光(ゆっくり色相シフト)。柱脚は白金寄り。
                   liftDarkColor: true, emissiveBoost: 0.1, emissiveTint: '#e8e2d2', envScale: 1.1,
                   redGlow: 0.9, redGlowTint: '#ff3d7a', redGlowHueShift: true,
                   credit: '"Oriental Pearl Shanghai" by Drosovila (CC BY-NC)' },
  shanghaiTower: { x: 119.1,  z: -63.9,  excludeR: 40, rotDeg: 130.6,
                   modelPath: 'assets/models/shanghai_tower.glb', targetHeight: 632,   yawOffset: 0,
                   // 夜景: 濃紺空＋街光を映すガラス。env は暗くなるので強め、roughness 0.27 維持で
                   // 映り込みと上部グレア抑制を両立。わずかに寒色の自己発光で輪郭を残す。
                   envScale: 1.25, metalnessOverride: 0.62, roughnessOverride: 0.27,
                   emissiveBoost: 0.03, emissiveTint: '#7fa8d8',
                   credit: '"Shanghai Tower" by NanoRay (CC BY)' },
  swfc:          { x: 289.0,  z: -176.9, excludeR: 38, rotDeg: 175.0,
                   modelPath: 'assets/models/swfc.glb',           targetHeight: 487.4, yawOffset: 0,
                   // 247m×242m の地面板2枚(メッシュ名はタワーと重複するためマテリアル名で除外)
                   hideMaterials: [
                     'TextureMaterial_0',
                     'RGBAMaterial_000000000_000000000_000000000_100000000',
                   ],
                   // TextureMaterial_9 は屋上付近の薄い水平板。smoked だと屋上面が透けるため
                   // 既定は keep(透明度そのまま・色/質感のみなじませ)にする。
                   doubleSide: true, glassMode: 'keep',
                   // 完全マットに強い emissive で平面化していた→ emissive を 0.18→0.04 に抑え、
                   // metalness/roughness で面ごとの反射差を出す。薄暮ブルーは控えめに残す。
                   // 夜景: クールな青白〜アイスブルー。env を上げて夜空を映し、emissive は控えめ。
                   envScale: 1.2, metalnessOverride: 0.32, roughnessOverride: 0.34,
                   emissiveBoost: 0.045, emissiveTint: '#8fb8e6',
                   credit: '"Shanghai World Financial Center" by Void.com (CC BY)' },
  jinMao:        { x: 132.5,  z: -251.7, excludeR: 45, rotDeg: -90.0,
                   modelPath: 'assets/models/jin_mao.glb',        targetHeight: 420.5, yawOffset: 0,
                   // 254m×234m の板2枚＋1.5km×1.4km の超巨大板2枚
                   hideMaterials: [
                     'TextureMaterial_0',
                     'TextureMaterial_1_0',
                     'TextureMaterial_1_5',
                     'TextureMaterial_1_1',
                   ],
                   // 本体全体(FrontSide_0/BackSide_0)の半透明。スカスカ回避で元値寄り(0.85)。
                   // hasMap=false の完全マット。強い emissive で全面白飛び＋opacity0.85で薄く
                   // 見えていた → opaque 化＋emissive ほぼオフ、metalness/roughness で
                   // アルミ格子・段差のコントラストを出す。
                   doubleSide: true, glassMode: 'opaque',
                   // 夜景: 象徴の黄金〜ウォームアンバーの気品ある陰影。emissive は 0.05 以下で白飛び回避。
                   envScale: 1.3, metalnessOverride: 0.42, roughnessOverride: 0.3,
                   emissiveBoost: 0.05, emissiveTint: '#ffcf8a',
                   credit: '"Jin Mao Tower" by Void.com (CC BY)' },
};

export const SWFC_ROT_Y = -0.87; // 約 -50°（初期カメラから正面開口部が約 32° 斜めに見える角度）

// コードモデル(フォールバック)ビルダー。Group を返すだけで scene には足さない。
const CODE_BUILDERS = {
  pearl: buildPearl,
  shanghaiTower: buildShanghaiTower,
  swfc: buildSWFC,
  jinMao: buildJinMao,
};

// ランドマークを配置。各 def について .glb を試み、失敗/不在ならコードモデルへフォールバック。
// 戻り値: 読み込み結果サマリ(どれが glb / code か、追加モデルのクレジット)。
export async function buildLandmarks(scene, renderer){
  const { loadLandmarkModel } = await import('./glbLoader.js');
  const summary = { glb: [], code: [], credits: [], hueMats: [] };
  await Promise.all(Object.entries(LANDMARK_DEFS).map(async ([name, def]) => {
    let group = null;
    if (def.modelPath) {
      group = await loadLandmarkModel(def, renderer).catch(() => null);
    }
    if (group) {
      summary.glb.push(name);
      if (group.userData.credit) summary.credits.push(group.userData.credit);
      if (group.userData.hueMats) summary.hueMats.push(...group.userData.hueMats);
    } else {
      // フォールバック: コードモデルを原点に生成し、実座標へ配置。
      group = CODE_BUILDERS[name]();
      group.position.set(def.x, 0, def.z);
      summary.code.push(name);
    }
    scene.add(group);
  }));
  return summary;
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

function buildPearl(){
  const pearl = new THREE.Group();
  // パール質感を底上げ: 薄暮の環境反射を強め、clearcoat で真珠のようなツヤ。
  // 上品なピンク〜マゼンタのライトアップを emissive で。
  const sphereMat = new THREE.MeshPhysicalMaterial({
    map: makePearlSphereTexture(),
    roughness: 0.15,
    metalness: 0.58,
    clearcoat: 1.0,
    clearcoatRoughness: 0.10,
    emissive: 0x5a1438,
    emissiveIntensity: 0.34,
    envMapIntensity: 1.85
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
  return pearl;
}

// ---- 2. 上海中心大厦（OSM実座標 119.1, 0, -63.9）二重皮膜＋光沢エッジライン ---------------
function buildShanghaiTower(){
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

  // 水平フレームリングは白い境界線筋の主因だったため廃止。
  // ねじれを示すらせんリッジのみ、ごく控えめ・寒色寄りで残す(白浮きしない)。
  for (let k = 0; k < 3; k++) {
    const a = k * Math.PI * 2 / 3;
    const ePts = [];
    for (let j = 0; j <= levels; j++) {
      const t = j / levels, scale = 1 - 0.52 * Math.pow(t, 0.94), rot = t * 2.18;
      const r = 45.35 * scale * (1 + 0.16 * Math.cos(a * 3));
      const crownMax = H - 28 * t * (0.5 - 0.5 * Math.cos(a));
      ePts.push(new THREE.Vector3(Math.cos(a + rot) * r, t * crownMax, Math.sin(a + rot) * r));
    }
    const rLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(ePts),
      new THREE.LineBasicMaterial({ color: 0x8fb2cc, transparent: true, opacity: 0.16 })
    );
    rLine.renderOrder = 4;
    stGroup.add(rLine);
  }

  // 斜めカット頂部クラウンのライトアップ(控えめなブルー面発光の冠)
  const crownMat = new THREE.MeshBasicMaterial({ color: makeGlowColor(0x7fc4ef, 1.2), toneMapped: false });
  const crownRing = new THREE.Mesh(new THREE.TorusGeometry(15.5, 0.9, 10, 40), crownMat);
  crownRing.rotation.x = Math.PI / 2; crownRing.position.y = H - 10; stGroup.add(crownRing);

  // 足元ポディウムの整合: 外皮裾(半径~45m)と地面の隙間を埋める低い台座。
  // 近隣の実在ビルを避けるため控えめな径(44m)・低高(12m)。除外半径は DEFS で 40m に拡大済み。
  const podiumMat = new THREE.MeshStandardMaterial({ color: 0x3a4a5a, roughness: 0.6, metalness: 0.4, envMapIntensity: 0.8 });
  const podium = new THREE.Mesh(new THREE.CylinderGeometry(40, 44, 12, 40), podiumMat);
  podium.position.y = 6; stGroup.add(podium);

  addBeacon(stGroup, 0, H + 2, 0, 1.25, 1.1);
  return stGroup;
}

// ---- 3. 環球金融中心 SWFC（OSM実座標 289.0, 0, -176.9）斜め回転・全周ガラス・開口部照明 ----
// 上海環球金融中心(森ビル) 492m。正方形基部から 2 面が斜めに削ぎ落とされ、
// 上端がシャープな水平エッジ(栓抜き形)へ収束。頂部に横長の台形開口部。
// ロフト(断面補間)で滑らかなガラス曲面を作り、継ぎ目の目立つ押し出しハリボテを解消する。
function buildSWFC(){
  const swfc = new THREE.Group();
  const H = 487.4;          // 屋根高(尖らせる水平エッジ)
  const HALF = 29.0;        // 基部正方形の半辺(約58m角)
  const TOP_HALF_X = 30.0;  // 上端エッジの X 半幅(横長スラブ)
  const segV = 120;         // 縦分割(曲面を滑らかに)

  // 断面: 高さ t(0..1) で halfX(t) × halfZ(t) の矩形。
  //  - halfZ は上へ行くほど 0 近くまで細る(前後面が対角線状に削がれて knife-edge に)。
  //  - halfX はほぼ維持しつつ頂部でわずかに広がり横長スラブを作る。
  const halfX = t => HALF + (TOP_HALF_X - HALF) * Math.pow(t, 1.4);
  const halfZ = t => {
    // 下部はほぼ square、上へ行くほど薄く。最後は 1.2m まで残して面を保つ。
    const k = 1 - Math.pow(t, 1.18);
    return Math.max(1.2, HALF * k);
  };

  // ロフト本体(4 面)。上端は薄いスラブ、底は square。
  const pts = [], uvs = [], idx = [];
  const ring = t => {
    const hx = halfX(t), hz = halfZ(t), y = t * H;
    // 前(+Z), 右(+X), 後(-Z), 左(-X) を 4 頂点で(水平マリオンは UV で表現)
    return [
      [-hx, y, hz], [hx, y, hz],   // 前面(台形に削がれる大面)
      [hx, y, -hz], [-hx, y, -hz], // 後面
    ];
  };
  for (let j = 0; j <= segV; j++) {
    const t = j / segV;
    const r = ring(t);
    for (let k = 0; k < 4; k++) {
      pts.push(r[k][0], r[k][1], r[k][2]);
      uvs.push(k / 4, t);   // 面ごとの U、縦方向 V(実寸マリオン用は後段 repeat で調整)
    }
  }
  const stride = 4;
  for (let j = 0; j < segV; j++) {
    for (let k = 0; k < 4; k++) {
      const a = j * stride + k;
      const b = j * stride + (k + 1) % 4;
      const c = a + stride;
      const d = b + stride;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  // 継ぎ目の無い滑らかなダークブルー〜銀のカーテンウォール(水平マリオン主体)
  const glass = makeGlassCurtainMaterial([60, 100, 140], '#2c465e', 0.12, 601, 1 / 2.4, 1 / 9, {
    rows: 26, cols: 10, horizontalDominant: true, mechEvery: 7,
    metalness: 0.82, envMapIntensity: 1.72, emissiveIntensity: 0.26, noAO: true
  });
  glass.side = THREE.DoubleSide;
  const body = new THREE.Mesh(geo, glass);
  swfc.add(body);

  // 底面のフタ(基部正方形)
  const capMat = new THREE.MeshStandardMaterial({ color: 0x2a3948, roughness: 0.6, metalness: 0.5 });
  const cap = new THREE.Mesh(new THREE.BoxGeometry(HALF * 2, 3, HALF * 2), capMat);
  cap.position.y = 1.5; swfc.add(cap);

  // 頂部の台形開口部(97F≈439m 〜 100F≈474m)。横長・コンパクトに。
  // 前後面(±Z)を貫く穴を、暗い開口面＋内縁のブルー発光＋展望ブリッジで表現。
  const apTop = 474, apBot = 439;
  const apHalfTop = 30, apHalfBot = 26;  // 上辺60m / 下辺52m 相当
  // halfZ がこの高さで作る実際の板厚を取得
  const tTop = apTop / H, tBot = apBot / H;
  const zTop = halfZ(tTop), zBot = halfZ(tBot);
  const apZ = Math.max(zTop, zBot) + 0.2;
  // 開口の暗い内面(前後2枚)
  const apInnerMat = new THREE.MeshStandardMaterial({ color: 0x0b1420, roughness: 0.5, metalness: 0.3,
    emissive: 0x14304a, emissiveIntensity: 0.25 });
  [apZ, -apZ].forEach(zf => {
    const s = new THREE.Shape();
    s.moveTo(-apHalfBot, apBot); s.lineTo(apHalfBot, apBot);
    s.lineTo(apHalfTop, apTop); s.lineTo(-apHalfTop, apTop); s.closePath();
    const g = new THREE.ShapeGeometry(s);
    const m = new THREE.Mesh(g, apInnerMat);
    m.position.z = zf; if (zf < 0) m.rotation.y = Math.PI;
    swfc.add(m);
  });
  // 内縁ブルー LED ＋ 55m 展望ブリッジ(薄い水平スラブ)
  const ledMat = new THREE.MeshBasicMaterial({ color: makeGlowColor(0x5ec8ff, 1.5), toneMapped: false });
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(apHalfBot * 2, 1.6, apZ * 2), ledMat);
  bridge.position.set(0, apBot + 2, 0); swfc.add(bridge);
  [apZ + 0.05, -apZ - 0.05].forEach(zf => {
    addStrut(swfc, [-apHalfBot, apBot, zf], [apHalfBot, apBot, zf], 0.5, 0.5, ledMat);
    addStrut(swfc, [apHalfBot, apBot, zf], [apHalfTop, apTop, zf], 0.4, 0.4, ledMat);
    addStrut(swfc, [apHalfTop, apTop, zf], [-apHalfTop, apTop, zf], 0.5, 0.5, ledMat);
    addStrut(swfc, [-apHalfTop, apTop, zf], [-apHalfBot, apBot, zf], 0.4, 0.4, ledMat);
  });

  // 頂部の水平エッジ(横長スラブの上辺)を 1 本の発光バーで強調(薄暮の象徴的ブルー LED)
  const edgeLedMat = new THREE.MeshBasicMaterial({ color: makeGlowColor(0x4fb4f0, 1.35), toneMapped: false });
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(TOP_HALF_X * 2, 1.4, halfZ(1) * 2 + 0.4), edgeLedMat);
  topBar.position.y = H; swfc.add(topBar);

  addBeacon(swfc, -TOP_HALF_X * 0.6, H + 2, 0, 1.0, 0.5);
  addBeacon(swfc, TOP_HALF_X * 0.6, H + 2, 0, 1.0, 2.0);

  swfc.rotation.y = SWFC_ROT_Y;
  return swfc;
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

function buildJinMao(){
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

  // 16 セグメント構成。横幅の絞りはごく控えめ(遠目はほぼ直線の角柱)で、
  // 上へ行くほど各段の「高さ(縦)」を徐々に短くして竹の節のようなリズムを出す。
  // 断面は八角柱(正方形の角を落とした中華風)。節に金属リム＋縦リブで格子感。
  const SEG = 16;
  const ROOF_H = 385.5;     // 屋根高
  const baseW = 50;         // 基部の対辺半幅*2 相当
  const topW = 40;          // 屋根直下の幅(絞りは baseW→topW のごく緩やか)
  // 段の高さ配分: 上ほど短く(等比 0.93)。合計を ROOF_H に正規化。
  const segW = [];
  for (let i = 0; i < SEG; i++) segW.push(Math.pow(0.93, i));
  const segSum = segW.reduce((a, b) => a + b, 0);

  // 八角形断面ジオメトリ(半径 r)を Y 方向に押し出す箱の代わりに、
  // CylinderGeometry(8 分割)で節ごとに作る。角は 22.5°回転で中華塔らしく。
  function octMesh(r, h, mat){
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 8), mat);
    m.rotation.y = Math.PI / 8; // 辺を正面に
    return m;
  }

  let curY = 0;
  for (let i = 0; i < SEG; i++) {
    const t0 = i / SEG, t1 = (i + 1) / SEG;
    const h = (segW[i] / segSum) * ROOF_H;
    // 幅(対辺半径)はごく緩やかに絞る
    const rMid = (baseW + (topW - baseW) * ((t0 + t1) / 2)) * 0.5;
    const seg = octMesh(rMid, h, finMat);
    seg.position.y = curY + h * 0.5;
    jm.add(seg);
    // 節(竹の節): わずかに張り出す金属リム。上位 2 段は暖色クラウン色。
    const rim = octMesh(rMid * 1.04, 1.8, i >= SEG - 2 ? crownGlowMat : metalTrimMat);
    rim.position.y = curY + h - 0.9;
    jm.add(rim);
    curY += h;
  }

  // 尖塔クラウン: 屋根上〜420.5m。階段状に絞った細い尖塔＋暖色ライトアップ。
  const crownTopW = topW * 0.5;
  const crownBase = octMesh(crownTopW * 0.92, 10, metalTrimMat);
  crownBase.position.y = ROOF_H + 5; jm.add(crownBase);
  const crownGlow = octMesh(crownTopW * 0.66, 8, crownGlowMat);
  crownGlow.position.y = ROOF_H + 13; jm.add(crownGlow);
  // 階段状に絞る 3 段
  let sy = ROOF_H + 18, sr = crownTopW * 0.5;
  for (let i = 0; i < 3; i++) {
    const seg = octMesh(sr, 6, metalTrimMat);
    seg.position.y = sy + 3; jm.add(seg);
    sy += 6; sr *= 0.62;
  }
  // 細い尖塔 → 頂点 420.5m
  const spireTop = 420.5;
  const spireH = spireTop - sy;
  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 2.2, spireH, 10), metalTrimMat);
  spire.position.y = sy + spireH * 0.5; jm.add(spire);
  addBeacon(jm, 0, spireTop + 1, 0, 1.0, 1.8);
  return jm;
}
