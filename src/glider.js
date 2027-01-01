// グライダー機体（細身胴体・後退角＆上反角翼・T字尾翼）。形状・材質は 1-A のまま。
import * as THREE from 'three';

export function buildGlider(scene){
  const glider = new THREE.Group();

  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf4f5f7, roughness: 0.30, metalness: 0.14 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xe46b3e, roughness: 0.36, metalness: 0.12 });
  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: 0x1a2838, roughness: 0.08, metalness: 0.55, clearcoat: 1.0, clearcoatRoughness: 0.06, envMapIntensity: 1.5
  });

  const fwdNose = new THREE.Mesh(new THREE.ConeGeometry(0.42, 2.0, 14), accentMat);
  fwdNose.rotation.x = -Math.PI / 2; fwdNose.position.z = -3.4; glider.add(fwdNose);
  const fuselageMid = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.44, 2.4, 14), whiteMat);
  fuselageMid.rotation.x = Math.PI / 2; fuselageMid.position.z = -1.2; glider.add(fuselageMid);
  const tailBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.38, 4.4, 12), whiteMat);
  tailBoom.rotation.x = Math.PI / 2; tailBoom.position.z = 2.15; glider.add(tailBoom);
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.39, 14, 10), canopyMat);
  canopy.scale.set(0.86, 0.72, 2.55); canopy.position.set(0, 0.24, -1.75); glider.add(canopy);

  const wingGeo = new THREE.BoxGeometry(7.8, 0.14, 1.08);
  const tipGeo = new THREE.BoxGeometry(0.12, 0.68, 0.58);
  [-1, 1].forEach(side => {
    const wg = new THREE.Group();
    wg.rotation.order = 'YXZ';
    wg.rotation.y = side * -0.13;
    wg.rotation.z = side * 0.065;
    wg.position.set(0, 0.10, -0.35);
    const wMesh = new THREE.Mesh(wingGeo, whiteMat); wMesh.position.x = side * 3.9; wg.add(wMesh);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.16, 1.06), accentMat); stripe.position.x = side * 7.2; wg.add(stripe);
    const winglet = new THREE.Mesh(tipGeo, accentMat); winglet.position.set(side * 7.75, 0.30, 0.12); winglet.rotation.z = side * -0.18; wg.add(winglet);
    glider.add(wg);
  });

  const vTail = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.55, 1.05), whiteMat);
  vTail.position.set(0, 0.80, 4.10); vTail.rotation.x = 0.22; glider.add(vTail);
  const vTip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.32, 0.88), accentMat);
  vTip.position.set(0, 1.52, 4.28); glider.add(vTip);
  const hTail = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.11, 0.72), whiteMat);
  hTail.position.set(0, 1.62, 4.30); glider.add(hTail);

  scene.add(glider);
  return glider;
}
