/** 「移动现有照片」选择器（阶段 22.3）。
 *
 * ## 为什么不是地图上拖照片
 *
 * 阶段 22.2 让左键按住照片钉就能拖。真机上这条路一直在出问题：
 * 手指按住时视图会跟着抖、松手落到哪全靠运气，而"我只是想看看这张照片"
 * 也会被当成一次编辑（多一条历史、照片位置被挪了几米）。
 *
 * 用户给的办法更简单也更稳：
 *
 * ```text
 * 左键点照片 = 选中        （永远不改任何东西）
 * 空白处右键 → 移动现有照片 → 选一张 → 它就到这儿了
 * ```
 *
 * 于是"移动"变成一次**显式选择**：目标点在右键时定下来，选哪张是第二步，
 * 两步之间地图不会被手指带着跑。
 *
 * ## 硬约束：不允许出现第二个胶囊
 *
 * 选中一张已定位的照片，动的是**它所属的那一站**（`moveExistingPhoto`），
 * 不新建站、不复制照片。所以列表里同一张照片只会出现一次，地图上的标记数
 * 在移动前后完全相同 —— 这一条有单测（`moveExistingPhoto.test.ts`）与
 * `assertNoDuplicatePhotoMarkers` 守着。
 *
 * ## 为什么未定位的也要列出来
 *
 * 用户想"把这趟里的照片挪到这儿"，脑子里并没有"已定位/未定位"的区分。
 * 把它们藏起来只会让人以为照片丢了。列出来 + 置灰 + 一句"请先用补全坐标"
 * 才解释了为什么点不动。
 */

import { useMemo } from 'react';

import { stopCoordinate, type EditableJourney } from '../core/editorModel';
import { formatCoord } from './workbenchCommands';

export interface PhotoMovePickerProps {
  open: boolean;
  /** 右键落点（WGS84）：选中照片后它就搬到这儿。 */
  target: { lat: number; lng: number } | null;
  draft: EditableJourney;
  /** 搜索词（存在 `nav.textDrafts['move-photo-query']`，关掉再开还在）。 */
  query: string;
  onQueryChange: (next: string) => void;
  /** 选中一张**已定位**的照片。 */
  onPick: (photoId: string) => void;
  /** 选中一张**未定位**的照片：不移动，转去补坐标。 */
  onLocate: (photoId: string) => void;
  onClose: () => void;
}

export interface MovePickerRow {
  id: string;
  /** 用户标题 > 站点名 > 文件名（三级回落，永远不空）。 */
  label: string;
  thumbnailDataUrl: string;
  placed: boolean;
  stopName: string;
  lat?: number;
  lng?: number;
  sourceLabel: string;
}

/** 照片来源标签（列表右侧那枚小字）。 */
function sourceLabelOf(photo: {
  syncKind?: 'main-library' | 'local-import' | 'demo';
  sourceKind?: 'user' | 'demo';
}): string {
  if (photo.syncKind === 'demo' || photo.sourceKind === 'demo') return '演示照片';
  if (photo.syncKind === 'main-library') return '主应用照片';
  return '本机照片';
}

/** 把草稿摊成可选行：全部照片，包括已经在地图上的那些。 */
export function movePickerRows(draft: EditableJourney): MovePickerRow[] {
  const rows: MovePickerRow[] = [];
  for (const stop of draft.stops) {
    const anchor = stopCoordinate(stop);
    for (const photo of stop.photos) {
      const own =
        typeof photo.lat === 'number' && Number.isFinite(photo.lat) &&
        typeof photo.lng === 'number' && Number.isFinite(photo.lng)
          ? { lat: photo.lat, lng: photo.lng }
          : anchor;
      // "已定位"= **这一站**在地图上有位置（站是标记的单位）。
      // 站里有坐标、这张照片自己没坐标时，它仍然看得见、也仍然可以整体移动 ——
      // 判成"未定位"会让用户以为它不在图上。
      rows.push({
        id: photo.id,
        label: photo.title?.trim() || stop.name || photo.name,
        thumbnailDataUrl: photo.thumbnailDataUrl,
        placed: anchor !== null,
        stopName: stop.name,
        ...(own ? { lat: own.lat, lng: own.lng } : {}),
        sourceLabel: sourceLabelOf(photo),
      });
    }
  }
  return rows;
}

/** 搜索：标题 / 站点名 / 文件名 三个字段里任意命中。 */
export function filterMoveRows(rows: readonly MovePickerRow[], query: string): MovePickerRow[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [...rows];
  return rows.filter((row) =>
    `${row.label} ${row.stopName}`.toLowerCase().includes(needle),
  );
}

export function PhotoMovePicker({
  open,
  target,
  draft,
  query,
  onQueryChange,
  onPick,
  onLocate,
  onClose,
}: PhotoMovePickerProps): JSX.Element | null {
  const rows = useMemo(() => filterMoveRows(movePickerRows(draft), query), [draft, query]);
  const total = useMemo(() => movePickerRows(draft).length, [draft]);
  if (!open) return null;

  return (
    <div className="move-photo-layer" role="dialog" aria-modal="true" aria-label="移动现有照片">
      <button type="button" className="move-photo-scrim" aria-label="关闭" onClick={onClose} />
      <div className="move-photo-panel" data-testid="move-photo-picker">
        <header className="move-photo-head">
          <div>
            <p className="move-photo-title">移动现有照片</p>
            <p className="move-photo-sub">
              选中后这张照片会移到{' '}
              <b>{target ? formatCoord(target.lat, target.lng) : '未指定位置'}</b>
              ，不会新增标记。
            </p>
          </div>
          <button
            type="button"
            className="fl-icon-btn"
            data-action="close-move-picker"
            aria-label="关闭"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <input
          className="fl-input"
          type="search"
          data-testid="move-photo-query"
          placeholder="搜标题、站点或文件名"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
        />

        <div className="move-photo-list" data-scroll-region="move-photo-picker">
          {rows.length === 0 ? (
            <p className="fl-empty">
              {total === 0 ? '照片库为空，先导入几张照片。' : '没有匹配的照片。'}
            </p>
          ) : (
            <ul>
              {rows.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    className={`move-photo-item${row.placed ? '' : ' is-unplaced'}`}
                    data-move-photo={row.id}
                    title={row.placed ? `移到该位置` : '这张还没有坐标'}
                    onClick={() => {
                      if (row.placed) onPick(row.id);
                      else onLocate(row.id);
                    }}
                  >
                    <span className="move-photo-thumb">
                      {row.thumbnailDataUrl ? <img src={row.thumbnailDataUrl} alt="" /> : null}
                    </span>
                    <span className="move-photo-body">
                      <span className="move-photo-label">{row.label}</span>
                      <span className="move-photo-meta">
                        {row.stopName} · {formatCoord(row.lat, row.lng)}
                      </span>
                    </span>
                    <span className={`move-photo-tag${row.placed ? '' : ' is-warn'}`}>
                      {row.placed ? row.sourceLabel : '未定位'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <p className="move-photo-foot">未定位的照片不在这里移动，先用「补全坐标」给它放个位置。</p>
      </div>
    </div>
  );
}
