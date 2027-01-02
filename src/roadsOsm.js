// Step 2-B-②: OSM タグ付き道路(roads_osm.json)を描画。
// highway 種別で幅・色、lanes で幅微調整、bridge=yes は高架として持ち上げ(川横断を除外しない)。
// 通常道路は川横断サブセグメントを除外(既存 roads.js と同じ挙動)。街灯も踏襲。
import * as THREE from 'three';
import { makeGlowColor } from './util.js';

// 座標規約は roads.js と同じ: pts の [x,z] をワールド (x, ROAD_Y, z) にそのまま使う。
const ROAD_Y = -1.75;
const BRIDGE_Y = 6.0;  // 高架の高さ(川面より上)

// highway 種別 → 半幅(m)・色。lanes があれば車線幅で上書き的に補正。
function roadStyle(highway, lanes){
  const base = {
    motorway:   { w: 16, c: 0x3b4250 },
    trunk:      { w: 14, c: 0x3a414e },
    primary:    { w: 12, c: 0x39404d },
    secondary:  { w: 10, c: 0x373e4a },
    tertiary:   { w: 8,  c: 0x363d48 },
    residential:{ w: 6.5, c: 0x343a44 },
    service:    { w: 4.5, c: 0x32383f },
    pedestrian: { w: 5,  c: 0x4a4540 },
    footway:    { w: 2.6, c: 0x4a4540 },
    path:       { w: 2.2, c: 0x46433d },
    cycleway:   { w: 3,  c: 0x384a44 },
    steps:      { w: 2.4, c: 0x4a4540 },
  };
  const link = highway && highway.endsWith('_link');
  const key = link ? highway.replace('_link', '') : highway;
  const st = base[key] || { w: 6, c: 0x353942 };
  let w = st.w;
  if (lanes && lanes > 0) w = Math.max(w, lanes * 3.2); // 1車線 ~3.2m
  if (link) w *= 0.7;
  return { half: w * 0.5, color: st.c };
}

export async function buildRoadsOsm(scene, river){
  const { isPointInRiver, getRiverEdgesAtZ } = river;
  const roads = await (await fetch('roads_osm.json')).json();

  let roadExcludedSubSegs = 0, streetLampCount = 0, bridgeCount = 0;
  // 色ごとにジオメトリを貯めて一括描画(ドローコール削減)。
  const colorBuckets = new Map();           // color -> positions[]
  const bridgePositions = [];               // 高架は一括(やや明るいアスファルト)
  const lampCandidates = [];

  function pushQuad(arr, ax, az, bx, bz, nx, nz, half, y){
    arr.push(
      ax + nx * half, y, az + nz * half,
      bx + nx * half, y, bz + nz * half,
      bx - nx * half, y, bz - nz * half,
      ax + nx * half, y, az + nz * half,
      bx - nx * half, y, bz - nz * half,
      ax - nx * half, y, az - nz * half
    );
  }

  for (const rd of roads) {
    const pts = rd.pts;
    if (!pts || pts.length < 2) continue;
    const { half, color } = roadStyle(rd.highway, rd.lanes);
    const isBridge = rd.bridge === 'yes' || rd.bridge === 'viaduct' || rd.bridge === 'true';
    if (isBridge) bridgeCount++;
    const isArterial = /motorway|trunk|primary|secondary/.test(rd.highway || '');

    const posArr = isBridge ? bridgePositions
      : (colorBuckets.get(color) || colorBuckets.set(color, []).get(color));
    const y = isBridge ? BRIDGE_Y : ROAD_Y;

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
        // 通常道路のみ川横断を除外。高架(bridge)はそのまま渡す。
        if (!isBridge && isPointInRiver(mx, mz)) { roadExcludedSubSegs++; continue; }
        pushQuad(posArr, ax, az, bx, bz, nx, nz, half, y);

        lampDistAccum += segLen / steps;
        if (lampDistAccum >= 78 && Math.abs(mx) < 1650 && Math.abs(mz) < 1350) {
          const re = getRiverEdgesAtZ(mz);
          const nearRiver = !!(re && ((mx < re[0] && re[0] - mx < 160) || (mx > re[1] && mx - re[1] < 160)));
          if (isArterial || nearRiver) {
            lampDistAccum = 0;
            const side = (lampCandidates.length % 2 === 0) ? 1 : -1;
            lampCandidates.push([mx + nx * side * (half + 1.2), mz + nz * side * (half + 1.2)]);
          }
        }
      }
    }
  }

  // 色ごとのメッシュ(夜のアスファルト: わずかにツヤ＋環境反射を受ける)
  for (const [color, positions] of colorBuckets) {
    if (positions.length === 0) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({
      color, roughness: 0.62, metalness: 0.18, envMapIntensity: 0.6
    })));
  }
  // 高架(やや明るめ＋側面が見えるよう少し持ち上げ)
  if (bridgePositions.length > 0) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(bridgePositions, 3));
    g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({
      color: 0x41474f, roughness: 0.88, metalness: 0.08, envMapIntensity: 0.4
    })));
  }

  // 街灯(既存と同じ。上限で間引き)
  const MAX_LAMPS = 1000;
  const stride = Math.max(1, Math.ceil(lampCandidates.length / MAX_LAMPS));
  const finalLamps = lampCandidates.filter((_, i) => i % stride === 0);
  if (finalLamps.length > 0) {
    const lGeo = new THREE.SphereGeometry(1.05, 6, 5);
    const lMat = new THREE.MeshBasicMaterial({ color: makeGlowColor(0xffbd6b, 1.7), toneMapped: false }); // 黄金〜アンバーで統一
    const lInst = new THREE.InstancedMesh(lGeo, lMat, finalLamps.length);
    const d = new THREE.Object3D();
    finalLamps.forEach(([lx, lz], i) => {
      d.position.set(lx, 5.2, lz); d.updateMatrix(); lInst.setMatrixAt(i, d.matrix);
    });
    lInst.instanceMatrix.needsUpdate = true;
    scene.add(lInst);
    streetLampCount = finalLamps.length;
    // 街灯の発光スプライト(小さな加算グロー)で滲み・視認性UP
    const gGeo = new THREE.SphereGeometry(2.4, 6, 5);
    const gMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffbd6b).multiplyScalar(1.4), toneMapped: false, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false });
    const gInst = new THREE.InstancedMesh(gGeo, gMat, finalLamps.length);
    finalLamps.forEach(([lx, lz], i) => { d.position.set(lx, 5.2, lz); d.updateMatrix(); gInst.setMatrixAt(i, d.matrix); });
    gInst.instanceMatrix.needsUpdate = true; scene.add(gInst);
  }

  // 走行車の光リボン(幹線・高架に沿って白=前進ヘッドライト/赤=後退テールが流れる)
  const cars = buildCarRibbons(scene, roads);

  return { roadCount: roads.length, roadExcludedSubSegs, streetLampCount, bridgeCount, cars };
}

// 幹線/高架のポリラインに沿って光の粒を流す。白(前進)と赤(後退)の2 InstancedMesh。
function buildCarRibbons(scene, roads){
  // 対象: 幹線系 or 高架。各ポリラインを等間隔サンプルした経路に車を配置。
  const paths = [];
  for (const rd of roads) {
    const arterial = /motorway|trunk|primary|secondary|tertiary/.test(rd.highway || '');
    const isBridge = rd.bridge === 'yes' || rd.bridge === 'viaduct';
    if (!(arterial || isBridge)) continue;
    const pts = rd.pts; if (!pts || pts.length < 2) continue;
    // 累積距離
    const seg = []; let total = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const L = Math.hypot(pts[i+1][0]-pts[i][0], pts[i+1][1]-pts[i][1]);
      if (L < 1) continue;
      seg.push({ x0: pts[i][0], z0: pts[i][1], x1: pts[i+1][0], z1: pts[i+1][1], L, acc: total });
      total += L;
    }
    if (total < 60) continue;
    paths.push({ seg, total, y: isBridge ? 7.0 : 0.6 });
  }
  if (paths.length === 0) return null;

  const MAX = 1400;
  const cars = [];
  for (const p of paths) {
    const n = Math.min(10, Math.max(1, Math.floor(p.total / 120)));
    for (let k = 0; k < n; k++) {
      const dir = (k % 2 === 0) ? 1 : -1;           // 対向2方向
      cars.push({ p, t: Math.random() * p.total, dir, spd: 26 + Math.random() * 14, head: dir > 0 });
      if (cars.length >= MAX) break;
    }
    if (cars.length >= MAX) break;
  }
  const headGeo = new THREE.SphereGeometry(1.1, 5, 4);
  const headMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xfff2d0).multiplyScalar(2.0), toneMapped: false });
  const tailMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xff3020).multiplyScalar(1.8), toneMapped: false });
  const headInst = new THREE.InstancedMesh(headGeo, headMat, cars.length);
  const tailInst = new THREE.InstancedMesh(headGeo, tailMat, cars.length);
  scene.add(headInst); scene.add(tailInst);
  const dObj = new THREE.Object3D();

  function posAt(p, t){
    let d = ((t % p.total) + p.total) % p.total;
    for (const s of p.seg) {
      if (d <= s.acc + s.L) {
        const f = (d - s.acc) / s.L;
        return [s.x0 + (s.x1 - s.x0) * f, p.y, s.z0 + (s.z1 - s.z0) * f];
      }
    }
    const s = p.seg[p.seg.length - 1];
    return [s.x1, p.y, s.z1];
  }

  return {
    count: cars.length,
    update(dt){
      let hi = 0, ti = 0;
      for (const c of cars) {
        c.t += c.dir * c.spd * dt;
        const [x, y, z] = posAt(c.p, c.t);
        dObj.position.set(x, y, z); dObj.updateMatrix();
        if (c.head) { headInst.setMatrixAt(hi++, dObj.matrix); }
        else { tailInst.setMatrixAt(ti++, dObj.matrix); }
      }
      // 余り(未使用インスタンス)は原点遠方へ逃がす
      for (; hi < cars.length; hi++) { dObj.position.set(0, -9999, 0); dObj.updateMatrix(); headInst.setMatrixAt(hi, dObj.matrix); }
      for (; ti < cars.length; ti++) { dObj.position.set(0, -9999, 0); dObj.updateMatrix(); tailInst.setMatrixAt(ti, dObj.matrix); }
      headInst.instanceMatrix.needsUpdate = true;
      tailInst.instanceMatrix.needsUpdate = true;
    }
  };
}
