# 阶段 22 重构版 3.0：托盘退役、加照片修复与胶囊统一

> 仍属阶段 22，小版本名「重构版 3.0」。基线 `d912e01` + `ac94034`（推送 502 是网络侧问题）。
> **本文取代 `stage22-block-editor-rewrite-2.md`**；2.0 / 1.0 与旧 22 系列全部归档。

## 0. 一句话

删掉左侧常驻照片托盘（改成积木缩略图点开大图）；修掉「加照片把前面的地点/虚拟点吞掉」的
状态 bug；让效果图与演示/视频都画**同一套胶囊**，而不是裸贴照片或一条光秃秃的线。

## 1. 反馈 → 根因 → 处理

| 反馈 | 根因 | 处理 |
| --- | --- | --- |
| 左边托盘很丑 | 两个 App 仍 import `PhotoTray`、导入后 `pushFrame('photo-tray')` | 托盘整体退役；新增 `PhotoLightbox`（查看器，不是选择器） |
| 加照片后前面两块没了 | `blocks/model.ts` 旧实现末尾 `.filter(stop => stop.photos.length > 0 \|\| stop.id === stopId)`，把所有 0 照片的站（虚拟点恒 0）删掉 | 删掉 filter；新增 `appendPhotoBlocks`；删站只走显式 `removeBlock` |
| 两个入口语义混乱 | 空态同时给「＋地点」「加照片」，导入后又强拉托盘 | 空态只留「加照片」「加新地点」，写清语义；导入不再拉抽屉 |
| 效果图裸贴照片 | `renderJourneyImage` 直接 `drawImage` + `strokeRect` | 改用 `drawPhotoCapsuleInRect` / `drawVirtualCapsule` |
| 视频只有一条线 | 深色舞台 `anchors = EMPTY_ANCHORS`；浅色只画圆点 | 两版舞台都调 `drawSceneCapsules`，位置每帧从 `proj` 现算 |

## 2. 托盘退役

删除：`PhotoTray` / `trayPhotos` 引用、`onOpenPhotoTray` / `pendingPhotoCount` /
`locatePhotoId` / `onLocateHandled` / `onSelectPhoto` / `highlightedPhotoId`、
导入后的 `pushFrame('photo-tray')`、`drawerSlot` 里的托盘抽屉、顶栏的"N 张待定位"。

新增 `PhotoLightbox`：点积木卡上的缩略图 → 大图（原图 dataURL），`←/→` 切换本组照片、
`Esc` / 关闭退出、移动端左右滑动。**不提供补坐标/设封面/删除**——那些在积木卡上。

导入 toast 改为「已把 N 张照片加到积木里」。

## 3. 加照片 / 加新地点

| 按钮 | 行为 |
| --- | --- |
| `加照片` | 选文件 → `appendPhotoBlocks` 生成**一个新的地点块**追加末尾（不合并已有块），给新块开小窗 |
| `加新地点` | 生成空地点块（「第 N 个地点」）追加末尾，立刻开小窗 |
| 块内「加照片」 | `addPhotosToBlock`：只把选中照片移到**这一块**，不新建/不删除任何块 |

`appendPhotoBlocks` 的日期取 `max(最后一块日期, 照片日期)`，`order` 顺延 ——
否则 `normalize()` 按 (date, order) 会把"追加到末尾"的新块排回前面（有测试）。

## 4. 胶囊统一（`blocks/capsule.ts`）

```ts
CAPSULE_METRICS = {
  photo:   { w: 52, h: 40, tail: 8, radius: 10 },
  virtual: { w: 26, h: 20, tail: 4, radius: 5 },   // 严格 1/2 边长
}
capsuleHitBox(x, y, kind, scale)   // 含尾巴，尖顶 = 站点坐标
hitCapsule(point, anchor, kind)    // 演示 hover 用
drawPhotoCapsule / drawPhotoCapsuleInRect
drawVirtualCapsule / drawVirtualCapsuleOf
drawSceneCapsules(ctx, scene, proj, {ids, images, meta})
```

- 圆角矩形 + 下方尖角，**尖顶精确落在站点坐标**；导出避让时本体平移、尾巴尖仍指回原坐标。
- 虚拟点用 `blocks/icons.ts` 同一份 `paths`（`Path2D`），半尺寸、无文字。
- DOM 侧 `Capsule` 与 canvas 侧共用同一份 `CAPSULE_METRICS`（单测锁 1/2 比例）。

落地点：
- **效果图**：`ExportThumb` 增 `stopId / tailX / tailY`，渲染改胶囊；虚拟点画虚拟胶囊；
  缩略图上下都夹、尾巴也算进可见范围（测试断言不越界）。
- **演示 / 视频**：深色与浅色舞台都在 `renderer.draw` / `drawLightFrame` 之后调
  `drawSceneCapsules`；`capsuleMeta` 由 App 从草稿推导（虚拟点 `virtual:<id>` 也在其中）。
  位置每帧从 `proj` 现算，所以跟随/全景下胶囊都贴地图走。

## 5. 测试

```text
npm run typecheck        9/9 全绿
npm test                 track-studio 509 / frontend 468 / trailshare 174
                         + 六个共享包 202  =  1353 passed / 0 failed
npm run check:boundaries 通过
npm run build            3/3 全绿
backend pytest           601 / 50（未改后端，沿用）
```

新增：`capsule.test.ts`(6)、`model.test.ts` 的吞块回归(6)、`imageExport.test.ts` 胶囊(+2)、
`App.test.tsx` 的"托盘已退役"两条、`entryParity` 的无托盘断言。

## 6. 证据

`docs/stages/evidence/stage22r3-*`，CDP + headless Edge 在真实 dev server 上采集：

| 文件 | 证明什么 |
| --- | --- |
| `stage22r3-no-tray.png` | 积木页没有左侧托盘（`tray/action/drawer` 三个计数都是 0） |
| `stage22r3-lightbox.png` | 点积木缩略图开大图（`.lightbox-image` 存在），Esc/× 可关 |
| `stage22r3-still-capsules.png` | 效果图：照片胶囊（圆角 + 尾巴 + 小锚点）与半尺寸「家」图标胶囊 |
| `stage22r3-demo-capsules-follow.png` | 跟随模式：胶囊贴着地图走，缩略图是演示渐变 |
| `stage22r3-demo-capsules-panorama.png` | 全景模式：整条轨迹装下，胶囊随缩放变小、位置不动 |
| `stage22r3-checks.json` | `{tray:0/0/0, lightbox:true, demo:{follow:true,panorama:true}}` |

**没有产出**（不补假图）：
- `stage22r3-add-photos-keeps-virtual.png` / `-append.png`：需要真实文件选择器与一次导入，
  headless 下要额外注入 `DOM.setFileInputFiles`；本轮改用**单测**覆盖（`model.test.ts` 的
  吞块回归 6 条），文档如实标注。
- `stage22r3-demo-hover.png`：演示台 hover 未做（见 §7）。
- `stage22r3-video-frame.png`：录制需真实 MediaRecorder 与完整播完一轮；本轮只验证
  "胶囊画在同一张 canvas 上"（`drawSceneCapsules` 在 `drawLightFrame`/`renderer.draw` 之后）。

## 7. 诚实清单

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 演示台 canvas hover 卡 | **未做** | `capsuleHitBox` / `hitCapsule` 与 `InspectPopover` 都已就绪，缺的是把 canvas 指针事件接到命中表上；本轮预算优先给了胶囊绘制 |
| 高德静态快照 | **不做**（按 §6） | 只有 JS API Key，继续本地省界 |
| 录制层矢量底图 | 沿用现状 | 本版只保证胶囊进录制（录的就是这张 canvas） |
| 真机触摸 / 真实 Key / 真实 PATCH / 移动端录制 | **NOT RUN** | 与上轮一致 |
| `PhotoTray.tsx` / 托盘样式 | **保留未挂载** | 标 legacy，不再被任何入口引用 |

## 8. 与旧版本关系

- 22 / 22.1 / 22.2 / 22.3：地图工作台，归档。
- 重构版 1.0：积木语法，归档。
- 重构版 2.0：拖动退役、虚拟点上轨迹、小窗轮廓、效果图不裁切、双相机模式，归档；
  本版在其上做"托盘退役 + 吞块修复 + 胶囊统一"。
