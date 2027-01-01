// 航空障害灯（赤い点滅ビーコン）。ランドマークと高層ビルの両方から追加され、
// アニメーションループで点滅とカメラ距離ベースのサイズ減衰を行う。
// 挙動・数値（至近で 0.35 倍まで縮小）は 1-A のまま。
import * as THREE from 'three';
import { makeGlowColor } from './util.js';

export const beaconMeshes = [];
const beaconGeo = new THREE.SphereGeometry(2.1, 8, 8);

// parent に障害灯を追加する。scale は基準サイズ（距離減衰の基準として保持）。
export function addBeacon(parent, x, y, z, scale = 1, phase = 0){
  const m = new THREE.Mesh(beaconGeo, new THREE.MeshBasicMaterial({ color: makeGlowColor(0xff2c2c, 1.9), toneMapped: false }));
  m.position.set(x, y, z);
  m.scale.setScalar(scale);
  m.userData.phase = phase;
  m.userData.baseScale = scale;
  parent.add(m);
  beaconMeshes.push(m);
}

const _beaconWorld = new THREE.Vector3();
const _onColor = makeGlowColor(0xff2c2c, 1.9);
const _offColor = new THREE.Color(0x3a1010);

// 毎フレーム呼ぶ：点滅 ＋ 至近で赤丸が大きく見えすぎないよう距離でサイズを抑える。
export function updateBeacons(camera, elapsed){
  for (let i = 0; i < beaconMeshes.length; i++) {
    const bm = beaconMeshes[i];
    const on = Math.sin(elapsed * 2.8 + bm.userData.phase) > 0.15;
    bm.material.color.copy(on ? _onColor : _offColor);
    // カメラから近いほど小さく（約55m以下で最大0.35倍まで縮小、遠方は等倍）
    bm.getWorldPosition(_beaconWorld);
    const d = camera.position.distanceTo(_beaconWorld);
    const k = THREE.MathUtils.clamp((d - 55) / (260 - 55), 0, 1);
    bm.scale.setScalar(bm.userData.baseScale * (0.35 + 0.65 * k));
  }
}
