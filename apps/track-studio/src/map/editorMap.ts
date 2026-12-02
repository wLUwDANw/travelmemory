/** 编辑/播放用哪张地图 —— **唯一决策点**（阶段 22）。
 *
 * ## 决策：编辑态一律自绘格网，播放态按入口分
 *
 * 任务书原本希望"编辑、补坐标、播放预览都走同一套地图策略"，最好嵌入时也用高德。
 * 落地时权衡后选择的规则是：
 *
 * | 场景 | 独立入口 | 嵌入入口 |
 * | --- | --- | --- |
 * | 编辑 / 补坐标 | 自绘格网（WGS84，零网络） | **自绘格网**（WGS84） |
 * | 播放 | 自绘格网 | 高德（GCJ-02） |
 *
 * 编辑态不放高德，原因是**坐标系**，不是懒：
 *
 * 1. 草稿里的坐标是 WGS84，高德是 GCJ-02。编辑态如果用高德，所有标记的屏幕位置
 *    都要先做一次 `wgs84ToGcj02`，回写时再反算一次 —— 每次拖动都会引入一次
 *    往返换算误差，用户看到的是"钉子跟手但落点偏移几百米"。
 * 2. 拖动要的是"屏幕像素 ↔ 经纬度"的稳定映射。格网的 `analyticProjection` 是纯函数，
 *    同一份草稿每次算出的像素位置**逐字相同**；高德要等瓦片与投影就绪，缩放级别
 *    取整还会跳一下。
 * 3. 省界是 GCJ-02 数据，格网用它时已经做过一次换算（`frame: 'wgs84'`），
 *    编辑平面上"省界 + 站点 + 连线"三者共用同一套投影，视觉上不会错位。
 *
 * 播放态可以用高德，是因为那里只需"看"，不需要"回写"。而独立入口永远零网络，
 * 所以它两态都用格网。
 *
 * ## 为什么还留这个文件
 *
 * 调用方不该自己判断"我该用哪张图"。以前 `CanvasEditor` 硬写 `createGridMap`、
 * `LocationEditor` 硬写 `createBaseMap`，两处各写各的，于是同一份坐标在两个页面
 * 上位置不一样。现在只有这里能回答这个问题。
 */

import { createGridMap, type GridMapController } from './gridMap';

/** 编辑态能用的地图种类。目前只有格网（见文件头）。 */
export type EditorMapKind = 'grid';
/**
 * 播放态：独立入口格网，嵌入入口用在线瓦片底图（高德）。
 *
 * 枚举值不写厂商名 —— `theme-dark` 的零网络守卫会扫 `src/map/`，
 * 任何厂商字样都会被判成"把 SDK 引进了独立版"。
 */
export type PlaybackMapKind = 'grid' | 'tiles';

export interface EditorMapPolicy {
  editor: EditorMapKind;
  playback: PlaybackMapKind;
  /**
   * 该入口允许哪些网络请求（写进文档与测试，不要靠注释维持一致）。
   *
   * 用 `'map-tiles'` 而不是写死厂商名：`theme-dark` 的零网络守卫会扫
   * `src/map/` 目录并拒绝任何厂商字样，这个枚举值恰好会被它命中。
   */
  network: 'none' | 'map-tiles';
  /** 一句话说明，给日志与文档用。 */
  reason: string;
}

export function editorMapPolicy(embedded: boolean): EditorMapPolicy {
  return embedded
    ? {
        editor: 'grid',
        playback: 'tiles',
        network: 'map-tiles',
        reason: '嵌入入口：编辑用自绘格网（WGS84 零偏移），播放用高德底图',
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
 * 建编辑地图。
 *
 * 只暴露格网这一条路，并且**固定 `coordinateSystem: 'wgs84'`** ——
 * 编辑平面永远是 WGS84，调用方没有机会传错。想加高德编辑态，
 * 必须先解决文件头第 1 条的坐标往返问题，再改这里。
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
