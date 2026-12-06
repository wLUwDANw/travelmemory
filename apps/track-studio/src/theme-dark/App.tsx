/** 深色版应用主体（阶段 13 / W13-2：从 `showcase/src/App.tsx` 移植并改造）。
 *
 * ## 状态机
 *
 * ```
 * landing ──用演示轨迹──→ play ──导出视频──→ done
 *    └──从系统相册导入──→ setup ──开始旅程──→ play
 * ```
 *
 * 与 showcase 的差异（每一条都对应任务书里的一条硬要求）：
 *
 * 1. **零网络**：底图只用 `map/gridMap`（自绘格网）。本文件与 `theme-dark/**`
 *    里没有任何地图 SDK 的 import，也没有任何 `fetch` / XHR；
 * 2. **速度曲线走 core**：`samplePose(journey, qToDistance(q, journey, durations), pose)`，
 *    且 `clock.durationMs = totalDurationSeconds(durations) * 1000` ——
 *    与浅色版同一份实现（`core/speedCurve`），倍速按钮保留；
 * 3. **两条入口**：「用演示轨迹开始」（`data/demoJourneys.ts`）与
 *    「从系统相册导入」（`pickFromSystem` → `core/photoImport` 的 `toTrailPhotos` → `Journey`）；
 * 4. **导出视频**：`core/videoRecorder` 的 `recordCanvas`（复用可见画布，不新开离屏）。
 *
 * ## 主循环为什么这么写（照抄 showcase 的实测结论，别改）
 *
 * - `q` **不进 React state**：每帧变化的量只活在 `Clock` 里，只有 `playing`
 *   变化时才同步一次 React，否则 60fps × setState 会把主线程吃掉；
 * - 相机用 `Camera.follow` 阻尼跟随，倍速时按 `DEFAULT_TAU / max(1, speed)` 压滞后；
 * - 内部全程 WGS84，只在渲染前 `wgs84ToGcj02`：渲染器的 `prepareScene` 内部也是
 *   这么转的，两边必须一致，否则轨迹与卡片锚点会错开；
 * - 降级格网只在**揭幕之后**才画（`fallback && started`），否则揭幕前会闪一屏经纬网。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  analyticProjection,
  buildJourney,
  Camera,
  Clock,
  createPose,
  DEFAULT_TAU,
  prepareScene,
  Renderer,
  samplePose,
  setCamera,
  type DrawState,
  type Journey,
  type Projection,
  type TransportMode,
} from '@travelmemory/trail';
import { mercX, mercY, wgs84ToGcj02 } from '@travelmemory/geo';
import { pickFromSystem, type SystemPhoto } from '@travelmemory/photo-source';

import { computeSegmentDurations, qToDistance, totalDurationSeconds } from '../core/speedCurve';
import { toTrailPhotos } from '../core/photoImport';
import { applyLocation } from '../core/validate';
import { canRecord, recordCanvas } from '../core/videoRecorder';
import { loadIdentity, type LocalIdentity } from '../core/identity';
import { buildJourneyBundle, downloadBlob } from '../core/journeyBuild';
import { exportJourneyPng } from '../core/imageExport';
import { loadProvinces, renderChinaOutline } from '../map/chinaOutline';
import {
  createEmptyDraft,
  draftFromSystemPhotos,
  draftToTrailPhotosInOrder,
  unplacedPhotoIds,
  type EditableJourney,
} from '../core/editorModel';
import {
  canRedo,
  canUndo,
  commit,
  commitFrom,
  createHistory,
  historyIntent,
  redo,
  undo,
  type HistoryState,
} from '../core/editorHistory';
import { BlockEditor } from '../blocks/BlockEditor';
import { ConfirmDialog } from '../blocks/ConfirmDialog';
import { buildHtmlShare, safeFileName } from '../blocks/htmlShare';
import { htmlShareInputFromDraft } from '../blocks/htmlShareInput';
import { isDraftDirty, serializeDraft } from '../blocks/dirtyGuard';
import { StillPreview } from '../blocks/StillPreview';
import { applyPhotoImport } from '../blocks/model';
import { gridMapFactory } from '../map/editorMap';
import { ListEditor } from '../editor/ListEditor';
import { setScopeOverride, type ScopeChoice } from '../core/viewScope';
import { useDraftActions } from '../editor/useDraftActions';
import { demoPhotosForExport, journeyFileJson, signJourneyFile } from './exportJourney';
import { DEMO_TRIPS, demoToDraft } from '../core/demoSources';
import {
  canBack as navCanBack,
  createNav,
  dropLayer,
  popFrame,
  setTextDraft,
  type NavState,
} from '../navigation/workspaceNav';
import { SourcePicker, type SourceGroup } from '../editor/SourcePicker';
import { FloatingDrawer } from '../ui/floating/Floating';
import { createGridMap, type GridMapController } from '../map/gridMap';
import { DonePanel } from './ui/DonePanel';
import { Hud, type HudHandle } from './ui/Hud';
import { Landing } from './ui/Landing';
import { SetupPanel } from './ui/SetupPanel';
import { Timeline, type TimelineHandle } from './ui/Timeline';
import { panoramaView, type CameraMode, type PanoramaView } from '../core/cameraMode';
import {
  drawSceneCapsules,
  gradientCapsuleImage,
  hitTestScene,
  type SceneCapsuleMeta,
} from '../blocks/capsule';
import { InspectPopover, useHoverInspect } from '../blocks/InspectPopover';
import { buildHoverCards } from '../blocks/inspect';
import { haversine } from '@travelmemory/geo';
import type { InspectCard } from '../blocks/inspect';
import './styles.css';

type Mode = 'landing' | 'setup' | 'edit' | 'play' | 'done';

/** 导出的旅程标题（本应用不采集标题）。 */
const IMPORTED_TITLE = '我的旅程';
/** 无卡片叠加层也需要一个空锚点数组（渲染器按 anchorCount 读）。 */
const EMPTY_ANCHORS = new Float32Array(0);

/** 当前弧长落在第几天（`journey.days` 已按时间升序）。 */
function dayIndexAt(journey: Journey, s: number): number {
  const days = journey.days;
  if (days.length === 0) return 0;
  for (let index = 0; index < days.length; index += 1) {
    if (s <= days[index].endS + 0.001) return index;
  }
  return days.length - 1;
}

/**
 * 当前地名。`pose.t` 在播放时单调递增，用一个游标把每帧比较次数压到常数级：
 * 先让游标追上 `t`，再只在游标 ±3 张里找最近的一张（照抄 showcase）。
 */
function createPlaceLookup(journey: Journey): (t: number) => string {
  const photos = journey.photos;
  if (photos.length === 0) return () => '';
  let cursor = 0;
  return (t: number): string => {
    while (cursor + 1 < photos.length && photos[cursor + 1].takenAt <= t) cursor += 1;
    while (cursor > 0 && photos[cursor].takenAt > t) cursor -= 1;
    const from = cursor > 3 ? cursor - 3 : 0;
    const to = Math.min(photos.length - 1, cursor + 3);
    let best = cursor;
    let bestGap = Math.abs(photos[cursor].takenAt - t);
    for (let index = from; index <= to; index += 1) {
      const gap = Math.abs(photos[index].takenAt - t);
      if (gap < bestGap) {
        bestGap = gap;
        best = index;
      }
    }
    return photos[best].placeName ?? '';
  };
}

/** 渲染器的格网间距档位（与 `map/gridMap` 的 `gridSpacingFor` 同一套值）。 */
function gridSpacingFor(zoom: number): number {
  if (zoom >= 11) return 0.05;
  if (zoom >= 9.5) return 0.1;
  if (zoom >= 8) return 0.25;
  return 0.5;
}

/* ── 播放舞台 ───────────────────────────────────────────────── */

interface PlayStageProps {
  journey: Journey;
  onBack: () => void;
  /** 录制完成，把 Blob 交给上层进完成页。 */
  onExported: (blob: Blob) => void;
  /** 胶囊类型（虚拟点画半尺寸图标）。没有就全部按照片处理。 */
  capsuleMeta?: Map<string, SceneCapsuleMeta>;
  /** 命中 id → 信息卡。 */
  hoverCards?: Map<string, InspectCard>;
}

function PlayStage({ journey, onBack, onExported, capsuleMeta, hoverCards }: PlayStageProps): JSX.Element {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hudRef = useRef<HudHandle>(null);
  const timelineRef = useRef<TimelineHandle>(null);
  const resetRef = useRef<() => void>(() => undefined);
  /** 录制时"播到底"的回调（主循环里 resolve 它）。 */
  const exportResolveRef = useRef<(() => void) | null>(null);

  const clockRef = useRef<Clock | null>(null);
  if (clockRef.current === null) clockRef.current = new Clock();
  const clock = clockRef.current;

  /**
   * 省界轮廓是否就绪（W14-5）。
   *
   * 用 ref 而不是 state：主循环每帧都要读它，`state` 会带来闭包快照问题
   * （effect 的依赖里加上它会让整条播放链路重建）。而"要不要画格网"这件事
   * 不需要触发 React 重渲染 —— 改的是 canvas 的绘制内容。
   */
  const outlineReadyRef = useRef(false);

  const [playing, setPlaying] = useState(false);
  const [cameraMode, setCameraMode] = useState<CameraMode>('follow');
  const cameraModeRef = useRef<CameraMode>('follow');
  const hover = useHoverInspect();
  const hitRef = useRef<{
    proj: { ox: number; oy: number; cx: number; cy: number; scaleX: number; scaleY: number };
    scene: { photoMX: Float32Array; photoMY: Float32Array; photoCount: number };
  } | null>(null);
  /**
   * 胶囊素材（阶段 22 重构版 3.0）：封面图按 id 预解码，meta 说明哪一点是虚拟点。
   * 每帧只查表，不在主循环里 new Image。
   */
  const capsuleRef = useRef<{ images: Map<string, CanvasImageSource>; meta: Map<string, SceneCapsuleMeta> }>({
    images: new Map(),
    meta: new Map(),
  });
  useEffect(() => {
    const images = new Map<string, CanvasImageSource>();
    const meta = new Map<string, SceneCapsuleMeta>();
    for (const photo of journey.photos) {
      const virtual = photo.id.startsWith('virtual:');
      meta.set(photo.id, {
        kind: virtual ? 'virtual' : 'photo',
        ...(virtual ? { virtualType: undefined } : {}),
      });
      if (photo.thumb) {
        const image = new Image();
        image.onload = () => images.set(photo.id, image);
        image.src = photo.thumb;
      } else if (photo.gradient) {
        // 演示照片没有 dataURL，只有渐变：画一张离屏图，胶囊里就有"那张图"的配色
        const painted = gradientCapsuleImage(photo.gradient);
        if (painted) images.set(photo.id, painted);
      }
    }
    // 外部给的类型信息优先（虚拟点的 virtualType 只有 App 知道）
    if (capsuleMeta) for (const [id, value] of capsuleMeta) meta.set(id, value);
    capsuleRef.current = { images, meta };
  }, [journey, capsuleMeta]);
  const [speed, setSpeed] = useState(1);
  const [mapReady, setMapReady] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /**
   * 变速曲线（W12-1）：每段的播放时长。`journey` 在一次播放里不变，所以只算一次 ——
   * 放进主循环等于每秒多做 60 次 haversine。
   */
  const durations = useMemo(() => computeSegmentDurations(journey), [journey]);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;

    // 变速（W12-1）：把「按距离分档」的段时长折成总时长写进 Clock。
    // 只改时长，**不改 q 的语义**（进度条 / seek / 倍速全部仍基于 q）。
    clock.durationMs = Math.max(1000, totalDurationSeconds(durations) * 1000);

    let renderer: Renderer;
    try {
      renderer = new Renderer(canvas);
    } catch {
      setError('当前浏览器不支持 Canvas 2D，无法播放轨迹。');
      return;
    }

    const scene = prepareScene(journey);
    const camera = new Camera();
    const pose = createPose();

    const start = samplePose(journey, 0, pose);
    camera.reset(start.lng, start.lat);
    const startGcj = wgs84ToGcj02(start.lng, start.lat);

    /**
     * 全景取景：全部点先转 GCJ（投影平面），再交给同一份 `panoramaView`。
     * 两边舞台共用这个函数，所以"全景"在深浅两版是同一个画面口径。
     */
    const panoPoints = journey.photos
      .filter((item) => item.lat !== null && item.lng !== null)
      .map((item) => {
        const gcj = wgs84ToGcj02(item.lng as number, item.lat as number);
        return { lng: gcj.lng, lat: gcj.lat };
      });
    const panorama: PanoramaView | null = panoramaView(panoPoints, renderer.width, renderer.height);

    let proj: Projection = analyticProjection(
      startGcj,
      journey.suggestedZoom,
      renderer.width,
      renderer.height,
    );

    let controller: GridMapController | null = null;
    let disposed = false;
    let raf = 0;

    const spacing = gridSpacingFor(journey.suggestedZoom);

    // 每次挂载用全新容器：避免重挂载时复用已被销毁的节点
    const inner = document.createElement('div');
    inner.style.cssText = 'position:absolute;inset:0;';
    host.appendChild(inner);

    const drawState: DrawState = {
      scene,
      proj,
      progressS: 0,
      nowMs: 0,
      fallback: true,
      gridSpacingDeg: spacing,
      headMX: 0,
      headMY: 0,
      anchors: EMPTY_ANCHORS,
      anchorCount: 0,
    };

    let last = performance.now();
    let lastPlaying = false;
    let frameCount = 0;
    let lastCenterAt = 0;
    let started = false;
    let revealTimer = 0;
    let failsafeTimer = 0;
    const mountedAt = performance.now();
    const lookupPlace = createPlaceLookup(journey);

    const prefersReducedMotion =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    /**
     * 开跑。只由 `whenReady()`（正常）或兜底定时器（异常）调用，内部幂等。
     * 「揭幕」与「开始播放」必须是同一时刻 —— 否则地图慢的时候会演成
     * "揭开帘子时旅程已经播了半段"。
     */
    const startPlayback = (): void => {
      if (started || disposed) return;
      started = true;
      window.clearTimeout(revealTimer);
      window.clearTimeout(failsafeTimer);
      setMapReady(true);
      if (!prefersReducedMotion) clock.play();
    };

    // 自绘底图没有加载过程：同步建好，异步语义只是为了与浅色版的主循环保持同一形状。
    //
    // W14-5：`outline` 默认开 —— 本地省界 JSON 到位后底图改画省界，不再画格网。
    // 播放页原本 `paintGrid: false`（格网交给内核渲染器），现在改为由**底图层**
    // 画省界，于是内核那边要跟着关（见下面 `drawState.fallback`）。
    controller = createGridMap(inner, {
      center: startGcj,
      zoom: journey.suggestedZoom,
      // 播放页的平面是 **GCJ-02**（中心来自 `wgs84ToGcj02`，轨迹也在 GCJ 平面），
      // 这里必须如实声明：省界因此不做 WGS 换算，与轨迹严丝合缝（W14-5 修正）。
      coordinateSystem: 'gcj02',
      interactive: false,
      paintGrid: false,
      outline: true,
      onOutlineChange: (ready) => {
        outlineReadyRef.current = ready;
      },
    });
    proj = controller.calibrate(renderer.width, renderer.height, journey.suggestedZoom);
    controller.setCenter(startGcj.lng, startGcj.lat);

    void controller.whenReady().then(() => {
      if (disposed) return;
      // 底图极快时也至少显示 400ms 遮罩，避免一次无意义的黑闪
      const wait = Math.max(0, 400 - (performance.now() - mountedAt));
      revealTimer = window.setTimeout(() => {
        if (disposed) return;
        startPlayback();
      }, wait);
    });

    // 兜底：任何异步路径出问题都不会把遮罩永远盖在屏幕上（与 whenReady 谁先到谁生效）
    failsafeTimer = window.setTimeout(() => {
      if (disposed) return;
      startPlayback();
    }, 6000);

    /** 画布尺寸自愈 + 视口变化处理（`resize()` 内部有短路，重复调用几乎零成本）。 */
    const syncSize = (): void => {
      renderer.resize();
      proj.ox = renderer.width / 2;
      proj.oy = renderer.height / 2;
    };

    const frame = (now: number): void => {
      if (disposed) return;
      raf = window.requestAnimationFrame(frame);

      // 每 32 帧校正一次画布尺寸：防止任何布局/DPR 变化把画布锁在小尺寸上
      frameCount += 1;
      if ((frameCount & 31) === 0) syncSize();

      const dt = now - last;
      last = now;
      const step = Math.min(Math.max(dt, 0), 50);

      clock.tick(step);
      // 只在播放状态「变化」的那一帧同步一次 React，不逐帧 setState
      if (clock.playing !== lastPlaying) {
        lastPlaying = clock.playing;
        setPlaying(clock.playing);
      }

      // W12-1：`q` 先经变速曲线换成弧长，再取样。q=0→0、q=1→totalMeters，单调不减。
      samplePose(journey, qToDistance(clock.q, journey, durations), pose);
      let camGcj: { lng: number; lat: number };
      if (cameraModeRef.current === 'panorama' && panorama) {
        // 全景：视角锁死，底图与胶囊不动，只有轨迹线与光点在画面上走
        camGcj = panorama.center;
        const fitted = analyticProjection(
          panorama.center,
          panorama.zoom,
          renderer.width,
          renderer.height,
        );
        proj.scaleX = fitted.scaleX;
        proj.scaleY = fitted.scaleY;
        camera.reset(panorama.center.lng, panorama.center.lat);
      } else {
        // 倍速补偿：4x 下屏幕速度翻 4 倍，阻尼滞后会到 ~208px（光点被甩出中心）。
        camera.follow(pose.lng, pose.lat, step, DEFAULT_TAU / Math.max(1, clock.speed));
        camGcj = wgs84ToGcj02(camera.lng, camera.lat);
      }
      const camMx = mercX(camGcj.lng);
      const camMy = mercY(camGcj.lat);

      if (controller) {
        // 自绘格网只按时间闸重画（40ms 一次），没必要每帧都重绘格线
        const due = now - lastCenterAt >= 40;
        if (due) {
          controller.setCenter(camGcj.lng, camGcj.lat);
          lastCenterAt = now;
        }
      }

      // 覆盖层锚定「相机当前值」，不是「地图最后一次被下发的中心」：
      // 地图 25Hz、画布 60fps，若锚定 applied 会让整条轨迹+光点以 25Hz 抖动。
      setCamera(proj, camMx, camMy, proj.ox, proj.oy);

      const headGcj = wgs84ToGcj02(pose.lng, pose.lat);
      const headMX = mercX(headGcj.lng);
      const headMY = mercY(headGcj.lat);

      // 演示舞台**不再挂照片卡条**（阶段 22 重构版 2.0）：缩略图只在积木编辑区看。
      drawState.proj = proj;
      drawState.progressS = pose.s;
      drawState.nowMs = now;
      // 格网只在揭幕之后才画：揭幕前用户看到的是「干净深色底」而不是满屏经纬线
      drawState.fallback = started && !outlineReadyRef.current;
      drawState.headMX = headMX;
      drawState.headMY = headMY;
      // 没有照片卡条了：锚点为空，光点仍按投影画
      drawState.anchors = EMPTY_ANCHORS;
      drawState.anchorCount = 0;
      renderer.draw(drawState);

      // 胶囊画在轨迹之上：与效果图、积木卡同一套几何
      hitRef.current = { proj, scene };
      const capsuleCtx = canvasRef.current?.getContext('2d');
      if (capsuleCtx) {
        drawSceneCapsules(capsuleCtx, scene, proj, {
          ids: journey.photos.map((item) => item.id),
          images: capsuleRef.current.images,
          meta: capsuleRef.current.meta,
        });
      }

      const hud = hudRef.current;
      if (hud) {
        hud.update(
          pose.t,
          dayIndexAt(journey, pose.s),
          journey.days.length,
          pose.s,
          clock.q,
          lookupPlace(pose.t),
        );
      }
      timelineRef.current?.draw(clock.q);

      // 导出录制：播到底且已暂停 → resolve 宿主的 play()
      const resolve = exportResolveRef.current;
      if (resolve && clock.q >= 1 && !clock.playing) {
        exportResolveRef.current = null;
        resolve();
      }
    };

    raf = window.requestAnimationFrame(frame);

    window.addEventListener('resize', syncSize);

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.code === 'Space') {
        event.preventDefault();
        clock.toggle();
        return;
      }
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        clock.seek(clock.q + 0.01);
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        clock.seek(clock.q - 0.01);
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        clock.seek(0);
      }
    };
    window.addEventListener('keydown', onKeyDown);

    resetRef.current = (): void => {
      samplePose(journey, 0, pose);
      camera.reset(pose.lng, pose.lat);
      clock.replay();
    };

    return () => {
      disposed = true;
      window.clearTimeout(revealTimer);
      window.clearTimeout(failsafeTimer);
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', syncSize);
      window.removeEventListener('keydown', onKeyDown);
      exportResolveRef.current = null;
      controller?.destroy();
      controller = null;
      if (inner.parentElement) inner.parentElement.removeChild(inner);
    };
  }, [journey, clock, durations]);

  const handleSpeed = useCallback(
    (next: number) => {
      clock.setSpeed(next);
      setSpeed(next);
    },
    [clock],
  );

  const handleReplay = useCallback(() => {
    resetRef.current();
  }, []);

  const handleExport = useCallback(async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!canRecord()) {
      setNotice(
        '当前环境不支持录制视频（移动端或浏览器不支持 MediaRecorder）。请用系统录屏功能录制。',
      );
      return;
    }
    setNotice(null);
    setExporting(true);
    setProgress(0);
    const durationMs = Math.max(1000, clock.durationMs / Math.max(1, clock.speed));
    try {
      const blob = await recordCanvas(canvas, durationMs, {
        onProgress: (value) => setProgress(value),
        play: () =>
          new Promise<void>((resolve) => {
            exportResolveRef.current = resolve;
            clock.seek(0);
            clock.play();
            setPlaying(true);
          }),
        isCancelled: () => false,
      });
      if (blob) onExported(blob);
      else setNotice('录制没有产出数据。请用系统录屏功能录制，或换一个浏览器再试。');
    } finally {
      setExporting(false);
      exportResolveRef.current = null;
    }
  }, [clock, onExported]);

  return (
    <div className="play">
      <div ref={hostRef} style={{ position: 'absolute', inset: 0 }} />
      {/* 盖住底图尚未铺满时的占位；就绪后淡出。纯色 + opacity 过渡＝合成器单层操作，
          不要加 backdrop-filter（全屏重采样会吃掉帧率）。 */}
      <div className="map-scrim" style={{ opacity: mapReady ? 0 : 1 }} />
      <canvas
        className="play-canvas"
        ref={canvasRef}
        onPointerMove={(event) => {
          const hit = hitRef.current;
          if (!hit || !hoverCards) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const found = hitTestScene(
            { x: event.clientX - rect.left, y: event.clientY - rect.top },
            hit.scene,
            hit.proj,
            { ids: journey.photos.map((item) => item.id), ...(capsuleMeta ? { meta: capsuleMeta } : {}) },
          );
          const card = found ? hoverCards.get(found.id) : undefined;
          if (card) hover.show(card, { x: event.clientX, y: event.clientY });
          else hover.hide();
        }}
        onPointerLeave={hover.hide}
      />
      <InspectPopover card={hover.card} anchor={hover.anchor} visible={hover.visible} testId="stage-inspect" />
      <Hud ref={hudRef} title={journey.title} subtitle={journey.subtitle} />
      <button type="button" className="back-btn" onClick={onBack}>
        ← 返回
      </button>

      <div className="camera-modes" role="group" aria-label="相机模式">
        {(['follow', 'panorama'] as const).map((mode) => (
          <button
            key={mode}
            type="button"
            className={`btn btn-tiny${cameraMode === mode ? ' is-active' : ''}`}
            data-action={mode === 'follow' ? 'camera-follow' : 'camera-panorama'}
            onClick={() => {
              cameraModeRef.current = mode;
              setCameraMode(mode);
            }}
          >
            {mode === 'follow' ? '跟随' : '全景'}
          </button>
        ))}
      </div>

      <button type="button" className="export-btn" disabled={exporting} onClick={handleExport}>
        {exporting ? `录制中 ${Math.round(progress * 100)}%` : '导出视频'}
      </button>
      {notice ? <div className="play-note">{notice}</div> : null}
      {error ? <div className="play-note play-note-warn">{error}</div> : null}

      <Timeline
        ref={timelineRef}
        journey={journey}
        clock={clock}
        playing={playing}
        speed={speed}
        onSpeedChange={handleSpeed}
        onReplay={handleReplay}
      />
    </div>
  );
}

/* ── App ─────────────────────────────────────────────────────── */

/**
 * 深色版根组件。
 *
 * 外层 `<div className="theme-dark">` 是**样式作用域锚点**：`theme-dark/styles.css`
 * 里的每条规则都以 `.theme-dark` 开头，因此绝不会影响浅色（嵌入）主题。
 */
export default function App(): JSX.Element {
  return (
    <div className="theme-dark">
      <DarkApp />
    </div>
  );
}

/**
 * **仅开发环境**的测试钩子（阶段 18 补做 / P7）。
 *
 * 画布拖动要在真浏览器里验，但"导入照片 → 进入编辑"这条路走不通 CDP
 * （文件选择器无法自动化）。所以 DEV 下挂一个小接口，让验证脚本能直接注入
 * 一份草稿并切到画布。
 *
 * 生产构建里 `import.meta.env.DEV` 为 `false`，这段代码不会执行 —— 不是"藏起来"，
 * 是构建期就被替换掉了。`browser-verify.mjs --task=canvas-drag` 依赖它。
 */
declare global {
  interface Window {
    __tmEditor?: {
      loadDraft(draft: EditableJourney): void;
      openList(): void;
      snapshot(): {
        stops: Array<{ id: string; name: string; manualLat?: number; manualLng?: number }>;
        canUndo: boolean;
        canRedo: boolean;
        view: 'list' | 'canvas';
      };
    };
  }
}

function DarkApp(): JSX.Element {
  /**
   * 阶段 22：**没有 landing 了**。
   *
   * 独立入口打开就是地图工作台，默认加载一个演示案例 —— 用户第一眼看到的是
   * 一张有站点有轨迹的地图，而不是一个"开始"按钮。换来源是左上角的一块浮层。
   */
  const [mode, setMode] = useState<Mode>('edit');
  /**
   * 演示线（`Photo[]` 自带坐标，不需要补点）。
   *
   * 阶段 22.1：**初始为 null**。用户的原话是"一进去应该是空白地图；我选择之后
   * 才有演示轨迹"。默认塞一份演示数据会让人以为"这是我的照片"。
   */
  const [demoTrip, setDemoTrip] = useState<(typeof DEMO_TRIPS)[number] | null>(null);
  /** 当前来源的显示名（null = 还没选）。 */
  const [sourceName, setSourceName] = useState<string | null>(null);
  /** 效果图预览（阶段 22 重构版）：先看再存，与"直接生成"共用一份指令表。 */
  const [stillOpen, setStillOpen] = useState(false);
  /** 刚加完照片、待补坐标的块（交给编辑器自动开一次小窗）。 */
  const [autoLocateStopId, setAutoLocateStopId] = useState<string | null>(null);
  /** 一行临时提示，几秒后自动消失。 */
  const [toastText, setToastText] = useState<string | null>(null);
  /** 从系统相册导入的照片（内存态，关页即丢）。 */
  const [photos, setPhotos] = useState<SystemPhoto[]>([]);
  /**
   * 每段交通工具（W14-3a）：`{ 出发照片 id: 模式 }`。
   *
   * 键与 `Photo.transportToNext` 的索引键一致（都是"出发那张照片的 id"），
   * 所以下面可以直接 `new Map(Object.entries(transports))` 交给 `toTrailPhotos`，
   * 不需要再翻译一层 —— 浅色版 `App.tsx:135-143` 就是同一套写法。
   */
  const [transports, setTransports] = useState<Record<string, TransportMode>>({});
  /** 本机身份（签名 `journey.json` 用）。加载失败/未就绪时为 null。 */
  const [identity, setIdentity] = useState<LocalIdentity | null>(null);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [videoBlob, setVideoBlob] = useState<Blob | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  /**
   * 编辑器撤销栈（阶段 18）。`present` 就是列表与画布**共用的那一份**草稿 ——
   * 两个编辑器都只是它的受控视图，所以"改一边另一边立刻变"不需要额外的同步代码。
   */
  const [draftHistory, setDraftHistory] = useState<HistoryState<EditableJourney>>(() =>
    // 阶段 22.1：**进来是空白地图**，不预置演示数据（用户明确要求）
    createHistory(createEmptyDraft()),
  );
  /**
   * 最新草稿的引用（阶段 22 重构版 5.1 修的真 bug）。
   *
   * `importFiles` 的依赖数组是 `[]`（它要能被拖拽/文件选择器长期持有），
   * 但里面**必须**读当前草稿。直接读 `draftHistory.present` 拿到的是首次渲染的
   * 空草稿 —— 每次加照片都变成"空草稿 + 新照片"，前面的积木全被冲掉。
   * 用 ref 镜像最新值，回调再老也能拿到当前草稿。
   */
  const draftRef = useRef(draftHistory.present);
  draftRef.current = draftHistory.present;
  /** 是否已经进入过编辑：决定播放时用草稿还是老的 photos 路径。 */
  const [draftActive, setDraftActive] = useState(true);
  /**
   * 编辑区的两个视图 —— 阶段 22 起**地图是底层，文字版只是抽屉**。
   * 这个 state 只剩"抽屉开没开"的含义，不再是整页切换。
   */
  const [editorView, setEditorView] = useState<'list' | 'canvas'>('canvas');
  /**
   * 工作台导航栈（阶段 22）：所有浮层都 push 一帧，返回就是 pop。
   *
   * 它只描述"界面开到第几层"，草稿与输入文字都在别处（同一份 state）——
   * 所以"关掉抽屉再打开，文字还在"不需要任何恢复逻辑。
   */
  const [nav, setNav] = useState<NavState>(createNav);
  /** 来源选择器展开状态（它自己也是一层，但不需要进栈：没有"返回它"的语义）。 */
  const [sourceOpen, setSourceOpen] = useState(false);
  /** 正在等"点地图定位置"的那张照片。 */
  /**
   * 右键"在此处补坐标"记下的落点：等用户在托盘里挑一张照片。
   *
   * 与 `placingPhotoId` 是两个方向：那个是"先选照片、再点地图"，
   * 这个是"先点地图、再选照片"。两种顺序用户都会用，不能只支持半边。
   */

  const fileInputRef = useRef<HTMLInputElement>(null);

  const demos = useMemo(
    () =>
      DEMO_TRIPS.map((trip) => ({
        id: trip.id,
        title: trip.title,
        subtitle: trip.subtitle,
        photoCount: trip.photos.length,
      })),
    [],
  );

  /* 临时提示：3.5 秒后自己消失（不留一个永远挂着的横幅） */
  useEffect(() => {
    if (!toastText) return;
    const timer = window.setTimeout(() => setToastText(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toastText]);

  /* ── 视频 Blob → objectURL（卸载/更换时 revoke，避免泄漏） ───── */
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

  /* ── 身份（W14-3b：签名 journey.json 用） ──────────────────── */
  useEffect(() => {
    let alive = true;
    void loadIdentity().then((value) => {
      if (alive) setIdentity(value);
    });
    return () => {
      alive = false;
    };
  }, []);

  /* ── 交通工具表 → Map（`toTrailPhotos` 的入参形态） ─────────── */
  const transportMap = useMemo(
    () => new Map<string, TransportMode>(Object.entries(transports)),
    [transports],
  );

  /* ── 构建 Journey（两条来源：演示数据 / 相册导入） ─────────── */
  const journey = useMemo<Journey | null>(() => {
    if (mode !== 'play' && mode !== 'done') return null;
    if (demoTrip) {
      return buildJourney({
        id: demoTrip.id,
        title: demoTrip.title,
        subtitle: demoTrip.subtitle,
        photos: demoTrip.photos,
      });
    }
    if (draftActive) {
      // 阶段 18：编辑过就按草稿走。草稿已经算好了「手动坐标优先」与「交通方式只挂离站那张」，
      // 都算进 `Photo[]` 里了，这里不再碰 photos/transports。
      const trail = draftToTrailPhotosInOrder(draftHistory.present);
      const located = trail.filter((photo) => photo.lat !== null && photo.lng !== null).length;
      if (located < 2) return null;
      return buildJourney({
        id: 'track-studio-dark',
        title: draftHistory.present.title,
        subtitle: `${trail.length} 张照片 · ${draftHistory.present.stops.length} 站`,
        photos: trail,
      });
    }
    if (photos.length === 0) return null;
    // W14-3a：把用户选的每段交通工具带进 `Photo.transportToNext`，
    // 内核 `Renderer` 会按 `TRANSPORT_STYLE` 画出不同线型/颜色。
    const trail = toTrailPhotos(photos, { transports: transportMap });
    const located = trail.filter((photo) => photo.lat !== null && photo.lng !== null).length;
    if (located < 2) return null;
    return buildJourney({
      id: 'track-studio-dark',
      title: IMPORTED_TITLE,
      subtitle: `${trail.length} 张照片 · ${located} 个定位点`,
      photos: trail,
    });
  }, [mode, demoTrip, photos, transportMap, draftActive, draftHistory.present]);

  /* ── 导入（系统相册 / 拖拽）───────────────────────────────── */
  /**
   * 一条导入链路吃两种入口：按钮（打开系统文件选择器）与拖拽（已经有 `File[]`）。
   *
   * 拖拽时把 `waitForSelection` 换成一个"直接交回这些文件"的函数 ——
   * `pickFromSystem` 的其余步骤（读字节 → 读 EXIF → 压缩略图）完全复用，
   * 不会出现"拖进来的照片没有 EXIF 时间"这种两套实现才有的偏差。
   */
  const importFiles = useCallback(async (files?: File[]): Promise<void> => {
    setError(null);
    setBusy(true);
    setImporting({ done: 0, total: files ? files.length : 0 });
    try {
      const picked = await pickFromSystem(
        {},
        files ? { waitForSelection: async () => files } : {},
      );
      if (picked.length === 0) return;
      setDemoTrip(null);
      setSourceName('我导入的照片');
      setPhotos((prev) => [...prev, ...picked]);
      // **必须折进草稿**：阶段 22 这里只写了 `photos` 状态，而编辑器读的是草稿 ——
      // 于是"导入成功但地图上什么都没有"（用户报的"独立端口添加图片之后找不到"）。
      const target = photoTargetRef.current;
      photoTargetRef.current = null;
      // **只调一次模型**：commit 的就是这里算出来的 draft，autoLocate 也从它里面挑。
      // 上一版调了两次 appendPhotoBlocks，两次的 id 不同 → 自动补坐标指向不存在的块。
      const result = applyPhotoImport(draftRef.current, picked, target);
      setDraftHistory((state) => commit(state, result.draft));
      setAutoLocateStopId(result.autoLocateStopId);
      setDraftActive(true);
      setToastText(`已把 ${picked.length} 张照片加到积木里`);
      setMode('edit');
    } catch {
      setError('读取照片失败。请重试，或换一个浏览器。');
    } finally {
      setBusy(false);
      setImporting(null);
    }
  }, []);

  const handlePickFiles = useCallback((targetStopId?: string | null) => {
    photoTargetRef.current = targetStopId ?? null;
    fileInputRef.current?.click();
  }, []);

  const handleFileInput = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files ? Array.from(event.target.files) : [];
      // 清空 value：否则同一个文件第二次选不会触发 change
      event.target.value = '';
      if (files.length === 0) return;
      void importFiles(files);
    },
    [importFiles],
  );

  const handleDropFiles = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      void importFiles(files);
    },
    [importFiles],
  );

  /* ── 页面流转 ─────────────────────────────────────────────── */
  const handleSelectDemo = useCallback((id: string) => {
    const next = demoToDraft(id);
    if (!next) return;
    const trip = DEMO_TRIPS.find((item) => item.id === id) ?? null;
    setDemoTrip(trip);
    setSourceName(trip ? trip.title : '演示案例');
    setPhotos([]);
    // 演示线自带坐标、不吃 `transports`（段是按演示照片顺序画的），
    // 但清空一下更安全：上一轮的键会当成"某张照片的模式"留在内存里。
    setTransports({});
    setError(null);
    // 阶段 22：演示只是**一种数据源** —— 折成草稿进画布，用户点播放才播放。
    setDraftHistory(createHistory(next));
    setDraftActive(true);
    // 换来源等于回到工作台根层（原来的抽屉/面板都不再属于新数据）
    setNav(createNav());
    // 选完来源把视野装进这趟行程（用户要求"窗口正好能把轨迹全部罩住"）
    setMode('edit');
  }, []);

  const handleApplyLocation = useCallback((photoId: string, lat: number, lng: number) => {
    setPhotos((prev) => applyLocation(prev, photoId, lat, lng));
  }, []);

  /** W14-3a：写回一段的交通工具。 */
  const handleTransport = useCallback((photoId: string, next: TransportMode) => {
    setTransports((prev) => ({ ...prev, [photoId]: next }));
  }, []);

  /** 开始编排：把导入的照片折成草稿，进列表编辑器（阶段 18）。 */
  const handleStart = useCallback(() => {
    if (photos.length === 0) return;
    setDraftHistory(createHistory(draftFromSystemPhotos(photos)));
    setDraftActive(true);
    setEditorView('list');
    setMode('edit');
  }, [photos]);

  /** 提交一次编辑（压历史栈）。列表与画布都走这一个入口。 */
  const applyDraft = useCallback((next: EditableJourney, before?: EditableJourney) => {
    setDraftHistory((state) => (before ? commitFrom(state, next, before) : commit(state, next)));
  }, []);

  /**
   * 切视图尺度：**进撤销栈**。
   *
   * 它不是"纯显示偏好"—— 用户点了宏观，画布上看到的东西全变了，
   * 这跟拖动一个站点一样是"我做了个动作"，撤得回去才符合直觉。
   */
  const handleScopeChoice = useCallback((next: ScopeChoice) => {
    setDraftHistory((state) => commit(state, setScopeOverride(state.present, next)));
  }, []);

  /**
   * 草稿级动作（清空 / 合并 / 组封面 / 移除）—— 与嵌入版共用同一个 hook。
   *
   * `commit` 而不是 `commitFrom`：这些动作没有"拖动前的快照"，一次一条历史正好。
   */
  const draftActions = useDraftActions({
    draft: draftHistory.present,
    onCommit: (next) => setDraftHistory((state) => commit(state, next)),
  });

  /** 上次保存/生成时的草稿快照：判断"会不会丢东西"用（§7）。 */
  const [savedSnapshot, setSavedSnapshot] = useState(() => serializeDraft(createEmptyDraft()));
  /** 待确认的破坏性动作（null = 没有弹窗）。 */
  const [pendingDestructive, setPendingDestructive] = useState<{ run: () => void } | null>(null);

  /** 统一的二次确认入口：dirty 才拦，不 dirty 直接执行。 */
  const confirmDestructive = useCallback(
    (run: () => void): void => {
      if (!isDraftDirty(draftHistory.present, savedSnapshot)) {
        run();
        return;
      }
      setPendingDestructive({ run });
    },
    [draftHistory.present, savedSnapshot],
  );
  /** 点了"给这一块加照片"之后，文件选择器回来要把照片挂到哪一块。 */
  const photoTargetRef = useRef<string | null>(null);
  /** 清空之后要把界面状态一起复位（选中、补坐标、输入草稿、来源名）。 */
  const handleClear = useCallback((): void => {
    confirmDestructive(() => {
    draftActions.clear();
    setToastText(null);
    setSourceName(null);
    setNav(createNav());
    setDemoTrip(null);
    setPhotos([]);
    setTransports({});
    setSavedSnapshot(serializeDraft(createEmptyDraft()));
    });
  }, [draftActions, confirmDestructive]);

  const handleUndo = useCallback(() => setDraftHistory(undo), []);
  const handleRedo = useCallback(() => setDraftHistory(redo), []);

  /* 撤销/重做快捷键：只在编辑页生效，且不抢输入框的 Ctrl+Z（改名时要能正常撤销文字） */
  useEffect(() => {
    if (mode !== 'edit') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName ?? '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const intent = historyIntent(event);
      if (!intent) return;
      event.preventDefault();
      if (intent === 'undo') handleUndo();
      else handleRedo();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, handleUndo, handleRedo]);

  const handleBackFromSetup = useCallback(() => {
    setMode('landing');
  }, []);

  const handleBackFromPlay = useCallback(() => {
    // 演示线没有补点页，退回首页；编辑过的退回编辑页；否则回补点页
    if (demoTrip) setMode('landing');
    else if (draftActive) setMode('edit');
    else setMode('setup');
  }, [demoTrip, draftActive]);

  /**
   * 导出 PNG 导览图（W18-5）。
   *
   * 省界用**现有的本地 JSON**（`loadProvinces` 走同源 fetch，离线时自然失败）；
   * 失败就不画省界，只画轨迹与缩略图 —— 导出不能因为底图缺失而整个失败。
   */
  /**
   * 导出用的草稿（W18-5 补做 / P4）。
   *
   * - 编辑过 → 用编辑中的草稿；
   * - 演示线 → 把演示照片折成草稿（只借数据导出，**不把演示线塞进编辑器**）；
   * - 都没有 → null（完成页按钮置灰）。
   */
  const exportDraft = useMemo<EditableJourney | null>(() => {
    if (draftActive) return draftHistory.present;
    if (demoTrip) return draftFromSystemPhotos(demoPhotosForExport(demoTrip.photos));
    return null;
  }, [draftActive, draftHistory.present, demoTrip]);

  const markSaved = useCallback((): void => {
    setSavedSnapshot(serializeDraft(draftHistory.present));
  }, [draftHistory.present]);


  /** 生成单文件演示网页（离线）：成功后直接下载并标记已保存。 */
  const handleGenerateHtml = useCallback(async (): Promise<void> => {
    try {
      const source = draftRef.current;
      // 分享页要的是**真实轨迹**（不是点位直连）：用与播放同一套 buildJourney
      const journey = buildJourney({
        id: 'share',
        title: source.title,
        subtitle: '',
        photos: draftToTrailPhotosInOrder(source),
      });
      const collection = await loadProvinces();
      const { html, warnings } = buildHtmlShare(
        htmlShareInputFromDraft(source, journey, collection),
      );
      downloadBlob(new Blob([html], { type: 'text/html;charset=utf-8' }), safeFileName(source.title));
      if (warnings.length > 0) setToastText(warnings[0]);
      else setToastText('已生成演示网页，双击即可离线查看');
      markSaved();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '生成演示网页失败。');
    }
  }, [draftHistory.present, markSaved]);

  const handleExportImage = useCallback(async (): Promise<void> => {
    if (!exportDraft) return;
    const collection = await loadProvinces();
    const result = await exportJourneyPng(exportDraft, {
      drawOutline: collection
        ? (ctx, projection) =>
            renderChinaOutline(ctx, projection, collection, {
              color: 'rgba(148,163,184,0.42)',
              lineWidth: 1,
              frame: 'wgs84',
            })
        : undefined,
    });
    if (result) {
      downloadBlob(result.blob, result.filename);
      // 生成成功 = 这次草稿有产物了，再离开不该再问"会不会丢"
      markSaved();
    }
  }, [exportDraft, markSaved]);

  /**
   * 演示里的胶囊类型：虚拟点要画成半尺寸图标，照片地点要多张圆点。
   * 从草稿推导（演示线没有草稿时为空，全部按照片处理）。
   */
  const playCapsuleMeta = useMemo(() => {
    const meta = new Map<string, SceneCapsuleMeta>();
    const source = draftActive ? draftHistory.present : null;
    if (!source) return meta;
    for (const stop of source.stops) {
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
  }, [draftActive, draftHistory.present]);

  /** 演示 hover 的卡片表（与积木列表、效果图同一套文案）。 */
  const hoverCards = useMemo(() => {
    const photos = draftToTrailPhotosInOrder(draftHistory.present);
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
        return draftHistory.present.stops.find((stop) =>
          stopId ? stop.id === stopId : stop.photos.some((photo) => photo.id === id),
        ) ?? null;
      },
    );
  }, [draftHistory.present]);

  /* 开发期只读钩子：把分享页 HTML 交给自动化验证（不下载、不改状态）。 */
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as { __tmShare?: unknown }).__tmShare = {
      build: async (): Promise<string> => {
        const source = draftRef.current;
        const journey = buildJourney({
          id: 'share',
          title: source.title,
          subtitle: '',
          photos: draftToTrailPhotosInOrder(source),
        });
        const collection = await loadProvinces();
        return buildHtmlShare(htmlShareInputFromDraft(source, journey, collection)).html;
      },
    };
  }, []);

  const handleExported = useCallback((blob: Blob) => {
    setVideoBlob(blob);
    setMode('done');
  }, []);

  const handleDownloadVideo = useCallback(() => {
    if (!videoBlob) return;
    const url = URL.createObjectURL(videoBlob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'track-studio.webm';
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    // 立刻 revoke 会让部分浏览器来不及开始下载，延后一拍
    window.setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* 已经 revoke 过 */
      }
    }, 1000);
  }, [videoBlob]);

  const handleReplay = useCallback(() => {
    setMode('play');
  }, []);

  /**
   * W14-3b：签好名的 `journey.json` 文本（+ 签名公钥）。
   *
   * 为什么在 `useMemo` 里就把名签好，而不是点了按钮再签：
   *  - 完成页要用 `journeyJson === null` 决定按钮置灰，这就必须提前知道
   *    "有没有可导出的东西"；
   *  - 签名是纯计算（ed25519 对几 KB 的 JSON ≈ 亚毫秒），提前算不会卡 UI；
   *  - 反过来，如果放在点击回调里算，`onExportJson` 就成了可能抛错的异步动作，
   *    完成页还得为它维护错误态 —— 收益为零。
   *
   * `null` 的三种情况：身份还没加载好、没有任何照片、导入的照片不足 2 张。
   */
  const signedJourney = useMemo<{ json: string; signerPubkey: string } | null>(() => {
    if (!identity) return null;

    // 演示线走适配器（演示照片是内核 `Photo[]`，不是 `SystemPhoto`）；
    // 导入线直接用内存里的照片。两条来源最终都折成 `buildJourneyBundle` 的入参类型。
    const exportPhotos =
      photos.length > 0 ? photos : demoTrip ? demoPhotosForExport(demoTrip.photos) : [];
    if (exportPhotos.length === 0) return null;

    const located = exportPhotos.filter(
      (photo) =>
        typeof photo.lat === 'number' &&
        Number.isFinite(photo.lat) &&
        typeof photo.lng === 'number' &&
        Number.isFinite(photo.lng),
    ).length;
    if (located < 2) return null;

    try {
      const bundle = buildJourneyBundle({
        title: demoTrip ? demoTrip.title : IMPORTED_TITLE,
        photos: exportPhotos,
      });
      const file = signJourneyFile(bundle, identity.seedHex);
      return { json: journeyFileJson(file), signerPubkey: file.signerPubkey };
    } catch {
      // 签名失败（种子损坏等）不该把完成页打成白屏：按钮置灰即可
      return null;
    }
  }, [identity, photos, demoTrip]);

  const handleExportJson = useCallback(() => {
    if (!signedJourney) return;
    // 只落盘、不上传（B16）：一个 JSON 文件，用户可以自己拿去验签或导入主应用
    downloadBlob(
      new Blob([signedJourney.json], { type: 'application/json' }),
      'journey.json',
    );
  }, [signedJourney]);

  /* 仅 DEV：给 `scripts/browser-verify.mjs` 注入草稿用（生产构建里整段被摇掉） */
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    window.__tmEditor = {
      loadDraft(next) {
        setDraftHistory(createHistory(next));
        setDraftActive(true);
        setEditorView('canvas');
        setMode('edit');
        // 注入一份草稿 = "换了一个来源"：显式要求 fit（阶段 22.3 起不再有被动 fit）
          },
      openList() {
        setEditorView('list');
      },
      snapshot() {
        return {
          stops: draftHistory.present.stops.map((stop) => ({
            id: stop.id,
            name: stop.name,
            manualLat: stop.manualLat,
            manualLng: stop.manualLng,
          })),
          canUndo: canUndo(draftHistory),
          canRedo: canRedo(draftHistory),
          view: editorView,
        };
      },
    };
    return () => {
      delete window.__tmEditor;
    };
  }, [draftHistory, editorView]);

  const handleClose = useCallback(() => {
    setDemoTrip(null);
    setPhotos([]);
    setTransports({});
    setVideoBlob(null);
    setError(null);
    setDraftHistory(createHistory(createEmptyDraft()));
    setDraftActive(false);
    setMode('landing');
  }, []);

  /* ── 渲染 ─────────────────────────────────────────────────── */

  if (mode === 'setup') {
    return (
      <>
        <SetupPanel
          photos={photos}
          transports={transports}
          busy={busy}
          importing={importing}
          onApplyLocation={handleApplyLocation}
          onTransport={handleTransport}
          onAddPhotos={handlePickFiles}
          onStart={handleStart}
          onBack={handleBackFromSetup}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={handleFileInput}
          style={{ display: 'none' }}
        />
      </>
    );
  }

  if (mode === 'edit') {
    const draft = draftHistory.present;
    const skipped = unplacedPhotoIds(draft).length;
    const scopeChoice = draft.viewScopeOverride ?? 'auto';

    /**
     * 关掉指定层（不是"关掉栈顶"）。
     *
     * 两个抽屉可以同时开着（左托盘 / 右文字），用户点哪个的 × 就关哪个 ——
     * 只按栈顶关会让"关右边那个"变成"关掉左边那个"。
     */
    const closeLayer = (target: 'list' | 'photo-tray'): void => {
      setNav((state) => dropLayer(state, target));
    };
    const closeList = (): void => closeLayer('list');

    /** 同时开两层抽屉时收窄，否则窄屏上两张会互相盖住（实测 746px 下压掉一半）。 */
    const twoDrawers =
      nav.stack.filter((frame) => frame.layer === 'list' || frame.layer === 'photo-tray').length > 1;
    const drawerWidth = twoDrawers ? 292 : 380;

    const closeTop = (): void => {
      setNav((state) => popFrame(state).nav);
      setEditorView('canvas');
    };

    /**
     * 左上角返回。
     *
     * 栈里有东西就先 pop（回到上一级，草稿与输入都还在）；栈空才是"离开这一轮" ——
     * 独立版没有上层，所以这里退回演示案例，而不是把用户扔到一个空白页。
     */
    const handleBack = (): void => {
      if (navCanBack(nav)) {
        closeTop();
        return;
      }
      // 栈空 = 已经在工作台根层。离开这一轮会丢草稿 → 先确认
      confirmDestructive(() => setToastText(null));
    };

    const goPlay = (): void => setMode('play');

    const sourceGroups: SourceGroup[] = [
      {
        title: '演示案例',
        items: demos.map((trip) => ({
          id: `demo:${trip.id}`,
          label: trip.title,
          hint: `${trip.subtitle} · ${trip.photoCount} 张`,
        })),
      },
      {
        title: '新建行程',
        items: [{ id: 'new:local', label: '从本机照片新建' }],
      },
    ];

    const handlePickSource = (id: string): void => {
      // 切来源会覆盖当前草稿 —— dirty 时必须先问一句
      confirmDestructive(() => {
        if (id.startsWith('demo:')) {
          handleSelectDemo(id.slice('demo:'.length));
          return;
        }
        if (id === 'new:local') handlePickFiles();
      });
    };

    return (
      <>
        <BlockEditor
          draft={draft}
          tone="dark"
          onPreviewImage={() => setStillOpen(true)}
          onGenerateImage={() => void handleExportImage()}
          onGenerateHtml={handleGenerateHtml}
          onPreviewPlay={goPlay}
          onGeneratePlay={goPlay}
          onAddPhotos={(stopId) => handlePickFiles(stopId)}
          autoLocateStopId={autoLocateStopId}
          onAutoLocateHandled={() => setAutoLocateStopId(null)}
          onCommit={applyDraft}
          onUndo={handleUndo}
          onRedo={handleRedo}
          canUndo={canUndo(draftHistory)}
          canRedo={canRedo(draftHistory)}
          onBack={handleBack}
          backLabel={navCanBack(nav) ? '← 返回' : '← 重来'}
          mapFactory={gridMapFactory}
          toast={toastText}
          onClear={handleClear}
          topSlot={
            <SourcePicker
              currentLabel={sourceName ?? '选择行程 / 演示 / 新建'}
              groups={sourceGroups}
              open={sourceOpen}
              onOpenChange={setSourceOpen}
              onPick={handlePickSource}
              query={nav.textDrafts['source-query'] ?? ''}
              onQueryChange={(next) =>
                setNav((state) => setTextDraft(state, 'source-query', next))
              }
            />
          }
          drawerSlot={
            <>
              {nav.stack.some((frame) => frame.layer === 'list') && (
                <FloatingDrawer
                  side="right"
                  title="文字版"
                  onClose={closeList}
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
                    onPlay={goPlay}
                    onBack={closeTop}
                    skippedCount={skipped}
                    scopeChoice={scopeChoice}
                    onScopeChoiceChange={handleScopeChoice}
                  />
                </FloatingDrawer>
              )}
            </>
          }
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={handleFileInput}
          style={{ display: 'none' }}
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
          onClose={() => setStillOpen(false)}
          onSave={(blob) => {
            downloadBlob(blob, 'journey-guide.png');
            setStillOpen(false);
          }}
        />
      </>
    );
  }

  if (mode === 'play' && journey && journey.track.length > 0) {
    return (
      <PlayStage
        journey={journey}
        onBack={handleBackFromPlay}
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
        journeyJson={signedJourney ? signedJourney.json : null}
        signerPubkey={signedJourney ? signedJourney.signerPubkey : null}
        onDownload={handleDownloadVideo}
        onExportJson={handleExportJson}
        onExportImage={exportDraft ? () => void handleExportImage() : null}
        onReplay={handleReplay}
        onBackToEdit={() => setMode('edit')}
        onClose={handleClose}
      />
    );
  }

  if (mode === 'play') {
    // 走到这里只可能是"带位置的照片不足 2 张"，`buildJourney` 没有轨迹
    return (
      <div className="modal-mask">
        <div className="modal">
          <div className="modal-title">还差一点</div>
          <div className="modal-text">
            这条轨迹至少需要 2 张已定位的照片。回到上一页，选中照片后在地图上点一下补个地点。
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="btn"
              onClick={() => setMode(demoTrip ? 'landing' : 'setup')}
            >
              返回
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <Landing
        trips={demos}
        busy={busy}
        error={error}
        onSelectDemo={handleSelectDemo}
        onPickFiles={handlePickFiles}
        onDropFiles={handleDropFiles}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleFileInput}
        style={{ display: 'none' }}
      />
    </>
  );
}
