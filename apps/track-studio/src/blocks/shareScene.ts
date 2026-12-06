/** 分享页的几何内核（阶段 22 重构版 6.0）。
 *
 * 这些函数是**唯一口径**：单测断它们，HTML 运行时按同一份算法内联。
 * 之所以不直接内联 TS：单文件 HTML 里只能有 JS；所以这里保持函数短小、
 * 无闭包依赖，HTML 侧是逐行对应的一份实现（见 `htmlShare.ts` 的 runtime）。
 */

export interface ShareTrackSample {
  lat: number;
  lng: number;
  meters: number;
}

export interface ShareView {
  centerLat: number;
  centerLng: number;
  /** 经度跨度（度）。 */
  spanLng: number;
  /** 纬度跨度（度）。 */
  spanLat: number;
}

/** 弧长 → 当前米数。 */
export function currentMeters(progress: number, totalMeters: number): number {
  const clamped = Math.max(0, Math.min(1, progress));
  return clamped * Math.max(0, totalMeters);
}

/** 在采样点里二分，再线性插值经纬度。 */
export function pointAtMeters(
  samples: readonly ShareTrackSample[],
  meters: number,
): { lat: number; lng: number } | null {
  if (samples.length === 0) return null;
  if (meters <= samples[0].meters) return { lat: samples[0].lat, lng: samples[0].lng };
  const last = samples[samples.length - 1];
  if (meters >= last.meters) return { lat: last.lat, lng: last.lng };

  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].meters <= meters) lo = mid;
    else hi = mid;
  }
  const a = samples[lo];
  const b = samples[hi];
  const span = b.meters - a.meters;
  const t = span > 0 ? (meters - a.meters) / span : 0;
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

/** 按弧长截断：返回已走轨迹（末点就是当前点）。 */
export function trackUntilMeters(
  samples: readonly ShareTrackSample[],
  meters: number,
): ShareTrackSample[] {
  const out: ShareTrackSample[] = [];
  for (const sample of samples) {
    if (sample.meters > meters) break;
    out.push(sample);
  }
  const head = pointAtMeters(samples, meters);
  if (head && (out.length === 0 || out[out.length - 1].meters < meters)) {
    out.push({ lat: head.lat, lng: head.lng, meters });
  }
  return out;
}

/** 全景取景：框住全部点 + 胶囊留白。 */
export function viewForPanorama(
  points: readonly { lat: number; lng: number }[],
  aspect: number,
  padding = 0.18,
): ShareView {
  if (points.length === 0) {
    return { centerLat: 35, centerLng: 105, spanLng: 30, spanLat: 20 };
  }
  let minLat = points[0].lat;
  let maxLat = points[0].lat;
  let minLng = points[0].lng;
  let maxLng = points[0].lng;
  for (const point of points) {
    minLat = Math.min(minLat, point.lat);
    maxLat = Math.max(maxLat, point.lat);
    minLng = Math.min(minLng, point.lng);
    maxLng = Math.max(maxLng, point.lng);
  }
  // 单点 / 共线：给一个最小跨度，避免除零与"贴脸"
  const spanLatRaw = Math.max(maxLat - minLat, 0.02);
  const spanLngRaw = Math.max(maxLng - minLng, 0.02 * Math.max(aspect, 0.5));
  let spanLat = spanLatRaw * (1 + padding * 2);
  let spanLng = spanLngRaw * (1 + padding * 2);
  // 按窗口比例补齐：否则窄窗口会把左右胶囊切掉
  if (spanLng / spanLat < aspect) spanLng = spanLat * aspect;
  else spanLat = spanLng / aspect;
  return {
    centerLat: (minLat + maxLat) / 2,
    centerLng: (minLng + maxLng) / 2,
    spanLat,
    spanLng,
  };
}

/** 跟随取景：中心是当前点，跨度取全景的 45%（有上下限）。 */
export function viewForFollow(
  center: { lat: number; lng: number },
  panorama: ShareView,
): ShareView {
  const spanLat = Math.max(panorama.spanLat * 0.45, 0.02);
  const spanLng = Math.max(panorama.spanLng * 0.45, 0.02);
  return { centerLat: center.lat, centerLng: center.lng, spanLat, spanLng };
}

export interface ShareHitPoint {
  id: string;
  lat: number;
  lng: number;
  kind: 'place' | 'virtual';
}

/** 屏幕坐标 → 命中（先胶囊倒序，再 14px 轨迹带）。 */
export function hitTestShare(
  pointer: { x: number; y: number },
  screenPoints: readonly { id: string; kind: 'place' | 'virtual'; x: number; y: number; w: number; h: number }[],
  screenTrack: readonly { x: number; y: number }[],
): { kind: 'place' | 'virtual' | 'route'; id: string } | null {
  for (let index = screenPoints.length - 1; index >= 0; index -= 1) {
    const point = screenPoints[index];
    if (
      pointer.x >= point.x - point.w / 2 &&
      pointer.x <= point.x + point.w / 2 &&
      pointer.y >= point.y - point.h &&
      pointer.y <= point.y
    ) {
      return { kind: point.kind, id: point.id };
    }
  }
  for (let index = 0; index < screenTrack.length - 1; index += 1) {
    const a = screenTrack[index];
    const b = screenTrack[index + 1];
    if (distanceToSegment(pointer.x, pointer.y, a.x, a.y, b.x, b.y) <= 7) {
      return { kind: 'route', id: `route:${index}` };
    }
  }
  return null;
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  if (len === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}
