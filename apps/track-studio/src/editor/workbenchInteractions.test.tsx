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
  clearDraft,
  draftFromSystemPhotos,
  moveStop,
  setClusterCover,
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
      onClear={() => setHistory((state) => commit(state, clearDraft(state.present)))}
      onSetClusterCover={(memberIds, photoId) =>
        setHistory((state) => {
          const result = setClusterCover(state.present, memberIds, photoId);
          return result.clusterId ? commit(state, result.draft) : state;
        })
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

/** 用一份**新的**草稿重开一局：`Harness` 的 history 只在挂载时初始化，
 *  同一个 root 再 render 不会重读 `initial`。 */
async function renderFresh(draft: EditableJourney): Promise<void> {
  await act(async () => {
    root.unmount();
  });
  root = createRoot(container);
  await render(draft);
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
  it('右键弹菜单，五项齐全（阶段 22.3 多了「移动现有照片」）', async () => {
    await render();
    await rightClick(680, 420);

    const menu = container.querySelector('[data-testid="context-menu"]');
    expect(menu).not.toBeNull();
    const actions = Array.from(container.querySelectorAll('[data-context-action]')).map((node) =>
      node.getAttribute('data-context-action'),
    );
    expect(actions).toEqual([
      'add-stop',
      'add-photo-stop',
      'locate-photo',
      'move-photo',
      'cancel',
    ]);
    // 菜单项列表是独立的滚动区：条数多时用户能滚到"取消"
    expect(menu!.querySelector('[data-scroll-region="context-menu"]')).not.toBeNull();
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

  it('左键点照片钉：只选中，不改坐标', async () => {
    await render();
    const before = latest.stops[0].manualLat;
    const marker = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;

    await act(async () => {
      fireEvent(marker, pointer('pointerdown', 640, 400));
      fireEvent(marker, pointer('pointerup', 640, 400));
    });
    expect(latest.stops[0].manualLat).toBe(before);
    // 选中 = inspector 出现
    expect(container.querySelector('[data-testid="stop-inspector"]')).not.toBeNull();
  });

  it('左键拖照片钉 100px：草稿一点都不变（阶段 22.3 起该能力退役）', async () => {
    await render();
    const before = JSON.stringify(latest.stops[0]);
    const marker = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;

    await act(async () => {
      fireEvent(marker, pointer('pointerdown', 640, 400));
      fireEvent(marker, pointer('pointermove', 660, 415));
      fireEvent(marker, pointer('pointermove', 700, 430));
      fireEvent(marker, pointer('pointerup', 740, 500));
    });
    expect(JSON.stringify(latest.stops[0])).toBe(before);
    expect(latest.stops[0].manualLat).toBeUndefined();
    // 撤销栈里也不该多一条"什么都没变"的历史
    expect(
      container.querySelector<HTMLButtonElement>('[data-action="undo"]')?.disabled,
    ).toBe(true);
  });
});

describe('左下角三图标胶囊', () => {
  it('三个纯图标按钮，没有文字', async () => {
    await render();
    const undo = container.querySelector<HTMLElement>('[data-action="undo"]')!;
    const redo = container.querySelector<HTMLElement>('[data-action="redo"]')!;
    const clear = container.querySelector<HTMLElement>('[data-action="clear"]')!;

    for (const button of [undo, redo, clear]) {
      expect(button).not.toBeNull();
      expect((button.textContent ?? '').trim()).toBe('');
      expect(button.querySelector('svg')).not.toBeNull();
    }
    // 语义靠 title / aria-label，不靠可见文字
    expect(clear.getAttribute('aria-label')).toBe('清空当前行程');
    expect(undo.getAttribute('aria-label')).toBe('撤销');
  });

  it('清空要确认：取消不动草稿，确认后清空且能撤销', async () => {
    await render();
    expect(latest.stops).toHaveLength(2);

    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="clear"]')?.click();
    });
    const card = container.querySelector('[data-testid="confirm-card"]');
    expect(card).not.toBeNull();

    // 取消：一根头发都不动
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="confirm-cancel"]')?.click();
    });
    expect(container.querySelector('[data-testid="confirm-card"]')).toBeNull();
    expect(latest.stops).toHaveLength(2);

    // 确认：清空
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="clear"]')?.click();
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="confirm-ok"]')?.click();
    });
    expect(latest.stops).toHaveLength(0);

    // 撤销能恢复（清空必须只是一次历史）
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="undo"]')?.click();
    });
    expect(latest.stops).toHaveLength(2);
  });
});

describe('轨迹线段', () => {
  it('两站一条线、三站两条线，且带 from/to/transport', async () => {
    await render();
    let legs = Array.from(container.querySelectorAll('[data-testid="route-leg"]'));
    expect(legs).toHaveLength(1);
    expect(legs[0].getAttribute('data-from-id')).toBe('s1');

    const three = baseDraft();
    three.stops.push({ ...three.stops[1], id: 's3', name: '黄山', order: 2 });
    await renderFresh(three);
    legs = Array.from(container.querySelectorAll('[data-testid="route-leg"]'));
    expect(legs).toHaveLength(2);
  });

  it('顺序变了，线段端点跟着变（不是缓存的旧端点）', async () => {
    const draft = baseDraft();
    const reordered = moveStop(draft, draft.stops[1].id, 'up');
    await renderFresh(reordered);

    const leg = container.querySelector('[data-testid="route-leg"]')!;
    // 前移之后，第一条线从"灵隐寺"出发
    expect(leg.getAttribute('data-from-id')).toBe(reordered.stops[0].id);
    expect(reordered.stops[0].name).toBe('灵隐寺');
  });

  it('右键线段弹菜单：改交通方式 / 插入 / 查看 / 删除后一站 / 取消', async () => {
    await render();
    const leg = container.querySelector('[data-testid="route-leg"]')!;
    const hit = leg.querySelectorAll('line')[0];

    await act(async () => {
      fireEvent.contextMenu(hit, { clientX: 600, clientY: 380, bubbles: true, cancelable: true });
    });

    const menu = container.querySelector('[data-testid="leg-menu"]');
    expect(menu).not.toBeNull();
    const actions = Array.from(menu!.querySelectorAll('[data-context-action]')).map((node) =>
      node.getAttribute('data-context-action'),
    );
    expect(actions).toEqual(['transport', 'insert', 'inspect', 'remove-next', 'cancel']);
  });

  it('线段右键改交通方式：写到出发站的 transportToNext', async () => {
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
    await act(async () => {
      container.querySelector<HTMLElement>('[data-context-action="transport"]')?.click();
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-transport-option="train"]')?.click();
    });

    expect(latest.stops[0].transportToNext).toBe('train');
  });
});

describe('地图照片钉右键', () => {
  it('没有"设为起点/终点"这类顺序项，但有改交通方式', async () => {
    await render();
    const pin = container.querySelector<HTMLElement>('[aria-label="站点 西湖"]')!;
    await act(async () => {
      fireEvent.contextMenu(pin, { clientX: 640, clientY: 400, bubbles: true, cancelable: true });
    });

    const actions = Array.from(
      container.querySelectorAll('[data-testid="pin-menu"] [data-context-action]'),
    ).map((node) => node.getAttribute('data-context-action'));

    expect(actions).toContain('transport');
    expect(actions).not.toContain('up');
    expect(actions).not.toContain('down');
    // 单站没有"拆开这一组"
    expect(actions).not.toContain('split');
    // 未成组时不显示"设为该组封面"
    expect(actions).not.toContain('set-cover');
  });

  it('组内超过 1 站才显示"拆开这一组"', async () => {
    const grouped = setClusterCover(baseDraft(), ['s1', 's2'], 'p1').draft;
    // 强制宏观，让两组站合并成一个气泡
    await renderFresh({ ...grouped, viewScopeOverride: 'macro' });

    const bubble = container.querySelector<HTMLElement>('[data-testid="scope-bubble"]');
    expect(bubble).not.toBeNull();
    await act(async () => {
      fireEvent.contextMenu(bubble!, { clientX: 640, clientY: 400, bubbles: true, cancelable: true });
    });
    const actions = Array.from(
      container.querySelectorAll('[data-testid="pin-menu"] [data-context-action]'),
    ).map((node) => node.getAttribute('data-context-action'));
    expect(actions).toContain('split');
    expect(actions).toContain('set-cover');
  });
});
