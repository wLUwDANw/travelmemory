# C 成员架构整理与地图加载交付说明（归档）

> **归档说明（2026-11-29 补记）**
>
> 1. **这是基线快照，不是当前状态。** 原文写于阶段 16，基线 `0cebaf2`。
>    文中「954 条测试 / 8 个工作区 / amap-loader 14 / 守卫 5 条」是**当时**的数字；
>    当前（阶段 19）为 **1064 条 / 9 个工作区 / amap-loader 18 / 守卫 6 条**。
>    差异来自阶段 17–19 新增的契约包、编辑器、导出与守卫用例，不代表原文有误。
> 2. **有一条判断已被阶段 17 部分推翻。** 原文 §2「没有将仅单一应用使用的分享业务另抽共享协议包」
>    仍然成立（分享**业务**确实没抽包）；但阶段 17 把**桥接消息契约**抽成了
>    `packages/module-contract` —— 当时把「分享业务」与「消息契约」当成了一件事。
>    两者不是一回事：前者是产品逻辑，后者是两端必须逐字一致的线格式。
> 3. 原文未做任何修改，以下为照存。

---

# C 成员架构整理与地图加载交付说明

负责人：刘惠安  
日期：2026-11-25  
工作分支：`refactor/member-c-map-boundaries`  
基线：`0cebaf2`（阶段 16：门禁与真相）

## 1. 任务范围与基线核对

本任务对应 C 成员的地图加载合并、一致性测试、共享契约与纯函数归置、失效代码清理及依赖分层守卫。没有修改 A 负责的真实照片验证记录，也没有修改 B 负责的样式和 UI 组件。

接手时先检查 `PROJECT.md`、工作区配置和调用链。阶段 16 基线已经建立 `packages/amap-loader`，主应用、Track Studio 和 TrailShare 的地图适配层都调用同一个 `loadAmapScript`。因此本次保留既有合并结果，不重新创建加载包，也不将此前已有成果计成本次新增实现。

本次完成共享加载器异常重试修复、架构守卫补强、守卫自动测试、CI 接入和 Windows 源码契约测试兼容处理。

## 2. 共享层职责与依赖方向

| 位置 | 职责 | 边界 |
|---|---|---|
| `packages/amap-loader` | SDK 加载、去重、超时、安全配置、标签复用与失败清理 | 不导入应用；不实现 React UI |
| `packages/geo` | WGS84/GCJ-02 转换、距离和投影等纯计算 | 坐标算法唯一前端来源 |
| `packages/trail` | 轨迹、时钟、相机和回放内核 | 依赖 geo，不反向引用宿主 |
| `packages/journey-transfer` | 旅程传输契约与导入导出转换 | 对外出口统一于 index.ts |
| `packages/photo-source` | 照片来源抽象 | 由宿主提供具体接入 |
| `frontend`、`apps/*` | 业务策略、环境配置、交互与降级提示 | 通过已声明依赖消费共享包 |

地图加载共享机制与应用策略分开：主应用的 15 秒超时及抛错交给 UI、Track Studio 的冷却重试与返回 null、TrailShare 的嵌入场景降级仍留在宿主。不同用途的地图类型不强行合并，避免制造全局类型冲突。

没有将仅单一应用使用的分享业务另抽共享协议包，也没有移动现有坐标常数。各包当前已有的职责归属继续保留。

## 3. 共享加载器修复

### 问题

浏览器触发 script 的 load 事件不代表 SDK 一定可用。原实现发现 `window.AMap` 未定义时会拒绝 Promise，但保留带 `data-amap-loader` 的 script。随后重试复用该已完成标签，其 load 事件通常不会再次触发，用户需继续等待超时。

### 修改

文件：`packages/amap-loader/src/loader.ts`。

- 加载结束时清除 onload/onerror 回调，避免失效回调继续参与后续状态处理。
- 所有显式失败统一在 finish 中移除失效标签，清理重复的分支操作。
- load 后未产生 SDK 的情况同样移除标签，允许下一次重新创建请求。
- 保持成功缓存、并发去重、晚到 SDK 采纳和安全配置先于脚本插入等既有契约。

### 回归用例

文件：`packages/amap-loader/src/loader.test.ts`。

扩展“onload 但无 AMap”的用例，断言失败后标签已删除、就绪状态为 false；使用另一 Key 重试时生成新标签，模拟正常 SDK 后 Promise 成功。

共享包的 14 项测试覆盖已有 SDK、缺 Key、无浏览器环境、安全配置、并发去重、复用、缓存、网络错误、超时及异常完成后的重试。测试使用模拟 SDK，不向高德发送真实请求。

## 4. 依赖守卫补强与清理

文件：`tools/check-import-boundaries.mjs`。

原规则声明小应用不能依赖另一个小应用，但实现只检查了指向主应用目录的特定情形。若声明了兄弟应用依赖，该引用可能通过检查。另外，只处理 `@travelmemory/` 前缀会遗漏名称为 `travel-memory-frontend` 的主应用包。

本次补充：

1. 小应用通过包名引用其他宿主时一律拒绝，即使 package.json 已声明依赖。
2. 已知工作区的非作用域包名也进入规则检查，防止主应用名称绕过。
3. 删除没有消费者的 `byDir` 映射，保留真正参与检查的 `byName` 索引。
4. 检查脚本支持传入根目录，生产默认行为不变，测试可使用隔离的小型工作区。

新增 `tools/check-import-boundaries.test.mjs`，以临时工作区启动真实检查器，验证五种情况：声明的共享依赖允许；未声明共享依赖拒绝；兄弟小应用依赖拒绝；相对路径越界拒绝；非作用域主应用包依赖拒绝。测试结束清理临时目录，不改真实工作区的依赖清单。

`package.json` 的 `check:boundaries` 先运行守卫测试，再扫描实际仓库；CI 的 Import boundaries 步骤改为调用该命令，使规则和规则自身的测试一起执行。

## 5. Windows 测试兼容处理

文件：`frontend/src/pages/MapPage/replay/photoCards.test.ts`。

首次全量检查发现 7 项源码性能契约测试失败，原因是 Git 在 Windows 检出 CRLF，而断言使用 LF 源码片段定位。修复是在读取 `PhotoCards.tsx` 与 `ReplayStage.tsx` 后将 CRLF 归一化成 LF。原有“每帧不得写后读布局”等性能断言继续保留，不放宽条件，不修改组件实现。针对性重跑 7 项通过。

## 6. 复现步骤

从仓库根目录执行，需 Node.js 与 npm：

```powershell
npm.cmd ci
npm.cmd run test --workspace @travelmemory/amap-loader
node --test tools/check-import-boundaries.test.mjs
npm.cmd run check:boundaries
npm.cmd run check
npm.cmd run build
```

`check` 顺序执行全部工作区类型检查、测试和边界守卫；`build` 对有构建脚本的工作区执行生产构建。Windows 的 npm.cmd 可避免 PowerShell 对 npm.ps1 的执行策略影响，其他平台使用 npm。

## 7. 改动清单

| 文件 | 改动 |
|---|---|
| `packages/amap-loader/src/loader.ts` | 异常结束统一清理，恢复可重试能力 |
| `packages/amap-loader/src/loader.test.ts` | 扩展无 SDK 加载完成的重试回归 |
| `tools/check-import-boundaries.mjs` | 修补宿主依赖边界，移除死映射，支持隔离测试根目录 |
| `tools/check-import-boundaries.test.mjs` | 新增 5 项真实检查器回归测试 |
| `package.json` | 将守卫测试加入检查入口 |
| `.github/workflows/ci.yml` | CI 使用完整边界检查入口 |
| `frontend/src/pages/MapPage/replay/photoCards.test.ts` | 跨平台换行符归一化 |
| `docs/contributions/member-c-map-boundaries.md` | 本交付说明 |

## 8. 协作与合入

本次在独立分支完成，没有推送远程。合入时将代码与本说明一同提交，不包含 node_modules、构建产物、本机配置或密钥。业务函数签名及宿主调用入口保持兼容。

建议提交说明：`refactor(map): harden shared loader retries and workspace boundaries`。

周报可据实填写：核对地图加载共享架构，修复 SDK 异常完成后的重试问题；补强跨工作区依赖守卫并新增自动测试、接入 CI；修复 Windows 换行符导致的源码契约测试失败；整理可复现的架构交付说明。地图加载抽包本身已存在于基线，不重复归为本次新增成果。

## 9. 本次执行结果

- `npm ci`：成功安装锁定依赖。
- `npm run check`：完整执行成功，全部工作区类型检查通过。
- Vitest：8 个工作区合计 954 项用例通过（主应用 436，amap-loader 14，geo 17，journey-transfer 21，photo-source 56，trail 67，track-studio 175，trailshare-standalone 168）。
- Node 架构守卫回归：5 项通过；实际扫描 8 个工作区通过。
- `npm run build`：主应用与两个独立应用生产构建通过。
- `git diff --check`：通过。

测试输出有既有 jsdom 导航/Canvas 未实现及 React act 弃用提示，它们没有造成最终用例失败。本次结果为本地自动化与构建结果，不代表真实地图网络或真实照片全链路验收；后者属于 A 的验证任务。本次未修改 Python 后端，未运行后端数据库测试。
