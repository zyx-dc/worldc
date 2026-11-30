import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { compile } from '../compile.mjs';
import { renderPlan } from '../render/plan.mjs';
import { RULE, arg, pad, loadWorld, loadItems } from './shared.mjs';


export function cmdPlan() {
  const path = process.argv[3];
  if (!path) throw new Error('用法：worldc plan <file.world> [--out build/plan.svg]');

  const { world } = loadWorld(path);
  const { items } = loadItems(world, path);
  const { ir, hash } = compile(world, items);
  ir.__hash = hash.slice(0, 16);

  const svg = renderPlan(ir);
  const out = arg('--out', 'build/plan.svg');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, svg, 'utf8');

  const nodes = ir.regions.reduce((s, r) => s + r.exhibits.length, 0);
  console.log('');
  console.log('  worldc · 2D 后端');
  console.log('  ' + RULE);
  console.log(`  ir      ${nodes} 节点  ${hash.slice(0, 16)}`);
  console.log(`  out     ${out}  ·  ${(Buffer.byteLength(svg) / 1024).toFixed(1)} KB`);
  console.log('');
}
