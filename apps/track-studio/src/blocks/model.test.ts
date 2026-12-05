/** 积木模型与校验（阶段 22 重构版 §2 / §6 / §10）。
 *
 * 这两份是所有 UI 的地基：投影/编译错了，用户看到的是"顺序莫名其妙变了"；
 * 校验漏一条，用户能在"少一段轨迹"的状态下生成视频。
 */

import { describe, expect, it } from 'vitest';

import {
  addPhotosToBlock,
  appendPhotoBlocks,
  blockCoordinate,
  compileBlocks,
  insertPlaceBlock,
  insertVirtualBlock,
  isPointBlock,
  moveBlockToIndex,
  projectBlocks,
  removeBlock,
  renameBlock,
  setBlockCover,
  setRouteMode,
  setVirtualMeta,
  type Block,
} from './model';
import {
  hasBlockingIssues,
  summarizeIssues,
  validateBlocks,
  validateDraft,
} from './validate';
import { draftFromSystemPhotos, type EditableJourney } from '../core/editorModel';
import type { SystemPhoto } from '@travelmemory/photo-source';

function photo(id: string, name: string, day: number, lat?: number, lng?: number): SystemPhoto {
  return {
    id,
    bytes: new ArrayBuffer(0),
    name,
    thumbnailDataUrl: 'data:image/jpeg;base64,AAA',
    takenAt: new Date(Date.UTC(2026, 3, 10 + day, 2)).toISOString(),
    ...(typeof lat === 'number' ? { lat } : {}),
    ...(typeof lng === 'number' ? { lng } : {}),
  };
}

function draft(): EditableJourney {
  return draftFromSystemPhotos([
    photo('p1', '赛里木湖.jpg', 0, 44.6, 81.0),
    photo('p2', '果子沟.jpg', 0, 44.4, 81.1),
    photo('p3', '霍尔果斯.jpg', 1, 44.2, 80.4),
  ]);
}

describe('projectBlocks', () => {
  it('地点 / 轨迹交替，且轨迹的 mode 取自出发那一站', () => {
    const blocks = projectBlocks(draft());
    expect(blocks.map((block) => block.kind)).toEqual([
      'place',
      'route',
      'place',
      'route',
      'place',
    ]);
    const route = blocks[1];
    expect(route.kind).toBe('route');
    if (route.kind === 'route') {
      expect(route.fromId).toBe('s1');
      expect(route.toId).toBe('s2');
      expect(route.mode).toBe('drive');
    }
  });

  it('最后一块一定是地点（轨迹只在两点之间）', () => {
    const blocks = projectBlocks(draft());
    expect(isPointBlock(blocks[blocks.length - 1])).toBe(true);
  });

  it('虚拟点投影成 virtual 块', () => {
    const base = draft();
    const withVirtual = insertVirtualBlock(base, base.stops[0].id, {
      lat: 44.5,
      lng: 81.05,
      virtualType: 'lodging',
      note: '今晚住这里',
    });
    const blocks = projectBlocks(withVirtual.draft);
    expect(blocks.filter((block) => block.kind === 'virtual')).toHaveLength(1);
  });
});

describe('compileBlocks 与往返', () => {
  it('往返不丢字段（名称 / 照片 / 封面 / 坐标）', () => {
    const base = draft();
    base.stops[2].coverPhotoId = 'p3';
    const blocks = projectBlocks(base);
    const back = compileBlocks(blocks, base);

    expect(back.stops.map((stop) => stop.name)).toEqual(base.stops.map((stop) => stop.name));
    expect(back.stops.map((stop) => stop.photos.map((item) => item.id))).toEqual(
      base.stops.map((stop) => stop.photos.map((item) => item.id)),
    );
    expect(back.stops[2].coverPhotoId).toBe('p3');
    expect(back.stops[0].transportToNext).toBe('drive');
  });

  it('编译会丢掉视图时代的字段（clusterId / scopeHint / viewScopeOverride）', () => {
    const base = draft();
    base.viewScopeOverride = 'macro';
    base.stops[0].clusterId = 'c1';
    base.stops[0].scopeHint = 'macro';
    const back = compileBlocks(projectBlocks(base), base);
    expect(back.viewScopeOverride).toBeUndefined();
    expect(back.stops[0].clusterId).toBeUndefined();
    expect(back.stops[0].scopeHint).toBeUndefined();
  });

  it('孤立轨迹（首尾 / 挨着轨迹）被丢弃，不替用户编一段', () => {
    const base = draft();
    const blocks: Block[] = [
      { kind: 'route', id: 'route:x->y', fromId: 'x', toId: 'y', mode: 'bus' },
      ...projectBlocks(base),
      { kind: 'route', id: 'route:z->w', fromId: 'z', toId: 'w', mode: null },
    ];
    const back = compileBlocks(blocks, base);
    expect(back.stops).toHaveLength(3);
  });

  it('null 模式原样编译回来（不偷偷回填自驾）', () => {
    const base = draft();
    const blocks = projectBlocks(base).map((block) =>
      block.kind === 'route' ? { ...block, mode: null } : block,
    );
    const back = compileBlocks(blocks, base);
    expect(back.stops.every((stop) => stop.transportToNext === null || stop === back.stops[back.stops.length - 1])).toBe(true);
    expect(back.stops[0].transportToNext).toBeNull();
  });
});

describe('编辑动作', () => {
  it('插入地点：A→新 = 自驾，新→B 继承原来的走法', () => {
    const base = draft();
    base.stops[0].transportToNext = 'train';
    const { draft: next, stopId } = insertPlaceBlock(base, base.stops[0].id, { lat: 44.5, lng: 81.0 });
    expect(stopId).toBeTruthy();
    const index = next.stops.findIndex((stop) => stop.id === stopId);
    expect(index).toBe(1);
    expect(next.stops[0].transportToNext).toBe('drive');
    expect(next.stops[index].transportToNext).toBe('train');
  });

  it('插入虚拟点：带坐标、带图标、不带照片', () => {
    const base = draft();
    const { draft: next, stopId } = insertVirtualBlock(base, base.stops[0].id, {
      lat: 44.5,
      lng: 81.05,
      virtualType: 'fuel',
      note: '加油',
    });
    const created = next.stops.find((stop) => stop.id === stopId)!;
    expect(created.blockKind).toBe('virtual');
    expect(created.virtualType).toBe('fuel');
    // 名字是中文图标名，不是 key（否则轨迹条读成"A → fuel"）
    expect(created.name).toBe('加油');
    expect(created.note).toBe('加油');
    expect(created.photos).toHaveLength(0);
    expect(blockCoordinate(created)).toEqual({ lat: 44.5, lng: 81.05 });
  });

  it('移动块：位置决定顺序（也决定日期），一次调用返回新草稿', () => {
    const base = draft();
    const moved = moveBlockToIndex(base, base.stops[2].id, 0);
    expect(moved.stops[0].id).toBe(base.stops[2].id);
    expect(moved).not.toBe(base);
  });

  it('删除轨迹块 = 留空位（transportToNext = null），不删站', () => {
    const base = draft();
    const blocks = projectBlocks(base);
    const route = blocks[1];
    const next = removeBlock(base, route.id);
    expect(next.stops).toHaveLength(3);
    expect(next.stops[0].transportToNext).toBeNull();
  });

  it('改交通方式支持六种，也支持清空', () => {
    const base = draft();
    expect(setRouteMode(base, base.stops[0].id, 'coach').stops[0].transportToNext).toBe('coach');
    expect(setRouteMode(base, base.stops[0].id, 'bus').stops[0].transportToNext).toBe('bus');
    expect(setRouteMode(base, base.stops[0].id, null).stops[0].transportToNext).toBeNull();
  });

  it('改名：空名字不写回（不把块变成空标题）', () => {
    const base = draft();
    expect(renameBlock(base, 's1', '   ')).toBe(base);
    expect(renameBlock(base, 's1', '赛里木湖东岸').stops[0].name).toBe('赛里木湖东岸');
  });

  it('虚拟点改图标会同步标题；补充文本可清空', () => {
    const base = draft();
    const withVirtual = insertVirtualBlock(base, null, { virtualType: 'fuel', note: '加油' }).draft;
    const id = withVirtual.stops[withVirtual.stops.length - 1].id;
    const changed = setVirtualMeta(withVirtual, id, { virtualType: 'lodging', note: '' });
    const stop = changed.stops.find((item) => item.id === id)!;
    expect(stop.virtualType).toBe('lodging');
    expect(stop.name).toBe('住宿');
    expect(stop.note).toBeUndefined();
  });

  it('设封面：只接受这块里真实存在的照片', () => {
    const base = draft();
    expect(setBlockCover(base, 's1', 'p3')).toBe(base);
    expect(setBlockCover(base, 's1', 'p1').stops[0].coverPhotoId).toBe('p1');
  });

  it('加照片会真的挂到点击的那一块', () => {
    const base = draft();
    const extra = photo('p9', '新照片.jpg', 0, 44.61, 81.01);
    const next = addPhotosToBlock(base, 's1', [extra]);
    const target = next.stops.find((stop) => stop.id === 's1')!;
    expect(target.photos.some((item) => item.id === 'p9')).toBe(true);
    // 没有在别的块里留副本
    expect(next.stops.filter((stop) => stop.photos.some((item) => item.id === 'p9'))).toHaveLength(1);
  });
});

describe('校验规则', () => {
  const codes = (draftValue: EditableJourney): string[] =>
    validateDraft(draftValue).map((issue) => issue.code);

  it('正常草稿没有问题', () => {
    expect(validateDraft(draft())).toEqual([]);
  });

  it('两个地点之间缺轨迹 → missing-transport（清空 mode 造出来）', () => {
    const base = draft();
    const hollow = setRouteMode(base, base.stops[0].id, null);
    expect(codes(hollow)).toContain('missing-transport');
  });

  it('地点没坐标 → unplaced', () => {
    const base = draft();
    const moved = insertPlaceBlock(base, base.stops[0].id).draft;
    expect(codes(moved)).toContain('unplaced');
  });

  it('虚拟点带照片 → virtual-has-photo', () => {
    const base = draft();
    const withVirtual = insertVirtualBlock(base, base.stops[0].id, {
      lat: 44.5,
      lng: 81.05,
      virtualType: 'meal',
    }).draft;
    const id = withVirtual.stops[1].id;
    const dirty: EditableJourney = {
      ...withVirtual,
      stops: withVirtual.stops.map((stop) =>
        stop.id === id
          ? { ...stop, photos: [{ id: 'pz', name: 'x.jpg', thumbnailDataUrl: 'data:image/jpeg;base64,AAA' }] }
          : stop,
      ),
    };
    expect(codes(dirty)).toContain('virtual-has-photo');
  });

  it('地点没照片 → empty-place，只是提醒、不阻断', () => {
    const base = draft();
    const stones = insertPlaceBlock(base, base.stops[0].id, { lat: 44.5, lng: 81 }).draft;
    const issues = validateDraft(stones);
    const empty = issues.find((issue) => issue.code === 'empty-place');
    expect(empty?.severity).toBe('warning');
    expect(hasBlockingIssues([empty!])).toBe(false);
  });

  it('首尾是轨迹 → invalid-edge；轨迹挨轨迹 → missing-place', () => {
    const base = draft();
    const point = projectBlocks(base)[0];
    const weird: Block[] = [
      { kind: 'route', id: 'route:a', fromId: 'a', toId: 'b', mode: 'drive' },
      { kind: 'route', id: 'route:b', fromId: 'b', toId: 'c', mode: 'drive' },
      point,
    ];
    const found = validateBlocks(weird).map((issue) => issue.code);
    expect(found).toContain('invalid-edge');
    expect(found).toContain('missing-place');
  });

  it('汇总文案说清"几个要修 / 几条提醒"', () => {
    expect(summarizeIssues([])).toBe('没有发现问题');
    expect(summarizeIssues([{ code: 'unplaced', severity: 'warning', blockId: 's1', blockIndex: 0, message: 'x' }])).toBe('1 条提醒');
  });

  it('阻断级问题会让出口停下（hasBlockingIssues）', () => {
    const base = draft();
    const hollow = setRouteMode(base, base.stops[0].id, null);
    expect(hasBlockingIssues(validateDraft(hollow))).toBe(true);
  });
});

/* ── 重构版 3.0：加照片不能吞掉虚拟点 / 空块 ───────────────────── */

describe('加照片的吞块回归（重构版 3.0）', () => {
  /** [地点A, 虚拟V, 地点B]，B 有照片、A 也有，V 没有。 */
  function mixed(): EditableJourney {
    const base = draft();
    const withVirtual = insertVirtualBlock(base, base.stops[0].id, {
      lat: 44.5,
      lng: 81.05,
      virtualType: 'home',
    }).draft;
    return withVirtual;
  }

  it('给 B 加照片后：A / V / B 三块都在，顺序不变', () => {
    const base = mixed();
    const idsBefore = base.stops.map((stop) => stop.id);
    const target = base.stops[base.stops.length - 1];
    const extra = photo('p9', '新照片.jpg', 0, 44.61, 81.01);

    const next = addPhotosToBlock(base, target.id, [extra]);
    expect(next.stops.map((stop) => stop.id)).toEqual(idsBefore);
    expect(next.stops.find((stop) => stop.id === target.id)!.photos.some((p) => p.id === 'p9')).toBe(true);
    // 虚拟点还在（它就是被旧实现删掉的那一类）
    expect(next.stops.some((stop) => stop.blockKind === 'virtual')).toBe(true);
  });

  it('空地点块加照片后不被删（它现在有照片了）', () => {
    const base = mixed();
    const empty = insertPlaceBlock(base, base.stops[0].id).draft;
    const emptyStop = empty.stops[1];
    expect(emptyStop.photos).toHaveLength(0);
    const next = addPhotosToBlock(empty, emptyStop.id, [photo('p10', 'x.jpg', 0, 44.5, 81)]);
    expect(next.stops.some((stop) => stop.id === emptyStop.id)).toBe(true);
    expect(next.stops.find((stop) => stop.id === emptyStop.id)!.photos).toHaveLength(1);
  });

  it('目标块不存在 → 原样返回同一个对象（不压历史）', () => {
    const base = mixed();
    expect(addPhotosToBlock(base, 'nope', [photo('p11', 'y.jpg', 0)])).toBe(base);
  });

  it('同一张照片被传两次也只进一次', () => {
    const base = mixed();
    const target = base.stops[base.stops.length - 1];
    const extra = photo('p12', 'dup.jpg', 0, 44.6, 81);
    const next = addPhotosToBlock(base, target.id, [extra, extra]);
    const count = next.stops.flatMap((stop) => stop.photos).filter((p) => p.id === 'p12').length;
    expect(count).toBe(1);
  });

  it('「加照片」入口：新块追加到末尾，旧块一个不少也不合并', () => {
    const base = mixed();
    const idsBefore = base.stops.map((stop) => stop.id);
    const result = appendPhotoBlocks(base, [
      photo('n1', 'a.jpg', 0, 44.7, 81.2),
      photo('n2', 'b.jpg', 0, 44.71, 81.21),
    ]);
    expect(result.stopIds).toHaveLength(1);
    expect(result.draft.stops.map((stop) => stop.id).slice(0, idsBefore.length)).toEqual(idsBefore);
    expect(result.draft.stops).toHaveLength(idsBefore.length + 1);
    const created = result.draft.stops[result.draft.stops.length - 1];
    expect(created.photos.map((p) => p.id)).toEqual(['n1', 'n2']);
    expect(created.name).toMatch(/^第 \d+ 个地点$/);
  });

  it('「加照片」入口：全是已存在的照片时不新建空块', () => {
    const base = mixed();
    const existingId = base.stops[0].photos[0].id;
    const result = appendPhotoBlocks(base, [photo(existingId, 'same.jpg', 0)]);
    expect(result.stopIds).toEqual([]);
    expect(result.draft).toBe(base);
  });
});
