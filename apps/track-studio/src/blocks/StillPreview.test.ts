// @vitest-environment jsdom
/** 效果图：热点锚点、以及"整张图不被裁"的结构（阶段 22 重构版 2.0 §6）。 */

import { describe, expect, it } from 'vitest';

import { hotspotPoint } from './StillPreview';

const PLAN = { width: 1600, height: 1000 };

describe('hotspotPoint', () => {
  it('画布与容器同宽高时，热点是简单的等比缩放', () => {
    const at = hotspotPoint(
      PLAN,
      { x: 800, y: 500 },
      { left: 0, top: 0, width: 800, height: 500 },
      { left: 0, top: 0 },
    );
    expect(at.left).toBeCloseTo(400, 1);
    expect(at.top).toBeCloseTo(250, 1);
  });

  it('contain 之后左右有留白：热点要落在画面里，不是容器边上', () => {
    // 容器 390×400，画布 16:10 → 实际画 390×243.75，上下留白
    const at = hotspotPoint(
      PLAN,
      { x: 0, y: 0 },
      { left: 0, top: 0, width: 390, height: 400 },
      { left: 0, top: 0 },
    );
    const scale = 390 / 1600;
    expect(at.left).toBeCloseTo(0, 1);
    // 垂直偏移 = (400 - 243.75) / 2 ≈ 78
    expect(at.top).toBeCloseTo((400 - 1000 * scale) / 2, 1);
  });

  it('画布矩形带容器偏移时，热点跟着偏移', () => {
    const at = hotspotPoint(
      PLAN,
      { x: 1600, y: 1000 },
      { left: 20, top: 10, width: 800, height: 500 },
      { left: 0, top: 0 },
    );
    expect(at.left).toBeCloseTo(820, 1);
    expect(at.top).toBeCloseTo(510, 1);
  });
});
