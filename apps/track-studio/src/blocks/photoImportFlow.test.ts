/** 导入链路：单次构造 + 每次都能自动补坐标（阶段 22 重构版 5.0 §3）。
 *
 * 上一版的 bug 是"App 调了两次 appendPhotoBlocks"：两次新块 id 不同，
 * `autoLocateStopId` 指向第一次的块，最终草稿里是第二次的块。
 * 这里从 `applyPhotoImport` 这一层断死：返回的 draft 就是 commit 的对象，
 * `autoLocateStopId` 必须能在**这个 draft** 里找到且确实无坐标。
 */

import { describe, expect, it } from 'vitest';

import { applyPhotoImport, blockCoordinate } from './model';
import { createEmptyDraft, type EditableJourney } from '../core/editorModel';
import type { SystemPhoto } from '@travelmemory/photo-source';

function photo(id: string, withCoords: boolean): SystemPhoto {
  return {
    id,
    bytes: new ArrayBuffer(0),
    name: `${id}.jpg`,
    thumbnailDataUrl: 'data:image/jpeg;base64,AAA',
    takenAt: '2026-05-01T02:00:00.000Z',
    ...(withCoords ? { lat: 44.6, lng: 81.0 } : {}),
  };
}

function run(draft: EditableJourney, id: string, withCoords: boolean) {
  return applyPhotoImport(draft, [photo(id, withCoords)]);
}

describe('applyPhotoImport', () => {
  it('无坐标：返回的 autoLocateStopId 在返回的 draft 里，且确实没有坐标', () => {
    const result = run(createEmptyDraft('t'), 'a', false);
    expect(result.autoLocateStopId).toBe(result.stopIds[0]);
    const stop = result.draft.stops.find((item) => item.id === result.autoLocateStopId);
    expect(stop).toBeDefined();
    expect(blockCoordinate(stop!)).toBeNull();
  });

  it('有 EXIF 坐标：不要求补坐标', () => {
    const result = run(createEmptyDraft('t'), 'b', true);
    expect(result.autoLocateStopId).toBeNull();
  });

  it('连续三次导入：每次都给出**新的**目标 id，且都能在各自 draft 里找到', () => {
    let draft = createEmptyDraft('t');
    const targets: string[] = [];
    for (const id of ['a', 'b', 'c']) {
      const result = run(draft, id, false);
      expect(result.autoLocateStopId).not.toBeNull();
      expect(result.draft.stops.some((stop) => stop.id === result.autoLocateStopId)).toBe(true);
      targets.push(result.autoLocateStopId!);
      draft = result.draft;
    }
    // 三次是三个不同的块，不是同一个 id 反复指向（旧实现会指向不存在的块）
    expect(new Set(targets).size).toBe(3);
    expect(draft.stops).toHaveLength(3);
  });

  it('加到已有无坐标块：autoLocate 指向那一块', () => {
    const first = run(createEmptyDraft('t'), 'a', false);
    const target = first.stopIds[0];
    const second = applyPhotoImport(first.draft, [photo('a2', false)], target);
    expect(second.autoLocateStopId).toBe(target);
    expect(second.draft.stops).toHaveLength(1);
  });

  it('加到已有有坐标块：不弹', () => {
    const first = run(createEmptyDraft('t'), 'a', true);
    const target = first.stopIds[0];
    const second = applyPhotoImport(first.draft, [photo('a2', true)], target);
    expect(second.autoLocateStopId).toBeNull();
  });

  it('批量多块都无坐标：只给第一个', () => {
    const result = applyPhotoImport(createEmptyDraft('t'), [photo('a', false), photo('b', false)]);
    expect(result.draft.stops).toHaveLength(1); // 一次导入 = 一个块
    expect(result.autoLocateStopId).toBe(result.stopIds[0]);
  });

  it('空导入：原样返回，不产生新块', () => {
    const draft = createEmptyDraft('t');
    const result = applyPhotoImport(draft, []);
    expect(result.draft).toBe(draft);
    expect(result.autoLocateStopId).toBeNull();
  });
});
