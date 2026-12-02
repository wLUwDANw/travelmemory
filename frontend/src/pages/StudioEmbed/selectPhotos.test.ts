/** `selectBridgePhotos` 的单测（Node 环境，纯函数，不碰 DOM）。
 *
 *  重点钉两件事：share 模式**只**传这趟行程的照片、且**保持行程顺序**。
 *  顺序错了回放会走回头路，而那种 bug 在界面上看不出"是顺序问题"。 */

import { describe, expect, it } from 'vitest';

import type { PhotoListItem } from '../../services/api/photos';
import type { TripView } from '../../services/api/trips';
import { userLibrary } from '../../services/api/photos';
import { selectBridgePhotos, toTripSummary } from './selectPhotos';

function photo(id: string): PhotoListItem {
  return {
    id,
    platform: 'web',
    hash: `hash-${id}`,
    takenAt: `2026-04-18T0${id.length}:00:00.000Z`,
    takenAtLocal: `2026-04-18 0${id.length}:00`,
    tzName: 'Asia/Shanghai',
    lat: 30.24,
    lng: 120.15,
    coordSystem: 'WGS84',
    locationSource: 'exif',
    hasLocation: true,
    locationConfidence: 1,
    caption: null,
    createdAt: '2026-04-19T00:00:00.000Z',
  };
}

function trip(photoIds: readonly string[]): TripView {
  return {
    id: 'trip-1',
    title: '洛阳两日',
    startedAt: '2026-04-18T00:00:00.000Z',
    endedAt: '2026-04-19T00:00:00.000Z',
    source: 'manual',
    itemCount: photoIds.length,
    items: photoIds.map((photoId, index) => ({
      id: `item-${index}`,
      photoId,
      takenAt: null,
      lat: null,
      lng: null,
      semanticTag: null,
      semanticLabel: null,
    })),
  };
}

describe('selectBridgePhotos', () => {
  it('track 模式：整个照片库，顺序不变', () => {
    const library = [photo('a'), photo('b'), photo('c')];
    const picked = selectBridgePhotos('track', undefined, library);
    expect(picked.map((item) => item.id)).toEqual(['a', 'b', 'c']);
  });

  it('track 模式返回副本：调用方排序不会改到 props', () => {
    const library = [photo('a'), photo('b')];
    const picked = selectBridgePhotos('track', undefined, library);
    picked.reverse();
    expect(library.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('share 模式：只取行程里的照片，且保持行程顺序（不是照片库顺序）', () => {
    const library = [photo('a'), photo('b'), photo('c')];
    const picked = selectBridgePhotos('share', trip(['c', 'a']), library);
    expect(picked.map((item) => item.id)).toEqual(['c', 'a']);
  });

  it('share 模式：行程里没有的照片不传', () => {
    const library = [photo('a'), photo('b'), photo('c')];
    const picked = selectBridgePhotos('share', trip(['b']), library);
    expect(picked.map((item) => item.id)).toEqual(['b']);
  });

  it('share 模式：行程引用了已删除的照片 → 跳过，不抛错', () => {
    const library = [photo('a')];
    const picked = selectBridgePhotos('share', trip(['a', 'gone']), library);
    expect(picked.map((item) => item.id)).toEqual(['a']);
  });

  it('share 模式：同一张照片在行程里出现两次 → 只传一次', () => {
    const library = [photo('a'), photo('b')];
    const picked = selectBridgePhotos('share', trip(['a', 'b', 'a']), library);
    expect(picked.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('share 模式没有 trip（异常调用）→ 空数组，不抛错', () => {
    expect(selectBridgePhotos('share', undefined, [photo('a')])).toEqual([]);
  });

  it('空照片库 / 空行程 → 空数组', () => {
    expect(selectBridgePhotos('track', undefined, [])).toEqual([]);
    expect(selectBridgePhotos('share', trip([]), [])).toEqual([]);
  });
});

describe('演示占位照片隔离（阶段 22.1）', () => {
  it('platform=demo 的行不进照片库，也不传给小应用', () => {
    const seeded = { ...photo('seed'), platform: 'demo' };
    const mine = photo('mine');
    const library = [seeded, mine];

    // 用户照片库只剩自己导入的那张（用户原话："我照片库里应该就是我导入的图片"）
    expect(userLibrary(library).map((item) => item.id)).toEqual(['mine']);
    // 传给小应用的也不能带演示行：它们没有缩略图，传过去只会被丢弃
    expect(selectBridgePhotos('track', undefined, library).map((item) => item.id)).toEqual(['mine']);
  });

  it('老后端不返回 platform 时按用户照片处理（宁可多显示，也不误藏）', () => {
    const legacy = { ...photo('legacy'), platform: 'web' };
    expect(userLibrary([legacy])).toHaveLength(1);
  });
});

describe('行程摘要（协议 4）', () => {
  it('张数、有坐标张数、日期范围都从行程与照片库里算出来', () => {
    const library = [photo('a'), photo('b')];
    const view = trip(['a', 'b']);
    // 只有第一项有坐标：mapped 应该只数到 1
    view.items[0] = { ...view.items[0], lat: 34.6, lng: 112.4 };

    const summary = toTripSummary(view, library);
    expect(summary.id).toBe('trip-1');
    expect(summary.title).toBe('洛阳两日');
    expect(summary.photoCount).toBe(2);
    expect(summary.mappedPhotoCount).toBe(1);
    expect(summary.coverDateStart).toBe('2026-04-18');
    expect(summary.coverDateEnd).toBe('2026-04-18');
  });
});
