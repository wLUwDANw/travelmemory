/** 积木式行程编辑器（阶段 22 重构版 §4）。
 *
 * ## 这一屏是整个重构的核心
 *
 * 用户能做的事只有一类：**在一条线上摆积木**。
 *
 * ```text
 * 地点 ── 轨迹 ── 地点 ── 轨迹 ── 地点
 * ```
 *
 * - **地点积木**：宽卡，有封面照片（或"还没照片"）、组名、张数角标；
 * - **轨迹积木**：细条，只有一个交通方式下拉（`null` = 待补轨迹）。
 *
 * 地图不在这里。它只在小窗选点时出现一次（`CoordsPicker`），点完就关。
 * 这是有意的收窄：自由画布上"随手挪一下"看起来自由，实际每次都要判断
 * "我挪的是站点还是照片、顺序变没变、有没有把两天并成一天"，用户最后
 * 发现自己只是想把顺序调一下。
 *
 * ## 长按抬起（250–350ms）
 *
 * 按住一块 280ms → 卡片抬起（阴影放大）+ 每个缝出现"放这里"。
 * 松手落在哪个缝就插到哪：**一次落位只压一条历史**。
 * 键盘与读屏走 ↑/↓ 按钮（Tab 可达），不只有长按这一条路。
 *
 * ## 编辑期允许非法中间态
 *
 * 插一半、还没选交通、还没选点 —— 全都允许。校验只在**出口**跑
 * （预览 / 生成），并把问题列成可点击的清单。
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import {
  TRANSPORT_MODES,
  TRANSPORT_STYLE,
  type TransportMode,
} from '@travelmemory/trail';
import { haversine } from '@travelmemory/geo';

import {
  coverPhotoOf,
  type EditableJourney,
  type EditableStop,
  type VirtualType,
} from '../core/editorModel';
import type { MapFactory } from '../map/types';

import {
  blockCoordinate,
  insertPlaceBlock,
  insertVirtualBlock,
  moveBlockToIndex,
  projectBlocks,
  removeBlock,
  removePhotoFromBlock,
  renameBlock,
  setBlockCover,
  setBlockLocation,
  setRouteMode,
  setVirtualMeta,
  type Block,
} from './model';
import {
  hasBlockingIssues,
  summarizeIssues,
  validateDraft,
  type ValidationIssue,
} from './validate';
import { VIRTUAL_ICONS, virtualIcon } from './icons';
import { inspectRoute, inspectStop, formatCoord, type InspectCard } from './inspect';
import { InspectPopover, useHoverInspect } from './InspectPopover';
import { CoordsPicker } from './CoordsPicker';
import './blockEditor.css';

/** 长按抬起阈值（毫秒）。低于 250 会和"点击"混在一起，高于 350 用户以为没反应。 */
export const LIFT_DELAY_MS = 280;

export interface BlockEditorProps {
  draft: EditableJourney;
  tone: 'dark' | 'light';
  onCommit: (next: EditableJourney) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onClear: () => void;
  onBack: () => void;
  backLabel: string;

  /** 加照片：目标块（`null` = 新建/未指定）。父组件负责真正选文件并写回。 */
  onAddPhotos: (stopId: string | null) => void;
  /** 打开照片抽屉（导入完成后父组件会自己拉起来）。 */
  onOpenPhotoTray?: () => void;
  /** 托盘里点了一张照片：父组件按块打开选点/补坐标。 */
  pendingPhotoCount?: number;

  /** 小窗选点用哪个底图（嵌入=高德，独立=格网）。 */
  mapFactory: MapFactory;

  onPreviewImage: () => void;
  onGenerateImage: () => void;
  onPreviewPlay: () => void;
  onGeneratePlay: () => void;

  /** 顶部左侧的槽（来源选择器），与画布版保持同一位置。 */
  topSlot?: ReactNode;
  /** 抽屉槽（照片托盘）。 */
  drawerSlot?: ReactNode;
  notice?: string;
  toast?: string | null;

  /** 某块坐标变了（嵌入口据此回写主应用照片库）。 */
  onBlockLocated?: (stopId: string, lat: number, lng: number, photos: readonly string[]) => void;
  /** 这块的某张照片被选中（托盘高亮）。 */
  onSelectPhoto?: (photoId: string) => void;
  highlightedPhotoId?: string | null;

  /**
   * 托盘里点了"补全坐标"的那张照片。
   *
   * 交给编辑器处理的原因是：**坐标挂在块上**，照片自己没有独立落点。
   * 传进来 → 打开它所在块的小窗 → 回调 `onLocateHandled` 清掉。
   */
  locatePhotoId?: string | null;
  onLocateHandled?: () => void;

  /* ── 过渡期兼容（阶段 22 画布版的回调）─────────────────────────
   *
   * 两个 App 的状态机（`placingPhotoId` / `fitSignal` / `scopeChoice` / 文字抽屉）
   * 是画布时代的产物。这次先把**编辑器**换掉，App 侧的清理单独一步做 ——
   * 一次性删干净会让这一版的 diff 大到无法评审。
   *
   * 这些 props 只被"接受"，不参与渲染；下一版删。
   */
  sourceSlot?: ReactNode;
  onPlay?: () => void;
  /** 画布版拖动预览用的回调；块编辑器没有"拖动预览"这一步。 */
  onPreview?: (next: EditableJourney) => void;
  onAddPhotosLegacy?: () => void;
  placingPhotoId?: string | null;
  onPlacePhoto?: (lat: number, lng: number) => void;
  onCancelPlacing?: () => void;
  onPlacePhotoAt?: (photoId: string, lat: number, lng: number) => void;
  onPickPhotoAt?: (lat: number, lng: number) => void;
  onPhotoMoved?: (photoId: string, lat: number, lng: number) => void;
  onLocatePhoto?: (photoId: string) => void;
  onFitAll?: () => void;
  fitSignal?: number | { seq: number; reason: string };
  scopeChoice?: 'auto' | 'macro' | 'micro';
  onScopeChoiceChange?: (next: 'auto' | 'macro' | 'micro') => void;
  onOpenList?: () => void;
  onSetClusterCover?: (memberStopIds: readonly string[], photoId: string) => void;
  skippedCount?: number;
  /** 输入中的半截文字（来源搜索等）：画布版用，块编辑器不再读。 */
  textDrafts?: Record<string, string>;
  onTextDraftChange?: (key: string, value: string) => void;
}

type PickerTarget =
  | { kind: 'point'; stopId: string; title: string }
  | { kind: 'virtual'; afterStopId: string | null; virtualType: VirtualType; note: string }
  | null;

export function BlockEditor({
  draft,
  tone,
  onCommit,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onClear,
  onBack,
  backLabel,
  onAddPhotos,
  onOpenPhotoTray,
  pendingPhotoCount = 0,
  mapFactory,
  onPreviewImage,
  onGenerateImage,
  onPreviewPlay,
  onGeneratePlay,
  topSlot,
  sourceSlot,
  drawerSlot,
  notice,
  toast,
  onBlockLocated,
  onSelectPhoto,
  highlightedPhotoId,
  locatePhotoId,
  onLocateHandled,
}: BlockEditorProps): JSX.Element {
  const blocks = projectBlocks(draft);
  /** 地点块的下标（= 站点下标）。缝的位置也按这个数。 */
  const pointCount = blocks.filter((block) => block.kind !== 'route').length;

  const [lifting, setLifting] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ stopId: string; value: string } | null>(null);
  /** 编辑已有虚拟点的图标 / 补充。 */
  const [virtualEdit, setVirtualEdit] = useState<{ stopId: string; note: string; type: VirtualType } | null>(null);
  /** 新建虚拟点：先选图标 + 写补充，再去小窗选点。 */
  const [newVirtual, setNewVirtual] = useState<{ note: string; type: VirtualType } | null>(null);
  const [picker, setPicker] = useState<PickerTarget>(null);
  const [issues, setIssues] = useState<ValidationIssue[] | null>(null);
  const [focusIssue, setFocusIssue] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const liftTimer = useRef<number | null>(null);
  const hover = useHoverInspect();

  const clearLiftTimer = useCallback(() => {
    if (liftTimer.current !== null) {
      window.clearTimeout(liftTimer.current);
      liftTimer.current = null;
    }
  }, []);
  useEffect(() => clearLiftTimer, [clearLiftTimer]);

  /* 托盘里点了"补全坐标"：打开它所在块的小窗（照片自己不带独立落点） */
  useEffect(() => {
    if (!locatePhotoId) return;
    const owner = draft.stops.find((stop) =>
      stop.photos.some((photo) => photo.id === locatePhotoId),
    );
    if (owner) {
      setPicker({
        kind: 'point',
        stopId: owner.id,
        title: `给「${owner.name}」选位置`,
      });
    }
    onLocateHandled?.();
    // 只在 id 变化时触发一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locatePhotoId]);

  /* 提示 3.5 秒后自动消失（与画布版的 toast 同一节奏） */
  useEffect(() => {
    if (!errorText) return;
    const timer = window.setTimeout(() => setErrorText(null), 3500);
    return () => window.clearTimeout(timer);
  }, [errorText]);

  const pointIndexOf = (stopId: string): number => {
    let index = 0;
    for (const block of blocks) {
      if (block.kind === 'route') continue;
      if (block.stop.id === stopId) return index;
      index += 1;
    }
    return -1;
  };

  const commit = (next: EditableJourney): void => {
    if (next === draft) return;
    onCommit(next);
  };

  /* ── 出口校验：不通过就不放行 ─────────────────────────────── */

  const guard = (action: 'preview-image' | 'generate-image' | 'preview-play' | 'generate-play'): void => {
    const found = validateDraft(draft);
    // 没问题就**不要**弹一张"没有发现问题"的面板：那是噪声，还会挡住底栏
    setIssues(found.length > 0 ? found : null);
    if (hasBlockingIssues(found)) {
      setErrorText('先修一下问题，再预览或生成。');
      return;
    }
    setErrorText(null);
    if (action === 'preview-image') onPreviewImage();
    else if (action === 'generate-image') onGenerateImage();
    else if (action === 'preview-play') onPreviewPlay();
    else onGeneratePlay();
  };

  /* ── 长按抬起 ─────────────────────────────────────────────── */

  const startLift = (blockId: string): void => {
    clearLiftTimer();
    liftTimer.current = window.setTimeout(() => {
      setLifting(blockId);
      // 抬起时把卡片滚到视野中间，避免"抬起来看不见它在哪"
      const node = document.querySelector<HTMLElement>(`[data-block-id="${blockId}"]`);
      node?.scrollIntoView?.({ block: 'center' });
    }, LIFT_DELAY_MS);
  };

  const cancelLift = (): void => {
    clearLiftTimer();
    setLifting(null);
  };

  const dropAt = (gapIndex: number): void => {
    const blockId = lifting;
    setLifting(null);
    if (!blockId) return;
    const current = pointIndexOf(blockId);
    if (current < 0) return;
    const target = gapIndex > current ? gapIndex - 1 : gapIndex;
    if (target === current) return;
    commit(moveBlockToIndex(draft, blockId, target));
  };

  /* ── 块操作 ───────────────────────────────────────────────── */

  const handleAddPlace = (afterStopId: string | null): void => {
    const result = insertPlaceBlock(draft, afterStopId);
    if (!result.stopId) return;
    commit(result.draft);
    // 新块还没有坐标：直接拉起小窗，省一次点击
    setPicker({ kind: 'point', stopId: result.stopId, title: '给这个地点选个位置' });
  };

  const handleAddVirtual = (): void => {
    setNewVirtual({ note: '', type: 'fuel' });
  };

  const handleLocate = (stop: EditableStop): void => {
    setPicker({
      kind: 'point',
      stopId: stop.id,
      title: stop.blockKind === 'virtual' ? '给这个虚拟点选位置' : '给这个地点选位置',
    });
  };

  const handlePick = (lat: number, lng: number): void => {
    const target = picker;
    setPicker(null);
    if (!target) return;
    if (target.kind === 'point') {
      const stop = draft.stops.find((item) => item.id === target.stopId);
      if (!stop) return;
      commit(setBlockLocation(draft, target.stopId, lat, lng));
      const photoIds = stop.photos.map((photo) => photo.id);
      onBlockLocated?.(target.stopId, lat, lng, photoIds);
      return;
    }
    const created = insertVirtualBlock(draft, target.afterStopId, {
      lat,
      lng,
      virtualType: target.virtualType,
      note: target.note,
    });
    if (created.stopId) commit(created.draft);
  };

  const handlePhotos = (stopId: string): void => {
    onAddPhotos(stopId);
  };

  /** 父组件选完照片后回调（由 App 调 `BlockEditor` 暴露的 ref 太重，改成外部直接 commit）。 */
  // 说明：加照片的落库在 App 里做（它才知道 SystemPhoto 来源），见 App 的 addPhotosTo。

  /* ── hover 卡片 ───────────────────────────────────────────── */

  const showCard = (card: InspectCard, element: HTMLElement): void => {
    const rect = element.getBoundingClientRect();
    hover.show(card, { x: rect.right, y: rect.top });
  };

  const routeCard = (block: Extract<Block, { kind: 'route' }>): InspectCard => {
    const from = draft.stops.find((stop) => stop.id === block.fromId);
    const to = draft.stops.find((stop) => stop.id === block.toId);
    const a = from ? blockCoordinate(from) : null;
    const b = to ? blockCoordinate(to) : null;
    const distance = a && b ? haversine(a.lat, a.lng, b.lat, b.lng) : Number.NaN;
    return inspectRoute({
      mode: block.mode,
      fromName: from?.name ?? '?',
      toName: to?.name ?? '?',
      distanceM: distance,
    });
  };

  /* ── 渲染 ─────────────────────────────────────────────────── */

  /** 小窗打开时居中到这块已有的位置（没有就交给组件用全国视野）。 */
  const pickerInitial = (stopId: string): { lat: number; lng: number } | null => {
    const stop = draft.stops.find((item) => item.id === stopId);
    return stop ? blockCoordinate(stop) : null;
  };

  const renderGap = (gapIndex: number): JSX.Element => (
    <div key={`gap-${gapIndex}`} className={`block-gap${lifting ? ' is-open' : ''}`}>
      {lifting ? (
        <button
          type="button"
          className="block-gap-btn"
          data-gap={gapIndex}
          data-testid={`gap-${gapIndex}`}
          onClick={() => dropAt(gapIndex)}
        >
          放这里
        </button>
      ) : null}
    </div>
  );

  const renderPlace = (block: Extract<Block, { kind: 'place' | 'virtual' }>): JSX.Element => {
    const stop = block.stop;
    const isVirtual = block.kind === 'virtual';
    const cover = coverPhotoOf(stop);
    const point = blockCoordinate(stop);
    const liftingThis = lifting === block.id;
    const icon = isVirtual ? virtualIcon(stop.virtualType) : null;
    const card = inspectStop(stop);

    return (
      <div
        key={block.id}
        className={`block block--${block.kind}${liftingThis ? ' is-lifting' : ''}${
          highlightedPhotoId && stop.photos.some((photo) => photo.id === highlightedPhotoId)
            ? ' is-highlighted'
            : ''
        }${focusIssue === block.id ? ' is-issue' : ''}`}
        data-block-id={block.id}
        data-block-kind={block.kind}
        data-photo-ids={stop.photos.map((photo) => photo.id).join(' ')}
        data-testid={`block-${block.kind}`}
        onPointerEnter={(event) => showCard(card, event.currentTarget)}
        onPointerLeave={hover.hide}
        onPointerDown={(event) => {
          // 只有左键 / 触摸开始长按；右键不该抬起积木。
          // jsdom 的 PointerEvent 没有 `button` 时按 0 处理（测试环境差异，不是产品逻辑）。
          if (event.button !== undefined && event.button !== 0) return;
          // 按在卡片里的按钮/输入框上时不算"拖块"：否则长按"删"会把整块抬起来
          const target = event.target as HTMLElement | null;
          if (target?.closest('button, input, select, form')) return;
          startLift(block.id);
        }}
        onPointerUp={cancelLift}
        onPointerCancel={cancelLift}
      >
        <div className="block-handle" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>

        {isVirtual ? (
          <span className="block-icon" aria-label={icon?.label} role="img">
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              {(icon?.paths ?? []).map((d, index) => (
                <path
                  key={index}
                  d={d}
                  fill={(icon?.strokePaths ?? []).includes(d) ? 'none' : 'currentColor'}
                  stroke={(icon?.strokePaths ?? []).includes(d) ? 'currentColor' : 'none'}
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
            </svg>
          </span>
        ) : (
          <span className="block-thumb" aria-hidden="true">
            {cover?.thumbnailDataUrl ? <img src={cover.thumbnailDataUrl} alt="" draggable={false} /> : null}
          </span>
        )}

        <div className="block-body">
          {isVirtual ? (
            <>
              <p className="block-name">{icon?.label}</p>
              <p className="block-meta">
                {stop.note?.trim() || '没有补充'} · {formatCoord(point?.lat, point?.lng)}
              </p>
            </>
          ) : renaming?.stopId === block.id ? (
            <form
              className="block-rename"
              onSubmit={(event) => {
                event.preventDefault();
                commit(renameBlock(draft, block.id, renaming.value));
                setRenaming(null);
              }}
            >
              <input
                className="fl-input"
                data-testid="block-name-input"
                autoFocus
                value={renaming.value}
                onChange={(event) => setRenaming({ stopId: block.id, value: event.target.value })}
                onBlur={() => setRenaming(null)}
              />
            </form>
          ) : (
            <>
              <p className="block-name">{stop.name}</p>
              <p className="block-meta">
                {stop.photos.length > 0 ? `${stop.photos.length} 张` : '还没有照片'} ·{' '}
                {point ? formatCoord(point.lat, point.lng) : '未定位'}
              </p>
            </>
          )}
        </div>

        {!isVirtual && stop.photos.length > 1 ? (
          <span className="block-count" aria-hidden="true">
            {stop.photos.length}
          </span>
        ) : null}

        <div className="block-actions">
          <button
            type="button"
            className="block-btn"
            data-action="move-up"
            aria-label="上移一块"
            title="上移一块（键盘也能用）"
            disabled={pointIndexOf(block.id) <= 0}
            onClick={() => dropAtFrom(block.id, pointIndexOf(block.id) - 1)}
          >
            ↑
          </button>
          <button
            type="button"
            className="block-btn"
            data-action="move-down"
            aria-label="下移一块"
            title="下移一块"
            disabled={pointIndexOf(block.id) >= pointCount - 1}
            onClick={() => dropAtFrom(block.id, pointIndexOf(block.id) + 2)}
          >
            ↓
          </button>
          {!isVirtual ? (
            <>
              <button
                type="button"
                className="block-btn"
                data-action="rename-block"
                aria-label="改这块的名字"
                onClick={() => setRenaming({ stopId: block.id, value: stop.name })}
              >
                改名
              </button>
              <button
                type="button"
                className="block-btn"
                data-action="add-photos"
                aria-label="给这块加照片"
                onClick={() => handlePhotos(block.id)}
              >
                加照片
              </button>
            </>
          ) : (
            <button
              type="button"
              className="block-btn"
              data-action="edit-virtual"
              aria-label="改图标与补充"
              onClick={() =>
                setVirtualEdit({ stopId: block.id, note: stop.note ?? '', type: stop.virtualType ?? 'other' })
              }
            >
              编辑
            </button>
          )}
          <button
            type="button"
            className="block-btn"
            data-action="locate-block"
            aria-label="在地图上选这个点的位置"
            onClick={() => handleLocate(stop)}
          >
            选点
          </button>
          <button
            type="button"
            className="block-btn block-btn--danger"
            data-action="remove-block"
            aria-label="删除这一块"
            onClick={() => commit(removeBlock(draft, block.id))}
          >
            删
          </button>
        </div>

        {!isVirtual && stop.photos.length > 1 ? (
          <div className="block-photos">
            {stop.photos.map((photo) => (
              <button
                key={photo.id}
                type="button"
                className={`block-photo${stop.coverPhotoId === photo.id ? ' is-cover' : ''}`}
                data-photo-id={photo.id}
                aria-label={`把 ${photo.name} 设为这块的封面`}
                title={photo.title?.trim() || photo.name}
                onClick={() => {
                  commit(setBlockCover(draft, block.id, photo.id));
                  onSelectPhoto?.(photo.id);
                }}
              >
                {photo.thumbnailDataUrl ? <img src={photo.thumbnailDataUrl} alt="" /> : null}
                <span
                  className="block-photo-remove"
                  role="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  onClick={(event) => {
                    event.stopPropagation();
                    commit(removePhotoFromBlock(draft, block.id, photo.id));
                  }}
                >
                  ×
                </span>
              </button>
            ))}
          </div>
        ) : null}

        {virtualEdit?.stopId === block.id ? (
          <div className="block-virtual-form" data-testid="virtual-form">
            <div className="block-icon-picker" role="group" aria-label="选择图标">
              {VIRTUAL_ICONS.map((def) => (
                <button
                  key={def.key}
                  type="button"
                  className={`block-icon-option${virtualEdit.type === def.key ? ' is-active' : ''}`}
                  data-icon={def.key}
                  aria-label={`${def.label}：${def.hint}`}
                  title={`${def.label}：${def.hint}`}
                  onClick={() => setVirtualEdit({ ...virtualEdit, type: def.key })}
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                    {def.paths.map((d, index) => (
                      <path
                        key={index}
                        d={d}
                        fill={(def.strokePaths ?? []).includes(d) ? 'none' : 'currentColor'}
                        stroke={(def.strokePaths ?? []).includes(d) ? 'currentColor' : 'none'}
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ))}
                  </svg>
                </button>
              ))}
            </div>
            <input
              className="fl-input"
              data-testid="virtual-note"
              placeholder="一行补充（如：今晚住这里）"
              maxLength={60}
              value={virtualEdit.note}
              onChange={(event) => setVirtualEdit({ ...virtualEdit, note: event.target.value })}
            />
            <div className="block-actions">
              <button type="button" className="block-btn" data-action="cancel-virtual" onClick={() => setVirtualEdit(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn btn-primary"
                data-action="save-virtual"
                onClick={() => {
                  commit(
                    setVirtualMeta(draft, block.id, {
                      virtualType: virtualEdit.type,
                      note: virtualEdit.note,
                    }),
                  );
                  setVirtualEdit(null);
                }}
              >
                保存
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  /** ↑/↓ 与"放到缝里"共用同一套落位逻辑（缝下标 → 站点下标）。 */
  const dropAtFrom = (blockId: string, gapIndex: number): void => {
    const current = pointIndexOf(blockId);
    if (current < 0) return;
    const target = gapIndex > current ? gapIndex - 1 : gapIndex;
    if (target === current || target < 0 || target > pointCount - 1) return;
    commit(moveBlockToIndex(draft, blockId, target));
  };

  const renderRoute = (block: Extract<Block, { kind: 'route' }>): JSX.Element => {
    const card = routeCard(block);
    const from = draft.stops.find((stop) => stop.id === block.fromId);
    const to = draft.stops.find((stop) => stop.id === block.toId);
    return (
      <div
        key={block.id}
        className={`block block--route${block.mode === null ? ' is-missing' : ''}${
          focusIssue === block.id ? ' is-issue' : ''
        }`}
        data-block-id={block.id}
        data-block-kind="route"
        data-testid="block-route"
        onPointerEnter={(event) => showCard(card, event.currentTarget)}
        onPointerLeave={hover.hide}
      >
        {/* 线型直接读 `TRANSPORT_STYLE`：颜色与虚线节拍只有一份真相，
            和画布/预览里画的线是同一组值 */}
        {block.mode === null ? (
          <span className="route-line route-line--missing" aria-hidden="true" />
        ) : (
          <svg className="route-line" viewBox="0 0 120 8" preserveAspectRatio="none" aria-hidden="true">
            <line
              x1="0"
              y1="4"
              x2="120"
              y2="4"
              stroke={TRANSPORT_STYLE[block.mode].color}
              strokeWidth={TRANSPORT_STYLE[block.mode].width * 1.4}
              {...(TRANSPORT_STYLE[block.mode].dash.length > 0
                ? { strokeDasharray: TRANSPORT_STYLE[block.mode].dash.join(' ') }
                : {})}
            />
          </svg>
        )}
        <div className="route-body">
          <p className="route-title">
            {block.mode === null ? '待补轨迹' : TRANSPORT_STYLE[block.mode].label}
            <span className="route-ends">
              {from?.name ?? '?'} → {to?.name ?? '?'}
            </span>
          </p>
          <select
            className="route-select"
            aria-label="这一段怎么走"
            data-testid="route-mode"
            value={block.mode ?? ''}
            onChange={(event) => {
              const value = event.target.value;
              commit(
                setRouteMode(draft, block.fromId, value === '' ? null : (value as TransportMode)),
              );
            }}
          >
            <option value="">待补轨迹</option>
            {TRANSPORT_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {TRANSPORT_STYLE[mode].label}
              </option>
            ))}
          </select>
        </div>
        <button
          type="button"
          className="block-btn block-btn--danger"
          data-action="clear-route"
          aria-label="清掉这一段的交通方式"
          title="清成一空位（校验会提示）"
          onClick={() => commit(setRouteMode(draft, block.fromId, null))}
        >
          清空
        </button>
      </div>
    );
  };

  return (
    <div className={`block-editor block-editor--${tone}`} data-testid="block-editor">
      <div className="block-topbar">
        <button type="button" className="fl-chip" data-testid="workspace-back" onClick={onBack}>
          {backLabel}
        </button>
        {topSlot ?? sourceSlot}
        <span className="fl-chip fl-chip--plain" data-testid="block-status">
          {pointCount} 个地点 · {Math.max(0, pointCount - 1)} 段轨迹
          {pendingPhotoCount > 0 ? ` · ${pendingPhotoCount} 张待定位` : ''}
        </span>
      </div>

      {notice ? <p className="block-notice">{notice}</p> : null}
      {toast ? (
        <p className="block-toast" data-testid="block-toast" role="status">
          {toast}
        </p>
      ) : null}
      {errorText ? (
        <p className="block-toast block-toast--warn" data-testid="block-error" role="alert">
          {errorText}
        </p>
      ) : null}

      <div className="block-scroll" data-scroll-region="block-list">
        <div className="block-list">
          {pointCount === 0 ? (
            <div className="block-empty" data-testid="block-empty">
              <p className="block-empty-title">还没有地点</p>
              <p className="block-empty-body">
                先加一个地点积木，再往里放照片；地点之间会自动留出一段轨迹。
              </p>
              <div className="block-actions">
                <button type="button" className="btn btn-primary" data-action="add-place" onClick={() => handleAddPlace(null)}>
                  ＋ 地点
                </button>
                <button type="button" className="btn btn-ghost" data-action="add-photos" onClick={() => onAddPhotos(null)}>
                  加照片
                </button>
                <button type="button" className="btn btn-ghost" data-action="add-virtual" onClick={handleAddVirtual}>
                  ＋ 虚拟点
                </button>
              </div>
            </div>
          ) : null}
          {renderGap(0)}
          {blocks.map((block) => {
            if (block.kind === 'route') return renderRoute(block);
            const element = renderPlace(block);
            return (
              <div key={block.id} className="block-unit">
                {element}
                {renderGap(pointIndexOf(block.stop.id) + 1)}
              </div>
            );
          })}
        </div>
      </div>

      {issues ? (
        <section className="block-issues" data-testid="block-issues" aria-label="问题清单">
          <header className="block-issues-head">
            <span>{summarizeIssues(issues)}</span>
            <button type="button" className="block-btn" data-action="close-issues" onClick={() => setIssues(null)}>
              收起
            </button>
          </header>
          {issues.length === 0 ? (
            <p className="block-issue-empty">没有发现问题，可以预览了。</p>
          ) : (
            <ul className="block-issue-list" data-scroll-region="block-issues">
              {issues.map((issue, index) => (
                <li key={`${issue.code}-${issue.blockId}-${index}`}>
                  <button
                    type="button"
                    className={`block-issue block-issue--${issue.severity}`}
                    data-issue-code={issue.code}
                    onClick={() => {
                      setFocusIssue(issue.blockId);
                      const node = document.querySelector<HTMLElement>(`[data-block-id="${issue.blockId}"]`);
                      node?.scrollIntoView?.({ block: 'center' });
                      window.setTimeout(() => setFocusIssue(null), 1600);
                    }}
                  >
                    <span className="block-issue-code">{issue.severity === 'warning' ? '提醒' : '要修'}</span>
                    <span className="block-issue-text">{issue.message}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {newVirtual ? (
        <div className="block-new-virtual" data-testid="new-virtual" role="dialog" aria-label="新建虚拟点">
          <header className="block-new-virtual-head">
            <span>新建虚拟点</span>
            <button type="button" className="block-btn" data-action="cancel-new-virtual" onClick={() => setNewVirtual(null)}>
              取消
            </button>
          </header>
          <div className="block-icon-picker" role="group" aria-label="选择图标">
            {VIRTUAL_ICONS.map((def) => (
              <button
                key={def.key}
                type="button"
                className={`block-icon-option${newVirtual.type === def.key ? ' is-active' : ''}`}
                data-icon={def.key}
                aria-label={`${def.label}：${def.hint}`}
                title={`${def.label}：${def.hint}`}
                onClick={() => setNewVirtual({ ...newVirtual, type: def.key })}
              >
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  {def.paths.map((d, index) => (
                    <path
                      key={index}
                      d={d}
                      fill={(def.strokePaths ?? []).includes(d) ? 'none' : 'currentColor'}
                      stroke={(def.strokePaths ?? []).includes(d) ? 'currentColor' : 'none'}
                      strokeWidth="1.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ))}
                </svg>
              </button>
            ))}
          </div>
          <input
            className="fl-input"
            data-testid="new-virtual-note"
            placeholder="一行补充（如：今晚住这里）"
            maxLength={60}
            value={newVirtual.note}
            onChange={(event) => setNewVirtual({ ...newVirtual, note: event.target.value })}
          />
          <button
            type="button"
            className="btn btn-primary"
            data-action="new-virtual-pick"
            onClick={() => {
              setPicker({
                kind: 'virtual',
                afterStopId: null,
                virtualType: newVirtual.type,
                note: newVirtual.note,
              });
              setNewVirtual(null);
            }}
          >
            选位置
          </button>
        </div>
      ) : null}

      <div className="block-dock" role="toolbar" aria-label="积木操作">
        <div className="dock-group">
          <button type="button" className="dock-icon" data-action="undo" aria-label="撤销" title="撤销" disabled={!canUndo} onClick={onUndo}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path d="M9 7 4 12l5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M4 12h9a5 5 0 0 1 0 10h-2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button type="button" className="dock-icon" data-action="redo" aria-label="重做" title="重做" disabled={!canRedo} onClick={onRedo}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path d="m15 7 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M20 12h-9a5 5 0 0 0 0 10h2" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button type="button" className="dock-icon dock-icon--danger" data-action="clear" aria-label="清空当前行程" title="清空当前行程" onClick={onClear}>
            <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>

        <div className="dock-group">
          <button type="button" className="btn btn-ghost" data-action="add-place" onClick={() => handleAddPlace(null)}>
            ＋ 地点
          </button>
          <button type="button" className="btn btn-ghost" data-action="add-virtual" onClick={handleAddVirtual}>
            ＋ 虚拟点
          </button>
          <button type="button" className="btn btn-ghost" data-action="validate" onClick={() => setIssues(validateDraft(draft))}>
            校验
          </button>
          {onOpenPhotoTray ? (
            <button type="button" className="btn btn-ghost" data-action="photo-tray" onClick={onOpenPhotoTray}>
              照片{pendingPhotoCount > 0 ? `（${pendingPhotoCount}）` : ''}
            </button>
          ) : null}
        </div>

        <div className="dock-group dock-group--export">
          <button type="button" className="btn btn-ghost" data-action="preview-image" onClick={() => guard('preview-image')}>
            预览效果图
          </button>
          <button type="button" className="btn btn-ghost" data-action="generate-image" onClick={() => guard('generate-image')}>
            生成效果图
          </button>
          <button type="button" className="btn btn-ghost" data-action="preview-play" onClick={() => guard('preview-play')}>
            预览演示
          </button>
          <button type="button" className="btn btn-primary" data-action="generate-play" onClick={() => guard('generate-play')}>
            生成视频
          </button>
        </div>
      </div>

      {drawerSlot}

      <CoordsPicker
        open={picker !== null}
        title={
          picker === null
            ? ''
            : picker.kind === 'point'
              ? picker.title
              : '给这个虚拟点选位置'
        }
        initial={picker?.kind === 'point' ? pickerInitial(picker.stopId) : null}
        mapFactory={mapFactory}
        onPick={handlePick}
        onCancel={() => setPicker(null)}
      />

      <InspectPopover
        card={hover.card}
        anchor={hover.anchor}
        visible={hover.visible}
        testId="block-inspect"
      />
    </div>
  );
}
