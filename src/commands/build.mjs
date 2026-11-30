import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { compile, canonical } from '../compile.mjs';
import { validate } from '../validate.mjs';
import { RULE, arg, pad, loadWorld, loadItems } from './shared.mjs';

export function cmdBuild() {
  const path = process.argv[3];
  if (!path) throw new Error('用法：worldc build <file.world>');

  const t0 = process.hrtime.bigint();
  const { world, src } = loadWorld(path);
  const { items, from } = loadItems(world, path);

  // 先校验再编译：error 直接拦下，warning 照编但要说出来
  const v = validate(world, items);
  if (!v.ok) {
    console.log('');
    console.log('  worldc · 校验没通过');
    console.log('  ' + RULE);
    for (const e of v.errors) console.log(`  ✗ ${pad(e.code, 17)}${e.msg}`);
    for (const w of v.warnings) console.log(`  ! ${pad(w.code, 17)}${w.msg}`);
    console.log('');
    throw new Error(`有 ${v.errors.length} 处错误，先修掉再编译`);
  }

  const { ir, hash, stats } = compile(world, items);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;

  console.log('');
  console.log('  worldc · 世界编译器 v0.1');
  console.log('  ' + RULE);
  console.log(`  ${pad('world', 8)}${world.name}`);
  console.log(`  ${pad('source', 8)}${world.source}`);
  console.log(`  ${pad('seed', 8)}0x${world.seed.toString(16)}`);
  console.log(`  ${pad('parse', 8)}${path} · ${src.split('\n').length} 行 · ${(Buffer.byteLength(src) / 1024).toFixed(1)} KB`);
  console.log(`  ${pad('items', 8)}${stats.items}${from.startsWith('mock') ? '  (mock)' : '  ← ' + from}`);
  console.log(`  ${pad('regions', 8)}${stats.regions}`);
  for (const r of ir.regions) {
    const span = `${r.years[0]}-${r.years[1]}`;
    const grid = `${r.layout.rows}×${r.layout.cols}`;
    console.log(`  ${' '.repeat(8)}▸ ${pad(r.name, 12)}${pad(span, 10)}hue ${pad(r.hue, 5)}grid ${pad(grid, 7)}${r.exhibits.length} 件`);
  }
  console.log(`  ${pad('layout', 8)}推导 ${stats.placed} 件 · 覆盖 ${stats.pinned} 件 · 算法 v${stats.layout}${stats.overflow ? ` · 溢出 ${stats.overflow} 件` : ''}${stats.unplaced ? ` · 未归位 ${stats.unplaced} 件（跑 import --merge）` : ''}`);
  console.log(`  ${pad('ir', 8)}空间图 ${stats.placed} 节点 · ${(stats.bytes / 1024).toFixed(1)} KB`);
  console.log(`  ${pad('hash', 8)}sha256 ${hash.slice(0, 16)}…${hash.slice(-6)}`);
  console.log(`  ${pad('time', 8)}${ms.toFixed(1)} ms`);
  console.log(`  ${pad('check', 8)}${v.warnings.length ? `${v.warnings.length} 条提醒` : '通过'}`);
  for (const w of v.warnings) console.log(`  ${' '.repeat(8)}! ${pad(w.code, 17)}${w.msg}`);
  console.log('');

  const out = arg('--out', null);
  if (out) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(ir, null, 1), 'utf8');

    // 同时把源码和素材放到场景图旁边：编辑器需要它们才能实时重编译
    const base = out.replace(/\.json$/, '');
    writeFileSync(`${base}.world`, src, 'utf8');
    writeFileSync(`${base}.items.json`, JSON.stringify(items), 'utf8');

    console.log(`  已写出 ${out}  ·  ${(Buffer.byteLength(canonical(ir)) / 1024).toFixed(1)} KB`);
    console.log(`         ${base}.world  +  ${base}.items.json`);
    console.log('');
  }

  return { ir, hash, stats };
}
