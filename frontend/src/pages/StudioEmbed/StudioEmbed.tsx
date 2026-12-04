/** 主应用里的 iframe 嵌入层（阶段 11）：把阶段 10 的两个独立小应用"装进"地图相册。
 *
 * ## 为什么用 iframe + postMessage，而不是把它们编译成组件
 *
 * 这是阶段 9 拍板的（见阶段 10 任务书开头"主应用嵌入方式：iframe，不用 Module Federation"）。
 * 两个小应用带自己的 CSP、自己的 Service Worker、自己的构建产物，
 * 任何"打进主应用 bundle"的做法都会让那三条独立承诺（零后端 / 离线 / 可单独部署）失效。
 * 代价就是这一层桥：父窗口要给数据（身份 + 缩略图），子窗口要能交回结果。
 *
 * ## 生命周期：打开时挂载，关闭时**卸载**
 *
 * `{open && <iframe/>}` 而不是 `src='about:blank'`：卸载会连同子文档一起销毁，
 * 小应用里已经载入的照片字节、录好的 WebM、生成的包全部随之释放。
 * 只改 `src` 的话，上一轮的草稿还留在那个 origin 的内存里 —— 下次打开会看到"上次的东西"，
 * 这在分享这类**含私钥**的场景里是不能接受的残留（E7）。
 *
 * ## 关闭必须做的三件事
 *
 * `dispose()` 卸监听、`clearTimeout()` 停握手计时、清 `error` 状态。
 * 少做任何一件，下次打开都会继承上一次的坏状态（错误卡片一直挂着、或者计时器
 * 在第二次打开时才触发）。
 *
 * ## 依赖顺序（effect 只看 `[open, iframeEl, targetOrigin, base, 四个稳定回调]`）
 *
 * `onReady` 里要用最新的 `photos` / `trip` / `onTripsChanged`，但它们每次渲染都可能是新引用。
 * 若把它们放进 effect 依赖，父组件一刷新就会**重建桥**，而子应用只在挂载时发一次 `ready`：
 * 新的监听器等不到第二条 `ready`，界面永远停在"正在握手"。
 * 所以回调一律通过 `latest` ref 读最新 props，effect 只随"要不要连、连谁"变化。
 *
 * `iframeEl` 必须是依赖之一：iframe 在 Radix Portal 里**二次渲染**才出现，
 * 光看 `ref.current` 的被动 effect 会在它出现之前就 flush 掉（QA 用 CDP 证伪过的真实 bug）。
 * 详见组件里 `iframeEl` 的注释。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';

import { Dialog, DialogContent } from '../../components/ui/dialog';
import { toast } from '../../components/ui/use-toast';
import { importJourneyToMain } from '../../services/journey-import/journeyToTrip';
import { resolveNativeBridge } from '../../services/native';
import { createStudioBridge } from '../../services/studio-bridge/bridge';
import { classifyPhotoLocationError } from '../../services/api/photos';
import { syncIssueCopy } from './syncIssueCopy';
import { moduleById } from '@travelmemory/module-contract';
import type {
  BridgeIdentity,
  BridgeInitPayload,
  ModuleId,
  BridgePhoto,
} from '@travelmemory/module-contract';
import type { PhotoListItem } from '../../services/api/photos';
import type { TripView } from '../../services/api/trips';
import { toBase64 } from '../../utils/base64';
import { THUMB_MAX_EDGE } from '../MapPage/photoImport';
import { loadOrCreateIdentity } from '../SharePage/identity';
import { resolveModuleHost } from './moduleHost';
import { selectBridgePhotos, toTripSummary } from './selectPhotos';
import './StudioEmbed.css';

/** 握手超时。5 秒足够 dev server 冷启动响应，又不至于让"没开小应用"的用户干等。 */
const HANDSHAKE_TIMEOUT_MS = 5000;

/** 取 origin；非法 URL 返回空串（由调用方显示错误卡片）。 */
function originOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : '';
  } catch {
    return '';
  }
}

export interface StudioEmbedProps {
  open: boolean;
  onClose: () => void;
  mode: ModuleId;
  /** `share` 模式必传：要分享的行程。 */
  trip?: TripView;
  /** `track` 模式传主应用照片库；`share` 模式会自动过滤成该行程的照片。 */
  photos: readonly PhotoListItem[];
  /**
   * 全部行程（`track` 模式用）：`init` 只传它们的**摘要**，用户点开哪一趟
   * 才用 `request-trip` 取哪一趟的照片（协议 4）。
   */
  trips?: readonly TripView[];
  /**
   * 小应用回传照片坐标（拖动照片钉 / 点地图补坐标）。
   *
   * 由上层落库并刷新照片库 —— 嵌入层不直接调 API：它不该知道自己被谁嵌入，
   * 也不该替宿主决定"要不要写库"。
   */
  onPhotoLocation?: (update: {
    photoId: string;
    lat: number;
    lng: number;
    source: 'user' | 'exif';
    /** 主应用后端的真实照片 id（阶段 22.3；子应用会给，老版本没有）。 */
    backendPhotoId?: string;
  }) => void | Promise<void>;
  /** 导回成功后让上层刷新（会重拉行程列表并重画地图）。 */
  onTripsChanged?: () => void | Promise<void>;
}

/**
 * 全屏嵌入一个独立小应用。
 *
 * 父 → 子：`init`（身份 + 缩略图 + 行程）。子 → 父：`import-to-main` / `download` / `error`。
 */
export function StudioEmbed({
  open,
  onClose,
  mode,
  trip,
  photos,
  trips,
  onTripsChanged,
  onPhotoLocation,
}: StudioEmbedProps) {
  /**
   * iframe 元素本身放进 state（callback ref），**"它出现了"才是建桥的信号**。
   *
   * 为什么不能用 `useRef` + 被动 effect（QA 在真浏览器里证伪过的根因）：
   * iframe 挂在 Radix `DialogPortal` 里，Portal 首帧 `mounted=false` 返回 null，
   * 靠 `useLayoutEffect` 二次渲染才吐出子节点；而**被动 effect 在 iframe 出现之前就 flush 了**，
   * 那时 `ref.current` 是 null → effect 提前 return，依赖数组里又没有任何
   * "iframe 已挂载"的信号 → 它再也不会跑。后果：桥永远不建、`ready` 没人接、
   * 握手文案永远停在"正在握手"、超时卡片永不出现（都是同一个 bug）。
   * 换成 `setIframeEl` 后由 React 在挂载/卸载时调用它，触发一次重渲染，
   * effect 以元素为依赖 → 时机必然在 iframe 存在之后。
   */
  const [iframeEl, setIframeEl] = useState<HTMLIFrameElement | null>(null);
  /** 最新 props 的快照：给一次性创建的桥回调读取（见文件头"依赖顺序"）。 */
  const latest = useRef({ mode, trip, photos, trips, onTripsChanged, onClose, onPhotoLocation });
  latest.current = { mode, trip, photos, trips, onTripsChanged, onClose, onPhotoLocation };
  /** iframe 是否触发过 `load`。**只用于超时文案**：区分"服务器没起"与"起来了但不回应"。 */
  const loadedRef = useRef(false);
  /** 当前握手计时器的清理函数：计时器活在 effect 内，桥回调（onReady/onError）需要停它。 */
  const clearTimerRef = useRef<() => void>(() => undefined);

  const [ready, setReady] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [photoCount, setPhotoCount] = useState(0);
  const [missingCount, setMissingCount] = useState(0);
  const [busyText, setBusyText] = useState<string | null>(null);
  /**
   * 坐标回写失败（阶段 22.3）。
   *
   * 与 `errorText`（握手失败的全屏红卡片）分开：这里失败的是"主应用照片库那一条"，
   * 小应用里的草稿坐标**已经存好了**。用同一张红卡片会让用户以为整套编辑没了。
   */
  const [syncIssue, setSyncIssue] = useState<{
    reason: 'backend-down' | 'photo-not-found' | 'api-error';
    detail: string;
    retry: (() => Promise<void>) | null;
  } | null>(null);

  // 阶段 17 补做：标题、origin、入口路径、未启动提示全部来自清单（见 `moduleHost.ts`）。
  // 这里没有任何「按模块 id 分支」的三元表达式 —— 加第三个模块不用改这个文件。
  const manifest = moduleById(mode);
  const host = manifest
    ? resolveModuleHost(manifest, import.meta.env)
    : { title: mode, baseUrl: '', entryPath: '/embed.html', notRunningText: '小应用未启动。' };
  const base = host.baseUrl;
  const targetOrigin = originOf(base);
  // `parentOrigin` 让小应用知道该把 ready / import-to-main 发给谁（它是另一个 origin，
  // 主应用 dev 的 localhost:5173 不在它内置的白名单里）。见阶段 11 §2.3。
  const parentOrigin = typeof window === 'undefined' ? '' : window.location.origin;
  // 阶段 13 / W13-5：小应用有两个 HTML 入口 —— `/` 是独立版（零网络、没有地图），
  // `/embed.html` 才是给 iframe 用的地图版。主应用必须显式指向后者。
  //
  // 阶段 17：入口路径改从清单取（`moduleById(mode).entries.embed.path`），
  // 不再在宿主里写死 `embed.html` —— 清单是唯一源，加第三个模块时宿主无需改这一行。
  // origin 仍来自环境变量：它属于部署环境，不属于协议。
  const src = `${base}${host.entryPath}?embedded=1&parentOrigin=${encodeURIComponent(parentOrigin)}`;

  /* 每次打开都从零开始：上一次的错误卡片 / 计数 / load 标记不该留在新会话里。 */
  useEffect(() => {
    if (!open) return;
    setReady(false);
    setErrorText(null);
    setPhotoCount(0);
    setMissingCount(0);
    setBusyText(null);
    loadedRef.current = false;
  }, [open, mode]);

  /**
   * 一批「照片库行」→ 桥照片（读本机缩略图 + 编码）。
   *
   * 抽成函数是因为它现在有**两个**调用点：`init` 与 `request-trip`。
   * 两份实现迟早会分叉出"这里传得过去、那里传不过去"的 bug。
   */
  const toBridgePhotos = useCallback(
    async (picked: readonly PhotoListItem[]): Promise<{ photos: BridgePhoto[]; missing: number }> => {
      const native = resolveNativeBridge();
      const out: BridgePhoto[] = [];
      let missing = 0;

      for (const photo of picked) {
        let bytes: ArrayBuffer | null = null;
        try {
          // 唯一路径：本机缩略图缓存（原图在后端资产里，主应用本机只有这张）
          bytes = await native.thumbs.get(photo.id, THUMB_MAX_EDGE);
        } catch {
          bytes = null;
        }
        // 0 字节的 buffer 也当"没有"：小应用那边只会把它当坏图丢掉，白白占一次 transfer
        if (!bytes || bytes.byteLength === 0) {
          missing += 1;
          continue;
        }

        // **先复制一份再交出去**：`thumbs.get()` 在内存实现（隐私模式 / IndexedDB 不可用）
        // 下返回的是缓存里的**同一个** ArrayBuffer 实例，而 transfer 会把它 detach ——
        // 结果是照片库列表里的缩略图立刻变成 0 字节，且没有任何报错。
        // 一张缩略图十几 KB，复制一遍远便宜于这种幽灵 bug。
        const owned = bytes.slice(0);

        // 小应用用 `name` 推断"地点名"（`placeNameFromFileName`），所以给个可读的名字
        const label = photo.caption?.trim() || photo.takenAtLocal?.trim() || photo.id;
        const payloadPhoto: BridgePhoto = {
          id: photo.id,
          bytes: owned,
          name: `${label}.jpg`,
          thumbnailDataUrl: `data:image/jpeg;base64,${toBase64(new Uint8Array(owned))}`,
          // 主应用这边全是用户真实导入的照片；显式标上，避免子应用按"没有标记 = 演示"处理
          sourceKind: 'user',
          // 阶段 22.3：这两条让子应用知道"坐标可以回写，写库用这个 id"。
          // 少了它们，照片会被判成"本机导入"，坐标就再也不会同步回来。
          syncKind: 'main-library',
          backendPhotoId: photo.id,
        };
        const takenAt = photo.takenAt ?? photo.takenAtLocal;
        if (takenAt) payloadPhoto.takenAt = takenAt;
        if (typeof photo.lat === 'number') payloadPhoto.lat = photo.lat;
        if (typeof photo.lng === 'number') payloadPhoto.lng = photo.lng;
        out.push(payloadPhoto);
      }
      return { photos: out, missing };
    },
    [],
  );

  /** 收到 `ready` 时组装注入载荷：身份 + 缩略图 + 行程摘要。 */
  const buildInitPayload = useCallback(async (): Promise<BridgeInitPayload> => {
    const current = latest.current;
    const identity = loadOrCreateIdentity();
    // 阶段 17 补做：只发 `ed25519*` 两键。宿主的 `LocalIdentity` 内部仍叫
    // `privHex/pubkey`，映射发生在这里，不扩散到协议里。
    const studioIdentity: BridgeIdentity = {
      ed25519Priv: identity.privHex,
      ed25519Pub: identity.pubkey,
    };

    const picked = selectBridgePhotos(current.mode, current.trip, current.photos);
    const { photos: studioPhotos, missing } = await toBridgePhotos(picked);

    setPhotoCount(studioPhotos.length);
    setMissingCount(missing);

    // 阶段 22.1：`trips` 从"整趟行程"变成"摘要"。track 模式给全部行程的摘要，
    // 用户点开哪一趟再由 `request-trip` 取那一趟的照片。
    const tripList = current.mode === 'share' && current.trip
      ? [current.trip]
      : current.trips ?? [];
    const summaries = tripList.map((item) => toTripSummary(item, current.photos));

    return {
      identity: studioIdentity,
      photos: studioPhotos,
      trips: summaries,
      ...(current.mode === 'share' && current.trip ? { activeTripId: current.trip.id } : {}),
    };
  }, [toBridgePhotos]);

  /**
   * 小应用要某一趟行程的照片（协议 4）。
   *
   * 按需取：只编码这一趟的照片。用户连点两趟时后发的可能先到，`tripId` 由桥
   * 原样回带，子应用据此丢弃过期结果。
   */
  const handleRequestTrip = useCallback(
    async (tripId: string): Promise<BridgePhoto[]> => {
      const current = latest.current;
      const target = (current.trips ?? []).find((item) => item.id === tripId);
      if (!target) return [];
      const picked = selectBridgePhotos('share', target, current.photos);
      const { photos: encoded } = await toBridgePhotos(picked);
      return encoded;
    },
    [toBridgePhotos],
  );

  /**
   * 真正发一次坐标回写，并把结果折成提示状态。
   *
   * 首次请求走桥（`handlePhotoLocation` → 失败回调），重试走这里 ——
   * 两条路最后都落到 `setSyncIssue`，所以"重试成功后错误消失"只有一处实现。
   *
   * 自引用（`retry` 里再调 `attemptSync`）是安全的：闭包读的是 `latest`（ref）
   * 与 `setSyncIssue`（稳定），不会拿到过期的 props。
   */
  const attemptSync = async (update: {
    photoId: string;
    lat: number;
    lng: number;
    source: 'user' | 'exif';
    backendPhotoId?: string;
  }): Promise<void> => {
    try {
      await latest.current.onPhotoLocation?.(update);
      setSyncIssue(null);
    } catch (err) {
      const reason = classifyPhotoLocationError(err);
      setSyncIssue({
        reason,
        detail: err instanceof Error ? err.message : String(err),
        // "照片不存在"重试一百次也还是不存在：只能关掉重开
        retry: reason === 'photo-not-found' ? null : () => attemptSync(update),
      });
    }
  };

  /** 小应用回传照片坐标：交给上层落库（嵌入层不碰 API）。失败由桥转给 `handlePhotoLocationFailed`。 */
  const handlePhotoLocation = useCallback(
    async (update: {
      photoId: string;
      lat: number;
      lng: number;
      source: 'user' | 'exif';
      backendPhotoId?: string;
    }): Promise<void> => {
      await latest.current.onPhotoLocation?.(update);
      // 成功就把上一次的失败提示收掉
      setSyncIssue(null);
    },
    [],
  );

  /**
   * 坐标回写失败（阶段 22.3）。
   *
   * 三条文案共有的第一句是"草稿坐标已保存" —— 那是事实，也是用户最担心的地方。
   * 提示是**非阻塞**的：地图还能动、草稿还能改，只有这一条记录没同步上。
   */
  const handlePhotoLocationFailed = useCallback(
    (
      update: {
        photoId: string;
        lat: number;
        lng: number;
        source: 'user' | 'exif';
        backendPhotoId?: string;
      },
      error: unknown,
    ): void => {
      const reason = classifyPhotoLocationError(error);
      setSyncIssue({
        reason,
        detail: error instanceof Error ? error.message : String(error),
        retry: reason === 'photo-not-found' ? null : () => attemptSync(update),
      });
    },
    // `attemptSync` 每次渲染都是新函数，但它只读 ref 与 setState
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  /** 小应用要求把 journey 导回主应用。 */
  const handleImportToMain = useCallback(async (journey: unknown): Promise<void> => {
    setBusyText('正在导入旅程…');
    try {
      // 阶段 18 补做：把本机缩略图缓存交给导回链路，否则导回的照片只有库记录、
      // 没有缩略图（相册显示占位图、轨迹演示跳图）。
      const stats = await importJourneyToMain(journey, {
        thumbs: resolveNativeBridge().thumbs,
      });
      // 统计进控制台而不是 toast：toast 文案是验收口径（见任务书 §2.3）
      console.info('[studio] 导回结果', stats);
      await latest.current.onTripsChanged?.();
      toast({ title: '已保存', description: '导入的旅程已加入行程列表' });
      latest.current.onClose();
    } catch (err) {
      toast({
        variant: 'destructive',
        title: '导入失败',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setBusyText(null);
    }
  }, []);

  /** 小应用要求下载一个文件（Blob 从 iframe 结构化复制过来）。 */
  const handleDownload = useCallback((blob: Blob, filename: string): void => {
    if (typeof document === 'undefined') return;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename.length > 0 ? filename : 'download';
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // 立刻 revoke 会让部分浏览器来不及开始下载，延后一拍（与阶段 10 的 downloadBlob 一致）
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* 已经 revoke 过 */
      }
    }, 1000);
  }, []);

  /**
   * 收到 `ready`：停超时、标记就绪、返回注入载荷。
   *
   * **必须是 `useCallback` 且依赖稳定**：它被传进只创建一次的桥，
   * 若每次 render 都是新引用且进了建桥 effect 的依赖数组，父组件刷新就会重建桥，
   * 而子应用只在挂载时发一次 `ready` —— 新的监听器等不到第二条，界面卡在"正在握手"。
   */
  const handleReady = useCallback(async (): Promise<BridgeInitPayload> => {
    clearTimerRef.current();
    setReady(true);
    return buildInitPayload();
  }, [buildInitPayload]);

  /**
   * 小应用请求关闭（阶段 20）：它的「← 返回」在顶层页面退化成这一条。
   *
   * 与右上角 X 走同一个出口 —— 区别只在来源：用户在小应用里点返回，
   * 期望的是"回到主应用"，不是"丢掉刚才的编辑"。
   */
  const handleRequestClose = useCallback((): void => {
    latest.current.onClose();
  }, []);

  /** 桥自己报的错（子应用的 `{type:'error'}` 或发送失败）。 */
  const handleBridgeError = useCallback((message: string): void => {
    clearTimerRef.current();
    setErrorText(message);
  }, []);

  /* 桥：**iframe 真实存在之后**才建（`iframeEl` 是依赖信号），关闭时拆。 */
  useEffect(() => {
    if (!open || !iframeEl) return;
    if (targetOrigin.length === 0) {
      setErrorText(`小应用地址配置有误（需要 http/https）：「${base}」`);
      return;
    }

    const timer = window.setTimeout(() => {
      // 两种失败都给用户能动手的话：是"服务器没起"还是"起来了但不回应"。
      // 两条都必须含「握手超时」——用户先认识到"等了 5 秒没握上"这件事；
      // 两条也都必须带启动命令 —— `onLoad` 判断不了服务是否真的在跑
      // （浏览器对"连接被拒绝"也发 load 事件，错误页照样算 loaded），
      // 所以"已加载"分支同样要给命令，否则用户看到的是一个无从下手的地址。
      const command = host.notRunningText;
      setErrorText(
        loadedRef.current
          ? `握手超时：小应用页面已加载，但 5 秒内没有收到它的就绪信号（ready）。请确认地址可访问：${base}。${command}`
          : `握手超时：5 秒内小应用没有任何响应。${command}`,
      );
    }, HANDSHAKE_TIMEOUT_MS);
    clearTimerRef.current = (): void => {
      window.clearTimeout(timer);
    };

    const studioBridge = createStudioBridge({
      iframe: iframeEl,
      targetOrigin,
      handlers: {
        onReady: handleReady,
        onImportToMain: handleImportToMain,
        onDownload: handleDownload,
        onRequestClose: handleRequestClose,
        onRequestTrip: handleRequestTrip,
        onPhotoLocation: handlePhotoLocation,
        onPhotoLocationFailed: handlePhotoLocationFailed,
        onError: handleBridgeError,
      },
    });

    return () => {
      clearTimerRef.current();
      clearTimerRef.current = (): void => undefined;
      studioBridge.dispose();
    };
    // 依赖里**只有** open / iframeEl（元素身份）/ 两个由 mode 推导的字符串 / 四个
    // `useCallback` 稳定回调。photos 刷新、toast、onTripsChanged 换引用都不会重建桥，
    // 所以"重复 render 不会重复建桥、不会重复发 init"；打开/关闭时 iframeEl 变 null，
    // cleanup 里 `dispose()` 卸监听（幂等），下次打开是全新一轮 ready → init。
  }, [
    open,
    iframeEl,
    targetOrigin,
    base,
    handleReady,
    handleImportToMain,
    handleDownload,
    handleRequestClose,
    handleRequestTrip,
    handlePhotoLocation,
    handlePhotoLocationFailed,
    handleBridgeError,
  ]);

  const noPhotoHint = ready && photoCount === 0;
  const subtitle = errorText
    ? '小应用未就绪'
    : !ready
      ? '正在与小应用握手…'
      : `已传入 ${photoCount} 张缩略图${
          missingCount > 0 ? `（${missingCount} 张本机无缩略图已跳过）` : ''
        }`;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {/* 全屏：`max-w-none` + `translate-0` + `rounded-none` 把 DialogContent 的默认样式压平。
          `studio-embed-content` 给 StudioEmbed.css 定位那个自带的关闭按钮用。 */}
      <DialogContent
        className="studio-embed-content left-0 top-0 h-[100dvh] w-screen max-h-none max-w-none translate-x-0 translate-y-0 gap-0 overflow-hidden rounded-none border-0 p-0"
        aria-describedby="studio-embed-desc"
      >
        {/* 阶段 22：**没有顶栏**。
            原来这里是一条"标题 + 关闭"的横条，用户的原话是"像打开了一个新网页"。
            现在 iframe 直接铺满，只有一枚浮在右上的关闭块 —— 与子应用自己的浮层
            是同一套视觉（圆角、半透明、投影），看起来是一张地图上的工具，不是一个页面。 */}
        <div className="studio-embed-root">
          <div className="studio-embed-body">
            {/* 关键：`open` 为 false 时**不渲染** iframe —— 子文档被整体销毁（E7）。
                `ref={setIframeEl}` 是 callback ref：React 在挂载时传元素、卸载时传 null，
                这就是建桥 effect 需要的"iframe 已存在"信号。 */}
            {open ? (
              <iframe
                ref={setIframeEl}
                title={host.title}
                src={src}
                allow="camera; fullscreen"
                className="studio-embed-frame"
                onLoad={() => {
                  // 只服务于超时文案：能区分"页面根本没起来"与"起来了但不回应"
                  loadedRef.current = true;
                }}
              />
            ) : null}
          </div>

          <button
            type="button"
            className="studio-embed-close"
            onClick={onClose}
            aria-label="关闭轨迹演示"
            title="关闭并回到地图"
          >
            <X className="h-4 w-4" />
          </button>

          {/* 状态只在"还没就绪"或"出错"时出现，就绪后彻底让位给地图 */}
          {busyText && (
            <div className="studio-embed-notice" role="status">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {busyText}
            </div>
          )}

          {noPhotoHint && !errorText && (
            <div className="studio-embed-notice" role="status">
              暂无可传入的照片：主应用只保存缩略图，若刚换过浏览器需要重新导入照片
            </div>
          )}

          {/* 坐标同步失败（阶段 22.3）：非阻塞、可重试、说到点子上。
              它不是"小应用坏了"，而是"这一条记录没写进主应用照片库"。 */}
          {syncIssue && (() => {
            const copy = syncIssueCopy(syncIssue.reason, syncIssue.detail);
            return (
              <div className="studio-embed-sync" role="status" data-testid="studio-sync-issue">
                <p className="studio-embed-sync-title">{copy.title}</p>
                <p className="studio-embed-sync-body">{copy.body}</p>
                <div className="studio-embed-sync-actions">
                  {copy.canRetry && syncIssue.retry ? (
                    <button
                      type="button"
                      className="studio-embed-sync-btn is-primary"
                      data-action="sync-retry"
                      onClick={() => void syncIssue.retry?.()}
                    >
                      重试同步
                    </button>
                  ) : null}
                  {copy.canReopen ? (
                    <button
                      type="button"
                      className="studio-embed-sync-btn"
                      data-action="sync-reopen"
                      onClick={onClose}
                    >
                      关闭并重新打开面板
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="studio-embed-sync-btn"
                    data-action="sync-ignore"
                    onClick={() => setSyncIssue(null)}
                  >
                    忽略并保留草稿坐标
                  </button>
                </div>
              </div>
            );
          })()}

          {errorText && (
            <div className="studio-embed-error" role="alert">
              <p className="studio-embed-error-text">{errorText}</p>
              <p className="studio-embed-error-hint">
                小应用需要在另一个端口单独启动；关掉这个面板后可以重新打开重试。
              </p>
            </div>
          )}

          {!ready && !errorText && (
            <div className="studio-embed-notice" role="status">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              正在启动小应用…（首次加载需要几秒）
            </div>
          )}

          {/* 标题与握手状态：只在没就绪时给一行，就绪后由子应用自己的浮层接管 */}
          {!ready && (
            <div className="studio-embed-heading" aria-hidden={ready}>
              <span className="studio-embed-title">{host.title}</span>
              <span className="studio-embed-subtitle">{subtitle}</span>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
