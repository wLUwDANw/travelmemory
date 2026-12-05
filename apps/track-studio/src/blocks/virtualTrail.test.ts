/** 虚拟点必须真的上轨迹（阶段 22 重构版 2.0 §4 / §9）。
 *
 * 用户报的是"虚拟点在预览演示里没有轨迹过去"。根因在产物边界：
 * `trailPhotoReport` 只为 `stop.photos` 产出 `Photo`，虚拟点 `photos` 恒 0，
 * 于是它在 scene 里根本不存在 —— 起点没有第一段，终点没有最后一段。
 */

import { describe, expect, it } from 'vitest';

import {
  draftFromSystemPhotos,
  trailPhotoReport,
  type EditableJourney,
} from '../core/editorModel';
import { insertVirtualBlock } from './model';
import type { SystemPhoto } from '@travelmemory/photo-source';

function photo(id: string, name: string, lat: number, lng: number): SystemPhoto {
  return {
    id,
    bytes: new ArrayBuffer(0),
    name,
    thumbnailDataUrl: 'data:image/jpeg;base64,AAA',
    takenAt: '2026-07-12T02:00:00.000Z',
    lat,
    lng,
  };
}

function placesDraft(): EditableJourney {
  return draftFromSystemPhotos([
    photo('p1', '甲.jpg', 44.6, 81.0),
    photo('p2', '乙.jpg', 44.4, 81.1),
  ]);
}

/** 把虚拟点插到第 `index` 个站点之前（`afterStopId` 为空则追加）。 */
function withVirtual(base: EditableJourney, mode: 'first' | 'middle' | 'last'): EditableJourney {
  if (mode === 'first') {
    // 插到第一站之前：先插在末尾，再挪到最前
    const added = insertVirtualBlock(base, null, { lat: 44.7, lng: 80.9, virtualType: 'home' });
    const id = added.stopId!;
    const virtual = added.draft.stops.find((stop) => stop.id === id)!;
    // `normalize()` 按（date, order）排序，所以"排到最前"必须**日期也提前**，
    // 只把数组挪到前面不算数（这正好是阶段 18 踩过的坑）。
    return {
      ...added.draft,
      stops: [
        { ...virtual, date: '2026-07-11', order: 0 },
        ...added.draft.stops.filter((stop) => stop.id !== id),
      ],
    };
  }
  if (mode === 'last') {
    return insertVirtualBlock(base, base.stops[base.stops.length - 1].id, {
      lat: 44.3,
      lng: 81.2,
      virtualType: 'home',
    }).draft;
  }
  return insertVirtualBlock(base, base.stops[0].id, { lat: 44.5, lng: 81.05, virtualType: 'lodging' }).draft;
}

describe('虚拟点合成的轨迹点', () => {
  it('虚拟点作为**终点**：点数 = 有坐标点块数，段数 = 点数 - 1', () => {
    const draft = withVirtual(placesDraft(), 'last');
    const report = trailPhotoReport(draft);
    const located = draft.stops.filter(
      (stop) => stop.manualLat !== undefined || stop.photos.some((item) => item.lat !== undefined),
    );
    expect(report.photos).toHaveLength(located.length);
    // 最后一段真的存在：倒数第二个点上挂着 transportToNext
    const lastButOne = report.photos[report.photos.length - 2];
    expect(lastButOne.transportToNext).toBeTypeOf('string');
    // 终点是虚拟点，且名字是图标名
    const last = report.photos[report.photos.length - 1];
    expect(last.id).toBe(`virtual:${draft.stops[draft.stops.length - 1].id}`);
    expect(last.placeName).toBe('家');
    expect(last.thumb).toBe('');
  });

  it('虚拟点作为**起点**：它自己的 transportToNext 驱动第一段', () => {
    const draft = withVirtual(placesDraft(), 'first');
    const report = trailPhotoReport(draft);
    const first = report.photos[0];
    expect(first.id.startsWith('virtual:')).toBe(true);
    expect(first.transportToNext).toBeTypeOf('string');
  });

  it('虚拟点作为**中间点**：前后两段都在', () => {
    const draft = withVirtual(placesDraft(), 'middle');
    const report = trailPhotoReport(draft);
    const index = report.photos.findIndex((item) => item.id.startsWith('virtual:'));
    expect(index).toBeGreaterThan(0);
    expect(index).toBeLessThan(report.photos.length - 1);
    // 前一个点挂着"到虚拟点"的那一段，虚拟点自己挂着"从它出发"的那一段
    expect(report.photos[index - 1].transportToNext).toBeTypeOf('string');
    expect(report.photos[index].transportToNext).toBeTypeOf('string');
  });

  it('合成 id 带 virtual: 前缀，绝不与真实照片 id 冲突', () => {
    const draft = withVirtual(placesDraft(), 'middle');
    const report = trailPhotoReport(draft);
    const ids = report.photos.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => id.startsWith('virtual:'))).toHaveLength(1);
    expect(ids.some((id) => id === 'p1' || id === 'p2')).toBe(true);
  });

  it('没有坐标的虚拟点不进轨迹（校验会拦住它），也不进 skipped 照片列表', () => {
    const base = placesDraft();
    const added = insertVirtualBlock(base, null, { virtualType: 'fuel' }).draft;
    const report = trailPhotoReport(added);
    expect(report.photos.some((item) => item.id.startsWith('virtual:'))).toBe(false);
    // 虚拟点本来就不是照片，不该出现在"这 N 张没坐标"里
    expect(report.skippedIds).toEqual([]);
  });

  it('虚拟点不计照片张数（页脚副标题只数真实照片）', () => {
    const draft = withVirtual(placesDraft(), 'middle');
    const photos = draft.stops.reduce((sum, stop) => sum + stop.photos.length, 0);
    expect(photos).toBe(2);
  });
});
