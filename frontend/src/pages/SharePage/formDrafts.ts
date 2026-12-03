/** 信物表单的**未提交输入**（阶段 22.2）。
 *
 * ## 为什么是模块级 Map 而不是 React state
 *
 * 信物页整个挂在 `ShareDialog` 里，关掉对话框 = 组件卸载 = 所有 `useState` 归零。
 * 用户填了一半公钥、手滑按了 Esc，回来就白填了。
 *
 * 持久化到 localStorage 又太重：这些是"这一会儿的草稿"，刷新页面本来就该清。
 * 模块级 `Map` 正好卡在中间：**跨挂载保留、刷新即清**，不需要任何依赖。
 *
 * ## 什么时候清
 *
 * 只有明确"提交成功"或用户点"取消/清空"时清。关面板、切标签、按 Esc 都不清。
 */

const drafts = new Map<string, string>();

export function readDraft(key: string): string {
  return drafts.get(key) ?? '';
}

export function writeDraft(key: string, value: string): void {
  if (value.length === 0) drafts.delete(key);
  else drafts.set(key, value);
}

export function clearDraftKey(key: string): void {
  drafts.delete(key);
}

/** 测试用：把整张表清干净（生产代码不该调它）。 */
export function resetFormDrafts(): void {
  drafts.clear();
}
