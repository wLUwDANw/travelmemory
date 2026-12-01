// 纯 Node：换算公式不碰 DOM。
import { describe, expect, it } from 'vitest';
import { analyticProjection } from '@travelmemory/trail';

import { screenToWgs84, stopToScreen, viewForStops } from './canvasGeometry';

const HANGZHOU = { lng: 120.15, lat: 30.25 };

describe('stopToScreen / screenToWgs84', () => {
  const proj = analyticProjection(HANGZHOU, 12, 1280, 800);

  it('投影中心落在视口中心', () => {
    expect(stopToScreen(HANGZHOU.lng, HANGZHOU.lat, proj)).toEqual({
      x: proj.ox,
      y: proj.oy,
    });
  });

  it('往返是恒等（误差 < 1e-9 度）', () => {
    const point = { x: 412.5, y: 733.25 };
    const back = screenToWgs84(proj, point.x, point.y);
    const again = stopToScreen(back.lng, back.lat, proj);
    expect(again.x).toBeCloseTo(point.x, 6);
    expect(again.y).toBeCloseTo(point.y, 6);
  });

  it('往右 → 经度变大；往下 → 纬度变小', () => {
    const right = screenToWgs84(proj, proj.ox + 100, proj.oy);
    const down = screenToWgs84(proj, proj.ox, proj.oy + 100);
    expect(right.lng).toBeGreaterThan(HANGZHOU.lng);
    expect(down.lat).toBeLessThan(HANGZHOU.lat);
  });
});

describe('viewForStops', () => {
  it('空坐标 → 中国全域', () => {
    expect(viewForStops([]).zoom).toBeLessThan(5);
  });

  it('两个点 → 中心在中间，且两点都落在视口内', () => {
    const a = { lng: 120.1, lat: 30.2 };
    const b = { lng: 120.6, lat: 30.6 };
    const view = viewForStops([a, b], { width: 800, height: 600 });
    expect(view.center.lng).toBeCloseTo(120.35, 6);
    const proj = analyticProjection(view.center, view.zoom, 800, 600);
    for (const point of [a, b]) {
      const screen = stopToScreen(point.lng, point.lat, proj);
      expect(screen.x).toBeGreaterThan(0);
      expect(screen.x).toBeLessThan(800);
      expect(screen.y).toBeGreaterThan(0);
      expect(screen.y).toBeLessThan(600);
    }
  });

  it('一个点 → 固定 12 级，不除零', () => {
    expect(viewForStops([HANGZHOU]).zoom).toBe(12);
  });
});
