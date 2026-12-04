/** 画布编辑器的坐标换算（阶段 18 / W18-3）。
 *
 * ## 为什么单独一个文件
 *
 * 画布上的站点标记是**叠在 canvas 之上的 DOM**：canvas 由 `gridMap` 画，
 * 标记要自己算出屏幕位置。这个换算如果写在组件里，就只有"渲染整个组件 + 造一个
 * 真实的 2d context"才能测 —— 而 jsdom 没有 canvas。
 *
 * 抽成纯函数之后，`screenToWgs84 ∘ stopToScreen = 恒等` 这类性质可以直接断言，
 * 组件只负责"把结果放到 style.left/top"。
 *
 * ## 平面口径
 *
 * 编辑画布用 `coordinateSystem: 'wgs84'`（见 `CanvasEditor`）：底图的省界会被换成
 * WGS84 再画，所以这里的平面坐标就是 WGS84 的墨卡托投影，**不需要 GCJ 偏移**。
 * 如果哪天画布改成 GCJ 平面，这两个函数必须跟着换，否则标记会整体偏 500m。
 */

import { invMercX, invMercY, mercX, mercY } from '@travelmemory/geo';
import type { Projection } from '@travelmemory/trail';

import type { FitOptions, LatLng } from '../map/types';

export interface ScreenPoint {
  x: number;
  y: number;
}

/** 显式"把视野装进这些点"的信号（阶段 22.3）。
 *
 * ## 为什么需要它
 *
 * 用户报的是"放第一张照片到地图上时会突然放得非常大，视图应该只有用户自己操控"。
 * 根因是画布里有一个 `[draft, size, mapReady]` 的被动 effect：草稿一变就想
 * "把视野装进去"。于是补坐标、移动照片、撤销、甚至布局抖动，都会把用户刚调好的
 * 视野冲掉。
 *
 * 现在只剩一条通路：**调用方显式加一**，并说明理由。理由进测试断言，
 * 不进用户文案。
 */
export type FitReason =
  | 'source-selected'
  | 'import-with-coords'
  | 'fit-all'
  | 'locate-explicit'
  | 'initial-mount';

export interface FitSignal {
  seq: number;
  reason: FitReason;
}

/** 与 `map/types` 同一个形状；本地 re-export 是为了不让老调用方改 import。 */
export type { LatLng };

/** WGS84 → 画布像素（与 `analyticProjection` 的公式逐字一致）。 */
export function stopToScreen(lng: number, lat: number, proj: Projection): ScreenPoint {
  return {
    x: proj.ox + (mercX(lng) - proj.cx) * proj.scaleX,
    y: proj.oy + (mercY(lat) - proj.cy) * proj.scaleY,
  };
}

/** 画布像素 → WGS84（`stopToScreen` 的逆）。 */
export function screenToWgs84(proj: Projection, x: number, y: number): LatLng {
  const mx = proj.cx + (x - proj.ox) / proj.scaleX;
  const my = proj.cy + (y - proj.oy) / proj.scaleY;
  return { lng: invMercX(mx), lat: invMercY(my) };
}

/**
 * 把一组坐标装进视口：返回中心 + 缩放（阶段 22.1，`fitStops` 的实现）。
 *
 * ## 与 `viewForStops` 的关系
 *
 * `viewForStops` 是它的老名字，语义只有"初始视野"。现在**选来源、导入照片、
 * 点「回到全程」** 都要 fit 到同一份东西，所以把"留白 / 上下限"抽成参数，
 * 一处实现、三处调用 —— 三份各自算一遍的话，同一个行程在地图上会跳三下。
 *
 * ## 几个边界
 *
 * - 没有点：回落到"看中国全域"，且**不**声称这是 fit（调用方应自己表达空态）；
 * - 只有一个点：给 `maxZoom`（默认 16），不无限放大 —— 一个点放大到 20 级
 *   屏幕上只有一片灰，用户会以为地图坏了；
 * - `padding` 是**单边**留白：浮层 chip 与底部 dock 都压在边缘，不留会把首末站
 *   塞到按钮底下。
 */
export function fitView(
  points: readonly LatLng[],
  viewport: { width: number; height: number } = { width: 1280, height: 800 },
  options: FitOptions = {},
): { center: LatLng; zoom: number } {
  const padding = options.padding ?? 48;
  const maxZoom = options.maxZoom ?? 16;
  const minZoom = options.minZoom ?? 3;
  const singleZoom = options.singleZoom ?? 14;

  if (points.length === 0) return { center: { lng: 104.2, lat: 35.6 }, zoom: 4.4 };

  let minLng = points[0].lng;
  let maxLng = points[0].lng;
  let minLat = points[0].lat;
  let maxLat = points[0].lat;
  for (const point of points) {
    if (!Number.isFinite(point.lng) || !Number.isFinite(point.lat)) continue;
    minLng = Math.min(minLng, point.lng);
    maxLng = Math.max(maxLng, point.lng);
    minLat = Math.min(minLat, point.lat);
    maxLat = Math.max(maxLat, point.lat);
  }
  const center = { lng: (minLng + maxLng) / 2, lat: (minLat + maxLat) / 2 };
  const spanX = mercX(maxLng) - mercX(minLng);
  // `mercY` 是**屏幕向下**的（纬度越高 y 越小），所以这里取绝对值
  const spanY = Math.abs(mercY(maxLat) - mercY(minLat));

  // `scale = 256 * 2^zoom`（见 `analyticProjection`）：把包围盒装进可用视口反解 zoom。
  const usableW = Math.max(64, viewport.width - padding * 2);
  const usableH = Math.max(64, viewport.height - padding * 2);
  const fitX = spanX > 0 ? usableW / spanX : Number.POSITIVE_INFINITY;
  const fitY = spanY > 0 ? usableH / spanY : Number.POSITIVE_INFINITY;
  const scale = Math.min(fitX, fitY);
  if (!Number.isFinite(scale)) {
    // 只有一个点（或所有点重合）：给一个"能看清街道"的级别，别放大到失真
    return { center, zoom: Math.min(maxZoom, singleZoom) };
  }
  const zoom = Math.log2(scale / 256);
  return { center, zoom: Math.max(minZoom, Math.min(maxZoom, zoom)) };
}

/**
 * 一组站点坐标的初始视野（中心 + 建议缩放）。
 *
 * 保留这个名字是因为播放页与既有测试都按它调用；实现已收敛到 `fitView`，
 * 老行为（单边 80px 留白）由这里的默认值维持。
 */
export function viewForStops(
  points: readonly LatLng[],
  viewport: { width: number; height: number } = { width: 1280, height: 800 },
  fallbackZoom = 4.4,
): { center: LatLng; zoom: number } {
  if (points.length === 0) return { center: { lng: 104.2, lat: 35.6 }, zoom: fallbackZoom };
  // `singleZoom: 12` 是阶段 18 的既有行为（单站时看得到周围街区）；
  // 改它会动到播放页的初始视野，不是本阶段要改的东西
  return fitView(points, viewport, { padding: 80, maxZoom: 16, minZoom: 3, singleZoom: 12 });
}
