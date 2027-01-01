// 外部 .glb モデルのロードと正規化。
// three r160 の GLTFLoader(＋任意で DRACOLoader)を importmap の three/addons から読む。
// ファイルが無い/読込失敗時は呼び出し側でコードモデルへフォールバックする(ここでは throw/null)。
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// three r160 同梱の Draco デコーダ。GLTFLoader 用の正規サブフォルダ(gltf/)を指す。
// この配下に draco_decoder.js / draco_decoder.wasm / draco_wasm_wrapper.js が存在する
// (r160 の examples/jsm/libs/draco/gltf/)。末尾スラッシュ必須。
const DRACO_PATH = 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/gltf/';

let _loaderPromise = null;
// GLTFLoader を 1 度だけ生成し、Draco を非同期で確実にセットしてから返す(競合回避)。
// 非圧縮 .glb は Draco 設定に関わらず読めるため、Draco import 失敗時も GLTFLoader は返す。
function getLoader(){
  if (_loaderPromise) return _loaderPromise;
  _loaderPromise = (async () => {
    const gltf = new GLTFLoader();
    try {
      const { DRACOLoader } = await import('three/addons/loaders/DRACOLoader.js');
      const draco = new DRACOLoader();
      draco.setDecoderPath(DRACO_PATH);
      draco.preload(); // デコーダを事前取得(失敗しても非圧縮 glb には影響しない)
      gltf.setDRACOLoader(draco);
    } catch (_) { /* Draco 不要/失敗でも続行 */ }
    return gltf;
  })();
  return _loaderPromise;
}

// マテリアル名が hideMaterials に一致するメッシュを除去(巨大地面プレート等)。
// メッシュ名は本体と重複しうるため「マテリアル名」で判定する。除去したメッシュを返す。
function removeByMaterialName(root, hideMaterials){
  if (!hideMaterials || hideMaterials.length === 0) return [];
  const hideSet = new Set(hideMaterials);
  const removed = [];
  const toRemove = [];
  root.traverse(obj => {
    if (!obj.isMesh) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    // どれかのマテリアル名が一致したら除去対象(地面板は単一マテリアルが通例)
    if (mats.some(m => m && hideSet.has(m.name))) {
      toRemove.push(obj);
      removed.push({ mesh: obj.name, materials: mats.map(m => m && m.name).filter(Boolean) });
    }
  });
  toRemove.forEach(obj => { if (obj.parent) obj.parent.remove(obj); });
  return removed;
}

// 半透明/ガラス系マテリアルを薄暮になじませる補正。元パラメータをログ用に収集して返す。
function applyGlass(root, def){
  const targets = def.targetMaterials ? new Set(def.targetMaterials) : null;
  const mode = def.glassMode || null; // 'keep' | 'opaque' | 'smoked'
  const reported = [];
  root.traverse(obj => {
    if (!obj.isMesh) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    mats.forEach(m => {
      if (!m) return;
      const wasTransparent = !!m.transparent || (m.opacity != null && m.opacity < 1)
        || (m.transmission != null && m.transmission > 0) || !!m.alphaMap;
      if (wasTransparent) {
        reported.push({ material: m.name, transparent: !!m.transparent,
          opacity: m.opacity, transmission: m.transmission ?? 0, alphaMap: !!m.alphaMap });
      }
      // doubleSide はモデル全体 or 指定マテリアルに適用
      if (def.doubleSide && (!targets || targets.has(m.name))) {
        m.side = THREE.DoubleSide; m.needsUpdate = true;
      }
      // glassMode は対象(指定が無ければ「元々半透明」のマテリアル)に適用
      const isGlassTarget = targets ? targets.has(m.name) : wasTransparent;
      if (mode && isGlassTarget) {
        if (def.glassColor != null && 'color' in m && m.color) m.color.set(def.glassColor);
        if (def.glassRoughness != null && 'roughness' in m) m.roughness = def.glassRoughness;
        if (def.glassMetalness != null && 'metalness' in m) m.metalness = def.glassMetalness;
        if (def.glassEnvIntensity != null && 'envMapIntensity' in m) m.envMapIntensity = def.glassEnvIntensity;
        if (mode === 'opaque') {
          m.transparent = false; m.opacity = 1;
          if ('transmission' in m) m.transmission = 0;
        } else if (mode === 'smoked') {
          m.transparent = true;
          m.opacity = def.glassOpacity != null ? def.glassOpacity : 0.55;
          if ('transmission' in m) m.transmission = 0;
        } // 'keep' は透明度そのまま(色/質感のみ補正)
        m.needsUpdate = true;
      }
    });
  });
  return reported;
}

// gltf.scene を正規化: hideMaterials 除去 → (本体のみの)Box3 で X/Z センタリング＆接地 →
// targetHeight へ等比スケール → (rotDeg+yawOffset) 回転 → ガラス補正 → 影/環境反射。
function normalize(root, def, renderer){
  const group = new THREE.Group();
  group.add(root);

  // 1) 巨大地面プレート等をマテリアル名で除去(Box3 計算から外す)
  const removed = removeByMaterialName(root, def.hideMaterials);

  // 2) 回転を先に適用(回転で寸法・中心が変わるため)
  const yaw = THREE.MathUtils.degToRad((def.rotDeg || 0) + (def.yawOffset || 0));
  root.rotation.y = yaw;
  root.updateMatrixWorld(true);

  // 3) 本体のみの Box3。jin_mao は原点から X に大きくズレるため中心を原点へ。
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3(); box.getSize(size);
  const height = size.y || 1;
  const scale = (def.targetHeight || height) / height;
  root.scale.setScalar(scale);
  root.updateMatrixWorld(true);

  // 4) スケール後に再計測 → 中心 X/Z を原点へ、底面 min.y を 0 へ
  const box2 = new THREE.Box3().setFromObject(root);
  const center = new THREE.Vector3(); box2.getCenter(center);
  root.position.x += -center.x;
  root.position.z += -center.z;
  root.position.y += -box2.min.y;
  root.updateMatrixWorld(true);

  // 5) ガラス/半透明補正
  const glassReport = applyGlass(root, def);

  // 6) 影・環境マップ反射 ＋ 薄暮ライトアップ補正
  let repMat = null, repVerts = -1;  // 代表マテリアル(頂点数最大のメッシュ)をログ用に記録
  root.traverse(obj => {
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      const vcount = obj.geometry?.getAttribute?.('position')?.count || 0;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      if (vcount > repVerts && mats[0]) { repVerts = vcount; repMat = mats[0]; }
      mats.forEach(m => {
        if (!m) return;
        // 薄暮なじませ(任意):
        //   envScale: 環境反射の倍率(既定 1.0)。
        //   roughnessBoost: roughness に加算。roughnessMin: roughness の下限(白飛び抑制)。
        //   tint: color に乗算(暗化しうるので既定では使わない)。
        //   emissiveBoost + emissiveTint: 自己発光で薄暮のライトアップ感を持ち上げる。
        //     map があればそれを emissiveMap に流用し、立体感/窓模様を潰さず発光させる。
        if ('envMapIntensity' in m) {
          const base = m.envMapIntensity ?? 1;
          m.envMapIntensity = base * (def.envScale != null ? def.envScale : 1.0);
        }
        if ('roughness' in m) {
          let r = m.roughness ?? 0.5;
          if (def.roughnessBoost != null) r = r + def.roughnessBoost;
          if (def.roughnessMin != null) r = Math.max(r, def.roughnessMin);
          m.roughness = Math.min(1, Math.max(0, r));
        }
        if (def.emissiveScale != null && 'emissiveIntensity' in m) {
          m.emissiveIntensity = (m.emissiveIntensity ?? 1) * def.emissiveScale;
        }
        if (def.tint != null && 'color' in m && m.color) {
          m.color.multiply(new THREE.Color(def.tint));
        }
        // ライトアップ持ち上げ
        if (def.emissiveBoost != null && 'emissive' in m && m.emissive) {
          if (def.emissiveTint != null) m.emissive.set(def.emissiveTint);
          else m.emissive.set('#ffffff');
          if ('emissiveIntensity' in m) m.emissiveIntensity = def.emissiveBoost;
          // map があり emissiveMap 未設定なら map を流用(窓・段差模様で発光)
          if (m.map && !m.emissiveMap) m.emissiveMap = m.map;
        }
        m.needsUpdate = true;
      });
    }
  });

  // 検証ログ(除外メッシュ/マテリアル・正規化後サイズ/中心・半透明・代表マテリアル)
  const finalBox = new THREE.Box3().setFromObject(root);
  const fsize = new THREE.Vector3(); finalBox.getSize(fsize);
  const fcenter = new THREE.Vector3(); finalBox.getCenter(fcenter);
  const rep = repMat ? {
    name: repMat.name,
    color: repMat.color ? '#' + repMat.color.getHexString() : null,
    metalness: repMat.metalness, roughness: repMat.roughness,
    hasMap: !!repMat.map, envMapIntensity: repMat.envMapIntensity,
  } : null;
  console.log(`glb[${def.modelPath}]`, {
    removedMeshes: removed.length,
    removedMaterials: [...new Set(removed.flatMap(r => r.materials))],
    sizeAfter: { x: +fsize.x.toFixed(1), y: +fsize.y.toFixed(1), z: +fsize.z.toFixed(1) },
    centerAfter: { x: +fcenter.x.toFixed(1), y: +fcenter.y.toFixed(1), z: +fcenter.z.toFixed(1) },
    transparentMaterials: glassReport,
    representativeMaterial: rep,
  });

  group.position.set(def.x, 0, def.z);
  return group;
}

// 1 つのランドマーク .glb を読み込む。成功で正規化済み Group、失敗で reject。
export async function loadLandmarkModel(def, renderer){
  const gltfLoader = await getLoader();
  return new Promise((resolve, reject) => {
    gltfLoader.load(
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
