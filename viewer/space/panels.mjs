// 从 Blender 建好的场里建出「画框」这一层：材质、光晕、光边、新收藏。
//
// 这里是星海最核心的一段 —— 每个 draw call 都从这儿来。
// 拆出来不是为了好看，是因为它和「渲染循环」「水面」完全无关：
// 输入一个 glb，输出一组可交互的 panel。

import * as THREE from '../vendor/three.module.js';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { placeholderTexture, HALO, HINT_DOT } from './texture.mjs';

// 光晕/光边只放在这一层：主相机能看到，反射相机看不到
export const NO_REFLECT = 1;

// 这个面的顶点法线是局部 +Y（POSITION 躺在 XZ 平面），不是 three 默认的 +Z
export const PLANE_FRONT = new THREE.Vector3(0, 1, 0);

export async function buildPanels({ scene, camera, metaById, q, maxAniso, worldName }) {
  const gltf = await new GLTFLoader().loadAsync('./assets/space.glb');
  scene.add(gltf.scene);
  gltf.scene.updateMatrixWorld(true);

  const panels = [];       // { mesh, id, hero, region, center, size }

  // 「已经点亮过」记在本地：否则每次进来都要重新发现一遍，很烦。
  // 键里带世界名，换个收藏夹重新开始。
  const SEEN_KEY = `worldc:seen:${worldName}`;
  function seenSet() {
    try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]')); } catch { return new Set(); }
  }
  const seenOnce = seenSet();
  const alreadySeen = (item) => seenOnce.has(item);
  function markSeen(item) {
    seenOnce.add(item);
    try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seenOnce])); } catch { /* 隐私模式下写不进去，无所谓 */ }
  }
  const freshPanels = [];
  const seen = new Set();
  const box = new THREE.Box3();
  const tmpQ = new THREE.Quaternion();
  const normal = new THREE.Vector3();
  const WORLD_UP = new THREE.Vector3(0, 1, 0);
  // 这个面的顶点法线是局部 +Y（POSITION 躺在 XZ 平面），不是 three 默认的 +Z
  const PLANE_FRONT = new THREE.Vector3(0, 1, 0);

  gltf.scene.traverse((o) => {
    const m = /^frame_(.+)$/.exec(o.name || '');
    if (!m) return;

    const id = m[1];
    if (seen.has(id)) return;

    let mesh = o.isMesh ? o : null;
    if (!mesh) o.traverse(c => { if (c.isMesh && !mesh) mesh = c; });
    if (!mesh) return;
    seen.add(id);

    const info = metaById.get(id) || { item: id, title: `#${id}`, hue: 210, region: '' };
    const hero = !!(o.userData?.hero ?? info.hero);

    mesh.material = new THREE.MeshBasicMaterial({
      map: placeholderTexture(info, info.hue, maxAniso),
      toneMapped: false,
      // 默认双面（防止某些画框背对时直接消失）；?side=front 用于排查朝向
      side: q.get('side') === 'front' ? THREE.FrontSide : THREE.DoubleSide,
    });

    box.setFromObject(mesh);
    let size = box.getSize(new THREE.Vector3());
    let center = box.getCenter(new THREE.Vector3());

    // 朝向修正：建场时画框朝的是 Blender 里的机位，转换后有个别会背对相机，
    // 双面材质会把背面翻上来（文字镜像）。这里按世界法线判一次，背对就绕世界 Y 转 180°。
    normal.copy(PLANE_FRONT).applyQuaternion(mesh.getWorldQuaternion(tmpQ));
    const toCam = camera.position.clone().sub(center).normalize();
    if (normal.dot(toCam) < 0) {
      mesh.rotateOnWorldAxis(WORLD_UP, Math.PI);
      mesh.updateMatrixWorld(true);
      normal.copy(PLANE_FRONT).applyQuaternion(mesh.getWorldQuaternion(tmpQ));
      box.setFromObject(mesh);
      size = box.getSize(new THREE.Vector3());
      center = box.getCenter(new THREE.Vector3());
    }

    // 外缘辉光：挂在画框「背后」一点，靠深度测试让中心被画框挡住，只露外圈
    // 注意这里必须用 PLANE_FRONT（局部 +Y），用 (0,0,1) 会算成世界朝下的法线，
    // sprite 就变成往上偏移，中心全被画框挡住，辉光几乎等于没有。
    // 几何对齐：sprite 取 1.28 倍画框时，画框边缘恰好落在 UV 半径 1/1.28 ≈ 0.78 处，
    // 所以贴图的峰値必须放在 0.80（而不是 0.5）。放 0.5 的话峰值藏在画框背后被遮住，
    // 能看见的只有外围长尾巴 —— 那会看起来像背景渐变，不像光晕。
    const factors = (q.get("halo") === "0") ? [] : (hero ? [[2.0, 1.0]] : [[1.9, 0.5]]);
    normal.copy(PLANE_FRONT).applyQuaternion(mesh.getWorldQuaternion(tmpQ));

    const tint = new THREE.Color().setHSL(info.hue / 360, 0.32, 0.88, THREE.SRGBColorSpace);
    const halos = [];
    for (const [f, opacity] of factors) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({
        map: HALO,
        color: tint,
        transparent: true,
        opacity,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }));
      sp.layers.set(NO_REFLECT);
      sp.position.copy(center).addScaledVector(normal, -0.3);
      sp.scale.set(size.x * f, size.y * f, 1);
      scene.add(sp);
      halos.push(sp);
    }

    // 冷白光边：画框没有边框，靠一条加法亮线把轮廓括出来，否则就是一张贴纸
    const rim = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry),
      new THREE.LineBasicMaterial({
        color: 0xcfe6ff,
        transparent: true,
        opacity: hero ? 0.85 : 0.5,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    rim.layers.set(NO_REFLECT);
    mesh.add(rim);   // 作为子节点，自动继承画框的位移/旋转/缩放

    panels.push({
      mesh, id, hero, size,
      center: center.clone(),
      region: info.region,
      halos,
      rim,
      rimBase: hero ? 0.85 : 0.5,
      haloBase: halos.map(h => h.material.opacity),
      basePos: mesh.position.clone(),
      baseQuat: mesh.quaternion.clone(),
      yaw: 0,
      normal: normal.clone(),   // 世界空间的正法线
      facing: 1,                // 相机在正面(>0)还是背面(<0)，每帧更新
      // 新收藏：远处只是一个呼吸的光点，走近才展开成画框
      fresh: !!info.fresh && !alreadySeen(info.item),
      reveal: info.fresh && !alreadySeen(info.item) ? 0 : 1,
      hint: null,
    });
  });

  // ── 新收藏：远处只有一颗呼吸的光点，走近才展开 ─────────────
  // 注意不能真的「什么都不显示」——那就永远找不到了。
  // 光点的作用是"这里有个东西，值得走过去看看"。
  for (const p of panels) {
    if (!p.fresh) continue;

    p.mesh.material.transparent = true;
    p.mesh.material.opacity = 0;
    if (p.rim) p.rim.material.opacity = 0;

    const hint = new THREE.Sprite(new THREE.SpriteMaterial({
      map: HALO,                 // 环形，不是实心点 —— 读起来像"还没打开"，不是又一颗星
      color: 0xffc98a,           // 暖金，和蓝色画框、白色星光都区分得开
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }));
    hint.scale.setScalar(2.8);
    hint.position.copy(p.center);
    hint.layers.set(NO_REFLECT);
    scene.add(hint);

    p.hint = hint;
    freshPanels.push(p);
  }
  return { gltf, panels, freshPanels, markSeen, alreadySeen };
}

