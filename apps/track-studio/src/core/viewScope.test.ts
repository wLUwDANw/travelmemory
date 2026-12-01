/** `viewScope` 的契约测试（阶段 21）。
 *
 * 重点不是"函数能跑"，而是五条产品承诺：
 *   1. 自动合并**不写回草稿**（派生视图）；
 *   2. 手动组优先于自动合并，且拆分后不会下一帧又合回去；
 *   3. 无坐标站点不参与跨度、不参与合并，但也不会被丢掉；
 *   4. 气泡顺序仍然沿行程走（否则连线的走向会折回去）；
 *   5. 所有函数都不改入参。
 */

import { describe, expect, it } from 'vitest';

import {
  classifyScope,
  clusterStops,
  markAsSingle,
  mergeIntoCluster,
  setScopeOverride,
  splitCluster,
  visibleItems,
  type ScopeOptions,
} from './viewScope';
import type { EditableJourney, EditableStop } from './editorModel';

/** 1 度纬度 ≈ 111.2 km，所以 0.001 度 ≈ 111 米。 */
const M_PER_DEG_LAT = 111_200;

function stop(over: Partial<EditableStop> & { id: string; lat?: number; lng?: number }): EditableStop {
  const { lat, lng, ...rest } = over;
  return {
    name: rest.name ?? over.id,
    date: rest.date ?? '2026-04-18',
    order: rest.order ?? 0,
    photos: rest.photos ?? [
      {
        id: `${over.id}-p1`,
        name: `${over.id}.jpg`,
        thumbnailDataUrl: 'data:image/jpeg;base64,AAA',
      },
    ],
    transportToNext: rest.transportToNext ?? 'drive',
    ...(lat !== undefined ? { manualLat: lat } : {}),
    ...(lng !== undefined ? { manualLng: lng } : {}),
    ...rest,
    id: over.id,
  } as EditableStop;
}

/** 在同一条经线上按纬度铺站：便于精确控制距离。 */
function line(count: number, gapM: number, startLat = 30): EditableStop[] {
  return Array.from({ length: count }, (_, i) =>
    stop({ id: `s${i + 1}`, lat: startLat + (gapM * i) / M_PER_DEG_LAT, lng: 120, order: i }),
  );
}

function draft(stops: EditableStop[], over: Partial<EditableJourney> = {}): EditableJourney {
  return { title: '测试', stops, ...over };
}

const SMALL: ScopeOptions = { spanThresholdM: 2000, clusterRadiusM: 20000 };

describe('classifyScope —— 尺度判定', () => {
  it('两站相距 < 2000m → micro', () => {
    const view = classifyScope(draft(line(2, 500)), SMALL);
    expect(view.scope).toBe('micro');
    expect(view.spanM).toBeGreaterThan(400);
    expect(view.spanM).toBeLessThan(600);
  });

  it('两站相距 > 2000m → macro', () => {
    const view = classifyScope(draft(line(2, 5000)), SMALL);
    expect(view.scope).toBe('macro');
    expect(view.spanM).toBeGreaterThan(4900);
  });

  it('用户选微观能压过自动判断', () => {
    const view = classifyScope(draft(line(2, 50_000), { viewScopeOverride: 'micro' }), SMALL);
    expect(view.scope).toBe('micro');
    expect(view.reason).toBe('用户选择微观视图');
  });

  it('用户选宏观同理', () => {
    const view = classifyScope(draft(line(2, 100), { viewScopeOverride: 'macro' }), SMALL);
    expect(view.scope).toBe('macro');
    expect(view.reason).toBe('用户选择宏观视图');
  });

  it('无站点 / 单站 → micro 且跨度为 0（不除零、不崩）', () => {
    expect(classifyScope(draft([]), SMALL)).toMatchObject({ scope: 'micro', spanM: 0 });
    expect(classifyScope(draft(line(1, 0)), SMALL)).toMatchObject({ scope: 'micro', spanM: 0 });
  });

  it('reason 是人话，带距离', () => {
    const view = classifyScope(draft(line(2, 3400)), SMALL);
    expect(view.reason).toContain('3.4 km');
    expect(view.reason).toContain('宏观');
  });
});

describe('clusterStops —— 派生视图', () => {
  it('macro 下 20km 内的站合成一个气泡，photoCount 聚合', () => {
    const stops = line(3, 3000);
    stops[1].photos = [stops[1].photos[0], { ...stops[1].photos[0], id: 'extra' }];
    const view = clusterStops(draft(stops), SMALL);

    expect(view.scope).toBe('macro');
    expect(view.clusters).toHaveLength(1);
    expect(view.clusters[0].source).toBe('auto');
    expect(view.clusters[0].members).toHaveLength(3);
    // 第 1 站 1 张 + 第 2 站 2 张 + 第 3 站 1 张
    expect(view.clusters[0].photoCount).toBe(4);
    expect(view.singles).toHaveLength(0);
  });

  it('macro 下 20km 外的不合并', () => {
    const stops = [stop({ id: 'a', lat: 30, lng: 120 }), stop({ id: 'b', lat: 31, lng: 120 })];
    const view = clusterStops(draft(stops), SMALL);
    expect(view.clusters).toHaveLength(0);
    expect(view.singles.map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('micro 下一站一项，即便两站很近', () => {
    const view = clusterStops(draft(line(3, 100), { viewScopeOverride: 'micro' }), SMALL);
    expect(view.clusters).toHaveLength(0);
    expect(view.singles).toHaveLength(3);
  });

  it('无坐标站点进 unplaced，不影响 spanM，也不被合并', () => {
    const stops = [...line(2, 30_000), stop({ id: 'ghost' })];
    const view = clusterStops(draft(stops), SMALL);
    expect(view.unplaced.map((s) => s.id)).toEqual(['ghost']);
    expect(view.spanM).toBeLessThan(31_000);
    const allMembers = view.clusters.flatMap((c) => c.members.map((m) => m.id));
    expect(allMembers).not.toContain('ghost');
  });

  it('手动组的 source 是 manual，且优先于自动合并', () => {
    const stops = line(3, 100);
    // 手动把 s1 与 s3 归组（s2 不在组里），距离很近但也不该被自动合并吃掉这两个
    const grouped = mergeIntoCluster(draft(stops), ['s1', 's3'], 'trip-a');
    const view = clusterStops(grouped, SMALL);

    const manual = view.clusters.find((c) => c.source === 'manual');
    expect(manual).toBeDefined();
    expect(manual!.id).toBe('manual:trip-a');
    expect(manual!.members.map((m) => m.id)).toEqual(['s1', 's3']);
    // s2 仍然在（micro 下是单站）
    expect(view.singles.map((s) => s.id)).toEqual(['s2']);
  });

  it('拆分后不会在下一帧被自动合并回去（scopeHint: micro 生效）', () => {
    const grouped = mergeIntoCluster(draft(line(3, 3000)), ['s1', 's2']);
    const before = clusterStops(grouped, SMALL);
    expect(before.clusters.some((c) => c.source === 'manual')).toBe(true);

    const split = splitCluster(grouped, `manual:${grouped.stops[0].clusterId}`);
    const after = clusterStops(split, SMALL);

    // 没有手动组；s1/s2 因为 scopeHint=micro 也不会被自动合并
    expect(after.clusters).toHaveLength(0);
    expect(after.singles.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
  });

  it('气泡顺序沿行程：单站与气泡交错时仍按原始下标', () => {
    // s1 与 s3 相距 3km（合并），s2 在中间但故意放到另一天末尾之外 —— 用 clusterId 制造交错
    const stops = [
      stop({ id: 's1', lat: 30.0, lng: 120 }),
      stop({ id: 's2', lat: 30.5, lng: 120 }),
      stop({ id: 's3', lat: 30.01, lng: 120 }),
    ];
    const grouped = mergeIntoCluster(draft(stops), ['s1', 's3'], 'pair');
    const view = clusterStops(grouped, SMALL);
    const items = visibleItems(view, grouped);

    expect(items.map((item) => (item.kind === 'cluster' ? item.cluster.id : item.stop.id))).toEqual([
      'manual:pair',
      's2',
    ]);
  });

  it('不改入参：draft 与 stops 的引用、顺序、字段都不变', () => {
    const stops = line(3, 3000);
    const before = structuredClone(stops);
    const target = draft(stops);
    const snapshot = target.stops.map((s) => s.id);

    clusterStops(target, SMALL);
    classifyScope(target, SMALL);

    expect(target.stops.map((s) => s.id)).toEqual(snapshot);
    expect(stops).toEqual(before);
  });
});

describe('mergeIntoCluster / splitCluster / setScopeOverride', () => {
  it('合并写同一个 clusterId 与 scopeHint:macro，顺序不变', () => {
    const base = draft(line(3, 100));
    const next = mergeIntoCluster(base, ['s1', 's3'], 'g1');

    expect(next.stops.map((s) => s.id)).toEqual(['s1', 's2', 's3']);
    expect(next.stops[0].clusterId).toBe('g1');
    expect(next.stops[2].clusterId).toBe('g1');
    expect(next.stops[1].clusterId).toBeUndefined();
    expect(next.stops[0].scopeHint).toBe('macro');
    // 入参没被改
    expect(base.stops[0].clusterId).toBeUndefined();
  });

  it('少于 2 个有效 id → 原样返回（同一个引用）', () => {
    const base = draft(line(2, 100));
    expect(mergeIntoCluster(base, ['s1'])).toBe(base);
    expect(mergeIntoCluster(base, ['nope', 's1'])).toBe(base);
  });

  it('拆分清掉 clusterId 并写 scopeHint:micro', () => {
    const grouped = mergeIntoCluster(draft(line(2, 100)), ['s1', 's2'], 'g1');
    const split = splitCluster(grouped, 'manual:g1');

    expect(split.stops.every((s) => s.clusterId === undefined)).toBe(true);
    expect(split.stops.every((s) => s.scopeHint === 'micro')).toBe(true);
    // 入参没被改
    expect(grouped.stops[0].clusterId).toBe('g1');
  });

  it('拆自动组：成员没有 clusterId，靠 markAsSingle 打强制单站标记', () => {
    const auto = draft(line(3, 3000));
    // 自动组合并成 1 个气泡
    expect(clusterStops(auto, SMALL).clusters).toHaveLength(1);

    const split = markAsSingle(auto, ['s1', 's2', 's3']);
    expect(split.stops.every((s) => s.scopeHint === 'micro')).toBe(true);
    // 下一帧不再合并
    expect(clusterStops(split, SMALL).clusters).toHaveLength(0);
    // 入参没被改
    expect(auto.stops.every((s) => s.scopeHint === undefined)).toBe(true);
  });

  it('拆分一个不存在的组 → 原样返回', () => {
    const base = draft(line(2, 100));
    expect(splitCluster(base, 'manual:nope')).toBe(base);
  });

  it('setScopeOverride：auto 删除字段，macro/micro 写入；同值不产生新对象', () => {
    const base = draft(line(2, 100));

    const macro = setScopeOverride(base, 'macro');
    expect(macro.viewScopeOverride).toBe('macro');
    expect(setScopeOverride(macro, 'macro')).toBe(macro);

    const back = setScopeOverride(macro, 'auto');
    expect('viewScopeOverride' in back).toBe(false);
    expect(setScopeOverride(base, 'auto')).toBe(base);
  });
});
