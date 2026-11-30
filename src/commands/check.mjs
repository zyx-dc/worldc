import { validate } from '../validate.mjs';
import { RULE, pad, loadWorld, loadItems } from './shared.mjs';

export function cmdCheck() {
  const path = process.argv[3];
  if (!path) throw new Error('用法：worldc check <file.world>');

  const { world } = loadWorld(path);
  const { items, from } = loadItems(world, path);
  const v = validate(world, items);

  console.log('');
  console.log('  worldc · 校验');
  console.log('  ' + RULE);
  console.log(`  ${pad('world', 8)}${world.name}`);
  console.log(`  ${pad('layout', 8)}v${world.layoutVersion}   ·   seed 0x${world.seed.toString(16)}`);
  console.log(`  ${pad('items', 8)}${items.length} 件  ←  ${from}`);
  console.log(`  ${pad('regions', 8)}${world.regions.length}   ·   pin ${world.pins.length} 条`);
  console.log(`  ${pad('errors', 9)}${v.errors.length}`);
  console.log(`  ${pad('warnings', 9)}${v.warnings.length}`);
  for (const e of v.errors) console.log(`  ${' '.repeat(8)}✗ ${pad(e.code, 17)}${e.msg}`);
  for (const w of v.warnings) console.log(`  ${' '.repeat(8)}! ${pad(w.code, 17)}${w.msg}`);
  console.log('');

  if (!v.ok) process.exitCode = 1;
}
