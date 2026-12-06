// @vitest-environment jsdom
/** 回归：连续两次加照片**不能**把前面的积木冲掉（阶段 22 重构版 5.1）。
 *
 * 用户原话："加第一个照片，再加第二个，它会把前面的全部覆盖掉。"
 *
 * 根因：`importFiles` 的 `useCallback` 依赖数组是 `[]`，但函数体里读
 * `draftHistory.present` —— 那是**首次渲染**的空草稿。于是每次导入都是
 * "空草稿 + 新照片"，前面加的全丢。
 *
 * 这条测试走真实入口：点「＋照片」→ 给隐藏 input 塞文件 → 触发 change。
 */

import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';

import App from './App';

/**
 * 只替换"选文件 + 读字节"这一步：jsdom 没有 canvas，缩略图生成会失败，
 * 真实 `pickFromSystem` 会返回空数组，测不到我们要测的 state 闭包。
 * 其余导出保持原样。
 */
let pickSeq = 0;
vi.mock('@travelmemory/photo-source', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@travelmemory/photo-source')>();
  return {
    ...actual,
    pickFromSystem: async () => {
      pickSeq += 1;
      return [
        {
          id: `p_test_${pickSeq}`,
          bytes: new ArrayBuffer(0),
          name: `photo-${pickSeq}.jpg`,
          thumbnailDataUrl: 'data:image/jpeg;base64,AAA',
          takenAt: `2026-05-0${pickSeq}T02:00:00.000Z`,
        },
      ];
    },
  };
});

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

function makeFile(name: string): File {
  return new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], name, { type: 'image/jpeg' });
}

/** 走「＋照片」入口：点按钮 → 给隐藏 input 塞文件 → change。 */
async function importOnce(name: string): Promise<void> {
  // **dock 的**「＋照片」（新建块）；块内的「加照片」是"挂到这一块"，语义不同
  const addButton = container.querySelector<HTMLElement>(
    '[role="toolbar"] [data-action="add-photos"]',
  );
  expect(addButton).not.toBeNull();
  await act(async () => {
    addButton!.click();
  });
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  expect(input).not.toBeNull();
  Object.defineProperty(input!, 'files', { value: [makeFile(name)], configurable: true });
  await act(async () => {
    fireEvent.change(input!);
  });
  // 读字节 / 压缩缩略图是异步的，等两帧让 state 落定
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

/** 加一个虚拟点：选图标 → 选位置 → 手填坐标。 */
async function addVirtual(): Promise<void> {
  await act(async () => {
    container.querySelector<HTMLElement>('[role="toolbar"] [data-action="add-virtual"]')!.click();
  });
  await act(async () => {
    container.querySelector<HTMLElement>('[data-testid="new-virtual"] [data-icon="home"]')!.click();
  });
  await act(async () => {
    container.querySelector<HTMLElement>('[data-action="new-virtual-pick"]')!.click();
  });
  const input = container.querySelector<HTMLInputElement>('[data-testid="coords-input"]')!;
  await act(async () => {
    fireEvent.change(input, { target: { value: '44.5, 81.05' } });
  });
  await act(async () => {
    container.querySelector<HTMLElement>('[data-action="apply-coords"]')!.click();
  });
}

describe('连续加照片（回归 5.1）', () => {
  it('两次导入后有两个地点积木，第一个没被冲掉', async () => {
    await act(async () => {
      root.render(<App />);
    });

    await importOnce('a.jpg');
    const firstId = container
      .querySelector('[data-testid="block-place"]')
      ?.getAttribute('data-block-id');
    const afterFirst = container.querySelectorAll('[data-testid="block-place"]').length;

    await importOnce('b.jpg');
    const afterSecond = container.querySelectorAll('[data-testid="block-place"]').length;

    expect(afterFirst).toBe(1);
    // 旧实现这里会是 1（第二次把第一次冲掉）；正确是 2
    expect(afterSecond).toBe(2);
    // 第一块必须还在（不是"换成了第二块"）
    expect(
      container.querySelector(`[data-block-id="${firstId}"]`),
    ).not.toBeNull();
  });

  it('照片 → 虚拟点 → 照片：三块都在，顺序不变（用户报的那条路径）', async () => {
    await act(async () => {
      root.render(<App />);
    });

    await importOnce('a.jpg');
    await addVirtual();
    await importOnce('b.jpg');

    const ids = Array.from(container.querySelectorAll('[data-block-id]'))
      .filter((node) => node.getAttribute('data-block-kind') !== 'route')
      .map((node) => node.getAttribute('data-block-id'));
    expect(ids).toHaveLength(3);
    // 顺序：照片 → 虚拟点 → 照片
    expect(container.querySelectorAll('[data-testid="block-place"]')).toHaveLength(2);
    expect(container.querySelectorAll('[data-testid="block-virtual"]')).toHaveLength(1);
    expect(
      container.querySelector('[data-testid="block-virtual"]')!.compareDocumentPosition(
        container.querySelectorAll('[data-testid="block-place"]')[1],
      ) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
