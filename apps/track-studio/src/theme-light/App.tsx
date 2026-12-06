/** 浅色（嵌入版）界面主体 —— **主应用打开「轨迹演示」时看到的就是这一套**。
 *
 * ## 阶段 20 为什么重写这一段
 *
 * 用户报的原始问题：「主应用点演示轨迹进去，跟小应用的界面不一样；
 * 只能加一张照片，找不到添加照片的地方；点进去也没有画布。」
 *
 * 根因是阶段 13 把 UI 分叉成了两套：`theme-light` 只有「照片列表 + 交通下拉」，
 * 编辑器（列表 / 画布）只存在于 `theme-dark`。于是嵌入版天生缺一半能力。
 *
 * 现在的结构：
 *
 *   - **草稿（`EditableJourney`）是唯一真相**，和深色独立版读同一套 `core/editorModel`；
 *   - 编辑器组件来自 `src/editor/`（**只有一份**），主题差异只体现在颜色上（`tone="light"`）；
 *   - 进入即地图版（`editorView` 初始 `'canvas'`），不再停在首页；
 *   - 「＋ 照片」两个视图都有，来源可以是主应用相册（注入）或本机文件。
 *
 * `Landing` / `EditPanel` 两个组件**留在仓库里但不再被引用**：它们是阶段 9~14 的
 * 嵌入版界面，删掉会丢掉那段交互的证据（比如"从主应用相册选"的置灰理由）。
 *
 * ## 页面流转
 *
 * ```
 * edit(画布 ⇄ 列表)  →  location(补坐标)  →  play  →  done
 *   ↑___________________|                    |        |
 *   └────────────────────────────────────────┴────────┘
 * ```
 *
 * 每一页的「← 返回」都回上一级；编辑页是顶层，在嵌入模式下它退化成
 * 「请宿主关掉这一层」（`requestClose`），用户不会被困在里面。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildJourney, type Journey } from '@travelmemory/trail';
import {
  createLibrarySource,
  pickFromSystem,
  setInjectedPhotos,
  type SystemPhoto,
} from '@travelmemory/photo-source';

import {
  initBridge,
  isEmbedded,
  parseBridgePhotos,
  requestClose,
  requestTrip,
  sendPhotoLocation,
  sendToParent,
} from './bridge';
import { parseBridgeTrips, type BridgeTripSummary } from '@travelmemory/module-contract';
import { loadIdentity, setInjectedIdentity } from '../core/identity';
import { bundleToJson, downloadBlob } from '../core/journeyBuild';
import {
  appendPhotos,
  createEmptyDraft,
  draftFromSystemPhotos,
  draftToBundle,
  draftToTrailPhotosInOrder,
  unplacedPhotoIds,
  type EditableJourney,
} from '../core/editorModel';
import {
  canRedo,
  canUndo,
  commit,
  createHistory,
  historyIntent,
  redo,
  undo,
  type HistoryState,
} from '../core/editorHistory';
import { BlockEditor } from '../blocks/BlockEditor';
import { StillPreview } from '../blocks/StillPreview';
import { applyPhotoImport } from '../blocks/model';
import { ConfirmDialog } from '../blocks/ConfirmDialog';
import { buildHtmlShare, safeFileName } from '../blocks/htmlShare';
import { htmlShareInputFromDraft } from '../blocks/htmlShareInput';
import { isDraftDirty, serializeDraft } from '../blocks/dirtyGuard';
import type { SceneCapsuleMeta } from '../blocks/capsule';
import { buildHoverCards } from '../blocks/inspect';
import { haversine } from '@travelmemory/geo';
import { exportJourneyPng, type RenderHooks } from '../core/imageExport';
import {
  loadProvinces,
  renderChinaOutline,
  type ProvinceCollection,
} from '../map/chinaOutline';
import { createTilesEditorMap } from '../online/tilesMap';
import { ListEditor } from '../editor/ListEditor';
import { SourcePicker, type SourceGroup } from '../editor/SourcePicker';
import { FloatingDrawer } from '../ui/floating/Floating';
import { demoSummaries, demoToDraft } from '../core/demoSources';
import {
  canBack as navCanBack,
  createNav,
  dropLayer,
  popFrame,
  setTextDraft,
  type NavState,
} from '../navigation/workspaceNav';
import { setScopeOverride, type ScopeChoice } from '../core/viewScope';
import { useDraftActions } from '../editor/useDraftActions';
import { coordinateSaveMessage, coordinateStateFor, resolvePhotoSync } from '../core/photoSync';
import { DonePanel } from './ui/DonePanel';
import { EmbedGuidance } from './ui/EmbedGuidance';
import { PlayStage } from './ui/PlayStage';
import './styles.css';

/** 阶段 22：补坐标改成"在当前地图上点一下"，`location` 整页态已退役。 */
type Mode = 'edit' | 'play' | 'done';

/** 导出/播放时用的旅程标题。track-studio 不采集标题（那是 TrailShare 的事）。 */
const JOURNEY_TITLE = '我的旅程';

/**
 * 效果图的省界注入点。
 *
 * 嵌入版没有省界数据文件（那是主应用的资产，小应用不打包它），
 * 所以这里留空 —— 效果图只有底色 + 轨迹 + 缩略图。**不是"忘了接"**，
 * 写在这里是为了让下一个人一眼看到这个缺口在哪。
 */
/** 省界缓存：一次加载，失败就永远走"只有底色"的降级路径（不重试、不挡路）。 */
let outlineCache: ProvinceCollection | null = null;
let outlinePromise: Promise<ProvinceCollection | null> | null = null;

function ensureOutline(): Promise<ProvinceCollection | null> {
  if (outlineCache) return Promise.resolve(outlineCache);
  outlinePromise ??= loadProvinces().then((collection) => {
    outlineCache = collection;
    return collection;
  });
  return outlinePromise;
}

/**
 * 浅色（嵌入版）界面主体。
 *
 * 阶段 13：本文件从 `src/App.tsx` 迁到 `src/theme-light/`。
 * 阶段 20：状态从「照片数组」换成「草稿 + 撤销栈」，编辑器换成 `src/editor/` 的共享组件。
 */
export default function App(): JSX.Element {
  return (
    <div className="theme-light">
      <ThemeLightApp />
    </div>
  );
}

function ThemeLightApp(): JSX.Element {
  const [mode, setMode] = useState<Mode>('edit');
  const [history, setHistory] = useState<HistoryState<EditableJourney>>(() =>
    createHistory(createEmptyDraft(JOURNEY_TITLE)),
  );

  /** 工作台导航栈：所有浮层 push 一帧，返回就是 pop（草稿与输入都不动）。 */
  const [nav, setNav] = useState<NavState>(createNav);
  const [sourceOpen, setSourceOpen] = useState(false);
  /** 正在等"点地图定位置"的那张照片。 */
  /** 右键"在此处补坐标"记下的落点（等用户在托盘里挑一张）。 */
  /** 一行临时提示。 */
  const [toastText, setToastText] = useState<string | null>(null);
  /** 效果图预览（阶段 22 重构版）。 */
  const [stillOpen, setStillOpen] = useState(false);
  const [autoLocateStopId, setAutoLocateStopId] = useState<string | null>(null);
  /**
   * 最新草稿的引用（同深色版：`addPhotos` 依赖数组是 `[]`，
   * 直接读 `history.present` 会拿到首次渲染的空草稿，导致每次加照片冲掉前面的积木）。
   */
  const draftRef = useRef(history.present);
  draftRef.current = history.present;
  /** 上次保存/生成时的快照：判断"会不会丢东西"（§7）。 */
  const [savedSnapshot, setSavedSnapshot] = useState(() => serializeDraft(createEmptyDraft(JOURNEY_TITLE)));
  const [pendingDestructive, setPendingDestructive] = useState<{ run: () => void } | null>(null);
  /** 托盘里点了"补全坐标"的那张：交给块编辑器打开它所在块的小窗。 */
  /** 刚导入/刚收到的照片：托盘置顶 + "刚刚导入"角标。 */
  /** 当前来源显示名。 */
  const [sourceName, setSourceName] = useState<string | null>(null);
  /**
   * 主应用已有行程的**摘要**（协议 4）。
   *
   * `init` 只带摘要，用户点开哪一趟才用 `requestTrip` 取哪一趟的照片 ——
   * 否则 10 趟行程的握手要过几百条缩略图，而用户可能一眼都不看。
   */
  const [trips, setTrips] = useState<BridgeTripSummary[]>([]);
  /** 正在等哪一趟行程的照片（用它丢掉过期的回包）。 */
  const pendingTripRef = useRef<string | null>(null);
  const [embedded, setEmbedded] = useState(false);
  /** 是否收到过主应用的 `init`。没收到时编辑器显示"正在接收"，而不是"没有照片"。 */
  const [initReceived, setInitReceived] = useState(false);
  /**
   * 主应用注入的照片。**不作为编辑真相**（真相是草稿），它的唯一用途是把照片
   * 交给 `photo-source` 的 library 来源（`setInjectedPhotos`），
   * 让「＋ 照片 → 主应用相册」还能再选一次。用 ref 而不是 state：没有 UI 读它，
   * 用 state 会在每次 init 时多触发一轮与画面无关的渲染。
   */
  const libraryPhotosRef = useRef<SystemPhoto[]>([]);
  /**
   * 主应用这次注入过的照片 id（阶段 22.3）。
   *
   * 只用于**旧载荷**的兜底判定：新宿主会给每张照片标 `syncKind`，但升级过渡期
   * 可能收到没有这个字段的 v4 载荷 —— 那时只有"它在注入列表里"能证明它是主库照片。
   * 用 state 而不是从 ref 现算：坐标同步发生在事件回调里，需要它进依赖。
   */
  const [libraryIds, setLibraryIds] = useState<ReadonlySet<string>>(() => new Set<string>());
  /** 注入失败/缺失时的警告（§10.2 要求明说）。没有专门的"身份"面板了，它并进顶部提示。 */
  const [identityNote, setIdentityNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [videoBlob, setVideoBlob] = useState<Blob | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);

  const draft = history.present;

  /** 一次编辑：压进撤销栈。所有入口（列表、画布、补坐标、加照片）都走它。 */
  const applyDraft = useCallback((next: EditableJourney) => {
    setHistory((state) => commit(state, next));
  }, []);

  /** 草稿级动作：与独立版共用同一个 hook（清空 / 合并 / 组封面 / 移除）。 */
  const draftActions = useDraftActions({
    draft: history.present,
    onCommit: (next) => setHistory((state) => commit(state, next)),
  });

  /**
   * 坐标写完草稿之后的**同步分流**（阶段 22.3）。
   *
   * 顺序不能反：草稿先落地，再判断要不要回写主应用。反过来（先同步、失败就回滚）
   * 会让"主应用后端没启动"变成"我刚点的坐标没了" —— 而用户真正要的
   * "记住这个位置"其实已经满足了。
   *
   * 三类照片：主库照片发 `photo-location`（带 `backendPhotoId`）；
   * 本机导入与演示照片**一个请求都不发**，只在提示里说清"不会写入照片库"。
   */
  const announceCoordinate = useCallback(
    (photoId: string, lat: number, lng: number) => {
      const photo = history.present.stops
        .flatMap((stop) => stop.photos)
        .find((item) => item.id === photoId);
      const plan = resolvePhotoSync(photo ?? { id: photoId }, libraryIds);
      if (plan.shouldSend && plan.backendPhotoId) {
        sendPhotoLocation(photoId, lat, lng, 'user', plan.backendPhotoId);
      }
      const state = coordinateStateFor(plan, photoId);
      setToastText(coordinateSaveMessage(state, plan) ?? plan.message);
    },
    [history.present, libraryIds],
  );

  /** 清空：复位界面状态，但**不动**照片库与宿主连接。 */
  /** 统一的二次确认入口：dirty 才拦（§7）。 */
  const confirmDestructive = useCallback(
    (run: () => void): void => {
      if (!isDraftDirty(history.present, savedSnapshot)) {
        run();
        return;
      }
      setPendingDestructive({ run });
    },
    [history.present, savedSnapshot],
  );

  const handleClear = useCallback((): void => {
    confirmDestructive(() => {
      draftActions.clear();
      setToastText(null);
      setSourceName(null);
      setNav(createNav());
      setSavedSnapshot(serializeDraft(createEmptyDraft(JOURNEY_TITLE)));
    });
  }, [draftActions, confirmDestructive]);

  /** 切视图尺度：进撤销栈（理由同深色版）。 */
  const handleScopeChoice = useCallback((next: ScopeChoice) => {
    setHistory((state) => commit(state, setScopeOverride(state.present, next)));
  }, []);

  const handleUndo = useCallback(() => setHistory(undo), []);
  const handleRedo = useCallback(() => setHistory(redo), []);

  /* ── iframe 桥（§9） ───────────────────────────────────────── */
  useEffect(() => {
    setEmbedded(isEmbedded());
    return initBridge({
      onInit: (payload) => {
        const incoming = parseBridgePhotos(payload.photos);
        libraryPhotosRef.current = incoming;
        setLibraryIds(new Set(incoming.map((photo) => photo.id)));
        setInjectedPhotos(incoming);
        setTrips(parseBridgeTrips(payload.trips));

        // 阶段 20：**收到照片就直接建草稿**，不再要求用户回首页点"从主应用相册选"。
        // 这一步同时决定了"进哪个视图"——编辑器初始视图是地图版。
        setHistory(createHistory(draftFromSystemPhotos(incoming, { title: JOURNEY_TITLE })));
        setInitReceived(true);
        // 主应用的照片到了：把视野装进这些点（用户要求"窗口正好把轨迹罩住"）

        // §10.2：优先用主应用注入的身份；没有/invalid 时退回临时身份并说明。
        // 身份本身没有界面了（导出签名在深色版），但注入必须做 —— `loadIdentity`
        // 之后的签名路径读的是模块内缓存，这里只是把它刷新成注入值。
        const accepted = payload.identity ? setInjectedIdentity(payload.identity) : false;
        setIdentityNote(accepted ? null : '主应用未提供身份，本次使用临时身份');
        // 只为了把注入身份落到模块缓存，不关心返回值（导出签名时才用）
        void loadIdentity();
      },
      // 主应用主动推新照片：**追加**而不是替换 —— 用户可能已经在画布上放过站、
      // 改过名，替换会把那些编排冲掉。`appendPhotos` 按 id 去重，重连不会翻倍。
      // 主应用送来了某一趟行程的照片（回应 `requestTrip`）
      onTripPhotos: (tripId, photos) => {
        // 用户连点两趟：先发的可能后到，过期回包直接丢
        if (pendingTripRef.current && pendingTripRef.current !== tripId) return;
        pendingTripRef.current = null;
        if (photos.length === 0) {
          setError('这一趟还没有能上轨迹的照片（主应用只保存缩略图，换过浏览器需要重新导入）');
          return;
        }
        setHistory(createHistory(draftFromSystemPhotos(photos, { title: JOURNEY_TITLE })));
        libraryPhotosRef.current = photos;
        setLibraryIds(new Set(photos.map((photo) => photo.id)));
        setInjectedPhotos(photos);
        setInitReceived(true);
                setNav(createNav());
              },
      onPhotosUpdate: (next) => {
        libraryPhotosRef.current = next;
        setLibraryIds(new Set(next.map((photo) => photo.id)));
        setInjectedPhotos(next);
        setHistory((state) => commit(state, appendPhotos(state.present, next)));
        setInitReceived(true);
      },
    });
  }, []);

  /* 临时提示：3.5 秒后自己消失 */
  useEffect(() => {
    if (!toastText) return;
    const timer = window.setTimeout(() => setToastText(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toastText]);

  /* ── 撤销/重做快捷键（与深色版同一套判定） ──────────────────── */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      // 输入框里 Ctrl+Z 要撤销文字，不能抢
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const intent = historyIntent(event);
      if (!intent) return;
      event.preventDefault();
      if (intent === 'undo') handleUndo();
      else handleRedo();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleUndo, handleRedo]);

  /* ── 视频 Blob → URL ──────────────────────────────────────── */
  useEffect(() => {
    if (!videoBlob) {
      setVideoUrl(null);
      return;
    }
    const url = URL.createObjectURL(videoBlob);
    setVideoUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [videoBlob]);

  /* ── 加照片 ───────────────────────────────────────────────── */

  const addPhotos = useCallback((picked: readonly SystemPhoto[], targetStopId?: string | null) => {
    if (picked.length === 0) return;
    // 只调一次模型：commit 与 autoLocate 用同一个 result（5.0 修的第二个根因）
    const result = applyPhotoImport(draftRef.current, picked, targetStopId);
    setHistory((state) => commit(state, result.draft));
    setAutoLocateStopId(result.autoLocateStopId);
    setInitReceived(true);
    setToastText(`已把 ${picked.length} 张照片加到积木里`);
  }, []);

  const handlePickFiles = useCallback(async (targetStopId?: string | null): Promise<void> => {
    setError(null);
    setBusy(true);
    try {
      addPhotos(await pickFromSystem(), targetStopId ?? null);
    } catch {
      setError('读取照片失败。请重试，或换一个浏览器。');
    } finally {
      setBusy(false);
    }
  }, [addPhotos]);

  /**
   * 「＋ 照片」的唯一入口。
   *
   * 嵌入时优先**主应用相册**（那些照片在后端，本机文件选择器选不到）；
   * 主应用没传照片或没启用时退回本机文件选择器 —— 两条路都要能走通，
   * 否则"主应用相册空"会变成"完全加不了照片"。
   */
  const handleAddPhotos = useCallback(async (targetStopId?: string | null): Promise<void> => {
    if (embedded) {
      setError(null);
      const library = createLibrarySource();
      if (library.available()) {
        try {
          const picked = await library.pick();
          if (picked.length > 0) {
            addPhotos(picked, targetStopId ?? null);
            return;
          }
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : '读取主应用相册失败。');
          return;
        }
      }
    }
    await handlePickFiles(targetStopId);
  }, [embedded, addPhotos, handlePickFiles]);

  /* ── 轨迹构建 ─────────────────────────────────────────────── */

  const trailPhotos = useMemo(() => draftToTrailPhotosInOrder(draft), [draft]);
  const locatedCount = useMemo(
    () => trailPhotos.filter((photo) => photo.lat !== null && photo.lng !== null).length,
    [trailPhotos],
  );

  const journey = useMemo<Journey | null>(() => {
    if (mode !== 'play' && mode !== 'done') return null;
    if (trailPhotos.length === 0) return null;
    return buildJourney({
      id: 'track-studio',
      title: draft.title,
      subtitle: `${trailPhotos.length} 张照片 · ${locatedCount} 个定位点`,
      photos: trailPhotos,
    });
  }, [mode, trailPhotos, locatedCount, draft.title]);

  /**
   * 生成效果图（直接下载）。
   *
   * 与预览共用 `exportJourneyPng` 的同一份指令表 —— 预览好看、导出变形这种事
   * 只可能发生在"两条绘制路径"的实现里。
   */
  /** 效果图的省界钩子：与 `exportJourneyPng` 共用一份集合。 */
  const outlineHook = useMemo<RenderHooks['drawOutline']>(() => {
    const collection = outlineCache;
    if (!collection) return undefined;
    return (ctx, projection) =>
      renderChinaOutline(ctx, projection, collection, {
        color: 'rgba(148,163,184,0.42)',
        lineWidth: 1,
        frame: 'wgs84',
      });
  }, [outlineCache]);

  /** 省界异步到达后触发一次重渲染（效果图预览才拿得到钩子）。 */
  const [, setOutlineReady] = useState(false);
  useEffect(() => {
    let alive = true;
    void ensureOutline().then(() => {
      if (alive) setOutlineReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);


  const markSaved = useCallback((): void => {
    setSavedSnapshot(serializeDraft(history.present));
  }, [history.present]);

  /** 生成单文件演示网页（离线）：成功后直接下载并标记已保存。 */
  const handleGenerateHtml = useCallback(async (): Promise<void> => {
    try {
      const source = draftRef.current;
      // 分享页要的是真实轨迹：与播放同一套 buildJourney
      const shareJourney = buildJourney({
        id: 'share',
        title: source.title,
        subtitle: '',
        photos: draftToTrailPhotosInOrder(source),
      });
      const collection = await ensureOutline();
      const { html, warnings } = buildHtmlShare(
        htmlShareInputFromDraft(source, shareJourney, collection),
      );
      downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), safeFileName(source.title));
      if (warnings.length > 0) setToastText(warnings[0]);
      else setToastText('已生成演示网页，双击即可离线查看');
      markSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '生成演示网页失败。');
    }
  }, [markSaved]);

  const handleExportStill = useCallback(async (): Promise<void> => {
    const result = await exportJourneyPng(draft, { drawOutline: outlineHook });
    if (!result) {
      setError('还没有带坐标的地点，先选点再生成效果图。');
      return;
    }
    downloadBlob(result.blob, result.filename);
  }, [draft, outlineHook]);

  /* ── 页面流转 ─────────────────────────────────────────────── */

  /** 演示里的胶囊类型：虚拟点画半尺寸图标，多张照片画圆点。 */
  const playCapsuleMeta = useMemo(() => {
    const meta = new Map<string, SceneCapsuleMeta>();
    for (const stop of draft.stops) {
      const virtual = stop.blockKind === 'virtual';
      for (const photo of stop.photos) {
        meta.set(photo.id, {
          kind: virtual ? 'virtual' : 'photo',
          ...(virtual ? { virtualType: stop.virtualType } : {}),
          multi: stop.photos.length > 1,
        });
      }
      if (virtual) {
        meta.set(`virtual:${stop.id}`, { kind: 'virtual', virtualType: stop.virtualType });
      }
    }
    return meta;
  }, [draft]);

  /** 演示 hover 的卡片表：照片 / 虚拟点 / 路段，文案与积木列表逐字一致。 */
  const hoverCards = useMemo(() => {
    const photos = draftToTrailPhotosInOrder(draft);
    return buildHoverCards(
      photos.map((item) => ({
        id: item.id,
        placeName: item.placeName,
        lat: item.lat,
        lng: item.lng,
        transportToNext: item.transportToNext,
      })),
      (a, b) => haversine(a.lat, a.lng, b.lat, b.lng),
      (id) => {
        const stopId = id.startsWith('virtual:') ? id.slice('virtual:'.length) : null;
        return draft.stops.find((stop) =>
          stopId ? stop.id === stopId : stop.photos.some((photo) => photo.id === id),
        ) ?? null;
      },
    );
  }, [draft]);

  const handleGenerate = useCallback(() => setMode('play'), []);
  const handleBackToEdit = useCallback(() => setMode('edit'), []);

  const handleExported = useCallback((blob: Blob) => {
    setVideoBlob(blob);
    setMode('done');
  }, []);

  const handleDownloadVideo = useCallback(() => {
    if (!videoBlob) return;
    downloadBlob(videoBlob, 'track-studio.webm');
  }, [videoBlob]);

  const handleDownloadJourney = useCallback(() => {
    const bundle = draftToBundle(draft);
    downloadBlob(new Blob([bundleToJson(bundle)], { type: 'application/json' }), 'journey.json');
  }, [draft]);

  const handleImportToMain = useCallback(() => {
    sendToParent({ type: 'import-to-main', journey: draftToBundle(draft) });
  }, [draft]);

  /**
   * 顶层页面的「返回 / 关闭」。
   *
   * 嵌入时先请求宿主关掉这一层：iframe 被卸载，照片、视频、草稿随子文档一起释放，
   * 不需要我们逐项清理。独立打开时才走本地清空。
   */
  const handleClose = useCallback(() => {
    // 关掉这一层会丢草稿：先确认（能保留草稿的返回不拦）
    confirmDestructive(() => {
      if (requestClose()) return;
      setHistory(createHistory(createEmptyDraft(JOURNEY_TITLE)));
      setVideoBlob(null);
      setMode('edit');
    });
  }, [confirmDestructive]);

  /* ── 渲染 ─────────────────────────────────────────────────── */

  /**
   * 任务书 §6.4：`embed.html` 被**直接打开**时给整页引导（不自动跳转）。
   *
   * 判定口径刻意只多一条 `entry === 'embed' && !inIframe`，**不动** `embedded`
   * （它来自 `isEmbedded()`，即 `?embedded=1`）：`public/embed-harness.html`
   * 是同源 iframe 指向 `/?embedded=1`，入口是 standalone，一旦绑死就会让 harness 失效。
   */
  const entry =
    typeof document === 'undefined' ? 'standalone' : document.documentElement.dataset.entry;
  const inIframe = typeof window !== 'undefined' && window.parent !== window;
  if (entry === 'embed' && !inIframe) {
    return <EmbedGuidance />;
  }

  if (mode === 'play' && journey && journey.track.length > 0) {
    return (
      <PlayStage
        journey={journey}
        onBack={handleBackToEdit}
        onExported={handleExported}
        capsuleMeta={playCapsuleMeta}
        hoverCards={hoverCards}
      />
    );
  }

  if (mode === 'done') {
    return (
      <DonePanel
        videoUrl={videoUrl}
        videoSizeMb={videoBlob ? videoBlob.size / (1024 * 1024) : null}
        embedded={embedded}
        onDownloadVideo={handleDownloadVideo}
        onDownloadJourney={handleDownloadJourney}
        onImportToMain={handleImportToMain}
        onBackToEdit={handleBackToEdit}
        onClose={handleClose}
      />
    );
  }

  if (mode === 'play') {
    // 走到这里只可能是"带位置的照片不足 2 张"，buildJourney 没有轨迹
    return (
      <div className="panel">
        <header className="panel-head">
          <div>
            <h1>还差一点</h1>
            <p className="lead">
              这条轨迹至少需要 2 张带位置信息的照片。回去多选几张，或在地图版上点一下给站点放个位置。
            </p>
          </div>
        </header>
        <div className="panel-foot">
          <button type="button" className="btn btn-primary" onClick={handleBackToEdit}>
            返回调整
          </button>
        </div>
      </div>
    );
  }

  /* 编辑页：两个视图共用一份草稿、一套撤销栈 */
  const skippedCount = unplacedPhotoIds(draft).length;
  const notice = !initReceived
    ? '正在接收主应用的照片…稍等一秒；也可以直接点「＋ 照片」自己选。'
    : error
      ? error
      : busy
        ? '正在读取照片…'
        : (identityNote ?? undefined);


  const closeTop = (): void => {
    setNav((state) => popFrame(state).nav);
  };
  /** 关指定层：两个抽屉可同时开着，点哪个的 × 就关哪个。 */
  const closeLayer = (target: 'list' | 'photo-tray'): void => {
    setNav((state) => dropLayer(state, target));
  };

  /** 同时开两层时收窄，否则窄屏上互相盖住（同深色版的理由）。 */
  const twoDrawers =
    nav.stack.filter((frame) => frame.layer === 'list' || frame.layer === 'photo-tray').length > 1;
  const drawerWidth = twoDrawers ? 292 : 380;

  /**
   * 左上角返回：栈里有东西就退一层，栈空才"离开这一轮"。
   * 嵌入时那是请宿主关掉 iframe（`requestClose`），而不是本地清空。
   */
  const handleBack = (): void => {
    if (navCanBack(nav)) {
      closeTop();
      return;
    }
        handleClose();
  };

  const sourceGroups: SourceGroup[] = [
    ...(trips.length > 0
      ? [
          {
            title: '主应用已有行程',
            items: trips.map((trip) => ({
              id: `trip:${trip.id}`,
              label: trip.title,
              hint: `${trip.photoCount} 张 · ${trip.mappedPhotoCount} 个定位点`,
            })),
          },
        ]
      : []),
    {
      title: '主应用',
      items: [
        {
          id: 'main:library',
          label: '主应用相册',
          hint: initReceived ? '选一次就追加进来' : '等待主应用传照片',
        },
      ],
    },
    {
      title: '演示案例',
      items: demoSummaries().map((trip) => ({
        id: `demo:${trip.id}`,
        label: trip.title,
        hint: `${trip.subtitle} · ${trip.photoCount} 张`,
      })),
    },
    { title: '本机', items: [{ id: 'new:local', label: '从本机照片新建' }] },
  ];

  const handlePickSource = (id: string): void => {
    if (id.startsWith('trip:')) {
      const tripId = id.slice('trip:'.length);
      const summary = trips.find((item) => item.id === tripId);
      setSourceName(summary?.title ?? '主应用行程');
      pendingTripRef.current = tripId;
      setError(null);
      // 按需取：宿主回 `trip-photos`，由 `onTripPhotos` 接手（协议 4）
      requestTrip(tripId);
      return;
    }
    if (id === 'main:library') {
      void handleAddPhotos();
      return;
    }
    if (id === 'new:local') {
      void handlePickFiles();
      return;
    }
    if (id.startsWith('demo:')) {
      const next = demoToDraft(id.slice('demo:'.length));
      if (!next) return;
      setHistory(createHistory(next));
      setNav(createNav());
            setSourceName(demoSummaries().find((trip) => trip.id === id.slice(4))?.title ?? '演示案例');
    }
  };

  const shared = {
    draft,
    notice,
  };

  return (
    <>
    <BlockEditor
      {...shared}
      tone="light"
      onPreviewImage={() => setStillOpen(true)}
      onGenerateImage={() => void handleExportStill()}
      onGenerateHtml={handleGenerateHtml}
      onPreviewPlay={handleGenerate}
      onGeneratePlay={handleGenerate}
      onAddPhotos={(stopId) => void handleAddPhotos(stopId)}
      autoLocateStopId={autoLocateStopId}
      onAutoLocateHandled={() => setAutoLocateStopId(null)}
      onBlockLocated={(stopId, lat, lng) => {
        const stop = history.present.stops.find((item) => item.id === stopId);
        // 块的位置变了 = 这块里每张照片的位置也变了；只有主库照片会真的发出去
        for (const photo of stop?.photos ?? []) announceCoordinate(photo.id, lat, lng);
      }}
      mapFactory={createTilesEditorMap}
      toast={toastText}
      onClear={handleClear}
      onCommit={applyDraft}
      onUndo={handleUndo}
      onRedo={handleRedo}
      canUndo={canUndo(history)}
      canRedo={canRedo(history)}
      onBack={handleBack}
      backLabel={navCanBack(nav) ? '← 返回' : '← 退出'}
      topSlot={
        <SourcePicker
          currentLabel={sourceName ?? (embedded ? '主应用轨迹演示' : '选择行程 / 演示 / 新建')}
          groups={sourceGroups}
          open={sourceOpen}
          onOpenChange={setSourceOpen}
          onPick={handlePickSource}
          query={nav.textDrafts['source-query'] ?? ''}
          onQueryChange={(next) => setNav((state) => setTextDraft(state, 'source-query', next))}
        />
      }
      drawerSlot={
        <>
          {nav.stack.some((frame) => frame.layer === 'list') && (
            <FloatingDrawer
              side="right"
              title="文字版"
              onClose={() => closeLayer('list')}
              width={drawerWidth}
                  testId="list-drawer"
            >
              <ListEditor
                variant="drawer"
                draft={draft}
                textDrafts={nav.textDrafts}
                onTextDraftChange={(key, value) =>
                  setNav((state) => setTextDraft(state, key, value))
                }
                onChange={applyDraft}
                onPlay={handleGenerate}
                onBack={closeTop}
                skippedCount={skippedCount}
                onAddPhotos={() => void handleAddPhotos()}
                scopeChoice={draft.viewScopeOverride ?? 'auto'}
                onScopeChoiceChange={handleScopeChoice}
              />
            </FloatingDrawer>
          )}
        </>
      }
    />
    <ConfirmDialog
      open={pendingDestructive !== null}
      onCancel={() => setPendingDestructive(null)}
      onConfirm={() => {
        const action = pendingDestructive;
        setPendingDestructive(null);
        action?.run();
      }}
    />
    <StillPreview
      open={stillOpen}
      draft={draft}
      drawOutline={outlineHook}
      onClose={() => setStillOpen(false)}
      onSave={(blob) => {
        downloadBlob(blob, 'journey-guide.png');
        setStillOpen(false);
      }}
    />
    </>
  );
}

