// @vitest-environment jsdom
/** 列表编辑器的组件测试（阶段 18 / W18-2）。
 *
 * 测的是"编辑 → 模型"这条链路：组件自己不存数据，改动全部走 `onChange(next)`，
 * 所以测试用一个带 state 的外壳接住它，再把 `draftToTrailPhotos` 的输出拿来断言。
 * 这正是"改一行，播放器的输入就变了"的最小证明。
 */

import { useState } from 'react';
import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';
import type { SystemPhoto } from '@travelmemory/photo-source';

import {
  draftFromSystemPhotos,
  draftToTrailPhotos,
  type EditableJourney,
} from '../core/editorModel';
import { ListEditor } from './ListEditor';

function photo(over: Partial<SystemPhoto> & { id: string; name: string }): SystemPhoto {
  return {
    bytes: new ArrayBuffer(0),
    thumbnailDataUrl: 'data:image/jpeg;base64,AAA',
    ...over,
  };
}

function baseDraft(): EditableJourney {
  return draftFromSystemPhotos([
    photo({ id: 'p1', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
    photo({ id: 'p2', name: '灵隐寺.jpg', takenAt: '2026-04-18T05:00:00.000Z', lat: 30.24, lng: 120.1 }),
    photo({ id: 'p3', name: '乌镇.jpg', takenAt: '2026-04-19T02:00:00.000Z', lat: 30.74, lng: 120.49 }),
  ]);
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
  const [draft, setDraft] = useState(initial);
  latest = draft;
  return (
    <ListEditor
      draft={draft}
      onChange={setDraft}
      scopeChoice={scopeChoice}
      onScopeChoiceChange={onScopeChoiceChange}
      onOpenCanvas={() => undefined}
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

function rows(): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('.editor-row'));
}

describe('ListEditor —— 编辑即模型', () => {
  it('改名（失焦提交）后，播放器拿到的地点名跟着变', async () => {
    await render();
    const input = rows()[0].querySelector<HTMLInputElement>('.editor-name')!;
    expect(input.value).toBe('西湖');

    await act(async () => {
      fireEvent.change(input, { target: { value: '断桥' } });
    });
    await act(async () => {
      fireEvent.blur(input);
    });

    expect(latest.stops[0].name).toBe('断桥');
    expect(draftToTrailPhotos(latest)[0].placeName).toBe('断桥');
  });

  it('逐字符输入不会产生多条历史（改名只在失焦时提交）', async () => {
    await render();
    const input = rows()[0].querySelector<HTMLInputElement>('.editor-name')!;
    await act(async () => {
      fireEvent.change(input, { target: { value: '断' } });
    });
    // 还在输入中：模型不该变
    expect(latest.stops[0].name).toBe('西湖');
  });

  it('改交通方式后，离站那一段的 transportToNext 跟着变', async () => {
    await render();
    const select = rows()[0].querySelector<HTMLSelectElement>('select')!;
    await act(async () => {
      fireEvent.change(select, { target: { value: 'flight' } });
    });
    expect(latest.stops[0].transportToNext).toBe('flight');
    const photos = draftToTrailPhotos(latest);
    // 第一站只有一张照片 → 它就是"离站那一段"
    expect(photos[0].transportToNext).toBe('flight');
  });

  it('↑ / ↓ 按钮改变当天顺序，模型与轨迹顺序都变', async () => {
    await render();
    const down = rows()[0].querySelector<HTMLButtonElement>('button[aria-label*="下移"]')!;
    await act(async () => {
      down.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(latest.stops.slice(0, 2).map((stop) => stop.name)).toEqual(['灵隐寺', '西湖']);
    expect(draftToTrailPhotos(latest).slice(0, 2).map((item) => item.id)).toEqual(['p2', 'p1']);
  });

  it('拖动整行到同一天的另一行 → 顺序改变', async () => {
    await render();
    const list = rows();
    await act(async () => {
      list[0].dispatchEvent(new Event('dragstart', { bubbles: true }));
    });
    await act(async () => {
      list[1].dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
    });
    expect(latest.stops.slice(0, 2).map((stop) => stop.name)).toEqual(['灵隐寺', '西湖']);
  });

  it('删除站点后，模型里少一站', async () => {
    await render();
    const remove = rows()[2].querySelector<HTMLButtonElement>('button[aria-label^="删除 "]')!;
    await act(async () => {
      remove.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(latest.stops).toHaveLength(2);
    expect(latest.stops.map((stop) => stop.name)).not.toContain('乌镇');
  });

  it('按天分组：两个日期 → 两个分组标题', async () => {
    await render();
    const titles = Array.from(container.querySelectorAll('.editor-day-title')).map(
      (node) => node.textContent ?? '',
    );
    expect(titles).toHaveLength(2);
    expect(titles[0]).toContain('2026-04-18');
    expect(titles[1]).toContain('2026-04-19');
  });

  it('键盘可达：所有交互控件都能被 Tab 到（没有 tabIndex=-1）', async () => {
    await render();
    const controls = Array.from(
      container.querySelectorAll<HTMLElement>('button, input, select'),
    );
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) {
      expect(control.tabIndex).toBeGreaterThanOrEqual(0);
      expect(control.hasAttribute('disabled')).toBe(control.matches(':disabled'));
    }
  });
});

describe('ListEditor —— 双尺度（阶段 21）', () => {
  it('宏观下每行标"并入：X（N 站）"，但站点行一个都不少', async () => {
    await render();
    // 三站跨城（杭州 → 乌镇）→ 自动判宏观，其中两站在 20km 内会被合组
    expect(container.querySelectorAll('.editor-row').length).toBe(latest.stops.length);
    expect(container.textContent).toContain('并入：');
    expect(container.textContent).toContain('站）');
  });

  it('微观下没有合并标签', async () => {
    await render({ ...baseDraft(), viewScopeOverride: 'micro' });
    expect(container.textContent).not.toContain('并入：');
  });

  it('尺度按钮：传了回调才显示，点击把选择交给父组件', async () => {
    const onScopeChoiceChange = vi.fn();
    await render(baseDraft(), { scopeChoice: 'auto', onScopeChoiceChange });

    const buttons = Array.from(container.querySelectorAll<HTMLElement>('[data-scope-choice]'));
    expect(buttons.map((b) => b.dataset.scopeChoice)).toEqual(['auto', 'macro', 'micro']);

    await act(async () => {
      fireEvent.click(buttons[1]);
    });
    expect(onScopeChoiceChange).toHaveBeenCalledWith('macro');
    // 组件不改草稿
    expect(latest.viewScopeOverride).toBeUndefined();
  });

  it('没传回调时不存在尺度按钮', async () => {
    await render();
    expect(container.querySelector('[data-scope-choice]')).toBeNull();
  });
});
