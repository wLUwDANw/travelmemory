/** 宿主 ↔ 独立模块的契约（唯一原件）。
 *
 * 这里只有类型、常量与纯函数：没有任何运行时依赖、没有 DOM 访问、没有网络。
 * 主应用与两个小应用都从这里 import，改字段时三边同时红。
 *
 * golden 样本故意**不从根导出**：它们含 `new Blob(...)`，是测试数据而非运行时依赖。
 * 需要时从 `@travelmemory/module-contract/fixtures` 取。
 */

export * from './manifest';
export * from './photos';
export * from './protocol';
export * from './security';
