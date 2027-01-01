// ファサード（外壁）マテリアル生成群と、一般ビルが使う共有マテリアル一式・UVジェネレータ。
// 512x512 のフロア帯テクスチャ（外灘の石造調 / 陸家嘴のガラスカーテンウォール / 中低層）。
// 生成順・seed・数値は 1-A のまま（rand/mulberry32 の消費順も不変）。
import * as THREE from 'three';
import { mulberry32, applyPseudoAO } from './util.js';

// 外灘（西岸）石造調ファサード
export function makeBundFacadeMaterial(baseHex, trimHex, litChance, emissiveInt, seed){
  const W = 512, H = 512;
  const colC = document.createElement('canvas'); colC.width = W; colC.height = H;
  const emiC = document.createElement('canvas'); emiC.width = W; emiC.height = H;
  const gc = colC.getContext('2d');
  const ge = emiC.getContext('2d');
  const r = mulberry32(seed);

  gc.fillStyle = baseHex;
  gc.fillRect(0, 0, W, H);
  ge.fillStyle = '#000';
  ge.fillRect(0, 0, W, H);

  for (let i = 0; i < 650; i++) {
    gc.fillStyle = r() > 0.5 ? 'rgba(255,248,236,0.05)' : 'rgba(24,20,16,0.05)';
    gc.fillRect(r() * W, r() * H, 10 + r() * 34, 4 + r() * 12);
  }

  const rows = 10, cols = 16;
  const rh = H / rows, cw = W / cols;
  for (let row = 0; row < rows; row++) {
    const ry = row * rh;
    gc.fillStyle = trimHex;
    gc.fillRect(0, ry, W, 3);
    gc.fillStyle = 'rgba(0,0,0,0.16)';
    gc.fillRect(0, ry + 3, W, 2);
    // 外灘らしい暖色ライトアップ風の淡いグラデーション
    const isUplitBand = (row % 5 === 0) || (row % 5 === 4);
    if (isUplitBand) {
      const lg = gc.createLinearGradient(0, ry, 0, ry + rh);
      lg.addColorStop(0, 'rgba(255,214,142,0.16)');
      lg.addColorStop(1, 'rgba(255,214,142,0.02)');
      gc.fillStyle = lg;
      gc.fillRect(0, ry, W, rh);
      ge.fillStyle = 'rgba(190,130,68,0.16)';
      ge.fillRect(0, ry, W, rh * 0.45);
    }

    for (let col = 0; col < cols; col++) {
      const cx = col * cw;
      const wx = cx + cw * 0.28, wy = ry + rh * 0.22;
      const ww = cw * 0.44, wh = rh * 0.56;
      gc.fillStyle = trimHex;
      gc.fillRect(wx - 1.5, wy - 1.5, ww + 3, wh + 3);
      if (r() < litChance) {
        const pal = ['#e6c592', '#f2d9ad', '#d9e0e5', '#dfb780'];
        const wc = pal[Math.floor(r() * pal.length)];
        gc.fillStyle = wc; ge.fillStyle = wc;
        ge.fillRect(wx, wy, ww, wh);
      } else {
        const d = 28 + Math.floor(r() * 14);
        gc.fillStyle = `rgb(${d},${d + 6},${d + 16})`;
      }
      gc.fillRect(wx, wy, ww, wh);
      gc.fillStyle = 'rgba(30,26,22,0.5)';
      gc.fillRect(wx + ww * 0.5 - 0.5, wy, 1, wh);
    }
  }

  const map = new THREE.CanvasTexture(colC);
  const emi = new THREE.CanvasTexture(emiC);
  [map, emi].forEach(t => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / 44, 1 / 38);
    t.colorSpace = THREE.SRGBColorSpace;
  });

  return applyPseudoAO(new THREE.MeshStandardMaterial({
    map, emissive: 0xffffff, emissiveMap: emi, emissiveIntensity: emissiveInt,
    roughness: 0.76, metalness: 0.08, envMapIntensity: 0.58
  }), 15.0, 0.68);
}

// 陸家嘴（東岸）ガラスカーテンウォール。opts で行列数・反射・発光・透過などを制御。
export function makeGlassCurtainMaterial(baseRGB, mullionHex, litChance, seed, tileW, tileH, opts = {}){
  const W = 512, H = 512;
  const colC = document.createElement('canvas'); colC.width = W; colC.height = H;
  const emiC = document.createElement('canvas'); emiC.width = W; emiC.height = H;
  const rghC = document.createElement('canvas'); rghC.width = W; rghC.height = H;
  const gc = colC.getContext('2d');
  const ge = emiC.getContext('2d');
  const gr = rghC.getContext('2d');
  const r = mulberry32(seed);

  gc.fillStyle = `rgb(${baseRGB[0]},${baseRGB[1]},${baseRGB[2]})`;
  gc.fillRect(0, 0, W, H);
  ge.fillStyle = '#000';
  ge.fillRect(0, 0, W, H);
  gr.fillStyle = '#242424';
  gr.fillRect(0, 0, W, H);

  const rows = opts.rows || 16, cols = opts.cols || 20;
  const rh = H / rows, cw = W / cols;
  const horizontalOnly = !!opts.horizontalDominant;

  for (let row = 0; row < rows; row++) {
    const ry = row * rh;
    const floorLitFactor = r() < 0.34 ? 1.8 : r() < 0.65 ? 0.55 : 0.12;
    const floorShift = (r() - 0.5) * 14;
    const isMechFloor = opts.mechEvery && row > 0 && row % opts.mechEvery === 0;

    let col = 0;
    while (col < cols) {
      const runLen = Math.min(cols - col, r() < 0.45 ? 1 : r() < 0.8 ? 2 : 3);
      const isLit = !isMechFloor && (r() < litChance * floorLitFactor);
      const cx = col * cw, runW = runLen * cw;
      for (let k = 0; k < runLen; k++) {
        const px = (col + k) * cw;
        const shift = floorShift + (r() - 0.5) * 12;
        const cr = Math.max(12, Math.min(255, Math.round(baseRGB[0] + shift - (isMechFloor ? 12 : 0))));
        const cg = Math.max(14, Math.min(255, Math.round(baseRGB[1] + shift - (isMechFloor ? 10 : 0))));
        const cb = Math.max(18, Math.min(255, Math.round(baseRGB[2] + shift + 5 - (isMechFloor ? 8 : 0))));
        gc.fillStyle = `rgb(${cr},${cg},${cb})`;
        gc.fillRect(px, ry + 1, cw, rh - 3);
        const rv = isMechFloor ? 108 : 22 + Math.floor(r() * 30);
        gr.fillStyle = `rgb(${rv},${rv},${rv})`;
        gr.fillRect(px, ry + 1, cw, rh - 3);
      }
      if (isLit) {
        const pal = ['#e9c993', '#f2e2c4', '#dce4ec', '#e5ba7d', '#eed3a6'];
        const wc = pal[Math.floor(r() * pal.length)];
        const alpha = 0.45 + r() * 0.42;
        gc.save(); gc.globalAlpha = alpha; gc.fillStyle = wc;
        gc.fillRect(cx + 1.5, ry + rh * 0.30, runW - 3, rh * 0.38);
        gc.restore();
        ge.save(); ge.globalAlpha = alpha * 0.90; ge.fillStyle = wc;
        ge.fillRect(cx + 1.5, ry + rh * 0.30, runW - 3, rh * 0.38);
        ge.restore();
      }
      col += runLen;
    }
    gc.fillStyle = mullionHex;
    gc.fillRect(0, ry + rh - (isMechFloor ? 6 : 4), W, isMechFloor ? 6 : 4);
    gr.fillStyle = '#8b8b8b';
    gr.fillRect(0, ry + rh - 4, W, 4);
  }

  gc.fillStyle = mullionHex;
  gc.save();
  gc.globalAlpha = horizontalOnly ? 0.36 : 0.76;
  gr.fillStyle = '#787878';
  for (let col = 0; col < cols; col++) {
    gc.fillRect(col * cw, 0, horizontalOnly ? 1 : 1.5, H);
    if (!horizontalOnly) gr.fillRect(col * cw, 0, 1.5, H);
  }
  gc.restore();

  const map = new THREE.CanvasTexture(colC);
  const emi = new THREE.CanvasTexture(emiC);
  const rgh = new THREE.CanvasTexture(rghC);
  [map, emi, rgh].forEach(t => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / tileW, 1 / tileH);
  });
  map.colorSpace = THREE.SRGBColorSpace;
  emi.colorSpace = THREE.SRGBColorSpace;

  const mat = new THREE.MeshStandardMaterial({
    map, emissive: 0xffffff, emissiveMap: emi,
    emissiveIntensity: opts.emissiveIntensity ?? 0.30,
    roughness: opts.roughness ?? 1.0, roughnessMap: rgh,
    metalness: opts.metalness ?? 0.70,
    envMapIntensity: opts.envMapIntensity ?? 1.55,
    transparent: !!opts.transparent,
    opacity: opts.opacity ?? 1.0,
    depthWrite: opts.depthWrite ?? true
  });
  return opts.noAO ? mat : applyPseudoAO(mat, 20.0, 0.62);
}

// 陸家嘴の中低層（金属バンド＋窓）
export function makeModernMidLowMaterial(baseHex, bandHex, litChance, emissiveInt, seed){
  const W = 512, H = 512;
  const colC = document.createElement('canvas'); colC.width = W; colC.height = H;
  const emiC = document.createElement('canvas'); emiC.width = W; emiC.height = H;
  const gc = colC.getContext('2d');
  const ge = emiC.getContext('2d');
  const r = mulberry32(seed);

  gc.fillStyle = baseHex;
  gc.fillRect(0, 0, W, H);
  ge.fillStyle = '#000';
  ge.fillRect(0, 0, W, H);

  const rows = 12, cols = 16;
  const rh = H / rows, cw = W / cols;
  for (let row = 0; row < rows; row++) {
    const ry = row * rh;
    gc.fillStyle = bandHex;
    gc.fillRect(0, ry, W, 3);
    const floorLit = r() < 0.45 ? 1.5 : 0.4;
    for (let col = 0; col < cols; col++) {
      const cx = col * cw;
      const wx = cx + cw * 0.14, wy = ry + rh * 0.32;
      const ww = cw * 0.72, wh = rh * 0.38;
      if (r() < litChance * floorLit) {
        const pal = ['#e8c996', '#dce4ec', '#f0dbb8'];
        const wc = pal[Math.floor(r() * pal.length)];
        const alpha = 0.45 + r() * 0.4;
        gc.save(); gc.globalAlpha = alpha; gc.fillStyle = wc; gc.fillRect(wx, wy, ww, wh); gc.restore();
        ge.save(); ge.globalAlpha = alpha * 0.9; ge.fillStyle = wc; ge.fillRect(wx, wy, ww, wh); ge.restore();
      } else {
        const v = 34 + Math.floor(r() * 18);
        gc.fillStyle = `rgb(${v},${v + 10},${v + 20})`;
        gc.fillRect(wx, wy, ww, wh);
      }
    }
  }

  const map = new THREE.CanvasTexture(colC);
  const emi = new THREE.CanvasTexture(emiC);
  [map, emi].forEach(t => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / 42, 1 / 40);
    t.colorSpace = THREE.SRGBColorSpace;
  });

  return applyPseudoAO(new THREE.MeshStandardMaterial({
    map, emissive: 0xffffff, emissiveMap: emi, emissiveIntensity: emissiveInt,
    roughness: 0.62, metalness: 0.18, envMapIntensity: 0.72
  }), 12.0, 0.66);
}

export function makeRoofMaterial(hex, seed){
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  const r = mulberry32(seed);
  g.fillStyle = hex; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 160; i++) {
    g.fillStyle = r() > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.08)';
    g.fillRect(r() * 128, r() * 128, 4 + r() * 18, 4 + r() * 18);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / 24, 1 / 24);
  t.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: t, roughness: 0.88, metalness: 0.08, envMapIntensity: 0.48 });
}

// メートル単位の押し出しジオメトリ用 UV（壁は高さ方向を実寸でマップ）
export const metricUVGenerator = {
  generateTopUV(geometry, vertices, indexA, indexB, indexC) {
    return [
      new THREE.Vector2(vertices[indexA * 3], vertices[indexA * 3 + 1]),
      new THREE.Vector2(vertices[indexB * 3], vertices[indexB * 3 + 1]),
      new THREE.Vector2(vertices[indexC * 3], vertices[indexC * 3 + 1])
    ];
  },
  generateSideWallUV(geometry, vertices, indexA, indexB, indexC, indexD) {
    const ax = vertices[indexA * 3], ay = vertices[indexA * 3 + 1], az = vertices[indexA * 3 + 2];
    const bx = vertices[indexB * 3], by = vertices[indexB * 3 + 1], bz = vertices[indexB * 3 + 2];
    const cz = vertices[indexC * 3 + 2], dz = vertices[indexD * 3 + 2];
    const len = Math.hypot(bx - ax, by - ay);
    return [
      new THREE.Vector2(0, az),
      new THREE.Vector2(len, bz),
      new THREE.Vector2(len, cz),
      new THREE.Vector2(0, dz)
    ];
  }
};

// 一般ビルが使う共有マテリアル一式を生成する。
// 生成順は元の index.html と同一（roof→bund→ljzHigh→ljzMidLow）。
export function createBuildingMaterials(){
  const bundRoofMat = makeRoofMaterial('#66615b', 301);
  const ljzRoofMat = makeRoofMaterial('#545a64', 302);
  const bundWallMats = [
    makeBundFacadeMaterial('#d1c2a9', '#e0d5bf', 0.15, 0.38, 101),
    makeBundFacadeMaterial('#c2ac92', '#d5c4ae', 0.10, 0.28, 102),
    makeBundFacadeMaterial('#a19f9b', '#bbb9b4', 0.15, 0.36, 103),
    makeBundFacadeMaterial('#a98472', '#c3a698', 0.11, 0.30, 104),
  ];
  const ljzHighWallMats = [
    makeGlassCurtainMaterial([58, 86, 114], '#293b4f', 0.14, 201, 48, 56, { emissiveIntensity: 0.38, mechEvery: 8 }),
    makeGlassCurtainMaterial([84, 106, 126], '#405061', 0.07, 202, 50, 56, { emissiveIntensity: 0.18, mechEvery: 8 }),
    makeGlassCurtainMaterial([46, 66, 92], '#223144', 0.16, 203, 46, 54, { emissiveIntensity: 0.40, mechEvery: 8 }),
    makeGlassCurtainMaterial([92, 82, 76], '#3e3631', 0.09, 204, 48, 56, { emissiveIntensity: 0.22, mechEvery: 8 }),
    makeGlassCurtainMaterial([68, 94, 118], '#314559', 0.11, 205, 48, 56, { emissiveIntensity: 0.28, mechEvery: 8 }),
    makeGlassCurtainMaterial([54, 72, 96], '#29374b', 0.06, 206, 48, 54, { emissiveIntensity: 0.16, mechEvery: 8 }),
  ];
  const ljzMidLowWallMats = [
    makeModernMidLowMaterial('#b8bcc2', '#8f959f', 0.12, 0.28, 211),
    makeModernMidLowMaterial('#979ea7', '#737a85', 0.07, 0.18, 212),
    makeModernMidLowMaterial('#828a95', '#616872', 0.14, 0.32, 213),
    makeModernMidLowMaterial('#a7acb3', '#808690', 0.08, 0.20, 214),
  ];
  return { bundRoofMat, ljzRoofMat, bundWallMats, ljzHighWallMats, ljzMidLowWallMats };
}
