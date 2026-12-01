/** `editorModel` 的契约测试（阶段 18 / W18-1）。
 *
 * 重点不是"函数能跑"，而是四条产品承诺：
 *   1. 导入分组与导出分组一致（不多站、不少站）；
 *   2. 无坐标照片**跳过而不是编造坐标**；
 *   3. 手动坐标优先于 EXIF（否则画布拖不动）；
 *   4. 重排站点后，轨迹顺序真的跟着变（否则编辑等于无效）。
 */

import { describe, expect, it } from 'vitest';
import type { SystemPhoto } from '@travelmemory/photo-source';

import {
  addStopAt,
  appendPhotos,
  applyStopMove,
  bundleToDraft,
  createEmptyDraft,
  draftFromSystemPhotos,
  draftToBundle,
  draftToExportPhotos,
  draftToTrailPhotos,
  hasCoordinate,
  normalize,
  removePhoto,
  removeStop,
  renameStop,
  reorderStops,
  resetStopLocation,
  setPhotoLocation,
  setStopDate,
  setTransport,
  stopCoordinate,
  trailPhotoReport,
  unplacedPhotoIds,
} from './editorModel';

function photo(over: Partial<SystemPhoto> & { id: string; name: string }): SystemPhoto {
  return {
    bytes: new ArrayBuffer(0),
    thumbnailDataUrl: 'data:image/jpeg;base64,AAA',
    ...over,
  };
}

/** 两天、三站：A（4/18）、B（4/18）、C（4/19）。 */
function threeStops() {
  return draftFromSystemPhotos([
    photo({ id: 'p1', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
    photo({ id: 'p2', name: '灵隐寺.jpg', takenAt: '2026-04-18T05:00:00.000Z', lat: 30.24, lng: 120.1 }),
    photo({ id: 'p3', name: '乌镇.jpg', takenAt: '2026-04-19T02:00:00.000Z', lat: 30.74, lng: 120.49 }),
  ]);
}

describe('draftFromSystemPhotos —— 分组', () => {
  it('按 UTC 日期分天，同名连拍合成一站', () => {
    const draft = draftFromSystemPhotos([
      photo({ id: 'a', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
      photo({ id: 'b', name: '西湖.jpg', takenAt: '2026-04-18T02:00:00.000Z', lat: 30.26, lng: 120.16 }),
      photo({ id: 'c', name: '乌镇.jpg', takenAt: '2026-04-19T01:00:00.000Z', lat: 30.74, lng: 120.49 }),
    ]);
    expect(draft.stops.map((stop) => stop.name)).toEqual(['西湖', '乌镇']);
    expect(draft.stops[0].photos.map((item) => item.id)).toEqual(['a', 'b']);
    expect(draft.stops.map((stop) => stop.date)).toEqual(['2026-04-18', '2026-04-19']);
    expect(draft.stops.map((stop) => stop.order)).toEqual([0, 0]);
  });

  it('没有时间的照片排最后，且不丢', () => {
    const draft = draftFromSystemPhotos([
      photo({ id: 'late', name: '没时间.jpg' }),
      photo({ id: 'a', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
    ]);
    expect(draft.stops.map((stop) => stop.name)).toEqual(['西湖', '没时间']);
    expect(draft.stops[1].date).toBe('');
  });

  it('空输入 → 空草稿，不是 null', () => {
    expect(createEmptyDraft().stops).toEqual([]);
    expect(draftFromSystemPhotos([]).stops).toEqual([]);
  });
});

describe('坐标：手动优先，都没有就跳过', () => {
  it('没有 manual 时用第一张有坐标的照片', () => {
    const draft = threeStops();
    expect(stopCoordinate(draft.stops[0])).toEqual({ lat: 30.25, lng: 120.15 });
  });

  it('manual 一旦存在就压过 EXIF', () => {
    const draft = threeStops();
    const moved = applyStopMove(draft, draft.stops[0].id, 31.0, 121.0);
    expect(stopCoordinate(moved.stops[0])).toEqual({ lat: 31, lng: 121 });
    // 照片自己的坐标不该被改掉：EXIF 是事实，手动只是"这一站的落点"
    expect(moved.stops[0].photos[0].lat).toBe(30.25);
  });

  it('resetStopLocation 回到跟随 EXIF', () => {
    const draft = threeStops();
    const id = draft.stops[0].id;
    const reset = resetStopLocation(applyStopMove(draft, id, 31, 121), id);
    expect(stopCoordinate(reset.stops[0])).toEqual({ lat: 30.25, lng: 120.15 });
  });

  it('无坐标照片不进线，也不被编造坐标', () => {
    const draft = draftFromSystemPhotos([
      photo({ id: 'a', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
      photo({ id: 'n1', name: '无坐标.jpg', takenAt: '2026-04-18T02:00:00.000Z' }),
    ]);
    const report = trailPhotoReport(draft);
    expect(report.photos.map((item) => item.id)).toEqual(['a']);
    expect(report.skippedIds).toEqual(['n1']);
    expect(unplacedPhotoIds(draft)).toEqual(['n1']);
    // 照片对象里根本没有坐标字段 —— 没有"补一个 0,0"这种事
    expect(hasCoordinate(report.photos[0].lat ?? undefined, report.photos[0].lng ?? undefined)).toBe(true);
  });

  it('整站无坐标但手动放了站 → 这一站的照片全部用站点坐标', () => {
    const draft = draftFromSystemPhotos([
      photo({ id: 'n1', name: '无坐标.jpg', takenAt: '2026-04-18T02:00:00.000Z' }),
    ]);
    expect(draftToTrailPhotos(draft)).toHaveLength(0);
    const placed = applyStopMove(draft, draft.stops[0].id, 30.5, 120.5);
    const photos = draftToTrailPhotos(placed);
    expect(photos).toHaveLength(1);
    expect(photos[0].lat).toBe(30.5);
    expect(photos[0].locationSource).toBe('manual');
  });
});

describe('draftToTrailPhotos —— 顺序与交通方式', () => {
  it('时间戳按草稿顺序重排：把第三站拖到第一天，轨迹顺序真的变', () => {
    let draft = threeStops();
    // 把「乌镇」（4/19）改到 4/18，并挪到第一位
    draft = setStopDate(draft, draft.stops[2].id, '2026-04-18');
    draft = reorderStops(draft, draft.stops.find((stop) => stop.name === '乌镇')!.id, 0);
    expect(draft.stops.map((stop) => stop.name)).toEqual(['乌镇', '西湖', '灵隐寺']);

    const photos = draftToTrailPhotos(draft);
    expect(photos.map((item) => item.id)).toEqual(['p3', 'p1', 'p2']);
    // 严格递增 —— 否则内核会按时间重新排回原顺序
    for (let i = 1; i < photos.length; i += 1) {
      expect(photos[i].takenAt).toBeGreaterThan(photos[i - 1].takenAt);
    }
  });

  it('没动过的行程，时间戳逐字不变', () => {
    const photos = draftToTrailPhotos(threeStops());
    expect(photos.map((item) => item.takenAt)).toEqual([
      Date.parse('2026-04-18T01:00:00.000Z'),
      Date.parse('2026-04-18T05:00:00.000Z'),
      Date.parse('2026-04-19T02:00:00.000Z'),
    ]);
  });

  it('交通方式只写在每站最后一张上，不串到站内其他照片', () => {
    const draft = draftFromSystemPhotos([
      photo({ id: 'a', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
      photo({ id: 'b', name: '西湖.jpg', takenAt: '2026-04-18T02:00:00.000Z', lat: 30.26, lng: 120.16 }),
      photo({ id: 'c', name: '乌镇.jpg', takenAt: '2026-04-19T01:00:00.000Z', lat: 30.74, lng: 120.49 }),
    ]);
    const moved = setTransport(draft, draft.stops[0].id, 'flight');
    const photos = draftToTrailPhotos(moved);
    // 站内第一张不写交通方式（内核按"继承上一段"处理），最后一张才是离站那一段
    expect(photos[0].transportToNext).toBeUndefined();
    expect(photos[1].transportToNext).toBe('flight');
    // 下一站不受影响
    expect(photos[2].transportToNext).toBe(draft.stops[1].transportToNext);
  });

  it('改一个站的交通方式不影响别的站', () => {
    const draft = threeStops();
    const moved = setTransport(draft, draft.stops[1].id, 'train');
    expect(moved.stops[0].transportToNext).toBe(draft.stops[0].transportToNext);
    expect(moved.stops[1].transportToNext).toBe('train');
    expect(moved.stops[2].transportToNext).toBe(draft.stops[2].transportToNext);
  });
});

describe('不可变编辑', () => {
  it('每个操作都返回新对象，原草稿不动', () => {
    const draft = threeStops();
    const snapshot = JSON.stringify(draft);
    const id = draft.stops[0].id;
    applyStopMove(draft, id, 1, 2);
    reorderStops(draft, id, 1);
    renameStop(draft, id, '新名字');
    setTransport(draft, id, 'walk');
    removePhoto(draft, 'p1');
    removeStop(draft, id);
    expect(JSON.stringify(draft)).toBe(snapshot);
  });

  it('removePhoto 保留空站点（画布可以先放站后补照片）', () => {
    const draft = threeStops();
    const after = removePhoto(draft, draft.stops[0].photos[0].id);
    expect(after.stops).toHaveLength(3);
    expect(after.stops[0].photos).toHaveLength(0);
  });

  it('reorderStops 只在同一天内移动，并重编号 order', () => {
    const draft = threeStops();
    const sameDay = draft.stops.filter((stop) => stop.date === '2026-04-18');
    const after = reorderStops(draft, sameDay[1].id, 0);
    expect(after.stops.filter((stop) => stop.date === '2026-04-18').map((stop) => stop.name)).toEqual([
      '灵隐寺',
      '西湖',
    ]);
    expect(after.stops.filter((stop) => stop.date === '2026-04-18').map((stop) => stop.order)).toEqual([0, 1]);
  });

  it('normalize 是幂等的', () => {
    const draft = threeStops();
    expect(normalize(normalize(draft))).toEqual(normalize(draft));
  });

  it('renameStop 拒绝空名字（不会把站点变成无名）', () => {
    const draft = threeStops();
    expect(renameStop(draft, draft.stops[0].id, '   ')).toBe(draft);
  });

  it('addStopAt 建空站，日期跟随最后一站', () => {
    const draft = addStopAt(threeStops(), 30.9, 121.1, '外滩');
    const last = draft.stops[draft.stops.length - 1];
    expect(last.name).toBe('外滩');
    expect(last.photos).toHaveLength(0);
    expect(stopCoordinate(last)).toEqual({ lat: 30.9, lng: 121.1 });
    expect(last.date).toBe('2026-04-19');
  });
});

describe('journey 包互转', () => {
  it('草稿 → bundle：标题、天数、地点名都保留', () => {
    const bundle = draftToBundle(threeStops(), '2026-04-20T00:00:00.000Z');
    expect(bundle.title).toBe('我的旅程');
    expect(bundle.exportedAt).toBe('2026-04-20T00:00:00.000Z');
    expect(bundle.days.map((day) => day.date)).toEqual(['2026-04-18', '2026-04-19']);
    expect(bundle.days[0].places.map((place) => place.name)).toEqual(['西湖', '灵隐寺']);
    expect(bundle.days[0].places[0].photos[0].thumbnailDataUrl).toContain('data:image');
  });

  it('bundle → 草稿：坐标与日期回得来', () => {
    const draft = bundleToDraft(draftToBundle(threeStops()));
    expect(draft.stops.map((stop) => stop.name)).toEqual(['西湖', '灵隐寺', '乌镇']);
    expect(draft.stops.map((stop) => stop.date)).toEqual(['2026-04-18', '2026-04-18', '2026-04-19']);
    expect(stopCoordinate(draft.stops[2])).toEqual({ lat: 30.74, lng: 120.49 });
  });

  it('无坐标照片仍在 bundle 里（相册是相册，轨迹是轨迹）', () => {
    const draft = draftFromSystemPhotos([
      photo({ id: 'a', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
      photo({ id: 'n1', name: '无坐标.jpg', takenAt: '2026-04-18T02:00:00.000Z' }),
    ]);
    const bundle = draftToBundle(draft);
    const ids = bundle.days.flatMap((day) => day.places.flatMap((place) => place.photos.map((item) => item.id)));
    expect(ids).toEqual(['a', 'n1']);
    expect(draftToTrailPhotos(draft).map((item) => item.id)).toEqual(['a']);
  });

  it('导出照片顺序与草稿一致，坐标遵守手动优先', () => {
    const draft = applyStopMove(threeStops(), threeStops().stops[2].id, 31.5, 121.5);
    const exported = draftToExportPhotos(draft);
    expect(exported.map((item) => item.id)).toEqual(['p1', 'p2', 'p3']);
    expect(exported[2]).toMatchObject({ lat: 31.5, lng: 121.5 });
  });
});

describe('appendPhotos —— 「＋ 照片」追加（阶段 20）', () => {
  it('同一天同名并进已有站，不新建站', () => {
    const draft = draftFromSystemPhotos([
      photo({ id: 'p1', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
    ]);
    const next = appendPhotos(draft, [
      photo({ id: 'p2', name: '西湖.jpg', takenAt: '2026-04-18T03:00:00.000Z', lat: 30.26, lng: 120.16 }),
    ]);

    expect(next.stops).toHaveLength(1);
    expect(next.stops[0].photos.map((item) => item.id)).toEqual(['p1', 'p2']);
  });

  it('不同日期新建一站，且排在当天末尾（不重排已有编排）', () => {
    const draft = draftFromSystemPhotos([
      photo({ id: 'p1', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 }),
    ]);
    const next = appendPhotos(draft, [
      photo({ id: 'p2', name: '乌镇.jpg', takenAt: '2026-04-19T02:00:00.000Z', lat: 30.74, lng: 120.49 }),
    ]);

    expect(next.stops.map((stop) => stop.name)).toEqual(['西湖', '乌镇']);
    expect(next.stops[1].date).toBe('2026-04-19');
    // 新站不能把第一站的交通方式改掉
    expect(next.stops[0].transportToNext).toBe(draft.stops[0].transportToNext);
  });

  it('重复 id 直接跳过（重连/重复导入不会翻倍）', () => {
    const one = photo({ id: 'p1', name: '西湖.jpg', takenAt: '2026-04-18T01:00:00.000Z', lat: 30.25, lng: 120.15 });
    const draft = draftFromSystemPhotos([one]);
    const next = appendPhotos(draft, [one]);

    expect(next).toBe(draft);
    expect(next.stops[0].photos).toHaveLength(1);
  });

  it('没有坐标的照片照样能加进来（只是不上轨迹）', () => {
    const draft = createEmptyDraft();
    const next = appendPhotos(draft, [photo({ id: 'p9', name: '无定位.jpg' })]);

    expect(next.stops).toHaveLength(1);
    expect(stopCoordinate(next.stops[0])).toBeNull();
    expect(unplacedPhotoIds(next)).toEqual(['p9']);
  });
});

describe('setPhotoLocation —— 补单张照片的坐标（阶段 20）', () => {
  it('写的是照片坐标，站点随之有位置', () => {
    const draft = draftFromSystemPhotos([photo({ id: 'p1', name: '西湖.jpg' })]);
    expect(stopCoordinate(draft.stops[0])).toBeNull();

    const next = setPhotoLocation(draft, 'p1', 30.25, 120.15);
    expect(stopCoordinate(next.stops[0])).toEqual({ lat: 30.25, lng: 120.15 });
  });

  it('站点已经有手动坐标时，补照片不改变站点落点（手动优先不被拽回去）', () => {
    let draft = draftFromSystemPhotos([photo({ id: 'p1', name: '西湖.jpg' })]);
    draft = applyStopMove(draft, draft.stops[0].id, 31.0, 121.0);

    const next = setPhotoLocation(draft, 'p1', 30.25, 120.15);
    expect(stopCoordinate(next.stops[0])).toEqual({ lat: 31.0, lng: 121.0 });
    expect(next.stops[0].photos[0].lat).toBe(30.25);
  });

  it('不存在的照片 → 原样返回（同一个引用，不产生无意义的历史）', () => {
    const draft = draftFromSystemPhotos([photo({ id: 'p1', name: '西湖.jpg' })]);
    expect(setPhotoLocation(draft, 'nope', 30, 120)).toBe(draft);
  });

  it('非法坐标（NaN）不写入', () => {
    const draft = draftFromSystemPhotos([photo({ id: 'p1', name: '西湖.jpg' })]);
    expect(setPhotoLocation(draft, 'p1', Number.NaN, 120)).toBe(draft);
  });
});
