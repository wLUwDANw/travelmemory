/** `editorHistory` 的契约测试（阶段 18 / W18-1）。 */

import { describe, expect, it } from 'vitest';

import {
  HISTORY_LIMIT,
  canRedo,
  canUndo,
  commit,
  commitFrom,
  createHistory,
  historyIntent,
  redo,
  replace,
  undo,
} from './editorHistory';

describe('commit / undo / redo', () => {
  it('新历史不能撤销也不能重做', () => {
    const state = createHistory(0);
    expect(canUndo(state)).toBe(false);
    expect(canRedo(state)).toBe(false);
    expect(undo(state)).toBe(state);
    expect(redo(state)).toBe(state);
  });

  it('提交后能撤销，撤销后能重做', () => {
    let state = createHistory(0);
    state = commit(state, 1);
    state = commit(state, 2);
    expect(state.present).toBe(2);
    expect(canUndo(state)).toBe(true);

    state = undo(state);
    expect(state.present).toBe(1);
    state = undo(state);
    expect(state.present).toBe(0);
    expect(canUndo(state)).toBe(false);

    state = redo(state);
    expect(state.present).toBe(1);
    state = redo(state);
    expect(state.present).toBe(2);
    expect(canRedo(state)).toBe(false);
  });

  it('撤销后再提交，redo 栈被清空（不能跳到另一条时间线）', () => {
    let state = createHistory(0);
    state = commit(state, 1);
    state = commit(state, 2);
    state = undo(state);
    expect(canRedo(state)).toBe(true);
    state = commit(state, 99);
    expect(canRedo(state)).toBe(false);
    expect(state.present).toBe(99);
  });

  it('提交同一个引用是空操作（避免无意义的撤销步）', () => {
    const draft = { stops: [] };
    const state = createHistory(draft);
    expect(commit(state, draft)).toBe(state);
  });

  it('超过上限时丢最旧的，最近 50 步仍可撤销', () => {
    let state = createHistory(0);
    for (let i = 1; i <= HISTORY_LIMIT + 10; i += 1) state = commit(state, i);
    expect(state.past).toHaveLength(HISTORY_LIMIT);
    expect(state.past[0]).toBe(10);
    for (let i = 0; i < HISTORY_LIMIT; i += 1) state = undo(state);
    expect(state.present).toBe(10);
    expect(canUndo(state)).toBe(false);
  });

  it('replace 改现状但不记历史（拖动中）', () => {
    let state = createHistory(0);
    state = replace(state, 5);
    expect(state.present).toBe(5);
    expect(canUndo(state)).toBe(false);
  });

  it('replace 不清空 redo 栈；松手时那次 commit 才清', () => {
    let state = createHistory(0);
    state = commit(state, 1);
    state = undo(state);
    state = replace(state, 7);
    expect(canRedo(state)).toBe(true);
    state = commit(state, 8);
    expect(canRedo(state)).toBe(false);
  });
});

describe('historyIntent —— 键盘映射', () => {
  const base = { key: 'z', ctrlKey: false, metaKey: false, shiftKey: false };

  it('Ctrl+Z 撤销，Ctrl+Shift+Z 重做', () => {
    expect(historyIntent({ ...base, ctrlKey: true })).toBe('undo');
    expect(historyIntent({ ...base, ctrlKey: true, shiftKey: true })).toBe('redo');
  });

  it('macOS 的 ⌘ 同样生效，大小写不敏感', () => {
    expect(historyIntent({ ...base, key: 'Z', metaKey: true })).toBe('undo');
    expect(historyIntent({ ...base, key: 'Z', metaKey: true, shiftKey: true })).toBe('redo');
  });

  it('不按修饰键的 z 不是撤销（用户可能在输入框里打字）', () => {
    expect(historyIntent(base)).toBeNull();
    expect(historyIntent({ ...base, key: 'y', ctrlKey: true })).toBeNull();
  });
});

describe('commitFrom —— 拖动收尾', () => {
  it('预览已把现状改掉时，仍能压入"拖动前"那一份', () => {
    let state = createHistory('起点');
    state = replace(state, '拖动中');
    // 直接 commit 会被判定"没变化"而不记历史
    expect(commit(state, '拖动中')).toBe(state);

    state = commitFrom(state, '拖动中', '起点');
    expect(state.present).toBe('拖动中');
    expect(undo(state).present).toBe('起点');
  });

  it('before 与 next 相同 → 空操作（点一下没拖动）', () => {
    const state = createHistory('起点');
    expect(commitFrom(state, '起点', '起点')).toBe(state);
  });

  it('同样遵守 50 步上限', () => {
    let state = createHistory(0);
    for (let i = 1; i <= HISTORY_LIMIT + 5; i += 1) state = commitFrom(state, i, i - 1);
    expect(state.past).toHaveLength(HISTORY_LIMIT);
  });
});
