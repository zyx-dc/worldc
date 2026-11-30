// 水面：两套实现，由 ?water= 切换
//   默认        three.js 官方 Water（MIT，见 ../vendor/Water.js）
//   ?water=own  自己写的那套（波纹梯度 + 碎光 + 菲涅尔）
//   ?water=0    关掉
//
// 对外只暴露 createWater()。调用方不需要知道反射 RT、镜像相机、
// 采样矩阵这些东西 —— 它们全是水面的内部实现。

import * as THREE from '../vendor/three.module.js';
import { Water } from '../vendor/Water.js';

/**
 * @returns {{ water, libWater, uniforms, update(dt), renderReflection() }}
 */
export function createWater({ renderer, scene, camera, q, sky }) {
// ── 水面：实时平面反射（spec 附录 A） ────────────────────────
// 水面有三种模式：
//   默认        three.js 官方 Water（MIT，见 viewer/vendor/Water.js）
//   ?water=own  我们自己写的那套（波纹梯度 + 碎光 + 菲涅尔）
//   ?water=0    关掉
const WATER_MODE = q.get('water');
const WATER_ON = WATER_MODE !== '0';
const WATER_LIB = WATER_ON && WATER_MODE !== 'own';
const REFL_SCALE = Number(q.get('refl') ?? 0.75);  // 0.75 分辨率：倒影清楚得多，代价可接受

const rtSize = new THREE.Vector2();
renderer.getSize(rtSize);

/** 从天空 equirect 的赤道那一行取平均色，用于水面远端雾色 —— 这样水天线不会出现硬接缝 */
function skyHorizonColor(tex) {
  const img = tex.image;
  if (!img) return new THREE.Color(0x16293f);
  try {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 1;
    const g = c.getContext('2d');
    const bandH = Math.max(1, Math.round(img.height * 0.03));
    g.drawImage(img, 0, Math.round(img.height * 0.5 - bandH / 2), img.width, bandH, 0, 0, 128, 1);
    const d = g.getImageData(0, 0, 128, 1).data;
    let r = 0, gg = 0, b = 0;
    for (let i = 0; i < 128; i++) { r += d[i * 4]; gg += d[i * 4 + 1]; b += d[i * 4 + 2]; }
    return new THREE.Color().setRGB(r / 128 / 255, gg / 128 / 255, b / 128 / 255, THREE.SRGBColorSpace);
  } catch {
    return new THREE.Color(0x16293f);
  }
}

const reflRT = new THREE.WebGLRenderTarget(
  Math.max(2, Math.floor(rtSize.x * REFL_SCALE)),
  Math.max(2, Math.floor(rtSize.y * REFL_SCALE)),
  { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true }
);
reflRT.texture.colorSpace = THREE.SRGBColorSpace;   // 采样即线性，输出不再重复编码

const waterUniforms = {
  tRefl: { value: reflRT.texture },
  uTexMatrix: { value: new THREE.Matrix4() },
  uDeep: { value: new THREE.Color(0x050b16) },
  uFog: { value: skyHorizonColor(sky) },
  uTime: { value: 0 },
  uBlur: { value: 0.0011 },
  // 月光方向：从远处斜上方打过来，水面上会拉出一条竖直碎光带
  uMoon: { value: new THREE.Vector3(0.10, 0.52, -0.85).normalize() },
  uSpec: { value: Number(q.get('spec') ?? 1.25) },
  uDome: { value: Number(q.get('dome') ?? 0.6) },
  // 顶点位移幅度。我们不是海：画框浮在 2.6m 以上，浪高只要打破地平线的"直"
  uWaveH: { value: Number(q.get('waveh') ?? 0.18) },
};

const water = new THREE.Mesh(
  // 700m 见方、200×200 段：水面 330m 外已经全透明，铺 6000m 没意义，
  // 而且网格太稀的话顶点位移会在地平线露出锯齿
  new THREE.PlaneGeometry(700, 700, 200, 200),
  new THREE.ShaderMaterial({
    uniforms: waterUniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      uniform mat4 uTexMatrix;
      uniform float uTime;
      uniform float uWaveH;
      varying vec4 vProj;
      varying vec3 vWorld;

      // 与片元着色器同一组波。位移和法线必须同源，
      // 否则高光会"浮"在水面上，看着像另一层东西在动。
      float waveHeight(vec2 q, float t) {
        float h = 0.0;
        h += sin(dot(q, vec2(0.62, 0.38)) * 0.30 + t * 0.55) * 0.50;
        h += sin(dot(q, vec2(-0.45, 0.80)) * 0.55 - t * 0.75) * 0.32;
        h += sin(dot(q, vec2(0.90, -0.42)) * 1.35 + t * 1.45) * 0.12;
        return h;
      }

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);

        // 远处压低位移：地平线附近的网格本来就稀，位移大了会抖成锯齿
        float atten = 1.0 / (1.0 + 0.012 * length(wp.xz - cameraPosition.xz));
        wp.y += waveHeight(wp.xz, uTime) * uWaveH * atten;

        vWorld = wp.xyz;
        vProj = uTexMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform sampler2D tRefl;
      uniform vec3 uDeep;
      uniform vec3 uFog;
      uniform float uTime;
      uniform float uBlur;
      uniform vec3 uMoon;
      uniform float uSpec;
      uniform float uDome;
      varying vec4 vProj;
      varying vec3 vWorld;

      // 四组行波叠加，返回高度，梯度用 out 带出来。
      // 波向互不平行、频率成倍 —— 否则一眼能看出是几条正弦。
      float waves(vec2 q, float t, out vec2 grad) {
        grad = vec2(0.0);
        float h = 0.0;

        float a1 = dot(q, vec2(0.62, 0.38));
        float p1 = a1 * 0.30 + t * 0.55;
        h += sin(p1) * 0.50;
        grad += vec2(0.62, 0.38) * 0.30 * cos(p1) * 0.50;

        float a2 = dot(q, vec2(-0.45, 0.80));
        float p2 = a2 * 0.55 - t * 0.75;
        h += sin(p2) * 0.32;
        grad += vec2(-0.45, 0.80) * 0.55 * cos(p2) * 0.32;

        float a3 = dot(q, vec2(0.90, -0.42));
        float p3 = a3 * 1.35 + t * 1.45;
        h += sin(p3) * 0.12;
        grad += vec2(0.90, -0.42) * 1.35 * cos(p3) * 0.12;

        return h;
      }

      // 2D 哈希：给每个格子一个稳定的伪随机值（全项目禁用 Math.random，
      // 着色器里也一样 —— 闪光必须能重放）
      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      void main() {
        vec2 p = vProj.xy / vProj.w;
        vec2 q = vWorld.xz;
        float d = length(q - cameraPosition.xz);

        // 330m 外已经是全透明，没必要再算一遍波和采样
        float alpha = 1.0 - smoothstep(90.0, 330.0, d);
        if (alpha <= 0.002) discard;

        // 远处的波纹在屏幕上更密，先压一压，免得变成摩尔纹
        float atten = 1.0 / (1.0 + 0.05 * d);

        vec2 grad;
        float h = waves(q, uTime, grad);

        // 扰动反射坐标：横向细碎、竖向拉长 —— 倒影才会被"打碎"而不是整块平移
        p += vec2(grad.x * 0.0011 + grad.y * 0.0009, grad.y * 0.0038) * atten;

        // 竖向多次采样，把亮画框摊成竖直光带
        vec3 refl = texture2D(tRefl, clamp(p, vec2(0.001), vec2(0.999))).rgb * 0.5;
        refl += texture2D(tRefl, clamp(p + vec2(0.0, uBlur), vec2(0.001), vec2(0.999))).rgb * 0.25;
        refl += texture2D(tRefl, clamp(p - vec2(0.0, uBlur), vec2(0.001), vec2(0.999))).rgb * 0.25;
        refl *= 0.93;   // 水会吸收，倒影比实物略暗

        vec3 V = normalize(cameraPosition - vWorld);
        float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 2.0);

        vec3 col = mix(uDeep, refl, 0.30 + 0.60 * fres);

        // 天穹漫反射：把整个天空当成一个柔光源。
        // 没有这一项的话，俯视时水面就是一片纯黑 —— 波纹的起伏完全看不出来。
        vec3 Hn = normalize(vec3(0.0, 1.0, 0.0) + V);
        float dome = pow(max(dot(normalize(vec3(-grad.x * 0.05 * atten, 1.0, -grad.y * 0.05 * atten)), Hn), 0.0), 3.0) * uDome;
        col += vec3(0.16, 0.26, 0.42) * dome * (0.25 + 0.75 * fres);

        // 波峰微亮：让暗处也能看出水的起伏，而不是一块黑板
        col += uFog * (clamp(h * 0.55 + 0.5, 0.0, 1.0) - 0.5) * 0.10;

        // ── 月光碎光带 ────────────────────────────────────
        // 法线由同一个梯度场给出，所以高光和倒影的扰动是同步的 ——
        // 两者错位的话，一眼就能看出"光和水不是一回事"。
        // 法线也用同一份梯度，并且随距离衰减 —— 不衰减的话，
        // 远处每个像素覆盖好几条波，高光会混叠成规则条纹（看着像地砖）
        vec3 N = normalize(vec3(-grad.x * 0.05 * atten, 1.0, -grad.y * 0.05 * atten));
        vec3 H = normalize(normalize(uMoon) + V);
        float ndh = max(dot(N, H), 0.0);

        // 用「波峰包络」而不是再叠一条正弦来打碎高光：
        // 正弦在屏幕上是规则条纹，一混叠就成了贴花纹的地板；
        // 波峰是平滑但形状不规则的团，碎光才像随机闪。
        float hn = clamp(h * 0.5 + 0.5, 0.0, 1.0);
        float crest = smoothstep(0.52, 0.96, hn);
        float spec = pow(ndh, 60.0) * (0.30 + 1.15 * crest) + pow(ndh, 6.0) * 0.05;
        col += vec3(0.82, 0.90, 1.0) * spec * uSpec * (0.28 + 0.72 * fres);

        // 逆光时浪峰透出来的一点青绿 —— 材料里"透光"那一条，
        // 夜里的版本就是很淡的一层，只在浪尖亮起来
        float back = pow(max(dot(-V, normalize(uMoon)), 0.0), 3.0);
        col += vec3(0.06, 0.20, 0.22) * crest * back * 0.55;

        // ── 水面碎光 ────────────────────────────────────
        // 夜里的水最容易被认出来的特征不是波纹，是散落的细小反光。
        // 用格子哈希挑出极少数格子点亮，并让它们随距离淡出 ——
        // 不淡出的话远处每像素跨好几百个格子，会抖成噪点。
        float near = 1.0 - smoothstep(12.0, 90.0, d);
        vec2 g = q * 1.9;
        vec2 id = floor(g);
        vec2 f = fract(g) - 0.5;
        float cell = hash21(id);
        float pick = pow(cell, 40.0);                       // 只有极少数格子发光
        float dotMask = smoothstep(0.30, 0.02, length(f));  // 发光的是格子中心的小点，不是整格
        float blink = 0.55 + 0.45 * sin(uTime * 2.3 + cell * 47.0);
        col += vec3(0.72, 0.86, 1.0) * pick * dotMask * blink * near * 1.1;

        // 远端渐隐为透明，让天空透出来 —— 比硬染色去接缝可靠得多
        col = mix(col, uFog, smoothstep(40.0, 220.0, d) * 0.55);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  })
);
water.rotation.x = -Math.PI / 2;
water.position.y = 0;
water.visible = WATER_ON && !WATER_LIB;
scene.add(water);

// ── 官方 Water（可选）─────────────────────────────────────
// 它自己做平面反射，所以开了它就不用再调 renderReflection()
let libWater = null;
if (WATER_LIB) {
  const normals = new THREE.TextureLoader().load('./assets/waternormals.jpg', (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
  });
  libWater = new Water(new THREE.PlaneGeometry(4000, 4000), {
    textureWidth: 1024,
    textureHeight: 1024,
    waterNormals: normals,
    sunDirection: new THREE.Vector3(0.10, 0.52, -0.85).normalize(),
    sunColor: Number(q.get('libsun') ?? 0x5f7fae),
    waterColor: Number(q.get('libcolor') ?? 0x060c18),
    distortionScale: Number(q.get('libdist') ?? 2.8),
    alpha: Number(q.get('libalpha') ?? 0.86),
    fog: false,
  });
  libWater.material.uniforms.size.value = Number(q.get('libsize') ?? 3.2);
  // 掠射角下几乎全是天空倒影，白天没错，夜里就灰得像水泥 —— 整体压暗
  libWater.material.uniforms.uDim.value = Number(q.get('libdim') ?? 0.35);
  libWater.rotation.x = -Math.PI / 2;
  libWater.position.y = 0;
  scene.add(libWater);
}

// 镜像相机
const mirrorCam = new THREE.PerspectiveCamera();
mirrorCam.layers.set(0);   // 只看第 0 层：光晕/光边不参与反射
const N = new THREE.Vector3(0, 1, 0);
const O = new THREE.Vector3(0, 0, 0);
const _p = new THREE.Vector3();
const _rot = new THREE.Matrix4();
const _look = new THREE.Vector3();
const _target = new THREE.Vector3();
const _up = new THREE.Vector3();

function updateMirror(camera, water) {
  _p.setFromMatrixPosition(camera.matrixWorld);
  if (_p.y <= 0.05) return false;                 // 相机到了水面以下就没有反射

  mirrorCam.projectionMatrix.copy(camera.projectionMatrix);
  mirrorCam.position.set(_p.x, -_p.y, _p.z);

  _rot.extractRotation(camera.matrixWorld);
  _look.set(0, 0, -1).applyMatrix4(_rot).add(_p);
  _target.copy(O).sub(_look).reflect(N).negate().add(O);
  _up.set(0, 1, 0).applyMatrix4(_rot).reflect(N);

  mirrorCam.up.copy(_up);
  mirrorCam.lookAt(_target);
  mirrorCam.updateMatrixWorld();

  const m = waterUniforms.uTexMatrix.value;
  m.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  m.multiply(mirrorCam.projectionMatrix);
  m.multiply(mirrorCam.matrixWorldInverse);
  m.multiply(water.matrixWorld);
  return true;
}

/** 把反射画面渲进 RT（渲染时藏掉水面，避免自己反射自己） */
function renderReflection() {
  if (!WATER_ON) return;
  camera.updateMatrixWorld();
  if (!updateMirror(camera, water)) return;

  water.visible = false;
  renderer.setRenderTarget(reflRT);
  renderer.clear();
  renderer.render(scene, mirrorCam);
  renderer.setRenderTarget(null);
  water.visible = true;
}

  /** 每帧推进；官方那套自己处理反射，自研这套需要我们手动渲一次 */
  function update(dt) {
    if (libWater) {
      libWater.material.uniforms.time.value += dt * 0.30;
    } else if (WATER_ON) {
      waterUniforms.uTime.value += dt;
      renderReflection();
    }
  }

  /** 窗口尺寸变了，反射 RT 跟着变 —— 这块原本写在 space.js 的 resize 里 */
  function resize(w, h) {
    reflRT.setSize(
      Math.max(2, Math.floor(w * REFL_SCALE)),
      Math.max(2, Math.floor(h * REFL_SCALE)),
    );
  }

  return { water, libWater, uniforms: waterUniforms, update, renderReflection, resize };
}
