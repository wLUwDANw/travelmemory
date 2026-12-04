/** 双尺度视图（阶段 21）：宏观合并相近站点，微观一站一钉。
 *
 * ## 一条不可协商的边界：气泡是**派生视图**
 *
 * 自动合并**只决定"怎么画"**，不写 `EditableJourney.stops`。理由有三条，每条都能被
 * 一次误操作毁掉：
 *
 *  1. **播放与导出读的是草稿**。如果自动合并改了 stops，用户在宏观视图下播放，
 *     轨迹就会按"气泡中心"走 —— 那两个站之间的真实道路没了。而气泡中心是
 *     "两个站的平均点"，很可能落在河里。
 *  2. **合并是参数化的**。阈值 20km 一改，合并结果全变；写回草稿等于每次调参
 *     都要重算用户数据，而用户可能已经在中间手动删过、改过名。
 *  3. **视图状态不该进撤销栈**。用户缩放/切视图是观察动作，不是编辑动作；
 *     把自动合并写回草稿会让 `Ctrl+Z` 里塞满"视图变化"。
 *
 * 只有**用户主动**的合并/拆分才写回草稿（`mergeIntoCluster` / `splitCluster`），
 * 因为那是决策，不是推导。
 *
 * ## 两个尺度的判定
 *
 * `spanM` = 有坐标站点两两之间的最大球面距离（O(n²)，站点量级只有几十）。
 * 超过 `spanThresholdM`（默认 2km）说明这一趟跨了城市，逐站钉子会挤成一团、
 * 名字互相压字 —— 这时才值得合并。否则一律逐站。
 *
 * ## 为什么拆开要写 `scopeHint: 'micro'`
 *
 * 拆分发生在宏观视图下。如果只清 `clusterId`，下一帧的自动合并会按 20km 半径
 * 立刻把它们合回去 —— 用户点了"拆开这一组"，看到的是"没反应"。所以拆开必须
 * 留下一个比自动规则更强的标记：这一站，任何视图下都单独显示。
 */

import { haversine } from '@travelmemory/geo';

import {
  coverPhotoOf,
  clusterCoverPhotoId,
  stopCoordinate,
  type EditableJourney,
  type EditableStop,
  type ViewScope,
} from './editorModel';

export type { ViewScope } from './editorModel';

/** 用户的选择：两个具体尺度，或交回自动。 */
export type ScopeChoice = ViewScope | 'auto';

export interface ScopeOptions {
  /** 默认 2000：跨度超过它就建议宏观视图。 */
  spanThresholdM?: number;
  /** 默认 20000：宏观视图下自动合并半径。微观恒 0（不合并）。 */
  clusterRadiusM?: number;
}

export interface ScopeCluster {
  /** 稳定 id：手动组 `manual:<clusterId>`，自动组 `auto:<成员 id 排序拼接>`。 */
  id: string;
  center: { lat: number; lng: number };
  /** **原对象引用**，不复制站点 —— 复制会让"改一站"在气泡里看不到变化。 */
  members: EditableStop[];
  photoCount: number;
  source: 'auto' | 'manual';
}

export interface ScopeView {
  scope: ViewScope;
  spanM: number;
  /** 给人看的一句话，画在画布顶部 hint 里。 */
  reason: string;
  /** 只有 ≥2 个成员的组才进来；单站放 `singles`。 */
  clusters: ScopeCluster[];
  /** 有坐标但没被合并的站，按原始顺序。 */
  singles: EditableStop[];
  /** 没有坐标的站：不参与跨度、不参与合并，但要单独列出来（UI 要提示"未定位"）。 */
  unplaced: EditableStop[];
}

export const DEFAULT_SPAN_THRESHOLD_M = 2000;
export const DEFAULT_CLUSTER_RADIUS_M = 20000;

/** 距离的人话格式：< 1km 用米，否则一位小数的公里。 */
function formatDistance(m: number): string {
  if (!Number.isFinite(m) || m <= 0) return '0 m';
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}

/** 有坐标的站点（`stopCoordinate` 保持"手动坐标 > EXIF"的既有优先级）。 */
interface Placed {
  stop: EditableStop;
  index: number;
  lat: number;
  lng: number;
}

function placedStops(draft: EditableJourney): Placed[] {
  const out: Placed[] = [];
  draft.stops.forEach((stop, index) => {
    const point = stopCoordinate(stop);
    if (!point) return;
    out.push({ stop, index, lat: point.lat, lng: point.lng });
  });
  return out;
}

/** 两两最大距离。0 或 1 个有坐标站点 → 0。 */
function maxSpanMeters(placed: readonly Placed[]): number {
  let max = 0;
  for (let i = 0; i < placed.length; i += 1) {
    for (let j = i + 1; j < placed.length; j += 1) {
      const d = haversine(placed[i].lat, placed[i].lng, placed[j].lat, placed[j].lng);
      if (d > max) max = d;
    }
  }
  return max;
}

/**
 * 判定该用哪个尺度。
 *
 * 优先级：`viewScopeOverride`（用户点过按钮）> 跨度自动判断。
 * 用户显式选过就**不再看跨度** —— 否则"我明明点了微观，它又变回宏观"。
 */
export function classifyScope(
  draft: EditableJourney,
  options: ScopeOptions = {},
): { scope: ViewScope; spanM: number; reason: string } {
  const threshold = options.spanThresholdM ?? DEFAULT_SPAN_THRESHOLD_M;
  const placed = placedStops(draft);
  const spanM = maxSpanMeters(placed);

  if (draft.viewScopeOverride) {
    return {
      scope: draft.viewScopeOverride,
      spanM,
      reason:
        draft.viewScopeOverride === 'macro'
          ? '用户选择宏观视图'
          : '用户选择微观视图',
    };
  }

  if (placed.length === 0) {
    // 空白地图上还写"不足两个，按微观逐站显示"是句废话 —— 一个站都没有，
    // 用户在等的是"怎么开始"，不是视图说明
    return { scope: 'micro', spanM: 0, reason: '还没有站点' };
  }
  if (placed.length === 1) {
    return { scope: 'micro', spanM: 0, reason: '只有 1 个站点，先按微观看看' };
  }

  if (spanM > threshold) {
    return {
      scope: 'macro',
      spanM,
      reason: `跨度 ${formatDistance(spanM)}，按宏观视图合并相近站点`,
    };
  }
  return {
    scope: 'micro',
    spanM,
    reason: `跨度 ${formatDistance(spanM)}，按微观视图逐站显示`,
  };
}

/** 成员坐标平均值。空数组不该发生，调用方保证 ≥1。 */
function averageCenter(members: readonly EditableStop[]): { lat: number; lng: number } {
  let lat = 0;
  let lng = 0;
  let count = 0;
  for (const stop of members) {
    const point = stopCoordinate(stop);
    if (!point) continue;
    lat += point.lat;
    lng += point.lng;
    count += 1;
  }
  if (count === 0) return { lat: 0, lng: 0 };
  return { lat: lat / count, lng: lng / count };
}

function toCluster(members: EditableStop[], source: 'auto' | 'manual', id: string): ScopeCluster {
  return {
    id,
    center: averageCenter(members),
    members,
    photoCount: members.reduce((sum, stop) => sum + stop.photos.length, 0),
    source,
  };
}

/** 自动组的 id：成员 id 排序后拼起来 —— 同一批站点永远得到同一个 id。 */
function autoClusterId(members: readonly EditableStop[]): string {
  return `auto:${members
    .map((stop) => stop.id)
    .sort()
    .join('_')}`;
}

/**
 * 把草稿折成"画布上真正要画的东西"。
 *
 * 顺序保证：`clusters` 与 `singles` 各自按"组内最小原始下标"升序 ——
 * 渲染时把两者合并再按这个键排，气泡就仍然沿行程顺序排列，不会因为合并跳到前面。
 */
export function clusterStops(draft: EditableJourney, options: ScopeOptions = {}): ScopeView {
  const radius = options.clusterRadiusM ?? DEFAULT_CLUSTER_RADIUS_M;
  const { scope, spanM, reason } = classifyScope(draft, options);

  const unplaced: EditableStop[] = [];
  const placed: Placed[] = [];
  draft.stops.forEach((stop, index) => {
    const point = stopCoordinate(stop);
    if (!point) {
      unplaced.push(stop);
      return;
    }
    placed.push({ stop, index, lat: point.lat, lng: point.lng });
  });

  const indexOf = new Map<string, number>();
  for (const item of placed) indexOf.set(item.stop.id, item.index);

  const clusters: ScopeCluster[] = [];
  const used = new Set<string>();

  /* ① 手动组优先：相同非空 clusterId 且 ≥2 个成员 */
  const manualGroups = new Map<string, EditableStop[]>();
  for (const item of placed) {
    const key = item.stop.clusterId;
    if (!key) continue;
    const list = manualGroups.get(key) ?? [];
    list.push(item.stop);
    manualGroups.set(key, list);
  }
  for (const [key, members] of manualGroups) {
    if (members.length < 2) continue;
    clusters.push(toCluster(members, 'manual', `manual:${key}`));
    for (const member of members) used.add(member.id);
  }

  /* ② 剩下的站里，`scopeHint === 'micro'` 的强制单站（见文件头最后一段） */
  const pending = placed.filter((item) => !used.has(item.stop.id));
  const forcedSingles = new Set<string>();
  for (const item of pending) {
    if (item.stop.scopeHint === 'micro') forcedSingles.add(item.stop.id);
  }

  const mergeable = pending.filter((item) => !forcedSingles.has(item.stop.id));
  const singles: EditableStop[] = pending
    .filter((item) => forcedSingles.has(item.stop.id))
    .map((item) => item.stop);

  /* ③ 微观：剩下的一站一项 */
  if (scope === 'micro') {
    singles.push(...mergeable.map((item) => item.stop));
  } else {
    /* ④ 宏观：并查集合并半径内的站点 */
    const parent = mergeable.map((_, i) => i);
    const find = (i: number): number => {
      let root = i;
      while (parent[root] !== root) root = parent[root];
      // 路径压缩
      let cur = i;
      while (parent[cur] !== root) {
        const next = parent[cur];
        parent[cur] = root;
        cur = next;
      }
      return root;
    };
    const union = (a: number, b: number): void => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    };
    for (let i = 0; i < mergeable.length; i += 1) {
      for (let j = i + 1; j < mergeable.length; j += 1) {
        const d = haversine(
          mergeable[i].lat,
          mergeable[i].lng,
          mergeable[j].lat,
          mergeable[j].lng,
        );
        if (d <= radius) union(i, j);
      }
    }
    const buckets = new Map<number, Placed[]>();
    mergeable.forEach((item, i) => {
      const root = find(i);
      const list = buckets.get(root) ?? [];
      list.push(item);
      buckets.set(root, list);
    });
    for (const items of buckets.values()) {
      if (items.length === 1) {
        singles.push(items[0].stop);
        continue;
      }
      const members = items.map((item) => item.stop);
      clusters.push(toCluster(members, 'auto', autoClusterId(members)));
    }
  }

  /** 组内最小原始下标：决定气泡在行程里的位置。 */
  const orderKey = (stop: EditableStop): number => indexOf.get(stop.id) ?? Number.MAX_SAFE_INTEGER;
  clusters.sort((a, b) => Math.min(...a.members.map(orderKey)) - Math.min(...b.members.map(orderKey)));
  // 排序会打乱 singles 的原始顺序，按原始下标重排回来
  singles.sort((a, b) => orderKey(a) - orderKey(b));

  return { scope, spanM, reason, clusters, singles, unplaced };
}

/** 画布上的一个可见项：一个气泡，或一个单站。 */
export type ScopeItem =
  | { kind: 'cluster'; cluster: ScopeCluster }
  | { kind: 'stop'; stop: EditableStop };

/**
 * 把 `clusters` 与 `singles` 合成**按行程顺序**的一列。
 *
 * 画布必须用它来渲染与连线：分开遍历两个数组会让气泡全部挤到单站前面，
 * 轨迹线就会出现"折回去"的走向。顺序以 `draft.stops` 的下标为准 ——
 * 所以要把 draft 一起传进来，而不是在 `ScopeView` 里冗余一份下标。
 */
export function visibleItems(view: ScopeView, draft: EditableJourney): ScopeItem[] {
  const indexOf = new Map<string, number>();
  draft.stops.forEach((stop, index) => indexOf.set(stop.id, index));
  const firstIndex = (stopIds: readonly string[]): number => {
    let min = Number.MAX_SAFE_INTEGER;
    for (const id of stopIds) {
      const at = indexOf.get(id);
      if (at !== undefined && at < min) min = at;
    }
    return min;
  };

  const items: Array<{ at: number; item: ScopeItem }> = [
    ...view.clusters.map((cluster) => ({
      at: firstIndex(cluster.members.map((member) => member.id)),
      item: { kind: 'cluster' as const, cluster },
    })),
    ...view.singles.map((stop) => ({
      at: indexOf.get(stop.id) ?? Number.MAX_SAFE_INTEGER,
      item: { kind: 'stop' as const, stop },
    })),
  ];
  items.sort((a, b) => a.at - b.at);
  return items.map((entry) => entry.item);
}

/* ── "一张照片只能有一个标记"（阶段 22.3） ────────────────────── */

/** 每个可见标记上**实际显示**的那张照片 id（没有图就是 null）。 */
export function photoMarkerIds(
  items: readonly ScopeItem[],
  draft: EditableJourney,
): Array<string | null> {
  return items.map((item) => {
    if (item.kind === 'cluster') {
      const pinned = clusterCoverPhotoId(draft, item.cluster.id);
      if (pinned) {
        const hit = item.cluster.members
          .flatMap((member) => member.photos)
          .find((photo) => photo.id === pinned);
        if (hit) return hit.id;
      }
      for (const member of item.cluster.members) {
        const cover = coverPhotoOf(member);
        if (cover) return cover.id;
      }
      return null;
    }
    return coverPhotoOf(item.stop)?.id ?? null;
  });
}

/**
 * 同一个 photoId 同时出现在两个可见标记上的那些 id。
 *
 * 空数组 = 不变量成立。`moveExistingPhoto` / 合并 / 拆组之后都要成立 ——
 * 一旦破了，用户看到的是"同一张照片被复制到了两个地方"，而他刚才只点了一下。
 */
export function duplicatePhotoMarkers(
  items: readonly ScopeItem[],
  draft: EditableJourney,
): string[] {
  const seen = new Set<string>();
  const duplicated = new Set<string>();
  for (const id of photoMarkerIds(items, draft)) {
    if (!id) continue;
    if (seen.has(id)) duplicated.add(id);
    seen.add(id);
  }
  return [...duplicated];
}

/** `duplicatePhotoMarkers` 的断言版：破了就抛，测试与开发期自检用。 */
export function assertNoDuplicatePhotoMarkers(
  items: readonly ScopeItem[],
  draft: EditableJourney,
): void {
  const duplicated = duplicatePhotoMarkers(items, draft);
  if (duplicated.length > 0) {
    throw new Error(`同一张照片出现在多个标记上：${duplicated.join(', ')}`);
  }
}

/**
 * 手动合并（写回草稿）。
 *
 * - 给指定站点写同一个 `clusterId`；
 * - 同时写 `scopeHint: 'macro'`（记录"用户把它放进了组"）；
 * - 不存在的 id 忽略；少于 2 个有效 id 时**原样返回**（同一个引用）；
 * - 站点顺序不变。
 */
export function mergeIntoCluster(
  draft: EditableJourney,
  stopIds: readonly string[],
  clusterId?: string,
): EditableJourney {
  const wanted = new Set(stopIds);
  const valid = draft.stops.filter((stop) => wanted.has(stop.id));
  if (valid.length < 2) return draft;

  const key = clusterId?.trim() || `c${valid.map((stop) => stop.id).sort().join('_')}`;
  let changed = false;
  const stops = draft.stops.map((stop) => {
    if (!wanted.has(stop.id)) return stop;
    if (stop.clusterId === key && stop.scopeHint === 'macro') return stop;
    changed = true;
    return { ...stop, clusterId: key, scopeHint: 'macro' as const };
  });
  if (!changed) return draft;
  return { ...draft, stops };
}

/**
 * 把一批站点标成"永远单独显示"（写回草稿）。
 *
 * 拆**自动组**时用它：自动组的成员没有 `clusterId` 可清，唯一能阻止下一帧
 * 又被自动合并回去的办法就是打这个标记。手动组走 `splitCluster`，它内部也调这个。
 */
export function markAsSingle(
  draft: EditableJourney,
  stopIds: readonly string[],
): EditableJourney {
  const wanted = new Set(stopIds);
  let changed = false;
  const stops = draft.stops.map((stop) => {
    if (!wanted.has(stop.id)) return stop;
    if (stop.scopeHint === 'micro' && stop.clusterId === undefined) return stop;
    changed = true;
    const next = { ...stop, scopeHint: 'micro' as const };
    delete (next as { clusterId?: string }).clusterId;
    return next;
  });
  if (!changed) return draft;
  return { ...draft, stops };
}

/**
 * 手动拆分（写回草稿）。
 *
 * 关键在 `scopeHint: 'micro'`：只清 `clusterId` 的话，宏观视图的自动合并会立刻
 * 按半径把它们合回去，用户点了"拆开"看到的是"没反应"（见文件头）。
 */
export function splitCluster(draft: EditableJourney, clusterId: string): EditableJourney {
  const key = clusterId.replace(/^manual:/, '');
  const ids = draft.stops.filter((stop) => stop.clusterId === key).map((stop) => stop.id);
  if (ids.length === 0) return draft;
  return markAsSingle(draft, ids);
}

/**
 * 切换视图尺度（写回草稿，进撤销栈）。
 *
 * `'auto'` 是**删除字段**而不是写一个 `'auto'` 值：`undefined` 才是"没有用户意见"，
 * 多一个三态枚举会让所有读这个字段的地方都要判三种情况。
 */
export function setScopeOverride(draft: EditableJourney, choice: ScopeChoice): EditableJourney {
  if (choice === 'auto') {
    if (draft.viewScopeOverride === undefined) return draft;
    const next = { ...draft };
    delete next.viewScopeOverride;
    return next;
  }
  if (draft.viewScopeOverride === choice) return draft;
  return { ...draft, viewScopeOverride: choice };
}
