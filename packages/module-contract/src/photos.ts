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
    out.push(photo);
  });
  return out;
}

/** 从 `init.payload` 里安全地取照片；payload 不是对象时返回空数组。 */
export function parseBridgeInitPhotos(payload: unknown, fallbackThumbnail: string): BridgePhoto[] {
  if (!payload || typeof payload !== 'object') return [];
  return parseBridgePhotos((payload as { photos?: unknown }).photos, fallbackThumbnail);
}
