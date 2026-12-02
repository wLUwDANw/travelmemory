/** 自由画布编辑器（阶段 18 / W18-3）。
 *
 * ## 它和列表编辑器是同一个组件的两种皮肤
 *
 * 两者都只读 `draft`、都只通过 `onCommit(next)` 写回，**没有自己的副本**。
 * 所以"画布拖一下，列表立刻变"不需要任何同步代码 —— 它们读的是同一份 state。
 *
 * ## 为什么站点标记是 DOM，不是画在 canvas 上
 *
 * 画在 canvas 上要自己做命中测试、焦点管理、键盘可达，还要在每帧重画文字。
 * DOM 标记直接拿到按钮语义（Tab / Enter / aria-label），拖动也用 pointer 事件，
 * 代价只是要自己算屏幕坐标 —— 那部分已经抽成 `canvasGeometry` 的纯函数。
 *
 * ## 拖动为什么用 onPreview + onCommit 两个回调
 *
 * 一次拖动会触发几十次 pointermove。每次都压历史栈的话，撤一次只退一个像素。
 * 拖动中走 `onPreview`（只改现状），松手走 `onCommit`（压一次历史）。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import {
  TRANSPORT_MODES,
  TRANSPORT_STYLE,
  analyticProjection,
  type TransportMode,
} from '@travelmemory/trail';

import {
  addStopAt,
  applyStopMove,
  removeStop,
  resetStopLocation,
  setTransport,
  stopCoordinate,
  type EditableJourney,
  type EditableStop,
} from '../core/editorModel';
import { screenToWgs84, stopToScreen, viewForStops } from './canvasGeometry';
import { createEditorMap } from '../map/editorMap';
import type { GridMapController } from '../map/gridMap';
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
import './editor.css';
import './editorWorkbench.css';
import type { Projection } from '@travelmemory/trail';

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
   *
   * 为什么是 prop 而不是读 CSS：canvas 的颜色取不到 CSS 变量，
   * 靠"探测最近的 .theme-light 祖先"会让画布与按钮在两套主题里各错一次。
   */
  tone?: 'dark' | 'light';
  /** 加照片（`input[type=file]` 由调用方提供，组件只负责按钮）。不传则不显示。 */
  onAddPhotos?: () => void;
  /** 顶部一行状态说明（"正在接收主应用的照片…"这类）。 */
  notice?: string;
  /**
   * 视图尺度（阶段 21）。`undefined` = 自动；不传 `onScopeChoiceChange` 就不显示切换按钮。
   *
   * 组件**不持有**这个状态：它是草稿上的字段（`viewScopeOverride`），
   * 改它要进撤销栈，所以只能由父组件 commit。
   */
  scopeChoice?: ScopeChoice;
  onScopeChoiceChange?: (next: ScopeChoice) => void;
  /**
   * 正在等"在地图上点一下"的那张照片（阶段 22：补坐标内联化）。
   *
   * 非空时点地图不再放新站，而是给这张照片写坐标；Esc 取消。
   * 取消只退出这个状态，**不删照片、不动草稿**。
   */
  placingPhotoId?: string | null;
  onPlacePhoto?: (lat: number, lng: number) => void;
  onCancelPlacing?: () => void;
  /** 打开照片托盘（抽屉）。不传则不显示那个按钮。 */
  onOpenPhotoTray?: () => void;
  /** 托盘里还剩几张没定位（给按钮上的角标）。 */
  pendingPhotoCount?: number;
  /** 托盘里选中的照片：画布上对应站点加一圈高亮（"我刚点的是哪一个"）。 */
  highlightedPhotoId?: string | null;
  /** 左上角返回块的文案与语义由父组件决定（返回上一级 / 退出模块）。 */
  backLabel?: string;
  /** 来源选择器插槽（`SourcePicker`）。放进来是为了让画布不依赖导航实现。 */
  sourceSlot?: ReactNode;
  /** 抽屉插槽（文字版 / 照片托盘）。 */
  drawerSlot?: ReactNode;
}

/** 视口尺寸兜底：jsdom 里 `clientWidth` 恒为 0，没有它站点会全叠在 (0,0)。 */
const FALLBACK_SIZE = { width: 1280, height: 800 };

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
}: CanvasEditorProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<GridMapController | null>(null);
  /** 拖动/点击时要读"最新草稿"，但 effect 里拿到的是闭包快照 —— 用 ref 兜住。 */
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const dragRef = useRef<{ id: string; moved: boolean } | null>(null);
  /**
   * 拖动中最后一次预览的草稿。
   *
   * 不能松手时直接读 `draftRef.current`：pointermove 与 pointerup 可能落在**同一批**
   * React 更新里，此时父组件的重渲染还没发生，`draftRef` 仍是拖动前那份 ——
   * 用它 commit 会把整次拖动抹掉（第一次实现就踩了这个坑）。
   */
  const previewRef = useRef<EditableJourney | null>(null);
  /** 按下那一刻的草稿：松手时作为历史的"前一份"（见 `commitFrom`）。 */
  const dragStartRef = useRef<EditableJourney | null>(null);
  const [view, setView] = useState<{ lng: number; lat: number; zoom: number }>(() => {
    const initial = viewForStops(placedPoints(draft));
    return { ...initial.center, zoom: initial.zoom };
  });
  const [size, setSize] = useState(FALLBACK_SIZE);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  /**
   * 选中的气泡（手动组或自动组的 id）。
   *
   * 与 `selectedId` 互斥：点气泡清站点选中，点站点清气泡选中 ——
   * 否则 inspector 会同时出现"某一站"和"某一组"两套控件。
   */
  const [selectedClusterId, setSelectedClusterId] = useState<string | null>(null);
  /**
   * 是否已经按"有站点"的包围盒调过视野。
   *
   * 嵌入版的真实时序是：组件先挂载（草稿还是空的，视野落在中国全域），
   * 几百毫秒后主应用的照片才通过桥进来。不补这一步的话，站点会落在屏幕外
   * （实测：三张照片进来后乌镇被挤到右下角边缘）—— 用户看到的是"一片空白地图"。
   *
   * 只自动做**一次**：之后用户自己平移/缩放过的视野不能被下一张照片拽回去。
   */
  const fittedRef = useRef(false);
  /** 补坐标态：建图 effect 只跑一次，点击回调里必须读 ref 才能拿到最新值。 */
  const placingRef = useRef<string | null>(placingPhotoId);
  placingRef.current = placingPhotoId;
  const placePhotoRef = useRef(onPlacePhoto);
  placePhotoRef.current = onPlacePhoto;

  /* ── 建图（只建一次） ─────────────────────────────────────── */
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // 初始视野必须用**真实视口**算：用兜底 1280×800 算出来的 zoom 在窄窗口里
    // 会把站点推到屏幕外（headless 746×377 实测：第一个站点落在 x=903）。
    const rect = host.getBoundingClientRect();
    const initial = viewForStops(placedPoints(draftRef.current), {
      width: Math.round(rect.width) || FALLBACK_SIZE.width,
      height: Math.round(rect.height) || FALLBACK_SIZE.height,
    });
    setView({ ...initial.center, zoom: initial.zoom });
    // 编辑态地图走统一策略（`map/editorMap.ts`）：固定格网 + WGS84。
    // 不用高德做编辑底图的原因写在那个文件的头部（坐标往返误差会让钉子落点偏移）。
    const controller = createEditorMap(host, {
      center: initial.center,
      zoom: initial.zoom,
      interactive: true,
      outline: true,
      palette: tone,
      onViewChange: (next) => setView(next),
    });
    controllerRef.current = controller;
    if (placedPoints(draftRef.current).length > 0) fittedRef.current = true;
    controller.onClick((lng, lat) => {
      // 补坐标态：这一下是"给某张照片定位置"，不是"放一个新站"
      if (placingRef.current) {
        placePhotoRef.current?.(lat, lng);
        return;
      }
      const next = addStopAt(draftRef.current, lat, lng);
      const added = next.stops[next.stops.length - 1];
      setSelectedId(added ? added.id : null);
      onCommit(next);
    });
    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
    // 只建一次：`onCommit` 用 ref 语义（上面的 draftRef）避免重建整张图
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* 补坐标态下 Esc 取消：只退出这个状态，不删照片、不动草稿 */
  useEffect(() => {
    if (!placingPhotoId) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onCancelPlacing?.();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [placingPhotoId, onCancelPlacing]);

  /* ── 尺寸（窗口拉伸 / 手机旋转后标记要重算） ─────────────── */
  useEffect(() => {
    const measure = (): void => {
      const host = hostRef.current;
      if (!host) return;
      // `getBoundingClientRect` 比 `clientWidth` 更可靠：绝对定位的容器的
      // `clientWidth` 在布局完成前会是 0，而 rect 至少给出实际盒模型。
      const rect = host.getBoundingClientRect();
      const width = Math.round(rect.width) || host.clientWidth || FALLBACK_SIZE.width;
      const height = Math.round(rect.height) || host.clientHeight || FALLBACK_SIZE.height;
      setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    // 首帧布局可能还没稳定（绝对定位 + flex），下一帧再量一次
    measure();
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(measure) : 0;
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (observer && hostRef.current) observer.observe(hostRef.current);
    window.addEventListener('resize', measure);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  const proj: Projection = analyticProjection(view, view.zoom, size.width, size.height);

  const handlePointerMove = useCallback(
    (stop: EditableStop, clientX: number, clientY: number): void => {
      const host = hostRef.current;
      if (!host) return;
      const rect = host.getBoundingClientRect();
      const point = screenToWgs84(proj, clientX - rect.left, clientY - rect.top);
      dragRef.current = { id: stop.id, moved: true };
      const next = applyStopMove(draftRef.current, stop.id, point.lat, point.lng);
      previewRef.current = next;
      onPreview(next);
    },
    [onPreview, proj],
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

  /**
   * 把视野装进站点包围盒（只做一次）。
   *
   * **必须读真实 rect**，不能用 `size` state：那个 state 在首次渲染还是兜底 1280×800，
   * 拿它反解出来的 zoom 会偏小、站点落在框外（实测第三个站被挤出视口，
   * 画面上只剩两个钉子）。`size` 只作为"测量完成"的触发信号。
   */
  useEffect(() => {
    if (fittedRef.current) return;
    const points = placedPoints(draftRef.current);
    if (points.length === 0) return;
    const controller = controllerRef.current;
    const host = hostRef.current;
    if (!controller || !host) return;
    const rect = host.getBoundingClientRect();
    const next = viewForStops(points, {
      width: Math.round(rect.width) || FALLBACK_SIZE.width,
      height: Math.round(rect.height) || FALLBACK_SIZE.height,
    });
    controller.setCenter(next.center.lng, next.center.lat);
    controller.setZoom(next.zoom);
    fittedRef.current = true;
  }, [draft, size]);

  /* ── 双尺度派生视图（阶段 21） ─────────────────────────────── */

  /**
   * 画布上真正要画的东西。
   *
   * `clusterStops` 是**纯派生**：它只决定"怎么画"，不写回草稿 ——
   * 播放与导出仍然按 `draft.stops` 逐站走（见 `viewScope.ts` 文件头）。
   */
  const scopeView = useMemo(() => clusterStops(draft), [draft]);
  const items = useMemo(() => visibleItems(scopeView, draft), [scopeView, draft]);
  /** 站点在草稿里的下标：钉子上的序号必须与文字版、导出顺序一致。 */
  const indexOfStop = useMemo(() => {
    const map = new Map<string, number>();
    draft.stops.forEach((stop, index) => map.set(stop.id, index));
    return map;
  }, [draft.stops]);

  /** 托盘选中的照片落在哪个站上（画布给这个站加高亮）。 */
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

  /** 一个可见项的锚点：气泡用中心，单站用站点坐标。 */
  const anchorOf = (item: (typeof items)[number]): { lat: number; lng: number } | null => {
    if (item.kind === 'cluster') return item.cluster.center;
    return stopCoordinate(item.stop);
  };
  /** 一个可见项的"离场交通方式"：气泡取最后一个成员的，单站取自己的。 */
  const transportOf = (item: (typeof items)[number]): TransportMode => {
    if (item.kind === 'cluster') {
      const last = item.cluster.members[item.cluster.members.length - 1];
      return last ? last.transportToNext : 'drive';
    }
    return item.stop.transportToNext;
  };
  /** 气泡封面：成员里第一张有缩略图的照片。 */
  const coverOfCluster = (cluster: ScopeCluster): string | null => {
    for (const member of cluster.members) {
      const hit = member.photos.find((photo) => photo.thumbnailDataUrl);
      if (hit) return hit.thumbnailDataUrl;
    }
    return null;
  };

  return (
    <div className="canvas-editor">
      {/* 地图铺满整屏，没有任何"额头横条" —— 所有控件都是浮在它上面的小块 */}
      <div className="canvas-stage">
        <div
          ref={hostRef}
          className="canvas-map"
          data-testid="canvas-map"
          data-size={`${size.width}x${size.height}`}
        />

        <svg className="canvas-lines" width={size.width} height={size.height} aria-hidden="true">
          {items.map((item, index) => {
            const next = items[index + 1];
            if (!next) return null;
            const a = anchorOf(item);
            const b = anchorOf(next);
            if (!a || !b) return null;
            const from = stopToScreen(a.lng, a.lat, proj);
            const to = stopToScreen(b.lng, b.lat, proj);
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
            const screen = stopToScreen(cluster.center.lng, cluster.center.lat, proj);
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
                  // 气泡**不可拖**：合并组的成员还没有共同的新坐标，
                  // 拖动只能靠"先拆开、再拖单站"（气泡拖走会让组内站点说谎）。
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
                <span className="stop-name">
                  {first?.name ?? '站点组'}
                  <span className="scope-bubble-meta">
                    {cluster.members.length} 站 / {cluster.photoCount} 张
                  </span>
                </span>
              </button>
            );
          }

          const stop = item.stop;
          const point = stopCoordinate(stop);
          if (!point) return null;
          const screen = stopToScreen(point.lng, point.lat, proj);
          const active = stop.id === selectedId;
          // 站点钉子的封面：这一站第一张有缩略图的照片。
          // 有图就用图（一眼看出是哪儿），没图才退回序号圆点。
          const cover = stop.photos.find((photo) => photo.thumbnailDataUrl)?.thumbnailDataUrl;
          const highlighted = highlightedPhotoStopId === stop.id;
          return (
            <button
              key={stop.id}
              type="button"
              className={`stop-marker${active ? ' stop-marker--active' : ''}${
                highlighted ? ' stop-marker--highlight' : ''
              }`}
              style={{ left: screen.x, top: screen.y }}
              aria-label={`站点 ${stop.name}`}
              aria-pressed={active}
              onPointerDown={(event) => {
                event.stopPropagation();
                try {
                  (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
                } catch {
                  // jsdom 没有指针捕获：拖动逻辑不依赖它，忽略即可
                }
                dragRef.current = { id: stop.id, moved: false };
                dragStartRef.current = draftRef.current;
                setSelectedClusterId(null);
                setSelectedId(stop.id);
              }}
              onPointerMove={(event) => {
                if (dragRef.current?.id !== stop.id) return;
                handlePointerMove(stop, event.clientX, event.clientY);
              }}
              onPointerUp={(event) => {
                event.stopPropagation();
                endDrag();
              }}
              onPointerCancel={endDrag}
            >
              {cover ? (
                <span className="stop-thumb">
                  <img src={cover} alt="" />
                  <span className="stop-thumb-index">{(indexOfStop.get(stop.id) ?? 0) + 1}</span>
                </span>
              ) : (
                <span className="stop-index">{(indexOfStop.get(stop.id) ?? 0) + 1}</span>
              )}
              <span className="stop-name">{stop.name}</span>
            </button>
          );
        })}

        {/* 空态：画布是空的，用户不知道该点哪里。给"放站"和"加照片"两条明确的路。 */}
        {draft.stops.length === 0 && (
          <div className="canvas-empty">
            <p className="canvas-empty-title">这张旅程还是空的</p>
            <p>在画布上点一下，就放下第一个站；也可以先导入照片，按拍摄时间自动排成轨迹。</p>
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
      </div>

      {/* 浮层：整层 pointer-events: none，只有具体的块接收事件 —— 地图仍然能点、能拖 */}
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
            <label className="editor-transport">
              <span>到下一站</span>
              <select
                className="transport-select"
                aria-label="选中站点的交通方式"
                value={selected.transportToNext}
                onChange={(event) =>
                  onCommit(
                    setTransport(
                      draft,
                      selected.id,
                      event.target.value as TransportMode,
                    ),
                  )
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

/** 取有坐标的站点，交给 `viewForStops` 算初始视野。 */
function placedPoints(draft: EditableJourney): Array<{ lng: number; lat: number }> {
  const points: Array<{ lng: number; lat: number }> = [];
  for (const stop of draft.stops) {
    const point = stopCoordinate(stop);
    if (point) points.push(point);
  }
  return points;
}
