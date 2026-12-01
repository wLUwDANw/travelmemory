#!/usr/bin/env node
/**
 * 逐工作区跑同一个 npm script，**任何一个是红就整体红**。
 *
 * ## 为什么不能直接用 `npm run <script> --workspaces --if-present`
 *
 * 阶段 17 实测：某个工作区的 vitest 因 worker 崩溃返回 `npm error code 1`，
 * 但 npm 继续跑后面的工作区，最后整体退出码取自**最后一个**工作区。
 * 于是「前端红了、边界包绿了」的命令整体返回 0 —— 一次静默的假绿。
 * 这次是靠翻日志里的 `Errors 1 error` 才发现的，不能指望每次都有人翻。
 *
 * 本脚本串行执行、遇错即停，并在结尾打印一张表；`process.exitCode` 只由失败决定。
 *
 * ## 用法
 *
 *     node tools/run-workspace-scripts.mjs test
 *     node tools/run-workspace-scripts.mjs typecheck
 *
 * 工作区清单从根 `package.json` 的 `workspaces` 读，只支持末尾 `/*` 这一种通配
 * （仓库里也只用了这一种）；新增工作区不用改本文件。
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const task = process.argv[2];

if (!task) {
  console.error('用法: node tools/run-workspace-scripts.mjs <script 名>');
  process.exit(2);
}

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** 把 `packages/*` 这类末尾通配展开成实际目录；其余原样返回。 */
function expand(pattern) {
  if (!pattern.endsWith('/*')) return [pattern];
  const base = pattern.slice(0, -2);
  const abs = join(ROOT, base);
  if (!existsSync(abs)) return [];
  return readdirSync(abs)
    .filter((name) => statSync(join(abs, name)).isDirectory())
    .map((name) => `${base}/${name}`);
}

const rootPkg = readJson(join(ROOT, 'package.json'));
const workspaceDirs = [...new Set((rootPkg.workspaces ?? []).flatMap(expand))];

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const results = [];

for (const dir of workspaceDirs) {
  const pkgPath = join(ROOT, dir, 'package.json');
  if (!existsSync(pkgPath)) continue;
  const pkg = readJson(pkgPath);
  if (!pkg.scripts?.[task]) {
    results.push({ dir, name: pkg.name ?? dir, status: 'skip' });
    continue;
  }

  process.stdout.write(`\n=== ${pkg.name ?? dir} :: npm run ${task} ===\n`);
  const started = Date.now();
  const run = spawnSync(npm, ['run', task, '--workspace', dir], {
    cwd: ROOT,
    stdio: 'inherit',
    // Windows 上 npm.cmd 必须经 shell 解析；其他平台不需要
    shell: process.platform === 'win32',
  });
  const seconds = ((Date.now() - started) / 1000).toFixed(1);

  if (run.status !== 0) {
    results.push({ dir, name: pkg.name ?? dir, status: 'fail', seconds });
    printSummary(results, task);
    console.error(`\n[${task}] ${pkg.name ?? dir} 失败（${seconds}s）—— 后续工作区不再执行。`);
    process.exit(1);
  }
  results.push({ dir, name: pkg.name ?? dir, status: 'pass', seconds });
}

printSummary(results, task);

function printSummary(rows, name) {
  console.log(`\n=== ${name} 汇总 ===`);
  for (const row of rows) {
    const tail = row.seconds ? ` ${row.seconds}s` : '';
    const mark = row.status === 'pass' ? 'OK  ' : row.status === 'skip' ? '--  ' : 'FAIL';
    console.log(`  ${mark} ${row.name}${tail}`);
  }
  const failed = rows.filter((row) => row.status === 'fail').length;
  const ran = rows.filter((row) => row.status !== 'skip').length;
  console.log(`  ${ran} 个工作区执行，${failed} 个失败`);
}
