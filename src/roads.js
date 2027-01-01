// 道路：幅のあるリボンメッシュ（川横断セグメントを除外）＋街灯。
// roads0〜2.json は座標配列のみ（色・素材・種別などの属性は未収録）。
// Step 2 で道路種別タグ(highway=*)を取り込む際は、width/色の決定をここに集約する。
// 数値・配置は 1-A のまま。
import * as THREE from 'three';
import { makeGlowColor } from './util.js';

export async function buildRoads(scene, river){
  const { isPointInRiver, getRiverEdgesAtZ } = river;

  const roads = [
    ...(await (await fetch('roads0.json')).json()),
    ...(await (await fetch('roads1.json')).json()),
    ...(await (await fetch('roads2.json')).json())
  ];

  let roadExcludedSubSegs = 0;
  let streetLampCount = 0;

  const positions = [];
  const lampCandidates = [];
  const ROAD_Y = -1.75;

  for (const pts of roads) {
    if (pts.length < 2) continue;
    let totalLen = 0, maxSegLen = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
      totalLen += l;
      if (l > maxSegLen) maxSegLen = l;
    }
    const isArterial = totalLen >= 500 || maxSegLen >= 140;
    const width = totalLen >= 1200 ? 12.0 : isArterial ? 10.2 : totalLen >= 180 ? 7.0 : 4.8;
    const halfW = width * 0.5;

    let lampDistAccum = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i], [x2, z2] = pts[i + 1];
      const segLen = Math.hypot(x2 - x1, z2 - z1);
      if (segLen < 0.2) continue;
      const nx = -(z2 - z1) / segLen, nz = (x2 - x1) / segLen;
      const steps = Math.max(1, Math.ceil(segLen / 25));

      for (let s = 0; s < steps; s++) {
        const t0 = s / steps, t1 = (s + 1) / steps;
        const ax = x1 + (x2 - x1) * t0, az = z1 + (z2 - z1) * t0;
        const bx = x1 + (x2 - x1) * t1, bz = z1 + (z2 - z1) * t1;
        const mx = (ax + bx) * 0.5, mz = (az + bz) * 0.5;
        if (isPointInRiver(mx, mz)) { roadExcludedSubSegs++; continue; }

        positions.push(
          ax + nx * halfW, ROAD_Y, az + nz * halfW,
          bx + nx * halfW, ROAD_Y, bz + nz * halfW,
          bx - nx * halfW, ROAD_Y, bz - nz * halfW,
          ax + nx * halfW, ROAD_Y, az + nz * halfW,
          bx - nx * halfW, ROAD_Y, bz - nz * halfW,
          ax - nx * halfW, ROAD_Y, az - nz * halfW
        );

        lampDistAccum += segLen / steps;
        if (lampDistAccum >= 78 && Math.abs(mx) < 1650 && Math.abs(mz) < 1350) {
          const re = getRiverEdgesAtZ(mz);
          const nearRiver = !!(re && ((mx < re[0] && re[0] - mx < 160) || (mx > re[1] && mx - re[1] < 160)));
          if (isArterial || nearRiver) {
            lampDistAccum = 0;
            const side = (lampCandidates.length % 2 === 0) ? 1 : -1;
            lampCandidates.push([mx + nx * side * (halfW + 1.2), mz + nz * side * (halfW + 1.2)]);
          }
        }
      }
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  roadGeo.computeVertexNormals();
  scene.add(new THREE.Mesh(roadGeo, new THREE.MeshStandardMaterial({
    color: 0x353942, roughness: 0.90, metalness: 0.06, envMapIntensity: 0.32
  })));

  const MAX_LAMPS = 1000;
  const stride = Math.max(1, Math.ceil(lampCandidates.length / MAX_LAMPS));
  const finalLamps = lampCandidates.filter((_, i) => i % stride === 0);
  if (finalLamps.length > 0) {
    const lGeo = new THREE.SphereGeometry(1.05, 6, 5);
    const lMat = new THREE.MeshBasicMaterial({ color: makeGlowColor(0xffd29a, 1.65), toneMapped: false });
    const lInst = new THREE.InstancedMesh(lGeo, lMat, finalLamps.length);
    const dummy = new THREE.Object3D();
    finalLamps.forEach(([lx, lz], i) => {
      dummy.position.set(lx, 5.2, lz);
      dummy.updateMatrix();
      lInst.setMatrixAt(i, dummy.matrix);
    });
    lInst.instanceMatrix.needsUpdate = true;
    scene.add(lInst);
    streetLampCount = finalLamps.length;
  }

  return { roadExcludedSubSegs, streetLampCount };
}
