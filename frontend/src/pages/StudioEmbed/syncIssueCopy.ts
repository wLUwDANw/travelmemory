/** 「草稿已保存、主应用照片库没同步」的文案（阶段 22.3）。
 *
 * ## 为什么单独一份
 *
 * 用户看到的原始报错是：
 *
 * ```text
 * 保存照片坐标失败：坐标补标失败：照片不存在，或后端尚未启用照片导入能力
 * 小应用需要在另一个端口单独启动；关掉这个面板后可以重新打开重试。
 * ```
 *
 * 三句话，三处错：
 *
 * 1. **"保存失败"** —— 草稿其实存好了，失败的是主应用照片库那一条；
 * 2. **"照片不存在"** —— 本机导入 / 演示照片本来就不在后端，这是正常情况；
 * 3. **"小应用需要在另一个端口单独启动"** —— 跟坐标同步完全无关，
 *    用户会跑去重启一个并没有坏的服务。
 *
 * 所以文案按**原因**分三种，每一句的第一段都是同一个事实：
 * "草稿坐标已保存"。原因不同，能做的事也不同（重试 / 只能关掉重开）。
 *
 * 抽成纯函数是为了让断言只针对文字，不必渲染整个 iframe 宿主。
 */

/** 与 `classifyPhotoLocationError` 的返回值一致。 */
export type SyncIssueReason = 'backend-down' | 'photo-not-found' | 'api-error';

export interface SyncIssueCopy {
  /** 第一行（结论）。 */
  title: string;
  /** 第二行（能做什么）。 */
  body: string;
  /** 值不值得再点一次"重试"。 */
  canRetry: boolean;
  /** 是否只能关掉面板重开（映射过期了，重试也没用）。 */
  canReopen: boolean;
}

export function syncIssueCopy(reason: SyncIssueReason, detail = ''): SyncIssueCopy {
  if (reason === 'backend-down') {
    return {
      title: '草稿坐标已保存，但主应用照片库同步失败：后端未连接。',
      body: '你可以重试，或先忽略；重试不会影响当前草稿。',
      canRetry: true,
      canReopen: false,
    };
  }
  if (reason === 'photo-not-found') {
    return {
      title: '草稿坐标已保存，但主应用找不到这张照片。',
      body: '可能是面板打开过久或照片记录已变化，请关闭面板后重新打开再试。',
      canRetry: false,
      canReopen: true,
    };
  }
  return {
    title: '草稿坐标已保存，但主应用照片库同步失败。',
    body: detail.trim().length > 0 ? detail.trim() : '可以重试；重试不会影响当前草稿。',
    canRetry: true,
    canReopen: false,
  };
}
