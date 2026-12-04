/** 宿主 ↔ 独立模块的**消息契约**（唯一原件）。
 *
 * ## 为什么要有这个包
 *
 * 阶段 11 之前，消息格式在三个地方各手写一份：主应用的 `studio-bridge/types.ts`、
 * Track Studio 的 `theme-light/bridge.ts`、TrailShare 的 `theme-light/bridge.ts`。
 * 三份单看都对，改一份漏另外两份时不会编译失败 —— 只会在运行时表现为
 * "握手成功但照片是空的"或"导入回主应用没反应"。
 *
 * 现在宿主与两个小应用都从这里 import 同一份类型与守卫：
 * 改字段时三边同时红，而不是等某天跑起来才发现少了一个。
 *
 * ## 为什么线上载荷仍然接收 `unknown`
 *
 * 宿主与模块是**两个独立部署的产物**，版本可能不一致（主应用先发、小应用后发）。
 * 所以 `init.payload` 在线上必须按不可信数据处理：`parseBridgeInitPayload` /
 * `parseBridgePhotos` 负责洗成强类型，而不是假设对面一定守规矩。
 * 契约包给的是"我们这一版认为合法"的定义与解析器，不是"对面一定合法"的保证。
 */

import type { BridgePhoto } from './photos';

/** 协议版本。破坏性改消息格式时 +1；两侧都应在握手时校验。
 *
 * 版本 2（阶段 17 补做）：`init` 增加顶层 `protocol` 字段，且身份只发 `ed25519*`。
 * 老宿主发来的 `init` 没有这个字段 → 子应用按"版本不匹配"拒绝注入，而不是
 * 拿着半份数据去签名。
 *
 * 版本 3（阶段 20）：新增子 → 父的 `request-close`。**升版本号不是为了它本身** ——
 * 新增一种消息类型对老宿主是无害的（未知类型会被守卫拒掉）。升是因为同一轮还改了
 * `init` 之后的行为约定：嵌入版收到照片就**直接进编辑器**，不再停在首页。
 * 宿主若还按 v2 的预期发一条 `photos-update` 然后等用户自己点"从主应用相册选"，
 * 两边对"进没进编辑器"的理解会不一致，那种不一致比崩溃更难查。
 *
 * 版本 4（阶段 22.1）：`init.trips` 从 `unknown[]` 变成 `BridgeTripSummary[]`，
 * 并新增三条消息（子要行程 / 父给行程照片 / 子回传照片坐标）。
 *
 * **为什么必须升版本**：`init.trips` 的语义变了。v3 的宿主把整趟 `TripView` 塞进去，
 * v4 的宿主塞的是摘要数组 —— 同一个字段名、完全不同的形状。子应用若按 v3 的预期读它，
 * 拿到的是"摘要被当成行程"，表现为列表里全是空白名字而不是报错。另外
 * `photo-location` 会**写回主应用的照片库**，v3 的宿主不认识它，用户拖完照片
 * 以为坐标存下了、其实没有 —— 静默丢数据比崩溃更糟。
 */
export const PROTOCOL_VERSION = 4;

/** 注入给模块的身份。**只有两个键**（阶段 17 补做：别名已收口）。
 *
 * 阶段 10 时小应用认 `privHex/pubkey`，阶段 11 的任务书用 `ed25519Priv/ed25519Pub`，
 * 于是有一段时间四个键同时发。现在只发 `ed25519*`：两边同版本发布，
 * 别名只会让"到底以哪个为准"变成长期悬案。
 *
 * 注意：这是**桥身份**。小应用内部信物业务里的 `privHex`（`apps/<app>/src/share`）
 * 是另一套记录，不受这里影响。
 */
export interface BridgeIdentity {
  ed25519Priv: string;
  ed25519Pub: string;
}

/**
 * 主应用已有行程的**摘要**（阶段 22.1）。
 *
 * 为什么不是整趟 `TripView`：一个行程可能挂着几十张照片的完整条目，
 * 而来源选择器只需要"标题 + 张数 + 日期范围"就能列出来。把详情放进 `init` 会让
 * 握手载荷随行程数线性膨胀（10 趟行程 × 40 张 = 一次过 400 条），而 99% 的情况下
 * 用户只会点其中一趟。
 *
 * 选中之后再用 `request-trip` 按需取那一趟的照片 —— 载荷只跟"选了哪趟"有关。
 */
export interface BridgeTripSummary {
  id: string;
  title: string;
  photoCount: number;
  /** `YYYY-MM-DD`。没排过日期的行程不填。 */
  coverDateStart?: string;
  coverDateEnd?: string;
  /** 其中有多少张有坐标（"能上轨迹"的张数，UI 用它给灰掉的项一个理由）。 */
  mappedPhotoCount: number;
}

/** `init` 的载荷。字段保留 `unknown` 的地方是**有意**的：线上必须校验。 */
export interface BridgeInitPayload {
  identity?: BridgeIdentity;
  photos?: BridgePhoto[];
  /** 主应用已有行程的摘要列表（阶段 22.1）。分享模式只用其中一条。 */
  trips?: BridgeTripSummary[];
  /** 本次要直接打开的行程（share 模式）；不传 = 由子应用自己选。 */
  activeTripId?: string;
}

/** 父 → 子。 */
export type HostToChildMessage =
  | { type: 'init'; protocol: number; payload: BridgeInitPayload }
  | { type: 'photos-update'; photos: BridgePhoto[] }
  /**
   * 某一趟主应用行程的照片（阶段 22.1，回应 `request-trip`）。
   *
   * `tripId` 必须回带：用户可以连点两个行程，先发的请求可能后到 ——
   * 没有这个字段，子应用会把 A 的照片挂到 B 的标题下面。
   */
  | { type: 'trip-photos'; tripId: string; photos: BridgePhoto[] };

/** 子 → 父：握手、取行程、回传坐标、导回、下载、报错。 */
export type ChildToHostMessage =
  | { type: 'ready' }
  /**
   * 「把这一趟行程的照片给我」（阶段 22.1）。
   *
   * 为什么要按需：`init` 只带摘要（见 `BridgeTripSummary`），用户点了哪趟才取哪趟。
   * 宿主回一条 `trip-photos`（同样带 `tripId`）。
   */
  | { type: 'request-trip'; tripId: string }
  /**
   * 「这张照片的坐标改了」（阶段 22.1）。
   *
   * 来源只有两种：用户在画布上拖动照片钉（`user`），或子应用识别出了 EXIF（`exif`）。
   * 宿主据此更新自己的照片库并落库 —— 不这样做的话，用户在小应用里拖完、
   * 回主应用一看坐标还是老的，会认为"白拖了"。
   *
   * **只传坐标不传时间/名称**：这条消息的语义是"位置变了"，别的字段不该被它顺手改掉。
   */
  | {
      type: 'photo-location';
      photoId: string;
      /**
       * 主应用后端的真实照片 id（阶段 22.3，可选）。
       *
       * 宿主写库时必须优先用它。没有它时（老版本子应用）才退回 `photoId` ——
       * 这个降级是有代价的：本机导入的照片会被当成主库记录去 PATCH，
       * 于是 404。所以新版本子应用只在 `syncKind === 'main-library'` 时才发这条消息。
       */
      backendPhotoId?: string;
      lat: number;
      lng: number;
      source: 'user' | 'exif';
    }
  | { type: 'import-to-main'; journey: unknown }
  | { type: 'download'; blob: Blob; filename: string }
  /**
   * 「请关掉我」（阶段 20）。
   *
   * 为什么需要它：嵌入层是全屏 iframe，子应用**没有能力关掉自己所在的这一层**。
   * 没有这条消息时，用户进到完成页想回主应用，只能点宿主右上角的 X —— 而那个 X
   * 在所有页面上的含义都一样，用户会以为"关闭"等于"丢弃这次编辑"。
   * 有了它，子应用的每个「← 返回」在顶层都退化成这一条请求，语义与页面栈一致。
   */
  | { type: 'request-close' }
  | { type: 'error'; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 父 → 子的**信封**校验。
 *
 * 只校验 `type` 与最外层字段，不深入 payload —— payload 由
 * `parseBridgeInitPayload` / `parseBridgePhotos` 负责。信封判错会导致
 * "把 init 当成 photos-update"这类静默错误，所以这一层必须严。
 */
export function isHostToChildMessage(value: unknown): value is HostToChildMessage {
  if (!isRecord(value)) return false;
  // `protocol` 必须是整数：缺了它（老宿主）或传字符串都要当场拒绝，
  // 否则子应用会拿一份"不知道哪一版"的数据继续跑。
  if (value.type === 'init') return Number.isInteger(value.protocol) && isRecord(value.payload);
  if (value.type === 'photos-update') return Array.isArray(value.photos);
  if (value.type === 'trip-photos') {
    return typeof value.tripId === 'string' && Array.isArray(value.photos);
  }
  return false;
}

/** 子 → 父的信封校验。`download` 的 blob 只查存在性，跨 realm 的 `instanceof` 不可靠。 */
export function isChildToHostMessage(value: unknown): value is ChildToHostMessage {
  if (!isRecord(value)) return false;
  switch (value.type) {
    case 'ready':
      return true;
    case 'import-to-main':
      return 'journey' in value;
    case 'download':
      return 'blob' in value && typeof value.filename === 'string';
    case 'error':
      return typeof value.message === 'string';
    case 'request-close':
      return true;
    case 'request-trip':
      return typeof value.tripId === 'string' && value.tripId.length > 0;
    case 'photo-location':
      return (
        typeof value.photoId === 'string' &&
        value.photoId.length > 0 &&
        typeof value.lat === 'number' &&
        Number.isFinite(value.lat) &&
        typeof value.lng === 'number' &&
        Number.isFinite(value.lng) &&
        (value.source === 'user' || value.source === 'exif')
      );
    default:
      return false;
  }
}
