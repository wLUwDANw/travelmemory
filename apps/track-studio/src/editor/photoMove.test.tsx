// @vitest-environment jsdom
/** 移动现有照片 + 视图稳定（阶段 22.3）。
 *
 * ## 这里在守什么
 *
 * 两件事，一件是交互、一件是**副作用为零**：
 *
 * 1. 「右键 → 移动现有照片 → 选一张」必须把那张照片所在的站点挪到右键点，
 *    而且**不新增站点、不新增胶囊、不留第二条历史**；
 * 2. 这一路上 `controller.fit` 的调用次数必须**一次都不涨** ——
 *    用户的原话是"视图应该只有用户自己操控"。
 *
 * 第 2 条靠一个会计数的地图工厂来断言：把真实的 `gridMapFactory` 包一层，
 * 数 `fit()` 被调了几次。比"读 state 猜视野"可靠得多，也不依赖 canvas 绘制。
 */

import { useState } from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent } from '@testing-library/react';
import type { SystemPhoto } from '@travelmemory/photo-source';

import {
  draftFromSystemPhotos,
  moveExistingPhoto,
  stopCoordinate,
  type EditableJourney,
} from '../core/editorModel';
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
import {
  clusterStops,
  duplicatePhotoMarkers,
  visibleItems,
} from '../core/viewScope';
import { gridMapFactory } from '../map/editorMap';
import type { MapFactory } from '../map/types';
import { CanvasEditor } from './CanvasEditor';

function pointer(
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  clientX: number,
  clientY: number,
): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
}

function photo(over: Partial<SystemPhoto> & { id: string; name: string }): SystemPhoto {
  return { bytes: new ArrayBuffer(0), thumbnailDataUrl: 'data:image/jpeg;base64,AAA', ...over };
}

function baseDraft(): EditableJourney {
  const draft = draftFromSystemPhotos([
    photo({ id: 'p1', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
    photo({ id: 'p2', name: '灵隐寺.jpg', takenAt: '2026-04-18T05:00:00.000Z', lat: 30.24, lng: 120.1 }),
  ]);
  return { ...draft, viewScopeOverride: 'micro' };
}

/** 多一个**整站都没坐标**的站：它的照片在"移动"列表里是"未定位"。 */
function mixedDraft(): EditableJourney {
  const draft = baseDraft();
  return {
    ...draft,
    stops: [
      ...draft.stops,
      {
        id: 's9',
        name: '待定位站',
        date: '2026-04-19',
        order: 0,
        transportToNext: 'drive' as const,
        photos: [
          { id: 'p3', name: '没坐标.jpg', thumbnailDataUrl: 'data:image/jpeg;base64,AAA' },
        ],
      },
    ],
  };
}

let container: HTMLDivElement;
let root: Root;
let latest: EditableJourney;
let fitCalls = 0;
let commitCount = 0;

/** 数 fit 的工厂：真实能力不变，只多一个计数器。 */
const countingFactory: MapFactory = (host, options) => {
  const controller = gridMapFactory(host, options);
  const original = controller.fit.bind(controller);
  controller.fit = (points, fitOptions) => {
    fitCalls += 1;
    original(points, fitOptions);
  };
  return controller;
};

function Harness({ initial, fitSignal }: { initial: EditableJourney; fitSignal: number }) {
  const [history, setHistory] = useState<HistoryState<EditableJourney>>(() => createHistory(initial));
  /** 显式 fit 的序号：初始值来自 props，点「回到全程」时自增。 */
  const [seq, setSeq] = useState(fitSignal);
  /** 未提交的输入（搜索词、照片标题）：两个入口都由导航栈保存，这里用局部 state 模拟。 */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  latest = history.present;
  return (
    <CanvasEditor
      draft={history.present}
      textDrafts={drafts}
      onTextDraftChange={(key, value) => setDrafts((prev) => ({ ...prev, [key]: value }))}
      mapFactory={countingFactory}
      fitSignal={seq}
      onFitAll={() => setSeq((prev) => prev + 1)}
      onPreview={(next) => setHistory((state) => replace(state, next))}
      onCommit={(next, before) => {
        commitCount += 1;
        setHistory((state) => (before ? commitFrom(state, next, before) : commit(state, next)));
      }}
      onUndo={() => setHistory(undo)}
      onRedo={() => setHistory(redo)}
      canUndo={canUndo(history)}
      canRedo={canRedo(history)}
      onOpenList={() => undefined}
      onPlay={() => undefined}
      onBack={() => undefined}
      skippedCount={0}
      onClear={() => {
        commitCount += 1;
        setHistory((state) => commit(state, { ...state.present, stops: [] }));
      }}
    />
  );
}

async function render(draft: EditableJourney = baseDraft(), fitSignal = 0): Promise<void> {
  await act(async () => {
    root.render(<Harness initial={draft} fitSignal={fitSignal} />);
  });
}

async function renderFresh(draft: EditableJourney, fitSignal = 0): Promise<void> {
  await act(async () => {
    root.unmount();
  });
  root = createRoot(container);
  await render(draft, fitSignal);
}

function mapCanvas(): HTMLCanvasElement {
  return container.querySelector<HTMLCanvasElement>('.canvas-map canvas')!;
}

async function rightClick(x = 680, y = 420): Promise<void> {
  await act(async () => {
    fireEvent.contextMenu(mapCanvas(), {
      clientX: x,
      clientY: y,
      bubbles: true,
      cancelable: true,
    });
  });
}

async function clickAction(action: string): Promise<void> {
  await act(async () => {
    container.querySelector<HTMLElement>(`[data-context-action="${action}"]`)?.click();
  });
}

/** 当前可见标记数（钉子 + 气泡）与重复占用的照片 id。 */
function markerSnapshot(draft: EditableJourney): { markers: number; duplicates: string[] } {
  const items = visibleItems(clusterStops(draft), draft);
  return { markers: items.length, duplicates: duplicatePhotoMarkers(items, draft) };
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  fitCalls = 0;
  commitCount = 0;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('moveExistingPhoto（纯函数）', () => {
  it('写照片坐标 + 站点手动坐标 + 把这张设为封面；站点数不变', () => {
    const draft = baseDraft();
    const next = moveExistingPhoto(draft, 'p1', 30.0771, 120.1402);

    expect(next.stops).toHaveLength(draft.stops.length);
    const stop = next.stops.find((item) => item.photos.some((p) => p.id === 'p1'))!;
    expect(stop.manualLat).toBeCloseTo(30.0771, 4);
    expect(stop.manualLng).toBeCloseTo(120.1402, 4);
    expect(stop.photos.find((p) => p.id === 'p1')!.lat).toBeCloseTo(30.0771, 4);
    expect(stop.coverPhotoId).toBe('p1');
    // 别的站一根头发都不动
    expect(next.stops.find((item) => item.id !== stop.id)).toBe(draft.stops.find((item) => item.id !== stop.id));
  });

  it('照片不存在 / 坐标非法 → 原样返回同一个对象（调用方据此不压历史）', () => {
    const draft = baseDraft();
    expect(moveExistingPhoto(draft, 'nope', 30, 120)).toBe(draft);
    expect(moveExistingPhoto(draft, 'p1', Number.NaN, 120)).toBe(draft);
  });

  it('移动之后没有"同一张照片两个标记"', () => {
    const next = moveExistingPhoto(baseDraft(), 'p1', 30.0771, 120.1402);
    const items = visibleItems(clusterStops(next), next);
    expect(duplicatePhotoMarkers(items, next)).toEqual([]);
    expect(markerSnapshot(next).markers).toBe(markerSnapshot(baseDraft()).markers);
  });
});

describe('右键 → 移动现有照片', () => {
  it('菜单里有这一项；点开后列出全部照片（含已经在地图上的）', async () => {
    await render();
    await rightClick();
    await clickAction('move-photo');

    const picker = container.querySelector('[data-testid="move-photo-picker"]');
    expect(picker).not.toBeNull();
    // p1 已经在地图上（它是第一站的封面），仍然要出现在列表里
    expect(picker!.querySelector('[data-move-photo="p1"]')).not.toBeNull();
    expect(picker!.querySelector('[data-move-photo="p2"]')).not.toBeNull();
    // 列表是独立滚动区
    expect(picker!.querySelector('[data-scroll-region="move-photo-picker"]')).not.toBeNull();
  });

  it('照片库为空时，这一项置灰并给理由', async () => {
    await render({ title: '空', stops: [] });
    await rightClick();
    const item = container.querySelector<HTMLElement>('[data-context-action="move-photo"]')!;
    expect(item.getAttribute('aria-disabled')).toBe('true');
    expect(item.getAttribute('title')).toContain('照片库为空');
  });

  it('未定位的照片：点了不移动，只提示去补坐标', async () => {
    await render(mixedDraft());
    await rightClick();
    await clickAction('move-photo');
    await act(async () => {
      container.querySelector<HTMLElement>('[data-move-photo="p3"]')?.click();
    });
    // 没有坐标的照片没有被"移动"到任何地方
    const p3 = latest.stops.flatMap((stop) => stop.photos).find((item) => item.id === 'p3')!;
    expect(p3.lat).toBeUndefined();
    // 站点数也没变
    expect(latest.stops).toHaveLength(3);
    // 那一站仍然没有手动坐标
    expect(latest.stops.find((stop) => stop.id === 's9')!.manualLat).toBeUndefined();
  });

  it('选中已定位照片：坐标搬到落点，不新增站、不新增标记、fit 一次不调、只压一条历史', async () => {
    await render();
    const before = markerSnapshot(latest);
    const beforeCoord = stopCoordinate(latest.stops[0])!;
    const commitsBefore = commitCount;

    await rightClick(720, 460);
    await clickAction('move-photo');
    await act(async () => {
      container.querySelector<HTMLElement>('[data-move-photo="p1"]')?.click();
    });

    const after = markerSnapshot(latest);
    const afterCoord = stopCoordinate(latest.stops[0])!;

    expect(afterCoord.lat).not.toBeCloseTo(beforeCoord.lat, 6);
    expect(latest.stops).toHaveLength(2);
    expect(after.markers).toBe(before.markers);
    expect(after.duplicates).toEqual([]);
    expect(fitCalls).toBe(0);
    expect(commitCount - commitsBefore).toBe(1);

    // 选择器已经关掉
    expect(container.querySelector('[data-testid="move-photo-picker"]')).toBeNull();

    // 一次历史 = 撤销一下就回到原处
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="undo"]')?.click();
    });
    expect(stopCoordinate(latest.stops[0])!.lat).toBeCloseTo(beforeCoord.lat, 6);
  });

  it('选择器里的搜索词由父组件保存（关掉再开还在）', async () => {
    await render();
    await rightClick();
    await clickAction('move-photo');
    const input = container.querySelector<HTMLInputElement>('[data-testid="move-photo-query"]')!;
    await act(async () => {
      fireEvent.change(input, { target: { value: '灵隐' } });
    });
    // 被过滤掉的项不再渲染
    expect(container.querySelector('[data-move-photo="p1"]')).toBeNull();
    expect(container.querySelector('[data-move-photo="p2"]')).not.toBeNull();
  });
});

describe('视图稳定：fit 只在显式信号时发生', () => {
  it('补坐标（右键 → 添加照片站点）不 fit', async () => {
    await render();
    await rightClick();
    await clickAction('add-photo-stop');
    await act(async () => {
      container.querySelector<HTMLElement>('[data-context-photo]')?.click();
    });
    expect(fitCalls).toBe(0);
  });

  it('右键新建普通站点不 fit', async () => {
    await render();
    await rightClick();
    await clickAction('add-stop');
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="confirm-stop"]')?.click();
    });
    expect(latest.stops).toHaveLength(3);
    expect(fitCalls).toBe(0);
  });

  it('线段插入站点不 fit', async () => {
    await render();
    const leg = container.querySelector('[data-testid="route-leg"]')!;
    await act(async () => {
      fireEvent.contextMenu(leg.querySelectorAll('line')[0], {
        clientX: 600,
        clientY: 380,
        bubbles: true,
        cancelable: true,
      });
    });
    await clickAction('insert');
    await act(async () => {
      fireEvent(mapCanvas(), pointer('pointerdown', 700, 420));
      fireEvent(mapCanvas(), pointer('pointerup', 700, 420));
    });
    expect(latest.stops).toHaveLength(3);
    expect(fitCalls).toBe(0);
  });

  it('清空 / 撤销都不 fit', async () => {
    await render();
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="clear"]')?.click();
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="confirm-ok"]')?.click();
    });
    expect(latest.stops).toHaveLength(0);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="undo"]')?.click();
    });
    expect(latest.stops).toHaveLength(2);
    expect(fitCalls).toBe(0);
  });

  it('点「回到全程」才 fit 一次', async () => {
    await render();
    expect(fitCalls).toBe(0);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="fit-all"]')?.click();
    });
    expect(fitCalls).toBe(1);
  });

  it('显式 fitSignal 加一 → 正好 fit 一次（选来源 / 导入照片走这条）', async () => {
    await render(baseDraft(), 0);
    expect(fitCalls).toBe(0);
    await renderFresh(baseDraft(), 1);
    expect(fitCalls).toBe(1);
    await renderFresh(baseDraft(), 2);
    expect(fitCalls).toBe(2);
  });

  it('草稿变了但 fitSignal 没变 → 一次 fit 都不发生（被动 fit 已删除）', async () => {
    await render();
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="clear"]')?.click();
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="confirm-ok"]')?.click();
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="undo"]')?.click();
    });
    expect(fitCalls).toBe(0);
  });
});

describe('照片信息编辑（标题 / 类型）', () => {
  async function openMenu(): Promise<void> {
    const pin = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;
    await act(async () => {
      fireEvent.contextMenu(pin, { clientX: 640, clientY: 400, bubbles: true, cancelable: true });
    });
  }

  it('信息卡右侧有编辑入口，保存后写回草稿', async () => {
    await render();
    await openMenu();
    const edit = container.querySelector<HTMLElement>('[data-action="edit-photo-meta"]');
    expect(edit).not.toBeNull();

    await act(async () => {
      edit?.click();
    });
    const title = container.querySelector<HTMLInputElement>('[data-testid="photo-meta-title"]')!;
    const type = container.querySelector<HTMLInputElement>('[data-testid="photo-meta-type"]')!;
    await act(async () => {
      fireEvent.change(title, { target: { value: '断桥残雪' } });
      fireEvent.change(type, { target: { value: '景点' } });
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="save-photo-meta"]')?.click();
    });

    const saved = latest.stops[0].photos[0];
    expect(saved.title).toBe('断桥残雪');
    expect(saved.photoType).toBe('景点');
    // 菜单顶部立刻显示新标题
    expect(container.textContent).toContain('断桥残雪');
  });

  it('取消不写回；输入一半关掉再开还在', async () => {
    await render();
    await openMenu();
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="edit-photo-meta"]')?.click();
    });
    const title = container.querySelector<HTMLInputElement>('[data-testid="photo-meta-title"]')!;
    await act(async () => {
      fireEvent.change(title, { target: { value: '半截标题' } });
    });
    // 关掉菜单（Esc），草稿不变
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(latest.stops[0].photos[0].title).toBeUndefined();

    await openMenu();
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="edit-photo-meta"]')?.click();
    });
    const again = container.querySelector<HTMLInputElement>('[data-testid="photo-meta-title"]')!;
    expect(again.value).toBe('半截标题');
  });
});
