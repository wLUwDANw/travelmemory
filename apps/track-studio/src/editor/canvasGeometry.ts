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

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface LatLng {
  lng: number;
  lat: number;
}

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
 * 一组站点坐标的初始视野（中心 + 建议缩放）。
 *
 * 没有坐标时回落到"看中国全域"（与补点页 `DEFAULT_VIEW` 同一组数，避免两个页面
 * 打开时视野差一截）。只有一站时给一个近距离的固定缩放，否则 `span = 0` 会除零。
 */
export function viewForStops(
  points: readonly LatLng[],
  viewport: { width: number; height: number } = { width: 1280, height: 800 },
  fallbackZoom = 4.4,
): { center: LatLng; zoom: number } {
  if (points.length === 0) return { center: { lng: 104.2, lat: 35.6 }, zoom: fallbackZoom };
  let minLng = points[0].lng;
  let maxLng = points[0].lng;
  let minLat = points[0].lat;
  let maxLat = points[0].lat;
  for (const point of points) {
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
  const usableW = Math.max(120, viewport.width - 160);
  const usableH = Math.max(120, viewport.height - 160);
  const fitX = spanX > 0 ? usableW / spanX : Number.POSITIVE_INFINITY;
  const fitY = spanY > 0 ? usableH / spanY : Number.POSITIVE_INFINITY;
  const scale = Math.min(fitX, fitY);
  if (!Number.isFinite(scale)) {
    // 只有一个点（或所有点重合）：给一个"能看清街道"的固定级别
    return { center, zoom: 12 };
  }
  const zoom = Math.log2(scale / 256);
  return { center, zoom: Math.max(3, Math.min(16, zoom)) };
}
