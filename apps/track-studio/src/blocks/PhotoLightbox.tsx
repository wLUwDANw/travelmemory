/** 看大图（阶段 22 重构版 3.0 §2）。
 *
 * ## 它是查看器，不是选择器
 *
 * 用户点积木上的缩略图，只想看清这张照片 —— 不是"选中它去做点什么"。
 * 所以这里**没有**补坐标、设封面、删除这些动作：那些都在积木卡上，
 * 一旦混进大图，用户会以为"看图 = 改图"。
 *
 * ## 键盘
 *
 * `Esc` 关闭，`←/→` 在本组照片里切换。移动端可以左右滑动（`touch` 起点判断）。
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import type { EditablePhoto } from '../core/editorModel';
import './photoLightbox.css';

export interface PhotoLightboxProps {
  open: boolean;
  photos: readonly EditablePhoto[];
  /** 打开时看第几张（按 id 找，找不到就看第一张）。 */
  photoId: string | null;
  onClose: () => void;
}

export function PhotoLightbox({ open, photos, photoId, onClose }: PhotoLightboxProps): JSX.Element | null {
  const initial = Math.max(0, photos.findIndex((photo) => photo.id === photoId));
  const [index, setIndex] = useState(initial);
  const touchStart = useRef<number | null>(null);

  // 每次打开都从被点的那张开始（组件不卸载时 state 会残留）
  useEffect(() => {
    if (open) setIndex(Math.max(0, photos.findIndex((photo) => photo.id === photoId)));
  }, [open, photoId, photos]);

  const step = useCallback(
    (delta: number) => {
      if (photos.length === 0) return;
      setIndex((prev) => (prev + delta + photos.length) % photos.length);
    },
    [photos.length],
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'ArrowRight') step(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, step]);

  if (!open || photos.length === 0) return null;
  const photo = photos[Math.min(index, photos.length - 1)];
  const title = photo.title?.trim() || photo.name;

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={`看大图：${title}`}>
      <button type="button" className="lightbox-scrim" aria-label="关闭" onClick={onClose} />
      <div className="lightbox-panel" data-testid="photo-lightbox">
        <header className="lightbox-head">
          <p className="lightbox-title">{title}</p>
          <span className="lightbox-count">
            {index + 1} / {photos.length}
          </span>
          <button
            type="button"
            className="fl-icon-btn"
            data-action="close-lightbox"
            aria-label="关闭"
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div
          className="lightbox-stage"
          onPointerDown={(event) => {
            touchStart.current = event.clientX;
          }}
          onPointerUp={(event) => {
            const start = touchStart.current;
            touchStart.current = null;
            if (start === null) return;
            const dx = event.clientX - start;
            if (Math.abs(dx) < 40) return;
            step(dx > 0 ? -1 : 1);
          }}
        >
          {photos.length > 1 ? (
            <button
              type="button"
              className="lightbox-nav lightbox-nav--prev"
              data-action="lightbox-prev"
              aria-label="上一张"
              onClick={() => step(-1)}
            >
              ‹
            </button>
          ) : null}
          <img className="lightbox-image" src={photo.thumbnailDataUrl} alt={title} draggable={false} />
          {photos.length > 1 ? (
            <button
              type="button"
              className="lightbox-nav lightbox-nav--next"
              data-action="lightbox-next"
              aria-label="下一张"
              onClick={() => step(1)}
            >
              ›
            </button>
          ) : null}
        </div>

        <footer className="lightbox-foot">
          <span>这是查看器：改名字、补坐标、换封面都在积木卡上做。</span>
          <button type="button" className="btn btn-ghost" data-action="close-lightbox" onClick={onClose}>
            关闭
          </button>
        </footer>
      </div>
    </div>
  );
}
