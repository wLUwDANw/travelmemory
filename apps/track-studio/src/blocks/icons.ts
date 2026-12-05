/** 虚拟点图标注册表（阶段 22 重构版 §5）。
 *
 * ## 为什么是"纯数据 + 一个渲染器"
 *
 * 图标要同时出现在三处：积木列表、地图胶囊、预览层。如果每处各写一段 JSX，
 * "住宿"可能在列表里是月亮、在胶囊里是房子 —— 用户会以为那是两种东西。
 * 所以注册表只存**几何**（24×24 viewBox 里的路径），渲染由唯一的
 * `VirtualIcon` 负责，尺寸由调用方给。
 *
 * 数据里没有颜色：胶囊在主色上、积木卡在浅底上，颜色该由上下文决定，
 * 写死在图标里等于替两套主题做决定。
 *
 * ## 三条硬要求（测试钉住）
 *
 * 1. 每枚都有 `label`（中文名，给悬浮卡第一行用）；
 * 2. 每枚都有 `hint`（一句话解释"这是干什么的"，hover/focus 显示）；
 * 3. 每枚都有 `aria-label`（无字胶囊下读屏仍能读出来）。
 */

import type { VirtualType } from '../core/editorModel';

export interface VirtualIconDef {
  key: VirtualType;
  /** 悬浮卡标题 / 图标选择器里的名字。 */
  label: string;
  /** 一句话解释，hover 或聚焦时显示。 */
  hint: string;
  /** 24×24 viewBox 里的 SVG 路径（可多条）。 */
  paths: readonly string[];
  /** 需要描边而不是填充的路径（`stroke` 用 currentColor）。 */
  strokePaths?: readonly string[];
}

/**
 * 顺序即选择器里的顺序：常用（加油 / 住宿 / 餐饮）在前。
 *
 * 图标刻意画得"几何一点"（圆角矩形、直线、小圆），保证在 14px 也认得出。
 */
export const VIRTUAL_ICONS: readonly VirtualIconDef[] = [
  {
    key: 'home',
    label: '家',
    hint: '家：出发或回到的地方',
    paths: ['M4 11 12 4l8 7', 'M6 10v10h12V10', 'M10 20v-5h4v5'],
    strokePaths: ['M4 11 12 4l8 7', 'M6 10v10h12V10', 'M10 20v-5h4v5'],
  },
  {
    key: 'fuel',
    label: '加油',
    hint: '加油站：这一段是补油的地方',
    paths: ['M6 3h9a2 2 0 0 1 2 2v16H6V3Z', 'M8 6h5v5H8z', 'M17 8h2v6a2 2 0 0 1-2 2h-1'],
    strokePaths: ['M6 3h9a2 2 0 0 1 2 2v16H6V3Z', 'M8 6h5v5H8z', 'M17 8h2v6a2 2 0 0 1-2 2h-1'],
  },
  {
    key: 'lodging',
    label: '住宿',
    hint: '住宿：今晚过夜的地点',
    paths: ['M3 18v-6h11a4 4 0 0 1 4 4v2', 'M3 12V7', 'M5.5 9.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0Z'],
    strokePaths: ['M3 18v-6h11a4 4 0 0 1 4 4v2', 'M3 12V7', 'M3 18h18', 'M5.5 9.5a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0Z'],
  },
  {
    key: 'meal',
    label: '餐饮',
    hint: '餐饮：吃饭 / 补给的一站',
    paths: ['M8 3v7a2 2 0 0 0 4 0V3', 'M10 10v11', 'M16 3c-1.5 2-1.5 5 0 7v11'],
    strokePaths: ['M8 3v7a2 2 0 0 0 4 0V3', 'M10 10v11', 'M16 3c-1.5 2-1.5 5 0 7v11'],
  },
  {
    key: 'parking',
    label: '停车',
    hint: '停车：车停在这里，人走另一段',
    paths: ['M4 4h16v16H4z', 'M9 16V8h4a2.5 2.5 0 0 1 0 5H9'],
    strokePaths: ['M4 4h16v16H4z', 'M9 16V8h4a2.5 2.5 0 0 1 0 5H9'],
  },
  {
    key: 'sight',
    label: '观景',
    hint: '观景：专门为了看一眼而停的点',
    paths: ['M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'],
    strokePaths: ['M2 12s4-6 10-6 10 6 10 6-4 6-10 6-10-6-10-6Z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z'],
  },
  {
    key: 'stopover',
    label: '经停',
    hint: '经停：路过、换乘、等人，不算正式景点',
    paths: ['M12 3a6 6 0 0 1 6 6c0 4-6 12-6 12S6 13 6 9a6 6 0 0 1 6-6Z', 'M10 9h4'],
    strokePaths: ['M12 3a6 6 0 0 1 6 6c0 4-6 12-6 12S6 13 6 9a6 6 0 0 1 6-6Z', 'M10 9h4'],
  },
  {
    key: 'other',
    label: '其他',
    hint: '其他：不好归类，但我想在地图上标出来',
    paths: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z', 'M12 15.5v.01', 'M12 12.5c0-1.5 2-1.8 2-3.4a2 2 0 1 0-4 0'],
    strokePaths: ['M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z', 'M12 15.5v.01', 'M12 12.5c0-1.5 2-1.8 2-3.4a2 2 0 1 0-4 0'],
  },
];

const BY_KEY = new Map(VIRTUAL_ICONS.map((icon) => [icon.key, icon]));

/** 取一枚图标；未知 key 退回 `other`（旧草稿 / 拼错的值都不该白屏）。 */
export function virtualIcon(key: string | undefined): VirtualIconDef {
  if (key && BY_KEY.has(key as VirtualType)) return BY_KEY.get(key as VirtualType) as VirtualIconDef;
  return BY_KEY.get('other') as VirtualIconDef;
}

/** 悬浮卡 / 选择器里的一句话提示。 */
export function virtualHint(key: string | undefined): string {
  return virtualIcon(key).hint;
}

/** 读屏用的名字（"住宿"）。 */
export function virtualLabel(key: string | undefined): string {
  return virtualIcon(key).label;
}

/**
 * 读屏用的完整描述。
 *
 * `hint` 本身已经以标签开头（"住宿：今晚过夜的地点"），所以**不要再拼一次**：
 * 上一版把两者直接连起来，读屏念出来是"家：家：出发或回到的地方"。
 */
export function virtualAria(key: string | undefined): string {
  const icon = virtualIcon(key);
  return icon.hint.startsWith(icon.label) ? icon.hint : `${icon.label}：${icon.hint}`;
}
