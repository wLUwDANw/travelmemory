/** 跨 iframe 传输的照片形状与解析。
 *
 * ## 为什么解析器在契约包，而不是各应用各写一份
 *
 * 两个小应用原来的 `parseBridgePhotos()` 逐字相同：缺 `id` 补 `p_bridgeN`、
 * 缺 `name` 补"照片N"、`thumbnailDataUrl` 不是 data URL 就用兜底图、
 * `lat/lng` 必须是有限数。这段逻辑一旦分叉，"同一张照片在轨迹演示里能看、
 * 在分享里看不到"就会变成偶发 bug。
 *
 * 兜底缩略图由调用方传入（`fallbackThumbnail`），而不是让契约包依赖
 * `@travelmemory/photo-source`：契约包保持零运行时依赖，哪张兜底图是
 * 应用的选择，不是协议的规定。
 */

import type { BridgeTripSummary } from './protocol';

/** 线上传输的一张照片。字段与 `@travelmemory/photo-source` 的 `SystemPhoto` 结构兼容。 */
export interface BridgePhoto {
  id: string;
  /** 缩略图字节。通过 `postMessage(..., transfer)` 移交，接收方直接接管。 */
  bytes: ArrayBuffer;
  name: string;
  thumbnailDataUrl: string;
  takenAt?: string;
  lat?: number;
  lng?: number;
  /**
   * 这张照片是用户导入的，还是演示数据生成的（阶段 22.1）。
   *
   * 为什么必须在**线上**区分：演示行程的照片是程序化生成的渐变块，没有原图也没有
   * 缩略图。一旦它们混进"我的照片库"，用户看到的就是一排空白方块，以为是导入失败。
   * 旧的宿主不传这个字段 → 按 `'user'` 处理（那是 v3 时代唯一可能的东西）。
   */
  sourceKind?: 'user' | 'demo';
  /** 明确标记"不进照片库"。缺省视为 `false`。 */
  hiddenInLibrary?: boolean;
  /**
   * 坐标同步去向（阶段 22.3）。**不改协议版本**：加的是可选字段，
   * 老宿主不发、老子应用不读，双方都不会因此崩。
   *
   * `'main-library'` 表示"这张照片在主应用后端里有记录，坐标要 PATCH 回去"。
   * 宿主必须同时给 `backendPhotoId`；只有两个都在，子应用才会发 `photo-location`。
   */
  syncKind?: 'main-library' | 'local-import' | 'demo';
  /**
   * 主应用后端的真实照片 id。
   *
   * 为什么单独给一个字段而不是让子应用拿 `id` 去 PATCH：子应用里的 id 可能来自
   * 本机导入或演示 fixture，形状和主库 id 一样但根本不是同一张照片。
   * 拿它去 PATCH 会得到 404，而用户的坐标其实一直在草稿里。
   */
  backendPhotoId?: string;
}

/**
 * 接受 `ArrayBuffer` 与视图（某些环境把 transfer 后的东西交回成视图）。
 *
 * 视图必须按 `byteOffset + byteLength` 切片：直接拿 `.buffer` 会把整段底层
 * 内存当成这张照片，得到一张"首尾多出一截"的坏图。
 */
export function toBridgeArrayBuffer(value: unknown): ArrayBuffer | null {
  if (value instanceof ArrayBuffer) return value;
  if (ArrayBuffer.isView(value)) {
    const view = value as ArrayBufferView;
    return view.buffer instanceof ArrayBuffer
      ? view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength)
      : null;
  }
  return null;
}

/**
 * 把父窗口传来的 `unknown` 数组洗成 `BridgePhoto[]`。非法元素**静默丢弃**。
 *
 * 为什么不抛错：嵌入模式下抛错会让整个应用白屏，而用户完全不知道发生了什么。
 * 少一张照片是可见但可恢复的；白屏不是。
 */
export function parseBridgePhotos(raw: unknown, fallbackThumbnail: string): BridgePhoto[] {
  if (!Array.isArray(raw)) return [];
  const out: BridgePhoto[] = [];
  raw.forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const record = item as Record<string, unknown>;
    const bytes = toBridgeArrayBuffer(record.bytes);
    if (!bytes) return;
    const thumbnail =
      typeof record.thumbnailDataUrl === 'string' && record.thumbnailDataUrl.startsWith('data:')
        ? record.thumbnailDataUrl
        : fallbackThumbnail;
    const photo: BridgePhoto = {
      id: typeof record.id === 'string' && record.id.length > 0 ? record.id : `p_bridge${index}`,
      bytes,
      name: typeof record.name === 'string' && record.name.length > 0 ? record.name : `照片${index + 1}`,
      thumbnailDataUrl: thumbnail,
    };
    if (typeof record.takenAt === 'string') photo.takenAt = record.takenAt;
    if (typeof record.lat === 'number' && Number.isFinite(record.lat)) photo.lat = record.lat;
    if (typeof record.lng === 'number' && Number.isFinite(record.lng)) photo.lng = record.lng;
    // 演示照片的标记必须透传：丢了它，子应用就会把演示图当成用户照片展示
    if (record.sourceKind === 'demo' || record.sourceKind === 'user') {
      photo.sourceKind = record.sourceKind;
    }
    if (record.hiddenInLibrary === true) photo.hiddenInLibrary = true;
    // 阶段 22.3：同步元信息透传。**只在合法值上透传** —— 一个拼错的 syncKind
    // 会让子应用把本机照片当成主库照片，进而发出一堆注定 404 的 PATCH。
    if (
      record.syncKind === 'main-library' ||
      record.syncKind === 'local-import' ||
      record.syncKind === 'demo'
    ) {
      photo.syncKind = record.syncKind;
    }
    if (typeof record.backendPhotoId === 'string' && record.backendPhotoId.length > 0) {
      photo.backendPhotoId = record.backendPhotoId;
    }
    // 没有 syncKind 但明确是演示数据 → 按 demo 处理（老宿主只说了一半）
    if (!photo.syncKind && photo.sourceKind === 'demo') photo.syncKind = 'demo';
    out.push(photo);
  });
  return out;
}

/** 从 `init.payload` 里安全地取照片；payload 不是对象时返回空数组。 */
export function parseBridgeInitPhotos(payload: unknown, fallbackThumbnail: string): BridgePhoto[] {
  if (!payload || typeof payload !== 'object') return [];
  return parseBridgePhotos((payload as { photos?: unknown }).photos, fallbackThumbnail);
}

/**
 * 把 `init.payload.trips` 洗成行程摘要数组（阶段 22.1）。
 *
 * 非法元素静默丢弃（与 `parseBridgePhotos` 同一策略：少一条列表项是可见可恢复的，
 * 白屏不是）。`photoCount` / `mappedPhotoCount` 缺失时按 0 —— 它们只用于副标题，
 * 不值得为它们拒掉整条行程。
 */
export function parseBridgeTrips(raw: unknown): BridgeTripSummary[] {
  if (!Array.isArray(raw)) return [];
  const out: BridgeTripSummary[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id : '';
    if (id.length === 0) continue;
    const summary: BridgeTripSummary = {
      id,
      title: typeof record.title === 'string' && record.title.length > 0 ? record.title : '未命名行程',
      photoCount:
        typeof record.photoCount === 'number' && Number.isFinite(record.photoCount)
          ? record.photoCount
          : 0,
      mappedPhotoCount:
        typeof record.mappedPhotoCount === 'number' && Number.isFinite(record.mappedPhotoCount)
          ? record.mappedPhotoCount
          : 0,
    };
    if (typeof record.coverDateStart === 'string') summary.coverDateStart = record.coverDateStart;
    if (typeof record.coverDateEnd === 'string') summary.coverDateEnd = record.coverDateEnd;
    out.push(summary);
  }
  return out;
}
