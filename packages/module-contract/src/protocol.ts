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
 */
export const PROTOCOL_VERSION = 3;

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

/** `init` 的载荷。字段保留 `unknown` 的地方是**有意**的：线上必须校验。 */
export interface BridgeInitPayload {
  identity?: BridgeIdentity;
  photos?: BridgePhoto[];
  /** 分享模式要预填的行程。当前两个模块都不消费，保留线格式位置。 */
  trips?: unknown[];
}

/** 父 → 子：只有两种消息。 */
export type HostToChildMessage =
  | { type: 'init'; protocol: number; payload: BridgeInitPayload }
  | { type: 'photos-update'; photos: BridgePhoto[] };

/** 子 → 父：握手、导回、下载、报错。 */
export type ChildToHostMessage =
  | { type: 'ready' }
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
    default:
      return false;
  }
}
