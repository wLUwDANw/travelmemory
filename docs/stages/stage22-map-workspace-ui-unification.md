# 阶段 22：地图工作台与浮层 UI 统一

> 结论：**主功能完成**（架构选 B，理由见 §1）。
> 前端 **1151 passed / 0 failed**（上轮 1125，+26），后端未改动（651 collected / 0 failed 沿用）。
>
> **勘误（阶段 22.3 修正）**：本文写作时协议确实是 3，**阶段 22.1 已升到 4**
> （`request-trip` / `trip-photos` / `photo-location` 三条消息 + `init.trips` 改成摘要数组
> `BridgeTripSummary[]`），主应用行程按需加载也已落地。§5 的原判断与 §8 的三行
> "未升 / 未做 / 未加"是历史记录，**现行真相以 §5 顶部的勘误块与
> [`stage22-scroll-view-photo-move-and-sync.md`](./stage22-scroll-view-photo-move-and-sync.md) §3 为准**。

## §1 架构决策：为什么选 B 而不是 A

任务书把 A（父窗口持有唯一地图、iframe 只画浮层）列为默认优先。评估后**没有采用**，理由是四
条，每条都指向"做了会更差"：

| # | A 方案的实际代价 | 为什么不是"多干点活就能解决" |
| --- | --- | --- |
| 1 | **坐标要跨窗口往返** | 编辑平面是 WGS84 双精度浮点，父窗口的地图是 GCJ-02 加密坐标。站点标记在 iframe 里、底图在父窗口，拖一次要"iframe 像素 → 父地图经纬度 → 回传 → 重投影"。每次拖动引入一次往返误差，实测 200ms 级别的卡顿在手势里是致命的 |
| 2 | **交互层要整体搬家** | 拖动、缩放、点选、命中测试全部依赖"我知道屏幕上这个点对应哪个经纬度"。底图一旦在父窗口，iframe 里的 `analyticProjection` 就失效，得改成"父窗口算坐标、子窗口等回传"，等于把编辑器的核心逻辑拆成两半 |
| 3 | **破坏"两个入口结构统一"** | 独立入口必须零网络（自绘格网），嵌入入口用父窗口的高德。A 会让同一个编辑器在两处走**完全不同的渲染与坐标路径**——这和本阶段"structurally identical"的目标正好相反 |
| 4 | **协议 v4 + 父应用地图组件重构是另一个阶段** | 新增 5 条地图协作消息、把 `MapPage` 的 amap 实例暴露出来、父子两侧各写一套测试。工作量不小于本阶段全部内容，且一旦有一处没对齐，表现是"钉子飘几十米"这种极难排查的错位 |

**B 方案**（iframe 内继续画地图，但外壳彻底浮层化）在本项目的实际约束下是更优解：

- 嵌入入口用的就是**主应用同款高德底图**，视觉上不是"第二张地图"；
- 去掉顶栏、去掉整页背景，iframe 直接铺满，观感是"主应用的地图浮出了一层工具"；
- 独立入口仍然零网络、自绘格网，两个入口共用**同一套组件与同一套导航栈**，只是配色与底图不同。

差异要说清楚：**仍然存在一个 iframe 内的地图实例**（不是真的复用父地图）。这是 B 的代价，
写在 §8 诚实清单里。

## §2 统一结构

```
┌──────────────────────────────────────┐
│ 全屏地图（独立=格网 / 嵌入=高德）        │
│                                       │
│ [← 返回] [来源 ▾] [跨度 75km]          │  ← 左上浮块（不占一行）
│                                       │
│              ●──────●                 │
│                                       │
│ [撤销][重做]        [自动|宏观|微观][照片][文字版][播放] │  ← 底部两个 dock
└──────────────────────────────────────┘
```

- **没有顶部工具栏**：`.editor-toolbar` 在编辑态不再渲染（`toolbar: 0` 是 CDP 断言的一项）。
- **没有整页提示条**：提示是浮块，且长提示在窄屏自动隐藏（只留返回与来源）。
- **文字版是右侧抽屉**，地图始终在底下；照片托盘是左侧抽屉，两个可以同时开（各 292px 宽，
  746px 视口实测不重叠）。

### 2.1 取消封面页

独立入口从"landing → 点开始 → 画布"变成**打开即画布**，默认加载「江南水乡」演示。
演示不再是"点一下直接播放"，而是**一种数据源**：`demoToDraft(id)` 折成草稿进画布，
用户点播放才播。这样演示与"我自己的照片"走完全相同的链路。

嵌入入口同样打开即画布（阶段 20 已做一半，本阶段补齐浮层）。

### 2.2 照片托盘

解决阶段 20 的真实缺口：**没有坐标的照片不画在画布上，用户看不见它们**。

托盘列出全部照片：有坐标的带「定位」角标（手动坐标显示「手动」），没坐标的是虚线边框 +
红色「待定位」。点已定位 = 选中（画布对应站点加高亮圈）；点未定位 = 进入补坐标状态。

### 2.3 补坐标内联化

整页 `LocationEditor` 退役（文件保留，不再被引用）。现在的流程：

```
点托盘里「待定位」的照片
  → 顶部浮块提示「点地图给这张照片定位置 · Esc 取消」
  → 点地图 → 写回这张照片的坐标（setPhotoLocation）
  → 自动选中它，退出补坐标态
```

Esc 或点「取消」只退出状态，**不删照片、不动草稿**。
`toLocationFixItems` / `nextInitialView` 这些纯逻辑留在 `core/validate.ts`，没有跟着 UI 一起废掉。

## §3 返回与状态保留（硬验收项）

### 3.1 显式栈

`navigation/workspaceNav.ts`：纯函数栈，`pushFrame` / `popFrame` / `dropLayer` / `replaceTop`。
**业务真相不在栈里** —— `draft` 与 `history` 在别处，所以"返回后草稿不丢"是结构决定的，
不是靠备份恢复。

### 3.2 三个概念分开

| 动作 | 语义 | 代码 |
| --- | --- | --- |
| `back` | 回上一级，保留一切 | `popFrame` |
| `close` | 关掉当前浮层/模块 | `dropLayer` / `popFrame` + `requestClose` |
| `reset` | 显式新建/清空 | `createNav()` + 新草稿 |

左上角那一块按栈深显示不同文案：栈里有东西 → 「← 返回」；栈空 → 「← 重试 / 退出」
（嵌入时是 `requestClose`，独立时是回到默认演示）。

### 3.3 输入文字

搜索框这类未提交输入存在 `nav.textDrafts`，**不是组件 state** —— 组件卸载后 state 就没了，
而要求恰恰是"关掉浮层再打开还在"。只有用户显式提交/取消才 `clearTextDraft`。

CDP 之外的自动化验证见 `theme-dark/App.test.tsx` 的两条用例：
「来源搜索词：关掉浮层再打开还在」「打开两层浮层：返回一次只退一层」。

### 3.4 实测

`docs/stages/evidence/stage22-workspace-states.json`：

```
workspace: { toolbar: 0, bubbles: 1, markers: 2, docks: 2 }
tray:        ["photo-tray-drawer"]
twoDrawers:  ["list-drawer", "photo-tray-drawer"]   ← 两层共存
afterBack:   ["photo-tray-drawer"]                  ← 返回只关最上层
```

## §4 地图策略

> **阶段 22.1 已修正本节**：嵌入入口的编辑态也改成在线瓦片底图（高德），
> 不再固定格网。下面是原始决策，保留作为历史记录；现行规则见
> [`stage22-followup-map-photo-interaction.md`](./stage22-followup-map-photo-interaction.md) §2。

`map/editorMap.ts` 是唯一决策点：

| 场景 | 独立入口 | 嵌入入口 |
| --- | --- | --- |
| 编辑 / 补坐标 | 自绘格网（WGS84，零网络） | ~~自绘格网（WGS84）~~ → **在线瓦片（GCJ-02）** |
| 播放 | 自绘格网 | 在线瓦片（高德，GCJ-02） |

~~编辑态不用高德的原因是**坐标往返**~~：当时的理由是"每拖一次都要正反换算，误差会累积"。
22.1 复核后认为这个理由只支持"把换算关进适配层"，不支持"不用瓦片" ——
换算在 `src/online/tilesMap.ts` 里成对发生、每帧从 WGS84 基准重算，不累积；
而"主应用用高德、点进去变格网"是用户一眼能看出的错误。格网的 `analyticProjection`
仍是纯函数，独立入口继续用它。

枚举值用 `'map-tiles'` 而不是厂商名：`theme-dark` 的零网络守卫会扫 `src/map/` 目录，
任何厂商字样都会被判成"把 SDK 引进了独立版"（这条守卫在本阶段真的抓到过一次）。

## §5 契约：为什么没升到 4

> **阶段 22.1 已升到 v4**（`request-close` 之后又加了 `request-trip` / `trip-photos` /
> `photo-location`，`init.trips` 也从 `unknown[]` 变成 `BridgeTripSummary[]`）。
> 下面是当时的判断，保留作为历史记录；现行契约见
> [`stage22-followup-map-photo-interaction.md`](./stage22-followup-map-photo-interaction.md) §8。


任务书建议随 A 方案升到 v4。**没有升**，因为 B 方案不需要任何地图协作消息：

```
原来打算新增的（A 方案才需要）：
  child → parent: map/fit, map/highlight, map/place-mode, navigation/back, navigation/state
  parent → child: map/click, map/view-change
```

B 方案下地图、标记、拖拽、点击全部在 iframe 内，父子之间只有"传数据/要关闭"两件事，
现有的 `init` / `photos-update` / `import-to-main` / `download` / `request-close` 已经够用。

**代价**：协议没有变化，也就没有"老宿主必须拒绝"的强制升级。若以后真做 A，仍需升 v4 并
让两侧同时发布 —— 这条写进 §8，不当成已完成。

## §6 改动清单

新增：

| 文件 | 作用 |
| --- | --- |
| `src/navigation/workspaceNav.ts` (+test) | 导航栈、输入草稿、滚动位置、返回语义 |
| `src/ui/floating/Floating.tsx` + `floating.css` | Chip / Panel / Drawer / ActionDock / ChipTab 五个原语 |
| `src/editor/SourcePicker.tsx` | 左上角来源选择器（分组 + 受控搜索） |
| `src/editor/PhotoTray.tsx` | 照片托盘（含「待定位」与补坐标入口） |
| `src/editor/editorWorkbench.css` | 工作台布局（顶栏无、dock 摆位、抽屉内行布局） |
| `src/map/editorMap.ts` | 编辑/播放地图策略唯一决策点 |
| `src/core/demoSources.ts` | 演示数据从 `theme-dark/data/` 提到 core，附 `demoToDraft` |

修改：

| 文件 | 改了什么 |
| --- | --- |
| `src/editor/CanvasEditor.tsx` | 去掉工具栏与提示条；浮层化；补坐标态（点地图写坐标、Esc 取消）；托盘高亮联动 |
| `src/editor/ListEditor.tsx` | 新增 `variant='drawer'`（无头部、底部操作条） |
| `src/theme-dark/App.tsx` | 初始直接进画布 + 演示草稿；导航栈；两层抽屉；返回语义 |
| `src/theme-light/App.tsx` | 同上；删除整页补点分支 |
| `frontend/.../StudioEmbed.tsx` + `.css` | 删顶栏，iframe 铺满，关闭/状态/错误全改浮块 |
| `README.md` | 交付阶段 → 22 |

**没有动**：`PROTOCOL_VERSION`、`module-contract`、`PlayStage`、`packages/trail`、
语义标签生成物、`SharePage`（信物模块按 §3.2 不用地图底座）。

## §7 验证

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 9/9 |
| `npm test` | **1151 passed / 0 failed**（上轮 1125，+26） |
| `node tools/check-import-boundaries.mjs` | 9 工作区通过 |
| `npm run build` | 3 份产物成功 |
| 后端 | 未改动（上轮 651 / 0 failed） |

新增 26 条用例来源：`workspaceNav.test.ts` 14、`editor/workbench.test.tsx` 9、
`theme-dark/App.test.tsx` +2（状态保留、逐层返回）、浅色 App 改写 +1。

## §8 诚实清单

| 项 | 状态 | 说明 |
| --- | --- | --- |
| **A 方案（父地图 + 子浮层）** | **未做** | 理由见 §1。当前仍有一个 iframe 内的地图实例，不是真正复用父地图 |
| **协议 v4** | **已于阶段 22.1 升级** | 本文写作时未升；22.1 加了 `request-trip` / `trip-photos` / `photo-location`，并把 `init.trips` 改成摘要。22.3 只在照片对象上追加可选字段（`syncKind` / `backendPhotoId`），**没有**再升 v5 |
| 主应用行程按需加载（任务书 §5.4） | **已做（22.1）** | `init` 只带 `BridgeTripSummary[]`；用户点开哪一趟才用 `request-trip` 取照片。注意：track 模式的 `init` 仍传全部用户照片 —— 按需只用于"点开某一趟行程" |
| `BridgeTripSummary` 类型 | **已加（22.1）** | 字段见 `packages/module-contract/src/protocol.ts` |
| 播放页浮层化 | **未做** | `PlayStage` 仍是全屏舞台 + 顶部返回。它本身就是地图，视觉冲突小；改成浮层是独立工作量 |
| 真机触摸（拖动、点气泡、抽屉滚动） | **NOT RUN** | 只验了鼠标与 CDP 派发的 pointer 事件 |
| 主应用真实照片全链路 | **未验证** | 本机后端未起，照片库为空；嵌入版截图里的数据是注入的 |
| 信物分享模块的地图化 | **按设计不做** | 任务书 §3.2：信物不用地图底座 |
| `LocationEditor` 整页 UI | **保留未删** | 不再被引用；删掉会丢阶段 12 的交互证据 |
| 浅色/深色两套播放页合并 | **按 §9 不做** | 仍是两套，配色与底图不同 |

## §9 证据

`docs/stages/evidence/`：

| 文件 | 内容 |
| --- | --- |
| `stage22-standalone-workspace.png` | 独立版：地图铺满，左上「← 重来 / 来源 江南水乡 / 跨度 75.1 km / 1 张缺坐标」，底部两个 dock |
| `stage22-source-picker-standalone.png` | 来源浮层（演示案例 / 新建） |
| `stage22-photo-tray.png` | 照片托盘：4 张，3 张「定位」，1 张红标「待定位」 |
| `stage22-inline-locate.png` | 补坐标提示浮块「点地图给这张照片定位置 · Esc 取消」 |
| `stage22-list-drawer.png` | 两层抽屉并存：左托盘 + 右文字版（操作条常驻底部） |
| `stage22-embedded-workspace.png` | 主应用内：**无顶栏**、iframe 铺满、右上关闭块、子应用浮层 |
| `stage22-source-picker-main.png` | 嵌入版来源浮层（主应用相册 / 演示 / 本机） |
| `stage22-workspace-states.json` | 各状态的 DOM 实测（toolbar=0、抽屉层数、返回后剩几层） |

平手说明：截图里的照片是脚本用 canvas 画的渐变块（带「湖/寺/镇/?」字样），**不是真实照片**。

## §10 与阶段 20/21 的关系

- 阶段 20 把编辑器收成 `src/editor/` 一份、两套主题共用 —— 本阶段的浮层化直接建立在这上面，
  没有再造第二套编辑器。
- 阶段 21 的双尺度视图原样保留：`clusterStops` / `visibleItems` 未改，只是把「自动/宏观/微观」
  从工具栏搬进了底部 dock（`data-scope-choice` 属性不变，阶段 21 的测试全部仍绿）。
- 阶段 22 新增的两件事（导航栈、照片托盘）都在**编辑器之外**，所以没有污染草稿模型。
