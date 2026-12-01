/** 「数据去哪了」——**按场景分两套说法**（阶段 20 修正）。
 *
 * ## 为什么必须分开
 *
 * 原来这段只有一套文案，且嵌入版（主应用里的 iframe）也照发：
 *
 * > 拔掉网线试试——除了地图底图，其他功能照常工作。
 * > Network 面板里除了地图瓦片，没有任何请求发出。
 *
 * 这在**独立打开**时是真的（`index.html` 那条路零网络、自绘格网），
 * 但在**主应用里是假的** —— 主应用自己要连后端（照片库、AI 问答、地图），
 * 用户在同一个浏览器里一抓包就能看到那些请求。承诺与事实不符，
 * 比少写一段说明更伤信任。
 *
 * 所以这里按 `embedded` 分成两套：
 *
 * - **嵌入版**：只承诺"照片不经第三方服务器"，并主动说明"主应用会联网"；
 * - **独立版**：保留离线承诺，它是这一版的核心卖点。
 *
 * ## 文案纪律（沿用原注释）
 *
 * 这是产品承诺，不是营销：每一条都能被用户当场验证。
 * 不许把它折叠进"了解更多"，也不许为了好看删掉"怎么自己验证"。
 */

export interface PrivacyNoticeProps {
  /** 嵌入模式：换成"主应用中转"的说法，并明确主应用会联网。 */
  embedded?: boolean;
}

export function PrivacyNotice({ embedded = false }: PrivacyNoticeProps): JSX.Element {
  if (embedded) {
    return (
      <section className="privacy" aria-labelledby="privacy-title">
        <h2 id="privacy-title">照片不会离开你的设备</h2>
        <ul className="privacy-list">
          <li>照片由主应用通过浏览器消息交给本页面，不经过任何第三方服务器。</li>
          <li>视频与 journey.json 直接下载到你的设备，或交回主应用保存。</li>
          <li>
            <strong>注意：主应用本身要联网</strong>（照片库、AI 问答、地图底图），
            所以「在主应用里」不等于离线。本页面自己不发请求。
          </li>
        </ul>
        <p className="privacy-foot">
          想体验完全离线的版本（自绘格网、零请求），用独立入口打开轨迹演示，不经过主应用。
        </p>
      </section>
    );
  }

  return (
    <section className="privacy" aria-labelledby="privacy-title">
      <h2 id="privacy-title">你的数据不会离开这台设备</h2>
      <ul className="privacy-list">
        <li>照片只在你本机处理，不上传、不备份、不发往任何服务器。</li>
        <li>视频与 journey.json 直接下载到你的设备，由你决定发给谁。</li>
        <li>
          <strong>你可以自己验证</strong>：拔掉网线试试——这个版本连地图都不需要网络，
          除了本地省界数据，其他功能照常工作。
        </li>
        <li>
          <strong>你会看到什么</strong>：按 F12 打开开发者工具 → Network 面板 → 操作一遍，
          除了加载页面自身的脚本与本地省界 JSON，没有任何请求发出。
        </li>
      </ul>
      <details className="privacy-how">
        <summary>怎么自己验证</summary>
        <ol>
          <li>按 F12（Mac 按 Cmd+Option+I）打开开发者工具</li>
          <li>切换到 Network 面板</li>
          <li>勾选 “Preserve log”（保留日志）</li>
          <li>操作一遍：选照片 → 放站 → 播放 → 导出</li>
          <li>
            你会看到：全部请求都指向本页面自己的地址（<code>/src/*</code>、<code>/data/*</code>），
            没有一条发往外部域名
          </li>
        </ol>
      </details>
    </section>
  );
}
