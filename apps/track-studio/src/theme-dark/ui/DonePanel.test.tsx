// @vitest-environment jsdom
/** 完成页的「下载行程图」按钮（P4 的组件边界）。 */

import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';

import { DonePanel } from './DonePanel';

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

function render(onExportImage: (() => void) | null): void {
  act(() => {
    root.render(
      <DonePanel
        videoUrl={null}
        videoSizeMb={null}
        journeyJson={null}
        signerPubkey={null}
        onDownload={() => undefined}
        onExportJson={() => undefined}
        onExportImage={onExportImage}
        onReplay={() => undefined}
        onBackToEdit={() => undefined}
        onClose={() => undefined}
      />,
    );
  });
}

function imageButton(): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll('button')).find(
    (node) => (node.textContent ?? '').trim() === '下载行程图',
  );
  if (!button) throw new Error('找不到「下载行程图」按钮');
  return button as HTMLButtonElement;
}

describe('DonePanel —— 下载行程图', () => {
  it('有可导出的草稿 → 可点、点击回调一次', () => {
    const handler = vi.fn();
    render(handler);
    expect(imageButton().disabled).toBe(false);
    act(() => {
      fireEvent.click(imageButton());
    });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('没有可画的行程 → 置灰，并说明原因（不再说"没经过编辑器"）', () => {
    render(null);
    expect(imageButton().disabled).toBe(true);
    expect(imageButton().title).toContain('至少两张带坐标照片');
  });
});
