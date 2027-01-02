// Step 2-B-②: 公園・緑地(parks_osm.json)。ポリゴンを緑地ベースとして敷き、
// kind(park/garden/grass/wood/forest/recreation_ground) 別の色＋並木を InstancedMesh で配置。
// 座標規約は roads/river と同じ([x,z] をワールド (x, y, z) にそのまま)。
import * as THREE from 'three';
import { mulberry32 } from './util.js';

// ポリゴンの符号付き面積(間引き密度と三角形分割の向き判定用)
function area2(poly){
  let a = 0;
  for (let i = 0, n = poly.length; i < n; i++) {
    const [x1, z1] = poly[i], [x2, z2] = poly[(i + 1) % n];
    a += x1 * z2 - x2 * z1;
  }
  return a * 0.5;
}

// earcut を使わず ShapeGeometry で三角化(凹にも対応)。UV はワールド XZ 実寸。
function polyGeo(poly, y){
  const shape = new THREE.Shape();
  poly.forEach(([x, z], i) => i ? shape.lineTo(x, z) : shape.moveTo(x, z));
  const g = new THREE.ShapeGeometry(shape);   // XY 平面(ここでは X=x, Y=z)
  // XY(x,z) → XZ(x,y,z): X軸まわり -90° で (x, y, z)→(x, z, -y)。ここで y(=z) を Z へ。
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

export async function buildParks(scene, river){
  const { isPointInRiver } = river;
  const parks = await (await fetch('parks_osm.json')).json();

  // kind 別の色(薄暮の落ち着いた緑)
  const KIND_COLOR = {
    park: 0x26402f, garden: 0x2b4733, grass: 0x2a4330,
    recreation_ground: 0x2c4233, wood: 0x1f3526, forest: 0x1d3223,
  };
  // 色ごとにジオメトリをまとめて描画
  const buckets = new Map();
  const treeCoords = [];
  const pr = mulberry32(5150);
  let placed = 0, skipped = 0;

  for (const pk of parks) {
    const poly = pk.p;
    if (!poly || poly.length < 3) { skipped++; continue; }
    const col = KIND_COLOR[pk.kind] || 0x284030;
    const g = polyGeo(poly, -1.2);              // 地面( y=-3)より少し上
    const arr = buckets.get(col) || buckets.set(col, []).get(col);
    arr.push(g);
    placed++;

    // 並木: ポリゴン bbox 内にランダム散布し、公園内(簡易:重心近傍)のみ採用。
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of poly) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const a = Math.abs(area2(poly));
    const wooded = /wood|forest/.test(pk.kind);
    const density = wooded ? 900 : 1800;        // m²/本(森は密)
    const count = Math.min(40, Math.floor(a / density));
    for (let i = 0; i < count; i++) {
      const x = minX + pr() * (maxX - minX);
      const z = minZ + pr() * (maxZ - minZ);
      if (pointInPoly(x, z, poly) && !isPointInRiver(x, z)) {
        treeCoords.push([x, z, 2.6 + pr() * (wooded ? 3.4 : 2.2)]);
      }
    }
  }

  // 緑地メッシュ(色別)
  const { mergeGeometries } = await import('three/addons/utils/BufferGeometryUtils.js');
  for (const [col, geos] of buckets) {
    if (geos.length === 0) continue;
    let merged = null;
    try { merged = mergeGeometries(geos, false); } catch (_) { merged = null; }
    const mat = new THREE.MeshStandardMaterial({
      color: col, roughness: 0.95, metalness: 0.02, envMapIntensity: 0.22, side: THREE.DoubleSide,
    });
    if (merged) scene.add(new THREE.Mesh(merged, mat));
    else geos.forEach(g => scene.add(new THREE.Mesh(g, mat)));
  }

  // 並木(InstancedMesh 1回)
  if (treeCoords.length > 0) {
    const tGeo = new THREE.SphereGeometry(1, 7, 5);
    const tMat = new THREE.MeshStandardMaterial({ color: 0x22382b, roughness: 0.95, metalness: 0.0 });
    const inst = new THREE.InstancedMesh(tGeo, tMat, treeCoords.length);
    const d = new THREE.Object3D();
    treeCoords.forEach(([x, z, r], i) => {
      d.position.set(x, r * 0.55 - 1, z);
      d.scale.set(r, r * 0.8, r);
      d.updateMatrix();
      inst.setMatrixAt(i, d.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    scene.add(inst);
  }

  return { parkCount: placed, skipped, treeCount: treeCoords.length };
}

function pointInPoly(x, z, poly){
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if (((zi > z) !== (zj > z)) && (x < (xj - xi) * (z - zi) / ((zj - zi) || 1e-12) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}
