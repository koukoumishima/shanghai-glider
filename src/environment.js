// 環境（空ドーム・PMREM環境マップ・霧・ライティング・地面）。
// 後工程の「昼／夕（トワイライト）／夜景」切り替えを足しやすいよう、
// 空・霧・ライトのパラメータを TWILIGHT プリセットとして 1 か所にまとめた。
// 値はすべて 1-A 時点のトワイライトのまま（見た目は不変）。
import * as THREE from 'three';
import { mulberry32 } from './util.js';

// ---- プリセット定義 --------------------------------------------------------
// 現状は TWILIGHT（薄暮）のみ。将来 DAY / NIGHT を同じ形で足す想定。
// horizon は「空ドーム下端・背景・霧」で共有し、地面外周の境目を溶かすための色。
export const TWILIGHT = {
  sunDir: [-0.80, 0.13, 0.58],
  horizon: 0xbf9a96,
  fog: { near: 1250, far: 3450 },
  sky: {
    top: 0x1b2649,
    mid: 0x4c5277,
    low: 0x9a7c8a,
    lowerBlend: 0x8a727a
  },
  // PMREM 環境マップ用の縦グラデーション（薄暮）
  envStops: [
    [0.00, '#222d52'], [0.28, '#53577d'], [0.45, '#a0828f'],
    [0.50, '#d2a294'], [0.56, '#7c6b74'], [0.72, '#49505e'], [1.00, '#363c48']
  ],
  lights: {
    hemiSky: 0xf0d6cc, hemiGround: 0x4b5870, hemiInt: 1.38,
    sunColor: 0xf7c9a3, sunInt: 1.78,
    fillColor: 0x8fa8d8, fillInt: 0.92, fillPos: [760, 320, -560]
  },
  toneExposure: 1.12
};

// Phase 3-A: 濃紺×黄金の『上海ナイト』。寒色の夜空 × 暖色の街光のコントラスト。
export const NIGHT = {
  sunDir: [-0.55, 0.34, 0.40],        // 上空の月光/都市反射の向き
  horizon: 0x14223e,                  // 地平線(藍)。背景・霧・空下端で共有
  fog: { near: 900, far: 3600 },      // 濃紺の距離フォグ(高さフォグは別途シェーダ)
  fogColor: 0x0a1224,                 // 高さフォグ/距離フォグの色(濃紺)
  heightFog: { base: -4, top: 120, density: 0.9 }, // 低高度ほど濃く、頭は抜ける
  sky: {
    top: 0x040916,      // 天頂: 深い濃紺
    mid: 0x0a1630,      // 中層: 藍
    low: 0x16243f,      // 地平線付近: 藍
    lowerBlend: 0x2b2430 // 地平線薄帯: 都市光害の微かな暖紫
  },
  // PMREM: 濃紺の夜空＋地平線の黄金/シアン光帯(ガラスが夜景を映す)
  envStops: [
    [0.00, '#030712'], [0.30, '#08122a'], [0.46, '#14233f'],
    [0.50, '#24324a'], [0.54, '#3a3330'], [0.70, '#0c1526'], [1.00, '#05080f']
  ],
  lights: {
    // 右奥の中低層が黒潰れしないよう少し底上げ(空=濃青, 地=暗アンバー)
    hemiSky: 0x3a5a9a, hemiGround: 0x2e2216, hemiInt: 1.18,
    sunColor: 0x8fb0ea, sunInt: 1.05,                        // 月光/上空反射の青白
    fillColor: 0x54688f, fillInt: 0.58, fillPos: [760, 320, -560]
  },
  toneExposure: 1.14   // 夜景のネオンを潰さず底上げ(1.02→1.14)
};

// index.html 側の初期視点・その他と整合させるため、現行プリセットを公開する。
export const ACTIVE = NIGHT;
export const HORIZON_COLOR = ACTIVE.horizon;

// ---- 構築 ------------------------------------------------------------------
// scene / renderer を受け取り、背景・霧・空・環境マップ・ライト・地面を設置する。
// 戻り値は後で切り替えに使えるハンドル（今は未使用でも公開しておく）。
export function buildEnvironment(scene, renderer, preset = ACTIVE){
  const sunDir = new THREE.Vector3(...preset.sunDir).normalize();
  const isNight = preset === NIGHT || !!preset.heightFog;

  scene.background = new THREE.Color(preset.horizon);
  // 距離フォグは濃紺(夜景は fogColor、薄暮は horizon)。
  const fogCol = new THREE.Color(preset.fogColor != null ? preset.fogColor : preset.horizon);
  scene.fog = new THREE.Fog(fogCol, preset.fog.near, preset.fog.far);
  // 高さフォグ: 標準マテリアルの fog シェーダを 1 度だけ差し替え、低高度ほど濃く。
  if (preset.heightFog) installHeightFog(preset.heightFog, fogCol);

  // 夕暮れグラデーションの空ドーム
  const skyGeo = new THREE.SphereGeometry(6200, 36, 22);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uTopColor: { value: new THREE.Color(preset.sky.top) },
      uMidColor: { value: new THREE.Color(preset.sky.mid) },
      uLowColor: { value: new THREE.Color(preset.sky.low) },
      uHorizonColor: { value: new THREE.Color(preset.horizon) },
      uLowerBlend: { value: new THREE.Color(preset.sky.lowerBlend) },
      uSunDir: { value: sunDir },
      uSunGlow: { value: isNight ? 0.0 : 1.0 }
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uMidColor;
      uniform vec3 uLowColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uLowerBlend;
      uniform vec3 uSunDir;
      uniform float uSunGlow;
      varying vec3 vWorldDir;
      void main() {
        vec3 d = normalize(vWorldDir);
        float h = d.y;
        vec3 col;
        if (h >= 0.0) {
          float t1 = smoothstep(0.0, 0.15, h);
          float t2 = smoothstep(0.11, 0.44, h);
          float t3 = smoothstep(0.32, 0.90, h);
          col = mix(uHorizonColor, uLowColor, t1);
          col = mix(col, uMidColor, t2);
          col = mix(col, uTopColor, t3);
        } else {
          col = mix(uHorizonColor, uLowerBlend, smoothstep(0.0, -0.35, h));
        }
        float sunAmt = max(dot(d, uSunDir), 0.0);
        // 昼/薄暮は太陽グロー。夜(uSunGlow=0)では地平線付近に控えめな都市光害の帯のみ。
        col += vec3(0.95, 0.70, 0.52) * pow(sunAmt, 9.0) * 0.22 * uSunGlow;
        col += vec3(1.0, 0.88, 0.75) * pow(sunAmt, 84.0) * 0.48 * uSunGlow;
        // 夜: 地平線付近の都市光害グロー(青紫〜アンバー)。遠景の黒い切れ目を柔らかく溶かす。
        float haze = smoothstep(0.16, 0.0, abs(h)) * (1.0 - uSunGlow);
        col += mix(vec3(0.10, 0.09, 0.16), vec3(0.22, 0.16, 0.08), smoothstep(-0.05, 0.05, h)) * haze;
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  scene.add(skyMesh);

  // PMREM 用・薄暮環境マップ
  {
    const c = document.createElement('canvas');
    c.width = 512; c.height = 256;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 0, 256);
    preset.envStops.forEach(([stop, color]) => grad.addColorStop(stop, color));
    g.fillStyle = grad;
    g.fillRect(0, 0, 512, 256);
    const sg = g.createRadialGradient(130, 120, 4, 130, 120, 96);
    sg.addColorStop(0.0, 'rgba(255,232,204,0.88)');
    sg.addColorStop(0.3, 'rgba(235,176,138,0.42)');
    sg.addColorStop(1.0, 'rgba(210,145,120,0.0)');
    g.fillStyle = sg;
    g.fillRect(0, 0, 512, 256);
    const cg = g.createRadialGradient(365, 132, 6, 365, 132, 120);
    cg.addColorStop(0.0, 'rgba(138,176,216,0.40)');
    cg.addColorStop(1.0, 'rgba(90,120,160,0.0)');
    g.fillStyle = cg;
    g.fillRect(0, 0, 512, 256);
    const envTex = new THREE.CanvasTexture(c);
    envTex.mapping = THREE.EquirectangularReflectionMapping;
    envTex.colorSpace = THREE.SRGBColorSpace;
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    scene.environment = pmrem.fromEquirectangular(envTex).texture;
    envTex.dispose();
    pmrem.dispose();
  }

  // ライティング（影側の黒つぶれを防ぎ階調を残す）
  const L = preset.lights;
  scene.add(new THREE.HemisphereLight(L.hemiSky, L.hemiGround, L.hemiInt));
  const sunLight = new THREE.DirectionalLight(L.sunColor, L.sunInt);
  sunLight.position.copy(sunDir).multiplyScalar(1400);
  scene.add(sunLight);
  const fillLight = new THREE.DirectionalLight(L.fillColor, L.fillInt);
  fillLight.position.set(...L.fillPos);
  scene.add(fillLight);

  // 地面（夜は暗いスレート、薄暮はグレー。水平線へ溶ける円形）
  const gMat = new THREE.MeshStandardMaterial({
    map: makeGroundTexture(isNight),
    roughness: 0.92,
    metalness: 0.04,
    envMapIntensity: isNight ? 0.25 : 0.42
  });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(9000, 48), gMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, -3, 0);
  scene.add(ground);

  return { sunDir, skyMesh, sunLight, fillLight, ground };
}

// 高さフォグ: three の fog シェーダチャンクを 1 度だけ差し替え、距離フォグに
// 「低高度(ワールドY)ほど濃く、高層の頭は抜ける」係数を掛ける。全標準マテリアルに一括適用。
// 追加の per-material onBeforeCompile が不要なのでマージやバッファ構成に影響しない(安全)。
let _heightFogInstalled = false;
function installHeightFog(cfg, fogColor){
  if (_heightFogInstalled) return;
  _heightFogInstalled = true;
  const base = (cfg.base ?? -4).toFixed(2);
  const top = (cfg.top ?? 120).toFixed(2);
  const dens = (cfg.density ?? 0.9).toFixed(3);

  // world Y を fog varying へ。worldPosition に依存せず自前で算出(全マテリアルで安全)。
  THREE.ShaderChunk.fog_vertex = THREE.ShaderChunk.fog_vertex +
    '\n#ifdef USE_FOG\n  vFogWorldY = (modelMatrix * vec4( transformed, 1.0 )).y;\n#endif\n';
  THREE.ShaderChunk.fog_pars_vertex = THREE.ShaderChunk.fog_pars_vertex +
    '\n#ifdef USE_FOG\n  varying float vFogWorldY;\n#endif\n';
  THREE.ShaderChunk.fog_pars_fragment = THREE.ShaderChunk.fog_pars_fragment +
    '\n#ifdef USE_FOG\n  varying float vFogWorldY;\n#endif\n';

  // fog_fragment: 既存の fogFactor に高さ係数を掛ける。
  //   低高度(base)で密度最大、top で 0 へ。距離フォグと合成。
  THREE.ShaderChunk.fog_fragment = `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  float hFog = clamp((${top} - vFogWorldY) / (${top} - (${base})), 0.0, 1.0);
  hFog = pow(hFog, 1.4) * ${dens};
  fogFactor = clamp(fogFactor + hFog * (1.0 - fogFactor), 0.0, 1.0);
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif`;
}

function makeGroundTexture(isNight){
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = isNight ? '#1a1f2a' : '#535862';
  g.fillRect(0, 0, 256, 256);
  const gr = mulberry32(91);
  for (let i = 0; i < 650; i++) {
    const x = gr() * 256, y = gr() * 256, s = 2 + gr() * 16;
    const v = (isNight ? 26 : 72) + Math.floor(gr() * (isNight ? 16 : 28));
    g.fillStyle = `rgba(${v},${v + 3},${v + 7},0.22)`;
    g.fillRect(x, y, s, s);
  }
  g.strokeStyle = isNight ? 'rgba(60,70,92,0.18)' : 'rgba(110,116,128,0.22)';
  g.lineWidth = 1;
  for (let p = 0; p < 256; p += 32) {
    g.beginPath(); g.moveTo(p, 0); g.lineTo(p, 256); g.stroke();
    g.beginPath(); g.moveTo(0, p); g.lineTo(256, p); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(120, 120);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
