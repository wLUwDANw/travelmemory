/** 照片托盘（阶段 22）：一张缩略图墙，浮在画布左侧。
 *
 * ## 为什么要有它
 *
 * 阶段 20 的嵌入版有一个真实缺口：主应用把照片传进来以后，**没有坐标的照片
 * 不会出现在画布上**（画布只画有落点的站点）。用户看到"10 张照片进来，地图上只有 3 个点"，
 * 却找不到另外 7 张 —— 他得去另一个页面（补坐标页）才能看见它们。
 *
 * 托盘把"所有照片"摆在一个固定的地方：有坐标的带定位角标，没坐标的标「待定位」。
 * 点一张没坐标的，就进入"在地图上点一下给它定个位置"的状态（不再跳页面）。
 *
 * ## 为什么点一下不是"选中并打开详情"
 *
 * 两件事分开：
 * - **点已定位的照片**：选中（高亮），画布上对应的站点跟着高亮；
 * - **点未定位的照片**：直接进入补坐标状态（这是它唯一有意义的动作）。
 *
 * 一个缩略图点击做两件事会让人猜不到结果；分成"有坐标/没坐标"两种行为，
 * 从照片自己身上的角标就能看出来会怎样。
 */

import { useEffect, useRef } from 'react';

import type { EditableJourney } from '../core/editorModel';

export interface PhotoTrayProps {
  draft: EditableJourney;
  /** 当前高亮的照片（托盘 ↔ 画布共用）。 */
  selectedPhotoId: string | null;
  /** 正在等用户在地图上点一下的那张照片。 */
  placingPhotoId: string | null;
  onSelect: (photoId: string) => void;
  /** 点一张没坐标的照片：进入补坐标状态。 */
  onLocate: (photoId: string) => void;
  onAddPhotos?: () => void;
  /**
   * "从托盘挑一张放到刚才的位置"模式（右键 → 在此处补坐标）。
   *
   * 为 true 时点任何照片都走 `onPickAt`，不再区分"已定位/未定位" ——
   * 用户已经明确选了"放到哪里"，这时候再让他去猜点击行为是多余的。
   */
  pickAtActive?: boolean;
  onPickAt?: (photoId: string) => void;
  /** 刚刚导入的照片：置顶并打"刚刚导入"角标（用户要能立刻找到它们）。 */
  highlightIds?: readonly string[];
}

interface TrayPhoto {
  id: string;
  name: string;
  thumbnailDataUrl: string;
  /** 这一张（或它所在的站）有没有落点。 */
  placed: boolean;
  /** 站有没有手动坐标（打"手动"角标）。 */
  manual: boolean;
  stopName: string;
}

/** 把草稿摊成照片列表：站点级落点决定这张照片"算不算已定位"。 */
export function trayPhotos(draft: EditableJourney): TrayPhoto[] {
  const out: TrayPhoto[] = [];
  for (const stop of draft.stops) {
    const manual = stop.manualLat !== undefined && stop.manualLng !== undefined;
    const stopPlaced =
      manual ||
      stop.photos.some(
        (photo) =>
          typeof photo.lat === 'number' &&
          Number.isFinite(photo.lat) &&
          typeof photo.lng === 'number' &&
          Number.isFinite(photo.lng),
      );
    for (const photo of stop.photos) {
      const ownPlaced =
        typeof photo.lat === 'number' &&
        Number.isFinite(photo.lat) &&
        typeof photo.lng === 'number' &&
        Number.isFinite(photo.lng);
      out.push({
        id: photo.id,
        name: photo.name,
        thumbnailDataUrl: photo.thumbnailDataUrl,
        placed: stopPlaced || ownPlaced,
        manual,
        stopName: stop.name,
      });
    }
  }
  return out;
}

export function PhotoTray({
  draft,
  selectedPhotoId,
  placingPhotoId,
  onSelect,
  onLocate,
  onAddPhotos,
  pickAtActive = false,
  onPickAt,
  highlightIds,
}: PhotoTrayProps): JSX.Element {
  const all = trayPhotos(draft);
  // 刚导入的置顶：用户刚选完照片，最想看的就是它们，而不是滚到底找
  const fresh = new Set(highlightIds ?? []);
  const photos = fresh.size === 0 ? all : [...all].sort((a, b) => Number(fresh.has(b.id)) - Number(fresh.has(a.id)));
  const pending = photos.filter((photo) => !photo.placed).length;
  const listRef = useRef<HTMLUListElement | null>(null);

  // 补坐标时把那张照片滚进视野：用户点了地图上的位置，回头要能确认改的是哪张
  useEffect(() => {
    if (!placingPhotoId || !listRef.current) return;
    const node = listRef.current.querySelector<HTMLElement>(
      `[data-photo-id="${placingPhotoId}"]`,
    );
    // `scrollIntoView` 不是所有环境都有（jsdom 就没有）：可选调用，缺了也不影响功能
    node?.scrollIntoView?.({ block: 'nearest' });
  }, [placingPhotoId]);

  if (photos.length === 0) {
    return (
      <div className="photo-tray-empty">
        <p>还没有照片。</p>
        {onAddPhotos ? (
          <button type="button" className="btn btn-primary" onClick={onAddPhotos}>
            加照片
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="photo-tray">
      <div className="photo-tray-head">
        <span>{photos.length} 张</span>
        {pickAtActive ? <span className="photo-tray-pick">点一张放到刚才的位置</span> : null}
        {pending > 0 ? (
          <span className="photo-tray-pending">{pending} 张待定位</span>
        ) : (
          <span className="photo-tray-ok">都有位置</span>
        )}
      </div>

      <ul className="photo-tray-grid" ref={listRef}>
        {photos.map((photo) => {
          const active = photo.id === selectedPhotoId;
          const placing = photo.id === placingPhotoId;
          return (
            <li key={photo.id}>
              <button
                type="button"
                className={`photo-tile${active ? ' is-active' : ''}${
                  placing ? ' is-placing' : ''
                }${photo.placed ? '' : ' is-pending'}${fresh.has(photo.id) ? ' is-fresh' : ''}`}
                data-photo-id={photo.id}
                aria-pressed={active}
                aria-label={`${photo.stopName} 的照片${photo.placed ? '' : '（待定位）'}`}
                title={photo.placed ? `${photo.stopName} · ${photo.name}` : `${photo.name}（待定位，点一下再点地图）`}
                onClick={() => {
                  if (pickAtActive && onPickAt) {
                    onPickAt(photo.id);
                    return;
                  }
                  if (photo.placed) onSelect(photo.id);
                  else onLocate(photo.id);
                }}
              >
                {photo.thumbnailDataUrl ? (
                  <img src={photo.thumbnailDataUrl} alt="" loading="lazy" />
                ) : (
                  <span className="photo-tile-blank" aria-hidden="true" />
                )}
                {fresh.has(photo.id) ? (
                  <span className="photo-tile-fresh">刚刚导入</span>
                ) : null}
                <span className={`photo-tile-badge${photo.placed ? ' is-ok' : ''}`}>
                  {photo.placed ? (photo.manual ? '手动' : '定位') : '待定位'}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      {onAddPhotos ? (
        <button type="button" className="btn photo-tray-add" onClick={onAddPhotos}>
          ＋ 照片
        </button>
      ) : null}
    </div>
  );
}
