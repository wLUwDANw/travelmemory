/** 撤销/重做：`{past, present, future}` 三段式，纯函数，上限 50 步（阶段 18）。
 *
 * ## 为什么单独一个文件，不塞进 `editorModel.ts`
 *
 * 数据模型不知道"历史"这回事。把 `past/future` 塞进 `EditableJourney` 会让
 * 每个 `draftToTrailPhotos` 的调用方都要绕过它们，而且导出的 bundle 会带上一坨
 * 编辑历史（用户的撤销栈不该进 journey.json）。
 *
 * ## 为什么有 `commit` 和 `replace`
 *
 * 画布拖动一次会触发几十次 pointermove。如果每次都 commit，撤一次只退一个像素，
 * 用户要按 200 次 Ctrl+Z。所以约定：
 *
 *   - 拖动**过程中**调 `replace`（改现状、不记历史）；
 *   - 松手时调 `commit`（把"拖动前"压进 past）。
 *
 * ## 上限 50 步
 *
 * 每次 commit 存一份完整草稿。一份草稿含缩略图 dataURL，看着"很大"，
 * 但那是**共享引用**（`{...draft}` 只复制数组与站点对象，photo 对象不复制），
 * 所以真正的增量只有站点数组与几个字符串。50 步足够，也避免无限增长。
 */

export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
}

export const HISTORY_LIMIT = 50;

export function createHistory<T>(present: T): HistoryState<T> {
  return { past: [], present, future: [] };
}

/** 提交一次新状态：清空 redo 栈，past 超过上限时丢最旧的。 */
export function commit<T>(state: HistoryState<T>, next: T): HistoryState<T> {
  if (Object.is(next, state.present)) return state;
  const past = [...state.past, state.present];
  const trimmed = past.length > HISTORY_LIMIT ? past.slice(past.length - HISTORY_LIMIT) : past;
  return { past: trimmed, present: next, future: [] };
}

/**
 * 「先 replace 预览、后 commit」的收尾提交。
 *
 * 拖动期间会调 `replace` 把现状改掉；松手时如果再调 `commit(state, next)`，
 * 因为 `state.present` 已经等于 `next`，它会判定"没变化"而**不记历史** ——
 * 整次拖动就撤不回去了（阶段 18 实测踩到）。
 *
 * 所以这里显式传入"拖动开始前的那份草稿" `before`：past 压它，present 用 `next`。
 */
export function commitFrom<T>(state: HistoryState<T>, next: T, before: T): HistoryState<T> {
  if (Object.is(next, before)) return state;
  const past = [...state.past, before];
  const trimmed = past.length > HISTORY_LIMIT ? past.slice(past.length - HISTORY_LIMIT) : past;
  return { past: trimmed, present: next, future: [] };
}

/** 只改现状、不记历史（拖动中）。不清空 redo 栈 —— 松手时那次 commit 才清。 */
export function replace<T>(state: HistoryState<T>, next: T): HistoryState<T> {
  if (Object.is(next, state.present)) return state;
  return { ...state, present: next };
}

export function canUndo<T>(state: HistoryState<T>): boolean {
  return state.past.length > 0;
}

export function canRedo<T>(state: HistoryState<T>): boolean {
  return state.future.length > 0;
}

export function undo<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
  };
}

export function redo<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) return state;
  const [next, ...rest] = state.future;
  return {
    past: [...state.past, state.present],
    present: next,
    future: rest,
  };
}

/** 判断一个键盘事件是不是撤销/重做（Mac 的 ⌘ 与 Windows 的 Ctrl 都认）。 */
export function historyIntent(event: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): 'undo' | 'redo' | null {
  if (!event.ctrlKey && !event.metaKey) return null;
  const key = event.key.toLowerCase();
  if (key !== 'z') return null;
  return event.shiftKey ? 'redo' : 'undo';
}
