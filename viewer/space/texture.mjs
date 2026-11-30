// 贴图工具：占位图、光晕环、提示光点、UV 对齐。
// 全是程序化生成，不依赖任何图片资源 —— 这是"零资产"承诺的一部分。

import * as THREE from '../vendor/three.module.js';

// ── 贴图工具 ────────────────────────────────────────────────
function wrapText(g, text, x, y, maxW, lh, maxLines = 3) {
  let line = '', row = 0;
  for (const ch of text) {
    const test = line + ch;
    if (g.measureText(test).width > maxW && line) {
      g.fillText(line, x, y + row * lh);
      row++;
      line = ch;
      if (row >= maxLines) { g.fillText(line.slice(0, -1) + '…', x, y + row * lh); return; }
    } else {
      line = test;
    }
  }
  if (line) g.fillText(line, x, y + row * lh);
}

/** 封面还没到（或断网）时的程序化底图：该区色相 + 标题 */
function placeholderTexture(info, hue, aniso = 1) {
  const W = 512, H = 288;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');

  const h = (hue + 350) % 360;
  g.fillStyle = `hsl(${h} 34% 9%)`;
  g.fillRect(0, 0, W, H);
  g.fillStyle = `hsl(${(h + 18) % 360} 40% 15%)`;
  g.beginPath();
  g.moveTo(0, H); g.lineTo(W * 0.6, H); g.lineTo(W, H * 0.3); g.lineTo(W, H);
  g.closePath(); g.fill();

  g.fillStyle = 'rgba(226,234,246,.72)';
  g.font = '500 26px "PingFang SC","Microsoft YaHei",sans-serif';
  wrapText(g, info.title || `#${info.item}`, 26, 72, W - 56, 36);

  g.fillStyle = 'rgba(150,170,196,.45)';
  g.font = '400 17px "PingFang SC",sans-serif';
  g.fillText(String(info.year ?? ''), 26, H - 28);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso;
  return alignUv(tex);
}

/** 辉光用的径向渐变 */
/**
 * glb 的 UV 是标准 glTF 约定（V 向下，uv(0,0) 在画框左上）。
 * 但 TextureLoader 默认 flipY=true（V 向上），直接用会让整张图上下颠倒。
 * 这里对齐回 glTF 约定 —— 只翻 V，不翻 U。
 */
function alignUv(tex) {
  tex.flipY = false;
  return tex;
}

// 辉光渐变：**环形**，不是中心最亮的光斑。
// 光斑贴在画框背后时，中心会被画框完全挡住，能看见的只有外围尾巴；
// 中心最亮的写法等于把能量全浪费在被遮住的区域 —— 前几版看不出辉光就是这个原因。
// 峰值放在 r=0.5（sprite 取 2 倍尺寸时，画框边缘正好在这一圈），向外淡出。
const HALO = (() => {
  const S = 256;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grd.addColorStop(0.00, 'rgba(255,255,255,0)');
  grd.addColorStop(0.00, 'rgba(255,255,255,0)');
  grd.addColorStop(0.42, 'rgba(255,255,255,0)');
  grd.addColorStop(0.50, 'rgba(255,255,255,0.50)');
  grd.addColorStop(0.62, 'rgba(255,255,255,0.32)');
  grd.addColorStop(0.78, 'rgba(255,255,255,0.13)');
  grd.addColorStop(0.90, 'rgba(255,255,255,0.04)');
  grd.addColorStop(1.00, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

// 提示用的实心小光点：HALO 是环形、中心透明，做不了"远处一颗星"
const HINT_DOT = (() => {
  const S = 64;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grd.addColorStop(0.0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(210,232,255,.55)');
  grd.addColorStop(0.6, 'rgba(170,205,255,.12)');
  grd.addColorStop(1.0, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
export { wrapText, placeholderTexture, alignUv, HALO, HINT_DOT };
