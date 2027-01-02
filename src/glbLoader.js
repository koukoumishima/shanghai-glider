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
  //   per-def オプション:
  //     envScale            環境反射倍率(既定 1.0)
  //     metalnessOverride   metalness を固定値に上書き / metalnessMax 上限クランプ
  //     roughnessOverride   roughness を固定値に上書き / roughnessMin 下限 / roughnessBoost 加算
  //     emissiveBoost(+Tint) 自己発光の持ち上げ。ただし hasMap=false の均一マットには
  //                          全面ベタ発光を避けるため既定で控えめ(map 無しは emissive を弱める)。
  //     liftDarkColor       低彩度×低明度のマテリアルのみ color 明度を底上げ(pearl の黒柱用)
  //     tint                color 乗算(暗化しうるので既定では使わない)
  const seenMats = new Set();
  const matLog = [];
  const hueMats = [];   // redGlowHueShift 対象(ループで色相を回す)
  root.traverse(obj => {
    if (obj.isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach(m => {
        if (!m) return;
        if ('envMapIntensity' in m) {
          m.envMapIntensity = (m.envMapIntensity ?? 1) * (def.envScale != null ? def.envScale : 1.0);
        }
        if ('metalness' in m) {
          if (def.metalnessOverride != null) m.metalness = def.metalnessOverride;
          if (def.metalnessMax != null) m.metalness = Math.min(m.metalness, def.metalnessMax);
        }
        if ('roughness' in m) {
          let r = m.roughness ?? 0.5;
          if (def.roughnessOverride != null) r = def.roughnessOverride;
          if (def.roughnessBoost != null) r += def.roughnessBoost;
          if (def.roughnessMin != null) r = Math.max(r, def.roughnessMin);
          m.roughness = Math.min(1, Math.max(0, r));
        }
        if (def.tint != null && 'color' in m && m.color) {
          m.color.multiply(new THREE.Color(def.tint));
        }
        // マテリアルが「赤系(球体)」かの判定。emissive/明度持ち上げの保護に使う。
        //   base color が赤系 or マテリアル名が sphere/ball/pearl/red 系なら保護。
        const nm = (m.name || '').toLowerCase();
        let isReddish = /sphere|ball|pearl|red|rose|pink|magenta/.test(nm);
        if (!isReddish && m.color) {
          const c = { h: 0, s: 0, l: 0 }; m.color.getHSL(c);
          // 赤〜マゼンタ系(hue 0 近辺 or 0.9 以上)でそこそこ彩度があるもの
          if (c.s > 0.35 && (c.h < 0.06 || c.h > 0.9)) isReddish = true;
        }

        // 黒い柱/脚など「低彩度」マテリアルのみ明度底上げ(赤球は保護)。
        // hasMap の場合 base color は白のことが多いので、color ではなく emissive で持ち上げる。
        if (def.liftDarkColor && !isReddish && 'color' in m && m.color) {
          const hsl = { h: 0, s: 0, l: 0 }; m.color.getHSL(hsl);
          if (hsl.s < 0.25 && hsl.l < 0.30) m.color.setHSL(hsl.h, hsl.s, 0.42);
        }
        // ライトアップ持ち上げ。map があるものは emissiveMap に流用して立体感を保つ。
        // map が無い均一マットは全面ベタ発光で影が飛ぶので弱め(0.35)。赤球は別途 redGlow で扱う。
        if (def.emissiveBoost != null && 'emissive' in m && m.emissive && !isReddish) {
          const hasMap = !!m.map;
          m.emissive.set(def.emissiveTint != null ? def.emissiveTint : '#ffffff');
          if (hasMap && !m.emissiveMap) m.emissiveMap = m.map;
          if ('emissiveIntensity' in m) {
            m.emissiveIntensity = def.emissiveBoost * (hasMap ? 1 : 0.35);
          }
        }
        // 赤球ネオン発光(pearl): reddish マテリアルを自己発光させる。hueShift 有効なら
        // ループで色相を回すため userData.hueMats に収集。
        if (def.redGlow != null && isReddish && 'emissive' in m && m.emissive) {
          m.emissive.set(def.redGlowTint != null ? def.redGlowTint : '#ff3d7a');
          if ('emissiveIntensity' in m) m.emissiveIntensity = def.redGlow;
          if (m.map && !m.emissiveMap) m.emissiveMap = m.map;
          if (def.redGlowHueShift) hueMats.push(m);
        }
        m.needsUpdate = true;

        if (!seenMats.has(m.uuid)) {
          seenMats.add(m.uuid);
          matLog.push({
            name: m.name,
            color: m.color ? '#' + m.color.getHexString() : null,
            metalness: m.metalness, roughness: m.roughness,
            hasMap: !!m.map, opacity: m.opacity,
            emissive: m.emissive ? '#' + m.emissive.getHexString() : null,
            emissiveIntensity: m.emissiveIntensity,
            protectedRed: isReddish,
          });
        }
      });
    }
  });

  // 検証ログ(除外・サイズ/中心・半透明・全マテリアル一覧)
  const finalBox = new THREE.Box3().setFromObject(root);
  const fsize = new THREE.Vector3(); finalBox.getSize(fsize);
  const fcenter = new THREE.Vector3(); finalBox.getCenter(fcenter);
  console.log(`glb[${def.modelPath}]`, {
    removedMeshes: removed.length,
    removedMaterials: [...new Set(removed.flatMap(r => r.materials))],
    sizeAfter: { x: +fsize.x.toFixed(1), y: +fsize.y.toFixed(1), z: +fsize.z.toFixed(1) },
    centerAfter: { x: +fcenter.x.toFixed(1), y: +fcenter.y.toFixed(1), z: +fcenter.z.toFixed(1) },
    transparentMaterials: glassReport,
    materials: matLog,
    redGlowMats: hueMats.length,
  });

  group.position.set(def.x, 0, def.z);
  if (hueMats.length > 0) group.userData.hueMats = hueMats;  // ループで色相シフト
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
