// 封面加载：并发 6，按到相机的距离优先，失败就保留程序化底图。
//
// 两个细节值得留着：
//   1. 走 CDN 缩略图（见 ../cover.mjs），失败退回原图；
//   2. 队列按距离排序 —— 站定后第一眼看到的那几十块先贴，
//      远处的晚一两秒到，用户察觉不到。

import * as THREE from '../vendor/three.module.js';
import { coverSources } from '../cover.mjs';
import { alignUv } from './texture.mjs';

/**
 * @returns {Promise<void>} 全部尝试结束后 resolve（失败的会保留占位图）
 */
export function loadCovers({ panels, metaById, renderer, camera }) {
  const texLoader = new THREE.TextureLoader();
  const queue = [];
  let active = 0;


    for (const p of panels) {
    const info = metaById.get(p.id);
    if (!info || typeof info.cover !== 'string' || !/^https?:/i.test(info.cover)) continue;
    // 缩略图取不到就退回原图 —— 不能因为一次 404 就只剩占位图
    queue.push({
      ...coverSources(info.cover, p.hero ? 960 : 640),
      mesh: p.mesh,
      d: p.center.distanceToSquared(camera.position),
    });
  }

  // 先贴眼前的：站在入口时，离你最近的几十块才是第一眼看到的，
  // 远处那几十张晚 2 秒到，用户根本察觉不到。
  queue.sort((a, b) => a.d - b.d);

  function pump() {
    while (active < 6 && queue.length) {
      const job = queue.shift();
      active++;
      texLoader.load(job.url, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
        alignUv(tex);
        const mat = job.mesh.material;
        if (mat.map) mat.map.dispose();
        mat.map = tex;
        mat.needsUpdate = true;
        active--;
        pump();
      }, undefined, () => {
        active--;
        if (job.fallback) {
          // 缩略图失败：换回原图再试一次
          queue.unshift({ url: job.fallback, fallback: null, mesh: job.mesh });
        }
        pump();
      });
    }
  }
  pump();

  return new Promise((resolve) => {
    const done = () => { if (!active && !queue.length) resolve(); };
    const tickDone = setInterval(() => { done(); if (!active && !queue.length) clearInterval(tickDone); }, 120);
    done();
  });
}
