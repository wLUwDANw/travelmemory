/** 草稿级动作（阶段 22.2）：顺序、清空、移除、组封面。
 *
 * 这些都是"右键菜单点下去会发生什么"的最后一步，所以断言写成"草稿长什么样"，
 * 而不是"某个按钮被点了几次"—— 前者能覆盖撤销/重做的正确性，后者不能。
 */

import { describe, expect, it } from 'vitest';
import type { SystemPhoto } from '@travelmemory/photo-source';

import {
  clearDraft,
  clusterCoverPhotoId,
  draftFromSystemPhotos,
  ensureTransportDefaults,
  insertStopAfter,
  moveStop,
  moveStopToEdge,
  moveStopToIndex,
  removePhotoFromDraft,
  setClusterCover,
  setTransport,
  type EditableJourney,
} from './editorModel';

function photo(id: string, name: string, day: number, lat = 30 + day * 0.1): SystemPhoto {
  return {
    id,
    bytes: new ArrayBuffer(0),
    name,
    thumbnailDataUrl: 'data:image/jpeg;base64,AAA',
    takenAt: new Date(Date.UTC(2026, 3, 10 + day, 2)).toISOString(),
    lat,
    lng: 120 + day * 0.1,
  };
}

function draft(): EditableJourney {
  return draftFromSystemPhotos([
    photo('p1', '西湖.jpg', 0),
    photo('p2', '乌镇.jpg', 1),
    photo('p3', '黄山.jpg', 2),
  ]);
}

describe('clearDraft', () => {
  it('返回空草稿，保留标题，且不改入参', () => {
    const before = draft();
    const after = clearDraft(before);

    expect(after.stops).toEqual([]);
    expect(after.title).toBe(before.title);
    expect(before.stops).toHaveLength(3);
  });

  it('本来就是空的时候返回同一个引用（不产生无意义的历史）', () => {
    const empty = clearDraft(draft());
    expect(clearDraft(empty)).toBe(empty);
  });
});

describe('顺序', () => {
  it('前移一位', () => {
    const before = draft();
    const after = moveStop(before, before.stops[1].id, 'up');
    expect(after.stops.map((stop) => stop.name)).toEqual(['乌镇', '西湖', '黄山']);
    // 入参没被改
    expect(before.stops.map((stop) => stop.name)).toEqual(['西湖', '乌镇', '黄山']);
  });

  it('第一站不能再前移 / 最后一站不能再后移', () => {
    const before = draft();
    expect(moveStop(before, before.stops[0].id, 'up')).toBe(before);
    expect(moveStop(before, before.stops[2].id, 'down')).toBe(before);
  });

  it('移到最前 / 最后', () => {
    const before = draft();
    const toFront = moveStopToEdge(before, before.stops[2].id, 'first');
    expect(toFront.stops.map((stop) => stop.name)).toEqual(['黄山', '西湖', '乌镇']);

    const toBack = moveStopToEdge(before, before.stops[0].id, 'last');
    expect(toBack.stops.map((stop) => stop.name)).toEqual(['乌镇', '黄山', '西湖']);
  });

  it('跨天移动也成立：位置决定日期，normalize 不会把它排回去', () => {
    const before = draft();
    const moved = moveStopToIndex(before, before.stops[2].id, 0);
    expect(moved.stops[0].name).toBe('黄山');
    // 三站仍然各自落在不同的日期槽里（顺序与日期都不冲突）
    expect(new Set(moved.stops.map((stop) => stop.date)).size).toBe(3);
  });

  it('no-op 时返回同一个引用', () => {
    const before = draft();
    expect(moveStopToIndex(before, before.stops[1].id, 1)).toBe(before);
  });
});

describe('removePhotoFromDraft', () => {
  it('删掉最后一站唯一一张照片时，空站一并清掉', () => {
    const before = draft();
    const after = removePhotoFromDraft(before, 'p3');
    expect(after.stops.map((stop) => stop.name)).toEqual(['西湖', '乌镇']);
  });

  it('同站还有别的照片时只删照片，站点保留', () => {
    const base = draftFromSystemPhotos([
      { ...photo('a', '西湖.jpg', 0), takenAt: new Date(Date.UTC(2026, 3, 10, 2)).toISOString() },
      { ...photo('b', '西湖.jpg', 0), takenAt: new Date(Date.UTC(2026, 3, 10, 3)).toISOString() },
    ]);
    expect(base.stops).toHaveLength(1);
    const after = removePhotoFromDraft(base, 'a');
    expect(after.stops).toHaveLength(1);
    expect(after.stops[0].photos.map((item) => item.id)).toEqual(['b']);
  });

  it('不存在的 id 原样返回', () => {
    const before = draft();
    expect(removePhotoFromDraft(before, 'nope')).toBe(before);
  });
});

describe('交通方式', () => {
  it('ensureTransportDefaults 把缺的补成自驾，已有值不动', () => {
    const before = draft();
    const broken: EditableJourney = {
      ...before,
      stops: before.stops.map((stop, index) =>
        index === 0 ? { ...stop, transportToNext: undefined as never } : stop,
      ),
    };
    const after = ensureTransportDefaults(broken);
    expect(after.stops[0].transportToNext).toBe('drive');
    expect(after.stops[1].transportToNext).toBe(before.stops[1].transportToNext);
  });

  it('setTransport 只改 transportToNext', () => {
    const before = draft();
    const target = before.stops[0];
    const after = setTransport(before, target.id, 'train');
    expect(after.stops[0].transportToNext).toBe('train');
    expect(after.stops[0].name).toBe(target.name);
    expect(after.stops[0].photos).toEqual(target.photos);
  });
});

describe('insertStopAfter', () => {
  it('插在指定站之后，日期跟随被插入的那一站', () => {
    const before = draft();
    const result = insertStopAfter(before, before.stops[0].id, 30.5, 120.5, '中途站');
    expect(result.stopId).not.toBeNull();
    expect(result.draft.stops.map((stop) => stop.name)).toEqual([
      '西湖',
      '中途站',
      '乌镇',
      '黄山',
    ]);
    expect(result.draft.stops[1].date).toBe(before.stops[0].date);
  });

  it('非法坐标不插入', () => {
    const before = draft();
    const result = insertStopAfter(before, before.stops[0].id, Number.NaN, 120);
    expect(result.stopId).toBeNull();
    expect(result.draft).toBe(before);
  });
});

describe('组封面', () => {
  it('两个及以上成员才允许设封面；设完组变成手动组', () => {
    const before = draft();
    const result = setClusterCover(before, [before.stops[0].id, before.stops[1].id], 'p2');
    expect(result.clusterId).not.toBeNull();
    const clusterId = result.clusterId as string;
    expect(result.draft.stops[0].clusterId).toBe(clusterId);
    expect(clusterCoverPhotoId(result.draft, clusterId)).toBe('p2');
    // 单站设封面没有意义（没有"组"）
    expect(setClusterCover(before, [before.stops[0].id], 'p1').clusterId).toBeNull();
  });

  it('封面必须是组内成员的照片', () => {
    const before = draft();
    const result = setClusterCover(before, [before.stops[0].id, before.stops[1].id], 'p3');
    expect(result.clusterId).toBeNull();
    expect(result.draft).toBe(before);
  });

  it('删掉封面照片后，封面记录被一起清掉（避免气泡取一张不存在的图）', () => {
    const before = draft();
    const grouped = setClusterCover(before, [before.stops[0].id, before.stops[1].id], 'p2');
    const after = removePhotoFromDraft(grouped.draft, 'p2');
    expect(clusterCoverPhotoId(after, grouped.clusterId as string)).toBeUndefined();
  });
});
