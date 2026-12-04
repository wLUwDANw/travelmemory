/** 测试环境的全局补丁（阶段 22.3）。
 *
 * ## 只补 `ResizeObserver`
 *
 * `components/ui/scroll-area.tsx` 在阶段 22.3 改成了 `type="always"`（滚动条常显）。
 * 常显模式下 Radix 会挂载真实的滚动条实现，它用 `ResizeObserver` 量视口 ——
 * 而 jsdom **没有这个 API**。缺了它不是"样式差一点"，是整棵组件树抛错、
 * 所有用到抽屉的测试一起红。
 *
 * 真实浏览器都有它，所以这只是把测试环境补齐，不是在绕过一个产品缺陷。
 */

type ObserverCallback = (entries: unknown[], observer: unknown) => void;

class ResizeObserverStub {
  private readonly callback: ObserverCallback;

  constructor(callback: ObserverCallback) {
    this.callback = callback;
  }

  observe(): void {
    /* jsdom 不做布局，没有尺寸变化可报 */
  }

  unobserve(): void {
    /* 同上 */
  }

  disconnect(): void {
    /* 同上 */
  }

  /** 有些实现会主动触发一次首帧回调；这里保留入口但不调用，避免测试里出现异步抖动。 */
  trigger(): void {
    this.callback([], this);
  }
}

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
}

export {};
