// @vitest-environment jsdom
/** 深色版 App 的**端到端连线测试**（阶段 13 / W13-2）。
 *
 * 只验证一件事：状态机与两条入口真的接上了 ——
 * `landing` →（点「用演示轨迹开始」）→ 演示线列表 →（点一条）→ 播放舞台，
 * 播放舞台里 HUD / 时间轴 / 导出按钮 / 重播都在。
 *
 * 为什么值得一条测试：这条链路上任何一处 import 写错（比如 `demoJourneys` 或
 * `gridMap` 的路径）、任何一个 ref 没接上，都不会有类型错误，只会表现成
 * "点了没反应 / 页面白屏"。单测各组件发现不了。
 *
 * 预期噪音：jsdom 没有 2D 上下文，`new Renderer(canvas)` 会抛
 * `Not implemented: HTMLCanvasElement.prototype.getContext` —— 这正好走到
 * `PlayStage` 的降级分支（显示"当前浏览器不支持 Canvas 2D"），页面结构与控件
 * 仍然完整。所以 stderr 里那一行是**预期输出**，不是失败信号。
 */

import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent } from '@testing-library/react';

import App from './App';

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('dark App smoke', () => {
  it('进来是空积木列表（不默认演示），选了演示才有块、点预览才播放', async () => {
    await act(async () => {
      root.render(<App />);
    });

    // 阶段 22 重构版：没有封面页、没有默认演示、也没有主编辑地图
    expect(container.querySelector('.theme-dark')).not.toBeNull();
    expect(container.querySelector('[data-testid="block-editor"]')).not.toBeNull();
    expect(container.querySelector('.canvas-editor')).toBeNull();
    expect(container.textContent).not.toContain('用演示轨迹开始');
    expect(container.querySelectorAll('[data-testid="block-place"]')).toHaveLength(0);

    // 左上角有返回块，来源选择器在浮层里
    expect(container.querySelector('[data-testid="workspace-back"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="source-picker-trigger"]')).not.toBeNull();

    // 从来源浮层选一个演示案例
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="source-picker-trigger"]')?.click();
    });
    const demo = container.querySelector<HTMLElement>('[data-source-id="demo:jiangnan-watertown"]');
    expect(demo).not.toBeNull();
    await act(async () => {
      demo?.click();
    });
    expect(container.querySelectorAll('[data-testid="block-place"]').length).toBeGreaterThan(0);

    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="preview-play"]')?.click();
    });

    // 播放页：时间轴与控制都在
    expect(container.querySelector('.play')).not.toBeNull();
    expect(container.querySelector('.timeline')).not.toBeNull();
    expect(container.querySelector('.hud')).not.toBeNull();
    expect(container.textContent).toContain('导出视频');
    expect(container.textContent).toContain('重播');

    // 阶段 22 重构版 2.0：两种相机模式都在，且演示舞台不再挂照片条
    expect(container.querySelector('[data-action="camera-follow"]')).not.toBeNull();
    expect(container.querySelector('[data-action="camera-panorama"]')).not.toBeNull();
    expect(container.textContent).not.toContain('照片托盘');
    // 演示里没有积木编辑器，也没有照片抽屉
    expect(container.querySelector('[data-testid="block-editor"]')).toBeNull();
    expect(container.querySelector('[data-testid="photo-tray-drawer"]')).toBeNull();
  });

  it('来源搜索词：关掉浮层再打开还在（返回不丢输入）', async () => {
    await act(async () => {
      root.render(<App />);
    });

    // 打开来源浮层
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="source-picker-trigger"]')?.click();
    });
    const input = container.querySelector<HTMLInputElement>('[aria-label="搜索来源"]');
    expect(input).not.toBeNull();

    await act(async () => {
      fireEvent.change(input!, { target: { value: '青甘' } });
    });
    expect(input!.value).toBe('青甘');

    // 关掉浮层（再点一次来源块）
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="source-picker-trigger"]')?.click();
    });
    expect(container.querySelector('[data-testid="source-picker-panel"]')).toBeNull();

    // 再打开：搜索词还在（它存在导航栈的 textDrafts 里，不是组件 state）
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="source-picker-trigger"]')?.click();
    });
    const again = container.querySelector<HTMLInputElement>('[aria-label="搜索来源"]');
    expect(again?.value).toBe('青甘');
    // 过滤结果也跟着恢复，而不是退回全量列表
    expect(container.querySelector('[data-source-id="demo:qinggan-loop"]')).not.toBeNull();
    expect(container.querySelector('[data-source-id="demo:jiangnan-watertown"]')).toBeNull();
  });

  it('打开两层浮层：返回一次只退一层（不跳到底）', async () => {
    await act(async () => {
      root.render(<App />);
    });

    // 先载入一份有站点的草稿（空白地图上"返回后站点还在"没有可断言的）
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="source-picker-trigger"]')?.click();
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-source-id="demo:jiangnan-watertown"]')?.click();
    });

    // 打开照片托盘（一层浮层）
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="photo-tray"]')?.click();
    });
    expect(container.querySelector('[data-testid="photo-tray-drawer"]')).not.toBeNull();
    // 抽屉不替换编辑器：积木还在下面
    expect(container.querySelector('[data-testid="block-editor"]')).not.toBeNull();

    // 返回一次 → 关掉托盘，回到积木列表
    await act(async () => {
      container.querySelector<HTMLElement>('[data-testid="workspace-back"]')?.click();
    });
    expect(container.querySelector('[data-testid="photo-tray-drawer"]')).toBeNull();
    expect(container.querySelector('[data-testid="block-editor"]')).not.toBeNull();
    // 草稿没被返回清空：积木仍然在
    expect(container.querySelectorAll('[data-testid="block-place"]').length).toBeGreaterThan(0);
  });
});
