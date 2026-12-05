/** 悬浮信息卡的**文案规则**（阶段 22 重构版 §8）——纯函数，可单独断言。
 *
 * 三条规则都是从用户的抱怨里长出来的：
 *
 * 1. **一张照片时不写"共 1 张"** —— 那是噪声，不是信息；
 * 2. **虚拟点不显示文件名/组名** —— 它的标题是图标名（"住宿"），第二行才是用户补充；
 * 3. **轨迹不显示预计时长** —— 我们没有路网，算出来的时长是编的。给直线距离。
 */

import {
  DEFAULT_TRANSPORT,
  TRANSPORT_STYLE,
  type TransportMode,
} from '@travelmemory/trail';

import type { EditableStop } from '../core/editorModel';
import { blockCoordinate, isVirtualStop } from './model';
import { virtualIcon } from './icons';

export interface InspectCard {
  title: string;
  /** 没有内容时**整行不渲染**（不是渲染一个空 div）。 */
  subtitle?: string;
  /** 第三行：坐标（4 位小数）或距离。 */
  detail?: string;
  /** 读屏用：把三行串成一句话。 */
  ariaLabel: string;
}

/** 坐标文案：固定 4 位小数，等宽字体由样式负责。 */
export function formatCoord(lat?: number, lng?: number, digits = 4): string {
  if (typeof lat !== 'number' || typeof lng !== 'number') return '未定位';
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '未定位';
  return `${lat.toFixed(digits)}, ${lng.toFixed(digits)}`;
}

/** 距离：< 1km 用米，否则一位小数的公里。 */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '距离未知';
  if (meters < 1000) return `直线 ${Math.round(meters)} m`;
  return `直线 ${(meters / 1000).toFixed(1)} km`;
}

/** 照片地点：「赛里木湖」/ 仅多张时「共 N 张」/ 坐标。 */
export function inspectPlace(stop: EditableStop): InspectCard {
  const point = blockCoordinate(stop);
  const count = stop.photos.length;
  const title = stop.name.trim().length > 0 ? stop.name : '未命名地点';
  const subtitle = count > 1 ? `共 ${count} 张照片` : undefined;
  const detail = formatCoord(point?.lat, point?.lng);
  return {
    title,
    ...(subtitle ? { subtitle } : {}),
    detail,
    ariaLabel: `${title}${subtitle ? `，${subtitle}` : ''}，${detail}`,
  };
}

/** 虚拟点：图标名 / 用户补充（一行）/ 坐标。 */
export function inspectVirtual(stop: EditableStop): InspectCard {
  const icon = virtualIcon(stop.virtualType);
  const point = blockCoordinate(stop);
  const note = (stop.note ?? '').trim();
  const detail = formatCoord(point?.lat, point?.lng);
  return {
    title: icon.label,
    ...(note.length > 0 ? { subtitle: note } : {}),
    detail,
    ariaLabel: `${icon.label}${note ? `，${note}` : ''}，${detail}`,
  };
}

/** 轨迹线：交通方式 / A → B / 直线距离。 */
export function inspectRoute(input: {
  mode: TransportMode | null;
  fromName: string;
  toName: string;
  distanceM: number;
}): InspectCard {
  const mode = input.mode ?? DEFAULT_TRANSPORT;
  const label = input.mode === null ? '待补轨迹' : TRANSPORT_STYLE[mode].label;
  const detail = input.mode === null ? '还没选交通方式' : formatDistance(input.distanceM);
  const subtitle = `${input.fromName} → ${input.toName}`;
  return {
    title: label,
    subtitle,
    detail,
    ariaLabel: `${label}，${subtitle}，${detail}`,
  };
}

/** 按块类型分派（组件只调这一个）。 */
export function inspectStop(stop: EditableStop): InspectCard {
  return isVirtualStop(stop) ? inspectVirtual(stop) : inspectPlace(stop);
}

/**
 * 演示画布用的一份"id → 卡片"表（阶段 22 重构版 5.0 §5）。
 *
 * 为什么在 App 侧一次建好：画布每帧只做几何命中，不该在 pointermove 里去
 * 查草稿、算距离、拼文案。文案仍然全部来自 `inspect.ts`，与积木列表逐字一致。
 *
 * key 的三种形态：
 * - 照片 id（`p1`）
 * - 虚拟点合成 id（`virtual:s1`）
 * - 路段 id（`route:p1->p2`，两端都是**轨迹点 id**）
 */
export function buildHoverCards(
  photos: readonly {
    id: string;
    placeName?: string;
    lat: number | null;
    lng: number | null;
    transportToNext?: string;
  }[],
  distance: (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => number,
  stopOf: (id: string) => EditableStop | null,
): Map<string, InspectCard> {
  const cards = new Map<string, InspectCard>();
  photos.forEach((photo, index) => {
    const stop = stopOf(photo.id);
    if (stop) cards.set(photo.id, inspectStop(stop));
    else {
      const detail = formatCoord(photo.lat ?? undefined, photo.lng ?? undefined);
      cards.set(photo.id, {
        title: photo.placeName ?? '地点',
        detail,
        ariaLabel: `${photo.placeName ?? '地点'}，${detail}`,
      });
    }

    const next = photos[index + 1];
    if (!next) return;
    const a = photo.lat !== null && photo.lng !== null ? { lat: photo.lat, lng: photo.lng } : null;
    const b = next.lat !== null && next.lng !== null ? { lat: next.lat, lng: next.lng } : null;
    const meters = a && b ? distance(a, b) : Number.NaN;
    cards.set(
      `route:${photo.id}->${next.id}`,
      inspectRoute({
        mode: (photo.transportToNext as never) ?? 'drive',
        fromName: photo.placeName ?? '?',
        toName: next.placeName ?? '?',
        distanceM: meters,
      }),
    );
  });
  return cards;
}
