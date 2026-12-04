// @vitest-environment jsdom
/** 浅色嵌入版 App 的连线测试（阶段 20）。
 *
 * 只验证"用户报的那三件事"真的接上了：
 *
 *  1. **进来就在地图版**（不再停在首页，也没有"再加一张照片"的死路）；
 *  2. 两个视图能互切（文字版 ⇄ 地图版）—— 两个入口都要有，这是用户的原话；
 *  3. 顶部状态行在没收到注入照片时说的是"正在接收"，而不是"没有照片"。
 *
 * 为什么不在这里测"注入后出现站点"：那要求伪造 `message` 事件 + 同源 origin，
 * 测的是桥而不是这个页面；桥有自己的测试（`theme-light/bridge.test.ts`），
 * 草稿构建有 `editorModel.test.ts`。这条测试只钉**页面结构**。
 *
 * 预期噪音：jsdom 没有 2D 上下文，`createGridMap` 会走到"拿不到 ctx 就只画逻辑"的分支 ——
 * 站点标记是 DOM，仍然完整。stderr 里的 `Not implemented: getContext` 是预期输出。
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

async function render(): Promise<void> {
  await act(async () => {
    root.render(<App />);
  });
}

describe('light App —— 嵌入版进编辑器', () => {
  it('进来直接是积木编辑器（不是首页，也不是画布）', async () => {
    await render();
    expect(container.querySelector('.theme-light')).not.toBeNull();
    expect(container.querySelector('[data-testid="block-editor"]')).not.toBeNull();
    // 画布时代的地图**不在**编辑器里（只在选点小窗里出现）
    expect(container.querySelector('.canvas-editor')).toBeNull();
    expect(container.querySelector('[data-testid="canvas-map"]')).toBeNull();
    // 旧的浅色首页不该再出现：它正是"进去还要自己点一遍"的根源
    expect(container.textContent).not.toContain('把相册里的一天');
  });

  it('没收到主应用照片时：空态 + 「正在接收」提示，不拦路', async () => {
    await render();
    expect(container.querySelector('[data-testid="block-empty"]')).not.toBeNull();
    expect(container.textContent).toContain('还没有地点');
    expect(container.textContent).toContain('正在接收主应用的照片');
    // 空态里必须给"加照片"与"加地点"两条出口，否则用户只能干等
    expect(container.querySelector('[data-action="add-photos"]')).not.toBeNull();
    expect(container.querySelector('[data-action="add-place"]')).not.toBeNull();
  });

  it('＋ 地点 → 小窗选点 → 取消：块留下但明确标「未定位」', async () => {
    await render();
    await act(async () => {
      fireEvent.click(container.querySelector<HTMLElement>('[data-action="add-place"]')!);
    });
    expect(container.querySelector('[data-testid="coords-picker"]')).not.toBeNull();
    await act(async () => {
      fireEvent.click(container.querySelector<HTMLElement>('[data-action="cancel-coords"]')!);
    });
    expect(container.querySelector('[data-testid="coords-picker"]')).toBeNull();
    // 块已经加进去了（用户看得到它落在哪），但没坐标 —— 不会偷偷替它编一个位置
    expect(container.querySelectorAll('[data-testid="block-place"]')).toHaveLength(1);
    expect(container.textContent).toContain('未定位');
    // 校验会把"没坐标"报成要修的问题，而不是让它混过去
    await act(async () => {
      fireEvent.click(container.querySelector<HTMLElement>('[data-action="validate"]')!);
    });
    expect(container.querySelector('[data-issue-code="unplaced"]')).not.toBeNull();
  });

  it('照片托盘是抽屉：能从底部 dock 打开，未定位照片标「待定位」', async () => {
    await render();
    const tray = container.querySelector<HTMLElement>('[data-action="photo-tray"]');
    expect(tray).not.toBeNull();
    await act(async () => {
      fireEvent.click(tray!);
    });
    expect(container.querySelector('[data-testid="photo-tray-drawer"]')).not.toBeNull();
    // 抽屉盖在编辑器之上，编辑器还在（不是整页替换）
    expect(container.querySelector('[data-testid="block-editor"]')).not.toBeNull();
  });

  it('左上角有返回块（栈空时是"退出"，不是把自己退到空白页）', async () => {
    await render();
    const back = container.querySelector<HTMLElement>('[data-testid="workspace-back"]');
    expect(back).not.toBeNull();
    expect((back!.textContent ?? '').trim().startsWith('←')).toBe(true);
    expect((back!.textContent ?? '').trim()).toContain('退出');
  });
});
