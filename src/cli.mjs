#!/usr/bin/env node
// worldc —— 世界编译器 CLI
//   node src/cli.mjs import https://space.bilibili.com/<mid>/favlist?fid=<fid>
//   node src/cli.mjs build examples/my-favorites.world --items-from cache/x.items.json
//   node src/cli.mjs build examples/my-favorites.world --out build/scene.json
//   node src/cli.mjs diff examples/a.world examples/b.world
//
// 这里只做分发。每个命令一个文件，见 src/commands/。

import { cmdBuild } from './commands/build.mjs';
import { cmdCheck } from './commands/check.mjs';
import { cmdDiff } from './commands/diff.mjs';
import { cmdPlan } from './commands/plan.mjs';
import { cmdImport } from './commands/import.mjs';

const cmd = process.argv[2];

try {
  if (cmd === 'build') cmdBuild();
  else if (cmd === 'diff') cmdDiff();
  else if (cmd === 'plan') cmdPlan();
  else if (cmd === 'check') cmdCheck();
  else if (cmd === 'import') await cmdImport();
  else printUsage();
} catch (e) {
  console.error(`\n  ✗ ${e.message}\n`);
  process.exit(1);
}

function printUsage() {
  console.log('worldc · 世界编译器 v0.1');
  console.log('  import <收藏夹链接 | "mid fid"> [--max N] [--out x.world] [--merge]');
  console.log('  build  <file.world> [--items-from x.items.json] [--out scene.json]');
  console.log('  plan   <file.world> [--out build/plan.svg]');
  console.log('  check  <file.world>');
  console.log('  diff   <a.world> <b.world>');
}
