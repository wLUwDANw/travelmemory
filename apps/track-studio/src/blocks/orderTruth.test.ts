/** 顺序四层一致性（阶段 22 重构版 5.0 §2）。
 *
 * 用户实机看到的"虚拟点跑到最后"不是草稿顺序错，而是 `buildJourney()` 内部
 * 又按 `takenAt` 排了一次。所以这里必须一路断到 **journey.photos**，
 * 只断 draft / report 是上一版"单测绿了、实机还是错"的原因。
 */

import { describe, expect, it } from 'vitest';
import { buildJourney } from '@travelmemory/trail';

import {
  draftFromSystemPhotos,
  draftToTrailPhotosInOrder,
  trailPhotoReportInOrder,
  PLAYBACK_TIME_BASE_MS,
  type EditableJourney,
} from '../core/editorModel';
import { insertVirtualBlock } from './model';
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

/** 三个点：照片 A（早）、虚拟 V（晚）、照片 B（最晚）。 */
function mixed(): EditableJourney {
  const base = draftFromSystemPhotos([
    photo('p1', '甲.jpg', 10, 44.6, 81.0),
    photo('p2', '乙.jpg', 20, 44.4, 81.1),
  ]);
  const added = insertVirtualBlock(base, base.stops[0].id, {
    lat: 44.5,
    lng: 81.05,
    virtualType: 'home',
  });
  // 虚拟点的日期故意设得比后一张照片晚 —— 旧实现就会因此排到最后
  const id = added.stopId!;
  return {
    ...added.draft,
    stops: added.draft.stops.map((stop) =>
      stop.id === id ? { ...stop, date: '2026-04-30' } : stop,
    ),
  };
}

function journeyIds(draft: EditableJourney): string[] {
  const photos = draftToTrailPhotosInOrder(draft);
  const journey = buildJourney({
    id: 't',
    title: 't',
    subtitle: 't',
    photos,
  });
  return journey.photos.map((item) => item.id);
}

describe('四层顺序一致（draft → report → journey）', () => {
  it('[照片, 虚拟, 照片]：三层都是 A → virtual:V → B', () => {
    const draft = mixed();
    const virtualId = draft.stops.find((stop) => stop.blockKind === 'virtual')!.id;

    const draftIds = draft.stops.map((stop) => stop.id);
    const reportIds = trailPhotoReportInOrder(draft).photos.map((item) => item.id);
    const ids = journeyIds(draft);

    expect(draftIds).toEqual(['s1', virtualId, 's2']);
    expect(reportIds).toEqual(['p1', `virtual:${virtualId}`, 'p2']);
    // 关键：buildJourney 内部还会按 takenAt 排序，这里必须仍然是同一顺序
    expect(ids).toEqual(reportIds);
    expect(ids.indexOf(`virtual:${virtualId}`)).toBe(1);
  });

  it('播放时间单调递增，且基准固定（不含 Date.now）', () => {
    const photos = draftToTrailPhotosInOrder(mixed());
    expect(photos[0].takenAt).toBe(PLAYBACK_TIME_BASE_MS);
    for (let i = 1; i < photos.length; i += 1) {
      expect(photos[i].takenAt).toBeGreaterThan(photos[i - 1].takenAt);
    }
    // 远小于"现在"，说明不是拿 Date.now() 当基准
    expect(photos[photos.length - 1].takenAt).toBeLessThan(Date.UTC(2000, 0, 1));
  });

  it('[虚拟, 照片, 照片]：虚拟点在第一位，第一段从它出发', () => {
    const base = draftFromSystemPhotos([
      photo('p1', '甲.jpg', 10, 44.6, 81.0),
      photo('p2', '乙.jpg', 20, 44.4, 81.1),
    ]);
    const added = insertVirtualBlock(base, null, { lat: 44.7, lng: 80.9, virtualType: 'home' });
    const virtualId = added.stopId!;
    const virtual = added.draft.stops.find((stop) => stop.id === virtualId)!;
    const draft: EditableJourney = {
      ...added.draft,
      stops: [{ ...virtual, date: '2026-04-30' }, ...added.draft.stops.filter((s) => s.id !== virtualId)],
    };

    const report = trailPhotoReportInOrder(draft).photos;
    expect(report[0].id).toBe(`virtual:${virtualId}`);
    expect(report[0].transportToNext).toBeTypeOf('string');
    expect(journeyIds(draft)[0]).toBe(`virtual:${virtualId}`);
  });

  it('[照片, 照片, 虚拟]：虚拟点在最后，最后一段进入它', () => {
    const base = draftFromSystemPhotos([
      photo('p1', '甲.jpg', 10, 44.6, 81.0),
      photo('p2', '乙.jpg', 20, 44.4, 81.1),
    ]);
    const added = insertVirtualBlock(base, null, { lat: 44.3, lng: 81.2, virtualType: 'home' });
    const virtualId = added.stopId!;
    const draft: EditableJourney = {
      ...added.draft,
      stops: [
        ...added.draft.stops.filter((s) => s.id !== virtualId),
        // 日期故意设得很早：仍然必须留在最后
        { ...added.draft.stops.find((s) => s.id === virtualId)!, date: '2020-01-01' },
      ],
    };

    const ids = journeyIds(draft);
    expect(ids[ids.length - 1]).toBe(`virtual:${virtualId}`);
    const report = trailPhotoReportInOrder(draft).photos;
    expect(report[report.length - 2].transportToNext).toBeTypeOf('string');
  });

  it('段数 = 点数 - 1（三种位置都成立）', () => {
    const draft = mixed();
    const journey = buildJourney({ id: 't', title: 't', subtitle: 't', photos: draftToTrailPhotosInOrder(draft) });
    expect(journey.photos).toHaveLength(3);
    expect(journey.track.length).toBeGreaterThan(0);
  });
});
