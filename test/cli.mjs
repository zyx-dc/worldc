// CLI 冒烟：拆分 cli.mjs 时踩到"漏了一个 import"，当时没有任何东西能发现。
// 这里把每个命令的输出特征与退出码钉住 —— 不比对整段文本（会随路径/耗时变），
// 只断言「该出现的出现、该失败的失败」。
//
// 跑：node test/cli.mjs

import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const CLI = join(ROOT, 'src', 'cli.mjs');
const OUT = mkdtempSync(join(tmpdir(), 'worldc-cli-'));

let pass = 0;
let fail = 0;
function check(label, ok, detail = '') {
  if (ok) { pass++; console.log(`  PASS  ${label}${detail ? '  ·  ' + detail : ''}`); }
  else { fail++; console.log(`  FAIL  ${label}${detail ? '  ·  ' + detail : ''}`); }
}

const run = (...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: ROOT });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
};

const DEMO = 'examples/bilibili-demo.world';
const OFFLINE = 'examples/offline-demo.world';

console.log('\n  worldc · CLI 冒烟');

// ── 没给命令：打印用法，不报错 ──────────────────────────────
{
  const r = run();
  check('无参数打印用法', r.code === 0 && r.out.includes('worldc · 世界编译器'), `exit=${r.code}`);
}

// ── 未知命令：保持现状（打印用法、退出 0）────────────────────
{
  const r = run('nope');
  check('未知命令打印用法', r.code === 0 && r.out.includes('diff'), `exit=${r.code}`);
}

// ── check ──────────────────────────────────────────────────
{
  const good = run('check', OFFLINE);
  check('check 合法世界 → 通过', good.code === 0 && good.out.includes('errors   0'), `exit=${good.code}`);
}

// ── build + 产物 ───────────────────────────────────────────
{
  const out = join(OUT, 'scene.json');
  const r = run('build', OFFLINE, '--out', out);
  const built = existsSync(out);
  check('build 写出场景图', r.code === 0 && built, built ? 'scene.json 存在' : '没写出文件');
  check('build 打印 hash 与校验结果', /sha256 [0-9a-f]{16}/.test(r.out) && r.out.includes('check   通过'));
  check('build 同时吐出 .world 与 .items.json',
    existsSync(join(OUT, 'scene.world')) && existsSync(join(OUT, 'scene.items.json')));
}

// ── build 缺快照 → 明确提示且退出 1（不是 120 条 E-PLACE-MISSING）──
{
  // 本地仓库里 demo 的快照是存在的（第三方内容、不入库，但开发机上还在），
  // 所以复制一份到临时目录，制造"只有 .world、没有 .items.json"的干净克隆状态。
  const lonely = join(OUT, 'lonely.world');
  writeFileSync(lonely, readFileSync(join(ROOT, DEMO), 'utf8'));

  const r = run('build', lonely);
  check('缺 items.json 时给可操作提示', r.code === 1 && r.out.includes('旁边的快照不见了'), `exit=${r.code}`);
}

// ── plan 出图 ──────────────────────────────────────────────
{
  const svg = join(OUT, 'plan.svg');
  const r = run('plan', OFFLINE, '--out', svg);
  check('plan 写出 SVG', r.code === 0 && existsSync(svg) && r.out.includes('plan.svg'));
}

// ── diff 自身 → 零变动 ─────────────────────────────────────
{
  const r = run('diff', OFFLINE, OFFLINE);
  check('diff 同一份世界 → 0 变动', r.code === 0 && /moved\s+0/.test(r.out), `exit=${r.code}`);
}

// ── 校验拦下坏世界 ────────────────────────────────────────
{
  const bad = join(OUT, 'bad.world');
  writeFileSync(bad, [
    'world "坏的" {',
    '  seed 1',
    '  layout 2',
    '  region "a" {',
    '    layout grid 2 3',
    '    place "不存在" 0 0',
    '  }',
    '}',
    '',
  ].join('\n'));

  // 坏世界也要给素材，否则会先卡在"缺快照"那一步，测不到校验
  const c = run('check', bad, '--items-from', join(ROOT, 'examples/offline-demo.items.json'));
  check('check 悬空 place → 退出 1', c.code === 1 && c.out.includes('E-PLACE-MISSING'), `exit=${c.code}`);

  const b = run('build', bad, '--items-from', join(ROOT, 'examples/offline-demo.items.json'));
  check('build 遇到错误世界 → 拒绝编译', b.code === 1 && b.out.includes('校验没通过'), `exit=${b.code}`);
}

// ── import 的离线错误路径 ─────────────────────────────────
{
  const r = run('import', '乱七八糟');
  check('import 参数无法解析 → 退出 1 并给出格式', r.code === 1 && r.out.includes('看不懂这个收藏夹地址'), `exit=${r.code}`);
}

rmSync(OUT, { recursive: true, force: true });

console.log('');
console.log(`  ${pass} 通过 · ${fail} 失败`);
console.log('');

process.exit(fail === 0 ? 0 : 1);
