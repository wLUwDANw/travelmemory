/** 模块清单（**唯一一份**）。
 *
 * ## 为什么清单要进契约包
 *
 * 主应用原来用 `StudioMode = 'track' | 'share'` 加一段 `MODE_TITLE`、
 * 一段 `studioBaseUrl()` 的 if/else、一段 `notRunningText()` 的 if/else。
 * 加第三个模块要改四处，而且漏改不会编译失败。
 *
 * 现在清单是数据：`MODULES` 里加一条，`ModuleId` 自动多一个成员，
 * 宿主与模块共用同一份 `id / title / entry / network`。
 *
 * 阶段 17 补做：`devUrlEnv` / `devPort` / `packageName` 也进了清单。
 * 宿主因此**一个 `mode === 'track' ? ... : ...` 都不需要**（有测试读源码钉住）：
 * 标题、入口、默认端口、未启动提示全部从这一条数据派生。
 *
 * ## 为什么 entry 只存相对路径
 *
 * `localhost:5174` 这类 origin 属于部署环境，不属于协议。清单里出现它，
 * 就等于把开发机的端口写进契约。宿主仍从 `VITE_STUDIO_*_URL` 解析 origin，
 * 这里只描述"该应用的哪个入口"。
 *
 * ## network 是**每个入口**的属性，不是每个模块
 *
 * 两个小应用都是「独立版零网络、嵌入版允许地图」：
 *   standalone（`/`）         → `none`，CSP 不放行任何地图域名
 *   embed（`/embed.html`）    → `map-only`，只放行高德脚本与瓦片
 * 所以不要把它简化成模块级字段 —— 那会把"断网也能开"的承诺写错。
 */

/** 清单的唯一数据源。加模块 = 在这里加一条。 */
export const MODULES = [
  {
    id: 'track',
    title: '轨迹演示',
    protocol: 4,
    /** 宿主读哪个环境变量拿 origin（留空则用 `devPort`）。 */
    devUrlEnv: 'VITE_STUDIO_TRACK_URL',
    devPort: 5174,
    /** 未启动时提示里给的 workspace 名。 */
    packageName: '@travelmemory/track-studio',
    entries: {
      standalone: { path: '/', network: 'none' },
      embed: { path: '/embed.html', network: 'map-only' },
    },
    offline: true,
  },
  {
    id: 'share',
    title: '分享旅程',
    protocol: 4,
    devUrlEnv: 'VITE_STUDIO_SHARE_URL',
    devPort: 5175,
    packageName: '@travelmemory/trailshare-standalone',
    entries: {
      standalone: { path: '/', network: 'none' },
      embed: { path: '/embed.html', network: 'map-only' },
    },
    offline: true,
  },
] as const;

/** 模块 id 从清单派生：加一条清单就自动多一个合法 id。 */
export type ModuleId = (typeof MODULES)[number]['id'];

/** 入口的网络策略。`none` = 零网络请求；`map-only` = 只允许地图底图。 */
export type ModuleNetwork = 'none' | 'map-only';

export interface ModuleEntry {
  /** 相对入口路径，如 `/`、`/embed.html`。origin 由宿主解析。 */
  path: string;
  network: ModuleNetwork;
}

export interface ModuleManifest {
  id: ModuleId;
  title: string;
  /** 握手时与宿主比对；不匹配应拒绝注入数据。 */
  protocol: number;
  /** 宿主从哪个环境变量取 origin（`import.meta.env[...]`）。 */
  devUrlEnv: string;
  /** 环境变量没配时的本地端口。 */
  devPort: number;
  /** 未启动提示里给的 npm workspace 名。 */
  packageName: string;
  entries: {
    standalone: ModuleEntry;
    embed: ModuleEntry;
  };
  /** 断网时应用壳是否仍可用（地图可能降级成格网）。 */
  offline: boolean;
}

/** 带类型约束的清单视图：加字段/写错枚举时在这里红。 */
export const MODULE_MANIFESTS: readonly ModuleManifest[] = MODULES;

/** 合法 id 列表（顺序即清单顺序）。 */
export const MODULE_IDS: readonly ModuleId[] = MODULES.map((module) => module.id);

/** 按 id 取清单；未知 id 返回 `undefined`（调用方决定报错还是降级）。 */
export function moduleById(id: ModuleId): ModuleManifest | undefined {
  return MODULE_MANIFESTS.find((module) => module.id === id);
}
