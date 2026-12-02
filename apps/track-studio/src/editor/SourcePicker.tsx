/** 来源选择器（阶段 22）：左上角的小圆角块，点开是"这份旅程从哪来"。
 *
 * ## 为什么它必须是个浮层，而不是首页
 *
 * 阶段 20 之前，独立版进来先看一个封面页（"用演示轨迹开始 / 从系统相册导入"）。
 * 用户点完才见到地图 —— 那一下的体验是"我在打开一个应用"，不是"我在看我的地图"。
 *
 * 现在反过来：**地图先出现**（默认加载一个演示案例，用户立刻有东西可看），
 * "换一份来源"是一个随时可做的动作，藏在左上角这一块里。
 *
 * ## 搜索框为什么要受控
 *
 * 行程多的时候要能搜。搜索词属于**未提交的输入**，关掉面板再打开必须还在
 * （任务书 §8.4）。所以它受控于 `nav.textDrafts`，不是组件内部 state ——
 * 组件卸载后 state 就没了，而这里恰恰要求"关掉再打开还在"。
 */

import { useEffect, useMemo, useRef } from 'react';

import { FloatingChip, FloatingPanel } from '../ui/floating/Floating';

export interface SourceOption {
  id: string;
  label: string;
  /** 副标题（日期范围、照片数）。 */
  hint?: string;
}

export interface SourceGroup {
  title: string;
  items: SourceOption[];
}

export interface SourcePickerProps {
  /** 当前来源的显示名（如「演示 · 江南水乡」）。 */
  currentLabel: string;
  groups: SourceGroup[];
  /** 搜索词（受控，存在导航栈里）。不传则不显示搜索框。 */
  query?: string;
  onQueryChange?: (next: string) => void;
  onPick: (id: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function SourcePicker({
  currentLabel,
  groups,
  query,
  onQueryChange,
  onPick,
  open,
  onOpenChange,
}: SourcePickerProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement | null>(null);

  // 打开时把焦点给搜索框：用户点开这一块十有八九是要找东西
  useEffect(() => {
    if (open && inputRef.current) inputRef.current.focus();
  }, [open]);

  const filtered = useMemo(() => {
    const keyword = (query ?? '').trim().toLowerCase();
    if (keyword.length === 0) return groups;
    return groups
      .map((group) => ({
        ...group,
        items: group.items.filter(
          (item) =>
            item.label.toLowerCase().includes(keyword) ||
            (item.hint ?? '').toLowerCase().includes(keyword),
        ),
      }))
      .filter((group) => group.items.length > 0);
  }, [groups, query]);

  return (
    <>
      <FloatingChip
        onClick={() => onOpenChange(!open)}
        testId="source-picker-trigger"
        title="切换旅程来源"
      >
        <span className="fl-chip-label">来源</span>
        <span className="source-current">{currentLabel}</span>
        <span className="source-caret" aria-hidden="true">
          {open ? '▴' : '▾'}
        </span>
      </FloatingChip>

      {open && (
        <FloatingPanel anchor="top-left" width={340} testId="source-picker-panel">
          {onQueryChange && (
            <input
              ref={inputRef}
              className="fl-input"
              type="search"
              value={query ?? ''}
              placeholder="搜行程名或日期"
              aria-label="搜索来源"
              onChange={(event) => onQueryChange(event.target.value)}
            />
          )}

          {filtered.length === 0 ? (
            <p className="fl-empty">没有匹配的来源</p>
          ) : (
            filtered.map((group) => (
              <div key={group.title} className="source-group">
                <h3 className="source-group-title">{group.title}</h3>
                <ul className="source-list">
                  {group.items.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="source-item"
                        data-source-id={item.id}
                        onClick={() => {
                          onPick(item.id);
                          onOpenChange(false);
                        }}
                      >
                        <span className="source-item-label">{item.label}</span>
                        {item.hint ? <span className="source-item-hint">{item.hint}</span> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </FloatingPanel>
      )}
    </>
  );
}
