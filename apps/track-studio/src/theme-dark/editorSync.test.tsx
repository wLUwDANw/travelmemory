// @vitest-environment jsdom
/** 两版共用的证明（阶段 18 / 出口条件 1）。
 *
 * 任务书要求"任一版改动另一版立即反映"。这条不靠"记得调用同步函数"，
 * 而是靠**两个编辑器都只读同一份 `draft`**。所以这个测试把两版同时挂在一份
 * state 上：在列表里改名，画布标记跟着变；在画布里拖动，列表里的坐标状态跟着变。
 */

import { useState } from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent } from '@testing-library/react';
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
import { CanvasEditor } from '../editor/CanvasEditor';
import { ListEditor } from '../editor/ListEditor';

function photo(over: Partial<SystemPhoto> & { id: string; name: string }): SystemPhoto {
  return { bytes: new ArrayBuffer(0), thumbnailDataUrl: 'data:image/jpeg;base64,AAA', ...over };
}

function baseDraft(): EditableJourney {
  const draft = draftFromSystemPhotos([
    photo({ id: 'p1', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
    photo({ id: 'p2', name: '灵隐寺.jpg', takenAt: '2026-04-18T05:00:00.000Z', lat: 30.24, lng: 120.1 }),
  ]);
  // 这两站相距约 5km，自动判断会走宏观（合并成气泡）；本文件测的是"两版共用一份草稿"，
  // 不是双尺度，所以显式固定成微观，保持逐站渲染。
  return { ...draft, viewScopeOverride: 'micro' as const };
}

/** 没有照片的普通站点：**只有它还能左键拖**（照片钉自阶段 22.3 起不可拖）。 */
function plainDraft(): EditableJourney {
  const draft = baseDraft();
  const [first, ...rest] = draft.stops;
  return {
    ...draft,
    stops: [
      // 照片留着（提供坐标），但去掉缩略图 —— 没有图就是"序号圆点"，
      // 也就是可拖的普通站点；照片钉自阶段 22.3 起不可拖。
      { ...first, photos: first.photos.map((item) => ({ ...item, thumbnailDataUrl: '' })) },
      ...rest,
    ],
  };
}

function pointer(type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
}

let container: HTMLDivElement;
let root: Root;

function Both({ initial }: { initial: EditableJourney }) {
  const [history, setHistory] = useState<HistoryState<EditableJourney>>(() => createHistory(initial));
  const commitDraft = (next: EditableJourney, before?: EditableJourney): void =>
    setHistory((state) => (before ? commitFrom(state, next, before) : commit(state, next)));
  return (
    <div>
      <ListEditor
        draft={history.present}
        onChange={(next) => commitDraft(next)}
        onPlay={() => undefined}
        onBack={() => undefined}
        skippedCount={0}
      />
      <CanvasEditor
        draft={history.present}
        onPreview={(next) => setHistory((state) => replace(state, next))}
        onCommit={commitDraft}
        onUndo={() => setHistory(undo)}
        onRedo={() => setHistory(redo)}
        canUndo={canUndo(history)}
        canRedo={canRedo(history)}
        onOpenList={() => undefined}
        onPlay={() => undefined}
        onBack={() => undefined}
        skippedCount={0}
      />
    </div>
  );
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

describe('列表与画布共用一份草稿', () => {
  it('列表改名 → 画布标记的名字跟着变', async () => {
    await act(async () => {
      root.render(<Both initial={baseDraft()} />);
    });

    const input = container.querySelector<HTMLInputElement>('.editor-name')!;
    await act(async () => {
      fireEvent.change(input, { target: { value: '断桥' } });
      fireEvent.blur(input);
    });

    expect(container.querySelector('[aria-label="站点 断桥"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="站点 西湖"]')).toBeNull();
  });

  it('画布拖动普通站点 → 列表里那一行显示"已手动定位"', async () => {
    await act(async () => {
      root.render(<Both initial={plainDraft()} />);
    });
    expect(container.textContent).not.toContain('已手动定位');

    const marker = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;
    await act(async () => {
      fireEvent(marker, pointer('pointerdown', 600, 400));
      fireEvent(marker, pointer('pointermove', 680, 460));
      fireEvent(marker, pointer('pointerup', 680, 460));
    });

    expect(container.textContent).toContain('已手动定位');
    // 画布上的标记也真的移动了
    const moved = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;
    expect(moved.style.left).not.toBe('');
  });

  it('两版看到的是同一批站点（数量一致）', async () => {
    await act(async () => {
      root.render(<Both initial={baseDraft()} />);
    });
    expect(container.querySelectorAll('.editor-row')).toHaveLength(2);
    expect(container.querySelectorAll('.stop-marker')).toHaveLength(2);
    // 坐标只有一个真相源
    expect(stopCoordinate(baseDraft().stops[0])).not.toBeNull();
  });
});
