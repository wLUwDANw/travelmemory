// @vitest-environment jsdom
/** 画布编辑器（W18-3）的 smoke test。
 *
 * jsdom 没有 canvas 2d context，`gridMap` 的绘制会自动跳过 —— 这正是我们想测的
 * "不画底图也能编辑"的部分：站点标记是 DOM，坐标换算走纯函数。
 */

import { useState } from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

/** 阶段 21：默认夹具**显式**用微观视图 —— 西湖与灵隐寺相距约 5km，
 *  自动判断会走宏观（合并成一个气泡），而这一组用例测的是"逐站钉子"的既有行为。 */
function baseDraft(): EditableJourney {
  const draft = draftFromSystemPhotos([
    photo({ id: 'p1', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
    photo({ id: 'p2', name: '灵隐寺.jpg', takenAt: '2026-04-18T05:00:00.000Z', lat: 30.24, lng: 120.1 }),
  ]);
  return { ...draft, viewScopeOverride: 'micro' };
}

let container: HTMLDivElement;
let root: Root;
let latest: EditableJourney;

function Harness({
  initial,
  scopeChoice,
  onScopeChoiceChange,
}: {
  initial: EditableJourney;
  scopeChoice?: 'auto' | 'macro' | 'micro';
  onScopeChoiceChange?: (next: 'auto' | 'macro' | 'micro') => void;
}) {
  const [history, setHistory] = useState<HistoryState<EditableJourney>>(() => createHistory(initial));
  latest = history.present;
  return (
    <CanvasEditor
      draft={history.present}
      scopeChoice={scopeChoice}
      onScopeChoiceChange={onScopeChoiceChange}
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

async function render(
  draft = baseDraft(),
  extra: {
    scopeChoice?: 'auto' | 'macro' | 'micro';
    onScopeChoiceChange?: (next: 'auto' | 'macro' | 'micro') => void;
  } = {},
): Promise<void> {
  await act(async () => {
    root.render(<Harness initial={draft} {...extra} />);
  });
}

/**
 * 第一站没有缩略图 → 画成"序号圆点"，也就是**普通站点**（可左键拖）。
 *
 * 阶段 22.3 起照片钉不可拖，所以"拖动改坐标"这条路只能在普通站点上验。
 */
function plainDraft(): EditableJourney {
  const draft = baseDraft();
  const [first, ...rest] = draft.stops;
  return {
    ...draft,
    stops: [
      { ...first, photos: first.photos.map((item) => ({ ...item, thumbnailDataUrl: '' })) },
      ...rest,
    ],
  };
}

/** 三站相距约 3km：宏观下会被自动合并成一个气泡。 */
function macroDraft(): EditableJourney {
  return draftFromSystemPhotos([
    photo({ id: 'm1', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
    photo({ id: 'm2', name: '灵隐寺.jpg', takenAt: '2026-04-18T05:00:00.000Z', lat: 30.27, lng: 120.15 }),
    photo({ id: 'm3', name: '九溪.jpg', takenAt: '2026-04-18T09:00:00.000Z', lat: 30.29, lng: 120.15 }),
  ]);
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
  it('每个有坐标的站点都有一个标记；地名只进 aria，不铺在地图上', async () => {
    await render();
    const markers = container.querySelectorAll('.stop-marker');
    expect(markers).toHaveLength(2);

    const westLake = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]');
    expect(westLake).not.toBeNull();
    // 用户的要求："默认只显示图片，不显示名字" —— 地名不许出现在可见文本里
    expect(container.textContent).not.toContain('西湖');
    // 但 hover 与读屏仍然拿得到
    expect(westLake!.getAttribute('title')).toContain('西湖');
    // 序号仍然可见（"第几站"是唯一的顺序线索）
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

  it('拖动普通站点 → 站点获得手动坐标，并且压入一条历史', async () => {
    await render(plainDraft());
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
    await render(plainDraft());
    const before = stopCoordinate(latest.stops[0])!;
    const marker = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;

    await act(async () => {
      fireEvent(marker, pointer('pointerdown', 640, 400));
      fireEvent(marker, pointer('pointermove', 660, 410));
      fireEvent(marker, pointer('pointermove', 700, 430));
      fireEvent(marker, pointer('pointerup', 700, 430));
    });
    expect(latest.stops[0].manualLat).toBeDefined();

    // 阶段 22.2：撤销变成纯图标按钮，靠 `data-action` 找（不再有文字）
    const undoButton = container.querySelector<HTMLButtonElement>('[data-action="undo"]')!;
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

describe('CanvasEditor —— 双尺度视图（阶段 21）', () => {
  it('宏观：相近站点合成一个气泡，单站钉子不重复渲染', async () => {
    await render(macroDraft());
    expect(container.querySelectorAll('[data-testid="scope-bubble"]')).toHaveLength(1);
    // 三站都进了气泡，画布上不该再有独立钉子
    expect(container.querySelectorAll('.stop-marker:not(.scope-bubble)')).toHaveLength(0);
    // 气泡上写清"几站几照片"，这是它唯一的可读信息
    expect(container.textContent).toContain('3 站 / 3 张');
  });

  it('微观：同样的草稿逐站显示，钉子数与站点数一致', async () => {
    await render({ ...macroDraft(), viewScopeOverride: 'micro' });
    expect(container.querySelectorAll('[data-testid="scope-bubble"]')).toHaveLength(0);
    expect(container.querySelectorAll('.stop-marker')).toHaveLength(3);
  });

  it('点气泡选中，再点「拆开这一组」：草稿里出现 scopeHint=micro，且不再合并', async () => {
    await render(macroDraft());
    const bubble = container.querySelector<HTMLElement>('[data-testid="scope-bubble"]')!;

    await act(async () => {
      fireEvent(bubble, pointer('pointerdown', 640, 400));
      fireEvent(bubble, pointer('pointerup', 640, 400));
    });
    expect(container.textContent).toContain('拆开这一组');

    const split = container.querySelector<HTMLElement>('[data-action="split-cluster"]')!;
    await act(async () => {
      fireEvent.click(split);
    });

    // 拆开后每站都被标成"任何视图下单独显示"，所以自动合并不会把它们合回去
    expect(latest.stops.every((stop) => stop.scopeHint === 'micro')).toBe(true);
    expect(container.querySelectorAll('[data-testid="scope-bubble"]')).toHaveLength(0);
    expect(container.querySelectorAll('.stop-marker')).toHaveLength(3);
  });

  it('尺度按钮：传了回调才显示，点击把选择交给父组件', async () => {
    const onScopeChoiceChange = vi.fn();
    await render(macroDraft(), { scopeChoice: 'auto', onScopeChoiceChange });

    const buttons = Array.from(
      container.querySelectorAll<HTMLElement>('[data-scope-choice]'),
    );
    expect(buttons.map((b) => b.dataset.scopeChoice)).toEqual(['auto', 'macro', 'micro']);
    expect(buttons[0].getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      fireEvent.click(buttons[2]);
    });
    expect(onScopeChoiceChange).toHaveBeenCalledWith('micro');
    // 组件不改草稿：选择由父组件 commit
    expect(latest.viewScopeOverride).toBeUndefined();
  });

  it('没传回调时不存在尺度按钮（不摆点了没反应的控件）', async () => {
    await render(macroDraft());
    expect(container.querySelector('[data-scope-choice]')).toBeNull();
  });

  it('顶部 hint 用 reason 说明当前尺度', async () => {
    await render(macroDraft());
    expect(container.textContent).toContain('按宏观视图合并相近站点');
  });
});
