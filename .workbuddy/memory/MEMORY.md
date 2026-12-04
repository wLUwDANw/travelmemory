# TravelMemory 项目长期约定

## 环境

- 虚拟环境 `F:/project/travelmemory/.venv`，一切用 `.venv/Scripts/python.exe`
  （Windows 下必须 `python -m pytest` 才把 cwd 加进 sys.path）
- PostgreSQL 在线（2026-10-23 复核）；真实库用例会自动 skip，另留 `--offline` / `--demo` 路径
- lint：`python -m ruff check .` + `python -m mypy app`；前端 `npm run typecheck` / `make guards`

## 红线（PROJECT.md §二）

1. 原图永不上云；坐标 WGS84 存储 / GCJ-02 展示，字段带 `coord_system`
2. 事实性回答**引用率 100%，无证据必须拒答**
3. 依赖单向 `agent → nodes → tools → services → models`。被 agent 与 services 共用的东西
   放 `app/schemas/` 或 `app/utils/`，**不能放 `app/agent/`**（否则反向依赖）
4. 只有 `core/config.py` / `core/feature_flags.py` 能读环境变量
5. 阶段串行；扩展模块走 feature flag 且默认全关
6. 改 prompt 必须同步 `PROMPT_VERSION`
7. 信物私钥只在用户设备本地生成，绝不上传

## 阶段进度

| 阶段 | 状态 | 备注 |
| --- | --- | --- |
| 0–5 | ✅ | 迁移 0001–0007；5 已封板 |
| 6 地图相册/跨端/隐私分享 | ✅ | 真机待人工 |
| 7 语义抽象/群体推荐/可验证断言 | ✅ | `b970dad` |
| 8 多 Agent 审计 | ⛔ 已关闭 | 提案，非产品路径 |
| 9 轨迹回放 | ✅ | |
| 10–15 双入口/双主题/分享链路 | ✅ | 多项待人工 |
| 16 门禁与真相 | ✅ | 迁移 0009（删 `photo.thumb_url`） |
| 17 契约与加载器收口 | ✅ | |
| 18 双模式编辑 + 导览图 | ✅ | |
| 19 收口与真相 | ✅ | |
| 20 嵌入版与独立版收口 | ✅ | 编辑器单份 `src/editor/` |
| 21 双尺度视图 | ✅ | `core/viewScope.ts` 纯函数 |
| 22 地图工作台 | ✅ | 架构 B；浮层原语 `ui/floating/` |
| 22.1 补正（地图交互/照片钉子/入口一致） | ✅ 本机验证（真机触摸/真实照片待人工） | 协议 4 |
| 22.2 补正（右键编辑/自动连线/多选成组） | ✅ 本机验证（真机长按/真实照片待人工） | 协议仍 4 |

## 阶段 22.2 要点（右键与连线）

- **左键看、右键改**：五处右键（空白/照片钉/组气泡/线段/托盘/列表）共用 `editor/ContextMenu.tsx`；
  窄屏（<=560px）自动变**底部面板**（Android 长按落点会被手指挡住）
- 地图钉与组气泡**没有顺序项**；顺序只在托盘与文字版（用户明确要求）
- 线段：`data-testid="route-leg"` + `data-from-id/to-id/transport`，18px 透明命中区；
  线段由草稿实时派生，顺序一变端点就变（不缓存像素）
- 多选成组：>=2 张才能合并；组封面存 `clusterCoverPhotoIds`；
  自动气泡设封面会先落成手动组（`setClusterCover`）
- `moveStopToIndex` **位置决定日期**（否则 normalize 按 date 排回去）；
  `moveStop` 必须把原始 draft 传下去，否则"没变化"返回副本、`===` 判定失效
- `clearDraft` 只清草稿；清空 = 二次确认 + 一次历史
- `tilesMap.toWgs84View` 是唯一的视图口径转换（之前漏转，只在嵌入版偏 500m）
- 坑：同一 root 重新 `render` 不会重跑 `useState` 初始化，换夹具要 unmount 再 createRoot

## 阶段 22.1 要点（补正包）

- **嵌入=高德 / 独立=格网**，仍架构 B（iframe 内持有地图，不共用父地图）。
  坐标转换只许在 `map/` 适配层做：显示 `wgs84→gcj02`，写回 `gcj02→wgs84`；独立入口不转换
- 地图每次 `view-change`（含拖动过程中）都要重投影；**不许缓存屏幕坐标**
- **左键永不新增站点**（只选中/平移）；右键（移动端长按）弹菜单才写草稿；补坐标态是唯一例外
- 独立入口默认空白地图（`source=null`），不加载演示；选来源后 `fitStops`
- 演示照片打 `sourceKind:'demo'` + `hiddenInLibrary:true`，**不能进用户照片库**
- 照片钉子 = 圆角矩形缩略图 + 下方尖角指向真实坐标；默认不显示文件名（只 hover/aria/inspector）
- 钉子可拖（>5px 才算拖），松手提交一次历史；合并气泡仍不可拖
- 交互逻辑抽 `editor/useWorkbenchInteractions.ts` + `workbenchCommands.ts`，两个 App 只喂差异
- 去掉格网中心十字（`gridMap` 的 crosshair）

## 阶段 22 要点（地图工作台）

- `navigation/workspaceNav.ts`：显式栈；`back`(pop) / `close`(dropLayer 或 requestClose) / `reset` 分开；
  输入文字存 `textDrafts`（组件 state 必丢）
- 浮层原语 `ui/floating/`：Chip / Panel / Drawer / ActionDock / ChipTab
- 打开即画布；演示是**数据源**（`demoToDraft`）不是页面
- `map/editorMap.ts` 是地图策略唯一决策点（编辑 / 播放 / 补坐标都走它）
- 坑：`.studio-embed-body` 重复定义把 iframe 压成内容高度；枚举值别写厂商名
  （`theme-dark` 零网络守卫扫 `src/map`）；`scrollIntoView` 在 jsdom 不存在；
  两层抽屉窄屏要收窄（380→292），ListEditor 抽屉里改 flex 换行

## 阶段 21 要点（双尺度）

- 气泡是**派生视图**，绝不写回草稿（写回会让播放走"气泡中心"）
- `spanM` 两两最大 haversine，>2km → macro；合并半径 20km 并查集；手动组优先
- 拆分必须写 `scopeHint:'micro'`，否则下一帧又合回去；拆自动组用 `markAsSingle`
- `visibleItems(view, draft)` 按草稿下标合成一列，否则连线折回；列表宏观下只加标签不减行

## 阶段 20 要点

- 编辑器只有一份 `src/editor/`，配色走 `--ed-*` 由两套主题给值；地图在 `src/map/`
- `request-close` 是子→父消息：iframe 里 `window.close()` 无效
- 隐私文案按 `embedded` 分两套：主应用里**不许**讲"零网络"
- 坑：自动 fit **必须读真实 rect**（`size` state 首帧是 1280×800 兜底）；
  `JSON.stringify(new ArrayBuffer(0))` = `{}`，CDP 注入照片要在页面内造字节

## 阶段 18/19 要点

- 真相源 `core/editorModel.ts`：展平 stops，`date`/`order` 是派生标签；`normalize()` 幂等
- **`buildJourney` 内部按 `takenAt` 重排** —— 只改数组顺序等于没改；`assignTimes()` 按草稿顺序重排
- 坐标 **手动 > EXIF**；无坐标跳过而非编造；交通方式只挂每站最后一张
- 撤销栈 `commit` / `replace` / `commitFrom(state,next,before)` 三者用途不同，拖动收尾必须
  `commitFrom`，否则"值没变"不记历史
- 导回时间用 `PATCH /photos/{id}/time`（只收 `taken_at`），**必须在挂行程之前写**
- `mercY` 屏幕向下（纬度越高 y 越小），算跨度要 `Math.abs`
- PNG 导出拆 `plan`(纯) / `render`(只调 ctx) / `export`(建 canvas)；省界由调用方注入

## 阶段 17 要点（契约）

- `packages/module-contract` 是**唯一一份**桥契约（protocol / photos / manifest / security），
  三侧平级 import，**没有生成物**；golden 样本走 `/fixtures` 子路径
- **`npm run <script> --workspaces` 会假绿**（退出码取最后一个工作区）→ 根 script 走
  `tools/run-workspace-scripts.mjs`
- 前端测试必须**对账文件数**：worker 被 OOM 打崩时文件静默消失、汇总仍写 passed
- 契约验收方式是**故意改坏**，四侧必须全红
- `.gitattributes`：源码 `eol=lf`；读源码做断言的测试要归一 `\r\n`

## 阶段 16 要点（门禁）

- 守卫 `tests/test_layering.py` 覆盖 tools/services/models/schemas/agent；`schemas` 不得 import services
- 前端边界 `tools/check-import-boundaries.mjs`：apps 不 import frontend、packages 不 import 宿主、
  GCJ-02 常数只能在 `packages/geo` 与 `utils/coords.py`
- 语义标签唯一源 `app/utils/semantic_tags.py`，`tools/gen_semantic_tags.py` 生成两份 TS（`--check` 抓漏）
- 运行时默认 `AGENT_RUNTIME=graph`；重试次数唯一来源 `Settings.agent_generate_retries`
- 文档四态：已验证 / 未验证 / 未开始 / 已关闭，`tools/check_stage_index.py` 校验

## 早期阶段（要点保留）

- 阶段 6：信物私钥在 `pages/SharePage/identity.ts`（localStorage，无网络）；
  `radius>0` → Circle 不画 Marker；WGS84→GCJ-02 前端 `pages/MapPage/coords.ts` 与后端同算法
- 阶段 5：`make dashboard` → `backend/data/dashboard.html`；纯函数 `app/agent/eval/dashboard.py`
- 阶段 7：四类词表（单字泛化 + 整名纠偏）；`semantic_sequence_for_trip()` 不合并相邻重复，
  `extract_sequences()` 必须合并；W7-2 未达标 → 200 + `tag=None`，开关关 → 404

## 已知坑

- **pytest exit code 会被安全钩子置 1**，判定只看 `--junit-xml` 的 `failures="0"`
- `fireEvent.change(input, {target:{files}})` **静默失效** → `Object.defineProperty(input,'files',…)`
- jsdom 的 `File` 没有 `.text()`；`waitFor` 要等结果出现，不要等 loading 消失
- jsdom：`fireEvent.pointerMove` 没有 clientX → 用 `new MouseEvent('pointermove')`；
  `canvas.getContext` 返回 null；`scrollIntoView` 不存在
- 本机 Git 曾报 `schannel: CRYPT_E_NO_REVOCATION_CHECK`，仓库已设 `http.schannelCheckRevoke=false`
