# 阶段 22.2：右键驱动编辑、自动轨迹连线、多选成组与操作胶囊统一

> 阶段 22 的第二次续作补正。不改浮层骨架、不改导航栈、不改嵌入地图方案，
> 只补"操作层"：**左键看，右键改**。

## 0. 一句话结论

把"改东西"从散落的按钮收进统一的右键菜单（照片钉 / 组气泡 / 轨迹线段 / 照片托盘 / 文字列表），
补上多选成组与自动连线，左下角收成三个图标胶囊，并把上一轮遗漏的文档与坐标口径一起修掉。

## 1. 左键 / 右键分工

| 输入 | 语义 |
| --- | --- |
| 左键点空白 | 关菜单、清选中、可平移。**不建站**（阶段 22.1 已改，本轮再次由测试钉住） |
| 左键点照片钉 / 气泡 | 选中 + inspector。**不可拖动**（阶段 22.3 退役；移动改走空白右键 → 移动现有照片） |
| 右键点空白 | 五项：普通站 / 照片站 / 在此处补坐标 / **移动现有照片**（22.3 新增）/ 取消 |
| 右键点照片钉 / 气泡 | 改属性（交通、坐标、名字、封面、拆组、移除） |
| 右键点轨迹线段 | 改这一段 |
| 右键点照片托盘 | 顺序 / 落点 / 坐标 / 封面 / 移除 |
| 右键点文字列表 | 顺序 / 交通 / 定位 / 移除 |

窄屏（≤560px）所有右键菜单都变成**底部面板**（`ContextMenu` 的 `sheet` 形态）：
Android 上没有右键，长按的落点会被手指挡住，底部面板是唯一稳的形态。

## 2. 菜单顶部信息卡

三处右键（托盘 / 照片钉 / 组气泡）顶部都有一张卡片：

```
[缩略图] 标题（用户起过才显示）
         手动组 · 3 / 8        ← 有组才显示"手动组"
         📍 30.2500, 120.1500  ← 没有坐标显示"未定位"
```

- 标题为空 → 回落显示站点名，再没有就不显示这一行；
- 不渲染 `undefined` / `null` / 英文占位；
- 坐标统一 4 位小数，复用 `formatCoord`（与照片库、inspector 同一套）。

## 3. 五处右键的能力矩阵

| 能力 | 托盘 | 照片钉 | 组气泡 | 线段 | 列表 |
| --- | --- | --- | --- | --- | --- |
| 前移 / 后移 / 置顶 / 置底 | ✅ | ❌ | ❌ | ❌ | ✅ |
| 改下一段交通方式 | — | ✅ | ✅ | ✅ | ✅ |
| 复制经纬度 | ✅ | ✅ | ✅ | — | — |
| 改站名 | — | ✅ | ❌ | — | — |
| 设为该组封面 | ✅（在组内） | ❌ | ✅ | — | — |
| 拆开这一组 | — | ❌ | ✅（≥2 站） | — | — |
| 插入站点 / 查看这一段 / 删除后一站 | — | — | — | ✅ | — |
| 从当前行程移除 | ✅ | ✅ | ✅ | ✅（删后一站） | ✅ |

**地图上为什么没有顺序项**：用户原话是"地图照片胶囊右键就不改顺序了，设起点设终点去掉"。
地图上一次只看得见一个钉，改顺序等于改轨迹走向但看不见别的点，容易改乱。

## 4. 顺序的真相与"位置决定日期"

顺序 = 草稿 `stops` 数组顺序 = 托盘里照片的排列。一站在托盘里可能对应多张照片，
所以"前移这张照片"= 把它**所在的站**往前挪一位，同站内照片相对顺序不动。

`moveStopToIndex` 把"位置"作为日期来源：移动之后第 i 个位置沿用移动前第 i 个位置的日期。
不这么做的话，`normalize()` 会按 `(date, order)` 把跨天移动原样排回去 —— 表现为"移了等于没移"。

## 5. 多选成组 / 拆组 / 组封面

- 托盘右上角"多选"进模式，出现复选框 + 底部操作条（合并 / 移除 / 取消）；
- **至少 2 张**才能合并，不足时按钮置灰并给理由（`title`）；
- 合并复用阶段 21 的 `mergeIntoCluster`（写 `clusterId` + `scopeHint:'macro'`），
  所以两个入口都能立刻看到气泡；
- 组封面存在 `EditableJourney.clusterCoverPhotoIds: { clusterId: photoId }`，
  由 `setClusterCover` 写入；若目标还是自动气泡，会**先落成手动组**再写封面
  （封面是用户的选择，必须能持久化、能撤销）；
- 删掉封面照片时，`removePhotoFromDraft` 会把这条记录一并清掉，避免气泡去取一张不存在的图；
- 拆组复用阶段 21 的 `splitCluster` / `markAsSingle`，拆完写 `scopeHint:'micro'`。

## 6. 自动轨迹连线

- 有 2 个及以上有坐标的可见项就画线；线段数量 = 可见项数量 − 1；
- **每次渲染从草稿派生**：不缓存端点、不缓存 DOM。顺序一变，`visibleItems()` 输出变，
  线段立刻重画（实测把第 2 站移到最前，`data-from-id`/`data-to-id` 当场互换）；
- 每条线由两条 `<line>` 组成：`stroke-width:18` 的透明命中区 + 1.6px 的可见线。
  没有命中区的线在手机上根本点不中；
- 线段带 `data-testid="route-leg"`、`data-from-id`、`data-to-id`、`data-transport`，
  测试与证据都读这些属性。

## 7. 自动宏观 / 微观

```
spanM = 所有有坐标站点两两 haversine 的最大值
auto:  spanM > 2000m → macro；spanM <= 2000m → micro
```

- **一票否决**：任意一对超过阈值就是宏观（不是看第一张和第二张）；
- **不历史锁死**：删掉那个远的点，下一次判定会回到微观；
- **两个阈值不混用**：`spanThresholdM`（自动切换，2000m）与 `clusterRadiusM`（宏观合并半径，20000m）分开；
- 手动 `viewScopeOverride` 优先，自动规则只在 `auto` 下生效；
- 无坐标站点进 `unplaced`，不参与 `spanM`；
- 等于阈值算微观（`>` 才换宏观）。

文案（`classifyScope` 的 `reason`）：

- `跨度 2.5 km，按宏观视图合并相近站点`
- `跨度 860 m，按微观视图逐站显示`
- `还没有站点` / `只有 1 个站点，先按微观看看`

## 8. 清空与删除边界

| 动作 | 清什么 | 不清什么 |
| --- | --- | --- |
| 清空 | 草稿、选中、补坐标态、右键菜单、多选、`textDrafts`、来源名 | 照片库、本机导入的照片、后端数据、信物身份、iframe |
| 从当前行程移除 | 草稿里的照片（空站一起清） | 照片库里的照片 |
| 删除后一站 | 草稿里的那一个站 | 同站之外的照片、照片库 |

清空走二次确认（`CONFIRM_COPY.clear`），并**只压一条历史** —— 撤销能整趟恢复。

## 9. 双入口一致性

两个入口共用：`CanvasEditor`、`PhotoTray`、`ContextMenu`、`workbenchCommands`、
`useWorkbenchInteractions`、`useDraftActions`。App 层只喂 `draft` 与 `onCommit`。

一致性断言见 `src/editor/entryParity.test.tsx`（按钮集合、无工具条）
与 `src/editor/workbenchInteractions.test.tsx`（左键/右键/线段/胶囊）。

差异只允许：地图 provider、数据源、主题 token、CSP。

## 10. 上一轮前债（本轮一并修）

| 前债 | 处理 |
| --- | --- |
| 阶段 22 文档说"协议没升到 4" | 已在 22.1 升到 4；本轮在 §10 明确写 v4 与三条新消息 |
| 22.1 文档说"init 只带摘要" | 已修正：`init` 仍传全部用户照片摘要 + 照片；按需只用于点开某趟主应用行程 |
| `tilesMap` 把 GCJ 视图原样抛给调用方 | 新增 `toWgs84View()`，`wrapInner` 统一走它；单测钉住"不是原样透传" |
| 信物表单输入不保留 | 新增 `SharePage/formDrafts.ts`（模块级草稿），好友公钥/备注关闭再开还在，提交成功才清 |
| `stage22.1-entry-parity.json` 拖动字段歧义 | 22.2 的 parity 文件把字段拆成 `beforeStopLat` / `afterStopLat` / `beforePhotoLat` / `afterPhotoLat`，拿不到的写 `NOT CAPTURED` |
| 主应用真实照片链路缺证据 | 仍未产出（后端未启动），诚实清单继续写 NOT RUN |

## 11. 测试

```text
npm run typecheck        9/9 工作区通过
npm test                 1226 passed / 0 failed（22.1 是 1194，+32）
npm run check:boundaries 9 个工作区通过
npm run build            3 份产物全成功
backend pytest           601 passed / 50 skipped / 0 failed（本轮未改后端）
```

新增用例：草稿动作 17（清空/顺序/移除/交通/插入/组封面）、
托盘 4（多选、右键、二次确认）、画布交互 8（胶囊、清空确认、线段数量与端点、线段菜单、钉菜单）；
另有 `tilesMap` 坐标口径 3。

## 12. 证据

`docs/stages/evidence/`：

| 文件 | 内容 |
| --- | --- |
| `stage22.2-bottom-dock-three-icons.png` | 左下角三个纯图标胶囊（`texts` 全空、`aria-label` 中文） |
| `stage22.2-clear-confirm.png` | 清空二次确认 |
| `stage22.2-map-photo-bubble-menu.png` | 照片钉右键（无顺序项、有改交通方式） |
| `stage22.2-transport-panel.png` / `-transport-changed-line.png` | 交通方式面板 → 线段 `data-transport` 变 `train` |
| `stage22.2-route-leg-context-menu.png` | 线段右键五项 |
| `stage22.2-photo-tray-context-menu.png` / `-menu-header-info.png` | 托盘右键 + 信息卡 |
| `stage22.2-multi-select.png` / `-merge-group.png` | 多选（2 张、合并可用）与合并结果 |
| `stage22.2-group-bubble-menu.png` | 组气泡右键（`站点组 · 2 站 / 2 张`，含拆组） |
| `stage22.2-split-confirm.png` / `-split-group.png` | 拆组确认 → 0 气泡、2 个单站钉 |
| `stage22.2-auto-route-two-photos.png` / `-reordered-route.png` | 两站一条线；移到最后/最前后端点互换 |
| `stage22.2-auto-scope-macro.png` | 跨度 2549.7 km → 宏观 |
| `stage22.2-entry-parity.json` | 双入口 + 线路 + 菜单矩阵的实测值 |

## 13. 诚实清单

- **真机触摸 / 长按 NOT RUN**：窄屏底部面板由 `window.innerWidth <= 560` 决定，
  只在 headless 746×466 下验证过（`data-form` 属性可断言），没上 Android 真机。
- **主应用真实照片链路 NOT RUN**：本机后端未启动，照片库为空；
  `stage22.2-main-photo-coordinates.png`、`-no-demo-placeholder-in-library.png` **没有产出**。
- **自动微观的截图没有**：`stage22.2-auto-scope-micro.png` 拍到的仍是宏观文案
  （那批夹具跨度 63.5 km）。微观分支只有单测（`viewScope.test.ts`）覆盖，文件保留但看图会看到宏观。
- **照片级拖动坐标未重新捕获**：parity 里 `beforePhotoLat` / `afterPhotoLat` 写 `NOT CAPTURED`。
- **组封面 UI 没有独立的"选封面"流程**：目前是"右键某张照片 → 设为该组封面"，
  没有预览；够用，但没有做"封面候选列表"。
- **没有"改照片标题/类型"的编辑入口**：数据模型（`EditablePhoto.title` / `photoType`）已加，
  信息卡会显示用户起过的标题，但截至本包没有写入 UI —— 需要单独一轮（改名要连带 `textDrafts` + inspector）。
- **信物表单只覆盖好友公钥/备注**：生成与验证表单本身没有自由文本输入（验证是选文件），
  所以"未完成文本"实际只有这两处。
- **`clusterCoverPhotoIds` 不进桥**：它只影响画布怎么画，不影响导出与播放，所以协议仍是 v4。

## 14. 与阶段 21 / 22 / 22.1 的关系

- **21（双尺度）**：气泡仍是派生视图；拆组、`markAsSingle`、`scopeHint` 原样复用，
  本轮只补"组封面"与"右键入口"。
- **22（工作台）**：浮层原语、导航栈、抽屉一个没动；只把底部 dock 的三个按钮换成图标。
- **22.1（地图交互）**：左键语义、照片钉样式、拖动阈值、高德底图全部保留；
  本轮给线加了命中区与右键，给钉加了右键。
