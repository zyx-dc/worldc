import { writeFileSync, existsSync } from 'node:fs';
import { basename } from 'node:path';
import { parseFavTarget, fetchFolder, listFolders } from '../adapters/bilibili.mjs';
import { buildWorldFromItems, mergeWorld } from '../importer.mjs';
import { RULE, arg, pad, loadWorld } from './shared.mjs';

import { parseWorld } from '../parse.mjs';
export async function cmdImport() {
  const target = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : null;
  const fromItems = arg('--from-items', null);
  const doMerge = process.argv.includes('--merge');

  if (!target && !fromItems) {
    console.log('  用法：');
    console.log('    worldc import <收藏夹链接 | "mid fid"> [--max 240] [--out x.world]');
    console.log('    worldc import --from-items x.items.json [--merge] [--out x.world]');
    throw new Error('缺少输入');
  }

  let items;
  let partial = false;
  let partialNote = '';
  let title = arg('--title', null);
  let source = arg('--source', null);
  let fid = null;

  if (fromItems) {
    // 离线：直接用本地快照，不联网。重放与测试都靠它。
    items = JSON.parse(readFileSync(fromItems, 'utf8'));
    source = source || fromItems;
    title = title || '未命名收藏夹';
  } else {
    const parsed = parseFavTarget(target);
    fid = parsed.fid;
    const owner = parsed.mid;

    // 只给了 mid：列出这个人的公开收藏夹，挑第一个
    if (!fid && owner) {
      const folders = await listFolders(owner);
      if (!folders.length) throw new Error(`用户 ${owner} 没有公开收藏夹`);
      fid = folders[0].fid;
      console.log(`\n  ${owner} 的公开收藏夹：`);
      for (const f of folders.slice(0, 8)) console.log(`    ${f.fid}  ${pad(f.title, 18)}${f.count} 件`);
      console.log(`  → 选用 ${folders[0].title}\n`);
    }
    if (!fid) throw new Error('解析不出收藏夹 id');

    const max = Number(arg('--max', 240));
    const res = await fetchFolder(fid, { mid: owner, max });
    items = res.items;
    partial = res.partial;
    partialNote = res.note;
    title = title || res.info.title;
    source = source || `bilibili/fav/${fid}${owner ? `?mid=${owner}` : ''}`;
    if (!items.length) throw new Error('这个收藏夹没有可读内容（可能是私密收藏夹）');
  }

  const out = arg('--out', fid ? `examples/fav-${fid}.world` : null);
  if (!out) throw new Error('--from-items 模式需要用 --out 指定输出文件');
  const cachePath = out.replace(/\.world$/, '.items.json');

  // ── 合并：读旧源码 + 旧快照，保留每一个已有格位 ──
  let result;
  let stats = null;

  if (doMerge && partial) {
    // 残缺快照绝不能拿去合并：没取到的条目会被当成「取消收藏」删掉
    throw new Error(
      `这次只取到部分收藏夹（${partialNote}），不能拿来合并 —— ` +
      '没取到的会被当成「取消收藏」从世界里删掉。把 --max 调大（或去掉）再试。',
    );
  }

  if (doMerge && existsSync(out)) {
    const existing = parseWorld(readFileSync(out, 'utf8'));
    const oldItems = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : [];
    result = await mergeWorld(existing, oldItems, items, {});
    stats = {
      kept: result.kept,
      added: result.added.length,
      dropped: result.dropped,
      newRegions: result.newRegions.length,
      fromVersion: existing.layoutVersion,
    };
    title = existing.name;
    source = existing.source;
  } else {
    result = await buildWorldFromItems(items, {
      title,
      source,
      seedKey: `${fid ?? source}|${title}`,
      note: partialNote,
    });
  }

  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, result.world, 'utf8');
  writeFileSync(cachePath, JSON.stringify(items, null, 0), 'utf8');

  console.log(`  worldc · 导入${stats ? '（合并）' : ''}`);
  console.log('  ' + RULE);
  console.log(`  ${pad('folder', 8)}${title}${fid ? `（${fid}）` : ''}`);
  console.log(
    `  ${pad('items', 8)}${items.length}` +
    (stats ? `  ·  原地 ${stats.kept} / 新增 ${stats.added} / 移除 ${stats.dropped}` : ''),
  );
  console.log(`  ${pad('seed', 8)}0x${result.seed.toString(16)}`);
  console.log(
    `  ${pad('layout', 8)}2` +
    (stats && stats.fromVersion === 1 ? '  （旧源码是 v1，已按原格位迁移到 v2）' : ''),
  );
  console.log(
    `  ${pad('regions', 8)}${result.regions.length}` +
    (stats && stats.newRegions ? `  （新开 ${stats.newRegions} 个）` : ''),
  );
  for (const r of result.regions) {
    console.log(`  ${' '.repeat(8)}▸ ${pad(r.name, 14)}${pad(`${r.entries.length} 件`, 10)}${r.rows}×${r.cols}`);
  }
  if (partial) console.log(`  ${pad('partial', 8)}${partialNote}`);
  console.log(`  ${pad('source', 8)}${out}  ·  ${result.world.split('\n').length} 行  ·  ${(Buffer.byteLength(result.world) / 1024).toFixed(1)} KB`);
  console.log(`  ${pad('cache', 8)}${cachePath}`);
  console.log('');
  console.log(`  下一步：node src/cli.mjs build ${out} --out build/scene.json`);
  if (stats) console.log(`  想看动了谁：node src/cli.mjs diff <旧.world> ${out}`);
  console.log('');
}
