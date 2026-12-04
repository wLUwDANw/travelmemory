/** 照片托盘（阶段 22 → 22.2）：缩略图墙 + 多选成组 + 右键菜单。
 *
 * ## 为什么它是"操作照片"的主战场
 *
 * 地图上只能看到有坐标的照片，而且一次只点得到一个。托盘里有**全部**照片，
 * 顺序、成组、移除这些"批量/顺序"操作放在这里最自然 —— 所以"前移/后移/
 * 移到最前/移到最后"只在这里和文字版出现，地图上的照片钉右键没有它们。
 *
 * ## 多选为什么不用长按
 *
 * Android 上长按就是右键。如果把"长按 = 多选"也塞进来，右键菜单永远弹不出来。
 * 所以多选是一个显式模式（右上角"多选"），进模式后单击即勾选。
 *
 * ## 右键信息卡
 *
 * 顶部只显示"缩略图 + 标题（用户起过才显示）+ 坐标"。文件名不当标题：
 * 文件名是导入时的事实，标题是用户的表达，混在一起菜单看起来像调试面板。
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import type { EditableJourney } from '../core/editorModel';
import { ContextMenu } from './ContextMenu';
import { formatCoord, trayMenuItems } from './workbenchCommands';

export type TrayMove = 'up' | 'down' | 'first' | 'last';

export type TrayCommand =
  | { kind: 'reorder'; photoId: string; move: TrayMove }
  | { kind: 'remove'; photoIds: string[] }
  | { kind: 'set-cover'; photoId: string }
  | { kind: 'merge'; photoIds: string[] }
  | { kind: 'locate'; photoId: string }
  | { kind: 'fly-to'; photoId: string };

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
  /** "从托盘挑一张放到刚才的位置"模式（右键 → 在此处补坐标）。 */
  pickAtActive?: boolean;
  onPickAt?: (photoId: string) => void;
  /** 刚刚导入的照片：置顶并打"刚刚导入"角标。 */
  highlightIds?: readonly string[];
  /** 右键 / 多选的批量动作。不传则多选按钮不显示。 */
  onCommand?: (command: TrayCommand) => void;
}

export interface TrayPhotoItem {
  id: string;
  name: string;
  /** 用户起的标题；没起过就没有这个字段（菜单里不显示）。 */
  title?: string;
  thumbnailDataUrl: string;
  placed: boolean;
  manual: boolean;
  stopName: string;
  stopId: string;
  /** 所在站点的手动组 id（没有就是没成组）。 */
  clusterId?: string;
}

/** 把草稿摊成照片列表：站点级落点决定这张照片"算不算已定位"。 */
export function trayPhotos(draft: EditableJourney): TrayPhotoItem[] {
  const out: TrayPhotoItem[] = [];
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
        ...(photo.title ? { title: photo.title } : {}),
        thumbnailDataUrl: photo.thumbnailDataUrl,
        placed: stopPlaced || ownPlaced,
        manual,
        stopName: stop.name,
        stopId: stop.id,
        ...(stop.clusterId ? { clusterId: stop.clusterId } : {}),
      });
    }
  }
  return out;
}

/** 这张照片的落点（照片自己的坐标，没有就看它所在站点）。 */
export function photoCoordinate(
  draft: EditableJourney,
  photoId: string,
): { lat: number; lng: number } | null {
  for (const stop of draft.stops) {
    const photo = stop.photos.find((item) => item.id === photoId);
    if (!photo) continue;
    if (
      typeof photo.lat === 'number' &&
      Number.isFinite(photo.lat) &&
      typeof photo.lng === 'number' &&
      Number.isFinite(photo.lng)
    ) {
      return { lat: photo.lat, lng: photo.lng };
    }
    if (
      typeof stop.manualLat === 'number' &&
      Number.isFinite(stop.manualLat) &&
      typeof stop.manualLng === 'number' &&
      Number.isFinite(stop.manualLng)
    ) {
      return { lat: stop.manualLat, lng: stop.manualLng };
    }
  }
  return null;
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
  onCommand,
}: PhotoTrayProps): JSX.Element {
  const all = trayPhotos(draft);
  // 刚导入的置顶：用户刚选完照片，最想看的就是它们，而不是滚到底找
  const fresh = new Set(highlightIds ?? []);
  const photos =
    fresh.size === 0
      ? all
      : [...all].sort((a, b) => Number(fresh.has(b.id)) - Number(fresh.has(a.id)));
  const pending = photos.filter((photo) => !photo.placed).length;

  const listRef = useRef<HTMLUListElement | null>(null);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [selecting, setSelecting] = useState(false);
  /** 待确认的移除（照片 id 列表）。危险操作必须过一道。 */
  const [pendingRemove, setPendingRemove] = useState<string[] | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());

  // 补坐标时把那张照片滚进视野
  useEffect(() => {
    if (!placingPhotoId || !listRef.current) return;
    const node = listRef.current.querySelector<HTMLElement>(`[data-photo-id="${placingPhotoId}"]`);
    node?.scrollIntoView?.({ block: 'nearest' });
  }, [placingPhotoId]);

  // 照片被删掉后勾选集要跟着瘦身（否则"合并"会带一条不存在的 id）
  useEffect(() => {
    setChecked((prev) => {
      if (prev.size === 0) return prev;
      const alive = new Set(photos.map((photo) => photo.id));
      const next = new Set([...prev].filter((id) => alive.has(id)));
      return next.size === prev.size ? prev : next;
    });
    // `photos` 每次渲染都是新数组，用长度与首尾 id 当指纹即可
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft]);

  const closeMenu = useCallback(() => {
    setMenuFor(null);
    setMenuAt(null);
  }, []);

  const menuPhoto = menuFor ? (photos.find((photo) => photo.id === menuFor) ?? null) : null;
  const menuIndex = menuPhoto ? photos.findIndex((photo) => photo.id === menuPhoto.id) : -1;

  const toggleChecked = (id: string): void => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handlePick = (action: string): void => {
    if (!menuPhoto) return;
    if (action === 'cancel') {
      closeMenu();
      return;
    }
    if (action === 'copy-coord') {
      const anchor = photoCoordinate(draft, menuPhoto.id);
      if (anchor && typeof navigator !== 'undefined') {
        void navigator.clipboard?.writeText(`${anchor.lat}, ${anchor.lng}`);
      }
      closeMenu();
      return;
    }
    if (action === 'remove') {
      // 先确认再执行：移除不影响照片库，但用户看不到"撤销"在哪会以为没了
      setPendingRemove([menuPhoto.id]);
      closeMenu();
      return;
    }
    if (action === 'set-cover') {
      onCommand?.({ kind: 'set-cover', photoId: menuPhoto.id });
      closeMenu();
      return;
    }
    if (action === 'locate') {
      onLocate(menuPhoto.id);
      closeMenu();
      return;
    }
    if (action === 'fly-to') {
      if (menuPhoto.placed) onSelect(menuPhoto.id);
      else onLocate(menuPhoto.id);
      onCommand?.({ kind: 'fly-to', photoId: menuPhoto.id });
      closeMenu();
      return;
    }
    if (['up', 'down', 'first', 'last'].includes(action)) {
      onCommand?.({ kind: 'reorder', photoId: menuPhoto.id, move: action as TrayMove });
      closeMenu();
    }
  };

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

  const menuAnchor = menuPhoto ? photoCoordinate(draft, menuPhoto.id) : null;
  /** 勾选的照片覆盖了几个**不同站点**（合并按钮的唯一判据）。 */
  const checkedStopCount = new Set(
    photos.filter((photo) => checked.has(photo.id)).map((photo) => photo.stopId),
  ).size;

  return (
    <div className="photo-tray" ref={hostRef}>
      <div className="photo-tray-head">
        <span>
          {photos.length} 张
          {selecting ? ` · 已选 ${checked.size}` : ''}
        </span>
        <span className="tray-tools">
          {pending > 0 && !selecting ? (
            <span className="photo-tray-pending">{pending} 张待定位</span>
          ) : null}
          {onCommand ? (
            <button
              type="button"
              className={`tray-select-toggle${selecting ? ' is-active' : ''}`}
              data-action="toggle-multi-select"
              aria-pressed={selecting}
              onClick={() => {
                if (selecting) setChecked(new Set());
                setSelecting(!selecting);
              }}
            >
              {selecting ? '退出多选' : '多选'}
            </button>
          ) : null}
        </span>
      </div>

      {pickAtActive ? <p className="photo-tray-pick">点一张放到刚才的位置</p> : null}

      {/* 滚动区（阶段 22.3）：只有缩略图墙滚，header 与底部操作条常驻 */}
      <div className="photo-tray-body" data-scroll-region="photo-tray">
        <ul className="photo-tray-grid" ref={listRef}>
          {photos.map((photo) => {
            const active = photo.id === selectedPhotoId;
            const placing = photo.id === placingPhotoId;
            const isChecked = checked.has(photo.id);
            return (
              <li key={photo.id}>
                <button
                  type="button"
                  className={`photo-tile${active ? ' is-active' : ''}${
                    placing ? ' is-placing' : ''
                  }${photo.placed ? '' : ' is-pending'}${fresh.has(photo.id) ? ' is-fresh' : ''}${
                    isChecked ? ' is-checked' : ''
                  }`}
                  data-photo-id={photo.id}
                  aria-pressed={selecting ? isChecked : active}
                  aria-label={`${photo.title ?? photo.stopName} 的照片${
                    photo.placed ? '' : '（待定位）'
                  }`}
                  title={`${photo.title ?? photo.stopName} · ${photo.name}`}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    const rect = hostRef.current?.getBoundingClientRect();
                    setMenuFor(photo.id);
                    setMenuAt({
                      x: event.clientX - (rect?.left ?? 0),
                      y: event.clientY - (rect?.top ?? 0),
                    });
                  }}
                  onClick={() => {
                    if (selecting) {
                      toggleChecked(photo.id);
                      return;
                    }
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
                  {selecting ? <span className="photo-tile-check" aria-hidden="true" /> : null}
                  {fresh.has(photo.id) ? <span className="photo-tile-fresh">刚刚导入</span> : null}
                  <span className={`photo-tile-badge${photo.placed ? ' is-ok' : ''}`}>
                    {photo.placed ? (photo.manual ? '手动' : '定位') : '待定位'}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {selecting ? (
        <div className="tray-bulk" data-testid="tray-bulk">
          <button
            type="button"
            className="btn btn-primary"
            data-action="merge-selection"
            /* 阶段 22.3：合并的真相是"不同站点 >= 2"（`useDraftActions` 就是这么判的）。
               按张数置灰会骗人：同一站的两张照片点下去什么都不发生。 */
            disabled={checkedStopCount < 2}
            title={
              checkedStopCount < 2
                ? '至少选择 2 个不同站点的照片才能合并成组'
                : '合并成一个手动组'
            }
            onClick={() => {
              onCommand?.({ kind: 'merge', photoIds: [...checked] });
              setChecked(new Set());
              setSelecting(false);
            }}
          >
            合并成一组{checkedStopCount >= 2 ? `（${checkedStopCount} 站）` : ''}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            data-action="remove-selection"
            disabled={checked.size === 0}
            onClick={() => setPendingRemove([...checked])}
          >
            从当前行程移除
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setChecked(new Set());
              setSelecting(false);
            }}
          >
            取消选择
          </button>
        </div>
      ) : onAddPhotos ? (
        <button type="button" className="btn photo-tray-add" onClick={onAddPhotos}>
          ＋ 照片
        </button>
      ) : null}

      {pendingRemove ? (
        <div className="confirm-layer" role="dialog" aria-modal="true">
          <div className="confirm-card" data-testid="tray-confirm">
            <p className="confirm-title">从当前行程移除？</p>
            <p className="confirm-body">
              照片本身还在照片库里，只是不再属于这趟行程。撤销可以恢复。
            </p>
            <div className="confirm-actions">
              <button
                type="button"
                className="btn btn-ghost"
                data-action="tray-confirm-cancel"
                onClick={() => setPendingRemove(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                data-action="tray-confirm-ok"
                onClick={() => {
                  onCommand?.({ kind: 'remove', photoIds: pendingRemove });
                  setChecked(new Set());
                  setPendingRemove(null);
                }}
              >
                移除
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <ContextMenu
        open={menuPhoto !== null}
        at={menuAt}
        testId="tray-menu"
        label="照片操作"
        header={
          menuPhoto ? (
            <div className="ctx-photo">
              <span className="ctx-header-thumb">
                {menuPhoto.thumbnailDataUrl ? <img src={menuPhoto.thumbnailDataUrl} alt="" /> : null}
              </span>
              <span className="ctx-header-body">
                <span className="ctx-header-title">{menuPhoto.title ?? menuPhoto.stopName}</span>
                <span className="ctx-header-meta">
                  {menuPhoto.clusterId ? '手动组 · ' : ''}
                  {menuIndex + 1} / {photos.length}
                </span>
                <span className="ctx-header-coord">
                  📍 {formatCoord(menuAnchor?.lat, menuAnchor?.lng)}
                </span>
              </span>
            </div>
          ) : undefined
        }
        items={trayMenuItems({
          hasCoordinate: menuAnchor !== null,
          inGroup: Boolean(menuPhoto?.clusterId),
          canUp: menuIndex > 0,
          canDown: menuIndex >= 0 && menuIndex < photos.length - 1,
        })}
        onPick={handlePick}
        onClose={closeMenu}
      />
    </div>
  );
}
