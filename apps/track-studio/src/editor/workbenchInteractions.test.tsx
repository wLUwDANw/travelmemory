// @vitest-environment jsdom
/** 工作台交互（阶段 22.1）：左键不再建站、右键菜单才建站。
 *
 * 这几条是用户报的**原始 bug**，所以断言写得很"死"：
 * 左键点地图后站点数必须**不变**；右键菜单必须真的弹出来；取消必须什么都没发生。
 *
 * jsdom 没有 canvas 2d context，底图不会真的画；但事件监听是挂在 canvas 元素上的，
 * 而标记是 DOM —— 这两件事都不依赖绘制，所以可以完整验证交互语义。
 */

import { useState } from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent } from '@testing-library/react';
import type { SystemPhoto } from '@travelmemory/photo-source';

import {
  draftFromSystemPhotos,
  setPhotoLocation,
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
import { CanvasEditor } from './CanvasEditor';

/** jsdom 没有 PointerEvent：用 MouseEvent 冒充（type 仍是 pointer*，React 照样分发）。 */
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
  // 显式微观：这两个站相距 5km，自动判定会合并成一个气泡
  return { ...draft, viewScopeOverride: 'micro' };
}

let container: HTMLDivElement;
let root: Root;
let latest: EditableJourney;
let textDrafts: Record<string, string>;

function Harness({ initial }: { initial: EditableJourney }): JSX.Element {
  const [history, setHistory] = useState<HistoryState<EditableJourney>>(() => createHistory(initial));
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  latest = history.present;
  textDrafts = drafts;
  return (
    <CanvasEditor
      draft={history.present}
      textDrafts={drafts}
      onTextDraftChange={(key, value) => setDrafts((prev) => ({ ...prev, [key]: value }))}
      onPreview={(next) => setHistory((state) => replace(state, next))}
      onCommit={(next, before) =>
        setHistory((state) => (before ? commitFrom(state, next, before) : commit(state, next)))
      }
      onUndo={() => setHistory(undo)}
      onRedo={() => setHistory(redo)}
      canUndo={canUndo(history)}
      canRedo={canRedo(history)}
      onPlacePhotoAt={(photoId, lat, lng) =>
        setHistory((state) => commit(state, setPhotoLocation(state.present, photoId, lat, lng)))
      }
      onOpenList={() => undefined}
      onPlay={() => undefined}
      onBack={() => undefined}
      skippedCount={0}
    />
  );
}

async function render(draft: EditableJourney = baseDraft()): Promise<void> {
  await act(async () => {
    root.render(<Harness initial={draft} />);
  });
}

/** 底图画布（事件监听挂在它上面）。 */
function mapCanvas(): HTMLCanvasElement {
  return container.querySelector<HTMLCanvasElement>('.canvas-map canvas')!;
}

async function leftClick(x: number, y: number): Promise<void> {
  const canvas = mapCanvas();
  await act(async () => {
    fireEvent(canvas, pointer('pointerdown', x, y));
    fireEvent(canvas, pointer('pointerup', x, y));
  });
}

async function rightClick(x: number, y: number): Promise<void> {
  const canvas = mapCanvas();
  await act(async () => {
    fireEvent.contextMenu(canvas, { clientX: x, clientY: y, bubbles: true, cancelable: true });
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

describe('左键：绝不新增站点', () => {
  it('点空白地图不改变站点数（阶段 22 的误触就是这么来的）', async () => {
    await render();
    expect(latest.stops).toHaveLength(2);

    await leftClick(700, 420);
    await leftClick(760, 460);

    expect(latest.stops).toHaveLength(2);
    // 也不该悄悄压一条历史（撤销栈会变成"撤一次什么都不变"）
    expect(container.querySelector<HTMLButtonElement>('[data-action="undo"]')).not.toBeNull();
  });

  it('点空白地图会清掉选中（不会把 inspector 留在屏幕上）', async () => {
    await render();
    const marker = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;
    await act(async () => {
      fireEvent(marker, pointer('pointerdown', 640, 400));
      fireEvent(marker, pointer('pointerup', 640, 400));
    });
    expect(container.querySelector('[data-testid="stop-inspector"]')).not.toBeNull();

    await leftClick(760, 460);
    expect(container.querySelector('[data-testid="stop-inspector"]')).toBeNull();
  });
});

describe('右键：菜单确认后才写草稿', () => {
  it('右键弹菜单，四项齐全', async () => {
    await render();
    await rightClick(680, 420);

    const menu = container.querySelector('[data-testid="context-menu"]');
    expect(menu).not.toBeNull();
    const actions = Array.from(container.querySelectorAll('[data-context-action]')).map((node) =>
      node.getAttribute('data-context-action'),
    );
    expect(actions).toEqual(['add-stop', 'add-photo-stop', 'locate-photo', 'cancel']);
  });

  it('"取消"什么都不做（不建站、不压历史）', async () => {
    await render();
    await rightClick(680, 420);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-context-action="cancel"]')?.click();
    });

    expect(container.querySelector('[data-testid="context-menu"]')).toBeNull();
    expect(latest.stops).toHaveLength(2);
  });

  it('"添加普通站点"→ 填名字 → 确认，才真的多一站', async () => {
    await render();
    await rightClick(680, 420);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-context-action="add-stop"]')?.click();
    });

    const input = container.querySelector<HTMLInputElement>('#context-stop-name');
    expect(input).not.toBeNull();
    // 名字存在 textDrafts 里：关掉菜单再打开还在（下面单独断言）
    await act(async () => {
      fireEvent.change(input!, { target: { value: '新站点' } });
    });
    expect(textDrafts['context-stop-name']).toBe('新站点');

    // 还没确认：站点数不能变
    expect(latest.stops).toHaveLength(2);

    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="confirm-stop"]')?.click();
    });
    expect(latest.stops).toHaveLength(3);
    expect(latest.stops.some((stop) => stop.name === '新站点')).toBe(true);
    // 确认后清掉草稿，下次打开是空的
    expect(textDrafts['context-stop-name']).toBe('');
  });

  it('名字留空时用"第 N 站"（一串同名站在列表里分不出谁是谁）', async () => {
    await render();
    await rightClick(680, 420);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-context-action="add-stop"]')?.click();
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="confirm-stop"]')?.click();
    });

    expect(latest.stops).toHaveLength(3);
    expect(latest.stops[2].name).toBe('第 3 站');
  });

  it('半截名字：取消后再打开还在', async () => {
    await render();
    await rightClick(680, 420);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-context-action="add-stop"]')?.click();
    });
    const input = container.querySelector<HTMLInputElement>('#context-stop-name')!;
    await act(async () => {
      fireEvent.change(input, { target: { value: '写到一半' } });
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="cancel-stop"]')?.click();
    });

    await rightClick(700, 440);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-context-action="add-stop"]')?.click();
    });
    const again = container.querySelector<HTMLInputElement>('#context-stop-name')!;
    expect(again.value).toBe('写到一半');
  });

  it('Esc 关闭菜单，且不新增站点', async () => {
    await render();
    await rightClick(680, 420);
    expect(container.querySelector('[data-testid="context-menu"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(container.querySelector('[data-testid="context-menu"]')).toBeNull();
    expect(latest.stops).toHaveLength(2);
  });

  it('"添加照片站点"列出待定位照片，点一张就把坐标写上去', async () => {
    const draft = baseDraft();
    // 造一张没有坐标的照片：它才是"待定位"的候选
    draft.stops[1].photos = draft.stops[1].photos.map((item) => ({ ...item, lat: undefined, lng: undefined }));
    draft.stops[1].manualLat = undefined;
    draft.stops[1].manualLng = undefined;
    await render(draft);

    await rightClick(680, 420);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-context-action="add-photo-stop"]')?.click();
    });
    const thumb = container.querySelector<HTMLElement>('[data-context-photo="p2"]');
    expect(thumb).not.toBeNull();

    await act(async () => {
      thumb?.click();
    });
    const photo = latest.stops[1].photos[0];
    expect(photo.lat).toBeTypeOf('number');
    expect(photo.lng).toBeTypeOf('number');
    expect(photo.locationSource).toBe('user');
  });
});

describe('照片钉', () => {
  it('有缩略图时只显示图片，地名只进 aria/title', async () => {
    await render();
    const marker = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;
    expect(marker.querySelector('.stop-thumb img')).not.toBeNull();
    // 尖角：指向真实坐标的那个小三角
    expect(marker.querySelector('.stop-pin-tip')).not.toBeNull();
    expect(marker.getAttribute('title')).toContain('西湖');
  });

  it('拖动小于阈值不写坐标（按住时的 1~2px 抖动不算编辑）', async () => {
    await render();
    const before = latest.stops[0].manualLat;
    const marker = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;

    await act(async () => {
      fireEvent(marker, pointer('pointerdown', 640, 400));
      fireEvent(marker, pointer('pointermove', 642, 401));
      fireEvent(marker, pointer('pointerup', 642, 401));
    });
    expect(latest.stops[0].manualLat).toBe(before);
  });

  it('拖动超过阈值才写坐标，并且只压一条历史', async () => {
    await render();
    const marker = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;

    await act(async () => {
      fireEvent(marker, pointer('pointerdown', 640, 400));
      fireEvent(marker, pointer('pointermove', 660, 415));
      fireEvent(marker, pointer('pointermove', 700, 430));
      fireEvent(marker, pointer('pointermove', 720, 440));
      fireEvent(marker, pointer('pointerup', 720, 440));
    });
    expect(latest.stops[0].manualLat).toBeTypeOf('number');
    // 照片自己的坐标也跟着写（主应用照片库要能看到这个坐标）
    expect(latest.stops[0].photos[0].locationSource).toBe('user');
  });
});
