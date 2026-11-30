// 星海后端 · M1
// 职责：加载 Blender 建好的场（glb）、按 id 贴真实封面、加上外缘辉光。
// 水面反射留给 M2；这里只保证「能在浏览器里看到同一片海」。

import * as THREE from './vendor/three.module.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { coverSources } from './cover.mjs';
import { createWater } from './space/water.mjs';
import { loadCovers } from './space/covers.mjs';
import { createHud } from './space/hud.mjs';
import { buildPanels, PLANE_FRONT, NO_REFLECT } from './space/panels.mjs';
import { createPlayer } from './space/player.mjs';
import { placeholderTexture, HALO, HINT_DOT, alignUv } from './space/texture.mjs';
import { parseWorld } from '../src/parse.mjs';
import { compile } from '../src/compile.mjs';

const $ = id => document.getElementById(id);
const q = new URLSearchParams(location.search);

// ── 渲染器 / 场景 / 相机（数值见 spec §4） ──────────────────
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.setClearColor(0x03060c, 1);
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
const MAX_ANISO = renderer.capabilities.getMaxAnisotropy();
scene.fog = new THREE.FogExp2(0x071226, 0.0035);

const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 4000);
camera.layers.enable(NO_REFLECT);
camera.rotation.order = 'YXZ';
camera.position.set(Number(q.get('x') ?? 0), 3.0, Number(q.get('z') ?? 6));

// ── 星空：烘好的 equirect，直接当背景与环境 ──────────────────
const sky = await new THREE.TextureLoader().loadAsync('./assets/sky.jpg');
sky.mapping = THREE.EquirectangularReflectionMapping;
sky.colorSpace = THREE.SRGBColorSpace;
// 等距圆柱贴图必须横向重复寻址：否则 MIPMAP 在 u=0/1 处跨边界采样，
// 会在天上留一条竖直的亮/暗缝。
sky.wrapS = THREE.RepeatWrapping;
sky.wrapT = THREE.ClampToEdgeWrapping;
scene.background = sky;

// ── IR 元数据：只用来查标题/封面/色相，坐标一律以 glb 为准 ────
const ir = await fetch('../build/scene.json').then(r => {
  if (!r.ok) throw new Error(`读不到 build/scene.json（HTTP ${r.status}），先跑 node src/cli.mjs build ...`);
  return r.json();
});
$('worldName').textContent = ir.world;

// ── 编辑模式数据 ──────────────────────────────────────────
const EDIT = q.get('edit') === '1';

// 拖动夹取：世界边界（docs/space-mode.md §7.2）。
// 之前用的是 [-90,90]/[-140,40]，比规格宽松，能把画框拖进空白区。
const WORLD_X = [-60, 60];
const WORLD_Z = [-90, 25];
const clampX = (x) => Math.max(WORLD_X[0], Math.min(WORLD_X[1], x));
const clampZ = (z) => Math.max(WORLD_Z[0], Math.min(WORLD_Z[1], z));

// §4：自动漂移 1.4 m/s，按 R 切换；?auto=1 一进来就开始
let auto = q.get('auto') === '1';
let srcText = '';
let editItems = [];

if (EDIT) {
  editItems = await fetch('../build/scene.items.json').then(r => (r.ok ? r.json() : []));
  srcText = await fetch('../build/scene.world').then(r => (r.ok ? r.text() : ''));
}

const metaById = new Map();
for (const r of ir.regions) {
  for (const e of r.exhibits) metaById.set(e.item, { ...e, hue: r.hue, region: r.name });
}

const { gltf, panels, freshPanels, markSeen } = await buildPanels({
  scene, camera, metaById, q, maxAniso: MAX_ANISO, worldName: ir.world,
});
loadCovers({ panels, metaById, renderer, camera });

// 水面交给 space/water.mjs
const waterSys = createWater({ renderer, scene, camera, q, sky });
const waterUniforms = waterSys.uniforms;   // 自研那套的 uniform（?water=own 时才用）
// ── 极简操作：拖动环顾 + WASD 平移 + Q/E 升降 ──────────────
let yaw = Number(q.get('yaw') ?? 0), pitch = Number(q.get('pitch') ?? 0), dragging = false, lastX = 0, lastY = 0;
let camY = Number(q.get('y') ?? 3.0);      // 眼高，默认 3.0（spec §4）
const keys = Object.create(null);

const gate = $('gate');
gate.addEventListener('click', () => gate.classList.add('gone'));
if (q.get('gate') === '0') { gate.classList.add('gone'); gate.style.display = 'none'; }
if (q.get('hud') === '0') {
  document.querySelectorAll('.hud').forEach(el => { el.style.display = 'none'; });
  $('vig').style.display = 'none';
}

// 拖动画框（仅编辑模式）
const ndc = new THREE.Vector2();
const pickRay = new THREE.Raycaster();
const dragPlane = new THREE.Plane();
const hitPt = new THREE.Vector3();
let dragPanel = null;

function setNdc(e) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.x = ((e.clientX - r.left) / r.width) * 2 - 1;
  ndc.y = -((e.clientY - r.top) / r.height) * 2 + 1;
}

function moveHalos(p) {
  normal.copy(PLANE_FRONT).applyQuaternion(p.mesh.getWorldQuaternion(tmpQ));
  for (const h of p.halos) h.position.copy(p.mesh.position).addScaledVector(normal, -0.3);
}

/**
 * 指针捕获必须包起来。
 * 某些浏览器对「非活动指针」的 pointerId 会抛 InvalidStateError（Safari 尤其），
 * 而这个异常会冒到 window.onerror，被当成「渲染失败」——
 * 实际上画面好好的，只是拖拽开始不了。
 */
function capturePointer(e) {
  try {
    renderer.domElement.setPointerCapture(e.pointerId);
  } catch { /* 捕获失败就退化成不捕获，拖拽照旧能用 */ }
}

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (EDIT) {
    setNdc(e);
    pickRay.setFromCamera(ndc, camera);
    const hit = pickRay.intersectObjects(panels.map(p => p.mesh), false)[0];
    if (hit) {
      dragPanel = panels.find(p => p.mesh === hit.object) || null;
      if (dragPanel) {
        // 在画框所在水平面上拖，不是 y=0 —— 画框挂得高，落点才不会飘
        dragPlane.setFromNormalAndCoplanarPoint(UP, dragPanel.mesh.position);
        dragPanel.mesh.userData.dirty = false;
        capturePointer(e);
        return;
      }
    }
  }
  dragging = true; lastX = e.clientX; lastY = e.clientY;
  capturePointer(e);
});

renderer.domElement.addEventListener('pointerup', (e) => {
  if (dragPanel) {
    if (dragPanel.mesh.userData.dirty) {
      upsertPin(
        dragPanel.id,
        dragPanel.mesh.position.x,
        dragPanel.mesh.position.z,
        Math.round(THREE.MathUtils.radToDeg(dragPanel.yaw))
      );
    }
    dragPanel = null;
  }
  dragging = false;
  try { renderer.domElement.releasePointerCapture(e.pointerId); } catch { /* 忽略 */ }
});

renderer.domElement.addEventListener('pointermove', (e) => {
  if (dragPanel) {
    setNdc(e);
    pickRay.setFromCamera(ndc, camera);
    if (pickRay.ray.intersectPlane(dragPlane, hitPt)) {
      dragPanel.mesh.position.x = clampX(hitPt.x);
      dragPanel.mesh.position.z = clampZ(hitPt.z);
      moveHalos(dragPanel);
      dragPanel.mesh.userData.dirty = true;
    }
    return;
  }
  if (!dragging) return;
  yaw -= (e.clientX - lastX) * 0.003;
  pitch -= (e.clientY - lastY) * 0.003;
  pitch = Math.max(-1.2, Math.min(1.2, pitch));
  lastX = e.clientX; lastY = e.clientY;
});

addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'TEXTAREA') return;   // 编辑器里打字不要触发快捷键
  keys[e.code] = true;
  if (e.code === 'Space') e.preventDefault();   // 别让空格滚页面
  if (e.code === 'Backquote') location.href = EDIT ? './?gate=0' : './?edit=1';
  if (e.code === 'KeyR') { auto = !auto; return; }
  if (e.code === 'KeyF' && nearPanel && !player.playing) player.open(nearPanel, bvidById.get(nearPanel.id));
  if (e.code === 'Escape') {
    if (player.playing) { player.close(); return; }
    if (EDIT) location.href = './?gate=0';
  }
});
addEventListener('keyup', (e) => { keys[e.code] = false; });

// ── 编辑：拖动写回 pin ────────────────────────────────────
// 星海模式下 pin 的语义变了：pos[0]/pos[2] 直接是世界坐标（y 仍取 glb 高度），
// 所以写回时不需要任何反变换，也就不会有旧 viewer 那种 centerZ 偏移。
const fmt = n => String(Number(Number(n).toFixed(2)));
const editorEl = $('editor');
const ta = $('src');
const estat = $('estat');

const _yawQ = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);
let compileTimer = null;

function applyPins(nextIr) {
  const pinned = new Map();
  for (const r of nextIr.regions) {
    for (const e of r.exhibits) if (e.pinned) pinned.set(e.item, e);
  }

  for (const p of panels) {
    const e = pinned.get(p.id);
    if (e) {
      p.yaw = THREE.MathUtils.degToRad(e.rot || 0);
      p.mesh.position.set(e.pos[0], p.basePos.y, e.pos[2]);
    } else {
      p.yaw = 0;
      p.mesh.position.copy(p.basePos);
    }
    p.mesh.quaternion.copy(p.baseQuat).premultiply(_yawQ.setFromAxisAngle(UP, p.yaw));

    normal.copy(PLANE_FRONT).applyQuaternion(p.mesh.getWorldQuaternion(tmpQ));
    for (const h of p.halos) h.position.copy(p.mesh.position).addScaledVector(normal, -0.3);
  }
  gltf.scene.updateMatrixWorld(true);
}

function setStatus(text, bad = false) {
  if (!estat) return;
  estat.textContent = text;
  estat.classList.toggle('bad', bad);
}

function recompile() {
  const t0 = performance.now();
  try {
    const w = parseWorld(srcText);
    const { ir: next, hash, stats } = compile(w, editItems);
    applyPins(next);
    setStatus(`${hash.slice(0, 12)} · ${stats.pinned} 个 pin · ${Math.round(performance.now() - t0)} ms`);
  } catch (e) {
    setStatus(e.message, true);   // 语法错了只报错，世界保持上一个可用状态
  }
}

function scheduleCompile(delay = 200) {
  clearTimeout(compileTimer);
  compileTimer = setTimeout(recompile, delay);
}

function upsertPin(itemId, x, z, rotDeg) {
  // key 是字符串（bv_xxx），写进 DSL 要带引号；纯数字则为旧格式
  const ref = /^\d+$/.test(String(itemId)) ? String(itemId) : `"${itemId}"`;
  x = clampX(x);
  z = clampZ(z);
  const line = `  pin item:${ref} at ${fmt(x)} 0 ${fmt(z)} rot ${rotDeg}`;
  // 旧的匹配漏了引号：源码里写的是 pin item:"bv_xxx"，正则却找 pin item:bv_xxx，
  // 于是第二次拖同一块画框匹配不到，直接追加了一条重复 pin。
  // 现在两种写法都认（兼容早期纯数字 / 未加引号的源文件）。
  const esc = (t) => String(t).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `^[ \\t]*pin item:(?:${esc(ref)}|${esc(itemId)})(?=\\s|$).*$`, 'm',
  );
  if (re.test(srcText)) srcText = srcText.replace(re, line);
  else srcText = srcText.replace(/(\n)\s*\}\s*$/, `$1${line}\n}\n`);
  if (ta) ta.value = srcText;
  scheduleCompile(0);
}

async function saveSource() {
  try {
    const r = await fetch('/api/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'build/scene.world', src: srcText }),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    setStatus('已保存到 build/scene.world');
  } catch (e) {
    setStatus(`保存失败：${e.message}`, true);
  }
}

if (EDIT) {
  if (ta) ta.value = srcText;
  editorEl?.classList.add('on');
  $('hint').style.display = 'none';
  $('gate').style.display = 'none';      // 编辑模式下不要入场遮罩，否则整个画面被压暗
  recompile();
  ta?.addEventListener('input', () => { srcText = ta.value; scheduleCompile(); });
  $('save')?.addEventListener('click', saveSource);
}

// ── 靠近展品：显示信息；按 F 让这块画框真的播起来 ──────────
const NEAR = 16;        // 进入这个距离就显示信息卡
const PLAY_FAR = 34;    // 走远了自动停

const bvidById = new Map();
try {
  const raw = await fetch('../build/scene.items.json').then(r => (r.ok ? r.json() : []));
  for (const it of raw) if (it.bvid) bvidById.set(it.key ?? it.id, it.bvid);
} catch { /* 没有 items.json 就只是不能播 */ }

const cardEl = $('card');
const cardTitle = $('cardTitle');
const cardMeta = $('cardMeta');
const cardHint = $('cardHint');
const playerEl = $('player');
const pvEl = $('pv');

let nearPanel = null;
let hoverT = 0;
const _corner = new THREE.Vector3();

const _glowN = new THREE.Vector3();
const _glowQ = new THREE.Quaternion();
const _glowV = new THREE.Vector3();

function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/**
 * 光晕和光边必须随「距离」和「朝向」衰减。
 * 不衰减会有两个很显眼的 bug：
 *   1. 贴到画框前：sprite 永远正对相机，尺寸又是世界坐标固定的，
 *      于是铺满整屏，变成一圈占满视野的巨大椭圆环；
 *   2. 侧对画框：画框几乎不可见，光晕却还在，看着像凭空浮着一个环。
 */
function updateGlow() {
  for (const p of panels) {
    const d = p.mesh.position.distanceTo(camera.position);
    let fade = smoothstep(2.5, 9, d);          // 2.5m 内关掉，9m 外恢复

    // 朝向要每帧都算，包括贴脸的时候 —— 它决定了"算不算靠近"，
    // 只在远处更新会读到旧值，走到背后也可能被当成正面。
    _glowN.copy(PLANE_FRONT).applyQuaternion(p.mesh.getWorldQuaternion(_glowQ));
    _glowV.copy(camera.position).sub(p.mesh.position).normalize();
    p.normal.copy(_glowN);
    p.facing = _glowN.dot(_glowV);   // >0 正面，<0 背面

    if (fade > 0) {
      // 法线与视线接近垂直 = 正侧着看，画框本身都看不见了，光晕不该还亮着
      fade *= smoothstep(0.10, 0.45, Math.abs(p.facing));
    }

    p.fade = fade;
    // 120 个 sprite 各算一个 draw call。远处（>120m）的光晕只有几个像素，
    // 直接不画 —— 星海整片看过去能省一半以上。
    const vis = d < 120;
    const near = p === nearPanel;
    for (let i = 0; i < p.halos.length; i++) {
      p.halos[i].visible = vis;
      if (vis) p.halos[i].material.opacity = p.haloBase[i] * fade * (near ? 1 + 0.9 * hoverT : 1) * p.reveal;
    }
    if (p.rim) p.rim.material.opacity = p.rimBase * fade * (near ? 1 + 0.6 * hoverT : 1) * p.reveal;
  }
}


const player = createPlayer({
  camera,
  onNoVideo: () => { cardHint.textContent = '这条没有视频号，播不了'; },
});
const REVEAL_D = 9;        // 走进这个距离开始点亮
const REVEAL_SEC = 1.3;    // 展开用多久

function updateFresh(dt, t) {
  for (let i = freshPanels.length - 1; i >= 0; i--) {
    const p = freshPanels[i];
    const d = p.mesh.position.distanceTo(camera.position);

    // 光点呼吸：越近越稳、越亮，远处只是一点若有若无的微光
    if (p.hint) {
      const pulse = 0.52 + 0.22 * Math.sin(t * 1.7 + p.center.x * 0.35);
      p.hint.material.opacity = pulse * (1.0 - 0.35 * Math.min(1, d / 60));
      p.hint.scale.setScalar(2.8 + 0.5 * Math.sin(t * 1.7 + p.center.z * 0.2));
    }

    if (d >= REVEAL_D) continue;

    p.reveal = Math.min(1, p.reveal + dt / REVEAL_SEC);
    const k = p.reveal * p.reveal * (3 - 2 * p.reveal);   // smoothstep
    p.mesh.material.opacity = k;

    if (p.reveal >= 1) {
      p.fresh = false;
      // 展开完恢复不透明：一直开着 transparent 会露馅
      // （后面的画框会从这块画里透出来，而且深度写入也乱了）
      p.mesh.material.transparent = false;
      p.mesh.material.depthWrite = true;
      p.mesh.material.opacity = 1;
      p.mesh.material.needsUpdate = true;
      if (p.hint) {
        scene.remove(p.hint);
        p.hint.material.dispose();
        p.hint = null;
      }
      markSeen(p.id);      // 点亮过就记住，下次不再藏
      freshPanels.splice(i, 1);
    }
  }
}

function updateNear() {
  let best = null, bestD = Infinity;
  for (const p of panels) {
    const d = p.mesh.position.distanceTo(camera.position);
    if (d < bestD) { bestD = d; best = p; }
  }

  const next = best && bestD < NEAR ? best : null;
  if (next !== nearPanel) {
    nearPanel = next;
    if (nearPanel) {
      const info = metaById.get(nearPanel.id) || {};
      cardTitle.textContent = info.title || `#${nearPanel.id}`;
      cardMeta.textContent = `${info.region || nearPanel.region || ''} · ${info.year ?? ''}${info.owner ? ' · UP ' + info.owner : ''}`;
      cardHint.innerHTML = bvidById.has(nearPanel.id)
        ? '按 <b>F</b> 在画框上播放'
        : '这条没有视频号';
      cardEl.classList.add('on');
    } else {
      cardEl.classList.remove('on');
    }
  }
  // 新收藏：点亮之前不显示标题，否则"惊喜"在路上就被剧透了
  if (nearPanel && nearPanel.reveal < 0.85) {
    cardTitle.textContent = '？？？';
    cardMeta.textContent = '新收藏 · 再走近一点';
  }

  // 播放时把信息卡收掉，别压在播放器下面
  if (player.playing) cardEl.classList.remove('on');

  // 靠近的反馈：让那块画框自己亮起来（辉光与光边同时提亮），离开时慢慢还回去
  hoverT += ((nearPanel ? 1 : 0) - hoverT) * 0.12;

  if (player.playing) {
    if (bestD > PLAY_FAR) { player.close(); return; }
    player.layout();
  }
}

// ── 主循环 ─────────────────────────────────────────────────
const clock = new THREE.Clock();
const fwd = new THREE.Vector3();
const right = new THREE.Vector3();
let hudFrame = 0;

function tick() {
  const dt = Math.min(clock.getDelta(), 0.05);
  const speed = (keys.ShiftLeft || keys.ShiftRight) ? 9 : 4.2;

  fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  right.set(Math.cos(yaw), 0, -Math.sin(yaw));

  let mx = 0, mz = 0;
  if (keys.KeyW || keys.ArrowUp) mz += 1;
  if (keys.KeyS || keys.ArrowDown) mz -= 1;
  if (keys.KeyD || keys.ArrowRight) mx += 1;
  if (keys.KeyA || keys.ArrowLeft) mx -= 1;

  let my = 0;
  if (keys.KeyE || keys.Space) my += 1;
  if (keys.KeyQ || keys.KeyC) my -= 1;

  if (mx || mz) {
    const len = Math.hypot(mx, mz);
    camera.position.addScaledVector(fwd, (mz / len) * speed * dt);
    camera.position.addScaledVector(right, (mx / len) * speed * dt);
  }
  if (my) camY = Math.max(0.5, Math.min(60, camY + my * speed * dt));

  // 自动漂移：只在没手动移动、没拖拽、不在编辑模式时生效 ——
  // 和用户抢方向是最烦人的交互
  if (auto && !EDIT && !dragPanel && !mx && !mz) {
    camera.position.addScaledVector(fwd, 1.4 * dt);
  }

  camera.position.y = camY;
  camera.rotation.set(pitch, yaw, 0);

  waterSys.update(dt);

  if ((hudFrame++ & 7) === 0) hud.update();
  updateNear();
  updateFresh(dt, performance.now() / 1000);
  updateGlow();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

/** 左下角显示离你最近的展区 */
const hud = createHud({
  camera, panels, metaById,
  getFreshLeft: () => freshPanels.length,
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  const s = new THREE.Vector2();
  renderer.getSize(s);
  waterSys.resize(s.x, s.y);
});

tick();

window.space = {
  scene, camera, renderer, panels, gltf,
  recompile, applyPins, upsertPin,
  player,
  openPlayer: (p) => player.open(p, bvidById.get(p.id)),
  closePlayer: () => player.close(),
  get nearPanel() { return nearPanel; },
  get playing() { return player.playing; },
  get bvidCount() { return bvidById.size; },
  get near() { return nearPanel; },   // 调试用：当前算作「靠近」的那一块
  get src() { return srcText; },
  set src(v) { srcText = v; if (ta) ta.value = v; recompile(); },
  editor: ta,
};
