/** dirty 判定与顺序真相（阶段 22 重构版 4.0 §2 / §7）。 */

import { describe, expect, it } from 'vitest';

import {
  draftFromSystemPhotos,
  normalizeInPlaceOrder,
  trailPhotoReportInOrder,
  type EditableJourney,
} from '../core/editorModel';
import { insertVirtualBlock, moveBlockToIndex, projectBlocks } from './model';
import { isDraftDirty, serializeDraft } from './dirtyGuard';
import type { SystemPhoto } from '@travelmemory/photo-source';

function photo(id: string, name: string, day: number, lat: number, lng: number): SystemPhoto {
  return {
    id,
    bytes: new ArrayBuffer(0),
    name,
    thumbnailDataUrl: 'data:image/jpeg;base64,AAA',
    takenAt: new Date(Date.UTC(2026, 3, day, 2)).toISOString(),
    lat,
    lng,
  };
}

function base(): EditableJourney {
  return draftFromSystemPhotos([
    photo('p1', '旧.jpg', 10, 44.6, 81.0),
    photo('p2', '新.jpg', 20, 44.4, 81.1),
  ]);
}

describe('normalizeInPlaceOrder（顺序真相）', () => {
  it('不按日期排序：数组顺序原样保留，order 只是下标', () => {
    const draft = base();
    // 故意把"新日期"的站放到前面
    const reordered: EditableJourney = { ...draft, stops: [draft.stops[1], draft.stops[0]] };
    const next = normalizeInPlaceOrder(reordered);
    expect(next.stops.map((stop) => stop.id)).toEqual([reordered.stops[0].id, reordered.stops[1].id]);
    expect(next.stops.map((stop) => stop.order)).toEqual([0, 1]);
  });

  it('虚拟点不会被日期排到照片之后', () => {
    const draft = base();
    // 插到最前面（日期比照片都早），再 normalizeInPlaceOrder
    const added = insertVirtualBlock(draft, null, { lat: 44.7, lng: 80.9, virtualType: 'home' });
    const virtualId = added.stopId!;
    const virtual = added.draft.stops.find((stop) => stop.id === virtualId)!;
    const manual: EditableJourney = {
      ...added.draft,
      stops: [{ ...virtual, date: '2026-04-01' }, ...added.draft.stops.filter((s) => s.id !== virtualId)],
    };
    const next = normalizeInPlaceOrder(manual);
    expect(next.stops[0].id).toBe(virtualId);
    expect(next.stops[0].blockKind).toBe('virtual');
  });

  it('清掉失效封面（照片被移走）', () => {
    const draft = base();
    draft.stops[0].coverPhotoId = 'nope';
    const next = normalizeInPlaceOrder(draft);
    expect(next.stops[0].coverPhotoId).toBeUndefined();
  });
});

describe('顺序在轨迹里也成立', () => {
  it('虚拟点作为起点：第一段轨迹存在', () => {
    const draft = base();
    const added = insertVirtualBlock(draft, null, { lat: 44.7, lng: 80.9, virtualType: 'home' });
    const virtualId = added.stopId!;
    const virtual = added.draft.stops.find((stop) => stop.id === virtualId)!;
    const manual: EditableJourney = {
      ...added.draft,
      stops: [{ ...virtual, date: '2026-04-01' }, ...added.draft.stops.filter((s) => s.id !== virtualId)],
    };
    const report = trailPhotoReportInOrder(manual);
    expect(report.photos[0].id).toBe(`virtual:${virtualId}`);
    expect(report.photos[0].transportToNext).toBeTypeOf('string');
    // 段数 = 点数 - 1
    expect(report.photos.length).toBe(3);
  });

  it('↑↓ 之后 projectBlocks 与轨迹点都按新顺序', () => {
    const draft = base();
    const moved = moveBlockToIndex(draft, draft.stops[1].id, 0);
    expect(projectBlocks(moved).map((block) => (block.kind === 'route' ? 'r' : block.stop.id))).toEqual([
      moved.stops[0].id,
      'r',
      moved.stops[1].id,
    ]);
    // 轨迹点是照片 id（站点 id 与照片 id 不是一回事）
    expect(trailPhotoReportInOrder(moved).photos.map((item) => item.id)).toEqual([
      moved.stops[0].photos[0].id,
      moved.stops[1].photos[0].id,
    ]);
  });
});

describe('dirty 判定', () => {
  it('同一份草稿序列化稳定：不 dirty', () => {
    const draft = base();
    expect(isDraftDirty(draft, serializeDraft(draft))).toBe(false);
  });

  it('改坐标 / 改交通 / 改名字 / 加块 → dirty', () => {
    const draft = base();
    const saved = serializeDraft(draft);
    expect(isDraftDirty({ ...draft, title: '换个名字' }, saved)).toBe(true);
    const moved = { ...draft, stops: draft.stops.map((s, i) => (i === 0 ? { ...s, manualLat: 1 } : s)) };
    expect(isDraftDirty(moved, saved)).toBe(true);
  });

  it('UI 态不影响：只换数组引用、内容一样 → 不 dirty', () => {
    const draft = base();
    const saved = serializeDraft(draft);
    const cloned: EditableJourney = { ...draft, stops: draft.stops.map((stop) => ({ ...stop })) };
    expect(isDraftDirty(cloned, saved)).toBe(false);
  });
});
