// @vitest-environment jsdom
/** 两个入口的**界面一致性**（阶段 22.1 的硬验收项之一）。
 *
 * 不比对样式（浅色/深色本来就不同），只比对**可操作的东西**：
 * 同一组按钮、同一个返回块、同一组尺度开关。差一个就意味着
 * "在一个入口里能做到的事，在另一个入口里做不到"。
 *
 * 差异只允许来自环境：地图 provider、数据源、主题 token、CSP。
 */

import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent } from '@testing-library/react';

import DarkApp from '../theme-dark/App';
import LightApp from '../theme-light/App';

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

/** 一个入口里"能点的东西"的指纹。 */
function controlFingerprint(): {
  actions: string[];
  viewSwitches: string[];
  scopeChoices: string[];
  hasBack: boolean;
  hasSource: boolean;
  hasContextMenuTarget: boolean;
} {
  const attr = (selector: string, name: string): string[] =>
    Array.from(container.querySelectorAll(selector))
      .map((node) => node.getAttribute(name) ?? '')
      .filter((value) => value.length > 0)
      .sort();

  return {
    actions: attr('[data-action]', 'data-action'),
    viewSwitches: attr('[data-view-switch]', 'data-view-switch'),
    scopeChoices: attr('[data-scope-choice]', 'data-scope-choice'),
    hasBack: container.querySelector('[data-testid="workspace-back"]') !== null,
    hasSource: container.querySelector('[data-testid="source-picker-trigger"]') !== null,
    // 地图容器存在才可能右键（两个入口都必须能开地图，只是 provider 不同）
    hasContextMenuTarget: container.querySelector('[data-testid="canvas-map"]') !== null,
  };
}

describe('两个入口的按钮集合一致', () => {
  it('独立入口与嵌入入口暴露同一组操作', async () => {
    await act(async () => {
      root.render(<DarkApp />);
    });
    const dark = controlFingerprint();

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(<LightApp />);
    });
    const light = controlFingerprint();

    expect(light.actions).toEqual(dark.actions);
    expect(light.viewSwitches).toEqual(dark.viewSwitches);
    expect(light.scopeChoices).toEqual(dark.scopeChoices);
    expect(light.hasBack).toBe(dark.hasBack);
    expect(light.hasSource).toBe(dark.hasSource);
    expect(light.hasContextMenuTarget).toBe(dark.hasContextMenuTarget);

    // 这几项是"必须有"的底线，不依赖两边是否一致
    expect(dark.actions).toEqual(
      expect.arrayContaining(['play', 'photo-tray', 'undo', 'redo', 'fit-all']),
    );
    expect(dark.scopeChoices).toEqual(['auto', 'macro', 'micro']);
  });

  it('两个入口的"空白右键菜单"完全一致（含滚动区与移动照片）', async () => {
    /** 在画布上右键，取菜单里的动作、滚动区与置灰理由。 */
    const menuFingerprint = (): {
      actions: Array<string | null>;
      scrollRegions: string[];
      moveReason: string | null;
    } => {
      const canvas = container.querySelector<HTMLCanvasElement>('.canvas-map canvas')!;
      act(() => {
        fireEvent.contextMenu(canvas, {
          clientX: 700,
          clientY: 420,
          bubbles: true,
          cancelable: true,
        });
      });
      const menu = container.querySelector('[data-testid="context-menu"]')!;
      const actions = Array.from(menu.querySelectorAll('[data-context-action]')).map((node) =>
        node.getAttribute('data-context-action'),
      );
      return {
        actions,
        scrollRegions: Array.from(menu.querySelectorAll('[data-scroll-region]')).map(
          (node) => node.getAttribute('data-scroll-region') ?? '',
        ),
        moveReason: menu
          .querySelector('[data-context-action="move-photo"]')
          ?.getAttribute('title') ?? null,
      };
    };

    await act(async () => {
      root.render(<DarkApp />);
    });
    const dark = menuFingerprint();
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(<LightApp />);
    });
    const light = menuFingerprint();

    expect(light.actions).toEqual(dark.actions);
    expect(light.actions).toContain('move-photo');
    expect(light.actions?.[light.actions.length - 1]).toBe('cancel');
    expect(light.scrollRegions).toEqual(dark.scrollRegions);
    expect(light.scrollRegions).toContain('context-menu');
    // 空草稿时两边都给同一个拒绝理由（不是"点了没反应"）
    expect(light.moveReason).toBe(dark.moveReason);
    expect(dark.moveReason).toContain('照片库为空');
  });

  it('两个入口都没有顶部工具条（工具栏类名不该出现在 DOM 里）', async () => {
    await act(async () => {
      root.render(<DarkApp />);
    });
    expect(container.querySelector('.editor-toolbar')).toBeNull();

    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(<LightApp />);
    });
    expect(container.querySelector('.editor-toolbar')).toBeNull();
  });
});
