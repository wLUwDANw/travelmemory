import * as React from 'react';
import * as ScrollAreaPrimitive from '@radix-ui/react-scroll-area';

import { cn } from '../../lib/utils';

/** 滚动区域。
 *
 * ## 为什么不直接 `overflow-y-auto`
 *
 * 原生溢出滚动有两个在抽屉里特别疼的问题：
 *   1. **滚动条占布局宽度** —— 抽屉是定宽的，滚动条一出现内容就被挤窄一截，
 *      列表项的对齐会在"有/无滚动条"之间跳；
 *   2. **滚动条不容易看见**。
 * Radix 的实现把滚动条做成 overlay（不占布局）+ 常显可配置，两个问题一起解。
 *
 * ## 阶段 22.3：`type="always"`
 *
 * 默认值是 `hover`：**不悬停不显示**。在 Windows 与触屏上就等于"没有滚动条"，
 * 用户的原话是"很多超出范围的地方没有往下滚动的小条条"。所以这里统一改成
 * `always` —— 代价只是常驻 10px 的 overlay，换来"一眼看得出这里能滚"。
 *
 * 抽屉里凡是"内容高度不确定的列表"都用它，定高的小面板才用 overflow。
 */
const ScrollArea = React.forwardRef<
  React.ElementRef<typeof ScrollAreaPrimitive.Root>,
  React.ComponentPropsWithoutRef<typeof ScrollAreaPrimitive.Root>
>(({ className, children, ...props }, ref) => (
  <ScrollAreaPrimitive.Root
    ref={ref}
    type="always"
    className={cn('relative overflow-hidden', className)}
    {...props}
  >
    <ScrollAreaPrimitive.Viewport className="h-full w-full rounded-[inherit]">
      {children}
    </ScrollAreaPrimitive.Viewport>
    <ScrollBar />
    <ScrollAreaPrimitive.Corner />
  </ScrollAreaPrimitive.Root>
));
ScrollArea.displayName = ScrollAreaPrimitive.Root.displayName;

const ScrollBar = React.forwardRef<
  React.ElementRef<typeof ScrollAreaPrimitive.ScrollAreaScrollbar>,
  React.ComponentPropsWithoutRef<typeof ScrollAreaPrimitive.ScrollAreaScrollbar>
>(({ className, orientation = 'vertical', ...props }, ref) => (
  <ScrollAreaPrimitive.ScrollAreaScrollbar
    ref={ref}
    orientation={orientation}
    className={cn(
      'flex touch-none select-none transition-colors',
      orientation === 'vertical' && 'h-full w-2.5 border-l border-l-transparent p-[1px]',
      orientation === 'horizontal' && 'h-2.5 flex-col border-t border-t-transparent p-[1px]',
      className,
    )}
    {...props}
  >
    {/* 滑块用 `bg-muted-foreground/60`：`bg-border` 在浅色主题下几乎和白底同色，
        常显了也还是"看不见的滚动条" */}
    <ScrollAreaPrimitive.ScrollAreaThumb className="relative flex-1 rounded-full bg-muted-foreground/60 hover:bg-muted-foreground/80" />
  </ScrollAreaPrimitive.ScrollAreaScrollbar>
));
ScrollBar.displayName = ScrollAreaPrimitive.ScrollAreaScrollbar.displayName;

export { ScrollArea, ScrollBar };
