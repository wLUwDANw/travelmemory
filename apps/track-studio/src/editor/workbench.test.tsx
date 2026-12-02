// @vitest-environment jsdom
/** 工作台浮层组件的测试（阶段 22）：来源选择器 + 照片托盘。
 *
 * 这两个组件的共同点是"**所有照片/来源都在一个浮块里**"：
 * - 来源选择器把"换一份旅程"从一个首页变成一个随时可做的动作；
 * - 照片托盘把"没坐标的照片"摆到台面上（阶段 20 的缺口：它们根本不显示）。
 *
 * 测的重点是**可发现性**：用户能不能一眼看出"这张照片还没定位""现在用的是哪个来源"。
 */

import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';

import { draftFromSystemPhotos } from '../core/editorModel';
import type { SystemPhoto } from '@travelmemory/photo-source';
import { PhotoTray, trayPhotos } from './PhotoTray';
import { SourcePicker, type SourceGroup } from './SourcePicker';

function photo(over: Partial<SystemPhoto> & { id: string; name: string }): SystemPhoto {
  return {
    bytes: new ArrayBuffer(0),
    thumbnailDataUrl: 'data:image/jpeg;base64,AAA',
    ...over,
  };
}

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

describe('SourcePicker', () => {
  const GROUPS: SourceGroup[] = [
    {
      title: '演示案例',
      items: [
        { id: 'demo:a', label: '江南水乡', hint: '上海 · 杭州' },
        { id: 'demo:b', label: '青甘大环线', hint: '西宁 · 敦煌' },
      ],
    },
    { title: '本机', items: [{ id: 'new:local', label: '从本机照片新建' }] },
  ];

  async function renderPicker(overrides: Record<string, unknown> = {}): Promise<void> {
    await act(async () => {
      root.render(
        <SourcePicker
          currentLabel="江南水乡"
          groups={GROUPS}
          open={false}
          onOpenChange={() => undefined}
          onPick={() => undefined}
          {...overrides}
        />,
      );
    });
  }

  it('收起时只显示当前来源（不占地方）', async () => {
    await renderPicker();
    expect(container.textContent).toContain('江南水乡');
    expect(container.querySelector('[data-testid="source-picker-panel"]')).toBeNull();
  });

  it('展开后按组列出，点一项回到父组件', async () => {
    const onPick = vi.fn();
    await renderPicker({ open: true, onPick });

    expect(container.querySelector('[data-testid="source-picker-panel"]')).not.toBeNull();
    expect(container.textContent).toContain('演示案例');
    expect(container.textContent).toContain('青甘大环线');

    const item = container.querySelector<HTMLElement>('[data-source-id="demo:b"]');
    await act(async () => {
      fireEvent.click(item!);
    });
    expect(onPick).toHaveBeenCalledWith('demo:b');
  });

  it('搜索词过滤（受控：词由父组件传进来，组件自己不存）', async () => {
    await renderPicker({ open: true, query: '青甘' });

    expect(container.querySelector('[data-source-id="demo:b"]')).not.toBeNull();
    expect(container.querySelector('[data-source-id="demo:a"]')).toBeNull();
    // 整组都没命中时，组标题也不该留着
    expect(container.textContent).not.toContain('从本机照片新建');
  });

  it('没有命中时给一句人话，而不是一片空白', async () => {
    await renderPicker({ open: true, query: '不存在的行程' });
    expect(container.textContent).toContain('没有匹配的来源');
  });
});

describe('PhotoTray', () => {
  const draft = draftFromSystemPhotos([
    photo({ id: 'p1', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
    photo({ id: 'p2', name: '无定位.jpg', takenAt: '2026-04-18T05:00:00.000Z' }),
  ]);

  it('trayPhotos：没坐标的照片也会列出来（阶段 20 的缺口）', () => {
    const list = trayPhotos(draft);
    expect(list.map((item) => item.id)).toEqual(['p1', 'p2']);
    expect(list.find((item) => item.id === 'p1')?.placed).toBe(true);
    expect(list.find((item) => item.id === 'p2')?.placed).toBe(false);
  });

  it('未定位照片标「待定位」，点一下进入补坐标状态（不是选中）', async () => {
    const onLocate = vi.fn();
    const onSelect = vi.fn();
    await act(async () => {
      root.render(
        <PhotoTray
          draft={draft}
          selectedPhotoId={null}
          placingPhotoId={null}
          onSelect={onSelect}
          onLocate={onLocate}
        />,
      );
    });

    expect(container.textContent).toContain('待定位');
    const pending = container.querySelector<HTMLElement>('[data-photo-id="p2"]');
    await act(async () => {
      fireEvent.click(pending!);
    });
    expect(onLocate).toHaveBeenCalledWith('p2');
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('已定位照片：点击是选中（高亮），不进补坐标', async () => {
    const onLocate = vi.fn();
    const onSelect = vi.fn();
    await act(async () => {
      root.render(
        <PhotoTray
          draft={draft}
          selectedPhotoId={null}
          placingPhotoId={null}
          onSelect={onSelect}
          onLocate={onLocate}
        />,
      );
    });

    const placed = container.querySelector<HTMLElement>('[data-photo-id="p1"]');
    await act(async () => {
      fireEvent.click(placed!);
    });
    expect(onSelect).toHaveBeenCalledWith('p1');
    expect(onLocate).not.toHaveBeenCalled();
  });

  it('正在补坐标的那张有独立标记（用户回头能确认改的是哪张）', async () => {
    await act(async () => {
      root.render(
        <PhotoTray
          draft={draft}
          selectedPhotoId={null}
          placingPhotoId="p2"
          onSelect={() => undefined}
          onLocate={() => undefined}
        />,
      );
    });
    const tile = container.querySelector('[data-photo-id="p2"]');
    expect(tile?.className).toContain('is-placing');
  });

  it('没有照片时给"加照片"的出口，而不是空白抽屉', async () => {
    const onAddPhotos = vi.fn();
    await act(async () => {
      root.render(
        <PhotoTray
          draft={{ title: '空', stops: [] }}
          selectedPhotoId={null}
          placingPhotoId={null}
          onSelect={() => undefined}
          onLocate={() => undefined}
          onAddPhotos={onAddPhotos}
        />,
      );
    });
    expect(container.textContent).toContain('还没有照片');
    await act(async () => {
      fireEvent.click(container.querySelector('button')!);
    });
    expect(onAddPhotos).toHaveBeenCalledTimes(1);
  });
});
