/** 积木模型（阶段 22 重构版）——**地点积木 / 轨迹积木**的唯一真相与纯函数。
 *
 * ## 为什么不另存一份"积木数组"
 *
 * 草稿（`EditableJourney.stops`）已经是唯一真相。轨迹积木**只是相邻两站之间的
 * 派生投影**：第 i 段轨迹的交通方式就存在 `stops[i].transportToNext` 里。
 * 如果为了"积木"再存一个数组，两个数组迟早会不同步，而用户看到的是
 * "我明明改了交通方式，播放还是老的"。
 *
 * 于是：
 *
 * ```text
 * stops ──projectBlocks──▶ Block[]         （给 UI 画）
 * Block[] ──compileBlocks──▶ stops         （用户改完写回）
 * ```
 *
 * `projectBlocks` 里"一段轨迹"必然是 `(stop[i], stop[i+1])`，所以**两点之间
 * 最多一条轨迹**是结构保证的，不需要校验去兜。校验仍然会检查"轨迹挨着轨迹"，
 * 因为 `compileBlocks` 是公开 API，可能被外部构造的积木列表调用。
 *
 * ## `null` 与 `undefined`
 *
 * - `undefined`：旧数据，按自驾（`ensureTransportDefaults` 补）；
 * - `null`：**这里缺一段轨迹**（新语义）。校验报错，不偷偷回填。
 */

import {
  DEFAULT_TRANSPORT,
  type TransportMode,
} from '@travelmemory/trail';

import {
  addStopAt,
  normalizeInPlaceOrder,
  removeStop,
  renameStop,
  setPhotoLocation,
  setTransport,
  toEditablePhoto,
  stopCoordinate,
  type BlockKind,
  type EditableJourney,
  type EditablePhoto,
  type EditableStop,
  type VirtualType,
} from '../core/editorModel';
import type { SystemPhoto } from '@travelmemory/photo-source';

import { virtualIcon } from './icons';

/** 屏幕上的一块（含派生出来的轨迹块）。 */
export type Block =
  | {
      kind: 'place' | 'virtual';
      /** 块的稳定 id（等于 stop.id；轨迹块用 `route:<from>-><to>`）。 */
      id: string;
      stop: EditableStop;
    }
  | {
      kind: 'route';
      id: string;
      fromId: string;
      toId: string;
      mode: TransportMode | null;
    };

/** 点类块（地点或虚拟点）：它的 `stop` 一定有值。 */
export type PointBlock = Extract<Block, { kind: 'place' | 'virtual' }>;

/** 地点类块（地点或虚拟点）——校验里"必须是地点"指的是这一类。 */
export function isPointBlock(block: Block): block is PointBlock {
  return block.kind === 'place' || block.kind === 'virtual';
}

/** 一块的 stop（轨迹块没有）。 */
export function stopOfBlock(block: Block): EditableStop | null {
  return block.kind === 'route' ? null : block.stop;
}

/** 旧草稿没有 `blockKind`，按地点处理。 */
export function blockKindOf(stop: EditableStop): BlockKind {
  return stop.blockKind === 'virtual' ? 'virtual' : 'place';
}

export function isVirtualStop(stop: EditableStop): boolean {
  return blockKindOf(stop) === 'virtual';
}

export function modeOfBlock(block: Block): TransportMode | null {
  return block.kind === 'route' ? block.mode : null;
}

/** 旧数据：`undefined` → 自驾；`null` 原样保留（那是"缺一段"）。 */
function modeFor(stop: EditableStop): TransportMode | null {
  if (stop.transportToNext === null) return null;
  return stop.transportToNext ?? DEFAULT_TRANSPORT;
}

/**
 * 草稿 → 屏幕积木。
 *
 * 顺序完全跟 `normalizeInPlaceOrder()` 之后的站点顺序：地点块 i 后面紧跟它的出站轨迹块
 * （最后一块地点没有出站轨迹）。
 */
export function projectBlocks(draft: EditableJourney): Block[] {
  const blocks: Block[] = [];
  draft.stops.forEach((stop, index) => {
    blocks.push({
      kind: blockKindOf(stop),
      id: stop.id,
      stop,
    });
    const next = draft.stops[index + 1];
    if (next) {
      blocks.push({
        kind: 'route',
        id: `route:${stop.id}->${next.id}`,
        fromId: stop.id,
        toId: next.id,
        mode: modeFor(stop),
      });
    }
  });
  return blocks;
}

/** 只保留"这个编辑器认"的字段：视图时代的 `clusterId` / `scopeHint` 一律丢掉。 */
function toBlockStop(stop: EditableStop): EditableStop {
  const {
    clusterId: _clusterId,
    scopeHint: _scopeHint,
    ...rest
  } = stop;
  return rest as EditableStop;
}

/**
 * 屏幕积木 → 草稿。
 *
 * 只认"地点块后面紧跟的轨迹块"：孤立轨迹（挨着轨迹、在首尾）会被丢弃，
 * 它们的错误由校验报出来 —— 编译不能替用户"猜一段轨迹"。
 */
export function compileBlocks(blocks: readonly Block[], source: EditableJourney): EditableJourney {
  const stops: EditableStop[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (!isPointBlock(block)) continue;
    const base = toBlockStop(block.stop);
    const next = blocks[i + 1];
    const mode =
      next && next.kind === 'route' && next.fromId === block.stop.id ? next.mode : null;
    stops.push({ ...base, transportToNext: mode });
  }
  if (stops.length === 0) {
    return { ...source, stops: [], viewScopeOverride: undefined, clusterCoverPhotoIds: undefined };
  }
  return normalizeInPlaceOrder({
    ...source,
    stops,
    viewScopeOverride: undefined,
    clusterCoverPhotoIds: undefined,
  });
}

/* ── 编辑动作（全部纯函数，调用方压一条历史） ───────────────── */

/** 在某个站之后插一个地点块；`afterStopId` 为空则追加到末尾。 */
export function insertPlaceBlock(
  draft: EditableJourney,
  afterStopId: string | null,
  options: { lat?: number; lng?: number; name?: string } = {},
): { draft: EditableJourney; stopId: string | null } {
  const name = options.name?.trim() || `第 ${draft.stops.length + 1} 个地点`;
  const lat = options.lat;
  const lng = options.lng;

  const index = afterStopId ? draft.stops.findIndex((stop) => stop.id === afterStopId) : -1;
  if (index < 0) {
    // 追加到末尾：沿用最后一站的日期，避免跨天排序把新块甩到最前面
    const last = draft.stops[draft.stops.length - 1];
    const next = addStopAt(
      draft,
      lat ?? last?.manualLat ?? 0,
      lng ?? last?.manualLng ?? 0,
      name,
    );
    const created = next.stops[next.stops.length - 1];
    if (!created) return { draft, stopId: null };
    const placed =
      typeof lat === 'number' && typeof lng === 'number'
        ? next
        : { ...next, stops: next.stops.map((stop) => (stop.id === created.id ? { ...stop, manualLat: undefined, manualLng: undefined } : stop)) };
    return { draft: normalizeInPlaceOrder(placed), stopId: created.id };
  }

  const anchor = draft.stops[index];
  const nextStop = draft.stops[index + 1];
  const id = `s${Date.now().toString(36)}${draft.stops.length}`;
  const created: EditableStop = {
    id,
    name,
    date: anchor.date,
    order: anchor.order + 1,
    photos: [],
    transportToNext: anchor.transportToNext ?? DEFAULT_TRANSPORT,
    blockKind: 'place',
    ...(typeof lat === 'number' && typeof lng === 'number'
      ? { manualLat: lat, manualLng: lng }
      : {}),
  };
  // 插在 A、B 之间：A 的出站轨迹改成自驾（新的一段），新块的出站轨迹继承 A 原来的
  const stops = draft.stops.map((stop, i) => {
    if (i === index) return { ...stop, transportToNext: DEFAULT_TRANSPORT };
    return stop;
  });
  stops.splice(index + 1, 0, created);
  void nextStop;
  return { draft: normalizeInPlaceOrder({ ...draft, stops }), stopId: id };
}

/** 追加一个虚拟点块（`lat/lng` 由小窗选点给出）。 */
export function insertVirtualBlock(
  draft: EditableJourney,
  afterStopId: string | null,
  input: { lat?: number; lng?: number; virtualType: VirtualType; note?: string },
): { draft: EditableJourney; stopId: string | null } {
  const index = afterStopId ? draft.stops.findIndex((stop) => stop.id === afterStopId) : -1;
  const anchor = index >= 0 ? draft.stops[index] : draft.stops[draft.stops.length - 1];
  const id = `v${Date.now().toString(36)}${draft.stops.length}`;
  const created: EditableStop = {
    id,
    // 虚拟点的名字用**图标的中文名**（`note` 是补充，不拿它当标题）。
    // 写 key（`lodging`）会让轨迹条读成"果子沟大桥 → lodging"。
    name: virtualIcon(input.virtualType).label,
    date: anchor ? anchor.date : '1970-01-01',
    order: anchor ? anchor.order + 1 : 0,
    photos: [],
    transportToNext: anchor ? (anchor.transportToNext ?? DEFAULT_TRANSPORT) : DEFAULT_TRANSPORT,
    blockKind: 'virtual',
    virtualType: input.virtualType,
    ...(input.note ? { note: input.note } : {}),
    ...(typeof input.lat === 'number' && typeof input.lng === 'number'
      ? { manualLat: input.lat, manualLng: input.lng }
      : {}),
  };
  const stops = [...draft.stops];
  if (index >= 0) {
    stops[index] = { ...stops[index], transportToNext: DEFAULT_TRANSPORT };
    stops.splice(index + 1, 0, created);
  } else {
    stops.push(created);
  }
  return { draft: normalizeInPlaceOrder({ ...draft, stops }), stopId: id };
}

/**
 * 把一块移到第 `targetIndex` 个位置（↑ / ↓ 的唯一落点）。
 *
 * 4.0 起**不碰 `date`**：数组顺序就是顺序真相，日期只做展示。
 * 旧的 `moveStopToIndex` 会按"位置决定日期"重写 date 再 `normalize()` 排序，
 * 结果是"我把虚拟点往上挪了两格，它又被日期排回去了"。
 */
export function moveBlockToIndex(
  draft: EditableJourney,
  stopId: string,
  targetIndex: number,
): EditableJourney {
  const from = draft.stops.findIndex((stop) => stop.id === stopId);
  if (from < 0) return draft;
  const to = Math.max(0, Math.min(draft.stops.length - 1, Math.trunc(targetIndex)));
  if (to === from) return draft;
  const stops = [...draft.stops];
  const [moved] = stops.splice(from, 1);
  stops.splice(to, 0, moved);
  return normalizeInPlaceOrder({ ...draft, stops });
}

/** 删除一块：地点 → 删站；轨迹 → 留空位（`transportToNext = null`）。 */
export function removeBlock(draft: EditableJourney, blockId: string): EditableJourney {
  if (blockId.startsWith('route:')) {
    const fromId = blockId.slice('route:'.length).split('->')[0];
    if (!fromId) return draft;
    return setTransport(draft, fromId, null);
  }
  return removeStop(draft, blockId);
}

/** 改某一段轨迹的交通方式（`null` = 清空成"待补"）。 */
export function setRouteMode(
  draft: EditableJourney,
  fromStopId: string,
  mode: TransportMode | null,
): EditableJourney {
  return setTransport(draft, fromStopId, mode);
}

/** 改地点块的名字（组名）。 */
export function renameBlock(draft: EditableJourney, stopId: string, name: string): EditableJourney {
  const trimmed = name.trim();
  if (trimmed.length === 0) return draft;
  return renameStop(draft, stopId, trimmed);
}

/** 改虚拟点的图标 / 补充。 */
export function setVirtualMeta(
  draft: EditableJourney,
  stopId: string,
  meta: { virtualType?: VirtualType; note?: string },
): EditableJourney {
  let changed = false;
  const stops = draft.stops.map((stop) => {
    if (stop.id !== stopId || !isVirtualStop(stop)) return stop;
    const next: EditableStop = { ...stop };
    if (meta.virtualType !== undefined && meta.virtualType !== stop.virtualType) {
      next.virtualType = meta.virtualType;
      // 名字跟图标走，避免出现"图标是住宿、标题还是加油"
      next.name = virtualIcon(meta.virtualType).label;
      changed = true;
    }
    if (meta.note !== undefined) {
      const note = meta.note.trim();
      if ((stop.note ?? '') !== note) {
        if (note.length === 0) delete next.note;
        else next.note = note;
        changed = true;
      }
    }
    return changed ? next : stop;
  });
  return changed ? normalizeInPlaceOrder({ ...draft, stops }) : draft;
}

/** 给某一块补坐标（小窗选点后调用）。 */
export function setBlockLocation(
  draft: EditableJourney,
  stopId: string,
  lat: number,
  lng: number,
): EditableJourney {
  return normalizeInPlaceOrder({
    ...draft,
    stops: draft.stops.map((stop) =>
      stop.id === stopId ? { ...stop, manualLat: lat, manualLng: lng } : stop,
    ),
  });
}

/**
 * 把照片挂到**某一块**（块内「加照片」）。
 *
 * ## 这里曾经吞掉虚拟点（重构版 3.0 修的 bug）
 *
 * 旧实现最后有一句
 * `stops.filter((stop) => stop.photos.length > 0 || stop.id === stopId)` ——
 * 本意是"清掉 appendPhotos 顺手建出来的空站"，实际把**所有没有照片的站**都删了：
 * 虚拟点 `photos` 恒为 0，空地点块也是 0。于是「地点A — 虚拟V — 地点B」里
 * 给 B 加一张照片，A 和 V 一起消失。删站只能由用户点「删」走 `removeBlock`。
 *
 * ## 现在的规则
 *
 * - 只移动 `photos` 里出现的那些 id：从各自当前所在的块里摘掉，追加到目标块；
 * - 每张照片只移动一次（用 Set 去重），目标块里已有的同 id 不再重复追加；
 * - 目标块不存在 → 原样返回**同一个对象**（调用方据此不压历史）；
 * - **不删除任何 stop**，也不新建 stop。
 */
export function addPhotosToBlock(
  draft: EditableJourney,
  stopId: string,
  photos: readonly SystemPhoto[],
): EditableJourney {
  if (photos.length === 0) return draft;
  if (!draft.stops.some((stop) => stop.id === stopId)) return draft;

  const ids = new Set(photos.map((photo) => photo.id));
  // 已经在草稿里的照片保留它原有的字段（EXIF、来源、同步去向），不要用 SystemPhoto 覆盖
  const pool = new Map<string, EditablePhoto>();
  for (const stop of draft.stops) {
    for (const photo of stop.photos) {
      if (ids.has(photo.id)) pool.set(photo.id, photo);
    }
  }
  const incoming: EditablePhoto[] = [];
  const seen = new Set<string>();
  for (const photo of photos) {
    if (seen.has(photo.id)) continue;
    seen.add(photo.id);
    incoming.push(pool.get(photo.id) ?? toEditablePhoto(photo));
  }

  const stops = draft.stops.map((stop) => ({
    ...stop,
    photos: stop.photos.filter((photo) => !ids.has(photo.id)),
  }));
  const index = stops.findIndex((stop) => stop.id === stopId);
  const kept = stops[index].photos;
  stops[index] = {
    ...stops[index],
    photos: [...kept, ...incoming.filter((photo) => !kept.some((item) => item.id === photo.id))],
  };
  return normalizeInPlaceOrder({ ...draft, stops });
}

/**
 * 「加照片」入口：把一批照片做成**一个全新的地点块**，追加到末尾。
 *
 * 与 `appendPhotos` 的区别：后者按"同一天 + 同名"往已有块里塞（文字版时代的规则），
 * 块模式下那会导致"我明明新加了一批，它却并进了昨天的站"。这里一律新建。
 */
export function appendPhotoBlocks(
  draft: EditableJourney,
  photos: readonly SystemPhoto[],
): { draft: EditableJourney; stopIds: string[] } {
  if (photos.length === 0) return { draft, stopIds: [] };

  const existing = new Set<string>();
  for (const stop of draft.stops) for (const photo of stop.photos) existing.add(photo.id);
  const fresh = photos.filter((photo) => !existing.has(photo.id));
  if (fresh.length === 0) return { draft, stopIds: [] };

  const sorted = [...fresh].sort((a, b) => {
    const am = Date.parse(a.takenAt ?? '');
    const bm = Date.parse(b.takenAt ?? '');
    const av = Number.isFinite(am) ? am : Number.POSITIVE_INFINITY;
    const bv = Number.isFinite(bm) ? bm : Number.POSITIVE_INFINITY;
    return av - bv;
  });
  const iso = sorted[0]?.takenAt ?? '';
  const date = /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : new Date().toISOString().slice(0, 10);

  const last = draft.stops[draft.stops.length - 1];
  const id = `p${Date.now().toString(36)}${draft.stops.length}`;
  // "追加到末尾"必须连**日期**一起保证：normalize 按 (date, order) 排序，
  // 照片拍得比现有行程早时，只 push 到数组末尾会被排回前面去。
  const lastDate = last?.date ?? '';
  const placedDate = date > lastDate ? date : lastDate || date;
  const created: EditableStop = {
    id,
    name: `第 ${draft.stops.length + 1} 个地点`,
    date: placedDate,
    order: placedDate === lastDate ? (last?.order ?? 0) + 1 : 0,
    photos: sorted.map(toEditablePhoto),
    transportToNext: last ? (last.transportToNext ?? DEFAULT_TRANSPORT) : DEFAULT_TRANSPORT,
    blockKind: 'place',
  };
  return { draft: normalizeInPlaceOrder({ ...draft, stops: [...draft.stops, created] }), stopIds: [id] };
}

/**
 * 导入照片的**唯一入口**（阶段 22 重构版 5.0 §3.2）。
 *
 * 上一版的 bug：App 先调一次 `appendPhotoBlocks` 取 `stopIds[0]`，
 * 又在 `setState` 的函数里**再调一次**生成最终草稿。两次的新块 id 由
 * `Date.now()` 拼出来，可能不同 —— `autoLocateStopId` 指向第一次的块，
 * 最终草稿里却是第二次的块，于是"找不到目标 / 判断已有坐标"全都错，
 * 用户看到的就是"后续照片不再自动弹小窗"。
 *
 * 现在只调一次模型函数：`draft` 就是最终要 commit 的对象，
 * `autoLocateStopId` 从这个 draft 里挑（确实存在且没有坐标）。
 */
export function applyPhotoImport(
  draft: EditableJourney,
  photos: readonly SystemPhoto[],
  targetStopId?: string | null,
): { draft: EditableJourney; stopIds: string[]; autoLocateStopId: string | null } {
  if (photos.length === 0) return { draft, stopIds: [], autoLocateStopId: null };

  const result = targetStopId
    ? { draft: addPhotosToBlock(draft, targetStopId, photos), stopIds: [targetStopId] }
    : appendPhotoBlocks(draft, photos);

  const autoLocateStopId =
    result.stopIds.find((id) => {
      const stop = result.draft.stops.find((item) => item.id === id);
      return Boolean(stop) && blockCoordinate(stop as EditableStop) === null;
    }) ?? null;

  return { ...result, autoLocateStopId };
}

/** 给某一块设封面（组里显示哪张）。 */
export function setBlockCover(
  draft: EditableJourney,
  stopId: string,
  photoId: string,
): EditableJourney {
  const stop = draft.stops.find((item) => item.id === stopId);
  if (!stop || !stop.photos.some((photo) => photo.id === photoId)) return draft;
  if (stop.coverPhotoId === photoId) return draft;
  return normalizeInPlaceOrder({
    ...draft,
    stops: draft.stops.map((item) => (item.id === stopId ? { ...item, coverPhotoId: photoId } : item)),
  });
}

/** 从某一块移除一张照片（不删照片库里的原图）。 */
export function removePhotoFromBlock(
  draft: EditableJourney,
  stopId: string,
  photoId: string,
): EditableJourney {
  const stop = draft.stops.find((item) => item.id === stopId);
  if (!stop) return draft;
  const photos = stop.photos.filter((photo) => photo.id !== photoId);
  if (photos.length === stop.photos.length) return draft;
  return normalizeInPlaceOrder({
    ...draft,
    stops: draft.stops.map((item) => (item.id === stopId ? { ...item, photos } : item)),
  });
}

/** 一块的落点（手动坐标 > 第一张有坐标的照片）。 */
export function blockCoordinate(stop: EditableStop): { lat: number; lng: number } | null {
  return stopCoordinate(stop);
}

/** 把一张照片的坐标写进草稿（照片级补坐标，供托盘/小窗复用）。 */
export function setPhotoCoordinate(
  draft: EditableJourney,
  photoId: string,
  lat: number,
  lng: number,
): EditableJourney {
  return setPhotoLocation(draft, photoId, lat, lng, 'user');
}
