/** 把草稿 + journey + 省界折成 `buildHtmlShare` 的输入（阶段 22 重构版 6.0）。
 *
 * 这里是"输入层"：所有能提前算好的（弧长位置、路段配色、hover 文案、抽稀后的省界）
 * 都在生成时算完，HTML 运行时只做投影与绘制。
 */

import { haversine, invMercX, invMercY } from '@travelmemory/geo';
import { DEFAULT_TRANSPORT, TRANSPORT_STYLE } from '@travelmemory/trail';

import {
  draftToTrailPhotosInOrder,
  type EditableJourney,
} from '../core/editorModel';
import type { ProvinceCollection } from '../map/chinaOutline';
import { buildHoverCards, inspectRoute, inspectStop } from './inspect';
import type {
  HtmlShareInput,
  ShareOutlineRing,
  SharePointPayload,
  ShareRoutePayload,
} from './htmlShare';
import { blockCoordinate } from './model';

/** 轨迹采样上限：再多也只是让 HTML 变大，视觉上看不出差别。 */
const MAX_TRACK_SAMPLES = 900;
/** 省界抽稀后的总点数上限。 */
const MAX_OUTLINE_POINTS = 6000;

export interface ShareTrackSample {
  lat: number;
  lng: number;
  meters: number;
}

/** 确定性抽稀：按固定步长取样，末点必留。 */
function downsample<T>(items: readonly T[], limit: number): T[] {
  if (items.length <= limit) return [...items];
  const step = Math.ceil(items.length / limit);
  const out: T[] = [];
  for (let index = 0; index < items.length; index += step) out.push(items[index]);
  const last = items[items.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

/** 最近采样点的弧长（用于点位的 `arcPosition`）。 */
function nearestMeters(samples: readonly ShareTrackSample[], lat: number, lng: number): number {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const sample of samples) {
    const distance = (sample.lat - lat) ** 2 + (sample.lng - lng) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = sample.meters;
    }
  }
  return best;
}

/** 省界：按轨迹 bbox 外扩裁剪 + 确定性抽稀。 */
export function outlineForShare(
  collection: ProvinceCollection | null,
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number } | null,
): ShareOutlineRing[] {
  if (!collection) return [];
  const padLat = bounds ? Math.max((bounds.maxLat - bounds.minLat) * 0.4, 0.5) : 0;
  const padLng = bounds ? Math.max((bounds.maxLng - bounds.minLng) * 0.4, 0.5) : 0;
  const box = bounds
    ? {
        minLat: bounds.minLat - padLat,
        maxLat: bounds.maxLat + padLat,
        minLng: bounds.minLng - padLng,
        maxLng: bounds.maxLng + padLng,
      }
    : null;

  const rings: ShareOutlineRing[] = [];
  let budget = MAX_OUTLINE_POINTS;
  for (const feature of collection.features) {
    const geometry = feature.geometry;
    const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    for (const polygon of polygons) {
      for (const ring of polygon) {
        if (budget <= 0) break;
        // 先判**整环**与视野是否相交：只保留落在框内的点会把"穿过视野的省界"
        // 直接删空（用户看到的就是"没有轮廓"）。相交就整环保留，让画布自己裁。
        let intersects = !box;
        if (box) {
          for (const pair of ring) {
            if (
              pair[1] >= box.minLat &&
              pair[1] <= box.maxLat &&
              pair[0] >= box.minLng &&
              pair[0] <= box.maxLng
            ) {
              intersects = true;
              break;
            }
          }
        }
        if (!intersects) continue;
        const points: [number, number][] = ring.map((pair) => [pair[0], pair[1]]);
        if (points.length < 3) continue;
        const simplified = downsample(points, Math.max(24, Math.floor(budget / 4)));
        budget -= simplified.length;
        rings.push({ points: simplified });
      }
    }
  }
  return rings;
}

/** 主入口：草稿 + journey + 省界 → HTML 输入。 */
export function htmlShareInputFromDraft(
  draft: EditableJourney,
  journey: { track: readonly { mx: number; my: number; s: number }[]; totalMeters: number },
  outline: ProvinceCollection | null = null,
): HtmlShareInput {
  const trail = draftToTrailPhotosInOrder(draft);
  const rawTrack: ShareTrackSample[] = journey.track.map((sample) => ({
    lat: invMercY(sample.my),
    lng: invMercX(sample.mx),
    meters: sample.s,
  }));
  const track = downsample(rawTrack, MAX_TRACK_SAMPLES);

  const cards = buildHoverCards(
    trail.map((item) => ({
      id: item.id,
      placeName: item.placeName,
      lat: item.lat,
      lng: item.lng,
      transportToNext: item.transportToNext,
    })),
    (a, b) => haversine(a.lat, a.lng, b.lat, b.lng),
    (id) => {
      const stopId = id.startsWith('virtual:') ? id.slice('virtual:'.length) : null;
      return draft.stops.find((stop) =>
        stopId ? stop.id === stopId : stop.photos.some((photo) => photo.id === id),
      ) ?? null;
    },
  );

  const points: SharePointPayload[] = [];
  for (const item of trail) {
    const stop = draft.stops.find((entry) =>
      item.id.startsWith('virtual:')
        ? entry.id === item.id.slice('virtual:'.length)
        : entry.photos.some((photo) => photo.id === item.id),
    );
    if (!stop) continue;
    const point = blockCoordinate(stop);
    if (!point) continue;
    points.push({
      id: item.id,
      kind: stop.blockKind === 'virtual' ? 'virtual' : 'place',
      ...(stop.virtualType ? { virtualType: stop.virtualType } : {}),
      name: item.placeName ?? stop.name,
      ...(stop.note ? { note: stop.note } : {}),
      lat: point.lat,
      lng: point.lng,
      thumb: item.thumb ?? '',
      multi: stop.photos.length > 1,
      arcPosition: nearestMeters(track, point.lat, point.lng),
      card: cards.get(item.id) ?? inspectStop(stop),
    });
  }

  const routes: ShareRoutePayload[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const from = points[index];
    const to = points[index + 1];
    const mode = (trail[index]?.transportToNext ?? DEFAULT_TRANSPORT) as keyof typeof TRANSPORT_STYLE;
    const style = TRANSPORT_STYLE[mode] ?? TRANSPORT_STYLE[DEFAULT_TRANSPORT];
    const startMeters = Math.min(from.arcPosition, to.arcPosition);
    const endMeters = Math.max(from.arcPosition, to.arcPosition);
    routes.push({
      from: from.id,
      to: to.id,
      mode,
      color: style.color,
      dash: [...style.dash],
      distance: haversine(from.lat, from.lng, to.lat, to.lng),
      startMeters,
      endMeters,
      card:
        cards.get(`route:${from.id}->${to.id}`) ??
        inspectRoute({
          mode: trail[index]?.transportToNext ?? DEFAULT_TRANSPORT,
          fromName: from.name,
          toName: to.name,
          distanceM: haversine(from.lat, from.lng, to.lat, to.lng),
        }),
    });
  }

  const bounds = points.length
    ? {
        minLat: Math.min(...points.map((p) => p.lat)),
        maxLat: Math.max(...points.map((p) => p.lat)),
        minLng: Math.min(...points.map((p) => p.lng)),
        maxLng: Math.max(...points.map((p) => p.lng)),
      }
    : null;

  return {
    draft,
    points,
    routes,
    track,
    totalMeters: journey.totalMeters,
    // 12 秒播完：与 App 演示的默认节奏接近，太短会看不清
    durationMs: 12000,
    outline: outlineForShare(outline, bounds),
  };
}

