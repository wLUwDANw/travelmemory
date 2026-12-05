// 纯 Node：`plan` 是几何、`render` 只调用 ctx —— 不需要真 canvas。
import { describe, expect, it } from 'vitest';
import { TRANSPORT_STYLE } from '@travelmemory/trail';
import type { SystemPhoto } from '@travelmemory/photo-source';

import { draftFromSystemPhotos, setTransport } from './editorModel';
import {
  EXPORT_HEIGHT,
  EXPORT_WIDTH,
  exportJourneyPng,
  planJourneyImage,
  renderJourneyImage,
} from './imageExport';

function photo(over: Partial<SystemPhoto> & { id: string; name: string }): SystemPhoto {
  return {
    bytes: new ArrayBuffer(0),
    thumbnailDataUrl: `data:image/jpeg;base64,${over.id}`,
    ...over,
  };
}

function draft() {
  return draftFromSystemPhotos([
    photo({ id: 'p1', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
    photo({ id: 'p2', name: '灵隐寺.jpg', takenAt: '2026-04-18T05:00:00.000Z', lat: 30.24, lng: 120.1 }),
    photo({ id: 'p3', name: '乌镇.jpg', takenAt: '2026-04-19T02:00:00.000Z', lat: 30.74, lng: 120.49 }),
    photo({ id: 'n1', name: '无坐标.jpg', takenAt: '2026-04-19T03:00:00.000Z' }),
  ]);
}

/** 记录调用的假 ctx。只实现 `renderJourneyImage` 用到的方法。 */
class MockCtx {
  calls: string[] = [];
  fillStyle: unknown;
  strokeStyle: unknown;
  lineWidth = 0;
  font = '';
  textAlign = '';
  textBaseline = '';
  save(): void {
    this.calls.push('save');
  }
  restore(): void {
    this.calls.push('restore');
  }
  fillRect(): void {
    this.calls.push('fillRect');
  }
  beginPath(): void {
    this.calls.push('beginPath');
  }
  moveTo(): void {
    this.calls.push('moveTo');
  }
  lineTo(): void {
    this.calls.push('lineTo');
  }
  stroke(): void {
    this.calls.push('stroke');
  }
  setLineDash(dash: number[]): void {
    this.calls.push(`dash:${dash.join(',')}`);
  }
  drawImage(): void {
    this.calls.push('drawImage');
  }
  strokeRect(): void {
    this.calls.push('strokeRect');
  }
  arc(): void {
    this.calls.push('arc');
  }
  arcTo(): void {
    this.calls.push('arcTo');
  }
  closePath(): void {
    this.calls.push('closePath');
  }
  clip(): void {
    this.calls.push('clip');
  }
  translate(): void {
    this.calls.push('translate');
  }
  scale(): void {
    this.calls.push('scale');
  }
  fill(): void {
    this.calls.push('fill');
  }
  fillText(text: string): void {
    this.calls.push(`text:${text}`);
  }
}

describe('planJourneyImage', () => {
  it('没有坐标的站不画，但在 skipped 里如实计数', () => {
    const plan = planJourneyImage(draft())!;
    expect(plan.stops).toHaveLength(3);
    expect(plan.skipped).toBe(1);
    expect(plan.subtitle).toContain('3 站');
    expect(plan.subtitle).toContain('4 张照片');
  });

  it('一站坐标都没有 → null（调用方据此禁用按钮）', () => {
    const empty = draftFromSystemPhotos([photo({ id: 'x', name: '无.jpg', takenAt: '2026-04-18T01:00:00.000Z' })]);
    expect(planJourneyImage(empty)).toBeNull();
  });

  it('所有站点都落在画布内（含缩略图）', () => {
    const plan = planJourneyImage(draft())!;
    for (const stop of plan.stops) {
      expect(stop.x).toBeGreaterThan(0);
      expect(stop.x).toBeLessThan(EXPORT_WIDTH);
      expect(stop.y).toBeGreaterThan(0);
      expect(stop.y).toBeLessThan(EXPORT_HEIGHT);
    }
    for (const thumb of plan.thumbs) {
      expect(thumb.x).toBeGreaterThanOrEqual(0);
      expect(thumb.x + thumb.w).toBeLessThanOrEqual(EXPORT_WIDTH);
      expect(thumb.y).toBeGreaterThanOrEqual(0);
      expect(thumb.y + thumb.h).toBeLessThanOrEqual(EXPORT_HEIGHT);
    }
  });

  it('连线数 = 站点数 - 1，虚线跟着交通方式走', () => {
    const moved = setTransport(draft(), draft().stops[0].id, 'flight');
    const plan = planJourneyImage(moved)!;
    expect(plan.lines).toHaveLength(2);
    expect(plan.lines[0].transport).toBe('flight');
    expect(plan.lines[0].dash).toEqual(TRANSPORT_STYLE.flight.dash);
    expect(plan.lines[1].transport).toBe('drive');
    expect(plan.lines[1].dash).toEqual(TRANSPORT_STYLE.drive.dash);
  });

  it('每站一张缩略图（取第一张）', () => {
    const plan = planJourneyImage(draft())!;
    expect(plan.thumbs.map((thumb) => thumb.dataUrl)).toEqual([
      'data:image/jpeg;base64,p1',
      'data:image/jpeg;base64,p2',
      'data:image/jpeg;base64,p3',
    ]);
  });
});

describe('renderJourneyImage —— 图层顺序', () => {
  it('底色 → 省界 → 连线 → 胶囊 → 站点（**画布内没有文字**）', () => {
    const plan = planJourneyImage(draft())!;
    const ctx = new MockCtx();
    const images = new Map<string, CanvasImageSource>(
      plan.thumbs.map((thumb) => [thumb.dataUrl, {} as CanvasImageSource]),
    );
    renderJourneyImage(plan, ctx as unknown as CanvasRenderingContext2D, {
      drawOutline: (target) => {
        (target as unknown as MockCtx).calls.push('outline');
      },
      images,
    });

    const at = (name: string): number => ctx.calls.indexOf(name);
    expect(at('fillRect')).toBeGreaterThan(-1);
    expect(at('outline')).toBeGreaterThan(at('fillRect'));
    expect(at('moveTo')).toBeGreaterThan(at('outline'));
    expect(at('drawImage')).toBeGreaterThan(at('stroke'));
    expect(at('drawImage')).toBeGreaterThan(at('moveTo'));
    expect(at('arc')).toBeGreaterThan(at('drawImage'));
    // 4.0：画布内没有文字（标题/副标题/站名都在面板 UI 上）
    expect(ctx.calls.some((call) => call.startsWith('text:'))).toBe(false);
  });

  it('缩略图与连线都真的画了（不是只画轨迹）', () => {
    const plan = planJourneyImage(draft())!;
    const ctx = new MockCtx();
    const images = new Map<string, CanvasImageSource>(
      plan.thumbs.map((thumb) => [thumb.dataUrl, {} as CanvasImageSource]),
    );
    renderJourneyImage(plan, ctx as unknown as CanvasRenderingContext2D, { images });

    expect(ctx.calls.filter((call) => call === 'drawImage')).toHaveLength(plan.thumbs.length);
    // 胶囊路径也用 lineTo，所以这里只能断言"至少每条连线都画了"
    expect(ctx.calls.filter((call) => call === 'lineTo').length).toBeGreaterThanOrEqual(
      plan.lines.length,
    );
    // 每枚胶囊都有圆角（arcTo）—— 这是"不再是裸贴照片"的结构证据
    expect(ctx.calls.filter((call) => call === 'arcTo').length).toBeGreaterThanOrEqual(
      plan.thumbs.length * 4,
    );
    // 4.0：画布内禁止任何文字（标题/副标题/站名全部交给面板 UI）
    expect(ctx.calls.filter((call) => call.startsWith('text:'))).toHaveLength(0);
    expect(ctx.calls).toContain('fillRect');
    expect(ctx.calls).toContain('arcTo');
  });

  it('没有解码好的图片时画占位胶囊，不 drawImage、也不画白框', () => {
    const plan = planJourneyImage(draft())!;
    const ctx = new MockCtx();
    renderJourneyImage(plan, ctx as unknown as CanvasRenderingContext2D, {});
    // 重构版 3.0：胶囊外壳照画（用户看得出"这里有一张照片"），只是没有图
    expect(ctx.calls).not.toContain('drawImage');
    expect(ctx.calls).not.toContain('strokeRect');
    expect(ctx.calls).toContain('arcTo');
  });

  it('虚线样式被真正应用到 ctx（flight 有 dash，drive 为空）', () => {
    const moved = setTransport(draft(), draft().stops[0].id, 'flight');
    const plan = planJourneyImage(moved)!;
    const ctx = new MockCtx();
    renderJourneyImage(plan, ctx as unknown as CanvasRenderingContext2D, {});
    expect(ctx.calls).toContain(`dash:${TRANSPORT_STYLE.flight.dash.join(',')}`);
    expect(ctx.calls).toContain('dash:');
  });
});

describe('exportJourneyPng —— 环境不支持时安全降级', () => {
  it('没有 document → 返回 null，不抛错', async () => {
    await expect(exportJourneyPng(draft())).resolves.toBeNull();
  });

  it('没有可画的东西 → null', async () => {
    const empty = draftFromSystemPhotos([]);
    await expect(exportJourneyPng(empty)).resolves.toBeNull();
  });
});

/* ── 阶段 22 重构版 2.0：不裁切 + 虚拟点图标 ─────────────────── */

/** 只记录"文字画在哪个 y"，用来断言标签基线没被切掉。 */
class LabelCtx {
  calls: string[] = [];
  textAlign = '';
  textBaseline = '';
  fillStyle: string | number = '';
  font = '';
  strokeStyle: string | number = '';
  lineWidth = 1;
  save(): void {}
  restore(): void {}
  fillRect(): void {}
  beginPath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  stroke(): void {}
  setLineDash(): void {}
  drawImage(): void {}
  strokeRect(): void {}
  arc(): void {}
  arcTo(): void {}
  closePath(): void {}
  clip(): void {}
  fill(): void {}
  translate(): void {}
  scale(): void {}
  fillText(text: string, _x: number, y: number): void {
    this.calls.push(`${text}@${Math.round(y)}`);
  }
}

describe('效果图不裁切（阶段 22 重构版 2.0）', () => {
  it('缩略图上下都夹进画布：贴着底边的站也不会把缩略图推出画外', () => {
    // 站点纬度跨度极大 → 最南那站在画布最底部
    const draft = draftFromSystemPhotos([
      photo({ id: 'n', name: '北.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 49.9, lng: 120 }),
      photo({ id: 's', name: '南.jpg', takenAt: '2026-04-18T05:00:00.000Z', lat: 20.1, lng: 120 }),
    ]);
    const plan = planJourneyImage(draft)!;
    for (const thumb of plan.thumbs) {
      expect(thumb.y).toBeGreaterThanOrEqual(0);
      expect(thumb.y + thumb.h).toBeLessThanOrEqual(EXPORT_HEIGHT);
    }
  });

  it('站名标签的基线一律 ≤ 画布高度 - 8', () => {
    const draft = draftFromSystemPhotos([
      photo({ id: 'n', name: '北.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 49.9, lng: 120 }),
      photo({ id: 's', name: '南.jpg', takenAt: '2026-04-18T05:00:00.000Z', lat: 20.1, lng: 120 }),
    ]);
    const plan = planJourneyImage(draft)!;
    const ctx = new LabelCtx();
    renderJourneyImage(plan, ctx as unknown as CanvasRenderingContext2D, {});
    // 站名标签是最后画的那批（标题/副标题在前），逐个检查 y
    for (const call of ctx.calls) {
      const at = Number(call.split('@')[1]);
      if (!Number.isFinite(at)) continue;
      expect(at).toBeLessThanOrEqual(EXPORT_HEIGHT - 8);
      expect(at).toBeGreaterThan(0);
    }
  });

  it('虚拟点在计划里带 kind=virtual 与图标 key，照片地点是 place', () => {
    const draft = draftFromSystemPhotos([
      photo({ id: 'p', name: '甲.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 44.6, lng: 81 }),
    ]);
    const withVirtual = {
      ...draft,
      stops: [
        ...draft.stops,
        {
          id: 'v1',
          name: '家',
          date: '2026-04-19',
          order: 0,
          blockKind: 'virtual' as const,
          virtualType: 'home' as const,
          photos: [],
          transportToNext: 'drive' as const,
          manualLat: 44.4,
          manualLng: 81.2,
        },
      ],
    };
    const plan = planJourneyImage(withVirtual)!;
    expect(plan.stops.map((stop) => stop.kind)).toEqual(['place', 'virtual']);
    expect(plan.stops[1].virtualType).toBe('home');
    // 虚拟点没有照片 → 不产生缩略图
    expect(plan.thumbs).toHaveLength(1);
  });
});

describe('胶囊不越界（重构版 3.0 §4.2）', () => {
  it('每个照片胶囊（含尾巴）都在画布内', () => {
    const draft = draftFromSystemPhotos([
      photo({ id: 'n', name: '北.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 49.9, lng: 120 }),
      photo({ id: 's', name: '南.jpg', takenAt: '2026-04-18T05:00:00.000Z', lat: 20.1, lng: 120 }),
    ]);
    const plan = planJourneyImage(draft)!;
    for (const thumb of plan.thumbs) {
      expect(thumb.x).toBeGreaterThanOrEqual(0);
      expect(thumb.x + thumb.w).toBeLessThanOrEqual(EXPORT_WIDTH);
      expect(thumb.y).toBeGreaterThanOrEqual(0);
      // 尾巴也算进可见范围
      expect(thumb.y + thumb.h + 8).toBeLessThanOrEqual(EXPORT_HEIGHT);
    }
  });
});
