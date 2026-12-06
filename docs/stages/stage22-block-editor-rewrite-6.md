# 阶段 22 重构版 6.0：分享演示网页定稿

> 仍属阶段 22，小版本名「重构版 6.0」。基线 `ef9233d`。
> **本文取代 `stage22-block-editor-rewrite-5.md`**；5.0 及更早全部归档。

## 0. 一句话

只改一个出口：把「生成演示网页」从"简版点位动画"升级为**离线单文件、可静可动**的分享页。

## 1. 用户反馈 → 根因 → 处理

| 反馈 | 根因 | 处理 |
| --- | --- | --- |
| 点播放没动画 | payload 只有点位与直线，播放按**数组下标跳点**；没有轨迹采样与时长 | 内嵌完整 `track`（含 meters），播放按弧长插值 |
| 进度条拖不了 | 没有拖动状态，也没有"拖动后重绘"的断言 | `pointerdown` 暂停 + `input` 立即 `draw()`，`change/pointerup` 结束拖动 |
| 没有轮廓 | payload 没有 outline；生成时没读 `china-provinces.json` | 生成时读省界、按视野整环保留 + 确定性抽稀，HTML 内画省界 + 经纬网 |
| 不像效果图 | 全屏 canvas + 小标题 | 首帧：左上大标题、全景构图、`▶ 播放演示` 覆盖按钮 |
| 想两个相机都要 | 5.0 只有跟随 | 默认 `panorama`，`follow` 真实生效（按当前弧长点取景） |
| hover 不完整 | 只查胶囊 | 胶囊倒序 + 14px 轨迹带，三类都能弹卡 |

## 2. payload（v2）

```
version: 2, title, theme, defaultCamera: 'panorama',
availableCameras: ['panorama','follow'], metrics,
points[{id,kind,virtualType,name,note,lat,lng,thumb,multi,arcPosition,card}],
routes[{from,to,mode,color,dash,distance,startMeters,endMeters,card}],
track[{lat,lng,meters}], outline[{points:[[lng,lat]…]}], totalMeters, durationMs
```

- 顺序 = `draftToTrailPhotosInOrder` 顺序（虚拟点保位）；
- 颜色/虚线来自 `TRANSPORT_STYLE` 序列化，不在模板里手抄；
- 卡片文案来自 `inspect.ts`（`buildHoverCards`），与积木列表逐字一致；
- 轨迹上限 900 个采样（确定性等距抽稀），省界总点数上限 6000。

## 3. 播放内核

`blocks/shareScene.ts` 是**唯一几何口径**（单测 12 条）：
`currentMeters` / `pointAtMeters`（二分 + 线性插值）/ `trackUntilMeters` /
`viewForPanorama` / `viewForFollow` / `hitTestShare`。
HTML 运行时是逐行对应的 JS 实现（单文件里只能有 JS），由浏览器实机截图兜底。

- 单一 rAF；`progress += delta/duration`；到 1 停止、按钮变「重播」；
- 页面隐藏时暂停；
- 拖动进度条：暂停 + 立即重绘，跟随模式下相机随当前点重算；
- 绘制顺序：背景 → 经纬网 → 省界 → 未走轨迹 → 已走轨迹 → 胶囊 → 光点。

## 4. 安全

- CSP：`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; …`
- 用户文本 `escapeHtml`；JSON `<` → `\u003c`，`\u2028/\u2029` 清除；
- 无 `Date.now()` / `Math.random()`：同输入逐字节一致（单测）；
- 只嵌缩略图；8MB 警告、15MB 拒绝。

## 5. 浏览器实机证据（真实运行）

`docs/stages/evidence/stage22r6-*`，headless Edge 打开 `file://`：

| 指标 | 结果 |
| --- | --- |
| 首帧 | `meters=0`、`mode=panorama`、4 个胶囊、省界/经纬网可见 |
| 播放 800ms | `meters=2366`（> 0，动画发生） |
| 拖到 50% | `meters=16074.86`，`total=32149.72`（≈ 1/2） |
| 切跟随 | `mode=follow`，进度保持 |
| hover 照片 / 虚拟 / 轨迹 | `赛里木湖` / `家` / `大巴` |
| network | 4 条，全部是 `file:` 与 `data:`，**远程请求 0** |
| console error | **0** |
| HTML 体积 | 75,619 B（0.072MB） |
| 跨省省界 | `stage22r6-html-outline-visible.png`（哈密—敦煌，省界清晰） |

## 6. 测试

```text
npm run typecheck        9/9
npm test                 track-studio 564（+15）
npm run check:boundaries 通过
npm run build            3/3
```

新增：`shareScene.test.ts`(12)、`htmlShare.test.ts` 重写(10)；`htmlShareInput` 新增弧长/省界/配色序列化。

## 7. 诚实清单

| 项 | 状态 |
| --- | --- |
| 虚拟点 hover 的 CDP 鼠标注入 | 首次用 `Input.dispatchMouseEvent` 未稳定命中（窗口尺寸变化导致坐标错位），改用页面内真实 `PointerEvent` 派发；handler 与真实鼠标同一条路径 |
| 25km 视野内的省界 | 该区域距省界约 40km，首帧只有经纬网；跨省行程单独出图证明省界会画 |
| `determinism.json` / `history-regression.json` | 未单独产出 JSON；逐字节一致与历史回归由单测覆盖 |
| 真机触摸 / 真实 Key / 移动端录制 | NOT RUN |
| 高德静态快照 | 不做 |
