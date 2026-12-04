# 阶段 22 重构版：积木式行程编辑器

> 仍属阶段 22，小版本名就是「重构版」。**本文是重构版唯一真相**；旧 `stage22-*`
> 地图工作台系列（22 / 22.1 / 22.2 / 22.3）的文档与代码**归档保留**，新入口不再挂载
> 主编辑地图 —— 只可借鉴，不再扩展。

## 0. 一句话

把"开放地图编辑"收窄成一条线性语法：**地点积木 — 轨迹积木 — 地点积木**。
地图只在「小窗选点」时出现；编辑期随便插缝，合法性只在预览 / 生成前统一检查；
预览、效果图、视频共用同一份投影与同一套胶囊。

## 1. 为什么收窄（不是退化）

自由画布看起来更自由，实际每次操作都要用户自己回答三个问题：
"我挪的是站点还是照片？顺序变了没？有没有把两天并成一天？"
而用户真正想做的往往只是"把这段顺序调一下"。

积木式把这三件事变成**结构**：

| 原来（画布） | 现在（积木） |
| --- | --- |
| 站点位置靠拖，拖到哪算哪 | 位置由**顺序**决定，坐标只由小窗给 |
| 顺序散落在拖动、右键、列表三处 | 顺序只有一种操作：抬起 / ↑↓ |
| 交通方式挂在"线段"上 | 交通方式是**一块**，没有线段就不能改 |
| 合法性随时可能被破坏且无人告知 | 编辑期允许非法，出口统一校验并给清单 |

代价（写在诚实清单里）：不能"随手把某站挪到地图另一边"了，得打开小窗重新选点。

## 2. 数据模型

`EditableJourney.stops` 仍是唯一真相。轨迹块是**派生投影**，不另存数组。

```ts
type TransportMode = 'drive' | 'bus' | 'coach' | 'train' | 'flight' | 'walk'
type BlockKind = 'place' | 'virtual'
type VirtualType = 'fuel' | 'lodging' | 'meal' | 'parking' | 'sight' | 'stopover' | 'other'

interface EditableStop {
  …
  transportToNext: TransportMode | null   // null = 这里缺一段轨迹
  blockKind?: BlockKind                   // 缺省 place（兼容旧草稿）
  placeLabel?: 'real' | 'play'
  virtualType?: VirtualType
  note?: string
  coverPhotoId?: string
}

type Block =
  | { kind: 'place' | 'virtual'; id: string; stop: EditableStop }
  | { kind: 'route'; id: string; fromId: string; toId: string; mode: TransportMode | null }
```

- `projectBlocks(draft)`：地点块 i 后面紧跟它的出站轨迹块 → **两点之间最多一条轨迹**
  是结构保证，不需要校验去兜。
- `compileBlocks(blocks, source)`：只认"点块后面紧跟的轨迹块"；孤立轨迹丢弃，
  并把视图时代的 `clusterId` / `scopeHint` / `viewScopeOverride` 清掉。
- `undefined` 与 `null` 的区别是刻意的：`undefined` = 旧数据（按自驾），
  `null` = 用户显式留下的空位（校验报错）。`ensureTransportDefaults()` **只补 undefined**。

## 3. 交通方式与线型

六种，颜色 + 虚线节拍两两可分（单测锁住"互不相同"）：

| 交通 | key | 线型 |
| --- | --- | --- |
| 自驾 | drive | 实线 · 青 |
| 公交 | bus | 短虚线 · 蓝 |
| 大巴 | coach | 长虚线 · 橙 |
| 火车 | train | 长虚线 · 琥珀（比大巴更疏） |
| 飞机 | flight | 点线 · 淡紫 |
| 步行 | walk | 细点线 · 浅绿 |

积木条里的线型直接读 `TRANSPORT_STYLE`（SVG `<line stroke-dasharray>`），
和画布/预览是同一份值 —— 不存在"列表里是虚线、图上变实线"。

## 4. 交互

| 动作 | 怎么触发 |
| --- | --- |
| 加地点 | dock「＋ 地点」或空态按钮 → 先落块，再弹小窗选点；取消 = 留一个"未定位"块 |
| 加虚拟点 | dock「＋ 虚拟点」→ 选图标 + 一行补充 → 小窗选点 |
| 调顺序 | **按住 280ms 抬起** → 每个缝出现"放这里" → 点/落；或每块的 ↑/↓（键盘可达） |
| 改交通 | 轨迹条里的下拉（六种 + 待补） |
| 清空一段 | 轨迹条「清空」→ 变"待补轨迹"，校验报错 |
| 改块名 | 块内「改名」→ 输入框回车 |
| 加照片 | 块内「加照片」→ 系统相册 / 主应用相册 → **挂到这一块** |
| 设封面 / 移照片 | 块内照片条点一下设封面；右上角 × 从这块移出 |
| 选点 | 块内「选点」→ 小窗；或直接在输入框填经纬度 |

编辑期**不**实时弹错：插一半、缺轨迹、缺坐标都允许。

## 5. 虚拟点图标

`blocks/icons.ts` 是**纯数据注册表**：`{ key, label, hint, paths, strokePaths }`，
渲染只有一个 `VirtualIcon` 的等价实现（各调用点用同一份 `paths`）。
七枚：加油 / 住宿 / 餐饮 / 停车 / 观景 / 经停 / 其他。

- 选择器 hover 或聚焦显示 `hint`（"住宿：今晚过夜的地点"）；
- 每枚的 `aria-label` = `label + hint`，无字胶囊下读屏仍可读；
- 胶囊尺寸：照片 52px，虚拟点 26px（边长 1/2，面积约 1/4），**无字**。

## 6. 校验（预览 / 生成前统一执行）

| 规则 | code | 级别 |
| --- | --- | --- |
| 首尾必须是地点 | `invalid-edge` | 阻断 |
| 两点之间缺轨迹 / 轨迹 mode 为 null | `missing-transport` | 阻断 |
| 轨迹挨着轨迹 | `missing-place` | 阻断 |
| 地点或虚拟点没坐标 | `unplaced` | 阻断 |
| 虚拟点带照片 | `virtual-has-photo` | 阻断 |
| 地点没照片 | `empty-place` | **提醒**（不阻断） |

`validateBlocks(blocks)` 是规则本体（对任意块序列都成立），`validateDraft` 是
`projectBlocks` + 它的糖。问题清单可点击 → 高亮并滚动到对应积木。

## 7. 地图与小窗选点

- 嵌入入口：高德；独立入口：自绘矢量格网。**仅此一处**允许地图差异，由 `mapFactory` 注入。
- 小窗只做一件事：返回 WGS84 坐标。另有"手填经纬度"这条路（没网 / 底图失败 / 读屏 / 测试）。
- 主编辑区**没有地图**：`entryParity.test.tsx` 断言两边 `.canvas-editor` 与
  `[data-testid="canvas-map"]` 都不存在。

## 8. 胶囊与悬浮卡

- 胶囊（`Capsule`）：照片只出缩略图、多张只出一个小圆点（不写数字）；虚拟点只有图标。
- 悬浮卡（`InspectPopover`）：12px 圆角、1px 边框、轻投影、8px 栅格、坐标等宽；
  延迟 120ms、靠边自动翻转、`pointer-events: none`。
- 文案（`inspect.ts`，纯函数）：一张照片**不写**"共 1 张"；虚拟点两行；轨迹给
  "A → B + 直线距离"，**不显示时长**（没有路网，算出来的时长是编的）。
- 已落地位置：积木列表（三类块都能 hover）、效果图预览（热点叠层）。

## 9. 出口

| 出口 | 落地 | 说明 |
| --- | --- | --- |
| 预览效果图 | ✅ | `StillPreview`：复用 `planJourneyImage` / `renderJourneyImage`（1600×1000），热点叠层 hover |
| 生成效果图 | ✅ | `exportJourneyPng` → `downloadBlob`；与预览同一份指令表 |
| 预览轨迹演示 | ✅ | 复用现有 `PlayStage`（跟随相机） |
| 生成轨迹视频 | ✅ | `PlayStage` 内「导出视频」→ `recordCanvas` |

**未做**：跟随 / 全景两种相机模式、录制层改用矢量底图。见 §12。

## 10. 测试

```text
npm run typecheck        9 个工作区全绿
npm test                 见 §10.1
npm run check:boundaries 通过
npm run build            3 个可构建工作区全绿
```

新增用例：

| 文件 | 条数 | 覆盖 |
| --- | --- | --- |
| `blocks/model.test.ts` | 24 | 投影/编译往返、丢弃视图字段、孤立轨迹、null 语义、插入地点/虚拟点、移动、删除轨迹=空位、六种交通、封面、加照片归属、六条校验 |
| `blocks/inspect.test.ts` | 11 | 图标注册表三条硬要求、未知 key 回退、悬浮卡文案（无"共 1 张"、无时长） |
| `blocks/BlockEditor.test.tsx` | 16 | 三块两轨迹、六种下拉、长按抬起插缝（一条历史）、↑↓ 等价、禁用态、出口校验拦截、问题清单定位、虚拟点全流程、悬浮卡 |
| 改写 `editor/entryParity.test.tsx` | 3 | 两入口操作集合一致、都没有主编辑地图、都没有右键画布菜单 |
| 改写 `theme-dark|light App.test.tsx` | 8 | 首屏是空积木列表、选演示出块、预览进入播放、托盘抽屉不替换编辑器、空态两条出口、选点取消后留"未定位"块 |
| 改写 `theme-light/syncRouting.test.tsx` | 5 | 坐标改成"按块"路径后，三类照片的同步分流仍然成立 |

### 10.1 数字

```text
frontend 468 / track-studio 475 / trailshare 174
+ geo 17 / trail 67 / module-contract 23 / photo-source 56
+ amap-loader 18 / journey-transfer 21   =  1319 passed / 0 failed
```

## 10.2 证据

`docs/stages/evidence/stage22r-*`，CDP 驱动 headless Edge（`Edg/158`）在真实 dev server
（`localhost:5174`）上采集：

| 文件 | 证明什么 |
| --- | --- |
| `stage22r-block-empty.png` | 首屏是空积木列表（三条出口：＋地点 / 加照片 / ＋虚拟点） |
| `stage22r-block-list.png` | 3 地点 + 1 虚拟点 + 3 段轨迹；轨迹条读作"自驾 赛里木湖 → 果子沟大桥""大巴 果子沟大桥 → 住宿" |
| `stage22r-block-lift.png` | 长按 500ms 后卡片抬起、5 个"放这里"缝出现，且悬浮卡同时显示（同一张图证明两件事） |
| `stage22r-coords-picker.png` | 地图**只**出现在小窗里（格网 + 经纬度输入）；`hasCanvas: 0`（编辑器本体无 canvas） |
| `stage22r-block-issues.png` | 清空一段后：轨迹条变"待补轨迹"、问题清单列出 1 条、浮层不压底栏 |
| `stage22r-still-preview.png` | 效果图预览（1600×1000，4 个站点热点，标题/副标题正确） |
| `stage22r-block-mobile.png` | 390×844：卡片操作换行、底栏不透明且可点 |
| `stage22r-blocks.json` | 上面每一项的机器可读值（`stats` / `lift` / `coordsPicker` / `validation` / `still`） |

## 11. 归档与兼容

- `editor/CanvasEditor.tsx`、`ContextMenu.tsx`、`PhotoTray` 的画布相关路径、`core/viewScope.ts`
  **保留**（旧测试仍在跑），但新入口不再挂载；文件头标 legacy。
- 旧草稿：无 `blockKind` → `place`；无 `transportToNext` → `drive`；`clusterId` / `scopeHint`
  在 `compileBlocks` 时被丢弃。
- 协议 v4 **未变**：`syncKind` / `backendPhotoId` 仍是可选字段，继续透传。
- 两个 App 里画布时代的 props（`fitSignal` / `scopeChoice` / `placingPhotoId` …）暂时以
  **兼容 props** 形式被 `BlockEditor` 接受但不使用 —— 一次删干净会让本版 diff 大到无法评审。

## 12. 诚实清单

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 跟随 / 全景两种相机模式 | **未做** | `PlayStage`（含深色版内联实现）仍是跟随；全景需要独立改两处主循环与投影重建，本轮没做 |
| 录制层改用矢量底图 | **未做** | 仍沿用现有播放舞台的底图与 `recordCanvas`；"高德不参与录制"这条没有新证据 |
| 播放舞台的 hover 卡 | **未做** | 只有积木列表与效果图有；播放画布上没有命中测试 |
| 效果图里的虚拟点图标 | **未做** | `renderJourneyImage` 只画站点圆点；虚拟点在 PNG 里是圆点，不是图标 |
| 嵌入版效果图的省界 | **未做** | 小应用不打包省界数据；深色版接了 `loadProvinces`，嵌入版只有底色 |
| 真机触摸（长按 280ms、抬起插缝） | **NOT RUN** | 只验了 jsdom pointer 事件与 CDP |
| 真实高德 Key / 真实后端 PATCH | **NOT RUN** | 与上轮一致 |
| 画布时代 props 的清理 | **未做** | 以兼容 props 形式留着，下一步删 |
| 旧阶段 22 文档 | **归档** | 22 / 22.1 / 22.2 / 22.3 保留，索引里标注"被重构版取代" |

## 13. 与阶段 21 / 22 系列的关系

- **21（双尺度）**：气泡合并与 `cluster` **整体退役** —— 相近照片现在允许错开或叠。
  相关代码保留但新入口不写 `clusterId`。
- **22 / 22.1（地图工作台）**：浮层原语（`FloatingChip` 等）仍在用；主编辑地图移除。
- **22.2（右键驱动）**：右键画布菜单取消，积木操作全部改成显式按钮 + 长按。
- **22.3（可见滚动条 / 视图稳定 / 照片移动）**：滚动条 token 与 `data-scroll-region`
  规则沿用；"放照片不改视野"变成结构性成立 —— 编辑器里**没有视野**可改。
