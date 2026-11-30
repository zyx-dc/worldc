import { compile, diff } from '../compile.mjs';
import { RULE, arg, pad, shortKey, loadWorld, loadItems } from './shared.mjs';

import { parseWorld } from '../parse.mjs';
export function cmdDiff() {
  const a = process.argv[3];
  const b = process.argv[4];
  if (!a || !b) throw new Error('用法：worldc diff <a.world> <b.world>');

  const A0 = loadWorld(a);
  const B0 = loadWorld(b);

  // 两边各用各的快照。收藏夹更新后 b 会比 a 多几条，
  // 用 a 的快照去编译 b 会立刻报「place 引用了不存在的展品」。
  const itemsA = loadItems(A0.world, a);
  const explicit = arg('--items-from', null);
  const bLoaded = explicit ? itemsA : loadItems(B0.world, b);
  const itemsB = bLoaded.from.startsWith('mock(') ? itemsA : bLoaded;

  const A = compile(A0.world, itemsA.items);
  const B = compile(B0.world, itemsB.items);
  const d = diff(A.ir, B.ir);

  console.log('');
  console.log('  worldc · 空间 diff');
  console.log('  ' + RULE);
  console.log(`  a       ${a}  ${A.hash.slice(0, 12)}`);
  console.log(`  b       ${b}  ${B.hash.slice(0, 12)}`);
  console.log(`  moved   ${d.moved.length} 件`);
  console.log(`  rotated ${d.rotated.length} 件`);
  console.log(`  region  ${d.regionChanged.length} 件`);
  console.log(`  gone    ${d.gone.length} 件`);
  console.log(`  added   ${d.added.length} 件`);
  if (d.rotated.length) {
    const top = d.rotated.slice().sort((x, y) => y.delta - x.delta).slice(0, 3);
    for (const m of top) console.log(`          ${pad(shortKey(m.id), 16)}转了 ${m.delta}°  ${m.from} → ${m.to}`);
  }
  if (d.moved.length) {
    const top = d.moved.slice().sort((x, y) => y.distance - x.distance).slice(0, 5);
    for (const m of top) {
      console.log(`          ${pad(shortKey(m.id), 16)}${pad(m.region, 12)}位移 ${m.distance}`);
    }
  }
  console.log('');
}
