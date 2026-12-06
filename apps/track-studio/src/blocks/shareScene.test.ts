/** 分享页几何（阶段 22 重构版 6.0 §10.1）。 */

import { describe, expect, it } from 'vitest';

import {
  currentMeters,
  hitTestShare,
  pointAtMeters,
  trackUntilMeters,
  viewForFollow,
  viewForPanorama,
} from './shareScene';

const SAMPLES = [
  { lat: 0, lng: 0, meters: 0 },
  { lat: 0, lng: 1, meters: 1000 },
  { lat: 0, lng: 2, meters: 2000 },
];

describe('pointAtMeters', () => {
  it('0 返回首点，total 返回末点', () => {
    expect(pointAtMeters(SAMPLES, 0)).toEqual({ lat: 0, lng: 0 });
    expect(pointAtMeters(SAMPLES, 2000)).toEqual({ lat: 0, lng: 2 });
  });

  it('中点是线性插值，不是跳点', () => {
    const mid = pointAtMeters(SAMPLES, 1500)!;
    expect(mid.lng).toBeCloseTo(1.5, 6);
  });

  it('越界被夹住，不抛错', () => {
    expect(pointAtMeters(SAMPLES, -10)).toEqual({ lat: 0, lng: 0 });
    expect(pointAtMeters(SAMPLES, 99999)).toEqual({ lat: 0, lng: 2 });
  });

  it('空轨迹返回 null', () => {
    expect(pointAtMeters([], 0)).toBeNull();
  });
});

describe('currentMeters', () => {
  it('按比例换算并夹在 [0,1]', () => {
    expect(currentMeters(0.5, 1000)).toBe(500);
    expect(currentMeters(2, 1000)).toBe(1000);
    expect(currentMeters(-1, 1000)).toBe(0);
  });
});

describe('trackUntilMeters', () => {
  it('按弧长截断，末点就是当前点', () => {
    const part = trackUntilMeters(SAMPLES, 1200);
    expect(part.map((item) => item.meters)).toEqual([0, 1000, 1200]);
    expect(part[part.length - 1].lng).toBeCloseTo(1.2, 6);
  });

  it('0 时只有一个点', () => {
    expect(trackUntilMeters(SAMPLES, 0)).toHaveLength(1);
  });
});

describe('取景', () => {
  const points = [
    { lat: 30, lng: 120 },
    { lat: 31, lng: 122 },
  ];

  it('全景框住全部点并留白', () => {
    const view = viewForPanorama(points, 16 / 9);
    expect(view.centerLat).toBeCloseTo(30.5, 6);
    expect(view.centerLng).toBeCloseTo(121, 6);
    expect(view.spanLat).toBeGreaterThan(1);
    expect(view.spanLng).toBeGreaterThan(2);
    // 按窗口比例补齐，避免窄窗口切掉左右胶囊
    expect(view.spanLng / view.spanLat).toBeGreaterThanOrEqual(16 / 9 - 1e-6);
  });

  it('单点也有最小跨度（不贴脸）', () => {
    const view = viewForPanorama([{ lat: 30, lng: 120 }], 1.5);
    expect(view.spanLat).toBeGreaterThan(0.02);
    expect(view.spanLng).toBeGreaterThan(0.02);
  });

  it('跟随以当前点为中心，跨度更小', () => {
    const pano = viewForPanorama(points, 16 / 9);
    const follow = viewForFollow({ lat: 30.8, lng: 121.6 }, pano);
    expect(follow.centerLat).toBeCloseTo(30.8, 6);
    expect(follow.centerLng).toBeCloseTo(121.6, 6);
    expect(follow.spanLat).toBeLessThan(pano.spanLat);
    expect(follow.spanLat).toBeGreaterThan(0.02);
  });
});

describe('hitTestShare', () => {
  const screen = [
    { id: 'p1', kind: 'place' as const, x: 100, y: 200, w: 52, h: 48 },
    { id: 'v1', kind: 'virtual' as const, x: 300, y: 200, w: 26, h: 24 },
  ];

  it('先命中胶囊（倒序，上层先赢）', () => {
    expect(hitTestShare({ x: 100, y: 190 }, screen, [])).toEqual({ kind: 'place', id: 'p1' });
    expect(hitTestShare({ x: 300, y: 190 }, screen, [])).toEqual({ kind: 'virtual', id: 'v1' });
  });

  it('胶囊不中时命中 14px 轨迹带', () => {
    const track = [
      { x: 0, y: 400 },
      { x: 200, y: 400 },
    ];
    expect(hitTestShare({ x: 100, y: 405 }, screen, track)).toEqual({ kind: 'route', id: 'route:0' });
    expect(hitTestShare({ x: 100, y: 420 }, screen, track)).toBeNull();
  });
});
