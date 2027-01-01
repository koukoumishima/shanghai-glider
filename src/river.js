// 黄浦江：水面メッシュ、川の内外判定・岸エッジ取得、観光船用の中心線カーブ。
// さざ波/縦揺らぎ反射のテクスチャはアニメーションループでオフセットを更新する。
// 数値・色味（1-A の water color 0x163747 / envMapIntensity 1.35 等）は不変。
import * as THREE from 'three';
import { mulberry32, pointInPoly } from './util.js';

function makeWaterBumpTexture(){
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#808080';
  g.fillRect(0, 0, 512, 512);
  const wr = mulberry32(44);
  for (let i = 0; i < 2400; i++) {
    const x = wr() * 512, y = wr() * 512;
    const w = 10 + wr() * 44, h = 1.2 + wr() * 3.0;
    const shade = 78 + Math.floor(wr() * 105);
    g.fillStyle = `rgba(${shade},${shade},${shade},0.26)`;
    g.fillRect(x, y, w, h);
    if (x + w > 512) g.fillRect(x - 512, y, w, h);
  }
  for (let i = 0; i < 900; i++) {
    const x = wr() * 512, y = wr() * 512;
    const w = 4 + wr() * 14, h = 0.8 + wr() * 1.4;
    const bright = 180 + Math.floor(wr() * 70);
    g.fillStyle = `rgba(${bright},${bright},${bright},0.20)`;
    g.fillRect(x, y, w, h);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / 120, 1 / 120);
  return t;
}

function makeWaterShimmerTexture(){
  const c = document.createElement('canvas');
  c.width = 512; c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, 512, 512);
  const sr = mulberry32(405);
  // 岸沿いらしい細長い縦方向の光の揺らぎ（暖色〜淡い青白）
  for (let i = 0; i < 260; i++) {
    const x = sr() * 512;
    const y = sr() * 512;
    const w = 1.2 + sr() * 3.2;
    const h = 18 + sr() * 75;
    const col = sr() < 0.62 ? '255,205,135' : '170,212,248';
    const grad = g.createLinearGradient(x, y, x, y + h);
    grad.addColorStop(0.0, `rgba(${col},0)`);
    grad.addColorStop(0.5, `rgba(${col},${0.16 + sr() * 0.22})`);
    grad.addColorStop(1.0, `rgba(${col},0)`);
    g.fillStyle = grad;
    g.fillRect(x, y, w, h);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / 210, 1 / 240);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// 川データを読み込み、水面を設置し、ジオメトリ問い合わせ用のヘルパーを返す。
export async function buildRiver(scene){
  const waterBump = makeWaterBumpTexture();
  const waterShimmer = makeWaterShimmerTexture();
  const waterMat = new THREE.MeshPhysicalMaterial({
    color: 0x163747,
    roughness: 0.11,
    metalness: 0.62,
    clearcoat: 0.92,
    clearcoatRoughness: 0.09,
    bumpMap: waterBump,
    bumpScale: 0.68,
    emissive: 0xffffff,
    emissiveMap: waterShimmer,
    emissiveIntensity: 0.34,
    envMapIntensity: 1.35
  });

  const riverPolys = await (await fetch('river.json')).json();
  const riverBoxes = [];
  for (const pts of riverPolys) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of pts) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    riverBoxes.push({ minX, maxX, minZ, maxZ, poly: pts });

    const shape = new THREE.Shape();
    pts.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, waterMat);
    mesh.position.y = -1;
    scene.add(mesh);
  }

  function isPointInRiver(x, z){
    for (let i = 0; i < riverBoxes.length; i++) {
      const rb = riverBoxes[i];
      if (x >= rb.minX && x <= rb.maxX && z >= rb.minZ && z <= rb.maxZ) {
        if (pointInPoly(x, z, rb.poly)) return true;
      }
    }
    return false;
  }

  const mainRiverPolys = riverPolys.filter(poly => {
    let minX = Infinity, maxX = -Infinity;
    for (const [x] of poly) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
    return maxX >= -1500 && minX <= 1000;
  });

  function getRiverEdgesAtZ(cz){
    let minX = Infinity, maxX = -Infinity;
    for (const poly of mainRiverPolys) {
      const n = poly.length;
      for (let i = 0; i < n; i++) {
        const [x1, z1] = poly[i], [x2, z2] = poly[(i + 1) % n];
        if ((z1 <= cz && cz < z2) || (z2 <= cz && cz < z1)) {
          const ix = x1 + (cz - z1) * (x2 - x1) / (z2 - z1);
          if (ix >= -1500 && ix <= 1000) {
            if (ix < minX) minX = ix;
            if (ix > maxX) maxX = ix;
          }
        }
      }
    }
    return minX < Infinity ? [minX, maxX] : null;
  }

  // 観光船用の川の中心線カーブ
  const riverCenterline = [];
  for (let z = -900; z <= 900; z += 75) {
    const e = getRiverEdgesAtZ(z);
    if (e) riverCenterline.push(new THREE.Vector3((e[0] + e[1]) * 0.5, 0.2, z));
  }
  const riverCurve = new THREE.CatmullRomCurve3(riverCenterline);

  return { riverPolys, riverBoxes, isPointInRiver, getRiverEdgesAtZ, riverCurve, waterBump, waterShimmer };
}
