/** 文字版列表编辑器（阶段 18 / W18-2）。
 *
 * ## 它只做一件事：把 `EditableJourney` 摊成"天 → 站"的行
 *
 * 不做坐标计算、不碰地图、不持有副本。所有改动都变成 `onChange(next)`，
 * 由父组件压进撤销栈 —— 这样"列表改一下、画布立刻跟着变"是天然的：
 * 两个编辑器读的是同一个 `draft`。
 *
 * ## 三个交互决定
 *
 * 1. **改名在失焦时提交**。逐字符提交会把"西湖"拆成两条历史（西 / 西湖），
 *    撤销一次只退一个字。输入框本地存草稿，blur / Enter 才 `renameStop`。
 * 2. **排序有两个入口**：拖动整行（鼠标）+ ↑ / ↓ 按钮（键盘）。
 *    只做拖动的话，键盘用户没法排序 —— 这是任务书"Tab 能到所有控件"的底线。
 * 3. **无坐标只打标，不禁用**。任务书说"不给进线"，但用户仍然可以改名/删/调序；
 *    真正过滤发生在 `draftToTrailPhotos`，这里只把后果说清楚（"播放时跳过"）。
 */

import { useEffect, useMemo, useRef, useState } from 'react';

import { TRANSPORT_MODES, TRANSPORT_STYLE } from '@travelmemory/trail';

import {
  removePhoto,
  removeStop,
  renameStop,
  reorderStops,
  setTransport,
  stopIsPlaced,
  type EditableJourney,
  type EditableStop,
} from '../core/editorModel';
import { clusterStops, type ScopeChoice } from '../core/viewScope';
import './editor.css';

export interface ListEditorProps {
  draft: EditableJourney;
  /** 提交一次改动（父组件负责压历史栈）。 */
  onChange: (next: EditableJourney) => void;
  /** 切到地图版编辑器。**没有实现时不要传**：宁可不显示按钮，也不摆一个点了没反应的假开关。 */
  onOpenCanvas?: () => void;
  /** 再加几张照片。`input[type=file]` 由调用方持有，组件只负责按钮。 */
  onAddPhotos?: () => void;
  /** 顶部一行状态说明（"正在接收主应用的照片…"这类）。 */
  notice?: string;
  /** 视图尺度（阶段 21）。不传 `onScopeChoiceChange` 就不显示切换按钮。 */
  scopeChoice?: ScopeChoice;
  onScopeChoiceChange?: (next: ScopeChoice) => void;
  /**
   * `'drawer'`：作为浮层抽屉的内容渲染（阶段 22）。
   *
   * 区别只有一处：**不渲染自己的头部**。抽屉头已经给了标题和关闭按钮，
   * 再来一条"← 返回 / 播放轨迹"就是两层壳叠在一起 —— 那正是用户抱怨的"像网页"。
   * 播放按钮仍然保留（在底部操作条里），因为它是最常用的出口。
   */
  variant?: 'page' | 'drawer';
  /** 未提交的输入（站点名），由父组件的导航栈保存。 */
  textDrafts?: Record<string, string>;
  onTextDraftChange?: (key: string, value: string) => void;
  /**
   * 有照片缺坐标时的批量补点入口。
   *
   * 不传就不显示 —— 深色独立版靠画布拖动定位，没有这个页面；
   * 浅色嵌入版有（`LocationEditor` 能地图点选，比拖站点精确）。
   */
  onFixLocations?: () => void;
  onPlay: () => void;
  onBack: () => void;
  /** 播放时会被跳过的照片数（来自 `unplacedPhotoIds`）。 */
  skippedCount: number;
}

/** 分组：按 `date` 聚站，日期未知的排最后。 */
function groupByDate(draft: EditableJourney): Array<{ date: string; stops: EditableStop[] }> {
  const groups: Array<{ date: string; stops: EditableStop[] }> = [];
  for (const stop of draft.stops) {
    const last = groups[groups.length - 1];
    if (last && last.date === stop.date) last.stops.push(stop);
    else groups.push({ date: stop.date, stops: [stop] });
  }
  // 日期未知（''）排最后：与 `editorModel.normalize` 的排序一致
  return groups.sort((a, b) => {
    const ka = a.date || '9999-12-31';
    const kb = b.date || '9999-12-31';
    return ka.localeCompare(kb);
  });
}

/** 名称输入框：本地缓冲，失焦/回车才提交（见文件头第 1 条）。 */
function NameField({
  value,
  onCommit,
  draftValue,
  onDraftChange,
}: {
  value: string;
  onCommit: (next: string) => void;
  /**
   * 受控的"半截输入"（阶段 22.1）。
   *
   * 不传时退回组件内部 state —— 那只在"输入框一直挂着"时成立。抽屉一关，
   * 组件卸载，半截名字就没了。传了 `textDrafts` 之后，关掉再打开、返回上一级
   * 再回来，输入都还在（任务书 §2.3 的硬要求）。
   */
  draftValue?: string;
  onDraftChange?: (next: string) => void;
}) {
  const [localText, setLocalText] = useState(value);
  const text = draftValue ?? localText;
  const setText = (next: string): void => {
    if (onDraftChange) onDraftChange(next);
    else setLocalText(next);
  };
  useEffect(() => {
    if (draftValue === undefined) setLocalText(value);
  }, [value, draftValue]);
  const commit = (): void => {
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      setText(value); // 空名字不合法：退回原值，不提交
      return;
    }
    if (trimmed !== value) onCommit(trimmed);
  };
  return (
    <input
      className="editor-name"
      type="text"
      value={text}
      aria-label="地点名"
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
          (event.target as HTMLInputElement).blur();
        }
        if (event.key === 'Escape') {
          // Esc = 放弃这次改名：本地与受控草稿都退回原值
          setText(value);
          (event.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

export function ListEditor({
  draft,
  onChange,
  onOpenCanvas,
  onAddPhotos,
  notice,
  onFixLocations,
  scopeChoice = 'auto',
  onScopeChoiceChange,
  variant = 'page',
  textDrafts,
  onTextDraftChange,
  onPlay,
  onBack,
  skippedCount,
}: ListEditorProps): JSX.Element {
  /** 拖动中的站点 id（用 ref 而不是 state：dragstart 到 drop 之间不需要重渲染）。 */
  const draggingId = useRef<string | null>(null);
  const groups = groupByDate(draft);

  const photosTotal = draft.stops.reduce((sum, stop) => sum + stop.photos.length, 0);
  const unplacedStops = draft.stops.filter((stop) => !stopIsPlaced(stop)).length;

  /**
   * 宏观视图下每行要标"并入哪一组"。
   *
   * **只读、不隐藏、不减行**：文字版的职责是让编辑真相完整可见（改名、排序、删除都在这里），
   * 气泡是画布的事。把这些站藏起来会让"我明明有三站，列表只有两行"变成新的困惑。
   */
  const clusterByStop = useMemo(() => {
    const view = clusterStops(draft);
    const map = new Map<string, { name: string; count: number }>();
    for (const cluster of view.clusters) {
      const name = cluster.members[0]?.name ?? '站点组';
      for (const member of cluster.members) {
        map.set(member.id, { name, count: cluster.members.length });
      }
    }
    return map;
  }, [draft]);

  const handleDrop = (date: string, toIndexInDay: number): void => {
    const id = draggingId.current;
    draggingId.current = null;
    if (!id) return;
    const target = draft.stops.find((stop) => stop.id === id);
    if (!target || target.date !== date) return; // 跨天不在这里做：日期是事实，靠"改日期"而非拖动
    onChange(reorderStops(draft, id, toIndexInDay));
  };

  return (
    <div className={`editor${variant === 'drawer' ? ' editor--in-drawer' : ''}`}>
      {variant === 'page' && (
      <header className="editor-toolbar">
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          ← 返回
        </button>
        <div className="editor-title">
          {draft.title} · {draft.stops.length} 站 / {photosTotal} 张
        </div>
        <div className="editor-actions">
          {onScopeChoiceChange && (
            <div className="scope-switch" role="group" aria-label="视图尺度">
              {(
                [
                  ['auto', '自动'],
                  ['macro', '宏观'],
                  ['micro', '微观'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`btn btn-ghost${scopeChoice === value ? ' is-active' : ''}`}
                  data-scope-choice={value}
                  aria-pressed={scopeChoice === value}
                  onClick={() => onScopeChoiceChange(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {onOpenCanvas && (
            <button
              type="button"
              className="btn"
              onClick={onOpenCanvas}
              data-view-switch="canvas"
            >
              地图版
            </button>
          )}
          {onAddPhotos && (
            <button type="button" className="btn" onClick={onAddPhotos} data-action="add-photos">
              ＋ 照片
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={onPlay}>
            播放轨迹
          </button>
        </div>
      </header>
      )}

      {variant === 'drawer' && (
        <div className="drawer-actions">
          {onScopeChoiceChange && (
            <div className="scope-switch" role="group" aria-label="视图尺度">
              {(
                [
                  ['auto', '自动'],
                  ['macro', '宏观'],
                  ['micro', '微观'],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`btn btn-ghost${scopeChoice === value ? ' is-active' : ''}`}
                  data-scope-choice={value}
                  aria-pressed={scopeChoice === value}
                  onClick={() => onScopeChoiceChange(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <button type="button" className="btn btn-primary" onClick={onPlay} data-action="play">
            播放
          </button>
        </div>
      )}

      {notice ? <p className="editor-hint">{notice}</p> : null}

      {(unplacedStops > 0 || skippedCount > 0) && (
        <p className="editor-hint">
          {unplacedStops > 0 && <>有 {unplacedStops} 个站点没有位置，</>}
          {skippedCount > 0 ? `${skippedCount} 张照片播放时会跳过。` : '这些站点不会出现在轨迹上。'}
          切到「地图版」点一下就能给它们定位。
          {onFixLocations && (
            <button type="button" className="editor-inline-btn" onClick={onFixLocations}>
              逐张补坐标
            </button>
          )}
        </p>
      )}

      {/* 抽屉里的唯一滚动区（阶段 22.3）：底部的尺度 / 播放条不跟着滚走 */}
      <div className="editor-days" data-scroll-region="list-drawer">
        {groups.map((group) => (
          <section key={group.date || 'unknown'} className="editor-day">
            <h3 className="editor-day-title">
              {group.date || '日期未知'}
              <span className="editor-day-count">{group.stops.length} 站</span>
            </h3>

            {group.stops.map((stop, indexInDay) => {
              const placed = stopIsPlaced(stop);
              const cover = stop.photos.find((photo) => photo.thumbnailDataUrl)?.thumbnailDataUrl;
              return (
                <div
                  key={stop.id}
                  className={`editor-row${placed ? '' : ' editor-row--unplaced'}`}
                  draggable
                  onDragStart={() => {
                    draggingId.current = stop.id;
                  }}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    handleDrop(group.date, indexInDay);
                  }}
                >
                  <div className="editor-thumb" aria-hidden="true">
                    {cover ? <img src={cover} alt="" /> : <span>空站</span>}
                  </div>

                  <div className="editor-main">
                    <NameField
                      value={stop.name}
                      draftValue={textDrafts?.[`stop-name:${stop.id}`]}
                      onDraftChange={
                        onTextDraftChange
                          ? (next) => onTextDraftChange(`stop-name:${stop.id}`, next)
                          : undefined
                      }
                      onCommit={(name) => {
                        onChange(renameStop(draft, stop.id, name));
                        // 提交后清掉半截输入，否则下次打开会看到"已经生效的旧草稿"
                        onTextDraftChange?.(`stop-name:${stop.id}`, '');
                      }}
                    />
                    <div className="editor-meta">
                      <span>{stop.photos.length} 张</span>
                      {!placed && <span className="editor-unplaced">未定位</span>}
                      {stop.manualLat !== undefined && <span className="editor-manual">已手动定位</span>}
                      {clusterByStop.has(stop.id) && (
                        <span className="editor-cluster">
                          并入：{clusterByStop.get(stop.id)!.name}（
                          {clusterByStop.get(stop.id)!.count} 站）
                        </span>
                      )}
                    </div>
                  </div>

                  <label className="editor-transport">
                    <span className="editor-transport-label">到下一站</span>
                    <select
                      className="transport-select"
                      value={stop.transportToNext ?? ''}
                      aria-label={`${stop.name} 到下一站的交通方式`}
                      onChange={(event) =>
                        onChange(
                          setTransport(
                            draft,
                            stop.id,
                            event.target.value as (typeof TRANSPORT_MODES)[number],
                          ),
                        )
                      }
                    >
                      {TRANSPORT_MODES.map((mode) => (
                        <option key={mode} value={mode}>
                          {TRANSPORT_STYLE[mode].label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="editor-row-actions">
                    <button
                      type="button"
                      className="btn btn-ghost"
                      aria-label={`把 ${stop.name} 上移`}
                      disabled={indexInDay === 0}
                      onClick={() => onChange(reorderStops(draft, stop.id, indexInDay - 1))}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      aria-label={`把 ${stop.name} 下移`}
                      disabled={indexInDay === group.stops.length - 1}
                      onClick={() => onChange(reorderStops(draft, stop.id, indexInDay + 1))}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      aria-label={`删除 ${stop.name}`}
                      onClick={() => onChange(removeStop(draft, stop.id))}
                    >
                      删除
                    </button>
                  </div>

                  {stop.photos.length > 0 && (
                    <ul className="editor-photos">
                      {stop.photos.map((photo) => (
                        <li key={photo.id} className="editor-photo">
                          <img src={photo.thumbnailDataUrl} alt="" />
                          <button
                            type="button"
                            className="editor-photo-remove"
                            aria-label={`删除照片 ${photo.name}`}
                            onClick={() => onChange(removePhoto(draft, photo.id))}
                          >
                            ×
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </section>
        ))}
      </div>

      {draft.stops.length === 0 && (
        <p className="editor-empty">
          还没有照片。
          {onAddPhotos ? '点右上角「＋ 照片」选几张，' : '回到上一页导入照片，'}
          或切到「地图版」在画布上点一下先放个站。
        </p>
      )}
    </div>
  );
}
