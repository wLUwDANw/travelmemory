/** 破坏性动作的确认弹窗（阶段 22 重构版 4.0 §7.4）。
 *
 * 只做一件事：把"要不要继续"问清楚。按钮顺序固定「取消 / 仍然离开」，
 * 危险按钮统一红色，避免每个入口自己造一套文案。
 */

import { useEffect } from 'react';

import { DIRTY_PROMPT } from './dirtyGuard';
import './confirmDialog.css';

export interface ConfirmDialogProps {
  open: boolean;
  /** 覆盖默认文案（例如"清空"用另一句），不传就用 DIRTY_PROMPT。 */
  title?: string;
  body?: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDialog({
  open,
  title = DIRTY_PROMPT.title,
  body = DIRTY_PROMPT.body,
  confirmLabel = DIRTY_PROMPT.confirmLabel,
  onCancel,
  onConfirm,
}: ConfirmDialogProps): JSX.Element | null {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div className="confirm-layer" role="dialog" aria-modal="true" aria-label={title}>
      <button type="button" className="confirm-scrim" aria-label="取消" onClick={onCancel} />
      <div className="confirm-panel" data-testid="confirm-dialog">
        <p className="confirm-title">{title}</p>
        <p className="confirm-body">{body}</p>
        <div className="confirm-actions">
          <button type="button" className="btn btn-ghost" data-action="confirm-cancel" onClick={onCancel}>
            {DIRTY_PROMPT.cancelLabel}
          </button>
          <button type="button" className="btn btn-danger" data-action="confirm-accept" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
