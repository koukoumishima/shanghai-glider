// エントリポイント：シーン／レンダラー／カメラを用意し、各モジュールを
// 元の index.html と同じ順序で組み立て、アニメーションループを回す。
//
// 構築順は意図的に 1-A と同一に保つ（共有乱数 rand の消費順＝外灘演出→一般ビル、を維持するため）。
// 見た目・操作感・数値はモジュール分割の前後で不変。
import * as THREE from 'three';
import { buildEnvironment, ACTIVE } from './environment.js';
import { configureRenderer, initBloom, BLOOM_CFG } from './postfx.js';
import { buildRiver } from './river.js';
import { buildShorefront, buildBoats, buildDummyCity, buildPearlRing, buildLandmarkNeon } from './scenery.js';
import { buildRoadsOsm } from './roadsOsm.js';
import { buildParks } from './parks.js';
import { buildBuildingsOsm } from './buildingsOsm.js';
import { buildLandmarks, SWFC_ROT_Y, LANDMARK_DEFS } from './landmarks.js';
import { buildGlider } from './glider.js';
import { createControls } from './controls.js';
import { updateBeacons } from './beacons.js';

// ---- シーン・レンダラー・カメラ --------------------------------------------
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.5, 9500);
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
configureRenderer(renderer);
document.body.appendChild(renderer.domElement);

// Bloom（非同期。失敗時は null フォールバック）
let composer = null;
initBloom(renderer, scene, camera).then(c => { composer = c; });

// 追加 .glb モデルのライセンス/作者表記をクレジット欄(#credit)へ追記する。
// © OpenStreetMap contributors の下に小さく列挙(重複は除く)。
function addModelCredits(credits){
  const uniq = [...new Set((credits || []).filter(Boolean))];
  if (uniq.length === 0) return;
  const el = document.getElementById('credit');
  if (!el) return;
  const div = document.createElement('div');
  div.style.cssText = 'margin-top:2px;opacity:.82;font-size:10px';
  div.textContent = 'Models: ' + uniq.join(' / ');
  el.appendChild(div);
}

// ---- 環境（空・霧・ライト・地面）------------------------------------------
buildEnvironment(scene, renderer, ACTIVE);
renderer.toneMappingExposure = ACTIVE.toneExposure;

// ---- 川（以降の演出・道路・ビルが依存）------------------------------------
const river = await buildRiver(scene);

// ---- 外灘/東岸の演出（★ buildBuildings より前＝共有乱数の消費順を維持）----
const shorefrontInfo = buildShorefront(scene, river);
const boats = buildBoats(scene);

// ---- 道路(OSM: highway種別/lanes/bridge) & 公園・緑地(OSM) ----------------
const roadInfo = await buildRoadsOsm(scene, river);
const parkInfo = await buildParks(scene, river);

// ---- 一般ビル（Step 2-B-①: OSM タグ付き buildings_osm.json へ差し替え）----
// ★ 外灘演出の後に実行(共有乱数 rand の消費順を維持)
const buildingInfo = await buildBuildingsOsm(scene, river);

// ---- 遠景ダミー街区 & 4大ランドマーク -------------------------------------
const dummyInfo = buildDummyCity(scene, river);
// .glb があれば差し替え、無ければコードモデルへ自動フォールバック。
const landmarkInfo = await buildLandmarks(scene, renderer);
// 明珠環島(東方明珠塔の足元の円形歩道橋)
buildPearlRing(scene, [LANDMARK_DEFS.pearl.x, LANDMARK_DEFS.pearl.z]);
// 4大ランドマークの軽量ネオン装飾(SWFC水平LED/上海中心クラウン/金茂ゴールド帯)
buildLandmarkNeon(scene, LANDMARK_DEFS);
// 追加の外部建築(assets/models/extras.json。未配置なら何もしない)。
const { buildExtraModels } = await import('./glbLoader.js');
const extraCredits = await buildExtraModels(scene, renderer);
// 追加モデルのライセンス/作者表記をクレジット欄へ追記(CC BY 等)。
addModelCredits([...landmarkInfo.credits, ...extraCredits]);

// ---- グライダー ------------------------------------------------------------
const glider = buildGlider(scene);

// ---- 操作 ------------------------------------------------------------------
const input = createControls();

// ---- 飛行状態（1-A の初期視点・パラメータ）--------------------------------
// 手前の実在高層ビル(約 -299,-395,h250)と東方明珠塔はほぼ一直線で、下球・脚元の
// 重なりは幾何的に完全解消できない。カメラを西・高めへ寄せ重なりを最小化した値。
let heading = 1.28, pitch = -0.02, speed = 36;
const pos = new THREE.Vector3(-1030, 400, 50);
let turn = 0, climb = 0, roll = 0;

// ---- アニメーションループ --------------------------------------------------
const clock = new THREE.Clock();
let elapsed = 0;
const tmpPt = new THREE.Vector3(), tmpTan = new THREE.Vector3(), tmpSide = new THREE.Vector3();
const _beaconOn = new THREE.Color(0xff2a2a); // 屋上航空障害灯の基準色(赤)
const carRibbons = roadInfo.cars;            // 走行車の光リボン({update(dt)} or null)

function animate(){
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;

  // 黄浦江の夜景水面シェーダ: 時間とカメラ位置を更新(さざ波・Fresnel・ネオン反射)
  if (river.waterMat) {
    river.waterMat.uniforms.uTime.value = elapsed;
    river.waterMat.uniforms.uCamPos.value.copy(camera.position);
  }

  // 東方明珠塔の球体: ピンク→紫→シアンへゆっくり色相シフト
  if (landmarkInfo.hueMats && landmarkInfo.hueMats.length) {
    const hue = (0.92 + 0.18 * Math.sin(elapsed * 0.12)) % 1.0; // ~マゼンタ〜シアン帯
    for (const m of landmarkInfo.hueMats) {
      if (m.emissive && m.emissive.setHSL) m.emissive.setHSL(hue, 0.85, 0.6);
    }
  }

  // メディアファサードの流れるグラデーション
  if (scene.userData.mediaFacadeMat) scene.userData.mediaFacadeMat.uniforms.uTime.value = elapsed;
  // 屋上航空障害灯のゆっくり明滅
  if (buildingInfo.beaconMesh && buildingInfo.beaconMesh.mat) {
    const on = (Math.sin(elapsed * 1.3) > -0.2);
    buildingInfo.beaconMesh.mat.color.copy(_beaconOn).multiplyScalar(on ? 1.8 : 0.5);
  }
  // 走行車の光リボンを流す
  if (carRibbons) carRibbons.update(dt);

  // 航空障害灯（点滅＋距離減衰）
  updateBeacons(camera, elapsed);

  // 観光船・フェリーの往復航行
  for (let i = 0; i < boats.length; i++) {
    const b = boats[i];
    b.t += b.dir * b.speed * dt;
    if (b.t > 0.94) { b.t = 0.94; b.dir = -1; }
    if (b.t < 0.06) { b.t = 0.06; b.dir = 1; }
    river.riverCurve.getPoint(b.t, tmpPt);
    river.riverCurve.getTangent(b.t, tmpTan);
    tmpSide.set(-tmpTan.z, 0, tmpTan.x).normalize();
    b.mesh.position.set(
      tmpPt.x + tmpSide.x * b.laneOffset,
      0.0,
      tmpPt.z + tmpSide.z * b.laneOffset
    );
    const fx = tmpTan.x * b.dir, fz = tmpTan.z * b.dir;
    b.mesh.rotation.y = Math.atan2(fx, fz);
  }

  // 入力合成（引っ張りスティック + キーボード）
  let keyTurn = 0, keyClimb = 0;
  if (input.keys.has('ArrowLeft') || input.keys.has('KeyA')) keyTurn -= 1;
  if (input.keys.has('ArrowRight') || input.keys.has('KeyD')) keyTurn += 1;
  if (input.keys.has('ArrowUp') || input.keys.has('KeyW')) keyClimb += 1;
  if (input.keys.has('ArrowDown') || input.keys.has('KeyS')) keyClimb -= 1;

  const targetTurn = THREE.MathUtils.clamp(input.ptrTurn + keyTurn, -1, 1);
  const targetClimb = THREE.MathUtils.clamp(input.ptrClimb + keyClimb, -1, 1);

  const smooth = 1 - Math.exp(-7.5 * dt);
  turn += (targetTurn - turn) * smooth;
  climb += (targetClimb - climb) * smooth;

  // 符号確認済み：右入力(+turn) => heading増加(右旋回) & roll減少(右翼が下がる)
  heading += turn * dt * 0.92;
  if (Math.abs(targetClimb) > 0.001 || Math.abs(climb) > 0.01) {
    pitch = THREE.MathUtils.clamp(pitch + climb * dt * 0.52, -0.40, 0.34);
  } else {
    pitch = THREE.MathUtils.lerp(pitch, -0.025, 1 - Math.exp(-1.1 * dt));
  }
  const targetRoll = -turn * 0.56;
  roll += (targetRoll - roll) * (1 - Math.exp(-8.5 * dt));

  speed = THREE.MathUtils.clamp(speed + (-pitch) * 52 * dt - 2.0 * dt, 24, 78);

  const dir = new THREE.Vector3(
    Math.sin(heading) * Math.cos(pitch),
    Math.sin(pitch),
    -Math.cos(heading) * Math.cos(pitch)
  );
  pos.addScaledVector(dir, speed * dt);
  if (pos.y < 24) { pos.y = 24; pitch = Math.max(pitch, 0.03); }
  if (pos.y > 720) pos.y = 720;
  pos.x = THREE.MathUtils.clamp(pos.x, -1250, 1050);
  pos.z = THREE.MathUtils.clamp(pos.z, -1500, 1500);

  glider.visible = true;
  glider.position.copy(pos);
  glider.rotation.order = 'YXZ';
  glider.rotation.y = -heading;
  glider.rotation.x = pitch * 1.45;
  glider.rotation.z = roll;

  const back = new THREE.Vector3(Math.sin(heading), 0, -Math.cos(heading)).multiplyScalar(-44);
  camera.position.copy(pos).add(back);
  camera.position.y += 13;
  camera.lookAt(pos.x + dir.x * 60, pos.y + dir.y * 60, pos.z + dir.z * 60);

  if (composer) composer.render();
  else renderer.render(scene, camera);
}
animate();

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  if (composer) composer.setSize(innerWidth, innerHeight);
});

console.info('Shanghai Glider loaded:', {
  osmRecords: buildingInfo.totalRecords,
  drawnPlain: buildingInfo.drawnPlain,
  drawnParts: buildingInfo.drawnParts,
  skippedHasPartsParents: buildingInfo.skippedParents,
  excludedLandmarkBuildings: buildingInfo.excludedCount,
  overriddenBuildings: buildingInfo.overriddenCount,
  taggedMaterialBuildings: buildingInfo.taggedMatCount,
  landmarkGlb: landmarkInfo.glb,
  landmarkCode: landmarkInfo.code,
  mergedBuildingMeshes: buildingInfo.mergedMeshes,
  roofShapes: buildingInfo.roofShapes,
  neonCrowns: buildingInfo.neonCrowns,
  mediaFacades: buildingInfo.mediaFacades,
  roofBeacons: buildingInfo.roofBeacons,
  dummyCityCount: dummyInfo.dummyCityCount,
  bundLightCount: shorefrontInfo.bundLightCount,
  boatCount: boats.length,
  roadCount: roadInfo.roadCount,
  roadBridges: roadInfo.bridgeCount,
  roadExcludedSubSegs: roadInfo.roadExcludedSubSegs,
  streetLampCount: roadInfo.streetLampCount,
  carRibbons: carRibbons ? carRibbons.count : 0,
  parkCount: parkInfo.parkCount,
  parkTrees: parkInfo.treeCount,
  swfcRotationDeg: Math.round(SWFC_ROT_Y * 180 / Math.PI),
  bloom: BLOOM_CFG
});
