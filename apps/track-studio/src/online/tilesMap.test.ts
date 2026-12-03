/** 在线底图适配层：**对外 WGS84** 的那条承诺（阶段 22.2 补正）。
 *
 * 这条测试不加载 SDK、不需要 Key：它只钉住"坐标系口径"这一个纯函数。
 * 之前 `tilesMap` 曾把高德的 GCJ-02 平面视图**原样**转给调用方，
 * 而接口注释写的是"对外一律 WGS84" —— 只在嵌入入口才会复现的 500m 偏移。
 */

import { describe, expect, it } from 'vitest';

import { gcj02ToWgs84, wgs84ToGcj02 } from '@travelmemory/geo';

import { toWgs84View } from './tilesMap';

describe('toWgs84View', () => {
  it('WGS84 平面原样返回（独立入口 / 降级格网）', () => {
    const view = { lng: 120.15, lat: 30.25, zoom: 11 };
    expect(toWgs84View(view, 'wgs84')).toEqual(view);
  });

  it('GCJ-02 平面必须转成 WGS84（不是原样透传）', () => {
    const gcj = wgs84ToGcj02(120.15, 30.25);
    const view = toWgs84View({ lng: gcj.lng, lat: gcj.lat, zoom: 11 }, 'gcj02');

    // 转换确实发生了：直接透传会让两者逐位相等
    expect(view.lng).not.toBe(gcj.lng);
    expect(view.lat).not.toBe(gcj.lat);
    // 且换回来落在原来的点上（1e-6 度 ≈ 0.1m，足够画钉子）
    expect(view.lng).toBeCloseTo(120.15, 6);
    expect(view.lat).toBeCloseTo(30.25, 6);
    expect(view.zoom).toBe(11);
  });

  it('与 gcj02ToWgs84 同一口径（不引入第二套近似）', () => {
    const gcj = { lng: 121.49, lat: 31.24 };
    expect(toWgs84View({ ...gcj, zoom: 9 }, 'gcj02')).toEqual({
      ...gcj02ToWgs84(gcj.lng, gcj.lat),
      zoom: 9,
    });
  });
});
