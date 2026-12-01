/** 从模块清单解析出宿主需要的四样东西（阶段 17 补做 / P1）。
 *
 * ## 为什么单独一个纯函数
 *
 * 宿主要回答四个问题：**标题叫什么、iframe 指到哪、base URL 从哪来、没启动时提示什么**。
 * 以前这四个问题在 `StudioEmbed.tsx` 里各写了一个 `mode === 'track' ? ... : ...`，
 * 加第三个模块要改四处，漏一处不会编译失败。
 *
 * 抽出来之后，宿主只做 `resolveModuleHost(moduleById(mode), env)`；
 * 第三个模块的验收方式是**注入一份新 manifest 调同一个函数**，而不是真往
 * `MODULES` 里加一条（那会牵动两个小应用的测试夹具）。
 *
 * ## 为什么 `env` 是参数而不是直接读 `import.meta.env`
 *
 * `import.meta.env` 只在 Vite 里存在，纯 Node 测试读不到。参数化之后
 * "配了环境变量用配置、没配用默认端口"这条逻辑可以直接断言。
 */

import type { ModuleManifest } from '@travelmemory/module-contract';

export interface ModuleHost {
  /** 对话框标题 / 按钮文案。 */
  title: string;
  /** 小应用 origin，已去掉尾部斜杠。 */
  baseUrl: string;
  /** iframe 入口路径（清单里的 `entries.embed.path`）。 */
  entryPath: string;
  /** 「未启动」提示语，含可照抄的命令。 */
  notRunningText: string;
}

/** 宿主实际读到的环境（`import.meta.env` 的结构子集）。 */
export type ModuleEnv = Readonly<Record<string, string | boolean | undefined>>;

export function resolveModuleHost(manifest: ModuleManifest, env: ModuleEnv): ModuleHost {
  const configured = env[manifest.devUrlEnv];
  const raw = typeof configured === 'string' ? configured.trim() : '';
  const baseUrl = raw.length > 0 ? raw.replace(/\/+$/, '') : `http://localhost:${manifest.devPort}`;
  return {
    title: manifest.title,
    baseUrl,
    entryPath: manifest.entries.embed.path,
    notRunningText: `小应用未启动。请运行 npm run dev -w ${manifest.packageName}`,
  };
}
