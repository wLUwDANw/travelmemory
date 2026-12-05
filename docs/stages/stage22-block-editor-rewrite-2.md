# 阶段 22 重构版 2.0：交互收敛与出口补全

> 仍属阶段 22，小版本名「重构版 2.0」。基线 `11e8744`。
> **本文取代 `stage22-block-editor-rewrite.md`**；那份与旧 22 / 22.1 / 22.2 / 22.3 全部归档。

## 0. 一句话

保留「地点积木 — 轨迹积木」的线性真相，把不稳定的**长按拖动整体去掉**（只留 ↑ / ↓），
并补齐四类实际缺口：虚拟点作为起终点也要连轨迹、所有地图表面都有轮廓参照、
效果图不被裁切、演示补上两种相机模式。

## 1. 用户反馈 → 处理

| 反馈 | 根因 | 处理 |
| --- | --- | --- |
| 补坐标找不到在哪加，只有一格一格，没轮廓 | 上一版在小窗里强制 `outline: false` | **撤销**该强制；小窗 `outline: true`，`public/geo/china-provinces.json` 是自带资产，省界到达前先显示经纬网 |
| 拖动做不好、拖不动、三杠没用 | 长按计时器 + `elementFromPoint` + 缝按钮在真机与测试都不稳 | **整体退役**：删计时器、抬起态、三杠手柄、"放这里"缝、落位命中与相关 CSS |
| 演示里不要照片托盘 | 旧播放舞台还挂 `PhotoCards` | 演示舞台只留返回/标题/播放/进度/倍速/相机模式/导出/关闭 |
| 虚拟点在演示里没有轨迹 | `trailPhotoReport` 只为有照片的站点产出 `Photo` | 虚拟点合成一个无缩略图轨迹点（`virtual:<id>`），首/中/尾都连 |
| 想要一个"家"图标 | 注册表 7 枚 | 新增 `home`「家」 |
| 效果图没有轮廓 | 嵌入端 `drawOutline` 没接 | 两入口都接 `loadProvinces` → `renderChinaOutline` |
| 效果图缩太小、下边被砍 | `max-height` + `overflow:hidden` + `height:auto` 超出即裁；缩略图只夹上边 | canvas 改 contain；缩略图上下都夹；标签基线夹进画布；热点按**实际画布矩形**换算 |
| 演示没有相机模式 | 上一版未做 | 跟随 / 全景；两个舞台共用 `panoramaView()` |

## 2. 交互收敛：拖动退役

删掉的：长按计时器（280ms）、`is-lifting` 抬起态、三杠手柄、`.block-gap` 与"放这里"、
`elementFromPoint` 落位、`dropAtFrom` 的缝下标换算、`LIFT_DELAY_MS` 导出与相关测试。

保留与新增：

- `model.moveBlockToIndex(draft, stopId, toIndex)` 仍是**唯一**改顺序的纯函数；
- 调用方只剩两个：`moveTo(blockId, -1 | 1)`，即每块的 ↑ / ↓；
- 每个点块右侧固定一列紧凑操作：**↑ ↓ 改名 加照片 选点/补坐标 删**；
  `aria-label` 写「把「赛里木湖」上移一位」，键盘 Tab 可达，首尾按钮 `disabled`；
- 轨迹块**不能独立搬家**：它由 `stops[i].transportToNext` 派生，绑在 `stop[i] → stop[i+1]` 上；
- 移动地点块时，它出站的那段轨迹跟着走（测试断言"大巴"仍在原站点上）。

## 3. 两个入口的语义

| 入口 | 做什么 | 之后提示 |
| --- | --- | --- |
| `＋照片` / 块内「加照片」 | 导入照片 → `appendPhotos` / `addPhotosToBlock` 归到这一块 | 没坐标标「未定位」，块上出现醒目的「补坐标」 |
| `＋地点` | 生成空地点块（默认名「第 N 个地点」） | 只出 `empty-place` **提醒**（不阻断） |
| `＋虚拟点` | 选图标 + 一行补充 → 小窗选点 | 没坐标是**阻断错误** |

未定位的块把「选点」按钮换成**「补坐标」**（`block-btn--attention`），
小窗标题写「给「赛里木湖」补坐标」。

## 4. 虚拟点作为轨迹端点

`core/editorModel.ts` 的 `trailPhotoReport` 在产物边界合成一个点（不动 `packages/trail`）：

```ts
id = 'virtual:' + stop.id      // 与真实照片 id 不可能冲突
thumb = ''                     // 播放器画图标/圆点，不画缩略图
placeName = virtualLabel(type) // 「家」「住宿」
lat/lng = stopCoordinate(stop)
takenAt = 该站日期正午（UTC）
transportToNext = stop.transportToNext
```

- **终点**：前一点的 `transportToNext` 落在它身上 → 最后一段有线；
- **起点**：它自己的 `transportToNext` 驱动第一段；
- **中间**：前后两段都在；段数 = 有坐标点块数 − 1。

不进编辑器照片托盘、不算照片张数、不产生重复胶囊。
`ExportStop` 同时加 `kind` / `virtualType`，效果图里虚拟点用**同一份图标 paths**
（`Path2D`）画半尺寸图标，不再画青圆点。

## 5. 地图与轮廓

- `CoordsPicker` 传 `outline: true`（上一版的 `outline: false` 是"没有轮廓"的直接原因）。
- `gridMap` 在省界到达前先画经纬网，到达后自动重绘 —— 两种状态都有参照。
- 两入口效果图共用 `loadProvinces()` + `renderChinaOutline`（`frame: 'wgs84'`），
  异步到达后触发一次重渲染。
- **高德快照未实现**（见 §9）：仓库只有 JS API Key，没有 Web 服务 Key 可调静态图；
  本轮先给**两入口都有的本地省界**，这是用户能看见的那一半。

## 6. 效果图

取景仍是全景包围盒。本轮修的是"画布内的边界"：

- 缩略图 `y` 同时夹上/下：`max(HEADER, min(height - THUMB_H - 24, ...))`；
- 站名标签基线 `min(height - 8, stop.y + 38)`；
- 单测用"南北跨度极大"的夹具断言所有 thumb 在画布内、所有 label 基线 ≤ height-8；
- 预览画布 `max-width/max-height: 100%` + `object-fit: contain`（不再 `width:100%;height:auto` 顶出面板）；
- 热点按实际画布矩形换算（`hotspotPoint()` 纯函数 + 单测），contain 留白时也不会错位。

## 7. 演示

- **取消照片条**：`PhotoCards` 从深色舞台移除，光点锚点改为空（`anchorCount: 0`）。
- **两种相机模式**：`core/cameraMode.ts` 的 `panoramaView(points, w, h, padding)` 纯函数；
  两份主循环共用：
  - `follow`：`camera.follow(...)`，原有行为；
  - `panorama`：相机中心与缩放锁在包围盒取景（每帧按 `analyticProjection` 重设比例），
    底图与胶囊不动，只有线与光点在走。
  切换按钮 `data-action="camera-follow" / "camera-panorama"`，两版都有。
- **canvas hover 未实现**（见 §9）。

## 8. 数据模型与校验增量

```ts
VirtualType += 'home'
ExportStop.kind?: 'place' | 'virtual'
ExportStop.virtualType?: VirtualType
CameraMode = 'follow' | 'panorama'
```

- `transportToNext: TransportMode | null` 语义不变（`undefined`=旧数据按 drive，`null`=缺一段）。
- 校验六条规则不变；新增断言（测试）：虚拟点首/中/尾点数与段数、合成 id 不冲突、
  `home` 三条硬要求、阻断时所有导出路径都不启动。
- 协议 v4 不变。

## 9. 测试与数字

```text
npm run typecheck        9 个工作区全绿
npm test                 track-studio 499 / frontend 468 / trailshare 174
                         + 六个共享包 202  =  1343 passed / 0 failed
npm run check:boundaries 通过（9 个工作区）
npm run build            3 个可构建工作区全绿
backend pytest           601 passed / 50 skipped（未改后端，沿用）
```

新增/改写：

| 文件 | 覆盖 |
| --- | --- |
| `blocks/virtualTrail.test.ts`（新，6） | 虚拟点首/中/尾的轨迹点、id 前缀、无坐标时不上轨迹 |
| `core/cameraMode.test.ts`（新，5） | 取景缩放、单点、宽高比、缩放夹取 |
| `blocks/coordsPicker.test.tsx`（新，5） | `outline: true`、标题带块名、点图返回 WGS84、手填校验 |
| `blocks/StillPreview.test.ts`（新，3） | 热点按实际画布矩形换算 |
| `core/imageExport.test.ts`（+3） | 缩略图/标签不越界、虚拟点 `kind` |
| `blocks/BlockEditor.test.tsx`（改写） | **不存在**三杠/缝/抬起态；↑↓ 各一次只压一条历史；轨迹跟着走；aria 文案 |
| `theme-dark/App.test.tsx` | 演示舞台有相机模式、没有照片条 |
| `blocks/inspect.test.ts` | `home` 三条硬要求 |

## 10. 证据

`docs/stages/evidence/stage22r2-*`，CDP 驱动 headless Edge 在真实 dev server 上采集：

| 文件 | 证明什么 |
| --- | --- |
| `stage22r2-up-down.png` / `.json` | 页面没有三杠手柄 / "放这里"缝 / 抬起态（计数全为 0）；↓ 一次 `[s2,s1,v1,s3]`，↑ 一次回到 `[s1,s2,v1,s3]` |
| `stage22r2-coords-outline-dark.png` | 独立入口小窗：**省界轮廓 + 经纬网**都可见（`data-outline="ready"`），标题带块名「给「赛里木湖」重新选位置」，右下有 ± 缩放 |
| `stage22r2-home-icon.png` | 新建虚拟点面板里 `家` 图标可选，`aria-label`/`title` = 「家：出发或回到的地方」（不再重复标签） |
| `stage22r2-still-contained-640x360.png` / `-390x844.png` | 两种窗口下整张效果图完整可见（`fits: true`），含终点是虚拟点"家"的连线 |
| `stage22r2-demo-follow.png` / `-panorama.png` / `-demo.json` | 演示舞台两种相机模式；跟随（48km/17%，放大跟光点）与全景（96km/28%，整条轨迹装下）画面明显不同；`photoCards: 0` |
| `stage22r2-checks.json` | 上面各项的机器可读值（`coordsPicker.outline = ready`、`still.canvas.fits = true` 等） |

历史证据 `stage22r-block-lift.png` 保留，标为"长按交互，已退役"。

## 11. 归档与诚实清单

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 高德静态快照（嵌入效果图底图） | **未做** | 只有 JS API Key，没有 Web 服务 Key；已改为两入口共用本地省界。要做需新增 `VITE_AMAP_STATIC_KEY` 与跨域兜底，属下一版 |
| 演示 canvas hover 卡 | **未做** | 积木列表与效果图有；播放画布上没有命中测试。`InspectPopover` 已就绪，缺的是 canvas→块的 hit-test |
| 录制层矢量底图 | **未做** | 仍用播放舞台现有底图 + `recordCanvas` |
| 效果图里的高德底图 | **未做** | 同上，效果图底图是省界 + 轨迹 |
| 真机触摸 / 真实高德 Key / 真实后端 PATCH / 移动端录制 | **NOT RUN** | 与上轮一致 |
| 上一版"长按落位" | **已退役** | 代码、CSS、测试全删；`stage22r-block-lift.png` 标为历史证据 |
| 上一版"小窗 `outline:false`" | **已撤销** | 这正是"没有轮廓"的直接原因 |
| `guard()` 不弹空面板 / 虚拟点中文名 / `--ed-marker-bg` | **保留** | 逐条复核过 |

## 12. 与旧版本的关系

- 22 / 22.1 / 22.2 / 22.3：地图工作台系列，**已归档**，只可借鉴。
- 重构版 1.0（`stage22-block-editor-rewrite.md`）：**已归档**。本版在其上做"减交互 + 补出口"，
  数据模型与积木语法不变。
