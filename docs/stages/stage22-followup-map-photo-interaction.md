# 阶段 22.1：地图交互、照片钉子与双入口统一（补正包）

> 本文件是**阶段 22 的补正**，不是新阶段。阶段 22 的浮层骨架、导航栈、双尺度视图全部保留，
> 只修"用户实际用起来不对"的部分。

## 0. 一句话结论

用户这一轮报的 10 条问题，8 条是**语义错误**（左键会建站、嵌入用格网、默认加载演示、
导入后看不到照片、演示图混进照片库、钉子带文件名、拖动时轨迹不跟手、地图中心有个靶心），
2 条是**缺口**（选来源不 fit、照片坐标不回传主应用）。全部已改，逐条对应见 §1。

## 1. 用户反馈逐条对应

| # | 用户原话（摘要） | 根因 | 现在的行为 |
| --- | --- | --- | --- |
| 1 | 拖动地图时路线不跟着走 | 格网的 `pointermove` 只重绘底图，**没有发 `view-change`**；DOM 标记与 SVG 连线只在松手时更新 | 拖动每一帧都发；高德侧同时挂 `move`/`mapmove`/`zoomchange`/`moveend` |
| 2 | 左键点地图就加站，容易误触 | `controller.onClick` 直接 `addStopAt` | 左键只清选中/平移；建站必须右键 → 菜单 → 填名字 → 确认 |
| 3 | 独立端口一进去就默认演示轨迹 | `DEFAULT_DEMO_ID` 在初始化里加载 | 初始 `createEmptyDraft()`，`source = null`，左上角显示"选择行程 / 演示 / 新建" |
| 4 | 选择轨迹后地图应该跳到轨迹位置 | 只有"数据后到"那一次自动 fit，换来源不再 fit | `fitSignal` 递增 → 控制器 `fit(points,{padding:64,maxZoom:16})`；实测 6/6 个标记全在视口内 |
| 5 | 独立端口添加图片之后找不到 | 导入只写了 `photos` 状态，**而编辑器读的是草稿** | 导入折进草稿 + 自动开照片托盘 + 置顶"刚刚导入" + toast + fit |
| 6 | 照片库里有很多空白图片（演示用的） | 后端 `make seed-photos` 的 `platform='demo'` 行被当成用户照片渲染，而它们没有缩略图 | 主应用统一 `userLibrary()` 过滤；桥上传的也过滤；演示照片自身打 `sourceKind:'demo'` |
| 7 | 主应用和独立入口必须是同一套 UI/点击逻辑 | 编辑器已共用，但两套 App 的接线各写一份 | 交互逻辑抽到 `workbenchCommands.ts`（纯函数）+ `useWorkbenchInteractions.ts`（hook），两个 App 只喂数据源；`entryParity.test` 比对按钮集合 |
| 8 | 地图中间有个十字，像靶心 | `gridMap` 的 `crosshair` 绘制（历史遗留的"取点参照"） | 两套底图都删掉；源码级断言 `gridMap.ts` 不含 `crosshair` |
| 9 | 钉子像气泡还带英文/照片名，希望圆角矩形+尖角、可拖 | 钉子是小圆图 + `stop-name` 文本，且不可拖 | 圆角矩形 56px + 下方三角尖角指向真实坐标；默认**只显示图片**（名字只进 `aria-label`/`title`）；拖动 >5px 才生效，一次历史 |
| 10 | 更新坐标后照片库要显示经纬度 | 子应用改的是自己草稿，主应用不知道 | 新增 `photo-location` 消息 → 宿主 `PATCH /photos/{id}/location` → 刷新照片库；卡片显示 4 位小数 + 复制完整值 |

## 2. 嵌入入口改用在线底图（最终决策）

| 场景 | 独立入口 | 嵌入入口 |
| --- | --- | --- |
| 编辑 / 补坐标 | 自绘格网（WGS84，零网络） | **在线瓦片底图（GCJ-02）** |
| 播放 | 自绘格网 | 在线瓦片底图 |
| 失败 / 无 Key | — | 降级为格网 + 浮层提示"在线底图不可用，已降级为离线底图" |

**仍然不是 A 方案**：地图实例在 iframe 内部，父窗口不持有它，也没有地图协作消息。
变的只是"iframe 里那张图是哪张"。

### 2.1 坐标换算为什么不会再漂

`src/online/tilesMap.ts` 是唯一做 GCJ 换算的地方：

- `toScreen(wgs)` → `wgs84ToGcj02` → `lngLatToContainer` → 像素；
- `fromScreen(px)` → `containerToLngLat` → `gcj02ToWgs84` → WGS84。

**每一帧都从 WGS84 基准重算**，不在上一次结果上叠加，所以误差不累积。
换算只发生在两个函数里，UI 组件完全不知道 GCJ 的存在。

### 2.2 为什么这条代码不在 `src/map/`

`theme-dark/entry.test.ts` 会扫 `src/map/` 与 `src/editor/`：那里出现任何地图厂商字样
或加载器包名都算"把 SDK 引进了独立版"。所以联网实现单独放 `src/online/`，
由入口 App 通过 `mapFactory` 注入。`src/map/editorMap.ts` 仍然只回答"该用哪张图"
（`editorMapPolicy`）并实现零网络那一支。

## 3. 地图拖动跟随的实现

```text
pointermove ──► 改 center ──► queueViewChange() ──► onViewChange(view)
                                                       │
                          CanvasEditor.setView(view) ──┘
                                   │
                       重新渲染：连线与钉子的像素全部重算
```

关键：`queueViewChange` 里**先** `schedule()`（合并一次重绘）**再**通知订阅者；
标记的像素由 `controller.toScreen()` 给出，不再自己用 `analyticProjection` 算 ——
瓦片的排布由对方决定，自己算会差几十米。

## 4. 左键 / 右键交互

| 输入 | 行为 |
| --- | --- |
| 左键点空白地图 | 关闭菜单、取消选中、可平移；**不新增站点** |
| 左键点站点 / 气泡 | 选中并打开 inspector |
| 右键（移动端长按）点空白 | 记录坐标 → 弹菜单：添加普通站点 / 添加照片站点 / 在此处补坐标 / 取消 |
| 菜单 → 添加普通站点 | 展开名字输入（受控在 `textDrafts`）→ 确认才写草稿 |
| 菜单 → 添加照片站点 | 列出"还没有自己坐标"的照片缩略图，点一张即落点 |
| 菜单 → 在此处补坐标 | 记住落点 + 打开照片托盘，点任意一张即落点 |
| 补坐标态下点地图 | 唯一允许"左键直接写坐标"的情况，顶部有明确提示 + 取消按钮 |
| Esc | 先关菜单；没有菜单时退出补坐标态（**不删照片**） |

移动端长按：`useWorkbenchInteractions` 只消费"上下文菜单"这一个语义，
长按合成 `contextmenu` 的那一层在浏览器/宿主侧，**真机未验证（NOT RUN）**。

## 5. 独立入口空白地图

- 初始 `createEmptyDraft()`，`demoTrip = null`；
- 来源选择器第一屏就是"选择行程 / 演示 / 新建"，选中后才有内容；
- 返回键在根层**不再偷偷加载演示**（原来 `handleBack` 会在栈空时 `handleSelectDemo(DEFAULT_DEMO_ID)`）。

## 6. 演示占位图隔离

三层标记，任何一层丢了都会让演示图混进用户库：

1. 数据源：`demoPhotosForExport()` 给每张照片写 `sourceKind:'demo'` + `hiddenInLibrary:true`；
2. 照片模型：`EditablePhoto` 透传这两个字段（`toEditablePhoto` 一处构造，避免漏字段）；
3. 展示层：主应用 `userLibrary()` 过滤 `platform === 'demo'`（后端 `PhotoListItem` 新增 `platform` 字段）。

**不删后端行**：种子照片是评测语料的时间与位置来源，删了会让日报与检索实验少一半样本。
隐藏不等于销毁。

## 7. 照片钉子

- 结构：`.stop-pin`（`translate(-50%,-100%)`，底边中点 = 坐标）→ `.stop-thumb`（56px 圆角矩形）→ `.stop-pin-tip`（border 三角）；
- 默认只显示图片 + 序号角标；`aria-label="站点 X"`、`title="X · N 张照片 · 坐标"`；
- 拖动：pointerdown 记录"指针相对**尖角**的偏移"（按照片中心会跳一下），
  移动 >5px 才算拖动；拖动中走 `onPreview`，松手 `onCommit` 一次；
- 拖动同时写两处：站点的 `manualLat/Lng`（轨迹落点）与封面照片的 `lat/lng`（照片库坐标）；
- 合并气泡仍不可拖 —— 先拆开再拖单站。

## 8. 契约：升到 v4

| 方向 | 消息 | 用途 |
| --- | --- | --- |
| 父 → 子 | `init.payload.trips: BridgeTripSummary[]` | 行程摘要（标题/张数/日期/已定位数），不再塞整趟行程 |
| 父 → 子 | `trip-photos { tripId, photos }` | 回应 `request-trip` |
| 子 → 父 | `request-trip { tripId }` | 按需取某一趟的照片 |
| 子 → 父 | `photo-location { photoId, lat, lng, source }` | 回传坐标，宿主落库并刷新照片库 |

**为什么必须升**：`init.trips` 的语义变了（整趟 → 摘要，同名字段不同形状，v3 宿主读它
只会得到"空白名字"而不是报错）；`photo-location` 在 v3 宿主里会被静默忽略，
用户以为坐标存下了其实没有。两种都是静默错误，比崩溃更难查。

载荷评估（**阶段 22.2 修正**）：`init` 里的 `trips` 只带摘要（10 趟行程 ≈ 1KB），
但 `init.photos` **仍然是整个用户照片库**（track 模式，上限 500 张）——
"进主应用就看到所有照片"是原有行为，本轮没有改。
按需加载只用于"用户点开某一趟主应用行程"，那时才走 `request-trip` → `trip-photos`。
所以这里的性能结论是"行程不再线性膨胀"，**不是**"握手只带摘要"。

## 9. 输入状态保留

| 位置 | 保存方式 | 关闭再开 |
| --- | --- | --- |
| 来源搜索框 | `nav.textDrafts['source-query']` | 保留 |
| 站点名称（文字版） | `nav.textDrafts['stop-name:<id>']` | 保留 |
| 右键"新建站点"名字 | `nav.textDrafts['context-stop-name']` | 保留（取消也不清） |
| 照片备注/标题 | 当前不存在该输入 | — |
| 信物生成/验证表单 | 组件内 state（不在本次改动范围） | **未验证** |
| AI 输入框 | 会话内 state | 当前会话内保留 |

只有"确认/新建"才清；`取消`、`Esc`、关抽屉都不清。

## 10. 滚动修复（用户临时追加）

- `DialogContent` 默认加 `max-h-[85dvh] overflow-y-auto overscroll-contain` ——
  之前内容比视口高时直接被裁掉，且没有任何滚动条；
- `ShareDialog` 从 Radix `ScrollArea` 换成内层 `overflow-y-auto`（overlay 滚动条在
  Windows 上不悬停不显示，用户看到的是"没有滑条也拖不动"）；
- 全屏嵌入层传 `max-h-none overflow-hidden` 覆盖默认值，避免 100dvh 被压成 85dvh；
- 顺手修：深色完成页 `.done-modal`、浅色 `.panel` 加 `max-height + overflow-y:auto`
  （它们的根容器是 `overflow:hidden`，矮视口下按钮会被裁在屏幕外）。

## 11. 改动文件

新增：

```
apps/track-studio/src/map/types.ts                    控制器契约（WGS84 进出）
apps/track-studio/src/online/tilesMap.ts              在线底图 + 自动降级（唯一 GCJ 换算点）
apps/track-studio/src/editor/workbenchCommands.ts     左键/右键/拖动阈值的纯函数
apps/track-studio/src/editor/useWorkbenchInteractions.ts  右键菜单与新建站表单
apps/track-studio/src/map/gridMap.view.test.ts
apps/track-studio/src/editor/workbenchInteractions.test.tsx
apps/track-studio/src/editor/workbenchCommands.test.ts
apps/track-studio/src/editor/entryParity.test.tsx
apps/track-studio/src/core/demoSources.test.ts
```

修改（主要）：

```
packages/module-contract/src/{protocol,photos,fixtures,manifest}.ts   协议 4 + 演示标记
apps/track-studio/src/map/{gridMap,editorMap}.ts                     去十字/新方法/fit
apps/track-studio/src/theme-light/map/baseMap.ts                     连续视图事件/右键/project
apps/track-studio/src/editor/{CanvasEditor,ListEditor,PhotoTray}.tsx  交互与钉子
apps/track-studio/src/editor/{editorWorkbench.css}                    钉子/菜单/托盘样式
apps/track-studio/src/theme-{dark,light}/App.tsx                      空白起步/导入/回传
apps/track-studio/src/core/{editorModel,demoSources,viewScope}.ts      字段与文案
frontend/src/services/studio-bridge/bridge.ts                         request-trip / photo-location
frontend/src/pages/StudioEmbed/{StudioEmbed.tsx,selectPhotos.ts}      摘要/按需/过滤
frontend/src/pages/MapPage/{MapPage,TripDrawer}.tsx                   坐标回传与展示
frontend/src/components/ui/dialog.tsx                                默认可滚
frontend/src/pages/MapPage/ShareDialog.tsx                           原生滚动
backend/app/schemas/trip.py, api/v1/photos.py                         暴露 platform
```

## 12. 验证（本机实测）

```text
npm run typecheck       9/9 工作区通过
npm test                1194 passed / 0 failed（阶段 22 是 1151，+43）
npm run check:boundaries  9 个工作区通过
npm run build           3 份产物全成功
backend pytest          601 passed / 50 skipped / 0 failed
ruff + mypy             All checks passed / no issues in 119 files
```

新增用例分布：交互与右键菜单 12、地图视图 8、入口一致性 2、规则纯函数 8、
演示数据 3、演示隔离与行程摘要 3、宿主桥新消息 2、其余为夹具调整。

## 13. 证据

`docs/stages/evidence/`：

| 文件 | 内容 | 怎么来的 |
| --- | --- | --- |
| `stage22.1-standalone-empty-map.png` | 独立入口空白地图（无站点/无十字/无工具条） | CDP |
| `stage22.1-standalone-after-demo-fit.png` | 选演示后 6 个可见项全在视口内 | CDP |
| `stage22.1-embedded-amap-workspace.png` | 主应用内嵌**高德底图**（有高德版权与省界） | CDP |
| `stage22.1-right-click-menu.png` | 右键菜单四项 | CDP |
| `stage22.1-photo-tray-after-import.png` | 导入 1 张后托盘自动打开、标"待定位"、带"刚刚导入" | CDP + `DOM.setFileInputFiles`（真实导入链路） |
| `stage22.1-photo-bubble-no-name.png` | 照片钉：圆角矩形 + 尖角，无地名 | CDP |
| `stage22.1-photo-bubble-drag.png` | 拖动后坐标变化（30.25 → 30.077） | CDP `Input.dispatchMouseEvent` |
| `stage22.1-entry-parity.json` | 两个入口的实测状态与一致性结论 | 脚本输出 |

## 14. 诚实清单

- **真机触摸 NOT RUN**：只验了鼠标与 CDP 输入，长按弹菜单未在真机验证。
- **主应用真实照片全链路 NOT RUN**：本机后端未启动，照片库为空，嵌入版截图是"空态 +
  高德底图"。因此 `stage22.1-photo-library-coordinates.png` 与
  `stage22.1-no-demo-placeholder-in-library.png` **没有产出** —— 库里没有照片，
  截一张空列表不能证明"过滤生效"。
- **高德 Key 只在本机 `.env.local`**（gitignored）：CI/他人环境没有 Key 时走降级路径，
  看到的是"已降级为离线底图"的提示，这条路径未截图。
- **`platform` 字段依赖后端重启**：schema 新增了字段，未跑迁移（无表结构变更），
  但需要重启后端进程才会生效。
- **信物表单的输入保留**：~~未做~~ → **已在 22.3 之前补上**（`pages/SharePage/formDrafts.ts`
  是模块级 Map，`FriendsCard` 的"好友公钥 / 姓名"已经接上）。本次只覆盖了来源搜索、
  站点名、右键新建站三处；留言 / 关系等字段若仍放在组件 state 里，关掉对话框会丢 ——
  这一条仍按"未全量覆盖"记着。
- **拖动照片钉只写"这一站的封面照片"**：站内其他照片的坐标不变（它们在同一站，
  轨迹落点由站点手动坐标统一决定）。如果用户期望"一张站内照片一张钉子"，那是另一个视图模式。
- **左键拖照片钉已在阶段 22.3 退役**：真机上"按住想看一眼"会被判成一次编辑（多一条历史、
  位置挪了几米）。现在左键点照片只选中，移动改走「空白右键 → 移动现有照片」。
  本文件里的 `stage22.1-photo-bubble-drag.png` 作为历史证据保留，但**不再代表现行交互**。
- **`init` 仍会传整个照片库**（track 模式）：照片库有 500 张上限，`init` 仍会编码
  500 个缩略图。本次没有改成"默认只传摘要"，因为"进主应用就能看到所有照片"是原有行为，
  改掉会破坏现有体验；性能数据见 §8。
- **移动端长按**、**多选合并站点**（`mergeIntoCluster` 仍无 UI）保持阶段 21 的状态。

## 15. 与阶段 18/19/20/21 的关系

- **18**（双模式编辑）：编辑器仍是"列表 + 画布"，只是画布的像素来源从自研投影换成控制器；草稿与撤销栈不变。
- **19**（收口）：`PATCH /photos/{id}/location` 被复用为坐标回传的落库口，没有新增后端接口。
- **20**（双入口收口）：本阶段继续沿"编辑器只有一份"的路线，把**交互**也抽成一份；
  隐私文案、`request-close` 未动。
- **21**（双尺度）：气泡仍是派生视图，合并气泡不可拖的规则保留；只把"拆分"与"拖动"的边界写清楚。
