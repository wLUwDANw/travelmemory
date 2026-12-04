// @vitest-environment jsdom
/** 照片托盘（阶段 22.2）：多选成组、右键菜单、顺序项。
 *
 * 托盘是"顺序与成组"的唯一入口，所以这几条断言直接对应右键菜单里能点到的东西。
 */

import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';
import type { SystemPhoto } from '@travelmemory/photo-source';

import { draftFromSystemPhotos, type EditableJourney } from '../core/editorModel';
import { PhotoTray, type TrayCommand } from './PhotoTray';

function photo(id: string, name: string, day: number): SystemPhoto {
  return {
    id,
    bytes: new ArrayBuffer(0),
    name,
    thumbnailDataUrl: 'data:image/jpeg;base64,AAA',
    takenAt: new Date(Date.UTC(2026, 3, 10 + day, 2)).toISOString(),
    lat: 30 + day * 0.1,
    lng: 120 + day * 0.1,
  };
}

function draft(): EditableJourney {
  return draftFromSystemPhotos([photo('p1', '西湖.jpg', 0), photo('p2', '乌镇.jpg', 1), photo('p3', '黄山.jpg', 2)]);
}

let container: HTMLDivElement;
let root: Root;

async function render(next: EditableJourney, onCommand: (command: TrayCommand) => void): Promise<void> {
  await act(async () => {
    root.render(
      <PhotoTray
        draft={next}
        selectedPhotoId={null}
        placingPhotoId={null}
        onSelect={() => undefined}
        onLocate={() => undefined}
        onCommand={onCommand}
      />,
    );
  });
}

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

/** 同一站里的两张照片（同一天、同名）—— 合并按钮必须**仍然置灰**。 */
function sameStopDraft(): EditableJourney {
  return draftFromSystemPhotos([
    photo('a1', '西湖.jpg', 0),
    { ...photo('a2', '西湖.jpg', 0), takenAt: new Date(Date.UTC(2026, 3, 10, 6)).toISOString() },
  ]);
}

describe('多选成组', () => {
  it('至少两张才能合并；选中两张后按钮可用', async () => {
    const onCommand = vi.fn();
    await render(draft(), onCommand);

    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="toggle-multi-select"]')?.click();
    });
    const merge = container.querySelector<HTMLButtonElement>('[data-action="merge-selection"]')!;
    expect(merge.disabled).toBe(true);
    expect(merge.getAttribute('title')).toContain('至少选择 2 个不同站点');

    await act(async () => {
      container.querySelector<HTMLElement>('[data-photo-id="p1"]')?.click();
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-photo-id="p3"]')?.click();
    });
    expect(merge.disabled).toBe(false);

    await act(async () => {
      merge.click();
    });
    expect(onCommand).toHaveBeenCalledWith({ kind: 'merge', photoIds: ['p1', 'p3'] });
  });

  it('同一站的两张照片：勾满也不让合并（判据是不同站点数）', async () => {
    const onCommand = vi.fn();
    await render(sameStopDraft(), onCommand);

    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="toggle-multi-select"]')?.click();
    });
    const merge = container.querySelector<HTMLButtonElement>('[data-action="merge-selection"]')!;

    await act(async () => {
      container.querySelector<HTMLElement>('[data-photo-id="a1"]')?.click();
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-photo-id="a2"]')?.click();
    });

    // 两张都在同一个站里 → 合并没有意义，按钮必须还是灰的
    expect(merge.disabled).toBe(true);
    expect(merge.getAttribute('title')).toContain('至少选择 2 个不同站点');
    // 按钮文案也不该谎称"（2 站）"
    expect(merge.textContent).not.toContain('2 站');
  });

  it('点"取消选择"只退出多选，不发命令', async () => {
    const onCommand = vi.fn();
    await render(draft(), onCommand);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="toggle-multi-select"]')?.click();
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-photo-id="p1"]')?.click();
    });
    const cancel = Array.from(container.querySelectorAll('button')).find(
      (node) => node.textContent === '取消选择',
    )!;
    await act(async () => {
      cancel.click();
    });
    expect(container.querySelector('[data-testid="tray-bulk"]')).toBeNull();
    expect(onCommand).not.toHaveBeenCalled();
  });
});

describe('右键菜单', () => {
  it('有顺序项与"从当前行程移除"，未成组时没有"设为该组封面"', async () => {
    await render(draft(), vi.fn());
    await act(async () => {
      fireEvent.contextMenu(container.querySelector('[data-photo-id="p1"]')!, {
        clientX: 40,
        clientY: 60,
        bubbles: true,
        cancelable: true,
      });
    });

    const actions = Array.from(
      container.querySelectorAll('[data-testid="tray-menu"] [data-context-action]'),
    ).map((node) => node.getAttribute('data-context-action'));

    expect(actions).toContain('up');
    expect(actions).toContain('down');
    expect(actions).toContain('first');
    expect(actions).toContain('last');
    expect(actions).toContain('remove');
    expect(actions).not.toContain('set-cover');
    // 第一张不能前移：置灰但还在
    const up = container.querySelector('[data-context-action="up"]')!;
    expect(up.getAttribute('aria-disabled')).toBe('true');
  });

  it('移除要二次确认，确认后带上照片 id', async () => {
    const onCommand = vi.fn();
    await render(draft(), onCommand);
    await act(async () => {
      fireEvent.contextMenu(container.querySelector('[data-photo-id="p1"]')!, {
        clientX: 40,
        clientY: 60,
        bubbles: true,
        cancelable: true,
      });
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-context-action="remove"]')?.click();
    });
    expect(container.querySelector('[data-testid="tray-confirm"]')).not.toBeNull();

    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="tray-confirm-ok"]')?.click();
    });
    expect(onCommand).toHaveBeenCalledWith({ kind: 'remove', photoIds: ['p1'] });
  });
});
