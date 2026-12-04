/** iframe 桥（§9）：与父窗口（主应用）收发消息。
 *
 * ## 只实现小应用这一侧
 *
 * 主应用侧的嵌入代码不在本次范围内。这里要保证的是：
 * 1. **没被嵌入时什么都不做**（`initBridge` 直接返回空清理函数，不发 `ready`）；
 * 2. 只接受白名单 origin 的消息（`PARENT_ORIGIN` 与自身 origin —— 后者是为了
 *    `public/embed-harness.html` 这种同源 harness）；
 * 3. `init` / `photos-update` 里的照片用 `transfer` 过来的 `ArrayBuffer` 直接接管，
 *    不做结构化复制（几十 MB 的照片复制一遍会明显卡顿）。
 *
 * ## 照片字段的容错
 *
 * 父窗口是另一份代码（可能版本不一致），收到的东西不能假设合法：
 * 缺 `id` / `name` 就补，缺 `thumbnailDataUrl` 用 1×1 PNG 兜底，
 * `bytes` 不是 `ArrayBuffer` 就丢弃这张。**任何情况都不抛错** ——
 * 嵌入模式下抛错会让整个应用白屏，而用户完全不知道发生了什么。
 */

import { FALLBACK_THUMBNAIL_DATA_URL, type SystemPhoto } from '@travelmemory/photo-source';

import { PARENT_ORIGIN } from '../csp';
import { secretHexValues } from '../core/identity';
import {
  PROTOCOL_VERSION,
  containsSecretPayload as containsSharedSecretPayload,
  parseBridgePhotos as parseContractBridgePhotos,
  type BridgeInitPayload,
} from '@travelmemory/module-contract';

// 单一来源：CSP 的 frame-ancestors 与这里的 targetOrigin 必须是同一个域名，
// 否则"允许被谁嵌入"和"只给谁发消息"会打架。
export { PARENT_ORIGIN };

/** 父 → 子的三种消息（阶段 22.1 起多了 `trip-photos`）。 */
export interface BridgeHandlers {
  onInit: (payload: BridgeInitPayload) => void;
  onPhotosUpdate: (photos: SystemPhoto[]) => void;
  /**
   * 宿主送来了某一趟行程的照片（回应 `requestTrip`）。
   *
   * `tripId` 一定要回带给调用方：用户可以连点两个行程，先发的请求可能后到 ——
   * 不回带就会出现"A 的照片挂在 B 的标题下面"。
   */
  onTripPhotos?: (tripId: string, photos: SystemPhoto[]) => void;
}

/** 是否被主应用嵌入（`?embedded=1`）。 */
export function isEmbedded(): boolean {
  if (typeof location === 'undefined') return false;
  try {
    return new URLSearchParams(location.search).get('embedded') === '1';
  } catch {
    return false;
  }
}

/** 父窗口 origin 的 URL 参数名（阶段 11：主应用 iframe 嵌入时用它精确指定目标）。 */
const PARENT_OVERRIDE_PARAM = 'parentOrigin';

/**
 * 读 `?parentOrigin=` 覆盖。
 *
 * 为什么需要它：部署后白名单里只有 `PARENT_ORIGIN`（占位域名）与自身 origin，
 * 而主应用 dev（`http://localhost:5173`）两者都不是 —— 没有这个参数，
 * 本地联调时小应用会把 `ready` 发给自己，父窗口永远收不到握手。
 *
 * 安全约束（与 `PARENT_ORIGIN` 一样严）：
 * - 只接受 `http:` / `https:`；`file:`、`javascript:`、`data:` 一律判非法；
 * - 只取 `origin`（丢弃 path / query / hash），因此不可能塞进 `'*'`；
 * - 解析失败（`not-a-url`）返回 null，而不是抛错。
 *
 * 向后兼容：没有该参数时返回 null，`allowedOrigins()` / `targetOrigin()`
 * 的行为与阶段 10 完全一致。
 */
function readParentOverride(): string | null {
  if (typeof location === 'undefined') return null;
  const raw = new URLSearchParams(location.search).get(PARENT_OVERRIDE_PARAM);
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** 模块加载时算一次：`?parentOrigin=` 在页面生命周期内不会变（不响应后续 pushState）。 */
const PARENT_OVERRIDE = readParentOverride();

/** 允许的消息来源：主应用 + `?parentOrigin=` 覆盖 + 自身（同源 harness），已去重。 */
export function allowedOrigins(): string[] {
  const origins: string[] = [];
  const candidates: Array<string | null> = [
    PARENT_ORIGIN,
    PARENT_OVERRIDE,
    typeof location !== 'undefined' ? location.origin : '',
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.length > 0 && !origins.includes(candidate)) {
      origins.push(candidate);
    }
  }
  return origins;
}

/** 是否是本机 / 回环地址（dev server 与 embed-harness）。 */
function isLoopbackOrigin(origin: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(origin);
}

/**
 * 回发消息的 targetOrigin。
 *
 * - harness（同源，跑在 localhost）→ 必须用自身 origin，用主应用域名会被浏览器丢弃；
 * - 真实嵌入（小应用部署在自己的 origin）→ 只用主应用域名，绝不 `'*'`。
 *
 * TODO(歧义): 无法可靠区分"同源 harness"与"被本地主应用嵌入"（两者都是 loopback），
 *  这里按 loopback 判定，代价是本地联调主应用时 targetOrigin 会是自身 origin。
 *  阶段 11 起主应用会用 `?parentOrigin=http://localhost:5173` 显式指定，
 *  有该参数时以它为唯一目标（见 `readParentOverride`），此歧义只在没有参数时存在。
 */
export function targetOrigin(): string {
  if (PARENT_OVERRIDE) return PARENT_OVERRIDE;
  const origin = typeof location === 'undefined' ? '' : location.origin;
  if (origin.length === 0) return PARENT_ORIGIN;
  if (origin === PARENT_ORIGIN) return origin;
  return isLoopbackOrigin(origin) ? origin : PARENT_ORIGIN;
}

/**
 * 把父窗口传来的 `unknown` 数组洗成 `SystemPhoto[]`。非法元素静默丢弃。
 *
 * 解析规则（缺 id/name 补默认、缩略图兜底、lat/lng 必须是有限数）在
 * `@travelmemory/module-contract`：两个小应用原来各写一份逐字相同的实现，
 * 改一份漏另一份就会出现"在轨迹演示能看、在分享里看不到"。这里只传本应用的兜底图。
 */
export function parseBridgePhotos(raw: unknown): SystemPhoto[] {
  return parseContractBridgePhotos(raw, FALLBACK_THUMBNAIL_DATA_URL) as SystemPhoto[];
}

/**
 * 启动桥。**只在嵌入模式下做事**。
 *
 * @returns 清理函数（卸载时调用；未嵌入时是空函数，可以无条件调用）
 */
export function initBridge(handlers: BridgeHandlers): () => void {
  if (typeof window === 'undefined' || !isEmbedded()) {
    return () => {
      /* 未嵌入：无事可做 */
    };
  }

  const origins = allowedOrigins();
  const onMessage = (event: MessageEvent): void => {
    if (!origins.includes(event.origin)) return;
    const data: unknown = event.data;
    if (!data || typeof data !== 'object') return;
    const message = data as {
      type?: unknown;
      payload?: unknown;
      photos?: unknown;
      protocol?: unknown;
      tripId?: unknown;
    };
    if (message.type === 'init') {
      // 阶段 17 补做：**先比版本，再解析载荷**。版本不对就一个字节都不注入 ——
      // 否则会拿一份不知道哪一版的数据去签名，出问题要等到导出时才暴露。
      if (message.protocol !== PROTOCOL_VERSION) {
        sendToParent({
          type: 'error',
          message: `协议版本不匹配（期望 ${PROTOCOL_VERSION}，收到 ${String(message.protocol)}），请升级`,
        });
        return;
      }
      const payload =
        message.payload && typeof message.payload === 'object'
          ? (message.payload as BridgeInitPayload)
          : {};
      handlers.onInit(payload);
      return;
    }
    if (message.type === 'photos-update') {
      handlers.onPhotosUpdate(parseBridgePhotos(message.photos));
      return;
    }
    if (message.type === 'trip-photos') {
      if (typeof message.tripId !== 'string' || message.tripId.length === 0) return;
      handlers.onTripPhotos?.(message.tripId, parseBridgePhotos(message.photos));
    }
  };

  window.addEventListener('message', onMessage);
  sendToParent({ type: 'ready' });

  return () => {
    window.removeEventListener('message', onMessage);
  };
}

/**
 * 外发前的**运行时兜底**：载荷里只要出现私钥字段名或已知的种子值，就判定为泄漏。
 *
 * 为什么要这道闸：`sendToParent` 是"把东西交出去"的唯一通道，而私钥泄漏是**不可逆**
 * 的安全事故（§10.3）。类型系统拦不住它 —— 一份 `LocalIdentity` 在结构上就是普通对象，
 * 谁都能顺手 `sendToParent({ type:'x', identity })`。所以这里用值检查兜住：
 * 字段名（`privHex` / `seedHex` / `seed`）与当前进程已知的种子值都不许出现在序列化文本里。
 *
 * 序列化失败（循环引用）也判为泄漏 —— 宁可丢一条消息，不要把不确定的载荷发出去。
 */
export function containsSecretPayload(message: unknown): boolean {
  return containsSharedSecretPayload(message, secretHexValues());
}

/** 给父窗口发消息。未嵌入时静默丢弃（调用方不必到处判 `isEmbedded`）。 */
export function sendToParent(message: unknown, transfer?: Transferable[]): void {
  if (typeof window === 'undefined' || !isEmbedded()) return;
  if (containsSecretPayload(message)) {
    console.warn('[bridge] 消息里含私钥/种子字段，已拒绝外发');
    return;
  }
  try {
    if (transfer && transfer.length > 0) {
      window.parent.postMessage(message, targetOrigin(), transfer);
    } else {
      window.parent.postMessage(message, targetOrigin());
    }
  } catch {
    // 父窗口可能已经消失（iframe 被移除），忽略
  }
}

/**
 * 请求宿主关掉这一层（阶段 20 / 协议 3）。
 *
 * 只在嵌入时发出；独立打开时 `sendToParent` 自己会短路，调用方不需要判断。
 * **返回值表示"已经在请了"**：调用方据此决定要不要同时做本地清理 ——
 * 嵌入时不做（宿主卸载 iframe 会连同内存一起销毁），独立时要清。
 */
export function requestClose(): boolean {
  if (typeof window === 'undefined' || !isEmbedded()) return false;
  sendToParent({ type: 'request-close' });
  return true;
}

/**
 * 向宿主要某一趟行程的照片（阶段 22.1 / 协议 4）。
 *
 * `init` 只带摘要（标题 + 张数 + 日期范围），点开哪一趟才取哪一趟的照片 ——
 * 否则 10 趟行程的握手要过几百条缩略图，而用户可能一眼都不看。
 * 宿主回一条 `trip-photos`，由 `onTripPhotos` 接。
 */
export function requestTrip(tripId: string): void {
  if (tripId.length === 0) return;
  sendToParent({ type: 'request-trip', tripId });
}

/**
 * 把照片的新坐标告诉宿主（阶段 22.1 / 协议 4）。
 *
 * 只在嵌入时真的发出去（`sendToParent` 自己会短路）。**不传时间、不传名称**：
 * 这条消息的语义只有"位置变了"，顺手改别的字段会让主应用的元数据被悄悄覆盖。
 */
export function sendPhotoLocation(
  photoId: string,
  lat: number,
  lng: number,
  source: 'user' | 'exif' = 'user',
  backendPhotoId?: string,
): void {
  if (photoId.length === 0) return;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
  // 阶段 22.3：能把后端 id 一起带上就带上 —— 宿主写库要用它。
  // 不带时宿主退回用 `photoId`（老版本兼容），而那条路只对主库照片成立。
  sendToParent({
    type: 'photo-location',
    photoId,
    ...(backendPhotoId ? { backendPhotoId } : {}),
    lat,
    lng,
    source,
  });
}
