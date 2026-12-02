// @vitest-environment jsdom
/** 格网控制器的**视图行为**（阶段 22.1）。
 *
 * 三条都是用户能直接看到的：
 *  1. 拖动过程中路线/钉子必须跟着走（不是松手才更新）；
 *  2. `toScreen` 与拖动位移**逐像素一致**（否则钉子会追不上手指）；
 *  3. 地图中间不再有那个"靶心"十字。
 *
 * 前两条只能在这一层测：组件里叠的是 DOM，真正的位移由控制器决定。
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createGridMap, type GridMapController } from './gridMap';
import type { MapView } from './types';

function pointer(
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  clientX: number,
  clientY: number,
): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
}

let host: HTMLDivElement;
let controller: GridMapController;

beforeEach(() => {
  host = document.createElement('div');
  // jsdom 的 rect 恒为 0：给一个真实尺寸，投影才有意义
  host.getBoundingClientRect = () =>
    ({ width: 800, height: 600, left: 0, top: 0, right: 800, bottom: 600, x: 0, y: 0 }) as DOMRect;
  document.body.appendChild(host);
});

afterEach(() => {
  controller?.destroy();
  host.remove();
});

function build(): MapView[] {
  const events: MapView[] = [];
  controller = createGridMap(host, {
    center: { lng: 120, lat: 30 },
    zoom: 10,
    coordinateSystem: 'wgs84',
    interactive: true,
    paintGrid: true,
    // 关掉省界：它会走异步加载，在 jsdom 里只会多一条噪音
    outline: false,
    onViewChange: (view) => events.push(view),
  });
  return events;
}

describe('拖动时视图连续更新', () => {
  it('每一次 pointermove 都发 view-change（不是只在松手时）', () => {
    const events = build();
    const canvas = host.querySelector('canvas')!;
    events.length = 0;

    canvas.dispatchEvent(pointer('pointerdown', 400, 300));
    canvas.dispatchEvent(pointer('pointermove', 350, 300));
    canvas.dispatchEvent(pointer('pointermove', 300, 300));
    // 还没松手
    expect(events.length).toBeGreaterThanOrEqual(2);
    // 松手不该是"唯一一次"
    canvas.dispatchEvent(pointer('pointerup', 300, 300));
    expect(events.length).toBeGreaterThanOrEqual(2);
  });

  it('toScreen 跟着中心平移：拖 100px，同一点的屏幕位置也右移 100px', () => {
    build();
    const canvas = host.querySelector('canvas')!;
    const before = controller.toScreen(120, 30);

    canvas.dispatchEvent(pointer('pointerdown', 400, 300));
    canvas.dispatchEvent(pointer('pointermove', 300, 300));
    canvas.dispatchEvent(pointer('pointerup', 300, 300));

    const after = controller.toScreen(120, 30);
    // 手指向左拖 100px → 中心东移 → 同一个点被推到屏幕左边 100px
    expect(after.x - before.x).toBeCloseTo(-100, 0);
    expect(after.y - before.y).toBeCloseTo(0, 0);
  });

  it('缩小后同一点仍在自己的坐标上（投影不是缓存的像素）', () => {
    build();
    const first = controller.toScreen(120, 30);
    controller.setZoom(6);
    const second = controller.toScreen(120, 30);
    // 中心点缩放后仍在中心附近（宽度 800 → 400）
    expect(second.x).toBeCloseTo(400, 0);
    expect(first.x).toBeCloseTo(400, 0);
    expect(second.y).toBeCloseTo(300, 0);
  });
});

describe('fit', () => {
  it('把两个点装进视野：中心取中点，缩放落在合理区间', () => {
    build();
    controller.fit([
      { lng: 120, lat: 30 },
      { lng: 121, lat: 31 },
    ]);
    const view = controller.getView();
    expect(view.lng).toBeCloseTo(120.5, 3);
    expect(view.lat).toBeCloseTo(30.5, 3);
    expect(view.zoom).toBeGreaterThanOrEqual(3);
    expect(view.zoom).toBeLessThanOrEqual(16);
  });

  it('空数组什么都不做（空态由 UI 表达，不靠 fit 兜）', () => {
    build();
    const before = controller.getView();
    controller.fit([]);
    expect(controller.getView()).toEqual(before);
  });

  it('单点不会放大到失真（有上限）', () => {
    build();
    controller.fit([{ lng: 120, lat: 30 }], { maxZoom: 16 });
    expect(controller.getView().zoom).toBeLessThanOrEqual(14);
  });
});

describe('中心十字', () => {
  it('源码里不再有 crosshair 的绘制（不是靠 pointer-events 藏起来）', async () => {
    // jsdom 环境里 `import.meta.url` 是 http://，不能交给 readFileSync —— 走 cwd
    const fsSpecifier = ['node', 'fs'].join(':');
    const pathSpecifier = ['node', 'path'].join(':');
    const { readFileSync } = (await import(/* @vite-ignore */ fsSpecifier)) as {
      readFileSync: (target: string, encoding: string) => string;
    };
    const { join } = (await import(/* @vite-ignore */ pathSpecifier)) as {
      join: (...parts: string[]) => string;
    };
    const source = readFileSync(join(process.cwd(), 'src/map/gridMap.ts'), 'utf8');
    expect(source.toLowerCase()).not.toContain('crosshair');
  });
});

describe('控制器身份', () => {
  it('kind 是 grid、fallback 为 false（它就是兜底本身）', () => {
    build();
    expect(controller.kind).toBe('grid');
    expect(controller.fallback).toBe(false);
  });
});
