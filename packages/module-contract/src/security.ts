/** 外发载荷的泄漏兜底（宿主与两个模块共用同一份）。
 *
 * ## 为什么类型系统不够
 *
 * 一份身份对象在结构上就是普通对象，谁都能顺手 `sendToParent({ type:'x', identity })`。
 * 类型检查拦不住"把整个对象塞进消息"这种写法，所以这里用**值检查**兜住：
 * 字段名（`privHex` / `seedHex` / `seed`）与当前进程已知的种子值都不许出现在
 * 序列化文本里。
 *
 * ## 为什么种子值由调用方传入
 *
 * 契约包不该知道"当前应用从哪里读身份"。调用方传 `secretHexValues()` 的结果，
 * 这里只负责比对。这样两个小应用共用同一套判定，又不会把身份存储耦进协议层。
 */

/** 出现这些字段名即判为泄漏（大小写不敏感）。 */
const SECRET_FIELD_RE = /"(privHex|seedHex|seed)"/i;

/**
 * 载荷里是否含有私钥字段或已知种子值。
 *
 * 序列化失败（循环引用）也判为泄漏 —— 宁可丢一条消息，不要把不确定的载荷发出去。
 * 空载荷（`''` / `'null'` 之外的零长度）放行。
 */
export function containsSecretPayload(message: unknown, secrets: readonly string[]): boolean {
  let text: string;
  try {
    text = JSON.stringify(message) ?? '';
  } catch {
    return true;
  }
  if (text.length === 0) return false;
  if (SECRET_FIELD_RE.test(text)) return true;
  const lower = text.toLowerCase();
  return secrets.some((secret) => secret.length >= 32 && lower.includes(secret.toLowerCase()));
}
