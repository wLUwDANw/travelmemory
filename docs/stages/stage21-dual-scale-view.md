# 阶段 21：双尺度视图与气泡合并

> 结论：**主功能完成**。前端 **1125 passed / 0 failed**（上轮 1095，+30），
> 后端 **651 collected / 0 failed**（50 skipped，数据库未连）。
> 同批做了三条真值补丁：README 交付阶段、迁移的 `postgis` 可选、自检口径。

## §1 为什么自动合并不能写回草稿

阶段 21 的核心不是"把站点合起来画"，而是**分清两件事**：

| | 谁决定 | 存在哪 |
| --- | --- | --- |
| 站点有几个、在哪、顺序、照片归谁 | 用户 | `EditableJourney.stops`（草稿 = 真相） |
| 这一屏画成钉子还是气泡 | 视图 | `ScopeView`（每次渲染现算，**不落盘**） |

自动合并写回草稿会有三个后果，每个都够严重：

1. **播放会走"气泡中心"**。气泡中心是成员坐标的平均值，很可能落在河中央或山脊上。
   而播放与导出读的是草稿，草稿一旦被改写，轨迹就再也回不到真实道路。
2. **调参等于改数据**。合并半径是个可以随时改的参数（今天 20km，明天可能 15km）。
   写回草稿意味着每改一次参数都要重算用户数据，而用户可能已经在那之后删过站、改过名。
3. **撤销栈会被"观察动作"塞满**。缩放、切视图是看，不是改；`Ctrl+Z` 应该退回到
   "上一次编辑"，不是"上一次我把视图切成宏观"。

所以：`clusterStops` / `classifyScope` 是纯函数，每次渲染从草稿现算；
只有 `mergeIntoCluster` / `splitCluster` / `markAsSingle` / `setScopeOverride` 写回草稿 ——
前者是**用户按了按钮**，后者是**用户选了视角**（也要进撤销栈，见 §5）。

## §2 两个尺度怎么判

`spanM` = 所有**有坐标**站点两两之间的最大球面距离（`haversine`，O(n²)，站点量级只有几十）。

```
有坐标站点 < 2 个           → micro，spanM = 0
viewScopeOverride 存在      → 直接用它（用户点过按钮就不再自动变）
spanM > spanThresholdM(2km) → macro
否则                        → micro
```

阈值取 2km 的理由：一天之内在同一座城市里跑，跨度通常几公里；一旦跨城，
逐站钉子会挤成一团、名字互相压字，合并才有意义。20km 的合并半径则是"同城/邻镇"的量级
（杭州到绍兴约 60km，合并就不合理了）。

`reason` 是给人看的一句话，直接画在画布顶部：

- `跨度 75.1 km，按宏观视图合并相近站点`
- `用户选择微观视图`
- `跨度 860 m，按微观视图逐站显示`

## §3 拆分为什么要写 `scopeHint: 'micro'`

这是本阶段最容易做错的一处。

拆分发生在宏观视图下。如果只清 `clusterId`，**下一帧的自动合并会按 20km 半径
立刻把它们合回去** —— 用户点了"拆开这一组"，看到的是"没反应"，会以为按钮坏了。

所以拆开要留下一个比自动规则更强的标记：`scopeHint: 'micro'`，含义是
"这一站，任何视图下都单独显示"。它与 `clusterId` 的关系：

- `clusterId`：**用户显式说"这几个算一组"** → 优先于一切；
- `scopeHint: 'micro'`：**用户显式说"这个别合"** → 只挡自动合并，不挡手动组。

自动组没有 `clusterId` 可清，所以拆自动组走 `markAsSingle`（只打标记）。
两条路都写同一个字段，行为才一致。

## §4 为什么气泡只是派生视图（以及对播放的承诺）

`ScopeView` 每次渲染现算，不进 `HistoryState`（除了"用户选了哪个尺度"这一个字段）。
因此：

- **播放不改**：`PlayStage` 仍然吃 `draftToTrailPhotos(draft)`，一站一点，
  气泡只活在编辑画布上。播放页一行代码没动。
- **导出不改**：`draftToBundle` 看不到 `ScopeView`，导出的还是逐站行程。
- **文字版不改**：列表仍然按天分组、一站一行，宏观下只多一个只读标签
  `并入：西湖（2 站）` —— **不减行**。编辑真相必须完整可见。

## §5 改动清单

| 文件 | 改了什么 |
| --- | --- |
| `apps/track-studio/src/core/viewScope.ts` | **新增**。`classifyScope` / `clusterStops` / `visibleItems` / `mergeIntoCluster` / `splitCluster` / `markAsSingle` / `setScopeOverride`，全部纯函数 |
| `apps/track-studio/src/core/editorModel.ts` | `ViewScope` 类型；`EditableJourney.viewScopeOverride?`；`EditableStop.clusterId?` / `scopeHint?`（都可选，旧数据不炸） |
| `apps/track-studio/src/editor/CanvasEditor.tsx` | 宏观把 `clusters + singles` 当可见项渲染；气泡 `.scope-bubble`（不可拖）；点气泡看"N 站 / M 张"并「拆开这一组」；连线按可见项；hint 用 `reason`；工具栏三按钮 |
| `apps/track-studio/src/editor/ListEditor.tsx` | 每行加只读「并入：X（N 站）」；工具栏三按钮 |
| `apps/track-studio/src/editor/editor.css` | `.scope-switch` / `.scope-bubble`（1.25 倍）/ `.scope-bubble-meta` / `.editor-cluster`；`focus-visible` 描边 |
| `apps/track-studio/src/theme-dark/App.tsx`、`theme-light/App.tsx` | 读 `draft.viewScopeOverride ?? 'auto'`；`onScopeChoiceChange` 走 `commit(setScopeOverride(...))` |
| `README.md` | 「当前交付到阶段 16」→「阶段 21」 |
| `backend/alembic/versions/0001_stage0_core.py` | `postgis` 改成"镜像里有才建"；`vector` / `pg_trgm` 仍必需 |
| `backend/app/db/checks.py` | `REQUIRED_EXTENSIONS` 去掉 postgis，新增 `OPTIONAL_EXTENSIONS` + `installed_optional_extensions()` |
| `backend/tests/test_document_service.py` | 断言只要求 `vector` / `pg_trgm`；postgis 变成可用性记录 |

**没有改**：`PROTOCOL_VERSION`（仍是 3）、桥消息、`module-contract`、`PlayStage`、
`packages/trail` 内核、语义标签生成物。

## §6 验证

| 命令 | 结果 |
| --- | --- |
| `npm run typecheck` | 9/9 工作区 |
| `npm test` | **1125 passed / 0 failed**（上轮 1095，+30） |
| `node tools/check-import-boundaries.mjs` | 9 个工作区通过 |
| `npm run build` | 3 份产物成功 |
| `backend pytest` | **651 collected：601 passed / 50 skipped / 0 failed** |
| `backend ruff check .` / `mypy app` | All checks passed / 119 files no issues |

新增 30 条用例的来源：

- `core/viewScope.test.ts`（新文件）**20 条**：判定 6、派生视图 6、写回 8；
- `editor/CanvasEditor.test.tsx` **+6**：气泡/微观/拆开/尺度按钮×2/reason；
- `editor/ListEditor.test.tsx` **+4**：合并标签×2、尺度按钮×2。

两个既有测试文件因为**自动判定变成宏观**而显式固定成微观
（`CanvasEditor.test.tsx` 的 `baseDraft`、`theme-dark/editorSync.test.tsx` 的夹具）——
它们测的是"逐站钉子 / 两版同步"，不是双尺度。这是行为变化，不是测试妥协。

## §7 证据

`docs/stages/evidence/`

| 文件 | 内容 |
| --- | --- |
| `stage21-macro-bubbles.png` | 自动判宏观：**1 个气泡**（西湖 2 站 / 2 张）+ **1 个单站**（乌镇），hint 写「跨度 75.1 km」 |
| `stage21-micro-stops.png` | 点「微观」后：**3 个单站钉子** |
| `stage21-split-after.png` | 点气泡 → 「拆开这一组」→ **3 个单站**，且回到自动视图也不再合并 |
| `stage21-view-scope.json` | 三次状态的气泡数 / 单站数 / hint / 激活的尺度按钮，`pass: true` |

生成方式：headless Edge + CDP，走深色独立版的 DEV 钩子 `window.__tmEditor.loadDraft`
注入三站草稿（西湖 ↔ 灵隐寺约 13km，乌镇在 60km 外），再真实点击按钮切尺度、拆气泡。
缩略图是脚本用 canvas 画的合成图（渐变 + 湖/寺/镇），**不是真实照片**。

## §8 诚实清单

| 项 | 状态 | 说明 |
| --- | --- | --- |
| 真实照片 / 主应用全链路 | **未验证** | 本机后端未启动，照片库为空；证据用的是注入草稿 |
| 真机触摸（拖动、点气泡） | **仍 NOT RUN** | 只验了鼠标路径与 CDP 派发的 pointer 事件 |
| 浅色嵌入版的双尺度截图 | **未生成** | 只截了深色独立版；浅色走同一套 `src/editor/` 组件（`tone="light"`），DOM 结构相同 |
| 手动合并入口（`mergeIntoCluster`） | **仅有单测** | 画布上只做了「拆开」，没做"多选 → 合并"的 UI（任务书未要求，多选交互需要新的选择模型） |
| `postgis` 迁移在真 CI 上跑通 | **未验证** | 本机无 Docker/Postgres；改动只保证"没有该扩展时迁移不报错"，需要在 CI 的 pgvector 镜像上首跑确认 |
| 自动合并的边界情况 | **部分覆盖** | 单测覆盖 2/3 点与 20km 内外；**没做**"链式合并"（A-B 近、B-C 近、A-C 远）的显式用例，实现上并查集会合并，但没钉测试 |

## §9 与阶段 18/19/20 的关系

- **阶段 18** 给了编辑器与草稿模型（`editorModel` / `editorHistory`）；
  本阶段只是在它上面加"派生视图"，没有动状态机与撤销栈结构。
- **阶段 19** 的导回照片时间、地图计数文案与这里无关；`taken_at` 语义不变。
- **阶段 20** 把编辑器收成 `src/editor/` 一份、两套主题共用；
  本阶段的箭头就是从这里接下去的：**一份组件，两套配色，三层视图**（微观 / 宏观 / 播放）。
- 协议仍是 3：`clusterId` / `scopeHint` / `viewScopeOverride` **不进桥消息**，
  它们是编辑器内部字段，旧 journey 包与旧注入载荷缺这些字段都能正常工作。
