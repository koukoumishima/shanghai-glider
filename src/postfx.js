// ポストエフェクト：ACESFilmic トーンマッピングと控えめな Bloom。
// Bloom の読み込みに失敗したら通常 render へ自動フォールバックする。
// Phase 3-A(上海ナイト): 夜景の黄金ライト・窓明かりが品よく滲むよう調整。
// 旧(薄暮) 0.94/0.20/0.35 → 夜は threshold を下げ(発光を拾う)、strength/radius を上げて
// ネオンのにじみを出す。鏡面スポットの白飛びは各 glb 側の roughness で抑制済み。
// Phase 3-B(ギラッとした上海ナイト): ネオン/メディアファサード/車の光リボンを
// しっかり滲ませるため threshold を 0.64 へ、strength を 0.46 へ、radius を 0.55 へ。
import * as THREE from 'three';

export const BLOOM_CFG = { threshold: 0.64, strength: 0.46, radius: 0.55 };

// レンダラーのトーンマッピング等の初期設定（index.html 側から呼ぶ）
export function configureRenderer(renderer){
  renderer.setSize(innerWidth, innerHeight);
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
}

// Bloom コンポーザを生成（失敗時は null を返す）
export async function initBloom(renderer, scene, camera){
  try {
    const [{ EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }] = await Promise.all([
      import('three/addons/postprocessing/EffectComposer.js'),
      import('three/addons/postprocessing/RenderPass.js'),
      import('three/addons/postprocessing/UnrealBloomPass.js'),
      import('three/addons/postprocessing/OutputPass.js')
    ]);
    const comp = new EffectComposer(renderer);
    comp.setPixelRatio(Math.min(devicePixelRatio, 2));
    comp.setSize(innerWidth, innerHeight);
    comp.addPass(new RenderPass(scene, camera));
    const bloom = new UnrealBloomPass(
      new THREE.Vector2(innerWidth, innerHeight),
      BLOOM_CFG.strength,
      BLOOM_CFG.radius,
      BLOOM_CFG.threshold
    );
    comp.addPass(bloom);
    comp.addPass(new OutputPass());
    console.info('Bloom enabled:', BLOOM_CFG);
    return comp;
  } catch (err) {
    console.warn('Bloom unavailable, falling back to standard renderer:', err);
    return null;
  }
}
