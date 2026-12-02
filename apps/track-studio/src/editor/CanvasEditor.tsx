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
  removeStop,
  resetStopLocation,
  setPhotoLocation,
  setTransport,
  stopCoordinate,
  type EditableJourney,
  type EditableStop,
} from '../core/editorModel';
import { fitView, screenToWgs84, stopToScreen } from './canvasGeometry';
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
import { formatCoord, isDragGesture } from './workbenchCommands';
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
  /** 递增即"回到全程"：选来源、导入照片、点按钮都加一。 */
  fitSignal?: number;
  /** 右键菜单"添加照片站点 / 在此处补坐标"的落点回调。 */
  onPlacePhotoAt?: (photoId: string, lat: number, lng: number) => void;
  onPickPhotoAt?: (lat: number, lng: number) => void;
  /** 拖动照片钉之后：把这张照片的新坐标通知出去（嵌入时回传主应用）。 */
  onPhotoMoved?: (photoId: string, lat: number, lng: number) => void;
  /** 未提交的输入（站点名等），由父组件的导航栈保存。 */
  textDrafts?: Record<string, string>;
  onTextDraftChange?: (key: string, value: string) => void;
  /** 一行临时提示（"已导入 3 张照片"）。 */
  toast?: string | null;
  /** 在线底图不可用时的提示（"已降级为离线底图"）。 */
  providerNotice?: string | null;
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
}: CanvasEditorProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<EditorMapController | null>(null);
  /** 拖动/点击时要读"最新草稿"，但 effect 里拿到的是闭包快照 —— 用 ref 兜住。 */
  const draftRef = useRef(draft);
  draftRef.current = draft;

  /** 按下时的指针与"尖角相对指针"的偏移：拖动时不跳位。 */
  const dragRef = useRef<{
    id: string;
    photoId: string | null;
    startX: number;
    startY: number;
    grabDx: number;
    grabDy: number;
    moved: boolean;
  } | null>(null);
  const previewRef = useRef<EditableJourney | null>(null);
  const dragStartRef = useRef<EditableJourney | null>(null);
  const lastPointRef = useRef<{ lat: number; lng: number } | null>(null);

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

  const fittedRef = useRef(false);
  const placingRef = useRef<string | null>(placingPhotoId);
  placingRef.current = placingPhotoId;
  const placePhotoRef = useRef(onPlacePhoto);
  placePhotoRef.current = onPlacePhoto;
  const onPhotoMovedRef = useRef(onPhotoMoved);
  onPhotoMovedRef.current = onPhotoMoved;

  /* ── 交互（左右键、右键菜单、新建站表单） ─────────────────── */

  const interactions = useWorkbenchInteractions({
    draft,
    onCommit,
    onPlacePhotoAt: (photoId, lat, lng) => onPlacePhotoAt?.(photoId, lat, lng),
    onPickPhotoAt: (lat, lng) => onPickPhotoAt?.(lat, lng),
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
    if (placedPoints(draftRef.current).length > 0) fittedRef.current = true;

    controller.onClick((lng, lat) => {
      // 左键点地图：**绝不新增站点**（阶段 22.1）。只做两件事：
      // 补坐标态下落点，或清掉选中。
      closeMenuRef.current();
      if (placingRef.current) {
        placePhotoRef.current?.(lat, lng);
        return;
      }
      setSelectedId(null);
      setSelectedClusterId(null);
    });

    controller.onContextMenu((lng, lat, at) => {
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

  /* ── fit：选来源 / 导入照片 / 点"回到全程" ───────────────── */
  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    const points = placedPoints(draftRef.current);
    if (points.length === 0) return;
    controller.fit(points, { padding: FIT_PADDING, maxZoom: 16 });
    fittedRef.current = true;
  }, [fitSignal]);

  /**
   * 数据后到时补一次 fit（只做一次）。
   *
   * 嵌入版的时序是"组件先挂载（草稿空）→ 几百毫秒后照片才通过桥进来"。
   * 不补这一步，站点会落在屏幕外（用户看到的是"一片空白地图"）。
   * `size` 只作为"测量完成"的触发信号，真正的视口尺寸由控制器自己量。
   */
  useEffect(() => {
    if (fittedRef.current) return;
    const controller = controllerRef.current;
    if (!controller) return;
    const points = placedPoints(draftRef.current);
    if (points.length === 0) return;
    controller.fit(points, { padding: FIT_PADDING, maxZoom: 16 });
    fittedRef.current = true;
  }, [draft, size, mapReady]);

  /* ── 拖动 / 点击 ─────────────────────────────────────────── */

  const beginDrag = useCallback(
    (stop: EditableStop, photoId: string | null, clientX: number, clientY: number): void => {
      const point = stopCoordinate(stop);
      const at = point ? toScreen(point.lng, point.lat) : { x: 0, y: 0 };
      const rect = hostRef.current?.getBoundingClientRect();
      // 尖角指着坐标点：抓手指的偏移要相对**尖角**，不是相对照片中心，
      // 否则按下去的瞬间钉子会跳一下（照片比尖角高，视觉上很明显）
      const grabDx = rect ? clientX - (rect.left + at.x) : 0;
      const grabDy = rect ? clientY - (rect.top + at.y) : 0;
      dragRef.current = {
        id: stop.id,
        photoId,
        startX: clientX,
        startY: clientY,
        grabDx,
        grabDy,
        moved: false,
      };
      dragStartRef.current = draftRef.current;
      previewRef.current = null;
      lastPointRef.current = null;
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
      lastPointRef.current = point;
      let next = applyStopMove(draftRef.current, drag.id, point.lat, point.lng);
      if (drag.photoId) {
        // 拖动的是"照片钉"：站点落点与照片自身坐标一起写。
        // 只写站点的话，主应用照片库里的坐标不会变（用户会以为白拖了）。
        next = setPhotoLocation(next, drag.photoId, point.lat, point.lng);
      }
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
    const point = lastPointRef.current;
    previewRef.current = null;
    dragStartRef.current = null;
    lastPointRef.current = null;
    if (!drag?.moved) return;
    onCommit(previewed ?? draftRef.current, start ?? undefined);
    if (drag.photoId && point) onPhotoMovedRef.current?.(drag.photoId, point.lat, point.lng);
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
      return last ? last.transportToNext : 'drive';
    }
    return item.stop.transportToNext;
  };
  const coverOfCluster = (cluster: ScopeCluster): string | null => {
    for (const member of cluster.members) {
      const hit = member.photos.find((photo) => photo.thumbnailDataUrl);
      if (hit) return hit.thumbnailDataUrl;
    }
    return null;
  };

  const tip = providerNotice ?? (degraded ? '在线底图不可用，已降级为离线底图' : null);

  return (
    <div className="canvas-editor">
      <div className="canvas-stage">
        <div
          ref={hostRef}
          className="canvas-map"
          data-testid="canvas-map"
          data-size={`${size.width}x${size.height}`}
          data-map-kind={controllerRef.current?.kind ?? 'grid'}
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
            return (
              <line
                key={`${key}-line`}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                stroke={style.color}
                strokeWidth={1.6}
                strokeDasharray={style.dash.length > 0 ? style.dash.join(' ') : undefined}
                opacity={0.85}
              />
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
          const coverPhoto = stop.photos.find((photo) => photo.thumbnailDataUrl) ?? null;
          const highlighted = highlightedPhotoStopId === stop.id;
          const photos = stop.photos.length;
          return (
            <button
              key={stop.id}
              type="button"
              // `stop-pin` 负责布局（尖角朝下），`stop-marker` 是既有样式与测试的锚点
              className={`stop-marker stop-pin${active ? ' stop-marker--active' : ''}${
                highlighted ? ' stop-marker--highlight' : ''
              }`}
              style={{ left: screen.x, top: screen.y }}
              // 地名只进 aria/title：用户要求"默认只显示图片，不显示名字"
              aria-label={`站点 ${stop.name}`}
              title={`${stop.name} · ${photos} 张照片 · ${formatCoord(point.lat, point.lng)}`}
              aria-pressed={active}
              onPointerDown={(event) => {
                event.stopPropagation();
                try {
                  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
                } catch {
                  // jsdom 没有指针捕获：拖动逻辑不依赖它
                }
                beginDrag(stop, coverPhoto?.id ?? null, event.clientX, event.clientY);
                setSelectedClusterId(null);
                setSelectedId(stop.id);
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

        {/* 右键菜单：贴着指针弹，Esc / 点空白关闭 */}
        {interactions.menu && (
          <div
            className="context-menu"
            data-testid="context-menu"
            style={{
              left: Math.max(8, interactions.menu.point.x),
              top: Math.max(8, interactions.menu.point.y),
            }}
            role="menu"
          >
            {interactions.menu.mode === 'root' && (
              <ul className="context-menu-list">
                {[
                  { id: 'add-stop' as const, label: '添加普通站点', hint: '在这个位置放一个新站' },
                  { id: 'add-photo-stop' as const, label: '添加照片站点', hint: '把一张待定位的照片放到这里' },
                  { id: 'locate-photo' as const, label: '在此处补坐标', hint: '先从照片托盘挑一张' },
                  { id: 'cancel' as const, label: '取消', hint: '' },
                ].map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="context-menu-item"
                      role="menuitem"
                      data-context-action={item.id}
                      onClick={() => interactions.choose(item.id)}
                    >
                      <span className="context-menu-label">{item.label}</span>
                      {item.hint ? <span className="context-menu-hint">{item.hint}</span> : null}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {interactions.menu.mode === 'stop-form' && (
              <div className="context-menu-form">
                <label className="context-menu-label" htmlFor="context-stop-name">
                  新站点名字
                </label>
                <input
                  id="context-stop-name"
                  className="fl-input"
                  // 受控在 navigation 的 textDrafts 里：关掉菜单再打开，半截名字还在
                  value={interactions.newStopName}
                  placeholder="第 N 站"
                  onChange={(event) => interactions.setNewStopName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') interactions.confirmNewStop();
                  }}
                />
                <div className="context-menu-actions">
                  <button
                    type="button"
                    className="btn btn-ghost"
                    data-action="cancel-stop"
                    onClick={interactions.closeMenu}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    data-action="confirm-stop"
                    onClick={interactions.confirmNewStop}
                  >
                    添加
                  </button>
                </div>
              </div>
            )}

            {interactions.menu.mode === 'photo-list' && (
              <div className="context-menu-photos">
                {interactions.unplacedPhotos.length === 0 ? (
                  <p className="fl-empty">没有待定位的照片</p>
                ) : (
                  <ul className="context-menu-thumbs">
                    {interactions.unplacedPhotos.map((photo) => (
                      <li key={photo.id}>
                        <button
                          type="button"
                          className="context-menu-thumb"
                          data-context-photo={photo.id}
                          title={photo.name}
                          aria-label={`把 ${photo.name} 放到这里`}
                          onClick={() => interactions.pickPhoto(photo.id)}
                        >
                          {photo.thumbnailDataUrl ? (
                            <img src={photo.thumbnailDataUrl} alt="" />
                          ) : (
                            <span className="photo-tile-blank" aria-hidden="true" />
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <button
                  type="button"
                  className="btn btn-ghost"
                  data-action="cancel-photo"
                  onClick={interactions.closeMenu}
                >
                  取消
                </button>
              </div>
            )}
          </div>
        )}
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

        <FloatingActionDock corner="bottom-left">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onUndo}
            disabled={!canUndo}
            data-action="undo"
          >
            撤销
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onRedo}
            disabled={!canRedo}
            data-action="redo"
          >
            重做
          </button>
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
                value={selected.transportToNext}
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

        {drawerSlot}
      </div>
    </div>
  );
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
