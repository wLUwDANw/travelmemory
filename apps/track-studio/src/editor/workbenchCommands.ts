/** 工作台的**交互决策**（阶段 22.1）——纯函数，不碰 DOM、不碰 React。
 *
 * ## 为什么要把"点一下会发生什么"抽出来
 *
 * 用户报的问题不是样式，而是**语义**：左键点地图会凭空多出一个站点。这类"点错了"
 * 的 bug 每修一次都要动组件，而组件里混着投影、拖动、双尺度、抽屉……
 * 抽成纯函数之后，"左键点空白应该怎样""右键菜单有哪些项""移动多少才算拖动"
 * 可以逐个断言，画布只负责把事件喂进来。
 *
 * 同一份规则同时服务两个入口 —— 独立版与嵌入版共用 `CanvasEditor`，
 * 所以**不存在**"两个 App 各写一套 map click handler"的可能。
 */

export type ContextAction = 'add-stop' | 'add-photo-stop' | 'locate-photo' | 'cancel';

export interface ContextMenuItem {
  id: ContextAction;
  label: string;
  /** 第二行说明（写清楚"会发生什么"，用户才敢点）。 */
  hint: string;
  /** 当前不可用时的理由；有值即置灰。 */
  disabledReason?: string;
}

/**
 * 右键菜单的固定四项。
 *
 * 顺序是有意的：最常用的"加一个普通站"在最上面，"取消"在最下面 ——
 * 与系统右键菜单的心智一致，用户不会误点到第四项。
 */
export const CONTEXT_MENU_ITEMS: readonly ContextMenuItem[] = [
  { id: 'add-stop', label: '添加普通站点', hint: '在这个位置放一个新站（可先改名）' },
  { id: 'add-photo-stop', label: '添加照片站点', hint: '把一张待定位的照片放到这里' },
  { id: 'locate-photo', label: '在此处补坐标', hint: '先从照片托盘挑一张，再放到这里' },
  { id: 'cancel', label: '取消', hint: '什么都不做' },
];

/** 一次右键的上下文：屏幕位置（菜单贴哪）+ 地理坐标（点在哪）。 */
export interface ContextPoint {
  /** 容器内像素。 */
  x: number;
  y: number;
  lat: number;
  lng: number;
}

export type ContextMenuMode = 'root' | 'stop-form' | 'photo-list';

/** 拖动判定阈值（CSS 像素）。小于它算点击，不算拖动。 */
export const DRAG_THRESHOLD_PX = 5;

/**
 * 是否构成"拖动"。
 *
 * 阈值不能是 0：按住时手指/鼠标必然有 1~2px 抖动，那样每次点击都会变成一次
 * "把站点挪了几米"的编辑 —— 用户会看到撤销栈莫名其妙多一条。
 */
export function isDragGesture(dx: number, dy: number, threshold = DRAG_THRESHOLD_PX): boolean {
  return Math.hypot(dx, dy) >= threshold;
}

/** 左键点地图的语义（**绝不新增站点**）。 */
export type MapLeftClickIntent =
  | { kind: 'place-photo' }
  | { kind: 'clear-selection' };

/**
 * 左键点地图会做什么。
 *
 * - 补坐标态：这一下是"给某张照片定位置"，是用户显式选择过的，允许写坐标；
 * - 其它情况：**只清选中**。阶段 22 之前这里是 `addStopAt`，于是"想平移地图结果
 *   手指抖了一下"就会多出一个站，用户的原话是"左键一点就加站很容易误触"。
 */
export function resolveLeftClick(placing: boolean): MapLeftClickIntent {
  return placing ? { kind: 'place-photo' } : { kind: 'clear-selection' };
}

/** 右键菜单里某一项点击后应该做什么。 */
export type ContextOutcome =
  | { kind: 'open-stop-form' }
  | { kind: 'open-photo-list' }
  | { kind: 'pick-photo-from-tray' }
  | { kind: 'close' };

export function resolveContextAction(action: ContextAction): ContextOutcome {
  switch (action) {
    case 'add-stop':
      return { kind: 'open-stop-form' };
    case 'add-photo-stop':
      return { kind: 'open-photo-list' };
    case 'locate-photo':
      return { kind: 'pick-photo-from-tray' };
    case 'cancel':
    default:
      return { kind: 'close' };
  }
}

/**
 * 站点默认名。
 *
 * 用户没填名字时用"第 N 站"而不是"新站点"：一串同名站排在列表里根本分不出谁是谁，
 * 而序号是它唯一的身份。序号取"当前站数 + 1"，因为这一站马上就加进去了。
 */
export function defaultStopName(stopCount: number): string {
  return `第 ${stopCount + 1} 站`;
}

/** 照片的坐标文案（照片库与 inspector 共用一套格式）。 */
export function formatCoord(lat?: number, lng?: number, digits = 4): string {
  if (typeof lat !== 'number' || typeof lng !== 'number') return '未定位';
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '未定位';
  return `${lat.toFixed(digits)}, ${lng.toFixed(digits)}`;
}
