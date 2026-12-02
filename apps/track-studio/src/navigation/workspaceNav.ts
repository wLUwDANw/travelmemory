/** 工作台导航栈（阶段 22）。
 *
 * ## 为什么要有显式栈
 *
 * 阶段 20 之前，层级靠一堆 `if (mode === 'edit') ... if (mode === 'play') ...` 表达。
 * 那样做出来的返回只有两种：退回某个写死的上一级，或者直接退出模块 ——
 * 用户在"照片详情 → 文字抽屉 → 编辑"这样的三层里按下返回，会一次退到底。
 *
 * 这里把它变成数据结构：打开一层就 push，返回就 pop。谁也不用猜"上一级是谁"。
 *
 * ## 三条不变量
 *
 * 1. **业务真相不在栈里**。`draft` / `history` 是草稿，栈只描述"界面开到第几层"。
 *    返回不碰草稿 —— 这就是"返回后草稿不丢"的实现方式（不是靠备份恢复）。
 * 2. **输入文字与滚动位置挂在栈上**（`textDrafts` / `scrollPositions`），
 *    跟着 frame 一起被弹出、再打开时恢复。
 * 3. **`back` 与 `close` 是两件事**。`back` 只 pop；`close` 才清空整栈（用户明确退出模块）。
 *
 * 全部是纯函数，不碰 React、不碰 DOM —— 这样"连开四层再退四次"可以直接单测。
 */

export type WorkspaceLayer =
  | 'source'
  | 'photo-tray'
  | 'list'
  | 'inspector'
  | 'locate'
  | 'play'
  | 'done';

export interface NavFrame {
  id: string;
  layer: WorkspaceLayer;
  /** 这一层打开时带的参数（如 `{ photoId }`）。 */
  params?: Record<string, unknown>;
  /** 这一层自己的界面状态：选中的照片、展开的分组等。 */
  uiState?: Record<string, unknown>;
}

export interface NavState {
  /** 从下到上。空数组 = 只有地图工作台本身（没有任何浮层）。 */
  stack: NavFrame[];
  /** 未提交的输入文字。key 由调用方定（如 `'trip-title'`、`'share-recipient'`）。 */
  textDrafts: Record<string, string>;
  /** 列表滚动位置，按 layer 记。 */
  scrollPositions: Record<string, number>;
  /** 当前高亮的照片（托盘 ↔ 画布共用）。 */
  selectedPhotoId: string | null;
}

export function createNav(): NavState {
  return { stack: [], textDrafts: {}, scrollPositions: {}, selectedPhotoId: null };
}

/** 栈顶（没有就是 null）。 */
export function topFrame(nav: NavState): NavFrame | null {
  return nav.stack.length > 0 ? nav.stack[nav.stack.length - 1] : null;
}

export function canBack(nav: NavState): boolean {
  return nav.stack.length > 0;
}

/** 当前开着的层（给"哪个浮层该显示"用）。 */
export function currentLayer(nav: NavState): WorkspaceLayer | null {
  return topFrame(nav)?.layer ?? null;
}

/**
 * 打开一层。
 *
 * **同一层不重复 push**：连点两次「文字版」不该出现两个抽屉（用户第二次点
 * 期望的是"已经开着"，不是"又叠一个"）。已经在该层就把参数并进去。
 */
export function pushFrame(
  nav: NavState,
  layer: WorkspaceLayer,
  params?: Record<string, unknown>,
  uiState?: Record<string, unknown>,
): NavState {
  const top = topFrame(nav);
  if (top && top.layer === layer) {
    return {
      ...nav,
      stack: [
        ...nav.stack.slice(0, -1),
        { ...top, params: { ...top.params, ...params }, uiState: { ...top.uiState, ...uiState } },
      ],
    };
  }
  const frame: NavFrame = {
    // id 用"层名 + 当前深度"：确定性、可测，不需要随机数
    id: `${layer}#${nav.stack.length}`,
    layer,
    ...(params ? { params } : {}),
    ...(uiState ? { uiState } : {}),
  };
  return { ...nav, stack: [...nav.stack, frame] };
}

/**
 * 返回上一级。
 *
 * 返回 `{ nav, popped }`：`popped` 是刚关掉的那一层（可能为 null）。
 * 调用方据此决定"回到哪一层要恢复什么"（比如关掉 inspector 要还原托盘选中）。
 */
export function popFrame(nav: NavState): { nav: NavState; popped: NavFrame | null } {
  if (nav.stack.length === 0) return { nav, popped: null };
  return {
    nav: { ...nav, stack: nav.stack.slice(0, -1) },
    popped: nav.stack[nav.stack.length - 1],
  };
}

/** 直接关掉某层（比如播放完成时把 play 换成 done）。 */
export function dropLayer(nav: NavState, layer: WorkspaceLayer): NavState {
  const stack = nav.stack.filter((frame) => frame.layer !== layer);
  return stack.length === nav.stack.length ? nav : { ...nav, stack };
}

/** 关掉最新一层并换成另一层（`play → done` 用，不留下"播放"叠在下面）。 */
export function replaceTop(nav: NavState, layer: WorkspaceLayer): NavState {
  const { nav: popped } = popFrame(nav);
  return pushFrame(popped, layer);
}

/* ── 输入文字与滚动位置 ─────────────────────────────────────── */

/** 记一笔未提交的输入。**不 trim、不校验** —— 用户打到一半的半截字也要原样留着。 */
export function setTextDraft(nav: NavState, key: string, text: string): NavState {
  if (nav.textDrafts[key] === text) return nav;
  return { ...nav, textDrafts: { ...nav.textDrafts, [key]: text } };
}

export function getTextDraft(nav: NavState, key: string, fallback = ''): string {
  return nav.textDrafts[key] ?? fallback;
}

/** 只在用户真的提交/取消时才清。返回时不清。 */
export function clearTextDraft(nav: NavState, key: string): NavState {
  if (!(key in nav.textDrafts)) return nav;
  const textDrafts = { ...nav.textDrafts };
  delete textDrafts[key];
  return { ...nav, textDrafts };
}

export function setScrollPosition(nav: NavState, key: string, top: number): NavState {
  if (nav.scrollPositions[key] === top) return nav;
  return { ...nav, scrollPositions: { ...nav.scrollPositions, [key]: top } };
}

export function getScrollPosition(nav: NavState, key: string): number {
  return nav.scrollPositions[key] ?? 0;
}

export function setSelectedPhoto(nav: NavState, photoId: string | null): NavState {
  if (nav.selectedPhotoId === photoId) return nav;
  return { ...nav, selectedPhotoId: photoId };
}

/* ── 顶部返回按钮该显示什么 ─────────────────────────────────── */

/**
 * 左上角那个返回块应该长什么样。
 *
 * 栈里有东西 → `back`（回上一级）；
 * 栈空 → `close`（退出模块，嵌入时由宿主关掉这一层）。
 *
 * 这两者**必须分开**：用户在最外层按返回，期望的是"离开这个功能"，
 * 而不是"回到某个我说不清的地方"。
 */
export function backAffordance(nav: NavState): { kind: 'back' | 'close'; label: string } {
  return nav.stack.length > 0
    ? { kind: 'back', label: '返回' }
    : { kind: 'close', label: '退出' };
}
