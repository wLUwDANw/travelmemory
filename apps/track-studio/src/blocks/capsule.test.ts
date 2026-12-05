/** 胶囊几何（阶段 22 重构版 3.0 §4.1）。 */

import { describe, expect, it } from 'vitest';

import {
  CAPSULE_METRICS,
  capsuleHitBox,
  hitCapsule,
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
