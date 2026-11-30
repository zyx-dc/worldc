// CLI 的公共件：参数读取、世界与素材加载、终端排版。
// 每个命令都要用，所以单独放一份 —— 不要各自复制。

import { readFileSync } from 'node:fs';
import { parseWorld } from '../parse.mjs';
import { mockItems } from '../adapters/mock.mjs';

export const RULE = '─'.repeat(58);

export function arg(name, fallback) {
  const i = process.argv.indexOf(name);
  return i > -1 ? process.argv[i + 1] : fallback;
}

export function loadWorld(path) {
  const src = readFileSync(path, 'utf8');
  const world = parseWorld(src);
  return { world, src };
}

/**
 * items 从哪来：显式缓存文件 > world 同名的 .items.json > mock
 */
export function loadItems(world, worldPath) {
  const explicit = arg('--items-from', null);
  const guess = worldPath.replace(/\.world$/, '.items.json');
  const candidates = [explicit, guess].filter(Boolean);

  for (const p of candidates) {
    try {
      const items = JSON.parse(readFileSync(p, 'utf8'));
      if (Array.isArray(items) && items.length) return { items, from: p };
    } catch { /* 下一个 */ }
  }

  // v2 世界按 key 寻址，mock 数据必然对不上。
  // 与其让人对着 120 条 E-PLACE-MISSING 发愣，不如直接说清楚缺什么。
  if (world.regions.some(r => (r.places || []).length)) {
    const want = worldPath.replace(/\.world$/, '.items.json');
    throw new Error([
      '这份源码是按真实收藏夹生成的，但旁边的快照不见了：',
      `  ${want}`,
      '',
      '快照是第三方内容，不入库。两条路：',
      `  1) 重新导入：node src/cli.mjs import <收藏夹链接> --merge --out ${worldPath}`,
      '  2) 只是想看效果：node src/cli.mjs build examples/offline-demo.world',
    ].join('\n'));
  }

  const n = Number(arg('--items', world.items ?? 120));
  return { items: mockItems(n, `mock-v1:${n}`), from: `mock(${n})` };
}

export function shortKey(k) {
  const s = String(k);
  return s.length > 15 ? s.slice(0, 15) : s;
}

export function pad(s, n) {
  return String(s).padEnd(n, ' ');
}
