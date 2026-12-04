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

export type ContextAction =
  | 'add-stop'
  | 'add-photo-stop'
  | 'locate-photo'
  | 'move-photo'
  | 'cancel';

export interface ContextMenuItem {
  id: ContextAction;
  label: string;
  /** 第二行说明（写清楚"会发生什么"，用户才敢点）。 */
  hint: string;
  /** 当前不可用时的理由；有值即置灰。 */
  disabledReason?: string;
}

/**
 * 空白处右键的五项（阶段 22.3 起多一项「移动现有照片」）。
 *
 * 顺序是有意的：最常用的"加一个普通站"在最上面；"取消"在最下面 ——
 * 与系统右键菜单的心智一致，用户不会误点到最后一项。
 *
 * 为什么要动态生成而不是常量：`move-photo` 在**没有已定位照片**时必须置灰
 * 并给理由。纯常量只能写死文案，用户点下去才发现"列表是空的"。
 */
export function blankMenuItems(options: {
  /** 草稿里有没有照片（没有 = 照片库为空）。 */
  hasPhotos: boolean;
  /** 其中有没有已经放到地图上的（移动的对象只能是已定位照片）。 */
  hasPlacedPhotos: boolean;
}): ContextMenuItem[] {
  const moveReason = !options.hasPhotos
    ? '照片库为空'
    : !options.hasPlacedPhotos
      ? '还没有放到地图上的照片'
      : undefined;
  return [
    { id: 'add-stop', label: '添加普通站点', hint: '在这个位置放一个新站（可先改名）' },
    { id: 'add-photo-stop', label: '添加照片站点', hint: '把一张待定位的照片放到这里' },
    { id: 'locate-photo', label: '在此处补坐标', hint: '先从照片托盘挑一张，再放到这里' },
    {
      id: 'move-photo',
      label: '移动现有照片',
      hint: '把一张已经在地图上的照片挪到这里（不新增标记）',
      ...(moveReason ? { disabledReason: moveReason } : {}),
    },
    { id: 'cancel', label: '什么都不做', hint: '关掉菜单' },
  ];
}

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
  /** 阶段 22.3：打开"移动现有照片"选择器，落点是这次右键的位置。 */
  | { kind: 'open-move-picker' }
  | { kind: 'close' };

export function resolveContextAction(action: ContextAction): ContextOutcome {
  switch (action) {
    case 'add-stop':
      return { kind: 'open-stop-form' };
    case 'add-photo-stop':
      return { kind: 'open-photo-list' };
    case 'locate-photo':
      return { kind: 'pick-photo-from-tray' };
    case 'move-photo':
      return { kind: 'open-move-picker' };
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

/* ── 五处右键的菜单定义（阶段 22.2） ─────────────────────────── */

export interface MenuItemSpec {
  id: string;
  label: string;
  hint?: string;
  disabledReason?: string;
  danger?: boolean;
}

/** 照片托盘 / 文字列表共用的顺序项（命名按用户确认的"前移/后移/置顶/置底"）。 */
export function orderMenuItems(options: {
  canUp: boolean;
  canDown: boolean;
}): MenuItemSpec[] {
  return [
    { id: 'up', label: '前移', hint: '往前挪一位', ...(options.canUp ? {} : { disabledReason: '已经是第一张' }) },
    { id: 'down', label: '后移', hint: '往后挪一位', ...(options.canDown ? {} : { disabledReason: '已经是最后一张' }) },
    { id: 'first', label: '移到最前', hint: '成为第一站', ...(options.canUp ? {} : { disabledReason: '已经在最前' }) },
    { id: 'last', label: '移到最后', hint: '成为最后一站', ...(options.canDown ? {} : { disabledReason: '已经在最后' }) },
  ];
}

/**
 * 照片托盘右键。
 *
 * 顺序调整**只在这里**和文字列表里做 —— 地图上的照片钉右键不带顺序项
 * （用户明确要求去掉"设为起点/设为终点"）。在地图上改顺序等于改轨迹走向，
 * 但用户看不到其他照片的位置，容易改乱。
 */
export function trayMenuItems(options: {
  hasCoordinate: boolean;
  inGroup: boolean;
  canUp: boolean;
  canDown: boolean;
}): MenuItemSpec[] {
  return [
    ...orderMenuItems({ canUp: options.canUp, canDown: options.canDown }),
    {
      id: 'fly-to',
      label: '放到地图上',
      hint: options.hasCoordinate ? '选中并飞到这个点' : '进入补坐标状态',
    },
    { id: 'locate', label: options.hasCoordinate ? '修改坐标' : '补全坐标', hint: '在地图上点一下' },
    {
      id: 'copy-coord',
      label: '复制经纬度',
      ...(options.hasCoordinate ? { hint: '复制完整坐标' } : { disabledReason: '这张照片还没有坐标' }),
    },
    ...(options.inGroup
      ? [{ id: 'set-cover', label: '设为该组封面', hint: '气泡里显示这张' }]
      : []),
    { id: 'remove', label: '从当前行程移除', hint: '不删除照片本身', danger: true },
    { id: 'cancel', label: '取消' },
  ];
}

/** 地图照片钉 / 合并气泡右键。**没有顺序项**（用户明确要求）。 */
export function pinMenuItems(options: {
  isGroup: boolean;
  memberCount: number;
  hasCoordinate: boolean;
}): MenuItemSpec[] {
  return [
    { id: 'transport', label: '改下一段交通方式', hint: '这一段线的走法' },
    {
      id: 'copy-coord',
      label: '复制经纬度',
      ...(options.hasCoordinate ? { hint: '复制完整坐标' } : { disabledReason: '这一站还没有坐标' }),
    },
    ...(options.isGroup
      ? [{ id: 'set-cover', label: '设为该组封面', hint: '气泡里显示这张' }]
      : [{ id: 'rename', label: '修改站点名', hint: '改完立刻生效' }]),
    ...(options.isGroup && options.memberCount > 1
      ? [{ id: 'split', label: '拆开这一组', hint: `${options.memberCount} 站拆回单站`, danger: true }]
      : []),
    { id: 'remove', label: '从当前行程移除', hint: '不删除照片本身', danger: true },
    { id: 'cancel', label: '取消' },
  ];
}

/** 轨迹线段右键。 */
export function legMenuItems(): MenuItemSpec[] {
  return [
    { id: 'transport', label: '改这一段交通方式', hint: '立刻改变线型与颜色' },
    { id: 'insert', label: '从这里插入站点', hint: '在这两点之间放一站' },
    { id: 'inspect', label: '查看这一段', hint: '出发 / 到达 / 距离' },
    { id: 'remove-next', label: '删除后一站', hint: '删掉到达站，不删照片', danger: true },
    { id: 'cancel', label: '取消' },
  ];
}

/** 文字版行右键。 */
export function listMenuItems(options: { canUp: boolean; canDown: boolean }): MenuItemSpec[] {
  return [
    ...orderMenuItems(options),
    { id: 'transport', label: '改下一段交通方式', hint: '这一段线的走法' },
    { id: 'locate', label: '定位到地图', hint: '关掉抽屉并选中这一站' },
    { id: 'remove', label: '从当前行程移除', hint: '不删除照片本身', danger: true },
    { id: 'cancel', label: '取消' },
  ];
}

/** 二次确认的文案（清空 / 删除 / 拆组都要过一道）。 */
export const CONFIRM_COPY = {
  clear: {
    title: '清空当前行程？',
    body: '这会从空白地图重新开始。撤销可以恢复，照片库不受影响。',
    confirm: '确认清空',
  },
  removePhoto: {
    title: '从当前行程移除？',
    body: '照片本身还在照片库里，只是不再属于这趟行程。撤销可以恢复。',
    confirm: '移除',
  },
  removeStop: {
    title: '删除这一站？',
    body: '这一站会从行程里消失。撤销可以恢复，照片库不受影响。',
    confirm: '删除',
  },
  split: {
    title: '拆开这一组？',
    body: '拆开后每个站单独显示，可以分别拖动。再次合并需要重新多选。',
    confirm: '拆开',
  },
} as const;
