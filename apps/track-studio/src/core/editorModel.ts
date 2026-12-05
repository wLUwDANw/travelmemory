/** 轨迹演示的**编辑真相源**（阶段 18）。
 *
 * ## 为什么是"展平的站点数组"，不是"天 → 站点"的嵌套
 *
 * 两种编辑器（文字列表 / 自由画布）共用同一份数据：
 *
 *   - 列表要按天分组显示，但它**只读** `date`，不拥有结构；
 *   - 画布要按站点画点连线，它只关心坐标与顺序。
 *
 * 如果按 `days[].stops[]` 存，那么"把 A 站从第 1 天拖到第 2 天"就要同时改两层数组，
 * 而且两份 UI 各自持有一份嵌套副本时，同步的边界会变得模糊。
 * 展平之后只有一个数组，`date` + `order` 是**派生标签**（由 `normalize()` 维护），
 * 拖动只是移动数组元素 + 重编号，不存在"跨层移动"。
 *
 * ## 为什么坐标分"照片自带"与"站点手动"两种
 *
 * 照片的 EXIF 坐标是**事实**；画布上点一下放的站点是**用户的决定**。
 * 阶段 18 之前，`toTrailPhotos` 只看照片坐标，于是"在画布上拖动站点"这件事
 * 无法表达（拖了也不动，因为照片有自己的坐标）。
 *
 * 这里定死优先级：**手动 > EXIF**。手动坐标一旦存在，它就是这一站所有照片的落点 ——
 * 这正是"自由编排"的含义。没手动过的站点仍然逐张用照片自己的坐标，行为与阶段 17 一致。
 *
 * ## 为什么 `draftToTrailPhotos` 要重写时间戳
 *
 * `buildJourney` 内部会按 `takenAt` **重新排序**（`packages/trail/src/journey.ts`）。
 * 也就是说：用户在列表里把第 3 站拖到第 1 站，如果只改数组顺序、不改时间，
 * 轨迹还是按老时间走 —— 编辑等于无效。
 *
 * 所以导出时按**草稿顺序**重排时间：原本递增的站点保持原时刻（不动用户的真实数据），
 * 只有当某一站的原始时间不晚于前一站时，才把整站平移到前一站之后。
 * 这样"没动过的行程"时间戳逐字不变，"拖过的行程"顺序真的会变。
 */

import {
  DEFAULT_TRANSPORT,
  type Photo,
  type TransportMode,
} from '@travelmemory/trail';
import type { SystemPhoto } from '@travelmemory/photo-source';

import { virtualIcon } from '../blocks/icons';
import type { JourneyBundle } from '@travelmemory/journey-transfer';

import { buildJourneyBundle } from './journeyBuild';
import { parseTakenAt, placeNameFromFileName } from './photoImport';

/** 一天的毫秒数（只用于把 `takenAt` 归到某一天）。 */
const DAY_MS = 86_400_000;
/** 相邻照片的最小时间间隔：保证"同一分钟拍的 10 张"也有稳定顺序。 */
const STEP_MS = 60_000;
/** 没有日期的站点排在最后用的哨兵（字典序大于任何 `YYYY-MM-DD`）。 */
const NO_DATE = '9999-12-31';
/** 本应用不采集标题，与 `App.tsx` 的默认值保持一致。 */
export const DEFAULT_JOURNEY_TITLE = '我的旅程';

/**
 * 视图尺度（阶段 21）。
 *
 * 放在 `editorModel` 而不是 `viewScope`：`EditableStop.scopeHint` 与
 * `EditableJourney.viewScopeOverride` 都要用它，而 `viewScope.ts` 又要 import 本文件 ——
 * 定义在那边就是类型环。`viewScope.ts` 会把它 re-export，导入路径对调用方仍然只有一个。
 */
export type ViewScope = 'macro' | 'micro';

export interface EditablePhoto {
  id: string;
  name: string;
  thumbnailDataUrl: string;
  /** ISO 字符串（与 `SystemPhoto` 一致），不是毫秒 —— 便于与 journey 包直接往返。 */
  takenAt?: string;
  /** WGS84。 */
  lat?: number;
  /** WGS84。 */
  lng?: number;
  /**
   * 这张照片是用户导入的还是演示数据（阶段 22.1）。
   *
   * 缺省 = `'user'`。**只用于展示分流**：演示照片不进"我的照片库"，
   * 但在演示行程自己的画布/托盘里要正常显示 —— 所以不能靠"把演示照片删掉"来实现。
   */
  sourceKind?: 'user' | 'demo';
  /** 明确不进用户照片库。缺省 `false`。 */
  hiddenInLibrary?: boolean;
  /**
   * 用户给这张照片起的标题（阶段 22.2）。缺省 undefined = 没起过，**不显示**。
   *
   * 与 `name`（文件名）分开：文件名是导入时的事实，标题是用户的表达。
   * 地图上默认只显示图片，标题只在右键信息卡与 inspector 里出现。
   */
  title?: string;
  /** 用户给这张照片定的类型（"门票""住宿"…）。缺省 undefined = 没定义，不显示。 */
  photoType?: string;
  /**
   * 坐标从哪来（阶段 22.1）。`exif` = 相机写的；`user` = 用户在地图上点的；
   * `demo` = 演示数据。
   *
   * 与 `EditableStop.manualLat` 的分工：那个是"这一站在画布上放哪"，
   * 这个是"这张照片本身在哪"。补坐标会**同时**写两者 —— 用户动的是照片，
   * 但轨迹要按站点走。
   */
  locationSource?: 'exif' | 'user' | 'demo';
  /**
   * 坐标同步去哪里（阶段 22.3）。
   *
   * - `main-library`：照片在主应用后端里，坐标要 PATCH 回去；
   * - `local-import`：本机导入，只存在这一趟草稿里，**没有**可回写的后端记录；
   * - `demo`：演示数据，只影响当前演示。
   *
   * 缺省 = 未知。按"不同步"处理（见 `photoSync.ts` 的 `resolvePhotoSync`）：
   * 把本机照片当成主应用照片去 PATCH，用户看到的就是"照片不存在"的红色报错，
   * 而他的坐标其实早就存进草稿了。
   */
  syncKind?: 'main-library' | 'local-import' | 'demo';
  /**
   * 主应用后端的真实照片 id。
   *
   * 为什么不直接用 `id`：小应用里的 id 可能来自另一个命名空间（本机导入、演示 fixture）。
   * 只有 `main-library` 的照片两个值才相同，而**写库必须用后端那一个**。
   */
  backendPhotoId?: string;
}

/** 积木类型（阶段 22 重构版）：地点积木 / 虚拟点积木。 */
export type BlockKind = 'place' | 'virtual';

/** 虚拟点的用途（图标注册表的 key 与它一一对应）。 */
export type VirtualType =
  | 'home'
  | 'fuel'
  | 'lodging'
  | 'meal'
  | 'parking'
  | 'sight'
  | 'stopover'
  | 'other';

export interface EditableStop {
  id: string;
  name: string;
  /** `YYYY-MM-DD`；空串 = 日期未知（排最后）。 */
  date: string;
  /** 当天内序号，从 0 开始；由 `normalize()` 维护，不要手改。 */
  order: number;
  /** "上午"/"下午"之类，来自 journey 包，编辑器暂不编辑它，但要透传。 */
  label?: string;
  photos: EditablePhoto[];
  /** 画布上手动放的站点（WGS84）。存在时**优先于**照片自带坐标。 */
  manualLat?: number;
  manualLng?: number;
  /**
   * 从这一站到下一站怎么走。
   *
   * - `undefined`：旧数据，按自驾处理（`ensureTransportDefaults` 会补）；
   * - `null`：**这里缺一段轨迹**（重构版的新语义）。校验报 `missing-transport`，
   *   预览与生成都会被拦住 —— 不偷偷回填成自驾，否则用户永远发现不了少了一段。
   */
  transportToNext: TransportMode | null;
  /** 这一块是地点还是虚拟点（缺省 = `place`，兼容旧草稿）。 */
  blockKind?: BlockKind;
  /** 地点的展示语义：真实地点 / 游玩点。只影响文案，不影响逻辑。 */
  placeLabel?: 'real' | 'play';
  /** 虚拟点的图标 key（与 `blocks/icons.tsx` 的注册表一致）。 */
  virtualType?: VirtualType;
  /** 虚拟点的一行补充（用户的纯文本，不拼 HTML）。 */
  note?: string;
  /**
   * 用户**手动**归组的标记（阶段 21）。同值且 ≥2 个成员的站点组成一个手动组。
   *
   * 自动合并**从不写它** —— 气泡是派生视图，只有用户点"合并/拆开"才写回草稿。
   * 可选：旧草稿、旧 journey 包、旧桥载荷都没有这个字段，缺了就当"没归组"。
   */
  clusterId?: string;
  /**
   * 单个站点的视图例外（可选）。
   *
   * - `'micro'`：**任何视图下都单独显示**。`splitCluster` 会写它 ——
   *   否则下一帧宏观视图的自动合并会立刻把刚拆开的站点又合回去，用户会以为按钮没生效。
   * - `'macro'`：用户把它放进了某个组（与 `clusterId` 同时写），仅作记录。
   *
   * 只影响"怎么画"，不影响播放与导出。
   */
  scopeHint?: ViewScope;
  /**
   * 这一站钉子上显示哪张照片（阶段 22.3）。
   *
   * 为什么需要它：站里可能有多张照片（同一天同一地点），而"钉子显示哪一张"原先
   * 隐含是"第一张有缩略图的"。于是"把 B 照片移动到这里"之后，钉子上仍然是 A ——
   * 用户会认为移动没生效。显式记一个封面，移动照片时顺手写它，所见即所得。
   * 缺省 = 没指定，回落到第一张有图的。
   */
  coverPhotoId?: string;
}

export interface EditableJourney {
  title: string;
  stops: EditableStop[];
  /**
   * 用户选择的视图尺度（阶段 21）；`undefined` = 自动判断。
   *
   * 它**不改站点本身**，只决定画布按"一站一钉"还是"相近合并成气泡"来画。
   * 与 `clusterId` 的区别：这个是"整体怎么看"，那个是"这几个站算一组"。
   */
  viewScopeOverride?: ViewScope;
  /**
   * 手动组的封面照片（阶段 22.2）：`clusterId -> photoId`。
   *
   * 为什么放在 journey 上而不是 stop 上：封面是**组**的属性，而组是若干 stop 的
   * 集合；挂到某一个 stop 上会让"哪个 stop 说了算"变成隐式规则。
   * 键是裸 `clusterId`（不带 `manual:` 前缀），与 `EditableStop.clusterId` 对齐。
   */
  clusterCoverPhotoIds?: Record<string, string>;
}

/** 导出给播放器的结果：能上轨迹的照片 + 被跳过的照片 id。 */
export interface TrailPhotoReport {
  photos: Photo[];
  /** 没有坐标、也没手动放站的——**跳过而不是编造坐标**。 */
  skippedIds: string[];
}

/* ── 小工具 ─────────────────────────────────────────────────── */

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** 坐标是否可用（两个都必须是有限数）。 */
export function hasCoordinate(lat?: number, lng?: number): boolean {
  return finite(lat) && finite(lng);
}

/** 毫秒 → `YYYY-MM-DD`（UTC）。与 `journeyBuild.isoDateFromMs` 同一口径。 */
export function dateFromMs(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toISOString().slice(0, 10);
}

/** 排序键：没有日期的排最后。 */
function dateKey(date: string): string {
  return date.length > 0 ? date : NO_DATE;
}

/**
 * 重排 `order`，并让 `stops` 按 (date, order) 升序。
 *
 * **所有**改动函数都要经过它：`order` 是派生值，手改必然不同步。
 * 返回新数组，不修改入参。
 */
export function normalize(draft: EditableJourney): EditableJourney {
  const sorted = [...draft.stops].sort((a, b) => {
    const byDate = dateKey(a.date).localeCompare(dateKey(b.date));
    return byDate !== 0 ? byDate : a.order - b.order;
  });
  const counters = new Map<string, number>();
  const stops = sorted.map((stop) => {
    const next = counters.get(stop.date) ?? 0;
    counters.set(stop.date, next + 1);
    let out = stop;
    if (stop.order !== next) out = { ...out, order: next };
    // 封面指向一张已经不在这站里的照片（被移除 / 撤销带回了旧值）→ 丢掉，
    // 否则画布会去找一张不存在的图，钉子退回序号圆点而没有任何解释。
    if (out.coverPhotoId && !out.photos.some((photo) => photo.id === out.coverPhotoId)) {
      const { coverPhotoId: _stale, ...rest } = out;
      out = rest as EditableStop;
    }
    return out;
  });
  return { ...draft, stops };
}

/**
 * **保序**规范化（阶段 22 重构版 4.0）。
 *
 * `normalize()` 会按 `(date, order)` 排序 —— 那是"照片按拍摄时间成线"时代的规则。
 * 积木模式下用户能自由上下移动，**数组顺序才是唯一真相**：一次补坐标、一次加照片
 * 都不该把虚拟点甩到所有照片之后。
 *
 * 所以这里只做两件与顺序无关的事：
 * 1. `order` 重新编号成数组下标（它只是派生展示值）；
 * 2. 清掉指向"已不在这站的照片"的封面。
 *
 * **绝不 sort。** 需要按日期排序的老入口（文字版 / 画布版）继续用 `normalize()`。
 */
export function normalizeInPlaceOrder(draft: EditableJourney): EditableJourney {
  let changed = false;
  const stops = draft.stops.map((stop, index) => {
    let out = stop;
    if (stop.order !== index) {
      out = { ...out, order: index };
    }
    if (out.coverPhotoId && !out.photos.some((photo) => photo.id === out.coverPhotoId)) {
      const { coverPhotoId: _stale, ...rest } = out;
      out = rest as EditableStop;
    }
    if (out !== stop) changed = true;
    return out;
  });
  return changed ? { ...draft, stops } : draft;
}

/* ── 构造 ───────────────────────────────────────────────────── */

export function createEmptyDraft(title: string = DEFAULT_JOURNEY_TITLE): EditableJourney {
  return { title, stops: [] };
}

/**
 * `SystemPhoto` → `EditablePhoto`。
 *
 * 抽出来是因为 `draftFromSystemPhotos` 与 `appendPhotos` 都要构造它 ——
 * 两份手写的字段列表在加 `sourceKind` 时必然会漏掉一处（第二次踩）。
 */
export function toEditablePhoto(photo: SystemPhoto): EditablePhoto {
  const out: EditablePhoto = {
    id: photo.id,
    name: photo.name,
    thumbnailDataUrl: photo.thumbnailDataUrl,
    ...(photo.takenAt ? { takenAt: photo.takenAt } : {}),
    ...(typeof photo.lat === 'number' ? { lat: photo.lat } : {}),
    ...(typeof photo.lng === 'number' ? { lng: photo.lng } : {}),
  };
  if (photo.sourceKind) out.sourceKind = photo.sourceKind;
  if (photo.hiddenInLibrary) out.hiddenInLibrary = true;
  // 阶段 22.3：同步去向必须跟着照片走完整个链路（桥 → SystemPhoto → 草稿）。
  // 少带一层，坐标就再也不会回写主应用，而且不会有任何报错。
  if (photo.syncKind) out.syncKind = photo.syncKind;
  if (photo.backendPhotoId) out.backendPhotoId = photo.backendPhotoId;
  if (photo.sourceKind === 'demo') out.locationSource = 'demo';
  else if (hasCoordinate(photo.lat, photo.lng)) out.locationSource = 'exif';
  return out;
}

/**
 * 导入的照片 → 草稿。
 *
 * 分组规则与导出（`buildJourneyBundle`）**逐字一致**：先按 UTC 日期分天，
 * 同一天里**连续的同名地点**合成一站。这样"导入 → 编辑 → 导出"不会因为
 * 编辑器另有一套分组逻辑而多出/少掉站点。
 */
export function draftFromSystemPhotos(
  photos: readonly SystemPhoto[],
  options: { title?: string } = {},
): EditableJourney {
  const rows = photos.map((photo, index) => {
    const ms = parseTakenAt(photo.takenAt);
    return { photo, index, ms, date: dateFromMs(ms) };
  });
  // 时间未知的排最后（用 index 保持稳定）
  rows.sort((a, b) => {
    const aKey = Number.isFinite(a.ms) ? a.ms : Number.POSITIVE_INFINITY;
    const bKey = Number.isFinite(b.ms) ? b.ms : Number.POSITIVE_INFINITY;
    if (aKey !== bKey) return aKey - bKey;
    return a.index - b.index;
  });

  const stops: EditableStop[] = [];
  const orderByDate = new Map<string, number>();
  for (const row of rows) {
    const { photo, date } = row;
    const name = placeNameFromFileName(photo.name);
    const last = stops[stops.length - 1];
    if (last && last.date === date && last.name === name) {
      last.photos.push(toEditablePhoto(photo));
      continue;
    }
    const order = orderByDate.get(date) ?? 0;
    orderByDate.set(date, order + 1);
    stops.push({
      id: `s${stops.length + 1}`,
      name,
      date,
      order,
      photos: [toEditablePhoto(photo)],
      transportToNext: DEFAULT_TRANSPORT,
    });
  }

  return normalize({ title: options.title ?? DEFAULT_JOURNEY_TITLE, stops });
}

/* ── 坐标 ───────────────────────────────────────────────────── */

/**
 * 一个站点的落点：**手动优先**，否则用第一张有坐标的照片。
 *
 * 都没有 → `null`（这一站不上轨迹，UI 要提示"未定位"）。
 */
export function stopCoordinate(stop: EditableStop): { lat: number; lng: number } | null {
  if (hasCoordinate(stop.manualLat, stop.manualLng)) {
    return { lat: stop.manualLat as number, lng: stop.manualLng as number };
  }
  for (const photo of stop.photos) {
    if (hasCoordinate(photo.lat, photo.lng)) {
      return { lat: photo.lat as number, lng: photo.lng as number };
    }
  }
  return null;
}

/** 站点是否已经有落点（UI 用它决定打不打"未定位"标）。 */
export function stopIsPlaced(stop: EditableStop): boolean {
  return stopCoordinate(stop) !== null;
}

/**
 * 这一站钉子上显示的照片（阶段 22.3）。
 *
 * 顺序：用户指定的封面 → 第一张有缩略图的 → `null`（画成序号圆点）。
 * 只在 `editorModel` 里判一次，画布与右键信息卡共用，避免两处各挑一张。
 */
export function coverPhotoOf(stop: EditableStop): EditablePhoto | null {
  if (stop.coverPhotoId) {
    const pinned = stop.photos.find((photo) => photo.id === stop.coverPhotoId);
    if (pinned) return pinned;
  }
  return stop.photos.find((photo) => photo.thumbnailDataUrl) ?? null;
}

/* ── 导出给播放器 ───────────────────────────────────────────── */

interface TimedPhoto {
  photo: EditablePhoto;
  ms: number;
}

/**
 * 按**草稿顺序**重排时间戳（见文件头）。返回每个站点内每张照片的毫秒数。
 *
 * 不变量：
 *   1. 逐站严格递增（站内至少差 1s）；
 *   2. 原本就递增的站点，时间戳**逐字不变**（不打扰真实数据）。
 */
function assignTimes(stops: readonly EditableStop[]): TimedPhoto[][] {
  let cursor = Number.NEGATIVE_INFINITY;
  return stops.map((stop) => {
    const raw = stop.photos.map((photo) => parseTakenAt(photo.takenAt));
    const known = raw.filter((value) => Number.isFinite(value));
    const knownMin = known.length > 0 ? Math.min(...known) : Number.NaN;

    let base: number;
    let times: number[];
    if (Number.isFinite(knownMin)) {
      // 保持原时刻；只有当这一站"跑到上一站前面去了"才整站平移
      base = Number.isFinite(cursor) ? Math.max(knownMin, cursor + STEP_MS) : knownMin;
      const shift = base - knownMin;
      times = raw.map((value, index) =>
        Number.isFinite(value) ? value + shift : base + STEP_MS * (index + 1),
      );
    } else {
      // 整站都没有时间：按顺序发伪时间戳（只为排序稳定，不代表真实时刻）
      base = Number.isFinite(cursor) ? cursor + STEP_MS : 0;
      times = raw.map((_, index) => base + STEP_MS * (index + 1));
    }

    for (let i = 1; i < times.length; i += 1) {
      if (times[i] <= times[i - 1]) times[i] = times[i - 1] + 1000;
    }
    cursor = times.length > 0 ? times[times.length - 1] : cursor;

    return stop.photos.map((photo, index) => ({ photo, ms: times[index] }));
  });
}

/**
 * 草稿 → `Photo[]`（播放器 / 轨迹内核的输入）。
 *
 * 三条规则：
 *   1. 顺序 = 草稿顺序（时间戳被重排，见文件头）；
 *   2. 坐标 = 手动 > EXIF；两者都没有 → **跳过**（进 `skippedIds`）；
 *   3. 交通方式只写在**每站最后一张**上 —— 站内那几公里不单独成段，
 *      内核按"缺省继承上一段"处理（`packages/trail/src/types.ts` 的注释）。
 */
export function trailPhotoReport(draft: EditableJourney): TrailPhotoReport {
  return trailPhotoReportOf(normalize(draft));
}

/**
 * 积木模式专用：**按数组顺序**产出轨迹点，不按日期重排。
 *
 * 两个入口都调它。否则「补一次坐标 → normalize 按日期排序 → 虚拟点掉到最后」，
 * 用户看到的是"我明明把它放在中间"。
 */
export function trailPhotoReportInOrder(draft: EditableJourney): TrailPhotoReport {
  return trailPhotoReportOf(normalizeInPlaceOrder(draft));
}

function trailPhotoReportOf(draft: EditableJourney): TrailPhotoReport {
  const ordered = draft.stops;
  const timed = assignTimes(ordered);
  const photos: Photo[] = [];
  const skippedIds: string[] = [];

  ordered.forEach((stop, stopIndex) => {
    const manual = hasCoordinate(stop.manualLat, stop.manualLng)
      ? { lat: stop.manualLat as number, lng: stop.manualLng as number }
      : null;

    const placed: Photo[] = [];
    for (const item of timed[stopIndex]) {
      const source = manual ?? (hasCoordinate(item.photo.lat, item.photo.lng)
        ? { lat: item.photo.lat as number, lng: item.photo.lng as number }
        : null);
      if (!source) {
        skippedIds.push(item.photo.id);
        continue;
      }
      placed.push({
        id: item.photo.id,
        thumb: item.photo.thumbnailDataUrl,
        lat: source.lat,
        lng: source.lng,
        takenAt: item.ms,
        placeName: stop.name,
        locationSource: manual ? 'manual' : 'exif',
      });
    }

    /**
     * 虚拟点也要上轨迹（阶段 22 重构版 2.0 修的真 bug）。
     *
     * 以前这里只为 `stop.photos` 产出 `Photo`，而虚拟点 `photos` 恒为 0 ——
     * 于是它在 `prepareScene` 里根本不存在：作为起点没有第一段、作为终点没有最后一段、
     * 作为中间点前后都断。用户看到的正是"虚拟点在预览里没有轨迹过去"。
     *
     * 合成规则（不进编辑器、不算照片张数）：
     * - id 带 `virtual:` 前缀，保证与真实照片 id 不可能撞；
     * - `thumb` 留空 → 播放器画图标/圆点而不是缩略图；
     * - `placeName` 用图标中文名（「家」「住宿」），悬浮卡与导出都用它；
     * - 时间取该站日期的正午（UTC），保证按日期排序时落在当天中间。
     */
    if (stop.blockKind === 'virtual' && manual) {
      const time = Date.parse(`${stop.date}T12:00:00.000Z`);
      photos.push({
        id: `virtual:${stop.id}`,
        thumb: '',
        lat: manual.lat,
        lng: manual.lng,
        takenAt: Number.isFinite(time) ? time : Date.now(),
        placeName: virtualIcon(stop.virtualType).label,
        locationSource: 'manual',
        ...(stop.transportToNext !== null && stop.transportToNext !== undefined
          ? { transportToNext: stop.transportToNext }
          : {}),
      });
      return;
    }

    // 离站那一段的交通方式挂在"这一站最后一张能上线的照片"上。
    // 重构版允许 `null`（这里缺一段轨迹）：导出给播放器时只能给一个具体值，
    // 校验会在预览前拦住它，所以这里退回默认值不会产生"看起来对、其实错"的轨迹。
    if (placed.length > 0) {
      placed[placed.length - 1].transportToNext =
        stop.transportToNext ?? DEFAULT_TRANSPORT;
    }
    photos.push(...placed);
  });

  return { photos, skippedIds };
}

/** 只要照片的便捷入口（播放器用）。需要知道跳过了谁时用 `trailPhotoReport`。 */
export function draftToTrailPhotos(draft: EditableJourney): Photo[] {
  return trailPhotoReport(draft).photos;
}

/**
 * 播放器的固定时间基准（1970-01-01T00:00:00Z）与步长。
 *
 * 为什么要有：`packages/trail` 的 `buildJourney()` 内部还会 `sort(a.takenAt - b.takenAt)`。
 * 只把草稿顺序修对没用 —— 传给播放器的 `takenAt` 只要不是单调递增，
 * 虚拟点就会被排到末尾（用户实机看到的正是这个）。
 *
 * 所以积木模式下，`takenAt` **不再代表拍摄时刻**，而是"第几个点"：
 * 基准 + 下标 × 步长。真实拍摄时间仍在 `EditablePhoto.takenAt` 里，
 * 只用于展示，不参与排序。
 */
export const PLAYBACK_TIME_BASE_MS = Date.UTC(1970, 0, 1);
export const PLAYBACK_TIME_STEP_MS = 60_000;

/**
 * 积木模式：按数组顺序产出轨迹点，并把 `takenAt` 重写成**单调递增**。
 *
 * 这是"虚拟点排到最后"的根因修复：`buildJourney` 的排序保留不动，
 * 但它拿到的输入已经与积木顺序一致，排完还是同一个顺序。
 */
export function draftToTrailPhotosInOrder(draft: EditableJourney): Photo[] {
  return withMonotonicTimes(trailPhotoReportInOrder(draft).photos);
}

/**
 * 把一组点的 `takenAt` 按**数组下标**重写（纯函数，不改入参）。
 *
 * 抽出来是为了让 HTML 导出、E2E 断言、单测都用同一套时间口径 ——
 * 三处各写一遍就会出现"页面上对、导出后错"。
 */
export function withMonotonicTimes(photos: readonly Photo[]): Photo[] {
  return photos.map((photo, index) => ({
    ...photo,
    takenAt: PLAYBACK_TIME_BASE_MS + index * PLAYBACK_TIME_STEP_MS,
  }));
}

/** 哪些照片不会上轨迹（列表编辑器用来提示"这 N 张没有位置"）。 */
export function unplacedPhotoIds(draft: EditableJourney): string[] {
  return trailPhotoReport(draft).skippedIds;
}

/* ── 不可变编辑 ─────────────────────────────────────────────── */

function mapStop(
  draft: EditableJourney,
  stopId: string,
  update: (stop: EditableStop) => EditableStop,
): EditableJourney {
  let changed = false;
  const stops = draft.stops.map((stop) => {
    if (stop.id !== stopId) return stop;
    changed = true;
    return update(stop);
  });
  return changed ? normalize({ ...draft, stops }) : draft;
}

/** 画布拖动 → 手动坐标。这是"自由编排"唯一的写入点。 */
export function applyStopMove(
  draft: EditableJourney,
  stopId: string,
  lat: number,
  lng: number,
): EditableJourney {
  if (!hasCoordinate(lat, lng)) return draft;
  return mapStop(draft, stopId, (stop) => ({ ...stop, manualLat: lat, manualLng: lng }));
}

/** 清掉手动坐标，回到"跟随照片 EXIF"。 */
export function resetStopLocation(draft: EditableJourney, stopId: string): EditableJourney {
  return mapStop(draft, stopId, (stop) => {
    const next = { ...stop };
    delete next.manualLat;
    delete next.manualLng;
    return next;
  });
}

/** 在**同一天内**把站点挪到目标下标。跨天移动不做（日期是事实，要改日期请用 `setStopDate`）。 */
export function reorderStops(
  draft: EditableJourney,
  stopId: string,
  toIndexInDay: number,
): EditableJourney {
  const current = normalize(draft);
  const target = current.stops.find((stop) => stop.id === stopId);
  if (!target) return draft;

  const sameDay = current.stops.filter((stop) => stop.date === target.date);
  const from = sameDay.findIndex((stop) => stop.id === stopId);
  const to = Math.max(0, Math.min(sameDay.length - 1, Math.trunc(toIndexInDay)));
  if (from === to) return draft;

  const reordered = [...sameDay];
  const [moved] = reordered.splice(from, 1);
  reordered.splice(to, 0, moved);

  // 把这一天的新顺序写回全局数组：其余日期保持原位。
  // **必须同时重编号 `order`**：`normalize` 是按 (date, order) 排的，
  // 只挪数组位置会把它们按旧 order 排回去（第一版就是这么错的）。
  let cursor = 0;
  const stops = current.stops.map((stop) => {
    if (stop.date !== target.date) return stop;
    const next = reordered[cursor];
    const order = cursor;
    cursor += 1;
    return next === stop
      ? stop.order === order
        ? stop
        : { ...stop, order }
      : { ...next, order };
  });
  return normalize({ ...current, stops });
}

/** 改日期（跨天移动）。`order` 由 `normalize` 重排到当天末尾。 */
export function setStopDate(
  draft: EditableJourney,
  stopId: string,
  date: string,
): EditableJourney {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) && date.length > 0) return draft;
  const sameDayCount = draft.stops.filter((stop) => stop.date === date).length;
  return mapStop(draft, stopId, (stop) => ({ ...stop, date, order: sameDayCount }));
}

export function removeStop(draft: EditableJourney, stopId: string): EditableJourney {
  const stops = draft.stops.filter((stop) => stop.id !== stopId);
  return stops.length === draft.stops.length ? draft : normalize({ ...draft, stops });
}

/** 删一张照片；站点**保留**（空站点是合法的：画布上可以先放站、后补照片）。 */
export function removePhoto(draft: EditableJourney, photoId: string): EditableJourney {
  let changed = false;
  const stops = draft.stops.map((stop) => {
    const photos = stop.photos.filter((photo) => photo.id !== photoId);
    if (photos.length === stop.photos.length) return stop;
    changed = true;
    return { ...stop, photos };
  });
  return changed ? { ...draft, stops } : draft;
}

export function setTransport(
  draft: EditableJourney,
  stopId: string,
  transport: TransportMode | null,
): EditableJourney {
  return mapStop(draft, stopId, (stop) =>
    stop.transportToNext === transport ? stop : { ...stop, transportToNext: transport },
  );
}

export function renameStop(
  draft: EditableJourney,
  stopId: string,
  name: string,
): EditableJourney {
  const trimmed = name.trim();
  if (trimmed.length === 0) return draft;
  return mapStop(draft, stopId, (stop) =>
    stop.name === trimmed ? stop : { ...stop, name: trimmed },
  );
}

/** 在画布上点一下 → 新增空站点。日期取"最后一站的日期"，没有就今天。 */
export function addStopAt(
  draft: EditableJourney,
  lat: number,
  lng: number,
  name?: string,
): EditableJourney {
  if (!hasCoordinate(lat, lng)) return draft;
  const last = draft.stops[draft.stops.length - 1];
  const date = last ? last.date : dateFromMs(Date.now());
  const sameDayCount = draft.stops.filter((stop) => stop.date === date).length;
  const stop: EditableStop = {
    id: `s${Date.now().toString(36)}${draft.stops.length}`,
    name: (name ?? '').trim() || `站点 ${draft.stops.length + 1}`,
    date,
    order: sameDayCount,
    photos: [],
    manualLat: lat,
    manualLng: lng,
    transportToNext: last ? last.transportToNext : DEFAULT_TRANSPORT,
  };
  return normalize({ ...draft, stops: [...draft.stops, stop] });
}

/**
 * 给**一张照片**补坐标（阶段 20：浅色嵌入版把补点页接回草稿）。
 *
 * 只写照片自己的 `lat/lng`，不碰站点的手动坐标 —— 手动坐标是"站长什么样"的
 * 最终裁决，补一张照片不该把用户拖过的站点拽回去。站点落点仍由 `stopCoordinate`
 * 按"手动 > 照片"决定。
 */
export function setPhotoLocation(
  draft: EditableJourney,
  photoId: string,
  lat: number,
  lng: number,
  source: 'user' | 'exif' = 'user',
): EditableJourney {
  if (!hasCoordinate(lat, lng)) return draft;
  let changed = false;
  const stops = draft.stops.map((stop) => {
    if (!stop.photos.some((photo) => photo.id === photoId)) return stop;
    const photos = stop.photos.map((photo) => {
      if (photo.id !== photoId) return photo;
      if (photo.lat === lat && photo.lng === lng) return photo;
      changed = true;
      // 用户点的坐标：`locationSource` 要跟着变，否则导出时会自称"来自 EXIF"，
      // 而 EXIF 说的是别的地方（跨时区/漂移时这会变成一条错的事实）
      return { ...photo, lat, lng, locationSource: source };
    });
    return { ...stop, photos };
  });
  if (!changed) return draft;
  return normalize({ ...draft, stops });
}

/**
 * 改用户给照片写的**标题 / 类型**（阶段 22.3 补 22.2 的前债）。
 *
 * 两条规矩：
 * 1. 空串 = 清空（当"没定义"处理），**不要**退回文件名 —— 文件名是导入时的事实，
 *    用户把标题删掉的意思是"不显示标题"，不是"改叫 IMG_0421"。
 * 2. 目标照片不存在时原样返回同一个对象（调用方用 `===` 判"要不要压历史"）。
 */
export function setPhotoMeta(
  draft: EditableJourney,
  photoId: string,
  meta: { title?: string; photoType?: string },
): EditableJourney {
  const cleanTitle = typeof meta.title === 'string' ? meta.title.trim() : undefined;
  const cleanType = typeof meta.photoType === 'string' ? meta.photoType.trim() : undefined;
  let changed = false;
  const stops = draft.stops.map((stop) => {
    if (!stop.photos.some((photo) => photo.id === photoId)) return stop;
    const photos = stop.photos.map((photo) => {
      if (photo.id !== photoId) return photo;
      const next: EditablePhoto = { ...photo };
      if (cleanTitle !== undefined) {
        if (cleanTitle.length === 0) delete next.title;
        else next.title = cleanTitle;
      }
      if (cleanType !== undefined) {
        if (cleanType.length === 0) delete next.photoType;
        else next.photoType = cleanType;
      }
      if (next.title === photo.title && next.photoType === photo.photoType) return photo;
      changed = true;
      return next;
    });
    return { ...stop, photos };
  });
  if (!changed) return draft;
  return normalize({ ...draft, stops });
}

/**
 * 把**已经在地图上**的一张照片移动到新位置（阶段 22.3）。
 *
 * 与两个相似动作的分工（三者都不新增站点、不复制照片）：
 *
 * ```text
 * setPhotoLocation   补坐标：只写照片自己的坐标，站点位置不变（"这一站还是这一站"）
 * moveExistingPhoto  移动  ：写照片坐标 + 站点手动坐标 + 把这张设成该站封面
 * applyStopMove      拖动  ：只写站点手动坐标（普通站点，没有照片）
 * ```
 *
 * 为什么必须一起写站点坐标：照片坐标只决定"照片在哪"，钉子画在**站点**上
 * （`stopCoordinate`：手动 > 照片）。只改照片的话，钉子纹丝不动 —— 用户点了
 * "移到这里"却什么都没发生，会再点一次，然后就出现了两个他以为是两个的标记。
 *
 * 为什么不新增站：一个 photoId 只能有一个可见标记。这条是硬不变量，
 * 见 `assertNoDuplicatePhotoMarkers` 与 `PhotoMovePicker` 的测试。
 */
export function moveExistingPhoto(
  draft: EditableJourney,
  photoId: string,
  lat: number,
  lng: number,
): EditableJourney {
  if (!hasCoordinate(lat, lng)) return draft;
  const index = draft.stops.findIndex((stop) => stop.photos.some((photo) => photo.id === photoId));
  if (index < 0) return draft;
  const target = draft.stops[index];
  const photos = target.photos.map((photo) =>
    photo.id === photoId ? { ...photo, lat, lng, locationSource: 'user' as const } : photo,
  );
  const stops = [...draft.stops];
  stops[index] = {
    ...target,
    photos,
    manualLat: lat,
    manualLng: lng,
    // 顺手把"我点的这张"设成封面：这一站可能有好几张照片，不设的话钉子上
    // 还是原来那张，用户看不出移动生效了。
    coverPhotoId: photoId,
  };
  return normalize({ ...draft, stops });
}

/**
 * 往草稿里**追加**照片（阶段 20：「＋ 照片」按钮）。
 *
 * 归站规则与 `draftFromSystemPhotos` 一致：同一天、同名 → 并进那一站；
 * 否则新建一站。**不重排已有站点**：用户拖过/改过名的编排不该因为多导入两张照片被冲掉，
 * 新站追加在末尾之后由 `normalize` 按时间归位（它只按 `date` + `order` 排序）。
 *
 * 照片 id 冲突（同一次导入被重复添加）直接跳过，不做去重弹窗 —— 静默幂等比弹窗好。
 */
export function appendPhotos(
  draft: EditableJourney,
  photos: readonly SystemPhoto[],
): EditableJourney {
  if (photos.length === 0) return draft;
  const existing = new Set<string>();
  for (const stop of draft.stops) for (const photo of stop.photos) existing.add(photo.id);

  const rows = photos
    .filter((photo) => !existing.has(photo.id))
    .map((photo, index) => {
      const ms = parseTakenAt(photo.takenAt);
      return { photo, index, ms, date: dateFromMs(ms), name: placeNameFromFileName(photo.name) };
    });
  if (rows.length === 0) return draft;
  rows.sort((a, b) => {
    const aKey = Number.isFinite(a.ms) ? a.ms : Number.POSITIVE_INFINITY;
    const bKey = Number.isFinite(b.ms) ? b.ms : Number.POSITIVE_INFINITY;
    if (aKey !== bKey) return aKey - bKey;
    return a.index - b.index;
  });

  const stops = draft.stops.map((stop) => ({ ...stop, photos: [...stop.photos] }));
  for (const row of rows) {
    // 从后往前找"同一天 + 同名"的最后一站：用户可能已经在同一天里排过别的站，
    // 追加到"最后出现的那个同名站"才符合直觉。
    let target: EditableStop | undefined;
    for (let i = stops.length - 1; i >= 0; i -= 1) {
      if (stops[i].date === row.date && stops[i].name === row.name) {
        target = stops[i];
        break;
      }
    }
    const photo = toEditablePhoto(row.photo);
    if (target) {
      target.photos.push(photo);
      continue;
    }
    stops.push({
      id: `s${Date.now().toString(36)}${stops.length}`,
      name: row.name,
      date: row.date,
      order: 0,
      photos: [photo],
      transportToNext: DEFAULT_TRANSPORT,
    });
  }
  return normalize({ ...draft, stops });
}

/* ── 顺序、清空、组封面（阶段 22.2） ────────────────────────── */

/**
 * 清空当前行程（保留标题）。
 *
 * **只清草稿**：不碰照片库、不碰后端、不碰信物身份。撤销能恢复 ——
 * 所以 `clearDraft` 必须返回一份**新的**空草稿，调用方走 `commit`。
 */
export function clearDraft(draft: EditableJourney): EditableJourney {
  if (draft.stops.length === 0 && !draft.viewScopeOverride && !draft.clusterCoverPhotoIds) {
    return draft;
  }
  return { title: draft.title, stops: [] };
}

/**
 * 把某一站挪到指定下标（跨天也成立）。
 *
 * ## 为什么不能只交换两个 stop 对象
 *
 * `normalize()` 按 `(date, order)` 排序。把第 5 站和"第 1 站"交换对象之后，
 * 两者的 `date` 也跟着换了 —— 再排一次就又回到原样（"移了等于没移"）。
 *
 * 所以这里的口径是：**位置决定日期**。移动之后，第 i 个位置沿用移动前第 i 个
 * 位置原有的日期。于是"移到最前"= 它成为第一天，"其余各站顺移一天"，
 * 这正是用户手动排序时的心智模型。
 */
export function moveStopToIndex(
  draft: EditableJourney,
  stopId: string,
  toIndex: number,
): EditableJourney {
  const current = normalize(draft);
  const from = current.stops.findIndex((stop) => stop.id === stopId);
  if (from < 0) return draft;
  const to = Math.max(0, Math.min(current.stops.length - 1, Math.trunc(toIndex)));
  if (from === to) return draft;

  const slots = current.stops.map((stop) => stop.date);
  const ordered = [...current.stops];
  const [moved] = ordered.splice(from, 1);
  ordered.splice(to, 0, moved);

  const stops = ordered.map((stop, index) => ({
    ...stop,
    date: slots[index],
    order: 0,
  }));
  return normalize({ ...current, stops });
}

/** 前移 / 后移一层。`direction` 用语义名而不是 ±1，调用点读起来不会搞反。 */
export function moveStop(
  draft: EditableJourney,
  stopId: string,
  direction: 'up' | 'down',
): EditableJourney {
  // 下标从规范化后的顺序里算，但把**原始 draft** 交给 `moveStopToIndex`：
  // 传规范化副本会让"没变化"返回副本而不是入参，调用方就没法用 `===` 判断有没有改。
  const from = normalize(draft).stops.findIndex((stop) => stop.id === stopId);
  if (from < 0) return draft;
  return moveStopToIndex(draft, stopId, direction === 'up' ? from - 1 : from + 1);
}

/** 移到最前 / 最后。 */
export function moveStopToEdge(
  draft: EditableJourney,
  stopId: string,
  edge: 'first' | 'last',
): EditableJourney {
  const last = normalize(draft).stops.length - 1;
  return moveStopToIndex(draft, stopId, edge === 'first' ? 0 : last);
}

/**
 * 从当前行程里移除一张照片，**并把变空的站一起清掉**。
 *
 * 与 `removePhoto` 的区别：那个保留空站（画布上"先放站、后补照片"是合法状态），
 * 这个用在"从行程移除"的右键菜单里 —— 用户删掉最后一站的照片，期望那一站也消失，
 * 而不是留一个空钉子。**两张都不碰照片库**。
 */
export function removePhotoFromDraft(draft: EditableJourney, photoId: string): EditableJourney {
  const without = removePhoto(draft, photoId);
  if (without === draft) return draft;
  const stops = without.stops.filter((stop) => stop.photos.length > 0);
  return normalize({
    ...without,
    stops,
    // 组封面指向被删照片时一并清掉，否则气泡会去取一张不存在的图
    ...(without.clusterCoverPhotoIds
      ? {
          clusterCoverPhotoIds: Object.fromEntries(
            Object.entries(without.clusterCoverPhotoIds).filter(([, id]) => id !== photoId),
          ),
        }
      : {}),
  });
}

/**
 * 给"没有明确交通方式"的站点补默认值（自驾）。
 *
 * 不用来修历史数据 —— 只在导出/重画前做一次兜底，避免线段因为 `undefined`
 * 掉进某个未定义分支（旧草稿、旧 journey 包都可能有）。
 */
export function ensureTransportDefaults(draft: EditableJourney): EditableJourney {
  let changed = false;
  const stops = draft.stops.map((stop) => {
    // 阶段 22 重构版：**只补 `undefined`**。`null` 是用户显式留的空位
    // （"这里缺一段轨迹"），补成自驾就把一条校验错误悄悄抹掉了。
    if (stop.transportToNext !== undefined) return stop;
    changed = true;
    return { ...stop, transportToNext: DEFAULT_TRANSPORT };
  });
  return changed ? { ...draft, stops } : draft;
}

/**
 * 在某一站**之后**插入一个新站（"从这里插入站点" / 轨迹线段右键）。
 *
 * 日期跟随被插入的那一站 —— 插在两天之间时，用户的心智是"就在这一段里"，
 * 而不是"跳到今天"。
 */
export function insertStopAfter(
  draft: EditableJourney,
  afterStopId: string,
  lat: number,
  lng: number,
  name?: string,
): { draft: EditableJourney; stopId: string | null } {
  if (!hasCoordinate(lat, lng)) return { draft, stopId: null };
  const current = normalize(draft);
  const index = current.stops.findIndex((stop) => stop.id === afterStopId);
  const id = `s${Date.now().toString(36)}${current.stops.length}`;
  const anchor = index >= 0 ? current.stops[index] : current.stops[current.stops.length - 1];
  const date = anchor ? anchor.date : dateFromMs(Date.now());
  const order = anchor ? anchor.order + 1 : 0;
  const stop: EditableStop = {
    id,
    name: (name ?? '').trim() || `站点 ${current.stops.length + 1}`,
    date,
    order,
    photos: [],
    manualLat: lat,
    manualLng: lng,
    transportToNext: DEFAULT_TRANSPORT,
  };
  const stops = [...current.stops];
  // 同一站之后的其他站顺移一位，避免 order 撞车后被 normalize 排到别处
  const shifted = stops.map((item) =>
    item.date === date && item.order >= order ? { ...item, order: item.order + 1 } : item,
  );
  shifted.splice(index >= 0 ? index + 1 : shifted.length, 0, stop);
  return { draft: normalize({ ...current, stops: shifted }), stopId: id };
}

/**
 * 给手动组设封面。
 *
 * 组不在草稿里（自动合并出来的气泡）时**先落成手动组**：封面是"用户的选择"，
 * 选择必须能被撤销、能被再次打开时看到 —— 挂在派生气泡上没有持久化位置。
 * 返回 `{ draft, clusterId }`，调用方用它把 UI 的选中态指向新的手动组。
 */
export function setClusterCover(
  draft: EditableJourney,
  memberStopIds: readonly string[],
  photoId: string,
): { draft: EditableJourney; clusterId: string | null } {
  const wanted = new Set(memberStopIds);
  const members = draft.stops.filter((stop) => wanted.has(stop.id));
  if (members.length < 2) return { draft, clusterId: null };
  const owned = members.some((stop) => stop.photos.some((photo) => photo.id === photoId));
  if (!owned) return { draft, clusterId: null };

  // 已有 clusterId 就沿用，否则新开一个（与 `mergeIntoCluster` 的 id 口径一致）
  const existing = members.find((stop) => stop.clusterId)?.clusterId;
  const clusterId = existing ?? `g${Date.now().toString(36)}`;
  const stops = draft.stops.map((stop) =>
    wanted.has(stop.id)
      ? { ...stop, clusterId, scopeHint: 'macro' as const }
      : stop,
  );
  return {
    draft: {
      ...draft,
      stops,
      clusterCoverPhotoIds: { ...(draft.clusterCoverPhotoIds ?? {}), [clusterId]: photoId },
    },
    clusterId,
  };
}

/** 取某个组的封面照片 id（没有就用 undefined，由调用方回落到第一张有图的）。 */
export function clusterCoverPhotoId(
  draft: EditableJourney,
  clusterId: string,
): string | undefined {
  const bare = clusterId.replace(/^manual:/, '');
  return draft.clusterCoverPhotoIds?.[bare];
}

/* ── journey 包互转（journey-2026.1） ────────────────────────── */

/** 草稿 → bundle 的入参形状：`buildJourneyBundle` 需要的字段它都有。 */
interface ExportPhotoLike {
  id: string;
  name: string;
  thumbnailDataUrl: string;
  takenAt?: string;
  lat?: number;
  lng?: number;
}

/**
 * 草稿 → `SystemPhoto` 形状（**只填导出用得上的字段**）。
 *
 * 坐标同样遵守"手动优先"，时间用重排后的值（否则导出会按老时间排序）。
 * 没有坐标的照片**保留**在 bundle 里（它是行程的一部分），只是不带坐标 ——
 * 这与"不进轨迹"不矛盾：轨迹是线，bundle 是相册。
 */
export function draftToExportPhotos(draft: EditableJourney): ExportPhotoLike[] {
  const ordered = normalize(draft).stops;
  const timed = assignTimes(ordered);
  const out: ExportPhotoLike[] = [];
  ordered.forEach((stop, index) => {
    const manual = hasCoordinate(stop.manualLat, stop.manualLng)
      ? { lat: stop.manualLat as number, lng: stop.manualLng as number }
      : null;
    for (const item of timed[index]) {
      const lat = manual?.lat ?? item.photo.lat;
      const lng = manual?.lng ?? item.photo.lng;
      out.push({
        id: item.photo.id,
        name: item.photo.name,
        thumbnailDataUrl: item.photo.thumbnailDataUrl,
        takenAt: new Date(item.ms).toISOString(),
        lat: hasCoordinate(lat, lng) ? lat : undefined,
        lng: hasCoordinate(lat, lng) ? lng : undefined,
      });
    }
  });
  return out;
}

/** 草稿 → `JourneyBundle`。复用导出路径的分天/合并规则，保证与阶段 17 结构一致。 */
export function draftToBundle(
  draft: EditableJourney,
  exportedAt?: string,
): JourneyBundle {
  return buildJourneyBundle({
    title: draft.title,
    photos: draftToExportPhotos(draft),
    exportedAt,
  });
}

/** `JourneyBundle` → 草稿。坐标取照片自带的；没有就留给用户在画布上放站。 */
export function bundleToDraft(bundle: JourneyBundle): EditableJourney {
  const stops: EditableStop[] = [];
  for (const day of bundle.days) {
    for (const place of day.places) {
      const order = stops.filter((stop) => stop.date === day.date).length;
      stops.push({
        id: `s${stops.length + 1}`,
        name: place.name,
        date: day.date,
        order,
        ...(place.label ? { label: place.label } : {}),
        photos: place.photos.map((photo) => ({
          id: photo.id,
          name: photo.caption ?? place.name,
          thumbnailDataUrl: photo.thumbnailDataUrl,
          takenAt: photo.takenAt,
          lat: photo.lat,
          lng: photo.lng,
        })),
        transportToNext: DEFAULT_TRANSPORT,
      });
    }
  }
  return normalize({ title: bundle.title, stops });
}

/** 一天有多少毫秒（给上层做"按天统计"时用，导出避免重复写魔数）。 */
export function dayMs(): number {
  return DAY_MS;
}
