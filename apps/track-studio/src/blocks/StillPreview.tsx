/** 静态效果图预览（阶段 22 重构版 §9）。
 *
 * ## 它是什么
 *
 * 编辑器的第一个出口：把当前草稿画成一张 1600×1000 的图，**先看再存**。
 * 复用 `planJourneyImage` / `renderJourneyImage`（阶段 18 就有的那两条纯函数），
 * 所以"预览"和"下载"是同一份指令表 —— 不存在"预览好看、导出变形"。
 *
 * ## 为什么要叠一层 DOM 热点
 *
 * 悬浮卡要能落在图上（"这是哪儿？"）。canvas 内部做命中测试当然也可以，
 * 但那要把投影、缩放、devicePixelRatio 全部再实现一遍；叠一层**按百分比定位**
 * 的热点既简单又不会因为缩放而错位。导出时这一层整体不渲染。
 *
 * ## 取景
 *
 * 固定全景：按全部**有坐标**站点的包围盒收紧（`planJourneyImage` 内部做了），
 * 不做相机模式选择 —— 效果图是一张图，不该有"模式"。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { EditableJourney } from '../core/editorModel';
import {
  EXPORT_HEIGHT,
  EXPORT_WIDTH,
  planJourneyImage,
  renderJourneyImage,
  type RenderHooks,
} from '../core/imageExport';
import { inspectStop, type InspectCard } from './inspect';
import { InspectPopover, useHoverInspect } from './InspectPopover';
import './stillPreview.css';

export interface StillPreviewProps {
  open: boolean;
  draft: EditableJourney;
  onClose: () => void;
  /** "保存图片"（父组件负责真正下载；预览只出 Blob）。 */
  onSave: (blob: Blob) => void;
  /** 省界（由调用方注入，与 `imageExport` 同一口径；没有就只画格网）。 */
  drawOutline?: RenderHooks['drawOutline'];
}

/**
 * 热点锚点：按**实际渲染出的 canvas 矩形**换算，不用容器的百分比。
 *
 * 为什么不能用百分比：画布是 `contain` 居中的，窄窗口下左右会有留白，
 * 百分比定位会把热点整体推到留白里（用户点到的是空白，卡片却弹在别处）。
 */
export function hotspotPoint(
  plan: { width: number; height: number },
  stop: { x: number; y: number },
  canvasRect: { left: number; top: number; width: number; height: number },
  wrapRect: { left: number; top: number },
): { left: number; top: number } {
  const scale = Math.min(canvasRect.width / plan.width, canvasRect.height / plan.height);
  const drawnW = plan.width * scale;
  const drawnH = plan.height * scale;
  const offsetX = canvasRect.left - wrapRect.left + (canvasRect.width - drawnW) / 2;
  const offsetY = canvasRect.top - wrapRect.top + (canvasRect.height - drawnH) / 2;
  return { left: offsetX + stop.x * scale, top: offsetY + stop.y * scale };
}

export function StillPreview({
  open,
  draft,
  onClose,
  onSave,
  drawOutline,
}: StillPreviewProps): JSX.Element | null {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  /** 画布相对容器的实际矩形（contain 之后可能小于容器）。 */
  const [canvasBox, setCanvasBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const hover = useHoverInspect();
  const plan = useMemo(() => (open ? planJourneyImage(draft) : null), [open, draft]);

  /* 把缩略图 dataURL 解码成 Image，画进 canvas（没解码成功的跳过） */
  useEffect(() => {
    if (!open || !plan) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setError('当前浏览器不支持 Canvas 2D，无法预览效果图。');
      return;
    }
    canvas.width = EXPORT_WIDTH;
    canvas.height = EXPORT_HEIGHT;

    let cancelled = false;
    const urls = Array.from(new Set(plan.thumbs.map((thumb) => thumb.dataUrl)));
    const images = new Map<string, HTMLImageElement>();
    let pending = urls.length;

    const paint = (): void => {
      if (cancelled) return;
      ctx.save();
      ctx.clearRect(0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);
      renderJourneyImage(plan, ctx, { images, drawOutline });
      ctx.restore();
      setReady(true);
    };

    if (pending === 0) {
      paint();
      return () => {
        cancelled = true;
      };
    }

    for (const url of urls) {
      const image = new Image();
      image.onload = () => {
        images.set(url, image);
        pending -= 1;
        if (pending === 0) paint();
      };
      image.onerror = () => {
        pending -= 1;
        if (pending === 0) paint();
      };
      image.src = url;
    }

    return () => {
      cancelled = true;
    };
  }, [open, plan, drawOutline]);

  /* 画布矩形：窗口变化 / 打开时重算一次，热点靠它定位 */
  useEffect(() => {
    if (!open) return;
    const update = (): void => {
      const canvas = canvasRef.current;
      const wrap = wrapRef.current;
      if (!canvas || !wrap) return;
      const c = canvas.getBoundingClientRect();
      const w = wrap.getBoundingClientRect();
      setCanvasBox({ left: c.left - w.left, top: c.top - w.top, width: c.width, height: c.height });
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [open, plan]);

  const handleSave = useCallback((): void => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) {
        setError('生成图片失败，请换一个浏览器再试。');
        return;
      }
      onSave(blob);
    }, 'image/png');
  }, [onSave]);

  if (!open) return null;

  if (!plan) {
    return (
      <div className="still-layer" role="dialog" aria-modal="true" aria-label="效果图">
        <div className="still-panel">
          <p className="still-empty">还没有带坐标的地点，先选点再来看效果图。</p>
          <button type="button" className="btn btn-ghost" data-action="close-still" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="still-layer" role="dialog" aria-modal="true" aria-label="效果图">
      <button type="button" className="still-scrim" aria-label="关闭" onClick={onClose} />
      <div className="still-panel" data-testid="still-preview">
        <header className="still-head">
          <div>
            <p className="still-title">{plan.title}</p>
            <p className="still-sub">
              {plan.subtitle}
              {plan.skipped > 0 ? ` · ${plan.skipped} 站没坐标已跳过` : ''}
            </p>
          </div>
          <button type="button" className="fl-icon-btn" data-action="close-still" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        </header>

        <div className="still-canvas-wrap" ref={wrapRef} onPointerLeave={hover.hide}>
          <canvas
            ref={canvasRef}
            className="still-canvas"
            data-testid="still-canvas"
            aria-label="旅程效果图"
          />
          {/* 热点：按百分比定位，缩放/换屏都不会偏 */}
          {canvasBox && plan.stops.map((stop) => {
            const full = draft.stops.find((item) => item.id === stop.id);
            if (!full) return null;
            const card: InspectCard = inspectStop(full);
            const at = hotspotPoint(plan, stop, canvasBox, { left: 0, top: 0 });
            return (
              <button
                key={stop.id}
                type="button"
                className="still-hotspot"
                data-stop-id={stop.id}
                aria-label={card.ariaLabel}
                style={{ left: at.left, top: at.top }}
                onPointerEnter={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  hover.show(card, { x: rect.left - 8, y: rect.top - 8 });
                }}
                onFocus={(event) => {
                  const rect = event.currentTarget.getBoundingClientRect();
                  hover.show(card, { x: rect.left - 8, y: rect.top - 8 });
                }}
                onBlur={hover.hide}
                onClick={() => hover.show(card, { x: 0, y: 0 })}
              />
            );
          })}
        </div>

        {error ? (
          <p className="still-error" role="alert">
            {error}
          </p>
        ) : null}

        <footer className="still-actions">
          <button type="button" className="btn btn-ghost" data-action="close-still" onClick={onClose}>
            关闭
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-action="save-still"
            disabled={!ready}
            onClick={handleSave}
          >
            保存图片
          </button>
        </footer>

        <InspectPopover card={hover.card} anchor={hover.anchor} visible={hover.visible} testId="still-inspect" />
      </div>
    </div>
  );
}
