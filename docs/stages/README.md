# 阶段复盘文档

每完成一个阶段，就在这个目录里新增一份文档。文档不是"提交记录"，而是**教学材料**：
目标是你读完就能像自己动手写了一遍那样，讲清楚这个阶段为什么这么设计、每个环节的原理是什么。

## 命名与结构约定

文件名规则：`stage<编号>-<主题>.md`；配套的交付报告统一命名为
`stage<编号>-delivery-report.md`，与阶段文档放在同一目录。

## 状态词只有四个

| 状态 | 含义 | 判据 |
| --- | --- | --- |
| `已验证` | 出口条件全部跑过，且结果是可复现的 | 有命令、有输出、有日期 |
| `未验证` | 代码已交付，但至少一条主路径没在真实环境跑过 | 报告里能指出具体哪条 NOT RUN |
| `未开始` | 只有计划，没有可运行产物 | — |
| `已关闭` | 主动决定不做，或已被后续方案取代 | 写清关闭理由与资产去向 |

**为什么不再用「✅ 已完成」**：阶段 6~15 的索引里 15 行是 ✅，但正文累计有 20 多处
NOT RUN / 未实测（真高德底图、真机 MediaRecorder、真实 EXIF 点选、主应用分享入口）。
当「完成」既表示「跑过」又表示「写完代码」，这个词的信息量就是零。
`tools/check_stage_index.py` 会强制每行出现上面四个词之一。

## 阶段总表

| 文件 | 对应阶段 | 状态 | 说明 |
| --- | --- | --- | --- |
| [stage0-rag-cli.md](./stage0-rag-cli.md) | 阶段 0：纯文本 RAG CLI（W0-1 ~ W0-3） | 已验证 | Recall@5≈0.71；拒答 4/4；含 Windows 实战记录 |
| [stage1-offline-jobs.md](./stage1-offline-jobs.md) | 阶段 1：离线批处理 + 照片元数据（W1-1 ~ W1-3） | 已验证 | 129 张照片 → 43 条日文档；重跑执行 0 条 |
| [stage2-structured-retrieval.md](./stage2-structured-retrieval.md) | 阶段 2：结构化 + 向量混合检索（W2-1 ~ W2-3） | 未验证 | 时间解析 22/22、消融 0.714→0.857；真实库 `eval-ablation` 未跑 |
| [stage3-tools-rerank.md](./stage3-tools-rerank.md) | 阶段 3：工具调用 + Reranker + 缓存（W3-1 ~ W3-4） | 已验证 | 真实库：工具 22/22；0.619→0.809→0.762；HNSW 迁移 0005 |
| [stage4-memory-graph.md](./stage4-memory-graph.md) | 阶段 4：Memory + LangGraph（W4-1 ~ W4-3） | 已验证 | 真实库消融 weighted 0.857/0.778 最优；迁移 0006 |
| [stage4-end-of-night-report.md](./stage4-end-of-night-report.md) | 阶段 4 收尾记录 | 已验证 | 当夜决策留痕，非独立阶段 |
| [stage5-eval-observability.md](./stage5-eval-observability.md) | 阶段 5：评估与可观测（W5-1 ~ W5-3） | 已验证 | W5-3 看板已交付（旧索引写「待下一段」有误）；`make dashboard` 可用 |
| [stage6-map-album.md](./stage6-map-album.md) | 阶段 6：地图相册 + 跨端 + 隐私分享（W6-1 ~ W6-5） | 未验证 | 447 passed / 11 skipped；真机双窗口与高德渲染待人工 |
| [stage7-research.md](./stage7-research.md) | 阶段 7：语义抽象 + 群体推荐 + 可验证断言（W7-1 ~ W7-3） | 已验证 | 收口提交 `b970dad`；k-匿名门禁 `K_ANONYMITY=5` |
| [stage8-multi-agent-audit.md](../design/stage8-multi-agent-audit.md) | 阶段 8：多 Agent 引用审计（提案） | 已关闭 | 未接入产品路径；原型资产保留在 `research/experiments/multi_agent_audit/` |
| [stage9-trail-replay.md](./stage9-trail-replay.md) | 阶段 9：轨迹回放（阶段 6 延伸，非原路线图阶段） | 已验证 | 423 条测试全绿；10 秒采样 ≈60fps；地图加载器已合二为一 |
| [stage10-track-studio-share-standalone.md](./stage10-track-studio-share-standalone.md) | 阶段 10：Track Studio + TrailShare Standalone（任务书） | 未验证 | 两个独立小应用成型；Playwright 真实文件链路未跑 |
| [stage10-delivery-report.md](./stage10-delivery-report.md) | 阶段 10 交付报告 | 未验证 | 移动端与 iOS Safari 分支未实测；大包性能无进度条 |
| [stage11-delivery-report.md](./stage11-delivery-report.md) | 阶段 11：主应用接入（iframe + postMessage + 导回） | 未验证 | 任务书为对话交付未落盘；端到端未跑 |
| [stage12-delivery-report.md](./stage12-delivery-report.md) | 阶段 12：变速 + 位置补全 + 高德 + 收件人侧 | 未验证 | 本机无高德 Key，两条地图路径只验了降级 |
| [stage13-track-studio-dual-theme.md](./stage13-track-studio-dual-theme.md) | 阶段 13：双入口双主题 + 主应用指向 embed + showcase 退役 | 未验证 | 756 条测试全绿；真机 MediaRecorder 未验 |
| [stage13-code-audit.md](./stage13-code-audit.md) | 阶段 13 代码审计清单 | 已验证 | 18 条极低 / 8 条中 / 7 条高，归档可查 |
| [stage14-e2e-and-light-playstage.md](./stage14-e2e-and-light-playstage.md) | 阶段 14：端到端验证 + 浅色播放页 + 省界轮廓 | 未验证 | W14-3 真实 EXIF 点选、W14-5 市级边界 NOT RUN |
| [stage15-p1-fix-receive-library.md](./stage15-p1-fix-receive-library.md) | 阶段 15：P1 修复 + 技术卫生 + 接收端 + 记忆库分类 | 未验证 | 886/984 条测试全绿；导回日期/坐标 P1 留到阶段 16 |
| [stage16-gate-and-truth.md](./stage16-gate-and-truth.md) | 阶段 16：门禁与真相（CI + 清理 + 收敛） | 未验证 | **当时** 643/954 全绿；当前总数见阶段 19（651/1075）；C 成员说明已归档 |
| [stage17-contract-and-loader.md](./stage17-contract-and-loader.md) | 阶段 17：契约与加载器收口（契约单源 + 加载策略） | 未验证 | 通用宿主 / 身份两键 / 协议 2 / harness 均已补；当前 1075 / 651 全绿；CI 未推送（组长操作） |
| [stage18-dual-mode-editor-and-image-export.md](./stage18-dual-mode-editor-and-image-export.md) | 阶段 18：轨迹演示双模式编辑 + 导览图导出 | 未验证 | 当前 1075 全绿（track-studio 177→251）；导回缩略图、带缩略图 PNG、真实 WebM 已补；触摸拖动仍待人工 |
| [stage19-polish-and-truth.md](./stage19-polish-and-truth.md) | 阶段 19：收口与真相（验证区 / 计数 / 导回时间） | 未验证 | 1075 / 651 全绿；P19-1~3 已验证、P19-4 判断不改；CI 首跑待组长推送 |
| [stage20-embed-unification.md](./stage20-embed-unification.md) | 阶段 20：嵌入版与独立版收口（同一套编辑器 / 返回规范 / 站点照片钉） | 未验证 | 1095 / 651 全绿；CDP 两套截图见 evidence；真实照片全链路与触摸拖动仍待人工 |
| [stage21-dual-scale-view.md](./stage21-dual-scale-view.md) | 阶段 21：双尺度视图 / 气泡合并 | 未验证 | 双尺度视图 / 气泡合并；本机 1125 / 651 全绿；真机触摸与真实主应用照片链路待人工 |
| [stage22-map-workspace-ui-unification.md](./stage22-map-workspace-ui-unification.md) | 阶段 22：地图工作台与浮层 UI 统一（**已归档**，被重构版取代） | 未验证 | 1151 / 651 全绿；架构选 B（非 A），协议仍 3；真机触摸与真实照片链路待人工 |
| [stage22-followup-map-photo-interaction.md](./stage22-followup-map-photo-interaction.md)（**已归档**） | 阶段 22.1：地图交互 / 照片钉子 / 双入口统一（补正） | 未验证 | 1194 / 601 全绿；嵌入改高德、协议 4、左键不建站；真机触摸与真实后端照片链路待人工 |
| [stage22-context-actions-and-routes.md](./stage22-context-actions-and-routes.md)（**已归档**） | 阶段 22.2：右键驱动编辑 / 自动连线 / 多选成组 / 操作胶囊 | 未验证 | 1226 / 651 全绿；五处右键 + 组封面 + 线段命中区；真机长按与真实后端照片链路待人工（**照片左键拖动已在 22.3 退役**） |
| [stage22-scroll-view-photo-move-and-sync.md](./stage22-scroll-view-photo-move-and-sync.md)（**已归档**） | 阶段 22.3：可见滚动条 / 视图稳定 / 照片移动 / 坐标同步分流 / 前债补正 | 未验证 | 可见滚动条统一 token、fit 白名单、左键拖照片退役、右键移动现有照片、三类照片同步分流；真机触摸与真实后端 PATCH 待人工 |
| [stage22-block-editor-rewrite.md](./stage22-block-editor-rewrite.md)（**已归档**） | 阶段 22 重构版：积木式行程编辑器（**现行真相**） | 未验证 | 地点/轨迹积木、长按抬起插缝、小窗选点、出口校验、虚拟点图标；相机双模式与录制矢量底图未做；真机触摸/真实 Key 待人工 |
| [stage22-block-editor-rewrite-2.md](./stage22-block-editor-rewrite-2.md)（**已归档**） | 阶段 22 重构版 2.0：交互收敛与出口补全（**现行真相**） | 未验证 | 拖动退役、虚拟点上轨迹、小窗轮廓、效果图不裁切、演示双相机模式；高德快照与 canvas hover 未做 |
| [stage22-block-editor-rewrite-3.md](./stage22-block-editor-rewrite-3.md)（**已归档**） | 阶段 22 重构版 3.0：托盘退役、吞块修复、胶囊统一（**现行真相**） | 未验证 | 无照片托盘 + 大图查看器；加照片不删块；效果图/演示统一胶囊；演示 hover 未做 |
| [stage22-block-editor-rewrite-4.md](./stage22-block-editor-rewrite-4.md)（**已归档**） | 阶段 22 重构版 4.0：顺序真相、胶囊比例与入口收敛（**现行真相**） | 未验证 | 数组顺序为唯一真相；胶囊按原比例 contain；效果图无文字；入口只有＋照片/＋虚拟点；丢草稿动作二次确认；演示 hover 未做 |
| [stage22-block-editor-rewrite-5.md](./stage22-block-editor-rewrite-5.md)（**已归档**） | 阶段 22 重构版 5.0：顺序根因、自动补坐标与单文件演示网页（**现行真相**） | 未验证 | 播放器 takenAt 按数组重写；导入单次构造；离线 HTML 演示；演示台 hover；HTML 离线验证与实机截图未跑 |
| [stage22-block-editor-rewrite-6.md](./stage22-block-editor-rewrite-6.md) | 阶段 22 重构版 6.0：分享演示网页定稿（**现行真相**） | 未验证 | 离线单文件：完整轨迹弧长播放、可拖进度、双相机、hover、省界；浏览器实机 network 0 / console 0 |

## 每份文档固定包含

1. **这一阶段要解决什么** + 出口条件（做完没做完，用出口条件判定）
2. **核心原理讲解**（用比喻和手算例子，不讲黑话）
3. **逐块讲解**：每个工作块做了什么、为什么这么做、代码在哪
4. **文件清单**：文件 → 作用 → 对应知识点
5. **怎么跑起来验证**：命令 + 期望结果 + 常见报错排查
6. **踩过的坑 / 易错点**
7. **动手练习**（可选）：改一个小参数，看指标怎么变

## 与其他文档的关系

- 设计文档 [`旅忆地图 TravelMemory.md`](../../旅忆地图%20TravelMemory.md)：规格说明书，讲"要做什么"
- 约定 [`PROJECT.md`](../../PROJECT.md)：不可协商的红线
- 上手 [`README.md`](../../README.md)：怎么跑起来
- **本目录**：讲"为什么这么做、原理是什么"，是给学习用的

## 自动校验

```bash
python tools/check_stage_index.py
```

四条规则：链接必须存在、目录里每份 `stage*.md` 都必须在表里、每行状态必须是四个词之一、
引用阶段文件的行必须带状态。CI 的 `docs` job 会跑它。
