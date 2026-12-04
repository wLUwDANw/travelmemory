/** 右键菜单（阶段 22.2）—— 五处右键共用的那一块。
 *
 * ## 为什么不是每个调用点自己画
 *
 * 照片托盘、地图照片钉、合并气泡、轨迹线段、文字版列表都有右键菜单。
 * 五份各写一遍的话，"有没有禁用理由""危险项要不要确认""Esc 关不关"
 * 会各错一次；而用户看到的就是"同一个应用里右键长得不一样"。
 *
 * ## 两种形态（可移植性的关键）
 *
 * - **宽屏**：贴着指针弹的圆角小卡片（`at` 有值时）；
 * - **窄屏（<=560px）**：底部抽屉式面板，整宽、圆角朝上、内容可滚。
 *
 * Android 上没有"右键"，长按的落点也不该决定菜单位置 —— 手指会挡住菜单本身。
 * 所以窄屏一律走底部面板，这也是移动端最省事、最不容易点错的做法。
 *
 * ## 二级面板
 *
 * 交通方式、改名这类"选一个值"的步骤用 `panel` 替换主列表（带返回），
 * 而不是再弹一层浮层：手机上两层浮层叠起来会互相挡住，且返回键语义会变复杂。
 */

import { useEffect, type ReactNode } from 'react';

import './contextMenu.css';

export interface ContextMenuItem {
  id: string;
  label: string;
  /** 第二行说明（写清楚会发生什么）。 */
  hint?: string;
  /** 置灰时给出理由 —— 光置灰不给理由是"点了没反应"。 */
  disabledReason?: string;
  /** 危险操作（删除 / 清空）：红色 + 需要二次确认。 */
  danger?: boolean;
  testId?: string;
}

export interface ContextMenuProps {
  open: boolean;
  /** 锚点（相对定位父容器的像素）。不传 = 底部抽屉形态。 */
  at?: { x: number; y: number } | null;
  /** 顶部信息卡（缩略图 + 照片名 + 坐标）。 */
  header?: ReactNode;
  items: ContextMenuItem[];
  onPick: (id: string) => void;
  onClose: () => void;
  /** 二级面板内容；有值时替换主列表。 */
  panel?: ReactNode;
  testId?: string;
  /** 无障碍标题（读屏用）。 */
  label?: string;
}

/** 窄屏阈值：低于它一律用底部面板。 */
export const SHEET_MAX_WIDTH = 560;

function isNarrow(): boolean {
  if (typeof window === 'undefined') return false;
  return window.innerWidth <= SHEET_MAX_WIDTH;
}

export function ContextMenu({
  open,
  at,
  header,
  items,
  onPick,
  onClose,
  panel,
  testId = 'context-menu',
  label = '操作菜单',
}: ContextMenuProps): JSX.Element | null {
  // Esc 关闭：只关这一层（二级面板由调用方自己维护，见 `panel`）
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const sheet = !at || isNarrow();
  const style =
    !sheet && at
      ? { left: Math.max(8, at.x), top: Math.max(8, at.y) }
      : undefined;

  return (
    <>
      {/* 遮罩只在抽屉形态出现：贴指针的卡片不该挡住整张地图 */}
      {sheet ? (
        <button
          type="button"
          className="ctx-scrim"
          aria-label="关闭菜单"
          onClick={onClose}
        />
      ) : null}
      <div
        className={`ctx-menu${sheet ? ' ctx-menu--sheet' : ''}`}
        style={style}
        role="menu"
        aria-label={label}
        data-testid={testId}
        data-form={sheet ? 'sheet' : 'popover'}
      >
        {header ? <div className="ctx-header">{header}</div> : null}

        {/* 滚动区（阶段 22.3）：信息卡与底部"关闭"都在它外面 ——
            用户滚到第 20 项时仍然看得见抬头，也仍然能一键关掉。
            属性 `data-scroll-region` 是统一滚动条样式的钩子（见 editorWorkbench.css）。 */}
        <div className="ctx-body" data-scroll-region="context-menu">
          {panel ? (
            <div className="ctx-panel">{panel}</div>
          ) : (
            <ul className="ctx-list">
              {items.map((item) => {
                const disabled = item.disabledReason !== undefined;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      role="menuitem"
                      className={`ctx-item${item.danger ? ' ctx-item--danger' : ''}${
                        disabled ? ' is-disabled' : ''
                      }`}
                      data-context-action={item.id}
                      data-testid={item.testId}
                      aria-disabled={disabled}
                      title={item.disabledReason ?? item.hint}
                      onClick={() => {
                        if (disabled) return;
                        onPick(item.id);
                      }}
                    >
                      <span className="ctx-item-label">{item.label}</span>
                      <span className="ctx-item-hint">
                        {item.disabledReason ?? item.hint ?? ''}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {sheet ? (
          <button type="button" className="ctx-sheet-close" onClick={onClose}>
            关闭
          </button>
        ) : null}
      </div>
    </>
  );
}
