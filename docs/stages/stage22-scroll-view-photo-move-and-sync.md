# 阶段 22.3：可见滚动条、视图稳定、照片移动、坐标同步分流与编辑前债补正

> 阶段 22 的第三次续作补正。**不新开大阶段**：浮层骨架、导航栈、双尺度、右键菜单、
> 多选成组、自动连线全部沿用，只修"用起来还硌手"的五类问题 + 22.2 的前债。
>
> **本文件是 22.3 的唯一真相**。与旧文档冲突时以本文为准（旧文档已在相应位置加勘误）。

## 0. 一句话结论

把"**左键拖照片**"这条一直在真机上误伤的路**退役**，换成"空白右键 → 移动现有照片"；
把 `[draft, size, mapReady]` 的**被动 fit 删掉**（放一张照片不再把视野冲掉）；
给所有可滚动容器装上**常显滚动条**；把"草稿已保存"与"主应用照片库同步失败"**拆成两件事**。

---

## 1. 用户反馈逐条对应

| # | 用户原话 | 根因 | 处理 |
| --- | --- | --- | --- |
| 1 | "很多超出范围的地方没有往下滚动的小条条，比如照片托盘里右键没有" | 不是没写 `overflow-y: auto`，而是**默认滚动条是 overlay 的**（Windows 不悬停不画）。另外右键菜单是"整个卡片滚"，信息卡会跟着滚走 | 统一 `[data-scroll-region]` 常显滚动条；菜单拆成"固定信息卡 + 滚动列表 + 固定关闭"；托盘拆成"固定 header + 滚动墙 + 固定操作条" |
| 2 | "放第一张照片到地图上时会突然放得非常大，视图应该只有用户自己操控" | `CanvasEditor` 有一条 `[draft, size, mapReady]` 的被动 fit：草稿一变就想"把视野装进去" | 删掉被动 fit，只留**显式** `FitSignal`（理由必填）。白名单见 §4 |
| 3 | "左键拖照片有 bug，干脆左键照片不能动…不能出现一个照片多个胶囊" | 22.2 的照片钉拖动在真机上一直误伤；拖动同时写站点坐标与照片坐标，松手位置不可控 | 照片钉左键**只选中**（`cursor: pointer`）；移动改走「空白右键 → 移动现有照片」；`moveExistingPhoto` 不新增站、不复制照片，封面顺手改成被移动的那张 |
| 4 | "保存照片坐标失败：坐标补标失败：照片不存在，或后端尚未启用照片导入能力" | 把"草稿写入成功"与"主应用照片库同步失败"揉成一句；本机/演示照片被当成主库照片去 PATCH | 照片带 `syncKind` / `backendPhotoId`；只有 `main-library` 才发 `photo-location`；宿主把失败折成**非阻塞、可重试**的提示，文案三套（见 §7） |
| 5 | 22.2 前债 | 照片标题/类型只有字段没有入口；多选合并按张数置灰但实际按站点合并；旧文档说"协议还是 3" | 见 §8、§9、§10 |

## 2. 自查结论：哪些容器原本没有可见滚动条

| 容器 | 位置 | 自查结果 | 处理 |
| --- | --- | --- | --- |
| 右键菜单（贴指针形态） | `editor/contextMenu.css` `.ctx-menu` | 有 `overflow-y: auto`，但**没有滚动条样式**，且信息卡跟着一起滚 | `.ctx-body` 单独滚 + 统一滚动条 + 信息卡移出滚动区 |
| 右键菜单（窄屏底部面板） | `.ctx-menu--sheet` | `max-height: 72vh`，同上的滚动条问题 | 改 `min(72dvh, 560px)`，同一套 `.ctx-body` |
| 照片托盘 | `.photo-tray-grid` | **没有自己的滚动容器**，依赖抽屉 body；多选操作条 `position: sticky` 在部分浏览器里失效 | 新增 `.photo-tray-body`（`flex:1 / min-height:0 / overflow-y:auto`）；操作条改为滚动区外的 flex 子项 |
| 文字抽屉 | `.editor-days` | 有 `overflow-y:auto` 但缺 `min-height:0`（flex 子项撑高后永不触发滚动） | 补 `min-height:0` + `data-scroll-region="list-drawer"` |
| 来源选择器 | `SourcePicker` → `.fl-panel` | 面板没有最大高度，条目多时撑出屏幕 | 由 `.fl-panel` 的内容区自行滚动（本轮加 `max-height` 与滚动区标记） |
| 移动照片选择器 | 新增 | —— | `.move-photo-list` 单独滚（`data-scroll-region="move-photo-picker"`） |
| 主应用对话框 | `components/ui/dialog.tsx` | 有 `max-h-[85dvh] + overflow-y-auto`，但滚动条不显眼 | 加 `.scroll-region`（常显） |
| 主应用 `ScrollArea` | `components/ui/scroll-area.tsx` | Radix 默认 `type="hover"`：**不悬停不显示**（22.1 已发现，本次才根治） | 改成 `type="always"`，滑块颜色从 `bg-border` 换成 `bg-muted-foreground/60` |
| 分享 / 信物对话框 | `MapPage/ShareDialog.tsx` | 22.1 已改原生滚动，但没有统一 token | 保留原生滚动 + `.scroll-region` |

## 3. 统一滚动条方案

一套 CSS 变量 + 一个属性选择器，**不列类名**：

```css
/* 主题里给值（浅色深一点、深色亮一点，都必须可见） */
--ed-scrollbar-size: 8px;
--ed-scrollbar-thumb: rgba(120, 140, 170, 0.55);
--ed-scrollbar-thumb-hover: rgba(120, 140, 170, 0.78);
--ed-scrollbar-track: transparent;

/* editorWorkbench.css：任何标了 data-scroll-region 的容器自动获得同一套样式 */
[data-scroll-region] {
  scrollbar-width: thin;
  scrollbar-color: var(--ed-scrollbar-thumb) var(--ed-scrollbar-track);
  overscroll-behavior: contain;   /* 滚到底不带动外层抽屉 */
}
[data-scroll-region]::-webkit-scrollbar { width: 8px; height: 8px; }
[data-scroll-region]::-webkit-scrollbar-thumb { … min-height: 32px; border-radius: 999px; }
```

为什么用属性而不是共享组件：**新加一个滚动容器只要写一行 `data-scroll-region`**，
不会像"抽 `ScrollArea` 组件"那样在跨主题、跨 workspace 的地方漏一处。
主应用侧同理，用 `.scroll-region` 这个 class（Tailwind 与手写 CSS 都能用）。

已落地的滚动区：

| `data-scroll-region` | 容器 |
| --- | --- |
| `context-menu` | 右键菜单的菜单项列表（信息卡与"关闭"在区外） |
| `context-photos` | 右键"添加照片站点"的缩略图墙 |
| `photo-tray` | 照片托盘的缩略图墙（header / 多选条在区外） |
| `list-drawer` | 文字版的日期列表（`drawer-actions` 在区外） |
| `move-photo-picker` | 移动照片选择器的列表（搜索框与说明在区外） |

## 4. 为什么放照片 / 移照片不能改变视野

地图的视野是**用户的**，不是应用的。一旦"草稿变了就 fit"，下面这些日常动作都会把镜头抢走：
给一张照片补坐标、移动一张照片、右键新建一个站、前移一位、合并/拆组、撤销、清空。
用户刚把地图挪到"我要放照片的那条街"，一松手视野跳到全程 —— 于是他要重新挪一次，
还可能因为看不见而放弃。

所以 fit 收成**白名单**（`FitReason`）：

| 理由 | 触发点 |
| --- | --- |
| `initial-mount` | 组件首次挂载、草稿里已经有坐标（含"从上次状态恢复"） |
| `source-selected` | 用户切来源（演示 / 主应用行程 / 补一份数据） |
| `import-with-coords` | 用户导入了一批带坐标的照片 |
| `fit-all` | 用户点左下角「回到全程」 |
| `locate-explicit` | 用户点"定位过去" |

被禁止的（都有测试）：补坐标、放置照片、移动照片、右键新建站、线段插入站、前移/后移、
设封面、合并、拆组、撤销、重做、清空、坐标同步成功/失败/重试、以及"仅仅因为
`draft` / `size` / `mapReady` 变了"。

```ts
// editor/canvasGeometry.ts
export type FitReason =
  | 'source-selected' | 'import-with-coords' | 'fit-all' | 'locate-explicit' | 'initial-mount';
export interface FitSignal { seq: number; reason: FitReason }
```

两个 App 都只剩一个出口：`requestFit(reason)`。`fitSignal` 接受 `number | FitSignal`，
老调用方（数字）仍可用，但**理由必填**写在新代码里。

「回到全程」是这一轮新加的按钮（`data-action="fit-all"`，左下角第四个图标）：
以前用户把地图挪远之后没有任何回头路，只能重新选一次来源。

## 5. 为什么左键照片拖动退役

| | 22.2 的做法 | 22.3 |
| --- | --- | --- |
| 左键按住照片钉 | 进入拖动，移动超过 5px 就预览写坐标 | **什么都不做**（只选中） |
| 松手 | 提交一次历史 + 回传主应用 | 不提交、不回传 |
| 光标 | `cursor: grab` | `cursor: pointer` |
| 移动照片 | 拖 | 空白右键 → 移动现有照片 → 选一张 |

退役的三条理由：

1. **误伤**：真机上"按住看一眼"和"拖动"分不开，每次误触都多一条历史 + 照片坐标被挪几米；
2. **落点不可控**：手指挡住钉子，松手位置和用户以为的位置经常差半屏；
3. **两条写入口径**：拖动同时写"站点手动坐标"与"照片坐标"，一旦其中一条没写，
   就会出现"钉子动了、主应用里还是老坐标"。

普通站点（没有缩略图、画成序号圆点的那种）**保留**左键拖动：它没有"照片坐标"这第二条口径，
拖它就是改站点位置，语义干净。

## 6. 右键「移动现有照片」

### 交互

```
空白处右键 → 五项菜单 → 移动现有照片（照片库为空时置灰并给理由）
           → 选择器（浮层，地图不卸载、视野不变）
           → 点一张已定位的照片 → 它所在的站挪到刚才右键的位置
           → 提示"已把这张照片移动到该位置"，一次历史，可撤销
```

选择器里**列出全部照片**（包括已经在地图上的），每行显示：缩略图、标题（或站点名/文件名）、
当前坐标（4 位小数）、来源标签（主应用照片 / 本机照片 / 演示照片）。未定位的照片也列出来，
标"未定位"，点了转去补坐标（`onLocatePhoto`）—— 藏起来只会让用户以为照片丢了。

搜索词存在 `nav.textDrafts['move-photo-query']`：关掉再开还在，切抽屉也在。

### 为什么不新增站 / 不复制照片

`moveExistingPhoto(draft, photoId, lat, lng)`：

1. 找到这张照片**所属的那一站**（找不到 → 原样返回同一个对象）；
2. 只改这一站：`manualLat/manualLng` + 该照片的 `lat/lng/locationSource='user'`；
3. 顺手把 `coverPhotoId` 指向它 —— 否则钉子上还是原来那张，用户看不出移动生效；
4. `normalize()` 一次（顺序、`order`、失效封面清理都在里面）；
5. 绝不 push 新站、绝不 clone 照片。

### 防重复胶囊不变量

```ts
// core/viewScope.ts
export function photoMarkerIds(items, draft): Array<string | null>
export function duplicatePhotoMarkers(items, draft): string[]
export function assertNoDuplicatePhotoMarkers(items, draft): void  // 破了就抛
```

`photoMarkerIds` 按"每个可见标记上实际显示的那张照片"取（气泡取组封面、单站取站封面），
所以"同一 photoId 出现在两个标记上"能被直接抓到。测试里同时断言：

- `markerCountBefore === markerCountAfter`
- `duplicatePhotoMarkers(...) === []`
- 站点数不变
- `fit` 调用次数不变
- 一次操作只压一条历史

### 与"补坐标"的区别

| | 补全坐标 | 移动现有照片 |
| --- | --- | --- |
| 入口 | 托盘/菜单 → 选照片 → 点地图 | 空白右键 → 选照片 |
| 写什么 | 只写照片自己的坐标 | 照片坐标 **+ 站点手动坐标 + 封面** |
| 站点位置 | 不动 | 跟着动 |
| 视野 | 不动 | 不动 |
| 新增站点 | 否 | 否 |

## 7. 坐标同步：真正的原因与分流

### 7.1 那句话为什么误导

```text
保存照片坐标失败：坐标补标失败：照片不存在，或后端尚未启用照片导入能力
小应用需要在另一个端口单独启动；关掉这个面板后可以重新打开重试。
```

三处错：

1. **"保存失败"** —— 草稿其实已经写进去了（`setPhotoLocation` 在发消息**之前**完成）；
2. **"照片不存在"** —— 本机导入 / 演示照片本来就不在后端，这是**正常情况**，不是错误；
3. **"小应用需要在另一个端口单独启动"** —— 与坐标同步无关，用户会跑去重启一个没坏的服务。

### 7.2 三类照片，三条路

| 来源 | `syncKind` | 发 `photo-location`？ | PATCH 主应用？ |
| --- | --- | --- | --- |
| 主应用照片库 | `main-library` | 是（带 `backendPhotoId`） | 是 |
| 本机导入 | `local-import` | 否 | 否 |
| 演示数据 | `demo` | 否 | 否 |
| 旧数据（无字段） | 未知 → 按 `local-import` | 否（除非在宿主注入列表里） | 否 |

- 判定在 `core/photoSync.ts` 的 `resolvePhotoSync(photo, libraryIds)`，纯函数；
- **不许把子应用的 `photoId` 直接当后端 id**：`backendPhotoId` 是独立字段，
  宿主优先用它（`update.backendPhotoId ?? update.photoId` 只是老版本兼容）；
- 宿主 `MapPage.handleStudioPhotoLocation` 还加了一道保险：目标不在照片库里就直接拒绝，
  不发注定 404 的请求。

### 7.3 状态机（子应用自己知道的那部分）

```ts
type CoordinateSaveState =
  | { status: 'idle' }
  | { status: 'syncing'; photoId: string; backendPhotoId: string }
  | { status: 'draft-only'; photoId: string; reason: 'local-import' | 'demo' | 'no-backend-id' };
```

子应用**不猜**同步结果（没有应答通道，猜就是撒谎）。它只陈述"草稿已保存"，
以及"这条不会/正在同步"。

### 7.4 失败提示（宿主侧）

失败不再走 `onError`（那会弹"小应用未就绪"的全屏红卡片），而是桥的新回调
`onPhotoLocationFailed(update, error)` → `StudioEmbed` 底部一张非阻塞卡片：

| 原因 | 第一句 | 能做什么 |
| --- | --- | --- |
| `backend-down` | 草稿坐标已保存，但主应用照片库同步失败：后端未连接。 | 重试同步 / 忽略并保留草稿坐标 |
| `photo-not-found` | 草稿坐标已保存，但主应用找不到这张照片。 | 关闭并重新打开面板 / 忽略并保留草稿坐标 |
| `api-error` | 草稿坐标已保存，但主应用照片库同步失败。 | 重试同步 / 忽略（并显示后端那句话） |

文案在 `pages/StudioEmbed/syncIssueCopy.ts`（纯函数，可单测）：
四条断言钉住"三种原因都不再出现旧的误导句"。

**同步失败不回滚草稿、不清坐标、不自动 fit、不无限重试。**

### 7.5 协议

**仍是 v4**。只在照片对象上加了两个**可选**字段（`syncKind` / `backendPhotoId`），
`photo-location` 消息也加了一个可选 `backendPhotoId`。老宿主不发、老子应用不读，双方都不会崩。

## 8. 照片信息编辑（22.2 前债）

菜单顶部信息卡右侧一个铅笔图标（`data-action="edit-photo-meta"`）→ 菜单内二级面板：

- 标题输入（`photo-title:<id>`）、类型输入（`photo-type:<id>`）；
- 输入值先进 `textDrafts`（关掉再开、切抽屉都在），**只有"保存"才写回草稿**；
- 保存后信息卡立刻显示新标题，有类型时多一枚小标签；
- 空标题 = 不显示（**不退回文件名**：文件名是导入时的事实，删标题的意思是"不要标题"）；
- `setPhotoMeta` 目标不存在时原样返回同一个对象 → 调用方不压空历史。

## 9. 多选合并边界修正（22.2 前债）

旧行为：`checked.size >= 2` 就点亮"合并成一组"，但 `useDraftActions` 实际要求
**不同站点数 >= 2**。于是"同一站的两张照片"会出现"按钮亮着、点了没反应"。

现在是同一个判据：`checkedStopCount`（按 `stopId` 去重）>= 2 才可点，
否则置灰并写理由「至少选择 2 个不同站点的照片才能合并成组」，按钮文案也只报站数
（`合并成一组（2 站）`）。

## 10. 旧文档与证据真相修正

| 旧说法 | 真相 |
| --- | --- |
| 阶段 22 文档："协议仍是 3，没有升到 4" | 22.1 已升 v4：`request-trip` / `trip-photos` / `photo-location` + `init.trips` 变摘要。已在文件头加勘误块 |
| 22 文档 §8："协议 v4 未升 / 按需加载未做 / `BridgeTripSummary` 未加" | 三项都已在 22.1 完成；表格已改写并注明"历史记录" |
| 22.1 文档："信物表单输入保留未做" | 好友公钥/姓名已接 `formDrafts`；留言等字段仍未全量覆盖 |
| 22.1 文档："拖动照片钉只写封面照片" | 该交互已在 22.3 **退役**；截图保留为历史证据 |
| `stage22.2-auto-scope-micro.png` 实际拍到宏观文案 | 已用跨度 < 2km 的夹具重拍为 `stage22.3-auto-scope-micro-fixed.png`；单测另有覆盖（见 §12） |
| "13 张 PNG" | 按真实目录重新数（见 §12 证据表） |

## 11. 双入口一致性

| 项 | 独立入口 | 嵌入入口 |
| --- | --- | --- |
| 右键菜单五项（含移动现有照片） | 有 | 有 |
| 菜单项滚动区 `context-menu` | 有 | 有 |
| 照片托盘滚动区 `photo-tray` | 有 | 有 |
| 文字抽屉滚动区 `list-drawer` | 有 | 有 |
| 移动选择器滚动区 | 有 | 有 |
| 放照片 / 移照片不改视野 | 是 | 是 |
| 左键拖照片 | 无效 | 无效 |
| 照片信息编辑入口 | 有 | 有 |
| 多选合并边界 | 一致 | 一致 |
| 回到全程按钮 | 有 | 有 |
| 坐标同步策略 | 不同步（没有宿主） | 只有 `main-library` 同步 |

`entryParity.test.tsx` 里对"空白右键菜单"做了逐字比对：动作列表、滚动区集合、
置灰理由三项都必须一致。

## 12. 测试

```text
npm run typecheck            9 个工作区全绿（含 trailshare）
npm test                     9 个工作区全绿
                             frontend 468 / track-studio 424 / trailshare 174
                             + geo 17 / trail 67 / module-contract 23 / photo-source 56
                             + amap-loader 18 / journey-transfer 21  =  1268 passed / 0 failed
npm run check:boundaries     通过（9 个工作区，2 应用 / 6 共享包）
npm run build                3 个可构建工作区（frontend / track-studio / trailshare）全绿
backend pytest               601 passed / 50 skipped / 0 failed（沿用阶段 22.2 实测，本包未改后端、未重跑）
```

新增/改写的用例：

| 文件 | 覆盖 |
| --- | --- |
| `core/photoSync.test.ts`（新，8） | 三类分流、旧数据不误同步、状态与文案 |
| `editor/photoMove.test.tsx`（新，17） | 移动现有照片全链路、无重复胶囊、fit 恒 0、照片信息编辑、搜索词保留 |
| `editor/workbenchCommands.test.ts` | 五项菜单、移动项置灰理由、去向 |
| `editor/workbench.test.tsx` | 托盘/菜单/文字版的滚动区结构（滚动区与 header/footer 是兄弟） |
| `editor/workbenchInteractions.test.tsx` | 左键拖照片钉：草稿零变化、不压历史 |
| `editor/entryParity.test.tsx` | 两边右键菜单逐字一致 + 滚动区集合一致 |
| `editor/photoMove.test.tsx` / `CanvasEditor.test.tsx` | 普通站点仍可拖（照片钉不可拖的反面） |
| `theme-light/syncRouting.test.tsx`（新，5） | 真桥：只有 main-library 发 `photo-location`；本机/演示一条都不发 |
| `services/studio-bridge/bridge.test.ts` | `backendPhotoId` 透传；失败走 `onPhotoLocationFailed` 而不是 `onError` |
| `pages/StudioEmbed/syncIssueCopy.test.ts`（新，4） | 三套文案 + 旧误导句不再出现 |

## 13. 证据

`docs/stages/evidence/stage22.3-*`。全部由 CDP 驱动 headless Edge（`Edg/158.0.4370.45`）
在真实 dev server（`localhost:5174`）上采集，不是手绘、不是 mock。

| 文件 | 证明什么 | 怎么来的 |
| --- | --- | --- |
| `stage22.3-context-menu-scrollbar.png` | 640×360 下右键菜单溢出，**右侧有可见滚动条**，"取消"在折叠线以下 | CDP 右键 + `Page.captureScreenshot` |
| `stage22.3-photo-tray-scrollbar.png` | 1280×360 下托盘溢出（`scrollHeight 295 / clientHeight 74`），header 不滚 | CDP 打开托盘 |
| `stage22.3-view-before-place.png` / `-view-after-place.png` | 放一张照片前后，三枚老标记的屏幕坐标**逐像素相同** | CDP 右键 → 添加照片站点 |
| `stage22.3-place-view-unchanged.json` | `viewUnchanged: true` + 前后坐标数组 | 同上 |
| `stage22.3-photo-left-drag-disabled.png` / `.json` | 左键按住照片钉移动 ~110px，`draftChanged: false`、撤销栈不增长 | CDP `Input.dispatchMouseEvent` |
| `stage22.3-move-existing-photo-menu.png` | 空白右键菜单第五项「移动现有照片」 | CDP 右键 |
| `stage22.3-move-existing-photo-picker.png` | 选择器列出全部照片（含已在地图上的）、搜索框、来源标签、坐标、可见滚动条 | CDP 点菜单项 |
| `stage22.3-after-move-no-duplicate.png` / `.json` | 移动后**标记数 4→4、站点数 4→4**，钉子在右键落点 | CDP 点一张照片 |
| `stage22.3-auto-scope-micro-fixed.png` / `.json` | 跨度 339 m 的夹具 → 自动走微观，chip 文案"按微观视图逐站显示"，0 个气泡 | 重新注入草稿（修正 22.2 那张拍成宏观的旧图） |
| `stage22.3-entry-parity.json` | 独立入口的菜单动作 / 滚动区 / `fit-all` 按钮 / `cursor: pointer` 实测；嵌入入口由单测对账 | CDP + 单测引用 |

**没有产出的三张**（诚实记录，不补假图）：

| 计划中的文件 | 状态 | 原因与替代 |
| --- | --- | --- |
| `stage22.3-list-drawer-scrollbar.png` | NOT RUN | 独立入口在矮窗口下打开文字抽屉需要额外点击序列；结构由 `workbench.test.tsx`「文字版：列表是唯一滚动区」覆盖 |
| `stage22.3-dialog-scrollbar.png` | NOT RUN | 主应用对话框需要主应用 dev + 后端同时在线；`.scroll-region` 与 `max-h-[85dvh]` 由 `dialog.tsx` 的类名与 `ScrollArea type="always"` 保证 |
| `stage22.3-sync-failure-draft-saved.png` / `-local-photo-no-sync.png` / `-demo-photo-no-sync.png` / `-sync-source-routing.json` | NOT RUN（改用单测） | 需要主应用 dev + 从未启动过的后端才能造出 404/连接失败；三轮文案与三类分流由 `syncIssueCopy.test.ts`(4) + `theme-light/syncRouting.test.tsx`(5) + `bridge.test.ts`(2) 覆盖，`syncRouting` 直接数 `postMessage` 里 `photo-location` 的条数 |

真机（Android）触摸、真实后端 PATCH、真实高德 Key 三类**一律 NOT RUN**。

## 14. 诚实清单

- **真机触摸 NOT RUN**：只验了鼠标与 jsdom 事件；Android 长按弹菜单、抽屉滑动手感未验。
- **真实后端照片链路 NOT RUN**：本机后端未启动，"主应用照片同步失败"的三种文案是靠
  单测与桥的 mock 验的，没有跑真实 PATCH。
- **高德 Key 只在 `.env.local`**（gitignored）：嵌入入口的底图在 CI 上会走降级格网。
- **滚动条在 jsdom 里量不出来**：测试只钉结构（`data-scroll-region` 与兄弟关系），
  实际"看得见、能拖"靠截图与人工。
- **「回到全程」不记忆用户偏好**：每次点都按当前全部站点 fit。
- **照片信息编辑只在画布右键菜单里**：照片托盘右键卡没有编辑入口（托盘没有
  `textDrafts` 通路），这是本轮有意的取舍。
- **`stage22.2-auto-scope-micro.png` 仍在目录里**：没有删旧证据，新增了修正版。
- **前端测试数字**以本轮 `npm test` 输出为准，不沿用上一轮。

## 15. 与阶段 21 / 22 / 22.1 / 22.2 的关系

- **21（双尺度）**：气泡仍是派生视图。移动照片只改站点，不改合并规则；
  `duplicatePhotoMarkers` 让"一张照片一个标记"变成可断言的不变量。
- **22（工作台）**：浮层骨架与导航栈不动。新增的移动选择器是浮层，不是新页面 ——
  打开时地图仍挂载、视野不变。
- **22.1（双入口统一）**：`tilesMap` 的 WGS84 口径、照片钉样式、抽屉互斥全部保留。
  本轮把"拖动"这条唯一的鼠标专属交互去掉了，对触摸端更友好。
- **22.2（右键驱动）**：菜单五项化、信息卡编辑、多选边界。**照片拖动在此退役**，
  其余（自动连线、多选成组、操作胶囊）原样保留。
