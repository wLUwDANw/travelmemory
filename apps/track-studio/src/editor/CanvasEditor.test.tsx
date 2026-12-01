// @vitest-environment jsdom
/** 画布编辑器（W18-3）的 smoke test。
 *
 * jsdom 没有 canvas 2d context，`gridMap` 的绘制会自动跳过 —— 这正是我们想测的
 * "不画底图也能编辑"的部分：站点标记是 DOM，坐标换算走纯函数。
 */

import { useState } from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent } from '@testing-library/react';

/** jsdom 没有 PointerEvent：用 MouseEvent 冒充（type 仍是 pointer*，React 照样分发）。
 *  直接用 `fireEvent.pointerMove` 时 clientX 会是 undefined，坐标算出来是 NaN。 */
function pointer(type: 'pointerdown' | 'pointermove' | 'pointerup', clientX: number, clientY: number): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
}
import type { SystemPhoto } from '@travelmemory/photo-source';

import { draftFromSystemPhotos, stopCoordinate, type EditableJourney } from '../core/editorModel';
import {
  canRedo,
  canUndo,
  commit,
  commitFrom,
  createHistory,
  redo,
  replace,
  undo,
  type HistoryState,
} from '../core/editorHistory';
import { CanvasEditor } from './CanvasEditor';

function photo(over: Partial<SystemPhoto> & { id: string; name: string }): SystemPhoto {
  return { bytes: new ArrayBuffer(0), thumbnailDataUrl: 'data:image/jpeg;base64,AAA', ...over };
}

function baseDraft(): EditableJourney {
  return draftFromSystemPhotos([
    photo({ id: 'p1', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
    photo({ id: 'p2', name: '灵隐寺.jpg', takenAt: '2026-04-18T05:00:00.000Z', lat: 30.24, lng: 120.1 }),
  ]);
}

let container: HTMLDivElement;
let root: Root;
let latest: EditableJourney;

function Harness({ initial }: { initial: EditableJourney }) {
  const [history, setHistory] = useState<HistoryState<EditableJourney>>(() => createHistory(initial));
  latest = history.present;
  return (
    <CanvasEditor
      draft={history.present}
      onPreview={(next) => setHistory((state) => replace(state, next))}
      onCommit={(next, before) =>
        setHistory((state) => (before ? commitFrom(state, next, before) : commit(state, next)))
      }
      onUndo={() => setHistory(undo)}
      onRedo={() => setHistory(redo)}
      canUndo={canUndo(history)}
      canRedo={canRedo(history)}
      onOpenList={() => undefined}
      onPlay={() => undefined}
      onBack={() => undefined}
      skippedCount={0}
    />
  );
}

async function render(draft = baseDraft()): Promise<void> {
  await act(async () => {
    root.render(<Harness initial={draft} />);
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

describe('CanvasEditor', () => {
  it('每个有坐标的站点都有一个标记，名字与序号都在', async () => {
    await render();
    const markers = container.querySelectorAll('.stop-marker');
    expect(markers).toHaveLength(2);
    expect(container.textContent).toContain('西湖');
    expect(container.textContent).toContain('1');
  });

  it('标记落在投影位置上（不是全叠在原点）', async () => {
    await render();
    const markers = Array.from(container.querySelectorAll<HTMLElement>('.stop-marker'));
    const lefts = markers.map((node) => Number.parseFloat(node.style.left));
    expect(new Set(lefts).size).toBe(2);
  });

  it('站点有缩略图时钉子上显示照片，序号缩成角标', async () => {
    await render();
    const marker = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;
    const thumb = marker.querySelector('.stop-thumb img');
    expect(thumb).not.toBeNull();
    expect((thumb as HTMLImageElement).getAttribute('src')).toContain('data:image/jpeg');
    // 序号仍然在，只是挪到角标里 —— 编号是"第几站"的唯一线索，不能因为有了图就消失
    expect(marker.querySelector('.stop-thumb-index')?.textContent).toBe('1');
    expect(marker.querySelector('.stop-index')).toBeNull();
  });

  it('没有缩略图的站点退回序号圆点（不摆一张空图）', async () => {
    const draft = baseDraft();
    draft.stops[0].photos = draft.stops[0].photos.map((photo) => ({ ...photo, thumbnailDataUrl: '' }));
    await render(draft);

    const marker = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;
    expect(marker.querySelector('.stop-thumb')).toBeNull();
    expect(marker.querySelector('.stop-index')?.textContent).toBe('1');
  });

  it('拖动标记 → 站点获得手动坐标，并且压入一条历史', async () => {
    await render();
    const before = stopCoordinate(latest.stops[0])!;
    const marker = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;

    await act(async () => {
      fireEvent(marker, pointer('pointerdown', 640, 400));
      fireEvent(marker, pointer('pointermove', 700, 430));
      fireEvent(marker, pointer('pointerup', 700, 430));
    });

    const after = stopCoordinate(latest.stops[0])!;
    expect(after.lat).not.toBeCloseTo(before.lat, 6);
    expect(latest.stops[0].manualLat).toBeDefined();
    expect(container.querySelector<HTMLButtonElement>('button:not([disabled])')?.textContent).toBeTruthy();
  });

  it('撤销能退回拖动前的位置（拖动只压一条历史）', async () => {
    await render();
    const before = stopCoordinate(latest.stops[0])!;
    const marker = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;

    await act(async () => {
      fireEvent(marker, pointer('pointerdown', 640, 400));
      fireEvent(marker, pointer('pointermove', 660, 410));
      fireEvent(marker, pointer('pointermove', 700, 430));
      fireEvent(marker, pointer('pointerup', 700, 430));
    });
    expect(latest.stops[0].manualLat).toBeDefined();

    const undoButton = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent === '撤销',
    )!;
    await act(async () => {
      fireEvent.click(undoButton);
    });
    const after = stopCoordinate(latest.stops[0])!;
    expect(after.lat).toBeCloseTo(before.lat, 6);
    expect(latest.stops[0].manualLat).toBeUndefined();
  });

  it('选中站点后能改交通方式', async () => {
    await render();
    const marker = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;
    await act(async () => {
      fireEvent(marker, pointer('pointerdown', 640, 400));
      fireEvent(marker, pointer('pointerup', 640, 400));
    });
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="选中站点的交通方式"]')!;
    await act(async () => {
      fireEvent.change(select, { target: { value: 'flight' } });
    });
    expect(latest.stops[0].transportToNext).toBe('flight');
  });
});
