// @vitest-environment jsdom
/** 两个入口的**结构一致性**（阶段 22 重构版）。
 *
 * 重构版把主编辑地图去掉了，所以比对的东西也跟着变：不再比"画布上的按钮"，
 * 而是比**积木编辑器暴露的操作集合**与**出口按钮**。
 *
 * 差异仍然只允许来自环境：地图 provider（选点小窗的底图）、数据源、主题 token、CSP。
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
  hasBack: boolean;
  hasSource: boolean;
  hasBlockEditor: boolean;
  hasMainMap: boolean;
  exportActions: string[];
  emptyState: boolean;
} {
  const attr = (selector: string, name: string): string[] =>
    Array.from(container.querySelectorAll(selector))
      .map((node) => node.getAttribute(name) ?? '')
      .filter((value) => value.length > 0)
      .sort();

  return {
    actions: attr('[data-action]', 'data-action'),
    hasBack: container.querySelector('[data-testid="workspace-back"]') !== null,
    hasSource: container.querySelector('[data-testid="source-picker-trigger"]') !== null,
    hasBlockEditor: container.querySelector('[data-testid="block-editor"]') !== null,
    // 主编辑地图必须**不在**：地图只出现在选点小窗里
    hasMainMap:
      container.querySelector('.canvas-editor') !== null ||
      container.querySelector('[data-testid="canvas-map"]') !== null,
    exportActions: attr('[data-action^="preview-"], [data-action^="generate-"]', 'data-action'),
    emptyState: container.querySelector('[data-testid="block-empty"]') !== null,
  };
}

async function renderApp(App: () => JSX.Element): Promise<void> {
  await act(async () => {
    root.unmount();
  });
  root = createRoot(container);
  await act(async () => {
    root.render(<App />);
  });
}

describe('两个入口的积木编辑器一致', () => {
  it('独立入口与嵌入入口暴露同一组操作，且都没有主编辑地图', async () => {
    await renderApp(DarkApp);
    const dark = controlFingerprint();

    await renderApp(LightApp);
    const light = controlFingerprint();

    expect(dark.hasBlockEditor).toBe(true);
    expect(light.hasBlockEditor).toBe(true);
    // 主编辑地图在两边都不该出现
    expect(dark.hasMainMap).toBe(false);
    expect(light.hasMainMap).toBe(false);
    // 重构版 4.0：入口只有「＋照片」「＋虚拟点」，不再有「加地点」
    expect(container.querySelector('[data-action="add-place"]')).toBeNull();
    // 重构版 3.0：照片托盘整体退役，两边都不许再有入口
    expect(container.querySelector('[data-action="photo-tray"]')).toBeNull();
    expect(container.querySelector('.photo-tray')).toBeNull();

    expect(light.actions).toEqual(dark.actions);
    expect(light.hasBack).toBe(dark.hasBack);
    expect(light.hasSource).toBe(dark.hasSource);
    expect(light.emptyState).toBe(dark.emptyState);
    expect(light.exportActions).toEqual(dark.exportActions);

    // 底线：这几类操作必须在（少一个就意味着某个入口缺能力）
    expect(dark.actions).toEqual(
      expect.arrayContaining(['undo', 'redo', 'clear', 'add-photos', 'add-virtual', 'validate']),
    );
    // 五个出口的顺序固定（§4.1）
    expect(dark.exportActions).toEqual([
      'generate-html',
      'generate-image',
      'generate-play',
      'preview-image',
      'preview-play',
    ]);
  });

  it('两个入口的校验结果一致（空草稿：没有问题）', async () => {
    await renderApp(DarkApp);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="validate"]')?.click();
    });
    const darkIssues = container.querySelector('[data-testid="block-issues"]')?.textContent ?? '';

    await renderApp(LightApp);
    await act(async () => {
      container.querySelector<HTMLElement>('[data-action="validate"]')?.click();
    });
    const lightIssues = container.querySelector('[data-testid="block-issues"]')?.textContent ?? '';

    expect(darkIssues).toContain('没有发现问题');
    expect(lightIssues).toContain('没有发现问题');
  });

  it('两个入口都没有画布 / 右键画布菜单', async () => {
    for (const App of [DarkApp, LightApp]) {
      await renderApp(App);
      expect(container.querySelector('canvas')).toBeNull();
      fireEvent.contextMenu(container.querySelector('[data-testid="block-editor"]')!);
      expect(container.querySelector('[data-testid="context-menu"]')).toBeNull();
    }
  });
});
