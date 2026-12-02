/** 工作台浮层组件（阶段 22）。
 *
 * ## 为什么单独一套，而不是继续用 `.btn` + 横条
 *
 * 阶段 20 之前的界面是"页面式"的：上一条 toolbar、下一条 hint、中间内容。
 * 用户的原话是"进去像打开了新网页"。改成地图工作台以后，所有控件都必须是
 * **浮在地图上的圆角小块**，没有一条贯穿整屏的横条 —— 否则无论怎么调色，
 * 视觉上仍然是"网页"，而不是"地图上的工具"。
 *
 * 这五个组件就是全部原语：
 *
 *   FloatingChip        左上返回 / 状态 / 标签块
 *   FloatingPanel       小圆角卡片（来源选择器、inspector、空态）
 *   FloatingDrawer      左/右侧抽屉（照片托盘、文字版）
 *   FloatingActionDock  角落按钮组（播放 / 补坐标 / 尺度）
 *   ChipTab             分段标签（宏观/微观、文字/地图）
 *
 * 样式只读 `--ed-*` 变量，两套主题共用（浅色嵌入、深色独立）。
 */

import type { CSSProperties, ReactNode } from 'react';

import './floating.css';

/* ── Chip：一切"浮在地图上的小块" ─────────────────────────────── */

export interface FloatingChipProps {
  children: ReactNode;
  onClick?: () => void;
  /** 视觉强调（状态块、当前选中）。 */
  tone?: 'plain' | 'accent' | 'warn';
  title?: string;
  /** 测试与自动化用的稳定标记。 */
  testId?: string;
  style?: CSSProperties;
}

export function FloatingChip({
  children,
  onClick,
  tone = 'plain',
  title,
  testId,
  style,
}: FloatingChipProps): JSX.Element {
  const className = `fl-chip fl-chip--${tone}`;
  if (!onClick) {
    return (
      <div className={className} title={title} data-testid={testId} style={style}>
        {children}
      </div>
    );
  }
  return (
    <button type="button" className={className} onClick={onClick} title={title} data-testid={testId} style={style}>
      {children}
    </button>
  );
}

/* ── Panel：浮在地图上的小卡片 ─────────────────────────────────── */

export interface FloatingPanelProps {
  children: ReactNode;
  /** 左上 / 右上 / 居中，默认左上（与返回块同一条视觉轴）。 */
  anchor?: 'top-left' | 'top-right' | 'center';
  /** 最大宽度。小屏上自动收到 `calc(100vw - 32px)`。 */
  width?: number;
  title?: string;
  onClose?: () => void;
  testId?: string;
}

export function FloatingPanel({
  children,
  anchor = 'top-left',
  width = 320,
  title,
  onClose,
  testId,
}: FloatingPanelProps): JSX.Element {
  return (
    <section
      className={`fl-panel fl-panel--${anchor}`}
      style={{ maxWidth: `min(${width}px, calc(100vw - 32px))` }}
      data-testid={testId}
    >
      {(title || onClose) && (
        <header className="fl-panel-head">
          {title ? <h2 className="fl-panel-title">{title}</h2> : <span />}
          {onClose && (
            <button type="button" className="fl-icon-btn" onClick={onClose} aria-label="关闭">
              ×
            </button>
          )}
        </header>
      )}
      {children}
    </section>
  );
}

/* ── Drawer：侧抽屉，不遮满整屏（地图仍露一条边） ──────────────── */

export interface FloatingDrawerProps {
  children: ReactNode;
  side?: 'left' | 'right';
  title?: string;
  onClose: () => void;
  /** 关掉后仍然可滚动的区域留多少地图（视觉上"浮着"而不是"盖住"）。 */
  width?: number;
  testId?: string;
}

export function FloatingDrawer({
  children,
  side = 'left',
  title,
  onClose,
  width = 380,
  testId,
}: FloatingDrawerProps): JSX.Element {
  return (
    <aside
      className={`fl-drawer fl-drawer--${side}`}
      style={{ width: `min(${width}px, calc(100vw - 64px))` }}
      data-testid={testId}
      role="dialog"
      aria-label={title ?? '抽屉'}
    >
      <header className="fl-drawer-head">
        <h2 className="fl-drawer-title">{title ?? ''}</h2>
        <button type="button" className="fl-icon-btn" onClick={onClose} aria-label="关闭抽屉">
          ×
        </button>
      </header>
      <div className="fl-drawer-body">{children}</div>
    </aside>
  );
}

/* ── ActionDock：角落按钮组 ───────────────────────────────────── */

export interface FloatingActionDockProps {
  children: ReactNode;
  /** 默认右下：拇指区，且不与左上返回块抢位置。 */
  corner?: 'bottom-right' | 'bottom-left' | 'bottom-center';
}

export function FloatingActionDock({
  children,
  corner = 'bottom-right',
}: FloatingActionDockProps): JSX.Element {
  return <div className={`fl-dock fl-dock--${corner}`}>{children}</div>;
}

/* ── ChipTab：分段标签 ───────────────────────────────────────── */

export interface ChipTabOption<T extends string> {
  value: T;
  label: string;
}

export interface ChipTabProps<T extends string> {
  options: ReadonlyArray<ChipTabOption<T>>;
  value: T;
  onChange: (next: T) => void;
  /** 每个按钮的稳定标记（测试按 value 找）。 */
  dataAttr?: string;
  ariaLabel?: string;
}

export function ChipTab<T extends string>({
  options,
  value,
  onChange,
  dataAttr = 'data-tab',
  ariaLabel,
}: ChipTabProps<T>): JSX.Element {
  return (
    <div className="fl-chiptab" role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`fl-chip fl-chip--tab${option.value === value ? ' is-active' : ''}`}
          aria-pressed={option.value === value}
          {...{ [dataAttr]: option.value }}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
