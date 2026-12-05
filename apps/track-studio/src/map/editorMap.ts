/** 编辑/播放用哪张地图 —— **唯一决策点**（阶段 22 / 22.1）。
 *
 * ## 决策表（阶段 22.1 定稿）
 *
 * | 场景 | 独立入口 | 嵌入入口 |
 * | --- | --- | --- |
 * | 编辑 / 补坐标 | 自绘格网（WGS84，零网络） | **在线瓦片底图（GCJ-02）** |
 * | 播放 | 自绘格网 | 在线瓦片底图 |
 * | 失败 / 无 Key | — | 降级为格网 + 一行可读提示 |
 *
 * 阶段 22 曾经把嵌入编辑态也钉在格网上，理由是"坐标往返会漂"。那个担心是真的，
 * 但**解法不是不用瓦片**，而是把换算关进适配层（`src/online/tilesMap.ts`）：
 * 对外只有 WGS84，瓦片侧只在 `toScreen/fromScreen` 两个点上各转一次，不累积。
 * 用户的判断更直接：主应用里用高德看地图，点「轨迹演示」进去却换了一张自绘格网，
 * 那不是"降级"，那是"走错应用了"。
 *
 * ## 这个文件为什么不 import 瓦片实现
 *
 * `src/map/` 在独立版的零网络守卫扫描范围内（见 `theme-dark/entry.test.ts`）——
 * 这里出现任何联网实现都会让"独立版全程离线"这条承诺失守。所以：
 *
 * - 本文件只做**策略判断**（`editorMapPolicy`）与**零网络实现**（`createEditorMap`）；
 * - 要联网的那条路由入口 App 通过 `mapFactory` 注入（`src/online/tilesMap.ts`）。
 *
 * 这样"选哪张图"仍然是一个函数说了算，而"联网代码"只在嵌入入口的产物里。
 */

import { createGridMap, type GridMapController } from './gridMap';
import type { EditorMapController, MapFactory, MapKindId } from './types';

/** 编辑态能用的地图种类。 */
export type EditorMapKind = MapKindId;
/** 播放态与编辑态同源：同一入口不该出现"编辑是 A、播放是 B"的错位。 */
export type PlaybackMapKind = MapKindId;

export interface EditorMapPolicy {
  editor: EditorMapKind;
  playback: PlaybackMapKind;
  /**
   * 该入口允许哪些网络请求。
   *
   * 用 `'map-tiles'` 而不是写死厂商名：零网络守卫会扫 `src/map/`，
   * 任何厂商字样都会被判成"把 SDK 引进了独立版"。
   */
  network: 'none' | 'map-tiles';
  /** 一句话说明，给日志与文档用。 */
  reason: string;
}

export function editorMapPolicy(embedded: boolean): EditorMapPolicy {
  return embedded
    ? {
        editor: 'tiles',
        playback: 'tiles',
        network: 'map-tiles',
        reason: '嵌入入口：编辑、补坐标、播放都用同一条在线底图，与主应用一致',
      }
    : {
        editor: 'grid',
        playback: 'grid',
        network: 'none',
        reason: '独立入口：编辑与播放都用自绘格网，全程零网络',
      };
}

export interface CreateEditorMapOptions {
  center: { lng: number; lat: number };
  zoom: number;
  interactive: boolean;
  /** 配色（`'dark'` 独立版 / `'light'` 嵌入版）。 */
  palette: 'dark' | 'light';
  /** 是否尝试加载本地省界（默认 true）。 */
  outline?: boolean;
  onOutlineChange?: (ready: boolean) => void;
  onViewChange?: (view: { lng: number; lat: number; zoom: number }) => void;
}

/**
 * 建**零网络**编辑地图（自绘格网）。
 *
 * 固定 `coordinateSystem: 'wgs84'`：编辑平面的坐标就是草稿的坐标，
 * 不需要任何基准换算 —— 这是"拖动跟手、落点不漂"的前提。
 * 需要瓦片底图的入口请用 `MapFactory` 注入（见文件头）。
 */
export function createEditorMap(
  host: HTMLElement,
  options: CreateEditorMapOptions,
): GridMapController {
  return createGridMap(host, {
    center: options.center,
    zoom: options.zoom,
    coordinateSystem: 'wgs84',
    interactive: options.interactive,
    paintGrid: true,
    outline: options.outline ?? true,
    palette: options.palette,
    ...(options.onOutlineChange ? { onOutlineChange: options.onOutlineChange } : {}),
    ...(options.onViewChange ? { onViewChange: options.onViewChange } : {}),
  });
}

/** 默认工厂（独立入口）：就是上面那个格网。 */
export const gridMapFactory: MapFactory = (host, options) =>
  createEditorMap(host, {
    center: options.center,
    zoom: options.zoom,
    interactive: options.interactive,
    palette: options.palette,
    ...(options.outline !== undefined ? { outline: options.outline } : {}),
    ...(options.onViewChange ? { onViewChange: options.onViewChange } : {}),
    ...(options.onOutlineChange ? { onOutlineChange: options.onOutlineChange } : {}),
  });

/** 便于调用方断言"我拿到的是不是格网"。 */
export function isGridController(controller: EditorMapController): boolean {
  return controller.kind === 'grid';
}
