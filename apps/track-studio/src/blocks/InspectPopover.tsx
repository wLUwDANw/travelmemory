/** 统一的悬浮信息卡（阶段 22 重构版 §8）。
 *
 * ## 为什么只有一个组件
 *
 * 积木列表、地图胶囊、预览层三处都要"hover 出字"。三份实现的结果是：
 * 圆角不一样、坐标位数不一样、边缘被裁掉的方式不一样 —— 用户看到的是
 * "同一个应用里三种卡片"。
 *
 * ## 两条行为
 *
 * - **120ms 延迟**：指针快速划过时不该一抖一抖地弹卡；
 * - **靠近边缘自动翻转**：卡片 200px 宽，贴在右边缘时往左翻，贴底时往上翻。
 *   翻转只改 `translate`，不改内容。
 *
 * 导出时强制隐藏由调用方保证（`visible={false}`），因为 PNG / 视频里
 * 不该有"专为鼠标准备"的东西。
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

import type { InspectCard } from './inspect';
import './inspect.css';

export const INSPECT_DELAY_MS = 120;

export interface InspectPopoverProps {
  card: InspectCard | null;
  /** 锚点（相对视口，px）。 */
  anchor: { x: number; y: number } | null;
  /** 卡片宽高（用于翻转判定；默认 220×84）。 */
  size?: { width: number; height: number };
  visible: boolean;
  testId?: string;
}

/** 卡片位置：默认右下，靠右翻到左边，靠下翻到上边。 */
export function popoverPosition(
  anchor: { x: number; y: number },
  viewport: { width: number; height: number },
  size: { width: number; height: number } = { width: 220, height: 84 },
): { left: number; top: number; flippedX: boolean; flippedY: boolean } {
  const gap = 12;
  const right = anchor.x + gap + size.width;
  const flippedX = right > viewport.width - 8;
  const left = flippedX ? Math.max(8, anchor.x - gap - size.width) : anchor.x + gap;

  const bottom = anchor.y + gap + size.height;
  const flippedY = bottom > viewport.height - 8;
  const top = flippedY ? Math.max(8, anchor.y - gap - size.height) : anchor.y + gap;

  return { left, top, flippedX, flippedY };
}

export function InspectPopover({
  card,
  anchor,
  size,
  visible,
  testId = 'inspect-popover',
}: InspectPopoverProps): JSX.Element | null {
  if (!visible || !card || !anchor) return null;
  const viewport =
    typeof window === 'undefined'
      ? { width: 1280, height: 800 }
      : { width: window.innerWidth, height: window.innerHeight };
  const position = popoverPosition(anchor, viewport, size);

  return (
    <div
      className="inspect-popover"
      role="tooltip"
      data-testid={testId}
      data-flipped-x={position.flippedX ? 'true' : 'false'}
      data-flipped-y={position.flippedY ? 'true' : 'false'}
      style={{ left: position.left, top: position.top }}
    >
      <p className="inspect-title">{card.title}</p>
      {card.subtitle ? <p className="inspect-subtitle">{card.subtitle}</p> : null}
      {card.detail ? <p className="inspect-detail">{card.detail}</p> : null}
    </div>
  );
}

/**
 * hover 状态机：延迟 120ms 出现，移出立刻收起。
 *
 * 为什么"移出立刻收起"而不是也加延迟：延迟收起会让卡片在指针离开后还挂着，
 * 用户以为还能点。
 */
export function useHoverInspect(delayMs = INSPECT_DELAY_MS): {
  card: InspectCard | null;
  anchor: { x: number; y: number } | null;
  visible: boolean;
  show: (card: InspectCard, anchor: { x: number; y: number }) => void;
  hide: () => void;
} {
  const [state, setState] = useState<{ card: InspectCard; anchor: { x: number; y: number } } | null>(
    null,
  );
  const [visible, setVisible] = useState(false);
  const timer = useRef<number | null>(null);

  const clear = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  const show = useCallback(
    (card: InspectCard, anchor: { x: number; y: number }) => {
      clear();
      timer.current = window.setTimeout(() => {
        setState({ card, anchor });
        setVisible(true);
      }, delayMs);
    },
    [clear, delayMs],
  );

  const hide = useCallback(() => {
    clear();
    setVisible(false);
    setState(null);
  }, [clear]);

  useEffect(() => clear, [clear]);

  return { card: state?.card ?? null, anchor: state?.anchor ?? null, visible, show, hide };
}

/** 无字胶囊（地图 / 预览里用）：只出图或图标，读屏靠 aria-label。 */
export interface CapsuleProps {
  variant: 'photo' | 'virtual';
  thumbnailDataUrl?: string;
  icon?: ReactNode;
  /** 多张照片时右上角一个小圆点（**不写数字**）。 */
  multi?: boolean;
  active?: boolean;
  ariaLabel: string;
  size?: 'normal' | 'half';
  testId?: string;
  onEnter?: (element: HTMLElement) => void;
  onLeave?: () => void;
  onClick?: () => void;
}

export function Capsule({
  variant,
  thumbnailDataUrl,
  icon,
  multi = false,
  active = false,
  ariaLabel,
  size = 'normal',
  testId,
  onEnter,
  onLeave,
  onClick,
}: CapsuleProps): JSX.Element {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      className={`capsule capsule--${variant}${size === 'half' ? ' capsule--half' : ''}${
        active ? ' is-active' : ''
      }`}
      data-testid={testId}
      aria-label={ariaLabel}
      title={ariaLabel}
      {...(onClick ? { type: 'button' as const, onClick } : {})}
      onPointerEnter={(event) => onEnter?.(event.currentTarget as HTMLElement)}
      onPointerLeave={() => onLeave?.()}
      onFocus={(event) => onEnter?.(event.currentTarget as HTMLElement)}
      onBlur={() => onLeave?.()}
    >
      {variant === 'photo' ? (
        thumbnailDataUrl ? (
          <img src={thumbnailDataUrl} alt="" draggable={false} />
        ) : (
          <span className="capsule-blank" aria-hidden="true" />
        )
      ) : (
        icon
      )}
      {multi ? <span className="capsule-dot" aria-hidden="true" /> : null}
    </Tag>
  );
}
