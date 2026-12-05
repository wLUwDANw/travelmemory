// @vitest-environment jsdom
/** 小窗选点（阶段 22 重构版 2.0 §5 / §7）。
 *
 * 用户报的是"独立端口补坐标找不到在哪加，只有一格一格，没轮廓"。
 * 根因是上一版在这个小窗里强制 `outline: false`。这里用假地图工厂把
 * **传下去的选项**钉住：轮廓必须开着，否则用户没有参照物。
 */

import { act } from 'react-dom/test-utils';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent } from '@testing-library/react';

import { CoordsPicker } from './CoordsPicker';
import type { EditorMapController, MapFactory } from '../map/types';

let container: HTMLDivElement;
let root: Root;
let capturedOptions: Record<string, unknown> | null = null;
let clickHandler: ((lng: number, lat: number) => void) | null = null;

/** 假控制器：只实现 CoordsPicker 用到的那几个方法。 */
const fakeFactory: MapFactory = (_host, options) => {
  capturedOptions = options as unknown as Record<string, unknown>;
  const controller = {
    kind: 'grid',
    fallback: false,
    getView: () => ({ lng: 0, lat: 0, zoom: 10 }),
    setCenter: () => undefined,
    setZoom: () => undefined,
    fit: () => undefined,
    toScreen: () => ({ x: 0, y: 0 }),
    fromScreen: () => ({ lat: 0, lng: 0 }),
    setInteractive: () => undefined,
    onClick: (handler: (lng: number, lat: number) => void) => {
      clickHandler = handler;
    },
    onContextMenu: () => undefined,
    onViewChange: () => undefined,
    isOutlineReady: () => true,
    calibrate: () => ({ ox: 0, oy: 0, cx: 0, cy: 0, scaleX: 1, scaleY: 1 }),
    destroy: () => undefined,
  } as unknown as EditorMapController;
  return controller;
};

function render(overrides: Partial<React.ComponentProps<typeof CoordsPicker>> = {}): void {
  act(() => {
    root.render(
      <CoordsPicker
        open
        title="给「赛里木湖」补坐标"
        initial={null}
        mapFactory={fakeFactory}
        onPick={() => undefined}
        onCancel={() => undefined}
        {...overrides}
      />,
    );
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  capturedOptions = null;
  clickHandler = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('CoordsPicker', () => {
  it('小窗总是开着轮廓（outline: true）——这是"有参照"的前提', () => {
    render();
    expect(capturedOptions).not.toBeNull();
    expect(capturedOptions!.outline).toBe(true);
    expect(capturedOptions!.interactive).toBe(true);
    // 有初始坐标时居中到那一块
    act(() => root.unmount());
    root = createRoot(container);
    render({ initial: { lat: 44.6, lng: 81.0 } });
    expect((capturedOptions!.center as { lat: number }).lat).toBeCloseTo(44.6, 3);
  });

  it('标题带块名，用户一眼知道在改哪一块', () => {
    render();
    expect(container.textContent).toContain('给「赛里木湖」补坐标');
  });

  it('点地图 → onPick 收到 WGS84 坐标', () => {
    const onPick = vi.fn();
    render({ onPick });
    expect(clickHandler).not.toBeNull();
    act(() => clickHandler!(120.15, 30.25));
    expect(onPick).toHaveBeenCalledWith(30.25, 120.15);
  });

  it('手填兜底：合法坐标直接用，非法坐标给提示且不提交', () => {
    const onPick = vi.fn();
    render({ onPick });
    const input = container.querySelector<HTMLInputElement>('[data-testid="coords-input"]')!;
    act(() => {
      fireEvent.change(input, { target: { value: '不是数字' } });
    });
    act(() => {
      container.querySelector<HTMLElement>('[data-action="apply-coords"]')!.click();
    });
    expect(onPick).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="coords-error"]')).not.toBeNull();

    act(() => {
      fireEvent.change(input, { target: { value: '30.25, 120.15' } });
    });
    act(() => {
      container.querySelector<HTMLElement>('[data-action="apply-coords"]')!.click();
    });
    expect(onPick).toHaveBeenCalledWith(30.25, 120.15);
  });

  it('越界坐标被拒绝（纬度 91）', () => {
    const onPick = vi.fn();
    render({ onPick });
    const input = container.querySelector<HTMLInputElement>('[data-testid="coords-input"]')!;
    act(() => {
      fireEvent.change(input, { target: { value: '91, 120' } });
    });
    act(() => {
      container.querySelector<HTMLElement>('[data-action="apply-coords"]')!.click();
    });
    expect(onPick).not.toHaveBeenCalled();
  });
});
