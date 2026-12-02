/** 演示数据源（阶段 22.1）：演示照片必须**自带标记**，否则会混进用户照片库。
 *
 * 这条测试守的是一个用户体验事故：用户点"照片库"看到一排空白方块，
 * 以为是自己导入失败了 —— 实际上是演示行程的程序化渐变图。
 */

import { describe, expect, it } from 'vitest';

import {
  DEMO_TRIPS,
  demoPhotosForExport,
  demoSummaries,
  demoToDraft,
} from './demoSources';

describe('演示照片的标记', () => {
  it('每一张都标了 sourceKind=demo 且 hiddenInLibrary', () => {
    for (const trip of DEMO_TRIPS) {
      const photos = demoPhotosForExport(trip.photos);
      expect(photos.length).toBeGreaterThan(0);
      for (const photo of photos) {
        expect(photo.sourceKind).toBe('demo');
        expect(photo.hiddenInLibrary).toBe(true);
      }
    }
  });

  it('草稿里的照片沿用了标记（折成草稿不会把来源洗掉）', () => {
    const draft = demoToDraft('jiangnan-watertown');
    expect(draft).not.toBeNull();
    const photos = draft!.stops.flatMap((stop) => stop.photos);
    expect(photos.length).toBeGreaterThan(0);
    expect(photos.every((photo) => photo.sourceKind === 'demo')).toBe(true);
    expect(photos.every((photo) => photo.locationSource === 'demo')).toBe(true);
  });

  it('演示案例的 id 稳定（来源选择器与草稿都靠它对齐）', () => {
    expect(demoSummaries().map((item) => item.id).sort()).toEqual(
      DEMO_TRIPS.map((trip) => trip.id).sort(),
    );
    expect(demoToDraft('不存在的行程')).toBeNull();
  });
});
