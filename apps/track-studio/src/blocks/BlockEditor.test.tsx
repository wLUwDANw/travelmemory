// @vitest-environment jsdom
/** 积木编辑器的交互（阶段 22 重构版 §4 / §6 / §10）。
 *
 * 三条是用户最容易踩的：
 *  1. 长按抬起后插缝 —— 必须只压**一条**历史，且按钮与长按等价；
 *  2. 校验拦住出口 —— 缺轨迹时点"生成视频"不能真的开始生成；
 *  3. 悬浮卡 —— 一张照片时不出现"共 1 张"。
 */

import { useState } from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';
import type { SystemPhoto } from '@travelmemory/photo-source';

import { BlockEditor } from './BlockEditor';
import { setRouteMode } from './model';
import { draftFromSystemPhotos, type EditableJourney } from '../core/editorModel';
import {
  canRedo,
  canUndo,
  commit,
  createHistory,
  redo,
  undo,
  type HistoryState,
} from '../core/editorHistory';
import { gridMapFactory } from '../map/editorMap';
import { INSPECT_DELAY_MS } from './InspectPopover';

function photo(id: string, name: string, day: number, lat?: number, lng?: number): SystemPhoto {
  return {
    id,
    bytes: new ArrayBuffer(0),
    name,
    thumbnailDataUrl: 'data:image/jpeg;base64,AAA',
    takenAt: new Date(Date.UTC(2026, 3, 10 + day, 2)).toISOString(),
    ...(typeof lat === 'number' ? { lat } : {}),
    ...(typeof lng === 'number' ? { lng } : {}),
  };
}

function draft(): EditableJourney {
  return draftFromSystemPhotos([
    photo('p1', '甲地.jpg', 0, 44.6, 81.0),
    photo('p2', '乙地.jpg', 1, 44.4, 81.1),
    photo('p3', '丙地.jpg', 2, 44.2, 80.4),
  ]);
}

let container: HTMLDivElement;
let root: Root;
let latest: EditableJourney;
let commits = 0;
let onPreviewImage = vi.fn();

function Harness({ initial }: { initial: EditableJourney }) {
  const [history, setHistory] = useState<HistoryState<EditableJourney>>(() => createHistory(initial));
  latest = history.present;
  return (
    <BlockEditor
      draft={history.present}
      tone="dark"
      onCommit={(next) => {
        commits += 1;
        setHistory((state) => commit(state, next));
      }}
      onUndo={() => setHistory(undo)}
      onRedo={() => setHistory(redo)}
      canUndo={canUndo(history)}
      canRedo={canRedo(history)}
      onClear={() => setHistory(createHistory({ ...history.present, stops: [] }))}
      onBack={() => undefined}
      backLabel="← 返回"
      onAddPhotos={() => undefined}
      mapFactory={gridMapFactory}
      onPreviewImage={onPreviewImage}
      onGenerateImage={() => undefined}
      onGenerateHtml={() => undefined}
      onPreviewPlay={() => undefined}
      onGeneratePlay={() => undefined}
    />
  );
}

async function render(next: EditableJourney = draft()): Promise<void> {
  await act(async () => {
    root.render(<Harness initial={next} />);
  });
}

function placeBlocks(): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-testid="block-place"]'));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  commits = 0;
  onPreviewImage = vi.fn();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe('积木列表', () => {
  it('三站 → 三块地点 + 两条轨迹，轨迹可选项含六种交通方式', async () => {
    await render();
    expect(placeBlocks()).toHaveLength(3);
    expect(container.querySelectorAll('[data-testid="block-route"]')).toHaveLength(2);
    const select = container.querySelector<HTMLSelectElement>('[data-testid="route-mode"]')!;
    // 六种 + "待补轨迹"
    expect(select.options).toHaveLength(7);
    expect(Array.from(select.options).map((option) => option.textContent)).toEqual([
      '待补轨迹',
      '自驾',
      '公交',
      '大巴',
      '火车',
      '飞机',
      '步行',
    ]);
  });

  it('改某一段交通方式：写到出发站，并且只压一条历史', async () => {
    await render();
    const select = container.querySelector<HTMLSelectElement>('[data-testid="route-mode"]')!;
    const before = commits;
    await act(async () => {
      fireEvent.change(select, { target: { value: 'coach' } });
    });
    expect(latest.stops[0].transportToNext).toBe('coach');
    expect(commits - before).toBe(1);
  });

  it('清空一段 → 显示"待补轨迹"，校验报缺轨迹', async () => {
    await render();
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="clear-route"]')?.click();
    });
    expect(latest.stops[0].transportToNext).toBeNull();
    expect(container.textContent).toContain('待补轨迹');
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="validate"]')?.click();
    });
    expect(container.querySelector('[data-issue-code="missing-transport"]')).not.toBeNull();
  });

  it('删除地点块：少一站，且撤销能回来', async () => {
    await render();
    await act(async () => {
      placeBlocks()[0].querySelector<HTMLElement>('[data-action="remove-block"]')?.click();
    });
    expect(latest.stops).toHaveLength(2);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="undo"]')?.click();
    });
    expect(latest.stops).toHaveLength(3);
  });

  it('改名：输入框回车写回；只压一条历史', async () => {
    await render();
    await act(async () => {
      placeBlocks()[0].querySelector<HTMLElement>('[data-action="rename-block"]')?.click();
    });
    const input = container.querySelector<HTMLInputElement>('[data-testid="block-name-input"]')!;
    const before = commits;
    await act(async () => {
      fireEvent.change(input, { target: { value: '赛里木湖' } });
      fireEvent.submit(input.closest('form')!);
    });
    expect(latest.stops[0].name).toBe('赛里木湖');
    expect(commits - before).toBe(1);
  });
});

describe('调序：只有 ↑ / ↓（拖动已退役）', () => {
  it('页面上不存在拖动痕迹：没有三杠手柄、没有"放这里"缝、没有抬起态', async () => {
    await render();
    expect(container.querySelector('.block-handle')).toBeNull();
    expect(container.querySelector('[data-gap]')).toBeNull();
    expect(container.querySelector('.is-lifting')).toBeNull();
    // 卡片上不该再挂 pointerdown 拖拽（用"按住也不出缝"表达）
    const first = placeBlocks()[0];
    act(() => {
      fireEvent.pointerDown(first, { button: 0, clientX: 40, clientY: 40 });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 360));
    });
    expect(container.querySelector('[data-gap]')).toBeNull();
    expect(container.querySelector('.is-lifting')).toBeNull();
  });

  it('↓ 把第一块下移一位，只压一条历史；↑ 挪回来', async () => {
    await render();
    const before = commits;
    await act(async () => {
      placeBlocks()[0].querySelector<HTMLElement>('[data-action="move-down"]')?.click();
    });
    expect(latest.stops.map((stop) => stop.id)).toEqual(['s2', 's1', 's3']);
    expect(commits - before).toBe(1);

    await act(async () => {
      placeBlocks()[1].querySelector<HTMLElement>('[data-action="move-up"]')?.click();
    });
    expect(latest.stops.map((stop) => stop.id)).toEqual(['s1', 's2', 's3']);
    expect(commits - before).toBe(2);
  });

  it('移动地点块时，它出站的那段轨迹跟着走（轨迹不独立搬家）', async () => {
    const base = draft();
    base.stops[0].transportToNext = 'coach';
    await render(base);

    await act(async () => {
      placeBlocks()[0].querySelector<HTMLElement>('[data-action="move-down"]')?.click();
    });
    const order = latest.stops.map((stop) => stop.id);
    expect(order).toEqual(['s2', 's1', 's3']);
    // 原来挂在 s1 上的"大巴"仍然挂在 s1 上（是它出站那一段）
    expect(latest.stops.find((stop) => stop.id === 's1')!.transportToNext).toBe('coach');
    // 轨迹块数量不变：3 站 → 2 段，没有多也没有少
    expect(container.querySelectorAll('[data-testid="block-route"]')).toHaveLength(2);
  });

  it('↑↓ 的 aria-label 说清"挪哪一块"，首尾对应按钮禁用', async () => {
    await render();
    const blocks = placeBlocks();
    expect(blocks[0].querySelector('[data-action="move-up"]')!.getAttribute('aria-label')).toContain('甲地');
    expect(blocks[0].querySelector<HTMLButtonElement>('[data-action="move-up"]')!.disabled).toBe(true);
    expect(blocks[2].querySelector<HTMLButtonElement>('[data-action="move-down"]')!.disabled).toBe(true);
  });
});

describe('出口校验', () => {
  it('缺轨迹时点"预览效果图"：不调用预览，并把问题列出来', async () => {
    const hollow = setRouteMode(draft(), 's1', null);
    await render(hollow);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="preview-image"]')?.click();
    });
    expect(onPreviewImage).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="block-issues"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="block-error"]')?.textContent).toContain('先修一下问题');
  });

  it('没有阻断问题时放行', async () => {
    await render();
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="preview-image"]')?.click();
    });
    expect(onPreviewImage).toHaveBeenCalledTimes(1);
  });

  it('点问题条目会高亮对应积木', async () => {
    const hollow = setRouteMode(draft(), 's1', null);
    await render(hollow);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="validate"]')?.click();
    });
    const issue = container.querySelector<HTMLElement>('[data-issue-code="missing-transport"]')!;
    await act(async () => {
      issue.click();
    });
    expect(container.querySelector('.block.is-issue')).not.toBeNull();
  });
});

describe('虚拟点', () => {
  it('新建流程：选图标 → 选位置 → 生成虚拟块（无照片、有图标名）', async () => {
    await render();
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="add-virtual"]')?.click();
    });
    expect(container.querySelector('[data-testid="new-virtual"]')).not.toBeNull();

    await act(async () => {
      container.querySelector<HTMLElement>('[data-icon="lodging"]')?.click();
    });
    await act(async () => {
      fireEvent.change(container.querySelector<HTMLInputElement>('[data-testid="new-virtual-note"]')!, {
        target: { value: '今晚住这里' },
      });
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="new-virtual-pick"]')?.click();
    });
    // 小窗出现：手填坐标（不依赖 canvas）
    const input = container.querySelector<HTMLInputElement>('[data-testid="coords-input"]')!;
    await act(async () => {
      fireEvent.change(input, { target: { value: '44.5, 81.05' } });
    });
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="apply-coords"]')?.click();
    });

    const virtual = container.querySelector<HTMLElement>('[data-testid="block-virtual"]')!;
    expect(virtual).not.toBeNull();
    expect(virtual.textContent).toContain('住宿');
    expect(virtual.textContent).toContain('今晚住这里');
    const created = latest.stops.find((stop) => stop.blockKind === 'virtual')!;
    expect(created.photos).toHaveLength(0);
    expect(created.manualLat).toBe(44.5);
  });

  it('图标按钮带 aria-label 与 tooltip（无字胶囊也能读）', async () => {
    await render();
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="add-virtual"]')?.click();
    });
    const button = container.querySelector<HTMLElement>('[data-icon="fuel"]')!;
    expect(button.getAttribute('aria-label')).toContain('加油');
    expect(button.getAttribute('aria-label')).toContain('加油站');
  });
});

describe('悬浮信息卡', () => {
  it('一张照片的地点：卡片只有标题与坐标，没有"共 1 张"', async () => {
    vi.useFakeTimers();
    await render();
    const card = placeBlocks()[0];
    act(() => {
      fireEvent.pointerEnter(card);
      vi.advanceTimersByTime(INSPECT_DELAY_MS + 10);
    });
    const popover = container.querySelector('[data-testid="block-inspect"]')!;
    expect(popover).not.toBeNull();
    expect(popover.textContent).toContain('甲地');
    expect(popover.textContent).not.toContain('共 1 张');
    expect(popover.querySelector('.inspect-detail')?.textContent).toContain('44.6000');
  });

  it('轨迹条：标题是交通方式，副标题 A → B，不出现时长', async () => {
    vi.useFakeTimers();
    await render();
    act(() => {
      fireEvent.pointerEnter(container.querySelector('[data-testid="block-route"]')!);
      vi.advanceTimersByTime(INSPECT_DELAY_MS + 10);
    });
    const popover = container.querySelector('[data-testid="block-inspect"]')!;
    expect(popover.textContent).toContain('自驾');
    expect(popover.textContent).toContain('甲地 → 乙地');
    expect(popover.textContent).not.toContain('分钟');
  });
});
