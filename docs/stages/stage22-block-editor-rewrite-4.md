# 阶段 22 重构版 4.0：顺序真相、胶囊比例与入口收敛

> 仍属阶段 22，小版本名「重构版 4.0」。基线 `a43c05a` + `ec21b72`。
> **本文取代 `stage22-block-editor-rewrite-3.md`**；3.0 / 2.0 / 1.0 与旧 22 系列归档。

## 0. 一句话

修四个用户看得见的问题：虚拟点被日期排到照片之后、胶囊比例不一致且裁边、
效果图里出现文字、入口两套按钮；并给"会丢草稿"的动作补二次确认。

## 1. 顺序真相：数组顺序优先（§2）

- 新增 `normalizeInPlaceOrder(draft)`：只重排 `order`（= 数组下标）与清理失效封面，**绝不 sort**。
- `blocks/model.ts` 的全部写操作（插入 / 追加 / 加照片 / 补坐标 / 上下移 / 删除）改用它。
- `moveBlockToIndex` 不再"位置决定日期"：只做数组 splice，`date` 原样保留（只做展示）。
- `trailPhotoReportInOrder` / `draftToTrailPhotosInOrder`：按数组顺序产出轨迹点；
  两个入口都改调它（旧的 `trailPhotoReport` 仍按日期排序，只留给文字版/画布版）。

回归测试：`[地点A(旧), 虚拟V, 地点B(新)]` 顺序不变；虚拟点首/中/尾段数 = 点数 − 1；
↑↓ 之后 `projectBlocks` 与轨迹点都按新顺序。

## 2. 入口收敛（§3）

- 空态与 dock 都只有 **`＋照片` / `＋虚拟点`**；删除 `＋新地点`、`data-action="add-place"`、
  `handleAddPlace` 与旧文案。
- 块内「加照片」保留（只挂到这一块，不新建/删除块）。
- 加照片后若新块**没有坐标**：自动开一次 `CoordsPicker`（`autoLocateStopId` 单次消费），
  标题「给「第 N 个地点」补坐标」；有 EXIF 不弹；批量只弹第一个无坐标块。
- 「补坐标 / 选点」按钮继续保留。

## 3. 胶囊比例（§4）

- `photoCapsuleRectForImage(image, scale, anchor)`：目标高 40·scale，宽按原图比例，
  夹在 [32, 96]·scale（超限等比缩高），比例未知回退 4:3。
- `drawPhotoCapsuleInRect` 的图片绘制从 `cover` 改 **`contain`**（空白留深色底，不裁边）。
- 旧观感恢复：细描边 `#38bdf8` + `shadowBlur 5` 微发光；虚拟胶囊仍是照片的 1/2。
- 效果图渲染时按解码后的图片重算矩形（`thumb.dx/dy` 避让 + 边界夹取），尾巴尖仍指回站点。

## 4. 效果图禁止文字（§5）

`renderJourneyImage` 删除全部 `fillText`：不画标题、副标题、站名。
面板 UI（标题/按钮/toast/hover 卡）不受影响。测试断言 `text:` 调用数为 0。

## 5. 二次确认（§7）

- `blocks/dirtyGuard.ts`：`serializeDraft`（只比业务字段）+ `isDraftDirty` + 统一文案。
- `blocks/ConfirmDialog.tsx`：标题「离开后当前草稿会丢失」，按钮「取消 / 仍然离开」。
- 两个 App 的 `confirmDestructive(action)`：清空、切换来源、根层返回/关闭都走它；
  预览/演示返回、开大图、取消选点**不拦**。导出成功后 `markSaved()` 重置快照。

## 6. 测试

```text
npm run typecheck        9/9
npm test                 track-studio 523 / frontend 468 / trailshare 174 + 202 = 1367
npm run check:boundaries 通过
npm run build            3/3
backend pytest           601 / 50（未改后端）
```

新增：`dirtyGuard.test.ts`(8，含顺序回归)、`capsule.test.ts` 比例 6 条、
`imageExport.test.ts` 文字为 0、入口断言改为 `add-photos/add-virtual` 且 `add-place` 不存在。

## 7. 证据

`docs/stages/evidence/stage22r4-*`（CDP + headless Edge，真实 dev server）：

| 文件 | 证明什么 |
| --- | --- |
| `stage22r4-order-virtual-first.png` | 虚拟点「家」作为**起点**，仍在第一位（`order: [v1,s1,s2,v2]`） |
| `stage22r4-order-virtual-middle.png` | ↓ 一次后变成 `[s1,v1,s2,v2]`：数组顺序就是真相，虚拟点没被日期甩到末尾 |
| `stage22r4-order-virtual-last.png` | 再 ↓ 一次，虚拟点到末尾仍连最后一段 |
| `stage22r4-add-photo-buttons.png` | 入口只有 `＋照片` / `＋虚拟点`：`add-place` 计数 0 |
| `stage22r4-still-no-text-1280.png` / `-390x844.png` | 效果图无文字、无裁切（横图/竖图胶囊都完整） |
| `stage22r4-lightbox-ratio.png` | 大图按原始比例，不裁边 |
| `stage22r4-dirty-confirm.png` | 清空时弹「离开后当前草稿会丢失」；取消后 4 个块仍在 |
| `stage22r4-checks.json` | 上面各项的机器可读值 |

## 8. 诚实清单

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 演示台 canvas hover | **未做** | `capsuleHitBox`/`hitCapsule`/`InspectPopover` 就绪，缺 canvas 指针接线；本轮预算优先给顺序/比例/入口/确认 |
| 高德静态快照 | 不做 | 只有 JS API Key |
| 真机触摸 / 真实 Key / 真实 PATCH / 移动端录制 | NOT RUN | 与上轮一致 |
| `stage22r4-*` 全 14 张 | 8 张产出 | 未产出：`auto-coords`（需真实文件导入）、`capsule-wide/tall` 单独截图（已含在效果图两张里）、`demo-capsule-follow/panorama`、`demo-hover`（hover 未做）。不补假图 |
