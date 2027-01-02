// 黄浦江：水面メッシュ、川の内外判定・岸エッジ取得、観光船用の中心線カーブ。
// さざ波/縦揺らぎ反射のテクスチャはアニメーションループでオフセットを更新する。
// 数値・色味（1-A の water color 0x163747 / envMapIntensity 1.35 等）は不変。
// Phase 3-A: 夜景の川面はカスタム ShaderMaterial。旧 bump/shimmer テクスチャは廃止。
import * as THREE from 'three';
import { pointInPoly } from './util.js';

// 川データを読み込み、水面を設置し、ジオメトリ問い合わせ用のヘルパーを返す。
export async function buildRiver(scene){
  // Phase 3-A: 夜景の川面カスタムシェーダ(Reflector 不使用・60fps)。
  //   深い濃紺ベース + 時間で動く複数方向の波(法線ゆらぎ) + Fresnel(斜めほど夜空反射) +
  //   縦に歪む擬似ネオン反射帯(東=陸家嘴 赤/シアン/白金, 西=外灘 黄金/アンバー)。
  const waterMat = new THREE.ShaderMaterial({
    fog: true,
    uniforms: THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime:     { value: 0 },
        uDeep:     { value: new THREE.Color(0x040812) },
        uShallow:  { value: new THREE.Color(0x0a162b) },
        uSky:      { value: new THREE.Color(0x14223e) },   // 夜空/地平線光害の反射色
        uEastGlow: { value: new THREE.Color(0x58c8ff) },   // 陸家嘴(東, +X側)シアン白金
        uEastWarm: { value: new THREE.Color(0xff5a5a) },   // 陸家嘴の赤アクセント
        uWestGlow: { value: new THREE.Color(0xffb468) },   // 外灘(西, -X側)黄金アンバー
        uCamPos:   { value: new THREE.Vector3() },
        uEastX:    { value: 260.0 },   // 東岸のおおよその x(陸家嘴側)
        uWestX:    { value: -260.0 },  // 西岸のおおよその x(外灘側)
      },
    ]),
    vertexShader: `
      #include <fog_pars_vertex>
      varying vec3 vWorld;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorld = wp.xyz;
        vec4 mvPosition = viewMatrix * wp;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: `
      #include <fog_pars_fragment>
      uniform float uTime;
      uniform vec3 uDeep, uShallow, uSky, uEastGlow, uEastWarm, uWestGlow, uCamPos;
      uniform float uEastX, uWestX;
      varying vec3 vWorld;

      // 安価な波の法線(複数方向のサイン合成)
      vec3 waveNormal(vec2 p, float t){
        float a = sin(p.x*0.06 + t*0.9) + sin(p.y*0.05 - t*0.7);
        float b = sin(p.x*0.021 - p.y*0.017 + t*0.5);
        float dx = 0.5*cos(p.x*0.06 + t*0.9)*0.06 + 0.5*cos(p.x*0.021 + t*0.5)*0.021;
        float dz = 0.5*cos(p.y*0.05 - t*0.7)*0.05 - 0.5*cos(p.y*0.017*-1.0 + t*0.5)*0.017;
        return normalize(vec3(-dx*12.0, 1.0, -dz*12.0));
      }
      // 縦に歪む擬似ネオン反射帯(岸の光が川面に伸びる)。srcX: 光源側の x。
      float neonBand(vec2 p, float t, float srcX){
        float dist = abs(p.x - srcX);
        float along = smoothstep(520.0, 40.0, dist);          // 岸に近いほど強い
        float wob = sin(p.y*0.12 + t*1.6) * 8.0 + sin(p.y*0.05 - t*0.9)*14.0;
        float band = exp(-pow((p.x - srcX + wob)*0.02, 2.0));  // 横に細い光の筋(揺れる)
        return band * along;
      }
      void main(){
        vec3 V = normalize(uCamPos - vWorld);
        vec3 N = waveNormal(vWorld.xz, uTime);
        float ndv = clamp(dot(N, V), 0.0, 1.0);
        float fres = pow(1.0 - ndv, 4.0);                      // 斜めほど反射

        vec3 base = mix(uDeep, uShallow, clamp(N.y*0.5+0.2, 0.0, 1.0));
        // Fresnel で夜空/光害色を反射(遠景・低空ほど明るい)
        vec3 col = mix(base, uSky, fres*0.85);

        // 擬似ネオン反射帯: 東岸(シアン/赤)・西岸(黄金)
        float eastC = neonBand(vWorld.xz, uTime, uEastX);
        float eastR = neonBand(vWorld.xz, uTime + 3.1, uEastX - 40.0);
        float west  = neonBand(vWorld.xz, uTime + 1.7, uWestX);
        col += uEastGlow * eastC * 0.5;
        col += uEastWarm * eastR * 0.22;
        col += uWestGlow * west  * 0.5;
        // さざ波のハイライト(微細な白のきらめき)
        col += vec3(0.6) * pow(max(N.y,0.0), 40.0) * 0.04;

        gl_FragColor = vec4(col, 1.0);
        #include <fog_fragment>
      }
    `
  });

  const riverPolys = await (await fetch('river.json')).json();
  const riverBoxes = [];
  for (const pts of riverPolys) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const [x, z] of pts) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    riverBoxes.push({ minX, maxX, minZ, maxZ, poly: pts });

    const shape = new THREE.Shape();
    pts.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, waterMat);
    mesh.position.y = -1;
    scene.add(mesh);
  }

  function isPointInRiver(x, z){
    for (let i = 0; i < riverBoxes.length; i++) {
      const rb = riverBoxes[i];
      if (x >= rb.minX && x <= rb.maxX && z >= rb.minZ && z <= rb.maxZ) {
        if (pointInPoly(x, z, rb.poly)) return true;
      }
    }
    return false;
  }

  const mainRiverPolys = riverPolys.filter(poly => {
    let minX = Infinity, maxX = -Infinity;
    for (const [x] of poly) { if (x < minX) minX = x; if (x > maxX) maxX = x; }
    return maxX >= -1500 && minX <= 1000;
  });

  function getRiverEdgesAtZ(cz){
    let minX = Infinity, maxX = -Infinity;
    for (const poly of mainRiverPolys) {
      const n = poly.length;
      for (let i = 0; i < n; i++) {
        const [x1, z1] = poly[i], [x2, z2] = poly[(i + 1) % n];
        if ((z1 <= cz && cz < z2) || (z2 <= cz && cz < z1)) {
          const ix = x1 + (cz - z1) * (x2 - x1) / (z2 - z1);
          if (ix >= -1500 && ix <= 1000) {
            if (ix < minX) minX = ix;
            if (ix > maxX) maxX = ix;
          }
        }
      }
    }
    return minX < Infinity ? [minX, maxX] : null;
  }

  // 観光船用の川の中心線カーブ
  const riverCenterline = [];
  for (let z = -900; z <= 900; z += 75) {
    const e = getRiverEdgesAtZ(z);
    if (e) riverCenterline.push(new THREE.Vector3((e[0] + e[1]) * 0.5, 0.2, z));
  }
  const riverCurve = new THREE.CatmullRomCurve3(riverCenterline);

  // 護岸(ダークコンクリートの低い擁壁) + 暖色(ゴールド)の遊歩道発光ライン。
  // 両岸の境界に沿って帯を作り、1 メッシュずつにマージ(低ドローコール)。
  buildEmbankment(scene, getRiverEdgesAtZ);

  return { riverPolys, riverBoxes, isPointInRiver, getRiverEdgesAtZ, riverCurve, waterMat };
}

// 護岸と遊歩道の発光ライン(外灘・濱江大道イメージ)。
function buildEmbankment(scene, getRiverEdgesAtZ){
  const wallPos = [];
  const ledWest = [], ledEast = [];
  const wallTop = 1.6, wallBot = -2.0, wallT = 1.4;  // 擁壁の上端/下端/奥行
  let prev = null;
  for (let z = -1100; z <= 820; z += 16) {
    const e = getRiverEdgesAtZ(z);
    if (!e) { prev = null; continue; }
    const [wx, ex] = e; // 西岸x(小さい), 東岸x(大きい)
    if (prev) {
      const [pz, pwx, pex] = prev;
      // 西岸擁壁(川側を向く面)
      pushWallQuad(wallPos, pwx, pz, wx, z, +1, wallBot, wallTop, wallT);
      // 東岸擁壁
      pushWallQuad(wallPos, pex, pz, ex, z, -1, wallBot, wallTop, wallT);
      // 遊歩道ライン(発光点列用の座標)
      ledWest.push([wx - 2.2, z]);
      ledEast.push([ex + 2.2, z]);
    }
    prev = [z, wx, ex];
  }
  if (wallPos.length > 0) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
    g.computeVertexNormals();
    scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({
      color: 0x20242c, roughness: 0.92, metalness: 0.08, envMapIntensity: 0.3
    })));
  }
  // 遊歩道の暖色発光ライン(細い帯、トーンマップ外で品よく光る)
  const ledMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffc069).multiplyScalar(1.5), toneMapped: false });
  for (const [side, pts] of [['w', ledWest], ['e', ledEast]]) {
    const pos = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i], [x1, z1] = pts[i + 1];
      const hw = 0.7, y = 1.8;
      pos.push(x0 - hw, y, z0,  x1 - hw, y, z1,  x1 + hw, y, z1,
               x0 - hw, y, z0,  x1 + hw, y, z1,  x0 + hw, y, z0);
    }
    if (pos.length === 0) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    scene.add(new THREE.Mesh(g, ledMat));
  }
}

// 岸辺 a->b に沿って川側(side:+1=+x向き法線側)へ立つ擁壁クアッド(上下2頂点)を足す。
function pushWallQuad(arr, ax, az, bx, bz, side, yBot, yTop, t){
  // 擁壁は岸ラインに沿う縦面。法線方向は気にせず両面見えるよう2枚(表裏)張る。
  arr.push(
    ax, yBot, az,  bx, yBot, bz,  bx, yTop, bz,
    ax, yBot, az,  bx, yTop, bz,  ax, yTop, az
  );
  arr.push(
    ax, yBot, az,  bx, yTop, bz,  bx, yBot, bz,
    ax, yBot, az,  ax, yTop, az,  bx, yTop, bz
  );
}
