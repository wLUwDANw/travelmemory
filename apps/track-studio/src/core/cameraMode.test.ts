/** 演示取景（阶段 22 重构版 2.0 §7）。 */

import { describe, expect, it } from 'vitest';

import { panoramaView } from './cameraMode';

describe('panoramaView', () => {
  it('没有点 → null（调用方保持跟随，不猜一个中国全图）', () => {
    expect(panoramaView([], 800, 600)).toBeNull();
  });

  it('一个点 → 看得清周边的固定缩放', () => {
    const view = panoramaView([{ lat: 30.25, lng: 120.15 }], 800, 600)!;
    expect(view.center.lat).toBeCloseTo(30.25, 3);
    expect(view.center.lng).toBeCloseTo(120.15, 3);
    expect(view.zoom).toBe(11);
  });

  it('点越散 → 缩放越小（全景要把整条轨迹罩住）', () => {
    const near = panoramaView(
      [
        { lat: 30.25, lng: 120.15 },
        { lat: 30.26, lng: 120.16 },
      ],
      800,
      600,
    )!;
    const far = panoramaView(
      [
        { lat: 30.25, lng: 120.15 },
        { lat: 44.6, lng: 81.0 },
      ],
      800,
      600,
    )!;
    expect(far.zoom).toBeLessThan(near.zoom);
  });

  it('宽高比例变化只影响缩放，不影响中心', () => {
    const points = [
      { lat: 30.25, lng: 120.15 },
      { lat: 30.35, lng: 120.35 },
    ];
    const wide = panoramaView(points, 1600, 400)!;
    const tall = panoramaView(points, 400, 1600)!;
    expect(wide.center.lat).toBeCloseTo(tall.center.lat, 6);
    expect(wide.center.lng).toBeCloseTo(tall.center.lng, 6);
    // 窄高视图宽度更少 → 可用宽度卡住缩放 → 缩放**更小**（画面更远）
    expect(tall.zoom).toBeLessThan(wide.zoom);
  });

  it('缩放夹在 3..18 之间（极端输入也不给出不可用的值）', () => {
    const tiny = panoramaView(
      [
        { lat: 30.25, lng: 120.15 },
        { lat: 30.2501, lng: 120.1501 },
      ],
      800,
      600,
    )!;
    expect(tiny.zoom).toBeLessThanOrEqual(18);
    const huge = panoramaView(
      [
        { lat: -80, lng: -170 },
        { lat: 80, lng: 170 },
      ],
      200,
      200,
    )!;
    expect(huge.zoom).toBeGreaterThanOrEqual(3);
  });
});
