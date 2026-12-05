/** 把草稿折成 `buildHtmlShare` 的输入（两个 App 共用，避免各写一份）。 */

import { haversine } from '@travelmemory/geo';

import { draftToTrailPhotosInOrder, type EditableJourney } from '../core/editorModel';
import { buildHoverCards, formatCoord, inspectRoute } from './inspect';
import { inspectStop } from './inspect';
import type { HtmlShareInput, HtmlSharePhoto, HtmlShareRoute } from './htmlShare';
import { blockCoordinate } from './model';

export function htmlShareInputFromDraft(draft: EditableJourney): HtmlShareInput {
  const trail = draftToTrailPhotosInOrder(draft);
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

  const photos: HtmlSharePhoto[] = [];
  for (const item of trail) {
    const stop = draft.stops.find((entry) =>
      item.id.startsWith('virtual:')
        ? entry.id === item.id.slice('virtual:'.length)
        : entry.photos.some((photo) => photo.id === item.id),
    );
    if (!stop) continue;
    const point = blockCoordinate(stop);
    if (!point) continue;
    photos.push({
      id: item.id,
      thumb: item.thumb ?? '',
      kind: stop.blockKind === 'virtual' ? 'virtual' : 'place',
      ...(stop.virtualType ? { virtualType: stop.virtualType } : {}),
      card: cards.get(item.id) ?? inspectStop(stop),
      lat: point.lat,
      lng: point.lng,
    });
  }

  const routes: HtmlShareRoute[] = [];
  for (let i = 0; i < photos.length - 1; i += 1) {
    const from = photos[i];
    const to = photos[i + 1];
    const id = `route:${from.id}->${to.id}`;
    routes.push({
      fromId: from.id,
      toId: to.id,
      mode: trail[i]?.transportToNext ?? 'drive',
      card:
        cards.get(id) ??
        inspectRoute({
          mode: (trail[i]?.transportToNext as never) ?? 'drive',
          fromName: from.card.title,
          toName: to.card.title,
          distanceM: haversine(from.lat, from.lng, to.lat, to.lng),
        }),
    });
  }

  return { draft, photos, routes };
}

/** 供测试与调试：坐标文案。 */
export { formatCoord };
