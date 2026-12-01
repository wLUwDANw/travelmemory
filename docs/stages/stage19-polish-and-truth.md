# 阶段 19 交付报告（收口与真相：验证区 / 计数 / 导回时间）

> 结论：**四个批次全部完成**，本轮同时清掉阶段 16/17/18 的欠账。
> 前端 **1075 passed / 0 failed**（9 工作区），后端 **651 collected / 0 failed**（601 passed / 50 skipped，数据库未连）。
> 阶段 19 没有新功能面：它把三处「看起来能用、其实没说清」的地方收了口 —— 验证区两个入口、地图计数口径、导回照片的时间与缩略图。
> CI 远端首跑仍是组长操作，索引状态按事实写 `未验证`。

---

## §1 一句话范围

| 编号 | 内容 | 状态 |
| --- | --- | --- |
| P19-1 | 信物验证区 UI 收口（复用导入区结论，去掉第二个选文件入口） | **已验证** |
| P19-2 | 地图计数文案（`N 个位置，含 M 个模糊圈`） | **已验证** |
| P19-3 | 导回照片写拍摄时间（跨后端，风险最高） | **已验证（本机）**，路由集成用例因无库 skip |
| P19-4 | 语义标签缺失：只核对与标注，不改算法 | **已关闭（判断不改）** |
| P16-1 | C 成员交付说明归档 | **已验证** |
| P17-1/2 | harness 升协议 2；分享侧过期注释 | **已验证** |
| P18-1 | 导回写缩略图缓存 | **已验证** |
| P18-2/3 | 带缩略图 + 省界的 PNG；真实 WebM 落盘 | **已验证** |

---

## §2 P19-1 验证区不再摆第二个入口

### 问题

`SharePage` 的导入区解包后把结论传给 `VerifyCard`（`externalResult`），但卡片自己还留着一个
「选择文件并验证」按钮和拖拽区。于是同一屏上有**两个入口、两份可能不一致的结论**。

更隐蔽的一条：`result = local ?? externalResult` —— 只要用户手动验过一次，之后再从导入区
换文件，卡片仍显示**上一次**的结论。

### 改法

- 导入区有结论时（`usingExternal`），隐藏拖拽区与按钮，改显示「已使用导入区解出的信物」。
- `useEffect` 监听 `externalResult`：导入区换了文件就把 `local` 清空，结论跟着新文件走。
- 没有 `externalResult` 时保留手动选文件能力（页面刚打开、或清空了导入区）。

### 测试

`VerifyCard.test.ts` +2：导入区有结论时 `input[type=file]` 为 `null`；先手动验一个伪造文件（出现
「不要接受这个信物」）再 rerender 一个正常信物，结论切换为新发送者且旧结论消失。

---

## §3 P19-2 地图计数文案

`layers.ts` 新增纯函数：

```ts
countFuzzyCircles(items) // kind === 'circle' && radius > 0
```

`MapPage` 的徽标从「可见 N 个点」改为「**N 个位置**（含 M 个模糊圈）」，`M > 0` 才追加后半句。

**口径没有变**：模糊点走 `Circle`、不画 `Marker`，所以位置数一直是 `items.length`；
以前的问题只是文案把「位置」说成了「点」，让用户以为模糊圈不算位置。

测试 +3：模糊点计数、无模糊点、被图层开关藏起来的不计。

---

## §4 P19-3 导回照片的拍摄时间（跨后端）

### 4.1 链路

```
journey 包 photos[].takenAt（ISO）
  → 后端 PATCH /api/v1/photos/{id}/time
      → 推导两列：taken_at（UTC 时刻）/ taken_at_local（当地墙钟）
  → 前端导回时在**挂行程之前**调用（trip_item.taken_at 是挂载那一刻的快照）
```

### 4.2 后端

| 文件 | 改动 |
| --- | --- |
| `app/schemas/trip.py` | 新增 `PhotoTimeUpdate`（只收 `taken_at: datetime`） |
| `app/services/photo_library.py` | 新增 `update_photo_time()`：带时区 → `taken_at` 换算 UTC、`taken_at_local` 保留输入墙钟；不带时区 → 两者同值（与 `photo_import` 的退化策略一致） |
| `app/api/v1/photos.py` | `PATCH /photos/{id}/time`，沿用 `/location` 的 `dict` + `model_validate`（422 说人话）、畸形 UUID → 404、`ensure_flag("photo_import")` |

**为什么不让客户端同时传两个时间**：两者必须自洽。让客户端各填一个，就能造出
「UTC 是 01:00、墙钟是 03:00」这种无法解释的组合，而按天聚合只认 `taken_at_local`。

### 4.3 前端

- `services/api/photos.ts`：`patchPhotoTime(photoId, takenAt)`。
- `journey-import/journeyToTrip.ts`：`JourneyImportDeps` 加 `patchPhotoTime`；
  每张成功入库的照片若包里带 `takenAt`，在挂行程**之前**写回（失败 best-effort，不阻塞导回）。
- `packages/journey-transfer` **不需要改**：`JourneyPhoto.takenAt` 从阶段 15 起就在线格式里，
  只是当年没有写入接口。

### 4.4 测试

| 层 | 用例 |
| --- | --- |
| 后端（无库） | `tests/test_photo_time.py` 6 条：带 +08:00 的换算、无时区退化、非本人返回 None、照片不存在、schema 接受/拒绝 |
| 后端（有库） | `test_api_photos.py` +2：写回后 `taken_at` 是 01:30Z 而 `taken_at_local` 是 09:30；垃圾时间 422、未知 id 404（**本机无库 → skip**） |
| 前端 | `journeyToTrip.test.ts` +2：按 photo id 写回且发生在 assign 之前；写失败不阻塞 |
| 前端 | `photos.test.ts` +2：URL/方法/body 只有 `taken_at`；404 折成中文错误 |

### 4.5 仍然受限的地方（诚实写）

- 包里的 `takenAt` 是**发送方的 UTC 时刻**，不带原时区。接收方只能把墙钟退化为 UTC 墙钟
  （`taken_at_local = taken_at` 的 naive 形式）。跨时区分享时，按天分组可能差一天 ——
  这是**线格式的信息缺口**，不是本次能补的；要补得让 `journey-2026.x` 带偏移量。
- 后端两条路由集成用例在本机因数据库未连接自动 skip；CI 起 Postgres 后会真跑。

---

## §5 P19-4 语义标签缺失：核对结论

核对结果（**不改代码**）：

- `SharePage.withNormalizedTags()` 会把缺失/非法标签折成 `FALLBACK_SEMANTIC_TAG`，
  两个来源（手选行程 / 演示）走同一套保底。
- `RecipientCard.missingTagNotice` 在**打包前**就把「有 N 个地点缺标签」显示出来，
  并且 `postWarnings` 里也会带一条；不是等包生成完才说。
- 因此「6 个地点缺标签」属于**数据分类待补**，前端已有前置提示与默认标签兜底，
  不是协议或算法缺陷。`sem-2026.2` 生成物本轮未动。

**判断**：不改。要改的是分类数据（给这些地点补标签），不是代码；补数据需要重跑分类任务，
属于数据运营，不在本阶段范围。

---

## §6 本轮同时补做的 16/17/18

| 项 | 内容 | 证据 |
| --- | --- | --- |
| P16-1 | C 成员说明归档到 `docs/contributions/member-c-map-boundaries.md`，原文照存 + 基线快照注记 | 文件本身 |
| P17-1 | `embed-harness.html` 升协议 2、身份两键；CDP 正负双向验证 | `evidence/stage17-harness.json`：正常 init 注入成功，补发 `protocol: 1` 收到 `协议版本不匹配（期望 2，收到 1）` |
| P17-2 | 分享小应用 `identity.ts` 注释纠错（代码早已读 `ed25519Priv`） | 只改注释 |
| P18-1 | 导回写缩略图缓存（`JourneyImportDeps.thumbs`） | `journeyToTrip.test.ts` +2 |
| P18-2 | 带 3 张缩略图 + 省界的 PNG | `evidence/stage18-journey-with-thumbs.png`、`stage18-png-with-thumbs.json`（thumbs=3, outline=true, 1600×1000, 87,663 字节） |
| P18-3 | 真实 WebM 落盘 | `evidence/stage18-video.webm`（29,682 字节，VP9，EBML 头合法）、`stage18-webm.json` |

### 证据索引（`docs/stages/evidence/`）

| 文件 | 说明 |
| --- | --- |
| `stage17-harness.json` | harness 握手：正常注入 + 旧版本拒绝 |
| `stage18-network.json` / `stage18-network-trailshare.json` | 两个入口各 0 条外部请求 |
| `stage18-offline.json` | SW 接管 + 断网 reload 后应用壳仍在 |
| `stage18-journey.png` | 第一版导览图（无缩略图/无省界，保留作轨迹） |
| `stage18-journey-with-thumbs.png` + `stage18-png-with-thumbs.json` | 补做后的导览图（缩略图 + 省界） |
| `stage18-drag.json` | 画布拖动：坐标变更、撤销栈 +1、列表同步 |
| `stage18-video.webm` + `stage18-webm.json` | 真实录制的 VP9 WebM |

### 三个 ISSUE 的台账结论

| 编号 | 结论 |
| --- | --- |
| ISSUE-A-01 地理模糊 404 | **配置未开，不是路径错**。`test_degradation.py` 把「关闭时 404」当守护项，`privacy` 出厂默认 False。不改代码换 200；是否在演示环境开启由组长决定 |
| ISSUE-A-02 标签缺失 | 前端已有 `missingTagNotice` 前置提示 + 默认标签兜底；属数据分类（见 §5），不改算法 |
| ISSUE-A-04 地图计数 | 口径正确（模糊圈不画 Marker），只是文案把「位置」说成「点」；已在 P19-2 改文案 |

---

## §7 不在本轮执行：CI 远端首跑（组长操作）

Agent 不推送。推送后需要盯四个维度：

| 维度 | 预期检查项 |
| --- | --- |
| 静态检查 | `ruff`、`mypy app`、`tsc --noEmit`（9 工作区） |
| 后端 | Postgres 服务 + `alembic upgrade head` + `pytest`（**本机 skip 的 50 条会真跑**，含 P19-3 的两条路由用例） |
| 前端 | `npm test`（1075 条）+ `npm run build`（三份产物） |
| 文档 | `python tools/check_stage_index.py`、`python tools/gen_semantic_tags.py --check`、`npm run check:boundaries` |

推送命令（组长执行）：

```bash
git add -A
git commit -m "阶段 19：收口与真相（验证区 / 计数 / 导回时间 + 16/17/18 回填）"
git push
```

状态：**未验证（组长推送）**。

---

## §8 未验证 / 仍受限

| 项 | 状态 | 原因 |
| --- | --- | --- |
| CI 首跑 | 未验证 | 组长操作，见 §7 |
| 导回真实照片的全链路 | **NOT RUN** | 需要真实相册里的照片与后端；本机只验了单元/契约层 |
| 触摸拖动 | NOT RUN | 只验了 CDP 鼠标路径 |
| 无地图 Key 回退 | NOT RUN（沿用旧截图） | 本轮未重复切配置 |
| 后端 50 条 skipped | 环境限制 | 数据库未连接；CI 会真跑 |
| 跨时区按天分组 | 已知信息缺口 | 线格式不带原时区，见 §4.5 |

---

## §9 验收命令与结果（2026-11-29 本机）

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 9/9 工作区 |
| `npm test` | **1075 passed / 0 failed** |
| 后端 `pytest` | **651 collected：601 passed / 50 skipped / 0 failed** |
| `npm run check:boundaries` | 守卫自测 6 条 + 9 工作区通过 |
| `python tools/check_stage_index.py` | 阶段索引一致（本报告加入后 22 份） |
| `python tools/gen_semantic_tags.py --check` | `sem-2026.2` 一致 |
| `npm run build` | 三份产物成功 |

浏览器证据：`--task=harness` / `--task=png-thumbs` / `--task=webm` 三项均 `pass: true`，输出见 §6。

---

## §10 时间线

| 时间 | 动作 | 结果 |
| --- | --- | --- |
| 23:50 | P17-1：harness 升协议 2 + 两键身份 + QA 断言 | 工作区测试通过 |
| 23:55 | P17-2：分享侧身份注释纠错 | 只改注释 |
| 00:00 | P18-1：导回写缩略图缓存 + 2 条测试 | put 被调用、缓存可命中 |
| 00:05 | P19-1：验证区复用导入结论 + 2 条测试 | 9 passed |
| 00:12 | P19-2：`countFuzzyCircles` + 文案 + 3 条测试 | 18 passed |
| 00:20 | P19-3：schema / service / route / 前端 / 6 条契约测试 | 后端 lint+mypy 绿 |
| 00:26 | P19-3：导回与 API 客户端测试 | 62 passed |
| 00:30 | P18-2：带缩略图 + 省界的 PNG 任务 | thumbs=3, outline=true |
| 00:33 | P18-3：真实 WebM 落盘（修 base64 前缀正则） | 29,682 字节 |
| 00:38 | P16-1：归档 C 成员说明 | 原文照存 |
| 00:45 | 全量前后端 + 文档回填 | 1075 / 651 |

---

## §11 复盘：这一阶段学到的一件事

**「已实现」和「已说清」是两件事。**

P19-1 的两个入口、P19-2 的「点 vs 位置」、P19-3 的「时间写不进去」，都不是缺功能：
- 验证区本来就能验，只是同时存在两个入口，用户不知道该信哪个；
- 地图本来就数对了，只是文案把「位置」说成了「点」；
- 导回本来能导入照片，只是没写时间和缩略图，于是列表显示占位图、时间显示未知。

**功能正确不等于行为可解释。** 收口阶段的价值，就是把「用户看到的东西」和
「代码实际做的事」对齐 —— 而不是再加一个功能。
