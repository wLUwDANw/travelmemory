/**
 * 边界守卫自己的测试（阶段 17）。
 *
 * 守卫是一段「判断别人有没有越界」的代码。它自己错了，所有工作区都会显得很干净 ——
 * 这类错误不会报错，只会让门禁变成摆设。所以这里在临时目录里搭迷你工作区，
 * 用真实检查器跑五种情况。
 *
 * 临时目录放在 `tools/` 下（不是系统 temp）：测试结束即删，且不碰真实仓库的
 * package.json 与依赖清单。
 */

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, describe, it } from 'node:test';

import { checkImportBoundaries } from './check-import-boundaries.mjs';

const TOOLS_DIR = dirname(fileURLToPath(import.meta.url));
const tempDirs = [];

after(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

/**
 * 搭一个最小仓库：
 *
 *   frontend/  name=travel-memory-frontend
 *   apps/a/    name=@x/a（deps 由用例给）
 *   apps/b/    name=@x/b
 *   packages/p name=@x/p
 *   packages/q name=@x/q
 */
function makeRoot({ deps = {}, pkgDeps = {}, source, file = 'apps/a/src/main.ts' }) {
  const root = mkdtempSync(join(TOOLS_DIR, '.tmp-boundaries-'));
  tempDirs.push(root);

  writeJson(join(root, 'package.json'), {
    name: 'fixture-root',
    private: true,
    workspaces: ['frontend', 'apps/*', 'packages/*'],
  });
  writeJson(join(root, 'frontend/package.json'), {
    name: 'travel-memory-frontend',
    private: true,
  });
  writeJson(join(root, 'apps/a/package.json'), {
    name: '@x/a',
    private: true,
    dependencies: deps,
  });
  writeJson(join(root, 'apps/b/package.json'), { name: '@x/b', private: true });
  writeJson(join(root, 'packages/p/package.json'), {
    name: '@x/p',
    private: true,
    dependencies: pkgDeps,
  });
  writeJson(join(root, 'packages/q/package.json'), { name: '@x/q', private: true });

  mkdirSync(join(root, 'apps/b/src'), { recursive: true });
  writeFileSync(join(root, 'apps/b/src/x.ts'), 'export const x = 1;\n', 'utf8');

  const target = join(root, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, source, 'utf8');
  return root;
}

describe('跨工作区依赖边界', () => {
  it('声明过的共享包依赖 → 允许', () => {
    const root = makeRoot({
      deps: { '@x/p': '0.1.0' },
      source: "import { p } from '@x/p';\n",
    });
    const { violations } = checkImportBoundaries(root);
    assert.deepEqual(violations, []);
  });

  it('没声明的共享包依赖 → 拒绝', () => {
    const root = makeRoot({
      deps: {},
      source: "import { q } from '@x/q';\n",
    });
    const { violations } = checkImportBoundaries(root);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].rule, '未声明的依赖');
    assert.match(violations[0].detail, /@x\/q/);
  });

  it('小应用 import 兄弟小应用 → 拒绝，即使 package.json 声明了', () => {
    const root = makeRoot({
      deps: { '@x/b': '0.1.0' },
      source: "import { x } from '@x/b';\n",
    });
    const { violations } = checkImportBoundaries(root);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].rule, '小应用依赖另一个宿主');
    assert.match(violations[0].detail, /@x\/a → @x\/b/);
  });

  it('相对路径跨到另一个工作区 → 拒绝；测试文件例外', () => {
    const bad = makeRoot({
      source: "import '../../b/src/x';\n",
    });
    const badResult = checkImportBoundaries(bad);
    assert.equal(badResult.violations.length, 1);
    assert.equal(badResult.violations[0].rule, '相对路径越界');

    const testFile = makeRoot({
      file: 'apps/a/src/__tests__/parity.test.ts',
      source: "import '../../../b/src/x';\n",
    });
    const okResult = checkImportBoundaries(testFile);
    assert.deepEqual(okResult.violations, []);
  });

  it('小应用 import 非作用域的主应用包名 → 拒绝（不能被前缀绕过）', () => {
    const root = makeRoot({
      deps: { 'travel-memory-frontend': '0.1.0' },
      source: "import 'travel-memory-frontend';\n",
    });
    const { violations } = checkImportBoundaries(root);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].rule, '小应用依赖另一个宿主');
    assert.match(violations[0].detail, /travel-memory-frontend/);
  });

  it('共享包 import 宿主 → 拒绝', () => {
    const root = makeRoot({
      pkgDeps: { 'travel-memory-frontend': '0.1.0' },
      file: 'packages/p/src/main.ts',
      source: "import 'travel-memory-frontend';\n",
    });
    const { violations } = checkImportBoundaries(root);
    assert.equal(violations.length, 1);
    assert.equal(violations[0].rule, '共享包反向依赖宿主');
  });
});
