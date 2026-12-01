#!/usr/bin/env node
/**
 * 跨工作区依赖边界检查（阶段 16 建立，阶段 17 补强）。
 *
 * ## 四条规则
 *
 *   1. 小应用（apps/*）不得 import 主应用（frontend/*）或**另一个小应用**
 *   2. 共享包（packages/*）不得 import 任何宿主（frontend / apps）
 *   3. 任何工作区只能在 package.json 已声明的依赖里 import 其他工作区
 *   4. GCJ-02 偏移常数只允许出现在 `packages/geo` 与 `backend/app/utils/coords.py`
 *
 * ## 阶段 17 修的两个漏
 *
 * - 旧实现只拦「apps → frontend」，兄弟应用（trailshare → track-studio）即使写进
 *   package.json 也能过；现在 apps 指向**任何**宿主都算越界。
 * - 旧实现只处理 `@travelmemory/` 前缀，主应用的包名 `travel-memory-frontend`
 *   不以它开头，整段被跳过；现在按「工作区真实包名」匹配，作用域与否一视同仁。
 *
 * ## 为什么不用 dependency-cruiser
 *
 * 它要引一棵 30MB 的依赖树，而这里只需要布尔判定与「文件:行号 → 目标」的报错。
 * 规则本身有测试（`check-import-boundaries.test.mjs`），门禁自己也被门禁盯着。
 *
 * 用法：
 *   node tools/check-import-boundaries.mjs
 *   import { checkImportBoundaries } from './check-import-boundaries.mjs'
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const DEFAULT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** 测试文件允许跨工作区相对引用：parity 测试的全部意义就是同时 import 两份实现比对。 */
function isTestFile(path) {
  return /\.test\.(ts|tsx)$/.test(path) || path.split(sep).includes('__tests__');
}

/** 允许出现 GCJ-02 偏移常数的文件（其余位置一律视为自带偏移常数）。 */
const COORD_ALLOWLIST = new Set([
  'packages/geo/src/coords.ts',
  'backend/app/utils/coords.py',
]);

function posix(path) {
  return path.split(sep).join('/');
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** 展开根 package.json 的 workspaces（只支持 `dir/*` 这一种通配，够用）。 */
function listWorkspaces(root) {
  const pkg = readJson(join(root, 'package.json'));
  const dirs = [];
  for (const pattern of pkg.workspaces ?? []) {
    if (pattern.endsWith('/*')) {
      const base = pattern.slice(0, -2);
      const abs = join(root, base);
      if (!existsSync(abs)) continue;
      for (const entry of readdirSync(abs)) {
        const dir = join(abs, entry);
        if (statSync(dir).isDirectory() && existsSync(join(dir, 'package.json'))) dirs.push(dir);
      }
    } else {
      const dir = join(root, pattern);
      if (existsSync(join(dir, 'package.json'))) dirs.push(dir);
    }
  }
  return dirs;
}

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const abs = join(dir, entry);
    const stat = statSync(abs);
    if (stat.isDirectory()) {
      if (entry === 'node_modules' || entry === 'dist' || entry === '.git') continue;
      walk(abs, out);
    } else if (/\.(ts|tsx|mts|cts)$/.test(entry) && !/\.d\.ts$/.test(entry)) {
      out.push(abs);
    }
  }
  return out;
}

/** 抓 import / export-from / 动态 import / require 的模块说明符。 */
function specifiersOf(source) {
  const found = [];
  const patterns = [
    /(?:^|\n)\s*import\s+[^'"]*?from\s*['"]([^'"]+)['"]/g,
    /(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g,
    /(?:^|\n)\s*export\s+[^'"]*?from\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      const line = source.slice(0, match.index).split('\n').length;
      found.push({ specifier: match[1], line });
    }
  }
  return found;
}

/** 把相对说明符解析成绝对路径（不带扩展名时也试一遍常见后缀）。 */
function resolveRelative(fromFile, specifier) {
  const base = resolve(dirname(fromFile), specifier);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')];
  return candidates.find((candidate) => existsSync(candidate)) ?? base;
}

/** 从说明符取包名：`@scope/name/sub` → `@scope/name`；`name/sub` → `name`。 */
function packageNameOf(specifier) {
  return specifier.startsWith('@')
    ? specifier.split('/').slice(0, 2).join('/')
    : specifier.split('/')[0];
}

/**
 * 扫描一个仓库根目录，返回违例与统计。
 *
 * 导出成函数是为了让守卫自己能被测：测试在临时目录搭一个迷你工作区，
 * 而不是去改真实仓库的 package.json。
 */
export function checkImportBoundaries(root = DEFAULT_ROOT) {
  const violations = [];
  const workspaces = listWorkspaces(root).map((dir) => {
    const pkg = readJson(join(dir, 'package.json'));
    return {
      dir,
      name: pkg.name,
      deps: new Set([
        ...Object.keys(pkg.dependencies ?? {}),
        ...Object.keys(pkg.devDependencies ?? {}),
        ...Object.keys(pkg.peerDependencies ?? {}),
      ]),
    };
  });

  const byName = new Map(workspaces.map((w) => [w.name, w]));

  const workspaceOf = (absPath) =>
    workspaces.find((ws) => absPath.startsWith(ws.dir + sep)) ?? null;

  const relRoot = (absPath) => posix(relative(root, absPath));

  const report = (rule, file, line, detail) => {
    violations.push({ rule, file: relRoot(file), line, detail });
  };

  for (const ws of workspaces) {
    const wsKind = relRoot(ws.dir).split('/')[0];

    for (const file of walk(join(ws.dir, 'src'))) {
      const source = readFileSync(file, 'utf8');

      for (const { specifier, line } of specifiersOf(source)) {
        if (specifier.startsWith('.')) {
          const targetWs = workspaceOf(resolveRelative(file, specifier));
          if (targetWs && targetWs.dir !== ws.dir && !isTestFile(file)) {
            report('相对路径越界', file, line, `跨到了 ${targetWs.name}（${specifier}）`);
          }
          continue;
        }

        // 只有「说明符指向一个真实工作区」时才进入规则；react / vitest 等外部包直接跳过。
        const pkgName = packageNameOf(specifier);
        const target = byName.get(pkgName);
        if (!target) continue;

        // 同包内自引用不算越界
        if (target.dir === ws.dir) continue;

        if (!ws.deps.has(pkgName)) {
          report('未声明的依赖', file, line, `${pkgName} 没写进 ${ws.name} 的 package.json`);
          continue;
        }

        const targetRel = relRoot(target.dir);
        if (wsKind === 'packages' && !targetRel.startsWith('packages/')) {
          report('共享包反向依赖宿主', file, line, `${ws.name} → ${target.name}`);
        }
        const targetTop = targetRel.split('/')[0];
        if (wsKind === 'apps' && (targetTop === 'frontend' || targetTop === 'apps')) {
          report('小应用依赖另一个宿主', file, line, `${ws.name} → ${target.name}`);
        }
      }

      // 红线 10：偏移常数只能有一个出处
      if (/0\.00669342162296594323|6378245\.0/.test(source)) {
        if (!COORD_ALLOWLIST.has(relRoot(file))) {
          report('坐标常数重复', file, 1, 'GCJ-02 偏移常数只允许在 packages/geo 与 utils/coords.py');
        }
      }
    }
  }

  const apps = workspaces.filter((w) => relRoot(w.dir).startsWith('apps/')).length;
  const packages = workspaces.filter((w) => relRoot(w.dir).startsWith('packages/')).length;
  return { violations, stats: { workspaces: workspaces.length, apps, packages } };
}

const isDirectRun =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const { violations, stats } = checkImportBoundaries(DEFAULT_ROOT);
  if (violations.length > 0) {
    console.error(`跨工作区依赖边界检查失败：${violations.length} 处\n`);
    for (const item of violations) {
      console.error(`  [${item.rule}] ${item.file}:${item.line} → ${item.detail}`);
    }
    console.error('\n规则见 tools/check-import-boundaries.mjs 文件头。');
    process.exit(1);
  }
  console.log(
    `跨工作区依赖边界检查通过：${stats.workspaces} 个工作区（${stats.apps} 个应用 / ${stats.packages} 个共享包）`,
  );
}
