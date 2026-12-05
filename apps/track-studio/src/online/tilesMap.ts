/** 嵌入入口的**在线瓦片**编辑地图（阶段 22.1）。
 *
 * ## 为什么这个文件在 `src/online/` 而不是 `src/map/`
 *
 * `src/map/` 与 `src/editor/` 被 `theme-dark/entry.test.ts` 的"零网络契约"扫描：
 * 那两个目录里**不许出现任何地图厂商的字样或加载器包名**，因为独立入口必须
 * 全程零网络。这不是洁癖 —— 一旦有人在那里顺手 import 了 SDK，独立版就不再离线，
 * 而浏览器不会报错。
 *
 * 所以"要联网的那条路"单独放一层：`src/online/` 只被嵌入入口的 App 引用，
 * 独立入口的构建产物里连它的 import 都不会出现（`editorMapPolicy` 决定谁被用）。
 *
 * ## 它做的事
 *
 * 1. **先给一张能用的格网**（同步、零等待）—— 加载 SDK 要几百毫秒到 8 秒，
 *    这段时间里用户不该对着一块空白；
 * 2. 后台换瓦片底图；成功后销毁格网，把控制权交给它；
 * 3. 换失败（没 Key / 超时）就**留在格网**上，并通过 `onProviderChange(false)`
 *    让 UI 显示"已降级为离线底图" —— 静默降级会让用户以为地图坏了。
 *
 * ## 坐标
 *
 * 对外一律 **WGS84**（草稿的红线）。瓦片底图是 GCJ-02，所以这里做**唯一一次**
 * 成对换算：`toScreen` 前 `wgs84 → gcj`，`fromScreen` 后 `gcj → wgs84`。
 * 界面组件永远不需要知道 GCJ 的存在。
 */

import { gcj02ToWgs84, wgs84ToGcj02 } from '@travelmemory/geo';

import { createGridMap, type GridMapController } from '../map/gridMap';
import type {
  EditorMapController,
  FitOptions,
  LatLng,
  MapView,
  ScreenPoint,
} from '../map/types';
import { createBaseMap, type MapController } from '../theme-light/map/baseMap';

export interface TilesEditorMapOptions {
  center: LatLng;
  zoom: number;
  interactive: boolean;
  /** 降级格网的配色（嵌入版是浅色）。 */
  palette: 'dark' | 'light';
  /** 是否尝试加载本地省界（降级格网用）。 */
  outline?: boolean;
  /**
   * 地图种类落定：`true` = 瓦片底图，`false` = 已降级为格网。
   *
   * UI 用它显示一行提示。**只在第一次落定时调用**（之后不会来回变，
   * 否则提示条会闪）。
   */
  onProviderChange?: (tiles: boolean) => void;
  /** 轮廓是否就绪（降级格网时用来告诉调用方"省界到了没有"）。 */
  onOutlineChange?: (ready: boolean) => void;
  onViewChange?: (view: MapView) => void;
}

/**
 * 平面视图 → WGS84 视图。
 *
 * 对外契约只有一条：**`onViewChange` 给出去的永远是 WGS84**。
 * 高德那侧是 GCJ-02，任何一处漏转都会让画布把钉子画偏 500m —— 而且只在嵌入入口
 * 出现，独立入口永远复现不了。所以换算收敛到这一个函数，并用单测钉住。
 */
export function toWgs84View(
  view: { lng: number; lat: number; zoom: number },
  plane: 'gcj02' | 'wgs84',
): { lng: number; lat: number; zoom: number } {
  if (plane === 'wgs84') return { lng: view.lng, lat: view.lat, zoom: view.zoom };
  const point = gcj02ToWgs84(view.lng, view.lat);
  return { lng: point.lng, lat: point.lat, zoom: view.zoom };
}

/** 一个 `MapController` + 坐标系口径 → `EditorMapController`（对外 WGS84）。 */
function wrapInner(inner: MapController): EditorMapController {
  const isGcj = inner.coordinateSystem === 'gcj02';
  const project = (lng: number, lat: number): LatLng =>
    isGcj ? wgs84ToGcj02(lng, lat) : { lng, lat };
  const unproject = (lng: number, lat: number): LatLng =>
    isGcj ? gcj02ToWgs84(lng, lat) : { lng, lat };

  const viewHandlers: Array<(view: MapView) => void> = [];
  const clickHandlers: Parameters<EditorMapController['onClick']>[0][] = [];
  const contextHandlers: Parameters<EditorMapController['onContextMenu']>[0][] = [];

  // 一次注册，转发给所有后注册的订阅者 —— 这样换图时不用重新挂事件
  inner.onViewChange((raw) => {
    const view: MapView = toWgs84View(raw, isGcj ? 'gcj02' : 'wgs84');
    for (const handler of viewHandlers) handler(view);
  });
  inner.onClick((lng, lat, at) => {
    const point = unproject(lng, lat);
    for (const handler of clickHandlers) handler(point.lng, point.lat, at);
  });
  inner.onContextMenu((lng, lat, at) => {
    const point = unproject(lng, lat);
    for (const handler of contextHandlers) handler(point.lng, point.lat, at);
  });

  return {
    kind: inner.kind === 'amap' ? 'tiles' : 'grid',
    fallback: inner.kind !== 'amap',
    getView(): MapView {
      const view = inner.getView();
      return { ...unproject(view.lng, view.lat), zoom: view.zoom };
    },
    setCenter(lng: number, lat: number): void {
      const point = project(lng, lat);
      inner.setCenter(point.lng, point.lat);
    },
    setZoom(zoom: number): void {
      inner.setZoom(zoom);
    },
    fit(points: readonly LatLng[], options?: FitOptions): void {
      if (points.length === 0) return;
      inner.fit(points.map((point) => project(point.lng, point.lat)), options);
    },
    toScreen(lng: number, lat: number): ScreenPoint {
      const point = project(lng, lat);
      return inner.project(point.lng, point.lat);
    },
    fromScreen(x: number, y: number): LatLng {
      const point = inner.unproject(x, y);
      return unproject(point.lng, point.lat);
    },
    setInteractive(enabled: boolean): void {
      inner.setInteractive(enabled);
    },
    onClick(handler): void {
      clickHandlers.push(handler);
    },
    onContextMenu(handler): void {
      contextHandlers.push(handler);
    },
    onViewChange(handler): void {
      viewHandlers.push(handler);
    },
    whenReady(): Promise<void> {
      return inner.whenReady();
    },
    destroy(): void {
      inner.destroy();
    },
  };
}

/**
 * 建"先用格网、随后换瓦片"的编辑地图。
 *
 * 返回**同步**可用：调用方拿到就能 `toScreen`，不需要处理 `Promise`。
 * 切换发生在内部，切换完成后 `onViewChange` 会被调一次，画布据此重排标记。
 */
export function createTilesEditorMap(
  host: HTMLElement,
  options: TilesEditorMapOptions,
): EditorMapController {
  let destroyed = false;
  const viewHandlers: Array<(view: MapView) => void> = [];
  const clickHandlers: Parameters<EditorMapController['onClick']>[0][] = [];
  const contextHandlers: Parameters<EditorMapController['onContextMenu']>[0][] = [];

  const grid: GridMapController = createGridMap(host, {
    center: options.center,
    zoom: options.zoom,
    coordinateSystem: 'wgs84',
    interactive: options.interactive,
    paintGrid: true,
    outline: options.outline ?? true,
    palette: options.palette,
    onViewChange: (view) => {
      options.onViewChange?.(view);
      for (const handler of viewHandlers) handler(view);
    },
    ...(options.onOutlineChange ? { onOutlineChange: options.onOutlineChange } : {}),
  });
  grid.onClick((lng, lat, at) => {
    for (const handler of clickHandlers) handler(lng, lat, at);
  });
  grid.onContextMenu((lng, lat, at) => {
    for (const handler of contextHandlers) handler(lng, lat, at);
  });

  /** 当前生效的实现。换图时整体替换（标记会跟着下一次 `onViewChange` 重排）。 */
  let current: EditorMapController = {
    kind: 'grid',
    fallback: true,
    getView: () => grid.getView(),
    setCenter: (lng, lat) => grid.setCenter(lng, lat),
    setZoom: (zoom) => grid.setZoom(zoom),
    fit: (points, fitOptions) => grid.fit(points, fitOptions),
    toScreen: (lng, lat) => grid.toScreen(lng, lat),
    fromScreen: (x, y) => grid.fromScreen(x, y),
    setInteractive: (enabled) => grid.setInteractive(enabled),
    onClick: () => undefined,
    onContextMenu: () => undefined,
    onViewChange: () => undefined,
    whenReady: () => Promise.resolve(),
    destroy: () => grid.destroy(),
  };

  const facade: EditorMapController = {
    get kind() {
      return current.kind === 'tiles' ? 'tiles' : 'grid';
    },
    get fallback() {
      return current.fallback;
    },
    getView: () => current.getView(),
    setCenter: (lng, lat) => current.setCenter(lng, lat),
    setZoom: (zoom) => current.setZoom(zoom),
    fit: (points, fitOptions) => current.fit(points, fitOptions),
    toScreen: (lng, lat) => current.toScreen(lng, lat),
    fromScreen: (x, y) => current.fromScreen(x, y),
    setInteractive: (enabled) => current.setInteractive(enabled),
    onClick: (handler) => {
      clickHandlers.push(handler);
      current.onClick(handler);
    },
    onContextMenu: (handler) => {
      contextHandlers.push(handler);
      current.onContextMenu(handler);
    },
    onViewChange: (handler) => {
      viewHandlers.push(handler);
      current.onViewChange(handler);
    },
    whenReady: () => current.whenReady(),
    destroy: () => current.destroy(),
  };

  void createBaseMap(host, {
    center: grid.getView(),
    zoom: grid.getView().zoom,
    interactive: options.interactive,
    paintFallback: true,
    // **故意不转发** `onViewChange`：这里给的是 GCJ-02 平面坐标，
    // 直接抛给调用方就违反了"对外一律 WGS84"的承诺。
    // 换图成功后由 `wrapInner` 注册的回调统一转发（已转 WGS84）。
  })
    .then((inner) => {
      if (destroyed) {
        inner.destroy();
        return;
      }
      // 换图前把当前视野交给新实现，避免"换完跳回初始位置"
      const view = grid.getView();
      const next = wrapInner(inner);
      next.setCenter(view.lng, view.lat);
      next.setZoom(view.zoom);
      // 站标记/连线依赖这些注册；`wrapInner` 内部已经把事件转成注册式
      for (const handler of clickHandlers) next.onClick(handler);
      for (const handler of contextHandlers) next.onContextMenu(handler);
      for (const handler of viewHandlers) next.onViewChange(handler);

      // 先销毁旧实现再换：两块底图叠着会让"哪张是底图"变得不可预期
      grid.destroy();
      current = next;
      options.onProviderChange?.(next.kind === 'tiles');
      // 触发一次重排：换图后容器结构与投影都变了
      const settled = next.getView();
      options.onViewChange?.(settled);
      for (const handler of viewHandlers) handler(settled);
    })
    .catch(() => {
      // `createBaseMap` 的契约是永不 reject；这里兜住将来改动引入的意外抛错。
      if (destroyed) return;
      options.onProviderChange?.(false);
    });

  const originalDestroy = facade.destroy;
  facade.destroy = (): void => {
    destroyed = true;
    originalDestroy();
  };

  return facade;
}
