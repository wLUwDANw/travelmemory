// @vitest-environment jsdom
/** 回归：嵌入版连续两次加照片不能冲掉前面的积木（阶段 22 重构版 5.1）。
 *
 * 与深色版同一个根因：`addPhotos` 的依赖数组是 `[]`，却读 `history.present`。
 * 嵌入入口的导入来自主应用相册（`library.pick()`），这里直接调 App 暴露的
 * 同一条 `addPhotos` 链路不方便，所以走「＋照片」按钮 + mock `pickFromSystem`。
 */

import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import App from './App';

let pickSeq = 0;
vi.mock('@travelmemory/photo-source', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@travelmemory/photo-source')>();
  return {
    ...actual,
    pickFromSystem: async () => {
      pickSeq += 1;
      return [
        {
          id: `l_test_${pickSeq}`,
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

async function importOnce(): Promise<void> {
  const button = container.querySelector<HTMLElement>('[role="toolbar"] [data-action="add-photos"]');
  expect(button).not.toBeNull();
  await act(async () => {
    button!.click();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

describe('嵌入版连续加照片（回归 5.1）', () => {
  it('两次导入后有两块，第一块还在', async () => {
    await act(async () => {
      root.render(<App />);
    });
    await importOnce();
    const first = container
      .querySelector('[data-testid="block-place"]')
      ?.getAttribute('data-block-id');
    expect(container.querySelectorAll('[data-testid="block-place"]')).toHaveLength(1);

    await importOnce();
    expect(container.querySelectorAll('[data-testid="block-place"]')).toHaveLength(2);
    expect(container.querySelector(`[data-block-id="${first}"]`)).not.toBeNull();
  });
});
