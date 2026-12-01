// 纯 Node：解析器不碰 DOM，`env` 是参数。
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ModuleManifest } from '@travelmemory/module-contract';

import { resolveModuleHost } from './moduleHost';

/** 注入的"第三个模块"。**不往 MODULES 里加** —— 那样会让两个小应用的夹具跟着变。 */
const THIRD = {
  id: 'postcard',
  title: '明信片',
  protocol: 2,
  devUrlEnv: 'VITE_STUDIO_POSTCARD_URL',
  devPort: 5176,
  packageName: '@travelmemory/postcard-standalone',
  entries: {
    standalone: { path: '/', network: 'none' },
    embed: { path: '/embed.html', network: 'map-only' },
  },
  offline: true,
} as unknown as ModuleManifest;

const TRACK = {
  id: 'track',
  title: '轨迹演示',
  protocol: 2,
  devUrlEnv: 'VITE_STUDIO_TRACK_URL',
  devPort: 5174,
  packageName: '@travelmemory/track-studio',
  entries: {
    standalone: { path: '/', network: 'none' },
    embed: { path: '/embed.html', network: 'map-only' },
  },
  offline: true,
} as unknown as ModuleManifest;

describe('resolveModuleHost', () => {
  it('配了环境变量 → 用它，并去掉尾部斜杠', () => {
    const host = resolveModuleHost(TRACK, { VITE_STUDIO_TRACK_URL: ' https://demo.example.com/ ' });
    expect(host.baseUrl).toBe('https://demo.example.com');
  });

  it('没配 → 用清单里的 devPort', () => {
    expect(resolveModuleHost(TRACK, {}).baseUrl).toBe('http://localhost:5174');
    expect(resolveModuleHost(THIRD, {}).baseUrl).toBe('http://localhost:5176');
  });

  it('注入第三个模块：标题 / 入口 / 提示全部来自清单，宿主不用改', () => {
    const host = resolveModuleHost(THIRD, {});
    expect(host.title).toBe('明信片');
    expect(host.entryPath).toBe('/embed.html');
    expect(host.notRunningText).toBe(
      '小应用未启动。请运行 npm run dev -w @travelmemory/postcard-standalone',
    );
  });

  it('环境变量是布尔（Vite 的 DEV 之类）时当没配', () => {
    expect(resolveModuleHost(TRACK, { VITE_STUDIO_TRACK_URL: true }).baseUrl).toBe(
      'http://localhost:5174',
    );
  });
});

describe('宿主源码里没有按模块 id 的分支（宿主零改动的另一面）', () => {
  const source = readFileSync(new URL('./StudioEmbed.tsx', import.meta.url), 'utf8').replace(
    /\r\n/g,
    '\n',
  );

  it('没有装载逻辑的按模块分支（`mode === \'share\'` 是产品规则，不在此列）', () => {
    // 装载相关的分支：以前是 `mode === 'track' ? VITE_TRACK : VITE_SHARE`
    expect(source).not.toMatch(/mode\s*===\s*'track'/);
    expect(source).not.toContain('MODE_TITLE');
    expect(source).toContain('resolveModuleHost(');
  });

  it('没有写死的端口或 workspace 名', () => {
    expect(source).not.toContain('localhost:5174');
    expect(source).not.toContain('localhost:5175');
    expect(source).not.toContain('@travelmemory/trailshare-standalone');
  });
});
