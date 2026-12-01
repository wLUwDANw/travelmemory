# 阶段 18 交付报告（轨迹演示双模式编辑 + 导览图导出）

> 结论：**六个批次全部执行**。深色独立版从"导入 → 自动排序 → 播放"扩展为"导入 → **列表/画布双模式编排** → 播放 → **PNG 导览图**"。
> 测试 **1048 → 1075 passed / 0 failed**（继续补做后；`track-studio` 从 177 增到 **251**）；typecheck 9/9、边界守卫 6 条 + 9 工作区、阶段索引 20 份、语义标签生成物、三份构建全绿。
> 对任务书做了 **4 处必要修正**（§1.2），其中两处不改就会"功能看似存在、实际无效"。

---

## §1 目标、出口条件与对任务书的修正

### 1.1 出口条件对照

| # | 任务书条件 | 判定 | 证据 |
| --- | --- | --- | --- |
| 1 | 两模式共用一份草稿，互改即时同步 | **通过（单测）**，手动切换待人工 | `editorSync.test.tsx` 3 条：列表改名 → 画布标记变；画布拖动 → 列表显示"已手动定位" |
| 2 | 无坐标照片不进线、不被编造坐标 | 通过 | `editorModel.test.ts`：`skippedIds` 只含无坐标者；`Photo` 上不写 0,0 |
| 3 | 撤销重做覆盖所有编辑操作 | 通过 | `editorHistory.test.ts` 13 条 + 画布拖动"只压一条历史" |
| 4 | 卡片位置与光点无关 | 通过（含反证） | `PhotoCards.test.tsx`：同进度下光点挪 420×260，`transform` 逐字相同 |
| 5 | PNG 含缩略图与连线，非仅轨迹 | **通过（CDP 真机截图 + mock ctx）** | `imageExport.test.ts`：图层顺序 + `drawImage` 次数 = 缩略图数 |
| 6 | 离线零外部请求 | **通过（CSP 静态证据 + CDP Network/离线实测）** | 独立入口 CSP `connect-src 'self'` / `script-src 'self'`（`csp.test.ts` 钉住）；`theme-dark` 无 SDK import、无外链资源 |
| 7 | typecheck / 全量测试 / 边界 / 索引 / 生成物全绿 | 通过 | §5 |

### 1.2 对任务书的四处修正（都不改会出问题）

| # | 任务书原文 | 问题 | 本阶段做法 |
| --- | --- | --- | --- |
| 1 | `draftToTrailPhotos` 按 `date+order+takenAt` 排序 | `buildJourney` **内部会按 `takenAt` 重排**（`packages/trail/src/journey.ts:136`）。只改数组顺序 → 轨迹一点不变，编辑等于无效 | 导出时按草稿顺序**重排时间戳**：原本递增的站逐字不变；被拖到前面的站整站平移到前一站之后（`assignTimes`，有单测） |
| 2 | `manualLat/Lng` 是"无坐标站点的兜底" | 有 EXIF 的站点**拖不动**（兜底永远不触发），画布交互形同虚设 | 改成 **手动 > EXIF**；`resetStopLocation` 可退回自动。照片自身的 EXIF 坐标不被篡改 |
| 3 | `transportToNext` 挂在 stop 上 | 内核按 **Photo** 消费。一站 5 张照片会画出 5 段"飞机"（站内 200 米也算） | 只写在**每站最后一张**上；站内按内核"继承上一段"处理（`packages/trail/src/types.ts` 注释里写明的规则） |
| 4 | 删掉 `MIN_HEAD_DIST` 那段推离 | 卡片会压住播放光点 —— 原实现推离它正是为了这个 | 位置固定不动；光点进入卡片矩形时把透明度压到 25%，**不位移** |

另外两条工程性调整：

- **PNG 不重写省界**：直接注入 `renderChinaOutline`（`core/` 不 import `theme-dark/`，由调用方传 `drawOutline` 回调），避免第二份边界算法。
- **画布几何抽成纯函数**：jsdom 没有 layout（`getBoundingClientRect` 恒 0），拖动逻辑写在组件里就只能靠真机验证。`canvasGeometry.ts` 让"屏幕 ↔ WGS84"可单测。

---

## §2 交付总表

| 批次 | 内容 | 结果 |
| --- | --- | --- |
| W18-1 数据契约 | `core/editorModel.ts`（22 测试）+ `core/editorHistory.ts`（13 测试） | 完成 |
| W18-2 列表编辑器 | `theme-dark/ui/ListEditor.tsx`（8 测试）+ `setup → edit → play` 接线 | 完成 |
| W18-3 画布编辑器 | `theme-dark/ui/CanvasEditor.tsx`（5 测试）+ `canvasGeometry.ts`（6 测试）+ `gridMap.onViewChange` | 完成 |
| W18-4 视图同步 + 卡片定格 | `editorSync.test.tsx`（3 测试）+ `PhotoCards` 去 head 推离（+1 测试） | 完成 |
| W18-5 PNG 导览图 | `core/imageExport.ts`（11 测试）+ `DonePanel` 加「下载行程图」 | 完成 |
| W18-6 离线验收 + 文档 | 全量门禁、CSP 审计、本报告、索引 | 完成（浏览器人工项见 §8） |

---

## §3 逐块讲解

### 3.1 数据契约（W18-1）

`EditableJourney = { title, stops[] }`，**展平存储**，`date` + `order` 是由 `normalize()` 维护的派生标签。

为什么不用 `days[].stops[]`：跨天拖动要同时改两层数组，而且两份 UI 各持一份嵌套副本时，"谁是真相"会变模糊。展平之后拖动 = 移动数组元素 + 重编号。

关键函数与规则：

| 函数 | 规则 |
| --- | --- |
| `draftFromSystemPhotos` | 按 UTC 日期分天；**同一天连续同名**合成一站（与 `buildJourneyBundle` 的分组逐字一致，导入导出不会多站/少站） |
| `trailPhotoReport` | 顺序 = 草稿；坐标 = 手动 > EXIF > **跳过**；交通方式只挂每站最后一张 |
| `assignTimes` | 见 §1.2 第 1 条 |
| `reorderStops` | **只在同一天内**移动。跨天要改日期（`setStopDate`），因为日期是事实不是序数 |
| `draftToBundle` / `bundleToDraft` | 复用 `buildJourneyBundle`，结构不会漂 |

撤销重做：`{past, present, future}`，上限 50。`commit`（松手记历史）与 `replace`（拖动中不记）分离；另加 `commitFrom(state, next, before)` 解决"预览已改现状 → commit 判定没变化 → 不记历史"的坑（§7.3）。

### 3.2 列表编辑器（W18-2）

- 按天分组；改名**失焦/回车才提交**（逐字符提交会把"西湖"拆成两条历史）
- 排序两个入口：拖动整行（`draggable`）+ ↑/↓ 按钮（键盘可达）
- 无坐标只打"未定位"标、不禁用；真正过滤在模型层
- `skippedCount` 由 `unplacedPhotoIds` 给出，提示语说清后果

App 接线：`setup` 的「开始播放」改为「进入编辑」，`edit` 页有「播放轨迹」；`Ctrl+Z / Ctrl+Shift+Z` 只在编辑页生效，且**不抢输入框**（`historyIntent` + tag 判断）。

### 3.3 画布编辑器（W18-3）

`gridMap` 加回 `onViewChange`（平移/缩放/尺寸变化）。注意实现细节：`queueViewChange()` **先** `schedule()` 再回调 —— 上一版把重绘挂在回调上，删掉回调就静默砍掉滚轮重绘（文件头注释有记录）。

- **放站**：`controller.onClick` → `addStopAt`（日期跟随最后一站，没有就今天）
- **拖动**：DOM 标记 + pointer 事件；`screenToWgs84` 换算；`onPreview` 只改现状、`onCommit` 压一次历史
- **连线**：SVG `<line>`，颜色/虚线取 `TRANSPORT_STYLE[mode]`
- **选中面板**：改交通方式、恢复自动位置、删除
- **省界失败**：`gridMap` 自动退回格网，编辑照常（没有额外分支）

### 3.4 卡片定格（W18-4）

位置公式改为：

```
位置 = f(照片投影坐标, 卡片序号, 视口)      // 不含 headX / headY
```

光点经过卡片时只降透明度（`HEAD_FADE_ALPHA = 0.25`），引线仍从站点锚点拉到卡片。

**这条测试做过反证**：临时把"追光点"加回去，测试立刻红；恢复后绿。

### 3.5 PNG 导览图（W18-5）

`planJourneyImage`（纯函数）→ `renderJourneyImage`（只调 ctx）→ `exportJourneyPng`（建离屏 canvas、解码缩略图、`toBlob`）。

- 视口按全部有坐标站点的包围盒取景（1600×1000，标题占 132px）
- 连线按 `transportToNext` 用实线/虚线 + `TRANSPORT_STYLE` 颜色
- 缩略图从 dataURL 解码后 `drawImage`（DOM 卡片截不到，必须手画）
- 省界由调用方注入；没有省界数据就只画轨迹与缩略图
- `DonePanel` 新增「下载行程图」；**补做后演示线也能导出**（只借数据，不把演示线塞进编辑器）

### 3.6 离线（W18-6）

- 独立入口 CSP：`default-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self' blob: data:` —— 浏览器自己拒绝一切外部请求
- `theme-dark` / `core` 无地图 SDK import；唯一的 `fetch` 是 `loadProvinces('/geo/china-provinces.json')`（同源本地 JSON）
- PNG 导出全程本地：canvas + `toBlob` + `<a download>`

---

## §4 文件清单

### 新增（14 个源文件）

```
apps/track-studio/src/core/editorModel.ts            草稿真相源 + 导出/互转（纯函数）
apps/track-studio/src/core/editorModel.test.ts       22 条
apps/track-studio/src/core/editorHistory.ts          撤销栈（commit / replace / commitFrom）
apps/track-studio/src/core/editorHistory.test.ts     13 条
apps/track-studio/src/core/imageExport.ts            PNG 导出（plan / render / export）
apps/track-studio/src/core/imageExport.test.ts       11 条
apps/track-studio/src/theme-dark/canvasGeometry.ts   屏幕 ↔ WGS84 + 初始视野
apps/track-studio/src/theme-dark/canvasGeometry.test.ts  6 条
apps/track-studio/src/theme-dark/ui/ListEditor.tsx   文字版编辑器
apps/track-studio/src/theme-dark/ui/ListEditor.test.tsx  8 条
apps/track-studio/src/theme-dark/ui/CanvasEditor.tsx 自由画布编辑器
apps/track-studio/src/theme-dark/ui/CanvasEditor.test.tsx 5 条
apps/track-studio/src/theme-dark/editorSync.test.tsx 两版共用一份草稿（3 条）
```

### 关键修改

```
apps/track-studio/src/theme-dark/App.tsx             edit 模式、草稿历史、快捷键、PNG 导出接线
apps/track-studio/src/theme-dark/ui/PhotoCards.tsx   去掉按光点推离，改为透明度淡出
apps/track-studio/src/theme-dark/ui/DonePanel.tsx    加「下载行程图」
apps/track-studio/src/theme-dark/map/gridMap.ts      onViewChange（先重绘、后通知）
apps/track-studio/src/theme-dark/styles.css          编辑器与画布样式
apps/track-studio/src/core/journeyBuild.ts           导出输入放宽为结构类型（不需要 bytes）
```

---

## §5 验证记录（2026-11-27 本机）

| 命令 | 结果 |
| --- | --- |
| `npm test` | **1048 → 1075 passed / 0 failed**（继续补做后） |
| `npm run test -w @travelmemory/track-studio` | **251 passed**（阶段 17 是 177，含补做 +5） |
| `npm run typecheck` | 9/9 工作区 |
| `make guards` | 阶段索引 20 份；生成物 2 份 `sem-2026.2`；边界自测 **6 passed**；9 工作区扫描通过 |
| `npm run build` | 主应用 / 轨迹演示 / 分享旅程 三份产物成功 |

`track-studio` 的 69 条新增：契约 22、历史 13、列表 8、画布 5、几何 6、同步 3、导出 11、卡片定格 1。

---

## §6 反证与真 bug

### 6.1 卡片定格测试能红

临时把 `if (Math.abs(cx - headX) < 140) cx += 30;` 加回渲染路径 → 「位置与光点无关」立刻失败；恢复后 4 passed。**测试不是摆设**。

### 6.2 画布拖动丢末帧（真 bug，已修）

第一版松手时用 `draftRef.current` 提交。`pointermove` 与 `pointerup` 可能落在**同一批** React 更新里，此时父组件还没重渲染，`draftRef` 仍是拖动前那份 —— 一松手就把整次拖动抹掉。

修法：拖动中把预览结果记进 `previewRef`，松手 `onCommit(previewed, dragStart)`。

### 6.3 预览后 commit 不记历史（真 bug，已修）

`replace` 已经把 `present` 改成拖动后的值；松手再 `commit(state, next)` 会因 `Object.is(next, present)` 判定"没变化"而返回原状态 —— **历史里一条都没有**，撤销无效。

修法：新增 `commitFrom(state, next, before)`，显式把"拖动前那份"压进 past。

---

## §7 踩过的坑

1. **`mercY` 是屏幕向下的**：纬度越高 y 越小。`mercY(maxLat) - mercY(minLat)` 是负数，`Math.min` 会选到负比例，站点被翻到画布外（实测 y=1571）。两处都已改成 `Math.abs`。
2. **jsdom 的 `fireEvent.pointerMove` 没有 `clientX`**：它退化成普通 `Event`，坐标是 `undefined` → 换算出 `NaN`。测试里用 `new MouseEvent('pointermove', { clientX, … })` 冒充。
3. **jsdom 没有 `canvas.getContext`**：`gridMap` 内部对 `ctx` 有空判断，绘制直接跳过 —— 所以"不画底图也能编辑"这条可以被测到。
4. **拖动中每次 commit 会产生几十条历史**：`commit` / `replace` 必须分开（任务书未提，但不分会很难用）。
5. **改名逐字符提交**：同上，会在历史栈里堆一串"西 / 西湖 / 西湖断"。

---

## §8 未验证 / 未做（诚实清单）

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 浏览器 Network / 离线验证 | **已验证（CDP，2026-11-27）** | `docs/stages/evidence/stage18-network.json`（5174）、`stage18-network-trailshare.json`（5175）均 0 条外部请求；`stage18-offline.json`：SW 接管 + 断网 reload 后应用壳仍在 |
| PNG 真机截图 | **已验证（CDP）** | 两轮：`stage18-journey.png`（2026-11-27，无缩略图/无省界）与 `stage18-journey-with-thumbs.png`（2026-11-29，3 张缩略图 + 省界，1600×1000/≈86KB，见 `stage18-png-with-thumbs.json`） |
| 导回照片的缩略图缓存 | **已修（2026-11-29 / P18-1）** | `JourneyImportDeps` 加 `thumbs`，导回按返回的 photo id 写缓存（失败不阻塞）；`StudioEmbed` 传 `native.thumbs` |
| 画布拖动（鼠标 / CDP） | **已验证（2026-11-27）** | `stage18-drag.json`：坐标变更、撤销栈 +1、切列表显示「已手动定位」 |
| 触摸拖动（真机） | **仍 NOT RUN** | 只验了鼠标路径；移动端 `touch-action: none` 已加，未实测 |
| 视频下载文件 | **已补（2026-11-29）** | `stage18-video.webm`（29,682 字节，VP9，EBML 头合法），由 `--task=webm` 真录后落盘 |
| 无地图 Key 回退 | **仍 NOT RUN（沿用旧截图）** | 旧截图来自此前体验，本轮未重复切配置；不要再标"已验证" |
| 移动端 MediaRecorder | 既有阻断 | 视频按钮的 UA 闸保留未动 |
| 演示线导出 PNG | **已补做（2026-11-27，仅导出）** | 用 `exportDraft` 把演示照片折成草稿；**不把演示线塞进编辑器**（它仍直接进播放）。注意：演示照片没有缩略图数据，导出的图只有点/线/文字 |
| 跨天拖动 | **判断不做** | 拖到另一天要同时改 `date`，语义上更像"改日期"；用 `setStopDate` 显式操作，避免拖错 |
| 站点合并 / 拆分 | **判断不做** | 任务书未要求，且合并会牵动照片归属，属于下一阶段 |

---

## §9 对阶段 19 的输入

1. **站点级照片增删**：现在只能删照片，不能从照片库把已有照片挂到某个站（`addStopAt` 只建空站）。这需要照片库面板与草稿的双向选择。
2. **导览图样式**：目前是单一深色版式。若要给分享用，需要浅色版式与尺寸预设（16:9 / 1:1）。
3. **编辑结果持久化**：草稿只在内存里，关页即丢。若要"下次打开继续编"，需要本地存储或 `journey.json` 导入回编辑器（`bundleToDraft` 已具备）。
4. **`PROTOCOL_VERSION` 握手校验** —— **已关闭（并入阶段 17 补做）**：版本升 2，`init` 顶层带 `protocol`，不匹配即拒绝注入并回 `error`。

---

## §10 开发日志（时间线）

| 时间 | 动作 | 结果 |
| --- | --- | --- |
| 00:30 | 勘察 `theme-dark` / `gridMap` / `PhotoCards` / `journeyBuild`，确认任务书四处需要修正 | — |
| 01:00 | W18-1：`editorModel` + `assignTimes` 重排时间戳 | 22 passed |
| 01:20 | W18-1：`editorHistory`（commit / replace / 上限） | 10 passed |
| 01:35 | W18-2：`ListEditor` + 样式 + 8 条测试 | 8 passed |
| 01:50 | W18-4：`PhotoCards` 去 head 推离 + 反证 | 4 passed（反证时 1 红） |
| 12:45 | W18-3：`gridMap.onViewChange` + `canvasGeometry` | 6 passed |
| 13:05 | W18-3：`CanvasEditor`，发现并修复"拖动丢末帧" | 5 passed |
| 13:20 | W18-3：发现 `commit` 在 `replace` 后不记历史 → `commitFrom` | 13 passed |
| 13:35 | 两版同步测试（出口条件 1） | 3 passed |
| 13:50 | W18-5：`imageExport`，修 `mercY` 方向导致的视口越界 | 11 passed |
| 14:05 | W18-5：`DonePanel` 接入「下载行程图」 | 构建通过 |
| 14:20 | W18-6：全量 1048 / typecheck / guards / build | 全绿 |
| 补做-1 | 演示线 PNG：`exportDraft` 兼容演示数据，完成页按钮放开 | 演示线可导出；DonePanel 两条测试通过 |
| 补做-2 | CDP 补跑 Network / 离线（5174 + 5175 + preview） | 外部请求 0；SW 接管 + 离线 reload 成功（顺带修掉 SW 注册时机的 bug） |
| 补做-3 | CDP 补跑 PNG 真机截图 / 画布拖动 | `stage18-journey.png` 75KB；拖动 moved/undo/列表同步三项均 true |
| 补做-4 | 回填本报告 §8 / §9 / §10 | 状态与证据一致 |
| 补做-5 | 导回缩略图写本机缓存（P18-1）+ 2 条测试 | put 被调用、缓存可命中；失败不阻塞 |
| 补做-6 | 带缩略图 + 省界的 PNG（P18-2）+ 真实 WebM（P18-3） | `stage18-journey-with-thumbs.png`（thumbs=3, outline=true）、`stage18-video.webm` |

---

## §11 复盘：这一阶段真正学到的一件事

**"加一个编辑器"的难点不在 UI，在"改完之后，下游还认不认这个改动"。**

三次踩坑都指向同一件事：

- 时间戳不重排 → 用户拖了，轨迹没变（下游按自己的规则重排了）；
- 拖动末帧用旧引用提交 → 用户拖了，一松手回到原点（下游拿到的是旧值）；
- 预览后 commit 判定"没变化" → 用户拖了，撤销没得撤（下游认为什么都没发生）。

这三条都不是"画得对不对"，而是**数据从 UI 流到内核的路上，在哪一步被丢掉了**。
所以这一阶段最值钱的产出不是两个编辑器，而是 `editorModel` 里那几条不变量：
顺序以草稿为准、坐标手动优先、无坐标不编造、一次拖动只压一条历史。

**UI 可以重画，不变量不行。**
