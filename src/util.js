// 汎用ユーティリティ（乱数・色・擬似AO・ポリゴン内判定）
// 1-A からの見た目・数値は一切変更していない。分割のための移設のみ。
import * as THREE from 'three';

// 決定論的 PRNG（seed が同じなら毎回同じ並び）
export function mulberry32(seed){
  let a = seed >>> 0;
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// シーン全体で共有する乱数（生成順に依存するため 1 本で共有する）
export const rand = mulberry32(20260401);

// 高輝度ドット用ヘルパー（Bloomが控えめににじむ）
export function makeGlowColor(hex, intensity = 1.6){
  const c = new THREE.Color(hex);
  c.multiplyScalar(intensity);
  return c;
}

// 擬似AO（建物最下部〜約 aoTop m をわずかに暗くして接地感を出す）
export function applyPseudoAO(mat, aoTop = 16.0, minShade = 0.64){
  mat.onBeforeCompile = shader => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vAoWorldY;')
      .replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\nvAoWorldY = (modelMatrix * vec4(transformed, 1.0)).y;'
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vAoWorldY;')
      .replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
        gl_FragColor.rgb *= mix(${minShade.toFixed(2)}, 1.0, smoothstep(0.0, ${aoTop.toFixed(1)}, vAoWorldY));`
      );
  };
  mat.customProgramCacheKey = () => `shanghai-ao-${aoTop}-${minShade}`;
  return mat;
}

// 点がポリゴン内にあるか（ray casting）
export function pointInPoly(x, z, poly){
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-12) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}
