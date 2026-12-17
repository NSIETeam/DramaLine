// 一次性导入脚本（可重复运行）：把 ../短剧学习库/资料 复制到 hits-data/资料，
// 并生成 hits-data/index.json。运行：../radar-toolchain/node hits-import.mjs
// 可选参数：--source <资料目录> --out <hits-data 目录>
import {cp, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildIndex, buildLogic, KIND_ORDER, KIND_LABELS, listHits, scanLibrary} from './hits.mjs';

export {buildIndex, buildLogic, KIND_ORDER, listHits, scanLibrary};

const HERE = dirname(fileURLToPath(import.meta.url));

function arg(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : '';
}

export const DEFAULT_SOURCE = resolve(HERE, '..', '短剧学习库', '资料');
export const DEFAULT_OUT = resolve(HERE, 'hits-data');

/**
 * 复制资料并写入 index.json。重复运行会先清空目标「资料」目录再完整复制，保证与源一致。
 * @param {{sourceDir?: string, outDir?: string}} options
 */
export async function importLibrary({sourceDir, outDir} = {}) {
  const source = resolve(sourceDir || process.env.HITS_SOURCE || DEFAULT_SOURCE);
  const out = resolve(outDir || process.env.HITS_OUT || DEFAULT_OUT);
  const target = join(out, '资料');
  const st = await stat(source).catch(() => null);
  if (!st?.isDirectory()) throw new Error(`未找到短剧学习库资料目录：${source}`);
  await mkdir(out, {recursive: true});
  await rm(target, {recursive: true, force: true});
  await cp(source, target, {recursive: true, preserveTimestamps: true});
  const index = await buildIndex(out);
  if (!index.length) throw new Error(`未能从 ${target} 解析出任何可索引条目`);
  const ids = new Set();
  for (const e of index) {
    if (ids.has(e.id)) throw new Error(`索引 id 重复：${e.id}`);
    ids.add(e.id);
  }
  const json = JSON.stringify(index);
  await writeFile(join(out, 'index.json'), json, 'utf8');
  const counts = Object.fromEntries(KIND_ORDER.map(k => [k, 0]));
  for (const e of index) counts[e.kind]++;
  return {
    source,
    out,
    target,
    count: index.length,
    counts,
    indexBytes: Buffer.byteLength(json),
    entries: index,
  };
}

function printSummary(result) {
  const c = result.counts;
  const kinds = KIND_ORDER.map(k => `${KIND_LABELS[k]} ${c[k]}`).join('、');
  console.log(`已导入 ${result.count} 条：${kinds}`);
  console.log(`index.json：${(result.indexBytes / 1024).toFixed(1)} KB → ${join(result.out, 'index.json')}`);
  console.log(`资料目录：${result.target}`);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const sourceDir = arg('--source') || undefined;
  const outDir = arg('--out') || undefined;
  importLibrary({sourceDir, outDir})
    .then(result => {
      printSummary(result);
      const sample = result.entries.find(e => e.kind === 'breakdown' && e.heat);
      if (sample) console.log(`样例：${sample.id} · ${sample.title} · 热度 ${sample.heat} · 集数 ${sample.episodes} · 摘要 ${sample.excerpt.length} 字`);
    })
    .catch(e => {
      console.error(`导入失败：${e.message}`);
      process.exitCode = 1;
    });
}
