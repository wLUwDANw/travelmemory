/** 胶囊几何（阶段 22 重构版 3.0 §4.1）。 */

import { describe, expect, it } from 'vitest';

import {
  CAPSULE_METRICS,
  capsuleHitBox,
  hitCapsule,
  hitTestScene,
  photoCapsuleRectForImage,
} from './capsule';

describe('CAPSULE_METRICS', () => {
  it('虚拟点严格是照片的一半边长（面积约 1/4）', () => {
    expect(CAPSULE_METRICS.virtual.w).toBe(CAPSULE_METRICS.photo.w / 2);
    expect(CAPSULE_METRICS.virtual.h).toBe(CAPSULE_METRICS.photo.h / 2);
    expect(CAPSULE_METRICS.virtual.tail).toBe(CAPSULE_METRICS.photo.tail / 2);
    expect(CAPSULE_METRICS.virtual.radius).toBe(CAPSULE_METRICS.photo.radius / 2);
  });
});

describe('capsuleHitBox', () => {
  it('尖顶正好落在站点坐标（底边 = y）', () => {
    const box = capsuleHitBox(100, 200, 'photo');
    expect(box.bottom).toBe(200);
    expect(box.top).toBe(200 - CAPSULE_METRICS.photo.tail - CAPSULE_METRICS.photo.h);
    expect(box.left).toBe(100 - CAPSULE_METRICS.photo.w / 2);
    expect(box.right).toBe(100 + CAPSULE_METRICS.photo.w / 2);
  });

  it('缩放时整体等比（演示层按 DPR / 视口缩放）', () => {
    const one = capsuleHitBox(100, 200, 'photo', 1);
    const two = capsuleHitBox(100, 200, 'photo', 2);
    expect(two.right - two.left).toBe((one.right - one.left) * 2);
    expect(two.bottom - two.top).toBe((one.bottom - one.top) * 2);
  });

  it('点在尾巴尖上算命中；点在胶囊上方 1px 不算', () => {
    expect(hitCapsule({ x: 100, y: 199 }, { x: 100, y: 200 }, 'photo')).toBe(true);
    expect(hitCapsule({ x: 100, y: 200 - 60 }, { x: 100, y: 200 }, 'photo')).toBe(false);
  });

  it('横向出界不算命中', () => {
    expect(hitCapsule({ x: 200, y: 180 }, { x: 100, y: 200 }, 'photo')).toBe(false);
  });

  it('虚拟胶囊的命中框明显更小（不会盖住旁边的照片胶囊）', () => {
    const photo = capsuleHitBox(0, 0, 'photo');
    const virtual = capsuleHitBox(0, 0, 'virtual');
    expect(virtual.right - virtual.left).toBeLessThan(photo.right - photo.left);
  });
});

describe('photoCapsuleRectForImage（按原始比例，不裁边）', () => {
  const fake = (w: number, h: number): CanvasImageSource =>
    ({ naturalWidth: w, naturalHeight: h }) as unknown as CanvasImageSource;

  it('横图：宽高比跟着图片走', () => {
    const rect = photoCapsuleRectForImage(fake(1600, 900), 1, { x: 100, y: 200 });
    expect(rect.width / rect.height).toBeCloseTo(1600 / 900, 3);
  });

  it('竖图：高度不变、宽度变窄（不会裁掉上下）', () => {
    const rect = photoCapsuleRectForImage(fake(900, 1600), 1, { x: 100, y: 200 });
    expect(rect.height).toBeGreaterThan(rect.width);
    expect(rect.width).toBeGreaterThanOrEqual(32);
  });

  it('方图：宽高相等', () => {
    const rect = photoCapsuleRectForImage(fake(1000, 1000), 1, { x: 0, y: 0 });
    expect(rect.width).toBeCloseTo(rect.height, 5);
  });

  it('极端宽图：宽度夹在 96 以内，高度等比缩小（不裁边）', () => {
    const rect = photoCapsuleRectForImage(fake(4000, 500), 1, { x: 0, y: 0 });
    expect(rect.width).toBeLessThanOrEqual(96);
    expect(rect.width / rect.height).toBeCloseTo(8, 2);
  });

  it('比例未知时回退 4:3，不抛错', () => {
    const rect = photoCapsuleRectForImage(null, 1, { x: 0, y: 0 });
    expect(rect.width / rect.height).toBeCloseTo(4 / 3, 3);
  });

  it('尾巴尖仍锚在 (x, y)：本体底边在 y - tail', () => {
    const rect = photoCapsuleRectForImage(fake(1200, 900), 2, { x: 50, y: 300 });
    expect(rect.top + rect.height).toBeCloseTo(300 - 8 * 2, 5);
  });
});

describe('hitTestScene（演示台命中）', () => {
  const scene = {
    photoMX: new Float32Array([0.5, 0.6]),
    photoMY: new Float32Array([0.5, 0.5]),
    photoCount: 2,
  };
  const proj = { ox: 100, oy: 100, cx: 0.5, cy: 0.5, scaleX: 1000, scaleY: 1000 };

  it('点胶囊命中 place', () => {
    const hit = hitTestScene({ x: 100, y: 80 }, scene, proj, { ids: ['p1', 'p2'] });
    expect(hit).toEqual({ kind: 'place', id: 'p1' });
  });

  it('虚拟点返回 virtual', () => {
    const meta = new Map([['p1', { kind: 'virtual' as const, virtualType: 'home' as const }]]);
    const hit = hitTestScene({ x: 100, y: 80 }, scene, proj, { ids: ['p1', 'p2'], meta });
    expect(hit).toEqual({ kind: 'virtual', id: 'p1' });
  });

  it('点在两点连线上命中 route，id 带两端', () => {
    const hit = hitTestScene({ x: 150, y: 100 }, scene, proj, { ids: ['p1', 'p2'] });
    expect(hit).toEqual({ kind: 'route', id: 'route:p1->p2' });
  });

  it('空白处返回 null', () => {
    expect(hitTestScene({ x: 400, y: 400 }, scene, proj, { ids: ['p1', 'p2'] })).toBeNull();
  });
});
