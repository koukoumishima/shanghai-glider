// ポストエフェクト：ACESFilmic トーンマッピングと控えめな Bloom。
// Bloom の読み込みに失敗したら通常 render へ自動フォールバックする。
// 旧: threshold 0.84 / strength 0.22 / radius 0.35。
// 上海中心など超高層の鏡面スポット白飛びを抑えるため threshold を 0.88 へ引き上げ
// (最も明るい点だけ光らせる)、strength を 0.20 へ微減。窓明かりの控えめな滲みは維持。
import * as THREE from 'three';

export const BLOOM_CFG = { threshold: 0.88, strength: 0.20, radius: 0.35 };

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
