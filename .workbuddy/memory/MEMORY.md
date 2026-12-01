# TravelMemory 项目长期约定

## 环境

- 虚拟环境在 `F:/project/travelmemory/.venv`，用 `.venv/Scripts/python.exe` 跑一切
  （`python -m pytest` 而不是 `pytest`：Windows 下 `python -m` 才把 cwd 加进 sys.path）
- ~~本机 **没有可用的 PostgreSQL**（5432 不通）~~ **2026-10-23 复核：库是在线的**
  （`eval_result` 有 60 行 3 组），`make dashboard` / `--compare` 可直接跑真实数据。
  仍保留离线路径 `--ablation --offline` 与 `--demo` 以备无库环境。
  涉及真实库的用例会自动 skip；需要验证检索类出口条件时用
  `python -m app.agent.eval.runner --ablation --offline`
- lint：`python -m ruff check .` + `python -m mypy app`（`make lint`）

## 不可协商的红线（PROJECT.md §二）

1. 原图永不上云；坐标 WGS84 存储 / GCJ-02 展示，字段带 `coord_system`
2. 事实性回答**引用率 100%，无证据必须拒答**
3. 依赖方向单向：`agent → nodes → tools → services → models`
   **推论**：被 agent 与 services 共用的东西（契约、纯函数）必须放 `app/schemas/` 或
   `app/utils/`，**不能放 `app/agent/` 下**，否则 services 反向依赖
4. 只有 `core/config.py` 与 `core/feature_flags.py` 能读环境变量
5. 阶段严格串行；扩展模块走 feature flag 且默认全关
6. 改 prompt 必须同步改 `PROMPT_VERSION`（`app/agent/prompts/loader.py`）
7. 分享信物的解密私钥只在用户设备本地生成，绝不上传服务端（阶段 6 新增）

## 阶段进度

| 阶段 | 状态 | 迁移 |
| --- | --- | --- |
| 0 纯文本 RAG CLI | ✅ | 0001 |
| 1 离线批处理 | ✅ | 0002 / 0003 |
| 2 结构化 + 混合检索 | ✅ | 0004 |
| 3 工具 + Reranker + 缓存 | ✅ | 0005 |
| 4 Memory + LangGraph | ✅ | **0006**（`memory_item` / `memory_source`） |
| 5 评估与可观测 | ✅ 已封板 | 0007（`faithfulness`） |
| 6 地图相册 + 跨端 + 隐私分享 | ✅ 已交付（真机验证待人工） | — |
| 7 语义抽象 + 群体推荐 + 可验证断言 | ✅ 已收口（提交 `b970dad`） | — |
| 8 多 Agent 引用审计 | ⛔ 已关闭（提案，非产品路径） | — |
| 9 轨迹回放 | ✅ 已交付 | — |
| 10–15 双入口 / 双主题 / 分享链路 | ✅ 已交付（多项待人工验证） | — |
| 16 门禁与真相 | ✅ 本机验证（CI 首跑待推送） | **0009**（删 `photo.thumb_url`） |
| 17 契约与加载器收口 | ✅ 本机验证（CI 首跑待推送） | — |
| 18 双模式编辑 + 导览图 | ✅ 本机验证（真机/离线待人工） | — |
| 19 收口与真相 | ✅ 本机验证（CI 首跑待推送） | — |
| 20 嵌入版收口 | ✅ 本机验证（真实照片全链路待人工） | — |
| 19 收口与真相 | ✅ 本机验证（CI 首跑待推送） | — |

## 阶段 20 要点（嵌入版与独立版收口）

- **编辑器只有一份**：`src/editor/`（ListEditor / CanvasEditor / canvasGeometry / editor.css）；
  `src/map/`（gridMap 带 `palette` / chinaOutline）。`theme-dark` 与 `theme-light` 只给 `--ed-*` 值
- 浅色嵌入版 = 草稿驱动：收到 `init` 就 `draftFromSystemPhotos` 直接进地图版，
  不再有 landing；两视图可切、都有「＋ 照片」
- **`request-close`** 是子 → 父消息（协议 3）：嵌入时「返回」= 请宿主关这一层；
  子应用 `window.close()` 对 iframe 无效
- 隐私文案按 `embedded` 分两套：主应用里**不许**讲"拔网线/零网络"（主应用要连后端与 AI）
- 站点钉子有缩略图就显示圆图 + 序号角标（`.stop-thumb`），没图退回 `.stop-index`
- 坑：自动 fitBounds **必须读真实 rect**，不能用 `size` state（首帧是 1280×800 兜底）；
  `JSON.stringify(new ArrayBuffer(0))` 得到 `{}`，CDP 注入照片要在页面内造字节；
  `var(--fg)` 在深色主题里从未定义（编辑器样式一直靠继承）

## 阶段 19 要点（收口与真相）

- `VerifyCard`：有 `externalResult` 时不渲染第二个选文件入口；`externalResult` 变化要清 `local`，
  否则 `local ?? externalResult` 会一直显示上一次的旧结论
- 地图计数：`countFuzzyCircles(items)` = `kind==='circle' && radius>0`；文案「N 个位置，含 M 个模糊圈」
- 导回时间：`PATCH /photos/{id}/time` 只收 `taken_at`，后端推导两列（UTC 时刻 / 当地墙钟）；
  **必须在挂行程之前写**（`trip_item.taken_at` 是快照）
- 跨时区缺口：journey 包的 `takenAt` 不带原时区，接收方只能退化；要修得改线格式
- `JourneyImportDeps.thumbs`：导回也要写本机缩略图缓存，否则相册占位图、轨迹演示跳图
- CDP 证据脚本：`apps/track-studio/scripts/browser-verify.mjs` 的 `harness` / `png-thumbs` / `webm` /
  `network` / `offline` / `canvas-drag`；证据在 `docs/stages/evidence/`
- 坑：`data:video/webm;codecs=vp9;base64,` 的 MIME 带分号，base64 前缀正则要用 `^data:[^,]*;base64,`

## 阶段 19 要点（收口与真相）

- `VerifyCard`：有 `externalResult` 时不渲染第二个选文件入口；`externalResult` 变化要清 `local`，
  否则 `local ?? externalResult` 会一直显示上一次的旧结论
- 地图计数：`countFuzzyCircles(items)` = `kind==='circle' && radius>0`；文案「N 个位置，含 M 个模糊圈」
- 导回时间：`PATCH /photos/{id}/time` 只收 `taken_at`，后端推导两列（UTC 时刻 / 当地墙钟）；
  **必须在挂行程之前写**（`trip_item.taken_at` 是快照）
- 跨时区缺口：journey 包的 `takenAt` 不带原时区，接收方只能退化；要修得改线格式
- `JourneyImportDeps.thumbs`：导回也要写本机缩略图缓存，否则相册占位图、轨迹演示跳图
- CDP 证据脚本：`apps/track-studio/scripts/browser-verify.mjs` 的 `harness` / `png-thumbs` / `webm` /
  `network` / `offline` / `canvas-drag`；证据在 `docs/stages/evidence/`
- 坑：`data:video/webm;codecs=vp9;base64,` 的 MIME 带分号，base64 前缀正则要用 `^data:[^,]*;base64,`

## 阶段 18 要点（双模式编辑 + 导览图）

- 真相源 `apps/track-studio/src/core/editorModel.ts`：**展平 stops**，`date`/`order` 是派生标签；
  `normalize()` 幂等，所有改动函数都过它
- **`buildJourney` 内部按 `takenAt` 重排** —— 只改数组顺序等于没改。`assignTimes()` 按草稿顺序
  重排时间戳：原本递增的逐字不变，被拖到前面的整站平移。这是"编辑生效"的前提
- 坐标 **手动 > EXIF**（任务书写成兜底，会让画布拖不动）；无坐标照片跳过而非编造
- 交通方式只挂**每站最后一张**（内核按 photo 消费；站内按"继承上一段"）
- 撤销栈 `editorHistory`：`commit` / `replace` 分离；拖动收尾必须用 `commitFrom(state,next,before)`，
  否则 preview 后 commit 会因"值没变"不记历史
- 卡片定格：位置 = f(照片坐标, 序号, 视口)，**不含 head**；光点进卡片只降透明度
- `mercY` 是屏幕向下的（纬度越高 y 越小），算跨度要 `Math.abs`
- PNG 导出拆 `plan`（纯函数）/ `render`（只调 ctx）/ `export`（建 canvas）；
  省界由调用方注入 `drawOutline`，`core/` 不 import `theme-dark/`
- jsdom：`fireEvent.pointerMove` 没有 clientX → 用 `new MouseEvent('pointermove')`；
  `canvas.getContext` 返回 null，`gridMap` 已有空判断
- **补做（11-27）**：`*_/__/` 别在模板字符串注释里用反引号；`serviceWorker.ready` 永不 reject；
  SW 注册不能只挂 `load`（动态 import 可能已过）；画布初始视野必须用真实 rect，不能用兜底 1280；
  `DEV` 下 `window.__tmEditor` 是 CDP 注入草稿的钩子（生产被 `import.meta.env.DEV` 摇掉）。
  证据在 `docs/stages/evidence/`，跑法见 `apps/track-studio/scripts/browser-verify.mjs`

## 阶段 17 要点（契约与加载器收口）

- `packages/module-contract` 是**唯一一份**桥消息契约：`protocol.ts`（类型 + 信封守卫）、
  `photos.ts`（`BridgePhoto` + `parseBridgePhotos`）、`manifest.ts`（`MODULES` / `ModuleId`）、
  `security.ts`（泄漏兜底）。三侧平级 import，**没有生成物**（能 import 就不需要生成）
- golden 样本在 `@travelmemory/module-contract/fixtures` 子路径，**不从根导出**（含 Blob，是测试数据）
- `loadAmap({timeoutMs, failure})`：机制走 `loadAmapScript`，策略由宿主给。
  主应用 15s+throw / trailshare 15s+throw / track-studio 8s+null（冷却重试仍在宿主）
- **`npm run <script> --workspaces` 会假绿**（退出码取自最后一个工作区）→
  根 script 全部改走 `tools/run-workspace-scripts.mjs`（串行、遇错即停、打汇总表）
- 验收前端测试时必须**对账文件数**：vitest worker 被 OOM 打崩时文件会静默消失，
  汇总仍写 passed。磁盘 test 文件数 == 日志文件数 才算真绿
- 契约的验收方式是**故意改坏**：改 `photos-update` 后四侧（契约包/宿主/两个小应用）
  必须全红。首次做时宿主是绿的，因为只断言了自己发出的 `init`
- `.gitattributes`：源码 `eol=lf`、`.bat` `eol=crlf`。读源码做字符串断言的测试要归一 `\r\n`
- **补做（11-27）**：清单加 `devUrlEnv`/`devPort`/`packageName`，宿主只读清单（源码守卫断言无模块分支）；
  `BridgeIdentity` 只留 `ed25519*`；`PROTOCOL_VERSION = 2` 且 `init` 顶层带 `protocol`，
  不符即回 `error` 不注入（破坏性验证四侧全红）。测试数字钉死 2，别用常量互证

## 阶段 16 要点（门禁与真相）

- 守卫：`tests/test_layering.py` 覆盖 tools/services/models/**schemas**/**agent**；
  `schemas` 不得 import `services`（常量放 `app/schemas/policy.py`）
- 前端边界：`tools/check-import-boundaries.mjs` —— apps 不 import frontend、packages 不 import 宿主、
  跨包 import 必须在 package.json 声明、GCJ-02 常数只能在 `packages/geo` 与 `utils/coords.py`
- 语义标签：唯一源仍是 `app/utils/semantic_tags.py`，跑 `tools/gen_semantic_tags.py` 生成两份 TS；
  `make guards` / CI 用 `--check` 抓漏跑。`semantic_tags.yaml` 已删
- 运行时：`AGENT_RUNTIME` 默认 **graph**；重试次数唯一来源 `Settings.agent_generate_retries`；
  两套编排的完整事件序列与重试次数由 `test_graph_runtime.py` 钉死
- 导回：`POST /trips` 接受 `started_on`（当地日期）；`assign_photos_to_trip` 不用 None 覆盖已知日期；
  前端补坐标必须在 `assignTripPhotos` **之前**
- 文档：`docs/stages/README.md` 四态（已验证 / 未验证 / 未开始 / 已关闭），
  `tools/check_stage_index.py` 校验；`docs/` 的「完成」不再等于「验证过」
- 已删除：`showcase/`、`agent/thin.py` + `privacy/receipt.py`（481 行，从未接线）、
  `SessionStore`、4 个死 flag、6 个死配置

## 阶段 7 要点（W7-1 ~ W7-3）

- 文档：`docs/stages/stage7-research.md`。**不宣称联邦学习** —— 隐私收益来自
  语义抽象 + 序列截断 + k-匿名门禁三重叠加，不是参与方数量
- W7-1：`app/utils/semantic_tags.py` 是六类词表**唯一真相源**（前后端共用，顺序即契约）。
  词表两类词：**单字负责泛化、整名负责纠偏**，靠 `_break_tie()` 的平票修正
  （命中词更长者胜出）生效 —— 所以整名必须比它要压过的单字更长
- W7-1：两个"序列"不同 —— `semantic_sequence_for_trip()` **不合并**相邻重复（展示用），
  `extract_sequences()` **必须合并**（挖掘用 `support`）。拿错方向模式库会碎
- W7-2：`POST /api/v1/recommend/semantic`，`K_ANONYMITY=5`。门禁**逐模式**判定，
  不是全局样本量。`support` 绝不出网（`SemanticRecommendation` 结构上就不带它）
- W7-2 接口语义：未达标 → **200 + `tag=None`**；开关关 → **404**；
  非法标签静默丢弃，全丢光 → **422**
- W7-3：颜色是密码学语义 —— 绿=证实 / 红=证伪 / 灰=未证实。
  **链未锚定是灰色不是红色**（没拿到证伪证据就不能涂红）
- 改词表必须同步升 `SEMANTIC_TAG_VERSION`，然后跑 `python tools/gen_semantic_tags.py`
  重新生成两份前端常量（当前 `sem-2026.2`）。阶段 16 起**不再有** `core/config.py::semantic_tag_version`
  与 `app/data/semantic_tags.yaml` —— 那两处是已删除的第二、第三真相源
- `POST /api/v1/trips` 建的是 `source=manual` 的空行程；**重建只删 cluster 的行**，
  用户输入不能被派生数据的重建冲掉

## 阶段 6 要点（W6-1 ~ W6-5）

- W6-4 = **后端拉普拉斯地理模糊**（`app/privacy/`，孤立点、独立抽样、`radius` 是承诺半径、
  开关关返回 404）+ **前端 TrailShare 信物移植**（`services/crypto|share/`，协议 ts-2026.4）
- 阶段 6 四个 flag：`photo_import` / `map_album` / `native_bridge` / `privacy`（默认全关）
- 信物私钥红线落点：`pages/SharePage/identity.ts`（localStorage 种子，无网络调用）
- 地图渲染规则：`radius > 0` → Circle 半透明圆不画 Marker；WGS84→GCJ-02 前端
  `pages/MapPage/coords.ts` 与后端同算法（天安门向量测试锁死）
- 前端测试在 `src/**/*.test.ts`（co-located，node 环境）；`npm test` 141 passed
- 高德 JS key 在 `frontend/.env.local`（值来自根 `.env` 的 `AMAP_JS_KEY`，被 gitignore）

## 阶段 5 看板（W5-3）

- `make dashboard` → `backend/data/dashboard.html`（单文件静态 HTML，双击即开）
- `make dashboard-demo` → `data/dashboard.demo.html`（无库时验证看板本身，标题标注 DEMO）
- 纯函数在 `app/agent/eval/dashboard.py`，DB 脏活在 `app/scripts/export_dashboard.py`
- 卡片取**最新一组**不是跨版本平均；P50/P95 同现；与 `--compare` 同源复用聚合

## 运行时

- `AGENT_RUNTIME=pipeline`（默认，阶段 0~3）/ `graph`（阶段 4 LangGraph），
  统一入口 `app/agent/runtime.py::build_agent()`；两种运行时对外接口一致
- 检索融合：`RETRIEVAL_FUSION=weighted`（默认）/ `rrf`
- 记忆总开关 `MEMORY_ENABLED=true`（主干能力，不是 feature flag）

## 已知坑

- **pytest exit code 会被安全钩子置 1**（末尾 `[safe-delete]...` 那行不是失败）。
  判定是否通过**只认 `--junit-xml` 里的 `failures="0"`**
- 前端测试（`src/**/*.test.ts`）：
  - `fireEvent.change(input, { target: { files } })` **静默失效**（`input.files` 只读无 setter），
    必须 `Object.defineProperty(input, 'files', { value: [file], configurable: true })`
  - **jsdom 的 `File` 没有 `.text()`**（浏览器有），不补就只能测到"读不出"这条路径
  - `waitFor` 要等**结果出现**，不要等"loading 消失"——后者在异步开始前就已成立
- 先 `import app.services` 曾触发循环导入，已用 PEP 562 惰性导出修掉；
  新增 `app/services/*` 时留意不要再引回 `app.agent.rag` 的 eager import
- `SELF_CHECK_FAILED_ANSWER` 含非软句 → `citation_rate()` 判 0.0（self_check 不受影响），
  阶段 5 做聚合归因时需处理
- 历史对话进上下文前必须剥掉 `[n]`（`context_builder._fit_history`），
  否则上一轮编号会造成本轮"引用越界"误拒答

## 版本基线（2026-11-19）

- `apps/` 与 `packages/journey-transfer|photo-source` 已于 **d5b19b8** 纳入 git
  （226 files，+42,023），随后 **5056bb8** 更正阶段 15 报告；`main` 已推 origin，`ahead=0`。
- 此后「零改动」声明必须用 `git diff` 证明，不再接受 mtime 自证。
- 本机 Git 曾报 `schannel: CRYPT_E_NO_REVOCATION_CHECK`，已在仓库本地设
  `http.schannelCheckRevoke=false` 才推得动；换机器/网络时可能需要同样设置。
- 阶段 10–15 的交付报告都在 `docs/stages/`，索引见 `docs/stages/README.md`。
