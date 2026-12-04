/** 地图工作台的画布（阶段 18 → 22.1）。
 *
 * ## 它不再自己算投影
 *
 * 阶段 22 之前这里用 `analyticProjection` + `stopToScreen` 算像素。那套公式只在
 * "自绘格网"下成立；嵌入入口改用在线底图之后，瓦片由对方排布，自己算出来的像素
 * 会差几十米。现在所有像素都问控制器要（`controller.toScreen`），
 * 屏幕点反解也由控制器做（`controller.fromScreen`）—— 画布对"底图是什么"零知识。
 *
 * ## 左键 / 右键
 *
 * 左键**永远不新增站点**（阶段 22.1 修正）：只清选中、或在地图上平移。
 * 新增站点必须走右键菜单并确认，理由是"想拖地图但手指抖了一下"不该产生一个站。
 * 补坐标态是唯一例外 —— 那是用户显式选择过的动作，且顶部有明确提示。
 *
 * ## 照片钉
 *
 * 有缩略图的站点画成"圆角矩形照片 + 下方尖角"，尖角指着真实坐标；没有图才退回序号圆点。
 * **默认不显示地名**（用户原话："后面还跟英文/照片名字，默认不显示，只显示图片"）。
 * 地名留在 `aria-label` 与 `title` 里，读屏与 hover 仍然拿得到。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  TRANSPORT_MODES,
  TRANSPORT_STYLE,
  analyticProjection,
  type TransportMode,
} from '@travelmemory/trail';

import {
  applyStopMove,
  clusterCoverPhotoId,
  coverPhotoOf,
  insertStopAfter,
  moveExistingPhoto,
  removeStop,
  renameStop,
  resetStopLocation,
  setPhotoMeta,
  setTransport,
  stopCoordinate,
  type EditableJourney,
  type EditableStop,
} from '../core/editorModel';
import { haversine } from '@travelmemory/geo';
import { fitView, screenToWgs84, stopToScreen, type FitSignal } from './canvasGeometry';
import { gridMapFactory } from '../map/editorMap';
import type { EditorMapController, MapFactory, MapView, ScreenPoint } from '../map/types';
import {
  ChipTab,
  FloatingActionDock,
  FloatingChip,
  FloatingPanel,
} from '../ui/floating/Floating';
import {
  clusterStops,
  markAsSingle,
  splitCluster,
  visibleItems,
  type ScopeChoice,
  type ScopeCluster,
} from '../core/viewScope';
import {
  CONFIRM_COPY,
  blankMenuItems,
  formatCoord,
  isDragGesture,
  legMenuItems,
  pinMenuItems,
  type ContextAction,
} from './workbenchCommands';
import { ContextMenu } from './ContextMenu';
import { PhotoMovePicker } from './PhotoMovePicker';
import { useWorkbenchInteractions } from './useWorkbenchInteractions';
import './editor.css';
import './editorWorkbench.css';

export interface CanvasEditorProps {
  draft: EditableJourney;
  /** 拖动中：只改现状，不压历史。 */
  onPreview: (next: EditableJourney) => void;
  /** 松手 / 点击 / 删除：压一次历史。`before` 存在时表示"这次是拖动的收尾"。 */
  onCommit: (next: EditableJourney, before?: EditableJourney) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onOpenList: () => void;
  onPlay: () => void;
  onBack: () => void;
  skippedCount: number;
  /**
   * 底图配色。深色独立版不传（默认 dark）；浅色嵌入版传 `'light'`。
   * 在线底图的降级格网也用它。
   */
  tone?: 'dark' | 'light';
  /** 加照片（`input[type=file]` 由调用方提供，组件只负责按钮）。不传则不显示。 */
  onAddPhotos?: () => void;
  /** 顶部一行状态说明（"正在接收主应用的照片…"这类）。 */
  notice?: string;
  /** 视图尺度（阶段 21）。不传 `onScopeChoiceChange` 就不显示切换按钮。 */
  scopeChoice?: ScopeChoice;
  onScopeChoiceChange?: (next: ScopeChoice) => void;
  /** 正在等"在地图上点一下"的那张照片（补坐标内联化）。Esc 取消。 */
  placingPhotoId?: string | null;
  onPlacePhoto?: (lat: number, lng: number) => void;
  onCancelPlacing?: () => void;
  /** 打开照片托盘（抽屉）。不传则不显示那个按钮。 */
  onOpenPhotoTray?: () => void;
  /** 让一张照片进入"点地图补坐标"状态（移动选择器里点未定位照片时用）。 */
  onLocatePhoto?: (photoId: string) => void;
  /** 「回到全程」：唯一允许**用户显式**把视野重新装进全部站点的按钮。 */
  onFitAll?: () => void;
  /** 托盘里还剩几张没定位（给按钮上的角标）。 */
  pendingPhotoCount?: number;
  /** 托盘里选中的照片：画布上对应站点加一圈高亮。 */
  highlightedPhotoId?: string | null;
  /** 左上角返回块的文案与语义由父组件决定。 */
  backLabel?: string;
  /** 来源选择器插槽（`SourcePicker`）。 */
  sourceSlot?: ReactNode;
  /** 抽屉插槽（文字版 / 照片托盘）。 */
  drawerSlot?: ReactNode;
  /**
   * 建地图的工厂。不传 = 自绘格网（独立入口）。
   * 嵌入入口传在线瓦片版（`src/online/tilesMap.ts`），失败时它自己降级。
   */
  mapFactory?: MapFactory;
  /** 递增即"回到全程"：选来源、导入照片、点按钮都加一（阶段 22.3 起也带理由）。 */
  fitSignal?: number | FitSignal;
  /** 右键菜单"添加照片站点 / 在此处补坐标"的落点回调。 */
  onPlacePhotoAt?: (photoId: string, lat: number, lng: number) => void;
  onPickPhotoAt?: (lat: number, lng: number) => void;
  /**
   * 一张照片被移动到新位置（阶段 22.3）。
   *
   * 阶段 22.2 时它是"拖动照片钉松手"，22.3 起左键拖动退役，改由
   * 「右键 → 移动现有照片」触发。语义不变：**把坐标回传宿主**（嵌入时写主库）。
   */
  onPhotoMoved?: (photoId: string, lat: number, lng: number) => void;
  /** 未提交的输入（站点名等），由父组件的导航栈保存。 */
  textDrafts?: Record<string, string>;
  onTextDraftChange?: (key: string, value: string) => void;
  /** 一行临时提示（"已导入 3 张照片"）。 */
  toast?: string | null;
  /** 在线底图不可用时的提示（"已降级为离线底图"）。 */
  providerNotice?: string | null;
  /** 清空当前行程（父组件负责压历史，画布只负责确认）。 */
  onClear?: () => void;
  /** 给某个组设封面（`memberStopIds` 长度 >= 2）。 */
  onSetClusterCover?: (memberStopIds: readonly string[], photoId: string) => void;
}

/** 视口尺寸兜底：jsdom 里 `clientWidth` 恒为 0，没有它站点会全叠在 (0,0)。 */
const FALLBACK_SIZE = { width: 1280, height: 800 };

/** fit 时四周留白：顶部还有 chip、底部有 dock，不留会压住首末站。 */
const FIT_PADDING = 64;

export function CanvasEditor({
  draft,
  onPreview,
  onCommit,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onOpenList,
  onPlay,
  onBack,
  skippedCount,
  tone = 'dark',
  onAddPhotos,
  notice,
  scopeChoice = 'auto',
  onScopeChoiceChange,
  placingPhotoId = null,
  onPlacePhoto,
  onCancelPlacing,
  onOpenPhotoTray,
  onLocatePhoto,
  onFitAll,
  pendingPhotoCount = 0,
  highlightedPhotoId = null,
  backLabel = '← 返回',
  sourceSlot,
  drawerSlot,
  mapFactory,
  fitSignal = 0,
  onPlacePhotoAt,
  onPickPhotoAt,
  onPhotoMoved,
  textDrafts,
  onTextDraftChange,
  toast,
  providerNotice,
  onClear,
  onSetClusterCover,
}: CanvasEditorProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<EditorMapController | null>(null);
  /** 拖动/点击时要读"最新草稿"，但 effect 里拿到的是闭包快照 —— 用 ref 兜住。 */
  const draftRef = useRef(draft);
  draftRef.current = draft;

  /** 按下时的指针与"尖角相对指针"的偏移：拖动时不跳位。 */
  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    grabDx: number;
    grabDy: number;
    moved: boolean;
  } | null>(null);
  const previewRef = useRef<EditableJourney | null>(null);
  const dragStartRef = useRef<EditableJourney | null>(null);

  const [view, setView] = useState<MapView>(() => {
    const initial = fitView(placedPoints(draft), FALLBACK_SIZE, { padding: FIT_PADDING });
    return { ...initial.center, zoom: initial.zoom };
  });
  const [size, setSize] = useState(FALLBACK_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedClusterId, setSelectedClusterId] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  /** 在线底图是否已降级（true = 现在跑的是格网）。 */
  const [degraded, setDegraded] = useState(false);

  /**
   * 地图上的右键菜单（照片钉 / 合并气泡 / 轨迹线段）。
   *
   * 与 `useWorkbenchInteractions` 的"空白右键"分开：那个是"在这里新建"，
   * 这个是"对某个已有东西做什么"。两者共用同一块 `ContextMenu` 组件，
   * 所以视觉一致，但状态机不该混在一起（空白菜单的状态里没有 stopId）。
   */
  const [mapMenu, setMapMenu] = useState<
    | { kind: 'pin'; stopId: string | null; clusterId: string | null; at: { x: number; y: number } }
    | { kind: 'leg'; fromId: string; toId: string; at: { x: number; y: number } }
    | null
  >(null);
  /** 菜单的二级面板：选交通方式 / 改站名 / 改照片信息。 */
  const [mapPanel, setMapPanel] = useState<'transport' | 'rename' | 'meta' | null>(null);
  /** 「移动现有照片」：右键落点（null = 选择器关着）。 */
  const [moveTarget, setMoveTarget] = useState<{ lat: number; lng: number } | null>(null);
  /** 一行临时回执（"已移动到该位置"）：动作完成要有可见结果，不能静默。 */
  const [flash, setFlash] = useState<string | null>(null);
  /**
   * 照片信息输入中的半截文字（阶段 22.3）。
   *
   * 为什么同时写本地 state 与 `textDrafts`：`textDrafts` 是父组件导航栈里的
   * 跨层保存（关菜单、切抽屉都还在）；本地这一份保证**没传 textDrafts 的场合**
   * （组件单测）也能用。读取时本地优先。
   */
  const [metaDrafts, setMetaDrafts] = useState<Record<string, string>>({});
  /** 二次确认（清空 / 删站 / 拆组）。 */
  const [confirm, setConfirm] = useState<'clear' | 'removeStop' | 'removeNext' | 'split' | null>(null);
  /** 确认框要作用在哪个站（删除后一站时与 `mapMenu` 解耦）。 */
  const [confirmTarget, setConfirmTarget] = useState<string | null>(null);
  /** "查看这一段"的小浮层。 */
  const [legInfo, setLegInfo] = useState<{ fromId: string; toId: string } | null>(null);
  /** "在这段中间插入一站"：下一次左键点地图是插入，不是选站。 */
  const insertAfterRef = useRef<string | null>(null);
  const [insertHint, setInsertHint] = useState(false);

  const placingRef = useRef<string | null>(placingPhotoId);
  placingRef.current = placingPhotoId;
  const placePhotoRef = useRef(onPlacePhoto);
  placePhotoRef.current = onPlacePhoto;
  const onPhotoMovedRef = useRef(onPhotoMoved);
  onPhotoMovedRef.current = onPhotoMoved;
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  /* ── 交互（左右键、右键菜单、新建站表单） ─────────────────── */

  const interactions = useWorkbenchInteractions({
    draft,
    onCommit,
    onPlacePhotoAt: (photoId, lat, lng) => onPlacePhotoAt?.(photoId, lat, lng),
    onPickPhotoAt: (lat, lng) => onPickPhotoAt?.(lat, lng),
    onMovePhotoAt: (lat, lng) => setMoveTarget({ lat, lng }),
    textDrafts,
    onTextDraftChange,
  });
  const openMenuRef = useRef(interactions.openMenu);
  openMenuRef.current = interactions.openMenu;
  const closeMenuRef = useRef(interactions.closeMenu);
  closeMenuRef.current = interactions.closeMenu;

  /* ── 建图（只建一次） ─────────────────────────────────────── */
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // 初始视野必须用**真实视口**算：兜底 1280×800 在窄窗口里会把站点推到屏幕外
    const rect = host.getBoundingClientRect();
    const initial = fitView(
      placedPoints(draftRef.current),
      {
        width: Math.round(rect.width) || FALLBACK_SIZE.width,
        height: Math.round(rect.height) || FALLBACK_SIZE.height,
      },
      { padding: FIT_PADDING },
    );
    setView({ ...initial.center, zoom: initial.zoom });

    const factory = mapFactory ?? gridMapFactory;
    const controller = factory(host, {
      center: initial.center,
      zoom: initial.zoom,
      interactive: true,
      palette: tone,
      outline: true,
      onViewChange: (next) => setView(next),
      onProviderChange: (tiles) => {
        setDegraded(!tiles);
        // 换图后容器结构变了，标记要重排一次（这里改的是尺寸触发，不是视野）
        setSize((prev) => ({ ...prev }));
      },
    });
    controllerRef.current = controller;
    setMapReady(true);

    controller.onClick((lng, lat) => {
      // 左键点地图：**绝不新增站点**（阶段 22.1）。只有三种合法语义：
      // 插入站点（用户从线段右键显式进入）、补坐标、清选中。
      closeMenuRef.current();
      setMapMenu(null);

      const after = insertAfterRef.current;
      if (after) {
        insertAfterRef.current = null;
        setInsertHint(false);
        const result = insertStopAfter(draftRef.current, after, lat, lng);
        if (result.stopId) {
          setSelectedId(result.stopId);
          commitRef.current(result.draft);
        }
        return;
      }

      if (placingRef.current) {
        placePhotoRef.current?.(lat, lng);
        return;
      }
      setSelectedId(null);
      setSelectedClusterId(null);
    });

    controller.onContextMenu((lng, lat, at) => {
      setMapMenu(null);
      openMenuRef.current({ x: at.x, y: at.y, lat, lng });
    });

    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
    // 只建一次：`onCommit` 等用 ref 语义（上面的 draftRef）避免重建整张图
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* 补坐标态下 Esc 取消 / 右键菜单 Esc 关闭 */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      if (interactions.menu) {
        event.preventDefault();
        interactions.closeMenu();
        return;
      }
      if (!placingPhotoId) return;
      event.preventDefault();
      onCancelPlacing?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [placingPhotoId, onCancelPlacing, interactions]);

  /* ── 尺寸（窗口拉伸 / 手机旋转后标记要重算） ─────────────── */
  useEffect(() => {
    const measure = (): void => {
      const host = hostRef.current;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      const width = Math.round(rect.width) || host.clientWidth || FALLBACK_SIZE.width;
      const height = Math.round(rect.height) || host.clientHeight || FALLBACK_SIZE.height;
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    measure();
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(measure) : 0;
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (observer && hostRef.current) observer.observe(hostRef.current);
    window.addEventListener('resize', measure);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  /** 没有控制器时的兜底投影（首帧）；有控制器时一律问它。 */
  const fallbackProj = useMemo(
    () => analyticProjection(view, view.zoom, size.width, size.height),
    [view, size.width, size.height],
  );
  const toScreen = useCallback(
    (lng: number, lat: number): ScreenPoint => {
      const controller = controllerRef.current;
      if (controller) return controller.toScreen(lng, lat);
      // 首帧兜底：控制器在挂载 effect 里建，第一次渲染时还没有。
      // 用同一把尺子（解析投影）算，第二帧起就换成控制器，不会跳。
      return stopToScreen(lng, lat, fallbackProj);
    },
    [fallbackProj],
  );
  /** 客户端坐标 → WGS84。 */
  const fromClient = useCallback(
    (clientX: number, clientY: number) => {
      const controller = controllerRef.current;
      const rect = hostRef.current?.getBoundingClientRect();
      if (controller && rect) {
        return controller.fromScreen(clientX - rect.left, clientY - rect.top);
      }
      return screenToWgs84(fallbackProj, clientX, clientY);
    },
    [fallbackProj],
  );

  /* ── fit：只在调用方显式要求时（阶段 22.3） ────────────────
   *
   * 白名单（`FitReason`）：选来源 / 导入带坐标的照片 / 点"回到全程" /
   * 用户点"定位过去" / 首次挂载时草稿里已经有坐标。
   *
   * 被**删掉**的那条是 `[draft, size, mapReady]` 的被动 fit —— 它是"放一张照片
   * 视图就突然放大"的根因：草稿一变就想把视野装进去，把用户刚调好的镜头冲掉。
   * 嵌入版的晚到数据现在由宿主在 init 之后显式加一，不再依赖草稿监听。
   */
  const fitSeq = typeof fitSignal === 'number' ? fitSignal : fitSignal?.seq ?? 0;

  useEffect(() => {
    if (fitSeq <= 0) return;
    const controller = controllerRef.current;
    if (!controller) return;
    const points = placedPoints(draftRef.current);
    if (points.length === 0) return;
    controller.fit(points, { padding: FIT_PADDING, maxZoom: 16 });
  }, [fitSeq]);

  /* ── 拖动 / 点击 ─────────────────────────────────────────── */

  const beginDrag = useCallback(
    (stop: EditableStop, clientX: number, clientY: number): void => {
      const point = stopCoordinate(stop);
      const at = point ? toScreen(point.lng, point.lat) : { x: 0, y: 0 };
      const rect = hostRef.current?.getBoundingClientRect();
      // 尖角指着坐标点：抓手指的偏移要相对**尖角**，不是相对照片中心，
      // 否则按下去的瞬间钉子会跳一下（照片比尖角高，视觉上很明显）
      const grabDx = rect ? clientX - (rect.left + at.x) : 0;
      const grabDy = rect ? clientY - (rect.top + at.y) : 0;
      dragRef.current = {
        id: stop.id,
        startX: clientX,
        startY: clientY,
        grabDx,
        grabDy,
        moved: false,
      };
      dragStartRef.current = draftRef.current;
      previewRef.current = null;
    },
    [toScreen],
  );

  const handlePointerMove = useCallback(
    (clientX: number, clientY: number): void => {
      const drag = dragRef.current;
      if (!drag) return;
      if (!drag.moved) {
        if (!isDragGesture(clientX - drag.startX, clientY - drag.startY)) return;
        drag.moved = true;
      }
      const rect = hostRef.current?.getBoundingClientRect();
      if (!rect) return;
      const point = fromClient(
        clientX - drag.grabDx,
        clientY - drag.grabDy,
      );
      const next = applyStopMove(draftRef.current, drag.id, point.lat, point.lng);
      previewRef.current = next;
      onPreview(next);
    },
    [fromClient, onPreview],
  );

  const endDrag = useCallback((): void => {
    const drag = dragRef.current;
    dragRef.current = null;
    const previewed = previewRef.current;
    const start = dragStartRef.current;
    previewRef.current = null;
    dragStartRef.current = null;
    if (!drag?.moved) return;
    onCommit(previewed ?? draftRef.current, start ?? undefined);
  }, [onCommit]);

  /* ── 双尺度派生视图（阶段 21） ─────────────────────────────── */

  const scopeView = useMemo(() => clusterStops(draft), [draft]);
  const items = useMemo(() => visibleItems(scopeView, draft), [scopeView, draft]);
  const indexOfStop = useMemo(() => {
    const map = new Map<string, number>();
    draft.stops.forEach((stop, index) => map.set(stop.id, index));
    return map;
  }, [draft.stops]);

  const highlightedPhotoStopId = useMemo(() => {
    if (!highlightedPhotoId) return null;
    const hit = draft.stops.find((stop) =>
      stop.photos.some((photo) => photo.id === highlightedPhotoId),
    );
    return hit?.id ?? null;
  }, [highlightedPhotoId, draft.stops]);

  const selected = draft.stops.find((stop) => stop.id === selectedId) ?? null;
  const selectedCluster =
    scopeView.clusters.find((cluster) => cluster.id === selectedClusterId) ?? null;

  const anchorOf = (item: (typeof items)[number]): { lat: number; lng: number } | null => {
    if (item.kind === 'cluster') return item.cluster.center;
    return stopCoordinate(item.stop);
  };
  const transportOf = (item: (typeof items)[number]): TransportMode => {
    if (item.kind === 'cluster') {
      const last = item.cluster.members[item.cluster.members.length - 1];
      return last ? (last.transportToNext ?? 'drive') : 'drive';
    }
    // legacy 画布不表达"缺一段轨迹"：空位在这里按自驾显示
    return item.stop.transportToNext ?? 'drive';
  };
  const coverOfCluster = (cluster: ScopeCluster): string | null => {
    // 用户设过"该组封面"就用它；没有才回落到成员里第一张有图的
    const pinned = clusterCoverPhotoId(draft, cluster.id);
    if (pinned) {
      for (const member of cluster.members) {
        const hit = member.photos.find((photo) => photo.id === pinned);
        if (hit?.thumbnailDataUrl) return hit.thumbnailDataUrl;
      }
    }
    for (const member of cluster.members) {
      const hit = member.photos.find((photo) => photo.thumbnailDataUrl);
      if (hit) return hit.thumbnailDataUrl;
    }
    return null;
  };

  /* ── 地图右键：把菜单动作翻译成草稿操作 ─────────────────── */

  const menuStop =
    mapMenu?.kind === 'pin' && mapMenu.stopId
      ? (draft.stops.find((stop) => stop.id === mapMenu.stopId) ?? null)
      : null;
  const menuCluster =
    mapMenu?.kind === 'pin' && mapMenu.clusterId
      ? (scopeView.clusters.find((cluster) => cluster.id === mapMenu.clusterId) ?? null)
      : null;
  /** 菜单要操作的那张照片（单站取封面，组取组封面）。 */
  const menuPhotoId = (() => {
    if (menuCluster) {
      const pinned = clusterCoverPhotoId(draft, menuCluster.id);
      if (pinned) return pinned;
      for (const member of menuCluster.members) {
        const hit = member.photos.find((photo) => photo.thumbnailDataUrl);
        if (hit) return hit.id;
      }
      return null;
    }
    return menuStop ? (coverPhotoOf(menuStop)?.id ?? null) : null;
  })();
  /** 信息卡要显示的这张照片（标题 / 类型 / 缩略图都从它取）。 */
  const menuPhoto = menuPhotoId
    ? ((menuCluster?.members ?? (menuStop ? [menuStop] : []))
        .flatMap((member) => member.photos)
        .find((item) => item.id === menuPhotoId) ?? null)
    : null;
  const menuAnchor = menuCluster ? menuCluster.center : menuStop ? stopCoordinate(menuStop) : null;

  const closeMapMenu = useCallback((): void => {
    setMapMenu(null);
    setMapPanel(null);
  }, []);

  const setTransportFor = useCallback(
    (stopId: string | null, mode: TransportMode): void => {
      if (!stopId) return;
      onCommit(setTransport(draft, stopId, mode));
    },
    [draft, onCommit],
  );

  const handlePinAction = (id: string): void => {
    if (id === 'cancel') {
      closeMapMenu();
      return;
    }
    if (id === 'transport') {
      setMapPanel('transport');
      return;
    }
    if (id === 'rename') {
      setMapPanel('rename');
      return;
    }
    if (id === 'edit-meta') {
      if (menuPhotoId) openMetaPanel(menuPhotoId);
      return;
    }
    if (id === 'copy-coord') {
      if (menuAnchor && typeof navigator !== 'undefined') {
        void navigator.clipboard?.writeText(`${menuAnchor.lat}, ${menuAnchor.lng}`);
      }
      closeMapMenu();
      return;
    }
    if (id === 'set-cover') {
      if (menuCluster && menuPhotoId) {
        onSetClusterCover?.(
          menuCluster.members.map((member) => member.id),
          menuPhotoId,
        );
      }
      closeMapMenu();
      return;
    }
    if (id === 'split') {
      setConfirm('split');
      return;
    }
    if (id === 'remove') {
      setConfirm('removeStop');
    }
  };

  const handleLegAction = (id: string): void => {
    if (id === 'cancel') {
      closeMapMenu();
      return;
    }
    if (mapMenu?.kind !== 'leg') return;
    const { fromId, toId } = mapMenu;
    if (id === 'transport') {
      setMapPanel('transport');
      return;
    }
    if (id === 'insert') {
      insertAfterRef.current = fromId;
      setInsertHint(true);
      closeMapMenu();
      return;
    }
    if (id === 'inspect') {
      setLegInfo({ fromId, toId });
      closeMapMenu();
      return;
    }
    if (id === 'remove-next') {
      setConfirmTarget(toId);
      setConfirm('removeNext');
    }
  };

  const runConfirm = (): void => {
    if (confirm === 'clear') {
      onClear?.();
    } else if (confirm === 'removeStop' && menuStop) {
      onCommit(removeStop(draft, menuStop.id));
      setSelectedId(null);
    } else if (confirm === 'removeNext' && confirmTarget) {
      onCommit(removeStop(draft, confirmTarget));
      setLegInfo(null);
    } else if (confirm === 'split' && menuCluster) {
      // 手动组有 clusterId 可清；自动组只能给成员打"强制单站"
      onCommit(
        menuCluster.source === 'manual'
          ? splitCluster(draft, menuCluster.id)
          : markAsSingle(draft, menuCluster.members.map((member) => member.id)),
      );
      setSelectedClusterId(null);
    }
    setConfirm(null);
    setConfirmTarget(null);
    closeMapMenu();
  };

  const confirmCopy = confirm ? CONFIRM_COPY[confirm === 'clear' ? 'clear' : confirm === 'split' ? 'split' : 'removeStop'] : null;

  const tip = providerNotice ?? (degraded ? '在线底图不可用，已降级为离线底图' : null);

  /* 回执自动消失：3 秒够看见，又不留一条永远挂着的横幅 */
  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 3000);
    return () => window.clearTimeout(timer);
  }, [flash]);

  /* ── 照片信息（标题 / 类型）────────────────────────────────── */

  const metaKey = (photoId: string, field: 'title' | 'type'): string => `photo-${field}:${photoId}`;
  const metaValue = (photoId: string, field: 'title' | 'type', fallback: string): string =>
    metaDrafts[metaKey(photoId, field)] ?? textDrafts?.[metaKey(photoId, field)] ?? fallback;
  const setMetaValue = (photoId: string, field: 'title' | 'type', value: string): void => {
    setMetaDrafts((prev) => ({ ...prev, [metaKey(photoId, field)]: value }));
    onTextDraftChange?.(metaKey(photoId, field), value);
  };

  /** 打开信息编辑面板：把当前值种进草稿键（没种就会显示空输入框）。 */
  const openMetaPanel = (photoId: string): void => {
    const photo = draft.stops
      .flatMap((stop) => stop.photos)
      .find((item) => item.id === photoId);
    if (!photo) return;
    if (!(metaKey(photoId, 'title') in metaDrafts) && textDrafts?.[metaKey(photoId, 'title')] === undefined) {
      setMetaValue(photoId, 'title', photo.title ?? '');
    }
    if (!(metaKey(photoId, 'type') in metaDrafts) && textDrafts?.[metaKey(photoId, 'type')] === undefined) {
      setMetaValue(photoId, 'type', photo.photoType ?? '');
    }
    setMapPanel('meta');
  };

  /* ── 移动现有照片（阶段 22.3）─────────────────────────────── */

  const movePhoto = (photoId: string): void => {
    const target = moveTarget;
    if (!target) return;
    const next = moveExistingPhoto(draft, photoId, target.lat, target.lng);
    setMoveTarget(null);
    // 找不到这张 / 坐标没变：原样返回同一个对象，那就什么都不写（不留空历史）
    if (next === draft) {
      setFlash('这张照片已经在这个位置');
      return;
    }
    onCommit(next);
    onPhotoMovedRef.current?.(photoId, target.lat, target.lng);
    // 一次操作只压一条历史；不动视野（fit 白名单见文件头）
    setFlash('已把这张照片移动到该位置');
  };

  return (
    <div className="canvas-editor">
      <div className="canvas-stage">
        <div
          ref={hostRef}
          className="canvas-map"
          data-testid="canvas-map"
          data-size={`${size.width}x${size.height}`}
          data-map-kind={controllerRef.current?.kind ?? 'grid'}
          data-map-ready={mapReady ? 'true' : 'false'}
        />

        <svg className="canvas-lines" width={size.width} height={size.height} aria-hidden="true">
          {items.map((item, index) => {
            const next = items[index + 1];
            if (!next) return null;
            const a = anchorOf(item);
            const b = anchorOf(next);
            if (!a || !b) return null;
            const from = toScreen(a.lng, a.lat);
            const to = toScreen(b.lng, b.lat);
            const style = TRANSPORT_STYLE[transportOf(item)];
            const key = item.kind === 'cluster' ? item.cluster.id : item.stop.id;
            const fromId = item.kind === 'cluster'
              ? (item.cluster.members[item.cluster.members.length - 1]?.id ?? '')
              : item.stop.id;
            const toId = next.kind === 'cluster'
              ? (next.cluster.members[0]?.id ?? '')
              : next.stop.id;
            return (
              <g key={`${key}-leg`} data-testid="route-leg" data-from-id={fromId} data-to-id={toId} data-transport={transportOf(item)}>
                {/* 命中区：1.6px 的线用鼠标都点不中，手机更不可能。
                    透明粗线只负责接收事件，视觉上完全看不见。 */}
                <line
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke="transparent"
                  strokeWidth={18}
                  style={{ pointerEvents: 'stroke', cursor: 'context-menu' }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const host = hostRef.current?.getBoundingClientRect();
                    setSelectedId(null);
                    setSelectedClusterId(null);
                    setMapPanel(null);
                    setLegInfo(null);
                    setMapMenu({
                      kind: 'leg',
                      fromId,
                      toId,
                      at: {
                        x: event.clientX - (host?.left ?? 0),
                        y: event.clientY - (host?.top ?? 0),
                      },
                    });
                  }}
                />
                <line
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke={style.color}
                  strokeWidth={1.6}
                  strokeDasharray={style.dash.length > 0 ? style.dash.join(' ') : undefined}
                  opacity={0.85}
                  style={{ pointerEvents: 'none' }}
                />
              </g>
            );
          })}
        </svg>

        {items.map((item) => {
          if (item.kind === 'cluster') {
            const cluster = item.cluster;
            const screen = toScreen(cluster.center.lng, cluster.center.lat);
            const active = cluster.id === selectedClusterId;
            const cover = coverOfCluster(cluster);
            const first = cluster.members[0];
            return (
              <button
                key={cluster.id}
                type="button"
                data-testid="scope-bubble"
                data-cluster-id={cluster.id}
                className={`stop-marker scope-bubble${active ? ' stop-marker--active' : ''}`}
                style={{ left: screen.x, top: screen.y }}
                aria-label={`站点组 ${first?.name ?? ''} 等 ${cluster.members.length} 站，${cluster.photoCount} 张照片`}
                aria-pressed={active}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const host = hostRef.current?.getBoundingClientRect();
                  setMapPanel(null);
                  setLegInfo(null);
                  setSelectedClusterId(cluster.id);
                  setSelectedId(null);
                  setMapMenu({
                    kind: 'pin',
                    stopId: null,
                    clusterId: cluster.id,
                    at: {
                      x: event.clientX - (host?.left ?? 0),
                      y: event.clientY - (host?.top ?? 0),
                    },
                  });
                }}
                onPointerDown={(event) => {
                  // 气泡**不可拖**：合并组的成员还没有共同的新坐标。
                  event.stopPropagation();
                  setSelectedId(null);
                  setSelectedClusterId(cluster.id);
                }}
              >
                {cover ? (
                  <span className="stop-thumb">
                    <img src={cover} alt="" />
                    <span className="stop-thumb-index">{cluster.members.length}</span>
                  </span>
                ) : (
                  <span className="stop-index">{cluster.members.length}</span>
                )}
                <span className="scope-bubble-meta">
                  {cluster.members.length} 站 / {cluster.photoCount} 张
                </span>
              </button>
            );
          }

          const stop = item.stop;
          const point = stopCoordinate(stop);
          if (!point) return null;
          const screen = toScreen(point.lng, point.lat);
          const active = stop.id === selectedId;
          // 阶段 22.3：封面由草稿显式指定（`coverPhotoOf`），移动照片时顺手改它，
          // 这样"我刚移动的那张"立刻出现在钉子上。
          const coverPhoto = coverPhotoOf(stop);
          const highlighted = highlightedPhotoStopId === stop.id;
          const photos = stop.photos.length;
          /** 有图 = 照片钉（**不可拖**）；没图 = 普通站（可拖，只改站点坐标）。 */
          const isPhotoPin = coverPhoto !== null;
          return (
            <button
              key={stop.id}
              type="button"
              // `stop-pin` 负责布局（尖角朝下），`stop-marker` 是既有样式与测试的锚点
              className={`stop-marker stop-pin${isPhotoPin ? ' stop-pin--photo' : ''}${
                active ? ' stop-marker--active' : ''
              }${highlighted ? ' stop-marker--highlight' : ''}`}
              style={{ left: screen.x, top: screen.y }}
              // 地名只进 aria/title：用户要求"默认只显示图片，不显示名字"
              aria-label={`站点 ${stop.name}`}
              title={`${stop.name} · ${photos} 张照片 · ${formatCoord(point.lat, point.lng)}`}
              aria-pressed={active}
              onContextMenu={(event) => {
                event.preventDefault();
                event.stopPropagation();
                const host = hostRef.current?.getBoundingClientRect();
                setMapPanel(null);
                setLegInfo(null);
                setSelectedId(stop.id);
                setSelectedClusterId(null);
                setMapMenu({
                  kind: 'pin',
                  stopId: stop.id,
                  clusterId: null,
                  at: {
                    x: event.clientX - (host?.left ?? 0),
                    y: event.clientY - (host?.top ?? 0),
                  },
                });
              }}
              onPointerDown={(event) => {
                event.stopPropagation();
                setSelectedClusterId(null);
                setSelectedId(stop.id);
                // 阶段 22.3：**照片钉左键不再拖动**。
                // 原来的拖动在真机上一直在误伤（按住想看一眼 → 位置被挪了几米，
                // 还多一条历史）。移动改走「空白右键 → 移动现有照片」。
                if (isPhotoPin) return;
                try {
                  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
                } catch {
                  // jsdom 没有指针捕获：拖动逻辑不依赖它
                }
                beginDrag(stop, event.clientX, event.clientY);
              }}
              onPointerMove={(event) => {
                if (dragRef.current?.id !== stop.id) return;
                handlePointerMove(event.clientX, event.clientY);
              }}
              onPointerUp={(event) => {
                event.stopPropagation();
                endDrag();
              }}
              onPointerCancel={endDrag}
            >
              {coverPhoto ? (
                <span className="stop-thumb">
                  <img src={coverPhoto.thumbnailDataUrl} alt="" draggable={false} />
                  <span className="stop-thumb-index">{(indexOfStop.get(stop.id) ?? 0) + 1}</span>
                </span>
              ) : (
                <span className="stop-index">{(indexOfStop.get(stop.id) ?? 0) + 1}</span>
              )}
              <span className="stop-pin-tip" aria-hidden="true" />
            </button>
          );
        })}

        {/* 空态：地图是空的，用户不知道该点哪里。给"加照片"和"右键放站"两条明确的路。 */}
        {draft.stops.length === 0 && (
          <div className="canvas-empty">
            <p className="canvas-empty-title">这张旅程还是空的</p>
            <p>
              先导入照片，按拍摄时间自动排成轨迹；也可以在地图上<b>右键</b>手动放一个站。
            </p>
            {onAddPhotos && (
              <button
                type="button"
                className="btn btn-primary"
                onClick={onAddPhotos}
                data-action="add-photos"
              >
                选择照片
              </button>
            )}
          </div>
        )}

        {/* 空白处右键：新建（三个入口都走同一块菜单组件） */}
        <ContextMenu
          open={interactions.menu !== null}
          at={interactions.menu ? interactions.menu.point : null}
          items={blankMenuItems({
            hasPhotos: draft.stops.some((stop) => stop.photos.length > 0),
            hasPlacedPhotos: items.some(
              (item) => item.kind === 'stop' && item.stop.photos.length > 0,
            ),
          })}
          onPick={(id) => interactions.choose(id as ContextAction)}
          onClose={interactions.closeMenu}
          panel={
            interactions.menu?.mode === 'stop-form' ? (
              <div className="ctx-form">
                <label className="ctx-panel-title" htmlFor="context-stop-name">
                  新站点名字
                </label>
                <input
                  id="context-stop-name"
                  className="fl-input"
                  value={interactions.newStopName}
                  placeholder="第 N 站"
                  onChange={(event) => interactions.setNewStopName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') interactions.confirmNewStop();
                  }}
                />
                <div className="ctx-form-actions">
                  <button type="button" className="btn btn-ghost" data-action="cancel-stop" onClick={interactions.closeMenu}>
                    取消
                  </button>
                  <button type="button" className="btn btn-primary" data-action="confirm-stop" onClick={interactions.confirmNewStop}>
                    添加
                  </button>
                </div>
              </div>
            ) : interactions.menu?.mode === 'photo-list' ? (
              <div className="ctx-form">
                {interactions.unplacedPhotos.length === 0 ? (
                  <p className="fl-empty">没有待定位的照片</p>
                ) : (
                  <ul className="ctx-thumbs" data-scroll-region="context-photos">
                    {interactions.unplacedPhotos.map((photo) => (
                      <li key={photo.id}>
                        <button
                          type="button"
                          className="ctx-thumb"
                          data-context-photo={photo.id}
                          title={photo.name}
                          aria-label={`把 ${photo.name} 放到这里`}
                          onClick={() => interactions.pickPhoto(photo.id)}
                        >
                          {photo.thumbnailDataUrl ? <img src={photo.thumbnailDataUrl} alt="" /> : null}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <button type="button" className="btn btn-ghost" data-action="cancel-photo" onClick={interactions.closeMenu}>
                  取消
                </button>
              </div>
            ) : null
          }
        />

      </div>

      {/* 浮层：整层 pointer-events: none，只有具体的块接收事件 */}
      <div className="fl-layer">
        <div className="canvas-topbar">
          <FloatingChip onClick={onBack} testId="workspace-back">
            {backLabel}
          </FloatingChip>
          {sourceSlot}
          <FloatingChip tone="plain" testId="scope-reason">
            {scopeView.reason}
          </FloatingChip>
          {notice ? (
            <FloatingChip tone="warn" testId="workspace-notice">
              {notice}
            </FloatingChip>
          ) : null}
          {tip ? (
            <FloatingChip tone="warn" testId="provider-notice">
              {tip}
            </FloatingChip>
          ) : null}
          {skippedCount > 0 ? (
            <FloatingChip tone="plain" testId="skipped-hint">
              {skippedCount} 张照片没有坐标，播放时会跳过
            </FloatingChip>
          ) : null}
        </div>

        {insertHint ? (
          <FloatingChip
            tone="accent"
            testId="insert-hint"
            style={{ position: 'absolute', left: '50%', top: '12px', transform: 'translateX(-50%)' }}
          >
            点地图在这一段中间放一个站 · Esc 取消
          </FloatingChip>
        ) : null}

        {/* 补坐标：不跳页面，就在这张地图上点一下 */}
        {placingPhotoId ? (
          <FloatingChip
            tone="accent"
            testId="placing-hint"
            style={{ position: 'absolute', left: '50%', top: '12px', transform: 'translateX(-50%)' }}
          >
            点地图给这张照片定位置 · Esc 取消
            <button
              type="button"
              className="fl-inline-btn"
              data-action="cancel-placing"
              onClick={() => onCancelPlacing?.()}
            >
              取消
            </button>
          </FloatingChip>
        ) : null}

        {/* 左下角：三个纯图标胶囊（撤销 / 重做 / 清空）。
            图标比文字省一半宽度，手机上尤其明显；语义靠 title + aria-label。 */}
        <FloatingActionDock corner="bottom-left">
          <button
            type="button"
            className="dock-icon"
            onClick={onUndo}
            disabled={!canUndo}
            data-action="undo"
            title="撤销"
            aria-label="撤销"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18">
              <path
                d="M9 14 4 9l5-5M4 9h9a6 6 0 0 1 0 12h-3"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className="dock-icon"
            onClick={onRedo}
            disabled={!canRedo}
            data-action="redo"
            title="重做"
            aria-label="重做"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18">
              <path
                d="m15 14 5-5-5-5M20 9h-9a6 6 0 0 0 0 12h3"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          {onFitAll && (
            <button
              type="button"
              className="dock-icon"
              onClick={onFitAll}
              data-action="fit-all"
              title="回到全程（把视野装进所有站点）"
              aria-label="回到全程"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18">
                <path
                  d="M4 9V5a1 1 0 0 1 1-1h4M20 9V5a1 1 0 0 0-1-1h-4M4 15v4a1 1 0 0 0 1 1h4M20 15v4a1 1 0 0 1-1 1h-4"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
          {onClear && (
            <button
              type="button"
              className="dock-icon dock-icon--danger"              onClick={() => {
                setConfirm('clear');
                setConfirmTarget(null);
                closeMapMenu();
              }}
              data-action="clear"
              title="清空当前行程"
              aria-label="清空当前行程"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18">
                <path
                  d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13M10 11v6M14 11v6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          )}
        </FloatingActionDock>

        <FloatingActionDock corner="bottom-right">
          {onScopeChoiceChange && (
            <ChipTab
              ariaLabel="视图尺度"
              value={scopeChoice}
              onChange={onScopeChoiceChange}
              dataAttr="data-scope-choice"
              options={[
                { value: 'auto', label: '自动' },
                { value: 'macro', label: '宏观' },
                { value: 'micro', label: '微观' },
              ]}
            />
          )}
          {onOpenPhotoTray && (
            <button
              type="button"
              className="btn"
              onClick={onOpenPhotoTray}
              data-action="photo-tray"
            >
              照片
              {pendingPhotoCount > 0 ? (
                <span className="dock-badge">{pendingPhotoCount}</span>
              ) : null}
            </button>
          )}
          <button type="button" className="btn" onClick={onOpenList} data-view-switch="list">
            文字版
          </button>
          <button type="button" className="btn btn-primary" onClick={onPlay} data-action="play">
            播放
          </button>
        </FloatingActionDock>

        {toast ? (
          <FloatingChip
            tone="accent"
            testId="workbench-toast"
            style={{
              position: 'absolute',
              left: '50%',
              bottom: '64px',
              transform: 'translateX(-50%)',
            }}
          >
            {toast}
          </FloatingChip>
        ) : null}

        {/* 画布自己的短回执（"已把这张照片移动到该位置"）：
            父组件的 toast 由父组件管，画布内部的动作用这一条，避免两套文案打架 */}
        {flash ? (
          <FloatingChip
            tone="accent"
            testId="canvas-flash"
            style={{
              position: 'absolute',
              left: '50%',
              bottom: toast ? '104px' : '64px',
              transform: 'translateX(-50%)',
            }}
          >
            {flash}
          </FloatingChip>
        ) : null}

        {selectedCluster && (
          <FloatingPanel anchor="top-right" width={300} title="站点组" testId="cluster-inspector">
            <p className="fl-meta">
              {selectedCluster.members.length} 站 / {selectedCluster.photoCount} 张照片
            </p>
            <p className="fl-meta fl-muted">
              {selectedCluster.members.map((member) => member.name).join(' · ')}
            </p>
            <button
              type="button"
              className="btn btn-ghost"
              data-action="split-cluster"
              onClick={() => {
                // 手动组有 clusterId 可清；自动组没有，只能给成员打"强制单站"标记。
                // 两条路都必须留下 `scopeHint: 'micro'`，否则下一帧又会被自动合并回去。
                onCommit(
                  selectedCluster.source === 'manual'
                    ? splitCluster(draft, selectedCluster.id)
                    : markAsSingle(
                        draft,
                        selectedCluster.members.map((member) => member.id),
                      ),
                );
                setSelectedClusterId(null);
              }}
            >
              拆开这一组
            </button>
          </FloatingPanel>
        )}

        {selected && (
          <FloatingPanel anchor="top-right" width={300} title={selected.name} testId="stop-inspector">
            <p className="fl-meta fl-muted">
              {selected.photos.length} 张照片 ·{' '}
              {formatCoord(stopCoordinate(selected)?.lat, stopCoordinate(selected)?.lng)}
            </p>
            <label className="editor-transport">
              <span>到下一站</span>
              <select
                className="transport-select"
                aria-label="选中站点的交通方式"
                value={selected.transportToNext ?? ''}
                onChange={(event) =>
                  onCommit(setTransport(draft, selected.id, event.target.value as TransportMode))
                }
              >
                {TRANSPORT_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {TRANSPORT_STYLE[mode].label}
                  </option>
                ))}
              </select>
            </label>
            <div className="fl-row">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={selected.manualLat === undefined}
                onClick={() => onCommit(resetStopLocation(draft, selected.id))}
              >
                恢复自动位置
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  onCommit(removeStop(draft, selected.id));
                  setSelectedId(null);
                }}
              >
                删除这一站
              </button>
            </div>
          </FloatingPanel>
        )}

        {/* 地图上的右键菜单：照片钉 / 气泡 / 线段共用一块组件 */}
        <ContextMenu
          open={mapMenu !== null}
          at={mapMenu ? mapMenu.at : null}
          testId={mapMenu?.kind === 'leg' ? 'leg-menu' : 'pin-menu'}
          header={
            mapMenu?.kind === 'pin' ? (
              <div className="ctx-photo">
                <span className="ctx-header-thumb">
                  {menuPhoto?.thumbnailDataUrl ? <img src={menuPhoto.thumbnailDataUrl} alt="" /> : null}
                </span>
                <span className="ctx-header-body">
                  <span className="ctx-header-title">
                    {menuCluster
                      ? `站点组 · ${menuCluster.members.length} 站 / ${menuCluster.photoCount} 张`
                      : (menuPhoto?.title?.trim() || menuStop?.name || '站点')}
                  </span>
                  {/* 用户起过标题时，站点名退到第二行 —— 两个信息都在，主次分明 */}
                  {!menuCluster && menuPhoto?.title && menuStop ? (
                    <span className="ctx-header-meta">{menuStop.name}</span>
                  ) : null}
                  {menuPhoto?.photoType ? (
                    <span className="ctx-header-tag">{menuPhoto.photoType}</span>
                  ) : null}
                  {menuCluster ? (
                    <span className="ctx-header-meta">
                      {menuCluster.members.map((member) => member.name).join(' · ')}
                    </span>
                  ) : null}
                  <span className="ctx-header-coord">
                    📍 {formatCoord(menuAnchor?.lat, menuAnchor?.lng)}
                  </span>
                </span>
                {menuPhotoId ? (
                  <button
                    type="button"
                    className="ctx-header-edit"
                    data-action="edit-photo-meta"
                    aria-label="编辑照片信息"
                    title="编辑照片信息（标题 / 类型）"
                    onClick={() => openMetaPanel(menuPhotoId)}
                  >
                    <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                      <path
                        d="M4 20h4l10-10a2.8 2.8 0 0 0-4-4L4 16v4Z"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                ) : null}
              </div>
            ) : mapMenu?.kind === 'leg' ? (
              <div className="ctx-header-body">
                <span className="ctx-header-title">
                  {(draft.stops.find((stop) => stop.id === mapMenu.fromId)?.name ?? '出发站')} →{' '}
                  {(draft.stops.find((stop) => stop.id === mapMenu.toId)?.name ?? '到达站')}
                </span>
                <span className="ctx-header-coord">
                  {legDistanceLabel(draft, mapMenu.fromId, mapMenu.toId)}
                </span>
              </div>
            ) : undefined
          }
          items={
            mapPanel
              ? []
              : mapMenu?.kind === 'leg'
                ? legMenuItems()
                : mapMenu?.kind === 'pin'
                  ? pinMenuItems({
                      isGroup: menuCluster !== null,
                      memberCount: menuCluster?.members.length ?? 0,
                      hasCoordinate: menuAnchor !== null,
                    })
                  : []
          }
          onPick={mapMenu?.kind === 'leg' ? handleLegAction : handlePinAction}
          onClose={closeMapMenu}
          panel={
            mapPanel === 'transport' ? (
              <div>
                <p className="ctx-panel-title">改下一段交通方式</p>
                {TRANSPORT_MODES.map((mode) => {
                  const current = mapMenu?.kind === 'leg' ? null : menuStop?.transportToNext;
                  return (
                    <button
                      key={mode}
                      type="button"
                      className={`ctx-panel-option${current === mode ? ' is-active' : ''}`}
                      data-transport-option={mode}
                      onClick={() => {
                        const targetId =
                          mapMenu?.kind === 'leg'
                            ? mapMenu.fromId
                            : (mapMenu?.kind === 'pin' ? (menuStop?.id ?? null) : null);
                        setTransportFor(targetId, mode);
                        closeMapMenu();
                      }}
                    >
                      {TRANSPORT_STYLE[mode].label}
                    </button>
                  );
                })}
                <button type="button" className="btn btn-ghost" onClick={() => setMapPanel(null)}>
                  返回
                </button>
              </div>
            ) : mapPanel === 'rename' && menuStop ? (
              <div className="ctx-form">
                <label className="ctx-panel-title" htmlFor="pin-rename">
                  站点名
                </label>
                <input
                  id="pin-rename"
                  className="fl-input"
                  value={textDrafts?.[`pin-rename:${menuStop.id}`] ?? menuStop.name}
                  onChange={(event) =>
                    onTextDraftChange?.(`pin-rename:${menuStop.id}`, event.target.value)
                  }
                />
                <div className="ctx-form-actions">
                  <button type="button" className="btn btn-ghost" onClick={() => setMapPanel(null)}>
                    取消
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    data-action="confirm-rename"
                    onClick={() => {
                      const typed = textDrafts?.[`pin-rename:${menuStop.id}`];
                      if (typeof typed === 'string' && typed.trim().length > 0) {
                        onCommit(renameStop(draft, menuStop.id, typed));
                        onTextDraftChange?.(`pin-rename:${menuStop.id}`, '');
                      }
                      closeMapMenu();
                    }}
                  >
                    保存
                  </button>
                </div>
              </div>
            ) : mapPanel === 'meta' && menuPhotoId ? (
              /* 阶段 22.3：照片信息编辑（22.2 只做了字段与显示，没有入口）。
                 只有「保存」才写回草稿；关掉菜单再打开，半截输入还在。 */
              <div className="ctx-meta-form">
                <label className="ctx-meta-label" htmlFor="photo-meta-title">
                  标题
                  <input
                    id="photo-meta-title"
                    className="fl-input"
                    data-testid="photo-meta-title"
                    placeholder={menuStop?.name ?? '给这张照片起个名字'}
                    value={metaValue(menuPhotoId, 'title', '')}
                    onChange={(event) => setMetaValue(menuPhotoId, 'title', event.target.value)}
                  />
                </label>
                <label className="ctx-meta-label" htmlFor="photo-meta-type">
                  类型
                  <input
                    id="photo-meta-type"
                    className="fl-input"
                    data-testid="photo-meta-type"
                    placeholder="门票 / 住宿 / 美食…"
                    value={metaValue(menuPhotoId, 'type', '')}
                    onChange={(event) => setMetaValue(menuPhotoId, 'type', event.target.value)}
                  />
                </label>
                <div className="ctx-form-actions">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    data-action="cancel-photo-meta"
                    onClick={() => setMapPanel(null)}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    data-action="save-photo-meta"
                    onClick={() => {
                      onCommit(
                        setPhotoMeta(draft, menuPhotoId, {
                          title: metaValue(menuPhotoId, 'title', ''),
                          photoType: metaValue(menuPhotoId, 'type', ''),
                        }),
                      );
                      setMapPanel(null);
                    }}
                  >
                    保存
                  </button>
                </div>
              </div>
            ) : null
          }
        />

        {/* 「移动现有照片」选择器（阶段 22.3）：浮层，不卸载地图、不改视野 */}
        <PhotoMovePicker
          open={moveTarget !== null}
          target={moveTarget}
          draft={draft}
          query={textDrafts?.['move-photo-query'] ?? ''}
          onQueryChange={(next) => onTextDraftChange?.('move-photo-query', next)}
          onPick={movePhoto}
          onLocate={(photoId) => {
            // 未定位的照片不能"移动"，但可以顺手进入补坐标态 —— 比什么都不发生好
            setMoveTarget(null);
            onLocatePhoto?.(photoId);
          }}
          onClose={() => setMoveTarget(null)}
        />

        {/* 二次确认：清空 / 删站 / 拆组都从这里走 */}
        {confirm && confirmCopy ? (
          <div className="confirm-layer" role="dialog" aria-modal="true">
            <div className="confirm-card" data-testid="confirm-card">
              <p className="confirm-title">{confirmCopy.title}</p>
              <p className="confirm-body">{confirmCopy.body}</p>
              <div className="confirm-actions">
                <button
                  type="button"
                  className="btn btn-ghost"
                  data-action="confirm-cancel"
                  onClick={() => {
                    setConfirm(null);
                    setConfirmTarget(null);
                  }}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  data-action="confirm-ok"
                  onClick={runConfirm}
                >
                  {confirmCopy.confirm}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* 查看这一段 */}
        {legInfo ? (
          <FloatingPanel anchor="top-right" width={280} title="这一段" testId="leg-info">
            <p className="fl-meta">
              {(draft.stops.find((stop) => stop.id === legInfo.fromId)?.name ?? '出发站')} →{' '}
              {(draft.stops.find((stop) => stop.id === legInfo.toId)?.name ?? '到达站')}
            </p>
            <p className="fl-meta fl-muted">{legDistanceLabel(draft, legInfo.fromId, legInfo.toId)}</p>
            <p className="fl-meta fl-muted">
              当前：{TRANSPORT_STYLE[draft.stops.find((stop) => stop.id === legInfo.fromId)?.transportToNext ?? 'drive'].label}
            </p>
            <div className="fl-row">
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setMapMenu({ kind: 'leg', ...legInfo, at: { x: 40, y: 40 } });
                  setMapPanel('transport');
                  setLegInfo(null);
                }}
              >
                改交通方式
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setLegInfo(null)}>
                关闭
              </button>
            </div>
          </FloatingPanel>
        ) : null}

        {drawerSlot}
      </div>
    </div>
  );
}

/** 一段线的距离文案；任一端没有坐标就说"未定位"，不编造。 */
function legDistanceLabel(draft: EditableJourney, fromId: string, toId: string): string {
  const from = draft.stops.find((stop) => stop.id === fromId);
  const to = draft.stops.find((stop) => stop.id === toId);
  const a = from ? stopCoordinate(from) : null;
  const b = to ? stopCoordinate(to) : null;
  if (!a || !b) return '未定位 · 无法估算距离';
  const meters = haversine(a.lat, a.lng, b.lat, b.lng);
  if (meters >= 1000) return `约 ${(meters / 1000).toFixed(1)} km`;
  return `约 ${Math.round(meters)} m`;
}

/** 取有坐标的站点，交给 `fitStops` 算视野。 */
function placedPoints(draft: EditableJourney): Array<{ lng: number; lat: number }> {
  const points: Array<{ lng: number; lat: number }> = [];
  for (const stop of draft.stops) {
    const point = stopCoordinate(stop);
    if (point) points.push(point);
  }
  return points;
}
