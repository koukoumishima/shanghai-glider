// 外部 .glb モデルのロードと正規化。
// three r160 の GLTFLoader(＋任意で DRACOLoader)を importmap の three/addons から読む。
// ファイルが無い/読込失敗時は呼び出し側でコードモデルへフォールバックする(ここでは throw/null)。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

let _loader = null;
function loader(){
  if (_loader) return _loader;
  _loader = new GLTFLoader();
  // Draco 圧縮 glb に対応(未使用でも設定だけしておく。デコーダは three r160 同梱の CDN)。
  // 圧縮を使わない .glb でも問題なく読める。
  import('three/addons/loaders/DRACOLoader.js').then(({ DRACOLoader }) => {
    const draco = new DRACOLoader();
    draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/');
    _loader.setDRACOLoader(draco);
  }).catch(() => { /* Draco 不要ならスキップ */ });
  return _loader;
}

// gltf.scene を「底面 y=0 接地 → targetHeight へ等比スケール → (rotDeg+yawOffset) 回転」し、
// 影・環境マップ反射を有効化した Group を返す。定義の x,z へ配置済み。
function normalize(root, def, renderer){
  const group = new THREE.Group();
  group.add(root);

  // まず回転を適用してから bbox を測る(回転で接地・寸法が変わるため)
  const yaw = THREE.MathUtils.degToRad((def.rotDeg || 0) + (def.yawOffset || 0));
  root.rotation.y = yaw;
  root.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);
  const height = size.y || 1;
  const scale = (def.targetHeight || height) / height;
  root.scale.setScalar(scale);
  root.updateMatrixWorld(true);

  // スケール後に再計測して底面を y=0 へ、水平中心を原点へ
  const box2 = new THREE.Box3().setFromObject(root);
  const center = new THREE.Vector3();
  box2.getCenter(center);
  root.position.x += -center.x;
  root.position.z += -center.z;
  root.position.y += -box2.min.y;

  // マテリアル: 環境マップ反射と影を有効化(PMREM は scene.environment を自動利用)
  root.traverse(obj => {
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach(m => {
        if (!m) return;
        if ('envMapIntensity' in m) m.envMapIntensity = Math.max(m.envMapIntensity ?? 1, 1.2);
        m.needsUpdate = true;
      });
    }
  });

  group.position.set(def.x, 0, def.z);
  return group;
}

// 1 つのランドマーク .glb を読み込む。成功で正規化済み Group、失敗で reject。
export function loadLandmarkModel(def, renderer){
  return new Promise((resolve, reject) => {
    loader().load(
      def.modelPath,
      gltf => {
        try {
          const g = normalize(gltf.scene, def, renderer);
          // クレジット(作者/ライセンス)を glb の userData かサイドカーから拾う枠
          g.userData.credit = (gltf.parser && gltf.parser.json
            && gltf.parser.json.asset && gltf.parser.json.asset.extras
            && gltf.parser.json.asset.extras.credit) || def.credit || null;
          resolve(g);
        } catch (e) { reject(e); }
      },
      undefined,
      err => reject(err)
    );
  });
}

// 追加の外部建築(和平飯店・海関大楼など)を assets/models/extras.json から配置。
// extras.json 形式: [{ "modelPath":"assets/models/peace_hotel.glb",
//                      "x":.., "z":.., "targetHeight":.., "rotDeg":.., "yawOffset":..,
//                      "credit":"..." }]
// ファイルが無い/空配列でもエラーにせず、配置したモデルのクレジット配列を返す。
export async function buildExtraModels(scene, renderer){
  const credits = [];
  let list = [];
  try {
    const res = await fetch('assets/models/extras.json');
    if (res.ok) list = await res.json();
  } catch (_) { return credits; }
  if (!Array.isArray(list) || list.length === 0) return credits;

  await Promise.all(list.map(async def => {
    if (!def.modelPath) return;
    try {
      const g = await loadLandmarkModel(def, renderer);
      scene.add(g);
      if (g.userData.credit || def.credit) credits.push(g.userData.credit || def.credit);
    } catch (_) { /* 未配置/失敗はスキップ */ }
  }));
  return credits;
}
