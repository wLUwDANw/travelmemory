/** 演示的两种相机语义（阶段 22 重构版 2.0 §7）。
 *
 * ## 为什么需要一份纯函数
 *
 * 两个播放舞台（深色内联版、浅色独立版）各有自己的主循环，如果"全景该用多大
 * 缩放"各自算一遍，两边的画面一定不一样：一个把轨迹罩住、另一个把边缘切掉。
 * 取景是纯几何，抽出来算一次，两边只负责"按这个中心与缩放去画"。
 *
 * ## 平面口径
 *
 * 入参点是**投影所在平面**的点。两份播放舞台的投影都是 GCJ-02（底图是高德），
 * 所以调用方先 `wgs84ToGcj02` 再传进来 —— 本函数不认识坐标系，只做包围盒与缩放。
 */

import { mercX, mercY } from '@travelmemory/geo';

export type CameraMode = 'follow' | 'panorama';

export interface PanoramaView {
  /** 包围盒中心（调用方的平面口径）。 */
  center: { lng: number; lat: number };
  /** 刚好装下全部点的缩放（`analyticProjection` 的 zoom 口径）。 */
  zoom: number;
}

/** 与内核 `TILE_SIZE` 同值：`scale = TILE_SIZE * 2^zoom`。 */
const TILE_SIZE = 256;
const MIN_ZOOM = 3;
const MAX_ZOOM = 18;

/**
 * 取景：把全部点装进 `width×height`，四周留 `padding` 像素。
 *
 * 只有 0 个点时返回 `null`（调用方保持跟随即可，不猜一个"中国全图"）；
 * 只有 1 个点时给一个"看得清周边"的固定缩放，而不是无穷大。
 */
export function panoramaView(
  points: readonly { lat: number; lng: number }[],
  width: number,
  height: number,
  padding = 72,
): PanoramaView | null {
  const valid = points.filter(
    (point) => Number.isFinite(point.lat) && Number.isFinite(point.lng),
  );
  if (valid.length === 0) return null;
  if (valid.length === 1) {
    return { center: { ...valid[0] }, zoom: 11 };
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of valid) {
    const x = mercX(point.lng);
    const y = mercY(point.lat);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }

  const usableW = Math.max(40, width - padding * 2);
  const usableH = Math.max(40, height - padding * 2);
  const spanX = Math.max(maxX - minX, 1e-9);
  const spanY = Math.max(maxY - minY, 1e-9);
  const scale = Math.min(usableW / spanX, usableH / spanY);
  const zoom = Math.log2(scale / TILE_SIZE);

  // 中心用"墨卡托中点"再反算纬度：直接平均纬度会在高纬偏出去
  const centerLng = inverseMercX((minX + maxX) / 2);
  const centerLat = inverseMercY((minY + maxY) / 2);

  return {
    center: { lng: centerLng, lat: centerLat },
    zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom)),
  };
}

/* 与 `@travelmemory/geo` 的 `invMercX/invMercY` 同一口径（这里不引入更多导出面） */
function inverseMercX(x: number): number {
  return (x - 0.5) * 360;
}

function inverseMercY(y: number): number {
  const n = Math.PI * (1 - 2 * y);
  return (180 / Math.PI) * Math.atan(Math.sinh(n));
}
