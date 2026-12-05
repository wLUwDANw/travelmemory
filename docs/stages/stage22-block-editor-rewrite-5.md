# 阶段 22 重构版 5.0：顺序根因、自动补坐标与单文件演示网页

> 仍属阶段 22，小版本名「重构版 5.0」。基线 `c43a1d3`。
> **本文取代 `stage22-block-editor-rewrite-4.md`**；4.0 / 3.0 / 2.0 / 1.0 与旧 22 系列归档。

## 0. 一句话

上一版"单测绿了、实机还是错"。本版先把两个 bug 的**真实根因**挖到产物层与播放层，
再用四层断言（draft → report → journey → HTML payload）钉住；同时新增离线单文件演示网页。

## 1. 严重 bug 一：虚拟点仍在演示最后

### 根因（不是草稿顺序）

4.0 修了 `normalizeInPlaceOrder` / `trailPhotoReportInOrder` / `draftToTrailPhotosInOrder`，
但 `packages/trail/src/journey.ts:136` 还有第二次排序：

```ts
located.sort((a, b) => a.takenAt - b.takenAt);
```

虚拟点合成点的 `takenAt` 取 `Date.parse(date + 'T12')`，失败还回退 `Date.now()`。
只要它晚于前一张照片，`buildJourney` 就会把它排到最后 —— 前面三层全对也没用。

### 修复

`draftToTrailPhotosInOrder()` 在返回前把 `takenAt` **按数组下标重写**：

```ts
takenAt = Date.UTC(1970,0,1) + index * 60_000
```

- 积木模式下 `takenAt` 不再代表拍摄时刻，只代表"第几个点"；
- 虚拟点参与递增，不再用日期正午、**不再出现 `Date.now()`**；
- `buildJourney` 的排序保留（此时输入已单调，排完不变）；
- 真实拍摄时间仍在 `EditablePhoto.takenAt`，只用于展示。

### 四层证据

`blocks/orderTruth.test.ts` 同时断言 `draftIds` / `reportIds` / `journey.photos.map(id)`；
`[照片, 虚拟, 照片]` 中 `virtualIndexInJourney === 1`。

## 2. 严重 bug 二：自动补坐标不可靠

### 根因（不是弹窗组件）

两个 App 都这样写：

```ts
const created = appendPhotoBlocks(draftHistory.present, picked); // 第一次
setDraftHistory((state) => commit(state, appendPhotoBlocks(state.present, picked).draft)); // 第二次
```

新块 id 由 `Date.now()` 拼出，两次可能不同 → `autoLocateStopId` 指向第一次的块，
最终草稿里是第二次的块。编辑器找不到目标，或"已有坐标"判断错，于是不再弹窗。
另外：加到已有块时根本没设 `autoLocateStopId`。

### 修复

新增 `blocks/model.ts` 的 `applyPhotoImport(draft, photos, targetStopId?)`：

- **只调一次**模型函数，返回 `{ draft, stopIds, autoLocateStopId }`；
- commit 的就是 `result.draft`；
- `autoLocateStopId` 从 `result.stopIds` 里挑**在这个 draft 里确实存在且无坐标**的那一个；
- 加到已有块时也走同一函数（目标块无坐标同样会弹）。

两个 App 的导入链路（本机文件 / 主应用相册 / 拖拽）全部收敛到 `applyPhotoImport`。

`blocks/photoImportFlow.test.ts`：连续三次导入都给出新 id 且都能在各自 draft 找到；
加到已有块；有 EXIF 不弹；空导入不新建。

## 3. 新增：生成演示网页

`blocks/htmlShare.ts` 的 `buildHtmlShare(input)`：

- 输出单个 `.html`，**离线**：CSP `default-src 'none'; img-src data:`，无外链、无 CDN、无运行时 fetch；
- 内嵌 JSON payload（点位顺序、坐标、缩略图 dataURL、虚拟类型、交通、hover 卡片文案、胶囊尺寸）；
- 内嵌渲染器：胶囊（圆角 + 尾巴 + contain）、轨迹、播放进度、跟随/全景、hover 卡片；
- 用户文本 `escapeHtml`；JSON 里 `<` → `\u003c`；不含 `Date.now` / `Math.random`（同输入逐字节相同）；
- 体积：> 8MB 给 warning，> 15MB 直接抛错拒绝生成；
- 按钮 `data-action="generate-html"`，五个出口顺序：预览效果图 → 生成效果图 → **生成演示网页** → 预览轨迹演示 → 导出视频；受同一个 `guard()` 保护。

## 4. 演示台 hover（补齐上版债务）

- `blocks/capsule.ts` 新增 `hitTestScene(point, scene, proj, {ids, meta})`：先胶囊（倒序，上层先赢）后轨迹（14px 带）；
- 返回 `{ kind: 'place'|'virtual'|'route', id }`；
- 两个 PlayStage 的 canvas 挂 `pointermove`，命中后查 `hoverCards`（App 用 `buildHoverCards` 建好，文案来自 `inspect.ts`）；
- `InspectPopover` 120ms 延迟、靠边翻转、`pointer-events:none`；录制时画布上只有胶囊与轨迹，卡片是 DOM，不进录制。

## 5. 测试

```text
npm run typecheck        9/9 全绿
npm test                 track-studio 548（+25）· 其余不变
npm run check:boundaries 通过
npm run build            3/3 全绿
```

新增：`orderTruth.test.ts`(5)、`photoImportFlow.test.ts`(7)、`htmlShare.test.ts`(9)、
`capsule.test.ts` 命中 4 条；`entryParity` 出口顺序改为五个。

## 6. 证据

见 `docs/stages/evidence/stage22r5-*` 与最终报告（未产出项如实标注）。

## 7. 诚实清单

| 项 | 状态 | 说明 |
| --- | --- | --- |
| HTML 离线浏览器验证（network=0 / console=0） | **未跑** | 需要 headless 打开 `file://` 并监听 Network 域；本轮预算优先给了根因修复与生成器 |
| 双入口三次加无坐标照片的实机截图 | **未跑** | 单测覆盖 `applyPhotoImport` 三次链路；实机截图需文件注入 |
| 高德静态快照 | 不做 | 只有 JS API Key |
| 真机触摸 / 真实 Key / 真实 PATCH / 移动端录制 | NOT RUN | 与上轮一致 |
| 旧 `CanvasEditor` / `PhotoTray` | 保留未挂载 | legacy |
