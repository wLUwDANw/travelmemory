/** 导航栈的契约测试（阶段 22）。
 *
 * 这个文件守的是用户明确提过的一条要求：
 * **"返回必须是正确的上一级，不要一下返回到底；返回后输入的文字、草稿、滚动位置都不能丢。"**
 *
 * 所以测的不是"函数能跑"，而是四件事：
 *   1. 连开四层，退四次，一次退一层；
 *   2. 同一层重复打开不叠两个；
 *   3. 输入文字与滚动位置跟着栈活着；
 *   4. 所有函数都不改入参（React 里靠引用比较决定要不要重渲染）。
 */

import { describe, expect, it } from 'vitest';

import {
  backAffordance,
  canBack,
  clearTextDraft,
  createNav,
  currentLayer,
  dropLayer,
  getScrollPosition,
  getTextDraft,
  popFrame,
  pushFrame,
  replaceTop,
  setScrollPosition,
  setSelectedPhoto,
  setTextDraft,
  topFrame,
} from './workspaceNav';

describe('导航栈', () => {
  it('连开四层再退四次：逐层退出，不跳层', () => {
    let nav = createNav();
    for (const layer of ['photo-tray', 'inspector', 'list', 'locate'] as const) {
      nav = pushFrame(nav, layer);
    }
    expect(nav.stack.map((frame) => frame.layer)).toEqual([
      'photo-tray',
      'inspector',
      'list',
      'locate',
    ]);

    const seen: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const result = popFrame(nav);
      seen.push(result.popped?.layer ?? 'none');
      nav = result.nav;
    }
    expect(seen).toEqual(['locate', 'list', 'inspector', 'photo-tray']);
    expect(nav.stack).toHaveLength(0);
    expect(canBack(nav)).toBe(false);
  });

  it('同一层重复打开不叠第二个（连点两次「文字版」）', () => {
    let nav = pushFrame(createNav(), 'list', { a: 1 });
    nav = pushFrame(nav, 'list', { b: 2 });
    expect(nav.stack).toHaveLength(1);
    // 参数合并而不是丢一个
    expect(nav.stack[0].params).toEqual({ a: 1, b: 2 });
  });

  it('空栈 pop 是安全的（不会负索引，也不会返回 undefined 的 frame）', () => {
    const nav = createNav();
    const result = popFrame(nav);
    expect(result.nav).toBe(nav);
    expect(result.popped).toBeNull();
  });

  it('topFrame / currentLayer / canBack 三者一致', () => {
    const empty = createNav();
    expect(topFrame(empty)).toBeNull();
    expect(currentLayer(empty)).toBeNull();
    expect(canBack(empty)).toBe(false);

    const one = pushFrame(empty, 'play');
    expect(topFrame(one)?.layer).toBe('play');
    expect(currentLayer(one)).toBe('play');
    expect(canBack(one)).toBe(true);
  });

  it('frame id 是确定性的（同一深度同一层 → 同一个 id）', () => {
    const a = pushFrame(createNav(), 'list');
    const b = pushFrame(createNav(), 'list');
    expect(a.stack[0].id).toBe(b.stack[0].id);
  });

  it('dropLayer 移走指定层，其余顺序不变', () => {
    let nav = pushFrame(createNav(), 'list');
    nav = pushFrame(nav, 'play');
    nav = pushFrame(nav, 'done');
    const next = dropLayer(nav, 'play');
    expect(next.stack.map((frame) => frame.layer)).toEqual(['list', 'done']);
  });

  it('replaceTop 把播放换成完成，不留下"播放"叠在下面', () => {
    let nav = pushFrame(createNav(), 'list');
    nav = pushFrame(nav, 'play');
    const next = replaceTop(nav, 'done');
    expect(next.stack.map((frame) => frame.layer)).toEqual(['list', 'done']);
  });
});

describe('返回后状态保留', () => {
  it('输入文字：关掉抽屉再打开，文字还在', () => {
    let nav = pushFrame(createNav(), 'list');
    nav = setTextDraft(nav, 'trip-title', '江南水乡（改到一半');
    // 关闭抽屉（pop）不会清 textDrafts —— 这正是"返回不丢输入"的实现方式
    nav = popFrame(nav).nav;
    nav = pushFrame(nav, 'list');
    expect(getTextDraft(nav, 'trip-title')).toBe('江南水乡（改到一半');
  });

  it('只有显式清空才丢（用户点取消/提交）', () => {
    let nav = setTextDraft(createNav(), 'k', 'abc');
    expect(getTextDraft(nav, 'k')).toBe('abc');
    nav = clearTextDraft(nav, 'k');
    expect(getTextDraft(nav, 'k', '默认')).toBe('默认');
  });

  it('滚动位置按 key 记，回到该层能恢复', () => {
    let nav = setScrollPosition(createNav(), 'list', 420);
    nav = setScrollPosition(nav, 'photo-tray', 80);
    expect(getScrollPosition(nav, 'list')).toBe(420);
    expect(getScrollPosition(nav, 'photo-tray')).toBe(80);
    expect(getScrollPosition(nav, 'never')).toBe(0);
  });

  it('选中照片是"跨层共享"的，弹层不影响它', () => {
    let nav = setSelectedPhoto(createNav(), 'p7');
    nav = pushFrame(nav, 'inspector', { photoId: 'p7' });
    nav = popFrame(nav).nav;
    expect(nav.selectedPhotoId).toBe('p7');
  });

  it('同值写入返回同一个引用（避免无意义重渲染）', () => {
    const nav = setTextDraft(createNav(), 'k', 'x');
    expect(setTextDraft(nav, 'k', 'x')).toBe(nav);
    expect(setSelectedPhoto(nav, null)).toBe(nav);
  });
});

describe('返回块语义', () => {
  it('栈里有东西 → back；栈空 → close', () => {
    expect(backAffordance(createNav())).toEqual({ kind: 'close', label: '退出' });
    expect(backAffordance(pushFrame(createNav(), 'list'))).toEqual({
      kind: 'back',
      label: '返回',
    });
  });
});

describe('不可变', () => {
  it('push / pop / 写入都不改入参', () => {
    const base = createNav();
    const pushed = pushFrame(base, 'list');
    expect(base.stack).toHaveLength(0);
    expect(pushed.stack).toHaveLength(1);

    const withText = setTextDraft(pushed, 'k', 'v');
    expect(pushed.textDrafts).toEqual({});
    expect(withText.textDrafts).toEqual({ k: 'v' });

    const popped = popFrame(withText).nav;
    expect(withText.stack).toHaveLength(1);
    expect(popped.stack).toHaveLength(0);
    // 文字不因为 pop 被清
    expect(popped.textDrafts).toEqual({ k: 'v' });
  });
});
