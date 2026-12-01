# 架构迭代 roadmap（主流 AI Agent 对比评审差距清偿）

来源：2026-11-24 对比评审（Claude Code / LangGraph 官方范式 / Dify / MCP 生态基准）。
原则：**逐项迭代、不跳项、不遗漏**；每项走 spec（有技术选型分歧才单独过审）→ plan → TDD 实施 → 测试绿 → 单独提交。

## 执行结构

- **主线串行**（A 系文件强耦合 + 依赖链，一项做完才做下一项）：C1 → A3(+C3) → A1 → A2 → B4 → B2 → C2
  ——**七批主线已全收官（2026-11-29，批 6 C2 勾选）**，后续架构迭代转各批收尾 deferred 台账消化（新批不再随开，卫生/缺陷修复按台账条目零散立项）
- **支线并行**（文件面与主线及彼此互不重叠，可开 git worktree 同批推进）：B1、B3；C4 规模小并主线顺路
- 每完成一项：更新本文档勾选状态并提交

## 验收基线（每项通用）

- `npm run typecheck` + `npm run lint` 绿
- 改动相关单测单跑绿（desktop vitest 以改动相关测试为准，Windows 环境基线失败集除外；server jest 隔离跑 + 必要时 git stash 对照）
- 涉及双端（desktop/server）的改动，两侧测试都过；涉及 packages/ 的改动后重建 dist（`npm --prefix packages/tianshu-core run build`）

## 批次总览

| 批次 | 项 | 规模 | 模式 | 状态 |
|---|---|---|---|---|
| 批 0 | C1 结构化工具错误协议 | S | 主线 | ✅ |
| 批 1 | A3 执行器单份收编（含 C3） | L | 主线 | ✅ |
| 批 1 | B1 MCP OAuth + 远程 server | M | 支线并行 | ✅ |
| 批 1 | B3 桌面向量检索升级 | M | 支线并行 | ✅ |
| 批 1 | C4 模型目录动态化 | S | 主线顺路 | ✅ |
| 批 2 | A1 checkpointer/interrupt/resume | L | 主线（选型单独 spec） | ✅ |
| 批 3 | A2 完整 subagent | L | 主线 | ✅ |
| 批 4 | B4 prompt caching + 精确 token 计数 | M | 主线 | ✅ |
| 批 5 | B2 工具面动态化（视 langgraph 演进裁剪） | M | 主线 | ✅ |
| 批 6 | C2 trace 粒度提升（span 导出） | M | 主线 | ✅ |
| 卫生批 | 台账消化 + 基线注记（T1-T5） | M | 台账收口（零散立项首批） | ✅ |

---

## C1 · 结构化工具错误协议（S，批 0）

- **现状**：工具错误 = 硬编码中文前缀 `"错误:"` 字符串，`run-chat-stream.ts` 以 `output.startsWith("错误:")` 机器判定工具 error 态；模型文案 / UI 展示 / 机器判定三者耦合（`file-tools.ts` 各 `fail()`、`tool-gate.ts:715`）。
- **目标**：`ToolDefinition.execute` 返回结构化结果（`{ ok: true, output } | { ok: false, code, message }` 或等价形态），错误态判定不再依赖字符串前缀；对模型的错误文案与 UI 展示文案解耦。
- **验收**：全仓无 `startsWith("错误:")` 判定；工具 error 态由结构化标志驱动；既有测试改口径后全绿；desktop 与 server 两侧工具域同步（tool-registry 为 mirror 双份）。
- **文件面**：`agent/file-tools.ts`（ToolDefinition 协议）、`tool-gate.ts`、各 `*-tool.ts` 的 fail 路径、`run-chat-stream.ts` finalizeToolBlock、server `core/tools/`。
- **排序理由**：协议先定型，A1/A2 的测试面不再返工。

## A3 · graph 执行器单份收编（L，批 1 主线，含 C3）

- **现状**：`graph-executor.ts` 桌面/server 逐行 mirror（5099 行 ×2，server 版头注登记 9 条分叉点），靠 `check:drift` 容差守护；C3 同源问题——graphRunNode input/output 64KB 截断 + 环图重入 upsert 覆盖丢中间轮。
- **目标**：执行器核心（节点 handler 编排、模板渲染、重试、trace 组装）下沉 `packages/tianshu-core` 单份；宿主差异（Electron BrowserWindow 推送 vs server EventBus、通知、prisma 句柄）经注入收口（server `executor-runtime.ts` 模式推广到两端）；graphRunNode 超长输出改为外部引用 + 环图轮次记录保真。
- **验收**：`check:drift` 基线中 graph-executor 双份条目移除；两侧执行器行为等价（既有 graph-executor 测试双端通过）；环图多轮 run 各轮 graphRunNode 行可查。
- **文件面**：`packages/tianshu-core/src/graph-executor*.ts`（新）、desktop/server `orchestration|core/graph/`、`drift-manifest.json`。
- **排序理由**：A1 接 checkpointer 必改执行器，先收敛单份则 A1 只改一处。

## B1 · MCP OAuth + 远程 server（M，批 1 支线）

- **现状**：`@modelcontextprotocol/sdk` 仅 stdio + streamable-http + 静态 headers（`mcp-manager.ts:189`）；无 OAuth 授权流，SaaS 远程 MCP 全接不了；`mcpServer` 表无 OAuth 字段。
- **目标**：SDK OAuth 能力接入（authorization code 流 + token 持久化），mcpServer 表与 mcp-contract 增 OAuth 字段（迁移走 vN 脚本），前端连接管理页支持授权跳转/重连换 token。
- **验收**：对需要 OAuth 的远程 MCP server 可完成授权连接并调用工具（spec 定义测试策略：SDK OAuth 客户端单测 + mock 授权端点）；token 失效自动刷新或引导重授权。
- **文件面**：`agent/mcp-manager.ts`、`prisma/schema.prisma`（mcpServer）、`@tianshu/protocol/src/mcp-contract.ts`、`src-react/domains/ai/`（MCP 配置 UI）、`script/vN`。
- **并行性**：与 A3/B3/C4 文件面零重叠。

## B3 · 桌面向量检索升级（M，批 1 支线）

- **现状**：`vectorChunk.vector` 为 JSON 文本列，检索 `findMany` 全量拉回 JS 余弦（`vector-store.ts:90`）；embedding 模型取"第一个启用的"（`library-vectorize.ts:117`）非显式绑定；聊天 `library_search` 纯向量 topK，混合检索只在 graph hybridSearch 节点。
- **目标**：向量相似度进 SQL（sqlite-vec 扩展，构建链接入 postinstall 三件套与双 ABI 副本面）；embedding 模型显式绑定集合（库级配置而非全局第一个）；`retrieval.ts` 混合检索（BM25+RRF）下沉到 `library_search` 工具，加 rerank 步骤。
- **验收**：万级 chunk 检索毫秒级（基准测试）；换 embedding 模型不静默作废旧库（显式提示重嵌）；library_search 支持混合模式；既有 library 测试绿。
- **文件面**：`orchestration/vector-store.ts`、`packages/tianshu-core/src/{library-vectorize,retrieval}.ts`、`agent/library-search-tool.ts`、根 `postinstall`/`setup:native`。
- **并行性**：与 A3/B1 文件面零重叠；注意构建链（原生扩展）合并后需主线复验 `npm run setup:native`。

## C4 · 模型目录动态化（S，批 1 主线顺路）

- **现状**：`model-catalog.ts` 静态硬编码表，新模型上市即缺目录项（定位是 DB 回填层，可辩护但维护滞后）。
- **目标**：provider 配置可选拉取 `/v1/models` 补目录（网络失败静默回退静态表）；静态表补近期主流模型条目。
- **验收**：配置了兼容端点的 provider 可拉模型清单入目录；离线行为与现状一致。
- **文件面**：`packages/tianshu-core/src/model-catalog.ts`、provider 域连接性检查面。

## A1 · checkpointer / interrupt / resume（L，批 2，选型单独 spec）

- **现状**：`graph-executor.ts:4` 自认"checkpointer 不接……v1 无 resume/interrupt"；中断仅 abort 不可续跑；节点失败整 run 报废；聊天审批挂起为进程内 Promise（ApprovalCoordinator），重启即丢；`invoke` 已带 `thread_id` 预留接入口。
- **目标**：graph 执行接 LangGraph checkpointer（**选型待 spec**：官方 `@langchain/langgraph-checkpoint-sqlite` vs Prisma 自研 saver——涉及既有 better-sqlite3 双 ABI 面）；支持 run 级 pause/resume 与失败后从断点续跑；`interrupt()` HITL 挂起态持久化（审批中心地基）；聊天面审批挂起落库可恢复。
- **验收**：automation 长任务失败后可从最后成功节点续跑（E2E 级验证）；interrupt 挂起跨进程重启后可恢复执行；审批挂起主进程重启后不丢。
- **文件面**：`graph-executor`（收编后单份）、`automation-runner/scheduler`、`agent/approval.ts`、prisma schema（checkpoint 存储）、`GraphRunTraceView`（挂起态展示）。
- **前置**：A3 完成。

## A2 · 完整 subagent（L，批 3）

- **现状**：专家团成员经 `dispatch` 工具单轮非流式补全（`dispatch-member-tool.ts:177`），无工具、无循环、无流式反馈。
- **目标**：成员升级为完整 agent 循环（独立工具集/权限面/可流式），保留 dispatch 兼容协议；产出渐进反馈到主理人上下文；并行成员调度。
- **验收**：成员可调用工具（读文件/library_search）；专家团会话成员产出流式可见；既有专家团测试绿 + 新增 subagent 行为测试。
- **文件面**：`agent/dispatch-member-tool.ts`、`run-chat-stream.ts`/`chat.service.ts`（装配）、`expert-team.ts`、`MemberReportCard` 渲染。
- **前置**：A1（中断/恢复地基）。

## B4 · prompt caching + 精确 token 计数（M，批 4）

> **完成摘要（2026-11-28）**：精确 token 计数单源下沉 `@tianshu/core`（js-tiktoken 懒 chunk，估算退化保留）四消费面（截断/compact 触发/surface-budget/probeSendCost）换用；requestContext 后移保前缀稳定；Anthropic cache_control 装配（system 断点 + conversation 断点，严格 type 门控）+ 瘦身豁免；usage 管道带出缓存计量（monitor 命中率 + 逐消息面板）。验收锚：payload 携标记 stub 快照三路径实证、四链路缓存计量穿过、202 用例定向穿过全部新接线。

- **现状**：全仓无 `cache_control` 显式标记；token 恒 1≈2 字符估算（`history-truncate.ts:7`），截断/compact 触发/surface-budget 全建立在估算上。
- **目标**：精确 token 计数（按模型族 tokenizer，退化路径保留估算）；Anthropic 系 provider 显式 cache_control（system + 工具 schema 恒定前缀）；compact 触发与预算基于精确计数。
- **验收**：长会话 Anthropic 计费口径下缓存命中（provider 返回的 cache read token 计入 usage）；截断点可预测（同输入同截断）。
- **文件面**：`history-truncate.ts`、`mcp-surface-budget.ts`、provider 模型工厂、`chat.service.ts` 组装。

## B2 · 工具面动态化（M，批 5，视 langgraph 演进裁剪）

> **完成摘要（2026-11-28）**：registry 请求级快照化（写时复制，desktop+server 双端 mirror 同款三点）+ adaptiveDefinitions 去单例化（无状态纯计算逐 send 重算）+ C4 tools 能力路由四面单源（core `modelSupportsTools` 谓词：chat 面/成员循环/graph 面/server chat-runner，`tools: false` 零注入 + warn 恰一次；automation 第五面 gate 随 T6 并入）+ server 面 cache_control 补装与校准比率同步（B4 批间发现，T6）；折叠层重估保留（langgraph 无原生动态工具面，自研两跳即官方 split 范式）；成员循环分层评估**不成立**记台账（触发条件三条见批 5 台账）。验收锚：并发会话 × MCP 重连竞态测试钉 + `tools: false` 零注入四面锚 + 既有折叠/自适应测试零改动绿（desktop 237 用例、server 109 用例）。

- **现状**：langgraph prebuilt 工具集静态绑定 → 自研 `mcp-surface-budget` list_tools/call_tool 两跳折叠补丁（`mcp-surface-budget.ts`）；`tool-registry.ts` 模块级单例数组（进程级非请求级）。
- **目标**：升级 langgraph 评估官方动态工具面能力，能原生则退役自研折叠层；registry 改请求级装配快照（MCP 注册/注销不再碰活数组）。
- **验收**：折叠层退役后 MCP 工具调用路径回归测试绿；并发会话 + MCP 重连竞态测试通过。
- **前置**：A1/A2 稳定后再动引擎面。

## C2 · trace 粒度提升（M，批 6）

> **完成摘要（2026-11-29）**：图面事件链 per-step 化（T2，core `makeStepRecorder`——LangChain 回调逐轮 `recordLlmStep`/每工具步 `recordToolStep`，`graphRunId`/`graphNodeId`/`nodeRound` 三键 + `modelId` + 逐轮 usage/轮耗时；run 尾派生录制 `recordGraphMonitorEvents`/`buildGraphMonitorEvents` 整链退役防双计；monitor 图面聚合口径迁移逐事件求和，顺修「只计末消息 usage」低估缺陷）+ 监控事件三关联键列（T1）+ runNodes 每轮行放开——早期轮独立钻取（T3，`(nodeId, round)` 精确命中 + 单行遗留末次回落 + 注释单源 `node-run-round`）+ OTel span 导出器与运行 trace 导出入口（T4，`traces/{runId}.json` 文件导出形态，确定性 id 派生 + T4 切界归属挂行规则与展示单源）+ TraceView 节点内 agent 步骤展开（T5，多 agent 轮分组/单轮平铺）。验收锚：core/desktop/server 三层 per-step 集成断言（双变异验证锚判别力）+ 既有 monitor 聚合/钻取测试绿；精度近似与导出面遗留见批 6 收尾台账。

- **现状**：图 trace 节点级（状态/耗时/token 合计/200 字预览），llm tools 节点内部 agent 多步仅工具调用摘要；无 span 级观测导出。
- **目标**：`agent-chunk-emitter` 事件流导出为 span 结构（OTel/Langfuse 兼容形态优先，避免自研方言）；GraphRunTraceView 支持展开节点内 agent 步骤；llmCallEvent/toolCallEvent 与 span 关联。
- **验收**：一次 graph run 可导出完整 span 树（含节点内 agent 步骤）；既有 monitor 聚合不回归。
- **文件面**：`agent-chunk-emitter.ts`、`graph-executor` trace 组装、`GraphRunTraceView.tsx`、monitor 域。

---

## 范围外备忘（评审提及但未立项，防丢失）

- MCP resources/prompts/sampling/elicitation capability 消费（B1 只做 OAuth）
- 工具域 desktop/server mirror 双份收编（同 A3 模式，工具域另行立项）
- 会话级后台任务/跨重启 session resume（聊天面）
- model-catalog 社区目录源（LiteLLM 式）
- webhook 公网触发面（server 侧自动化触发器扩展）
- **B1 安全加固**：MCP OAuth 发现的 AS 端点（token/DCR/refresh）fetch 绕过网络门——需恶意 MCP 行配置为前提；安全加固批处理
- **sqlite-vec 0.2.x ANN 升级pass**：一并解决 BM25 全表 O(N) 扫描预算、vec0 会话级不重试、50ms 检索目标（0.1.x 暴力扫根因）

## 批 1 收尾 deferred 台账（final review 2026-11-25 triage，入批时消化）

- **→ 批 2 A1 消化**：①A3 core 清理——defaultDeps 条件透传 + 装配层 2 处 `as` 类型桥 retire（ports execute 类型放宽）；②run-assets 外置文件清理路径（挂在 A1 的 run 生命周期/删除面）
- **→ 批 4 B4 消化**：C4 catalog vision/tools 字段零消费（模型能力元数据与 token 计数/缓存天然同批）
- **→ 批 6 C2 消化**：①node-run-dialog.tsx:50 过时唯一性注释勘误；②多轮节点早期 trace 钻取取末轮全文的粒度语义（trace 钻取粒度本就是 C2 主题）——**已随批 6 消化**（T3 每轮行放开 + 注释单源收编 `automation/lib/node-run-round.ts`）
- **Drop（验证无害/无需动作）**：server eager db-client import（better-sqlite3 12 首次 new 才加载原生绑定，实证无害）、T5 三处顺带格式化、B1 statuses 冗余 guard、B1 rename 丢 oauthToken（update() 不含该列，实证非问题）、B1 降级明文姿态（桌面 OAuth by design）、B1 same-tick 残留（窗口收窄数个量级+失败安全）、B3 并发 upsert 影子竞态（下次检索自愈）、B3 完整打包复验（T7 已完成验证）

## 批 2 收尾 deferred 台账（A1 批 Task 6 汇总自 ledger，2026-11-26）

- **server checkpoint 运行时生效路径**：SqliteSaver 在 server jest/运行时解析到 Electron ABI 的 better-sqlite3（NODE_MODULE_VERSION 149 vs 137）即触发降级（sticky warn-once，降级面闭环）——.native-node 运行时解析 vs Docker 白名单扩容待裁（T2 defer；降级语义已双锚回归钉住）
- **server PG 引擎变体不接 saver**：本批仅默认 SQLite 引擎接 checkpoint，PG 变体（prisma/pg 派生）不装配（ruling defer）
- **M-4 64KB 快照截断回落**：graphRunNode input/output 64KB 截断的快照回落路径挂账批后（T3 review 挂账）
- **NF-6 嵌套 subflow approve 父图无成功路径**：嵌套 subflow 内 approve 挂起时父图缺成功路径（显式裁定 subflow_failed 语义下的备案，T4 备案）
- **NF-11 resumeRun 互斥 TOCTOU 窄窗**：resumeRun 占位与 inflight 判定间存在窄窗竞态（inflight 占位已消主竞态，残余窄窗备案，T4 备案）
- **server-face 恢复行清单透出 + mobile APPROVAL_RESUME_FAILED 错误码映射**：决议链已通，被控面待审行清单透出与移动端错误码映射未做（T5 defer）——**已随审批消费批清偿（2026-11-29）**：清单透出经 session/status 端点落地（T3，38c0c7d2）、消费接线见 P1 行核销注记；APPROVAL_RESUME_FAILED 映射 A2-T4/T6 已在座（mobile chunk-error 白名单 + i18n）
- **LangGraph 聊天面全恢复**：聊天面审批恢复走消息级重建折中（挂起行落库+决议续新流），agent 循环级 LangGraph checkpoint resume defer 至 A2（ruling defer）
- **调度器 retry 未接 resume**：调度器失败重试仍全新执行、未接 resumeFromRunId 断点续跑（T3 挂账）
- **F-3 崩溃中断的 resume run 丢失续跑链**：graphTrace 仅在 finishRun 落库——恢复 run 执行中崩溃被启动 sweep 翻 failed 后 trace 为空，resumeChainRunIds 无法回溯祖先 thread，再续跑降级全新执行（approve 图重新挂起、重新审批）。安全性成立（无审批绕过），仅损失断点；可改对原 interrupted 行再决议恢复（final review 备案，低优先级）
- **F-4 checkpoints.db 无容量上限/vacuum**：每节点一 checkpoint（全量 state 序列化）+ deleteThread 后 SQLite freelist 不还文件——长图大输出高水位增长。清理联动与 retention 已约束在库 run 数，实际风险受控；必要时补 per-thread checkpoint 数上限或定期 vacuum（final review 备案）
- **F-5 server 降级态 deleteThreadByRun 静默跳过**：saverUnavailable 时直接 return（desktop 无条件尝试开库删除）——降级进程本不写 checkpoint，跨进程残留交非降态进程清理，良性不对称（final review 备案）
- **F-6 解冻窗口同图并发（F-1 修复取舍残留）**：manual 起源恢复 run 在途（task=null，仅 graphTestInflight）期间 tick 可并发发射同图调度 run——调度发射路径从不消费 graphTestInflight（A1 前既有缝）。无 thread 碰撞、相位推进正当，代价为同图并发双份副作用；收紧方向＝解冻条件升「图级最新行已终态」+ 调度发射补图级互斥（final review 备案）

## 批 3 收尾 deferred 台账（A2 批 Task 7 汇总自 ledger，2026-11-27 + final review 补录）

- **成员审批决议跨中断不传递（final review Important-1，复合缝）**：聊天流中断恢复时 dispatch 重放=成员循环从头重跑（成员无 checkpoint，设计裁定 5）→ 成员工具新 toolCallId → 预注入「同 id 重放稳定」仅对主循环工具成立 → 恢复行 `[成员:X]` 决议不达重放轮（批准/拒绝后被再次询问，离场场景 10 分钟自动 deny）。安全收敛无悬挂/越权。**修复属设计决策**：成员级稳定键（sessionId+toolName+args 摘要）次级查表——随审批消费批（mobile/desktop 消费接线批）与上条 I-3 双源订阅同批消化——**已随审批消费批消化（2026-11-29）**：approvalPending 加 argsDigest 确定性摘要列（T1，d83c5e61，core 单源 `approvalArgsDigest` sha256 截 16 hex）+ preseedDecision 二级键兜底（toolCallId miss → sessionId+toolName+argsDigest 直通，LWW 覆盖、消费一次失效、voidAll 清二级；desktop T2 49b1f7cd、server 逐项同构 mirror T3 38c0c7d2）
- **mobile UI 消费 session/status + desktop 远程分支接线**：`POST session/status` 端点与 server-face 待审清单透出已就位（A2-T6），mobile/desktop 消费面未接（T6 defer）；**I-3 设计输入**：完整审批视图须双源订阅——approval-request chunk + session/status 拉取（chunk 仅请求时刻推送，status 端点两源不重叠已实证）——**已随审批消费批消化（2026-11-29，T4 76296d41）**：mobile status 补队单点内嵌 loadHistory（挂载/断线重连/finish 定稿重拉）+ 合流去重（toolCallId 单键，chunk 队列在前恢复行追加）+ 流收尾出队收口；desktop `server:sessionStatus` 直通通道 + 远程 status 接真（恒空 P1 简化退役，老端 404 降级空清单）；孤儿 remote-stream/approval-queue 删除清零（全仓零引用核）；遗留见审批消费批台账段（F1/F2 等）
- **T4 Minor ③-⑥**：preseed 早亡残留窗口（内存态，restart 兜底）；窄竞态降级路径缺直测；ghost thread 清扫收敛延迟（探测轮次推进收敛）；终态删 thread 失败幻影按钮 no-op 自愈（均为有界/自愈语义，不阻断）
- **T5 M-1**：`chat-runner.spec:981` 四套件并行 flaky（隔离跑稳绿；多 worker 并行放大时序，对照 [[server-jest-local-full-suite-baseline]] 同性质）
- **T2 Minor 三条**：卡排序瞬态（并行发起序）；StreamBuffer buffer Map 挂载级生命周期（不随流终态清）；两盲区——快照无 members 面 / error 卡无产源（代价有界，记档）
- **T1 Minor ②**：token 预算记账三处少计（粗粒度保险丝语义成立；精确计数天然属批 4 B4）
- **B4 形态（流完整跑完仅落库失败）**：resume no-op、回复内容随内存快照丢失不落库；完整回收需 AIMessage→blocks 逆向映射（现无单源，T4 deferred）——精确计数/落库域与批 4 B4 天然同批
- **resume 轮 requestSystem 不可用**（T4 concern 3）：请求级隐藏系统上下文不持久化，resume 组装走 systemWithSummary；仅影响使用 systemContext 的发送（UI 常规链路不传）
- **server preseed 面 dormant**：服务装配层不可达（论证在 T5 报告），行为钉在桌面 approval.test 5 例 + 源码对漂移守护
- **设计 Non-goals 备案**：per-member 工具覆盖口留结构不接 UI；成员断点恢复不承诺（每轮 thread 仅服务聊天面）；成员循环分层重构留批 5 B2 重估（工具面动态化批）
- **在飞流中删除会话的永久 ghost thread（final review Minor-3）**：自增 sessionId 永不复用 → createdAt ghost 过滤器触不到该形态；修复方向=删会话前先 abort 在飞流（行为变更，另批）
- **deleteProject approvalPending 清理**：final review Minor-2，已随 final review 修复波即修（见 A2 批尾 commit），此处仅记链路

## 批 4 收尾 deferred 台账（B4 批 Task 6 汇总自 ledger，2026-11-28）

- **真实 provider cache_read>0 集成验证未完成**：本机 anthropic key 走代理网关，端点不支持 prompt caching——payload 携标记已由 stub 快照三路径实证（T4 报告）；后续有直连端点时补验
- **真实 provider 流式 additional_kwargs.usage 逐 chunk 增量形态未实证**：若实为累计值会系统性多计缓存计量（clamp 有界）——T5 M-3，后续批做 T4 式探针
- **校准比率持久化**：本批内存级，重启回退基线；spec Non-goal，视效果另批——**已随校准持久化批清偿（2026-11-30）**：llmCalibration 专门表双端成对（desktop DB 6→7 script/v7+ensureTable 幂等 + server 迁移 17_llm_calibration 双库成对）+ 即写 saveCalibrationState/启动回灌 loadCalibrationState（状态恢复非样本重放），EMA 跨重启存续
- **openai-compatible 网关 opt-in 开关**：跑 claude 的网关目前不标 cache_control，不享受但不 400；后续按 provider 开关支持
- **C4 tools 字段消费路由留 B2 批**：本批只做了 vision 字段计数口径层
- **成员循环（member-loop）直调点未接 cacheControl**：现状字节等价，后续批统一接——automation-runner 面：server 侧已随卫生批 T1 消化（`87c8663d`），desktop automation 缺口另立（卫生批重排表 P2）
- **T2: requestBaselineTokens 与 runChatStreamCore 组装重复**（T5 已评估接口变更另议）；visionWarnedSessions Set 无上界（重启清零）；MCP connect 计数态竞态（init 窗口极窄重连自愈）
- **T3: appendRequestContext 无去重守卫**：生产链每轮自 DB 新取历史不可达，防御性
- **T4: conversation 断点 payload 级断言未达 committed 层**（LangChain 升级风险锚）；三族零污染为消息对象级断言；probeSendCost skipForCache 无专项测试
- **T5: T2 组④锚补 calibration 在座变体**（守护盲区，生产形态有 desktop 锚钉）；addStreamReport 早退丢纯缓存 chunk（现实影响趋零）；recordLlmCall 吞错为既有行为 + server 部署 prisma:generate 运维注意
- **server session-send.spec 全量超时未跑**（Windows 临时库开销，定向 202 用例已实证穿过全部新接线）——Task 6 全量跑复现同性质（518s 套级超时族，非新失败形态）
- **校准样本配对口径劈叉（final review F-2）**——recordUsageSample 的 baseline 为单发请求基线而 actual 为 N 步工具循环回合总量（chat.service.ts:2546、server chat-runner.service.ts:1233）→ 工具密集会话比率被抬高，N≥3 步即 clamp 到 3 上界，截断/autoCompact 预算 ~3× 高估过早收紧；随校准持久化批（拆步配对或回合级口径）落——**已随校准持久化批清偿（2026-11-30，commits ae2ae4df/c42af4ad/68e7cf5b/881479e8）**：F-2=首步配对（actual=回合首个 settled run 的 input+cacheRead+cacheCreation 三值，工具循环比率不再 N× 抬高；usage 块 firstRun*Tokens 条件携带——仅多轮首步≠总量入块，单轮场景逐字节等价）；同批落校准 EMA 状态持久化（llmCalibration 双端 + 即写/回灌，见上一条清偿注记）
- **闭环补录（B2 批 Task 5）**：server 面 cache_control 缺口与 context-usage 比率缺口已于 B2 批 Task 6 修复（`90567140`）——B2 批间发现，drift ALERT 显形归因

## 批 5 收尾 deferred 台账（B2 批 Task 5 汇总自 ledger，2026-11-28）

- **成员循环分层重构评估结论：不成立**（A2 deferred「抽共享 agent 循环核」B2 批重估，T4 完整证据链 `.superpowers/sdd/2026-11-28-b2-tool-surface-dynamics/task-4-report.md`）：A2 已单源引擎本体（core runChatStream 733 行）后，两侧宿主壳剩余真实复制面仅 usageOf ~10 行 + 策略对齐段 ~58 行（审批清理粒度/终态时序，双侧注释互指+测试锚在座），vs 抽核测试面 ≥16 文件 ~9411 行重推导——B 侧对 A 侧三处「复用」全是组合非复制，收益不抵成本。**重开触发条件三条**：①任一侧宿主壳新增 ≥30 行同构逻辑（现状可抽面 10 行的 3 倍阈值，对照表增量重跑判定）；②A2 裁定 5 翻转（成员需要 checkpoint/恢复面）；③C1 形状差收敛诉求（成员监控需 cache 计量时 10 行级顺带抽，单独微改不必等整壳评估）
- **C4 tools 路由 UI 提示触发条件**（spec 设计决定 3 备案）：静态表几乎全 `tools: true`，路由短期不触发（防呆性质）；catalog overlay 接入后若高频触发再立 UI 面（warn 日志已在装配四面就位）
- **T1/T6 minors 收口状态**：T1 uitest-ipc 陈旧注释已随 T6 顺带修（`90567140`）；T6 M-1 openai 负锚分层遮蔽（设计非缺陷）、M-2 server 原始口径本地锚缺席（core 单点守护背书）、M-3 锚测试不复位 EMA（无害）、M-4 computeUsageBreakdown 参数面（仅单测消费）——均备案不动
- **已随卫生批消化（2026-11-29，条目撤出，见卫生批台账）**：server automation prompt 任务面三缺口（tools gate 旁路 + cacheControl + calibrationModel，T1 `87c8663d`）；graph-executor.test.ts 2 基线条目（vi.mock 拦截边界根修，T2 `e4477b4e`——根因链与基建结论移存 memory `vitest-mock-alias-inline-core`）

## 批 6 收尾 deferred 台账（C2 批 Task 6 汇总自 ledger，2026-11-29；主线收官批——后续转台账消化）

- **adapter start 事件面精确计时**：工具步 `durationMs` 为近似继承（onToolCall 完成回调点跨度近似，非工具执行精确 wall-clock）——精确化需 adapter 层 start/end 事件对面（工具执行窗口起止埋点），随观测批落
- **Langfuse 双格式导出**：OTel span 树导出已就位（T4），Langfuse ingestion 原生格式导出按需另加（两者数据模型同构，转换层薄）
- **OTel collector 直推/实时上报**：现为文件导出形态（`traces/{runId}.json` 手动触发落本机数据根）——OTLP collector 直推与实时流式上报（运行中推送）未做，接后端观测平台时立项
- **chat 面会话 span**：本批 span 导出仅覆盖 graph run 面——chat 会话级 trace（回合 → 工具 span 树）未接，会话导出诉求出现时随批扩
- **mobile 全轮行 duplicate-key 告警适配 + 展开联动**：C2 批 T3 runNodes 全轮行放开后 mobile 侧若有同 nodeId 多轮行渲染路径，React key 线索为装饰性 skew（重复键告警非功能缺陷）；mobile 面未在 C2 批文件面内，展开联动（桌面 GraphRunTraceView 同款每轮钻取）随 mobile 观测批
- **T4 归属近似边界**：over-cut 方向（同轮 N 工具共用同一 nodeRound 的轮值伪切界）**已随 final review F-1 修复**——归属规则改 llm 锚切段（segmentNodeEvents 单源：llm 轮值回落/恒等即执行实例切界，工具事件归当前段不触发切界；导出面 buildOtelSpanTree 与展示面 attachNodeSteps 同源同修）；under-cut 方向仍存（前实例末轮 < 后实例首批记录轮且后实例整段零 llm 锚时切界不触发，步骤事件并入前实例）——span 树结构闭合不受影响（仅归属轮次近似），精确切界需 per-instance 事件流隔离（观测批候选）
- **T4 F3 swagger additionalProperties**：**已随收尾代清**（attributes 值域声明放宽 string|number|boolean anyOf，openapi.json 重导出，收尾 commit 同载）——无遗留
- **已随卫生批消化（2026-11-29，条目撤出）**：graph-executor 2 基线条目（T2 `e4477b4e`，见批 5 台账撤出注记）；server automation prompt 面三缺口（T1 `87c8663d`）；traces/ 目录清理策略（T4 `937dfdbb`——90 天 mtime cutoff，先例 ensureEventStatMaintenance 同构）

## 卫生批收尾台账（2026-11-29，T1-T5——七批主线收官后首个零散立项批）

> **完成摘要**：五 commit（T1 `87c8663d` → T5），BASE `937dfdbb`。消化八件：
> ① **B2 F-1 孪生三缺口**（T1）：server automation prompt 面 tools gate 旁路 + cacheControl 缺席 + calibrationModel 缺席，逐项 mirror `90567140` 已审形态，`automation-runner.spec` 5 锚 RED→GREEN；
> ② **graph-executor 基线 2 条退役**（T2 `e4477b4e`）：根修=测试基建——vi.mock 拦不到 alias 内联 core 的外部化 import，改 BaseChatModel 子类受控 fake model 经 createChatModel port 注入（基建结论入 memory `vitest-mock-alias-inline-core`），19/19×3 稳定复跑；
> ③ **B4 F-1 终修**（T3 `62b4e389`）：graph 面 usage 闭环断链补齐——executor `cacheTokensOf` 姊妹提取（kwargs 优先/details 兜底，缺席省略语义）+ ports 两字段 + 双端装配透传，per-step llmCallEvent 缓存两列落库闭环；
> ④ **traces/ 90 天清理**（T4 `937dfdbb`）：`traces-cleanup.ts` commons 模块（mtime cutoff，先例同构，单写点 exportTrace 仅触 *.json）；
> ⑤ **info.spec capabilities 常量源断言**（T5）：`toEqual([...CAPABILITIES])` 替代字面清单——三能力增量两次陈旧转红实证后的一行级根修，防并行会话再加能力又转红；
> ⑥ **server eslint config ignores 补 generated**（T5）：`src/generated/**`、`src/relay-admin/generated/**`、`dist/**` 入 ignores——gitignored prisma 产物假红 ~663 出清，repo-wide 1695 → 685 → 732 终态（drift-paired 12 文件回退 +41E+6W 后；余项归档：unsafe-* warn 族 ~508、require-await 102、no-require-imports 19、no-unused-vars 18 等均语义性）；
> ⑦ **desktop vitest Windows 基线 ~115 注记 + 七族归族表**（T4，memory 双文件）；
> ⑧ **core index.ts segmentNodeEvents 注释勘误**（T4）。
>
> ⑨ **unsafe-* 归档段追记（unsafe 类型化批 2026-12-01 收口，T4）**：⑥ 归档的 unsafe-* warn 族 src 面 93 条已全数真类型化清偿（零强转；T1 `6082b42f` commons 27→0 / T2 `89f82c21` querydecoder+repository 查询面 49→0 / T3 `d2246752` 散点收官 / T4 main.ts 处置——脚手架期裸 `/* eslint-disable */` 摘除，auth 段读取真类型化 `JwtSecretConfigShape['auth']`，全 src `npx eslint src` unsafe-* 0 复现）；GA-T4 豁免 3 文件追认列名：`core/graph/checkpoint-store.ts`、`core/graph/db-client.ts`、`core/graph/doc-extract.ts`（规则级定向 disable 在座——prisma 产物/外部库动态面语义豁免，main.ts 第 4 处已随 T4 真类型化处置无豁免）；test 面 unsafe-* 留台账（立项口径 478，收口实测 466——触发=下批顺带）已随 test 类型化批清偿（2026-12-01：466→0，`npx eslint test` unsafe 0 复现——见剩余台账重排表 ✅ 行）+ file-policy 混合分隔符硬化缺口新台账项（T3 review [Info]：os.homedir 路径 Windows 混合分隔符可绕过 blocklist 匹配，潜在安全硬化面）——两件均入剩余台账重排表。
>
> ⑩ **归档类全量清偿追记（lint 清尾批/批 18，2026-12-01 收官）**：⑥ 归档余项全量清偿——test 面 133 条（T1 `2cf8d7ad`）+ src 面 63 条（T2 `99a60735` 行为敏感 9 条真修对 / `c564f6d6` 机械批 46 条+归零锚 / `71b69c30` drift 基线同步），eslint src test 零输出 exit 0 收官锚复现（2026-12-01，本地 bin 直跑——npx 包装层不可用见批 18 final review）；⑥「余项归档…均语义性」历史归档段就此闭环——server eslint src+test 全面归零；剩余台账重排表无 require-await/归档类行（撤行不适用，注记即达成）。final review PASS_WITH_MINOR（零必修）。
>
> 批间新发现入账三件（见下重排表 P2/P3）：desktop automation 反向缺口（T1）——**已随 automation parity 批清偿（2026-11-30）**（desktop 四子面 T1 `98133bba` + server 后两子面 T2 `b0f45ae7` + T3 收尾 drift rebase，重排表 P2 行已撤）、run 行 tokens 未扩缓存求和（T3 语义边界）、cacheTokensOf 第二副本 DRY（T3 M）。

- **并行 vault 会话桌面面欠账（卫生批 final review I-1）**：desktop protocol-package.test 2 红（CAPABILITIES 缺 teamVault + ENDPOINTS 缺 vault 段——其 commit `7360eba5` 未同步字面清单，info.spec 同病第三实例，建议同款 `toEqual([...CAPABILITIES])` 常量源根修）+ 其文件 6 个 prettier 项（root lint exit 1 系于此）——归属并行会话，其收口后核销

## 审批消费批收尾 deferred 台账（批 Task 5 汇总自 ledger，2026-11-29；A2 deferred P1 清偿批）

- **resumeTurn 远程化**：server status 端点仅透出恢复行，远程 resumeTurn（断点续跑轮次）未做——checkpoint 状态远程语义面大，用户拍板留后续批（spec 设计拍板 1：仅 status 透出）——**已随 resumeTurn 远程化批清偿（2026-11-30，commits 322ef7a6/6235a6fe/6a972fba/T4 收尾）**：server chat checkpoint 函数族 mirror+装配注入 → findResumableTurn 等价探测 + status 扩形 resumableTurn（老端 wire 缺席回退 null 逐字节等价）→ POST session/resumeTurn 端点（归属门+archivedAt 门先行 4040，早期失败 session.error 事件帧必达不静默吞，chunk 经 EventBus 透传）→ desktop 路由化接线 + 渲染层 session.error 消费端（T4，本批台账段见下）
- **F1 mobile 恢复行横幅回滚四路径不补回**：startSend/regenerate/editAndResend 回滚 + applySessionError 清队后恢复行不补回，横幅短暂消失——下次挂载/断线重连/finish 定稿重拉补回（自愈窗口内有界）
- **F2 desktop ChatApi.status 远程分支 catch 降级吞瞬时网络错**：`sessionStatus.catch(()=>null)` 降级空清单吞瞬时错——至下次挂载/重连自愈；老端无端点 404 与瞬时网络错同径，细分需错误分类接入
- **断线未重启场景活流挂起不可由 status 补回**：server listRestored 只含恢复行、活流挂起仅 chunk 推送——两源不重叠设计固有面（桌面控制端同口径）；断线重连即恢复（活流 chunk 重订阅）
- **复合索引 (sessionId,toolName,argsDigest) 复合三列键零 SQL 消费者**：最左前缀 sessionId 实有 deleteMany 消费面（migration 14 拆单列后由复合承接）——本批消费在内存面（preseed 二级键注册），三列定点 SQL 扫描面为后续预留，勿误判死列
- **preseed 泄漏角：run() 早期失败不经流 finally voidAll**：assembleContext 抛错等早期失败路径预注入残留至同会话下一轮流收尾才清——双端同角（desktop send/resumeTurn 失败路径同）；残留仅内存 Map，重启兜底，无越权复挂面
- **openapi regen 归属注记**：38c0c7d2（T3）的 openapi.json/sdk 重生成除 /session/status 外同步收编了前批 vault/* 7 路径（其批 openapi regen 受阻顺带补齐，正确但防误归因）
- **M-1 mobile refreshRestoredApprovals 迟到响应窗口无独立时序令牌**（final review 2026-11-29）：断线重连拉取的迟到响应可能与新一轮 live 流交错——当前合流安全性靠幂等+toolCallId 去重+服务端真值行的构造性质兜底（行为无缺陷，final review 判真 deferral）——下一 mobile 批一行顺带补显式时序令牌门
- 卫生批台账既有条目（desktop automation 反向缺口等）不动，仅增本段

## automation parity 批收尾 deferred 台账（2026-11-30；卫生批 P2 清偿批——BASE `46a068e0`，T1 `98133bba` / T2 `b0f45ae7` / T3 收尾）

> **完成摘要**：desktop automation 四子面（runChatStream 增 cacheControl 门控与 calibrationModel 族引用、请求前 requestBaselineTokens 原始基线构造、响应后 recordUsageSample 回写、recordLlmCall 增缓存两列，T1 `98133bba`）+ server 后两子面（baseline 构造 + recordUsageSample 回写 + recordLlmCall 两列，T2 `b0f45ae7`）+ extractUsage 双端成对扩缓存列；drift automation-runner 对镜像完全对称后 rebase 275→338 过账（T2 review 逐行 LCS 证实残留全为已登记改造点+2 行键序差——镜像完全对称后的补装稳态）；重排表 P2「desktop automation 反向缺口」行撤（清偿注记见卫生批台账段）。
>
> **零 deferred**——本批无新增留项（键序差随 rebase 归零；T1/T2 偏差披露均为文档级注记非欠账：maxTokens 缺省不传走 core 兜底预留、server contextWindow provider 层恒 null 无列等已在实现注释写明）。

## 校准持久化批收尾 deferred 台账（2026-11-30；重排表 P1「校准持久化 + F-2」清偿批——BASE `84f8e466`，T1 `ae2ae4df`+fix1 `c42af4ad` / T2 `68e7cf5b` / T3 `881479e8` / T4 收尾）

> **完成摘要**：F-2 首步配对（core usage 块 firstRun*Tokens 条件携带 + 装配面四调用点 actual 改首步三值——工具循环比率不再 N× 抬高，单轮场景逐字节等价）+ 校准 EMA 状态持久化（llmCalibration 专门表双端成对：desktop DB 6→7 script/v7+ensureTable 幂等 + server 迁移 17_llm_calibration 双库成对；即写 saveCalibrationState helper 单份 + 启动回灌 loadCalibrationState——状态恢复非样本重放，EMA 跨重启存续）。
>
> **drift rebase 归因注记（T3 review 移交，T4 过账）**：automation-runner 对子 338→344 过账——残差主成分=server 授权面 db 首参注入多行 printWidth 折行形态差（saveCalibrationState(graphExecutorRuntime().db, …) 5 行 vs desktop 裸 2 行，与 graph-vector-store 在册授权分叉同类），配对/即写段本体近对称（T3 review 逐段 LCS 核实）；rebase 波及的 automation-repository 873→874 容差内预存态识别为非本批账手工回退（parity 批收尾同款裁定）——复跑 0 ALERT exit 0。
>
> **零 deferred**——本批无新增留项（T1 W-1 退化流首步边缘经 T2 知悉消费闭环；T2/T3 各 2M 均为可接受边界备案非欠账；drift 残差随 rebase 消化）。

## resumeTurn 远程化批收尾台账（2026-11-30；审批消费批 deferred 清偿批——BASE `540230a5`，T1 `322ef7a6` / T2 `6235a6fe` / T3 `6a972fba` / T4 `b340c426`+收尾）

> **完成摘要**：server chat checkpoint 面（T1）——checkpoint-store chat 函数族逐行同构 mirror（GLOB `chat-{sessionId}-turn-*` 前缀与 graph run thread 共库隔离）+ chat-runner 装配注入（checkpointer/threadId/resume 分流，desktop streamAndPersist 形态照抄）；探测面+端点+扩形（T2）——findResumableTurn 等价（aborts 门+GLOB 扫+幽灵缝时间窗+就地清扫）+ SessionStatusResult.resumableTurn 可选加形（老端 wire 缺席回退 null 逐字节等价）+ POST session/resumeTurn（归属门+archivedAt 门先行 4040 不触达流面；RESUME_THREAD_LOST 等早期失败 session.error 事件帧必达不静默吞；chunk 经 EventBus message.chunk 透传）+ openapi/sdk 同步；desktop 路由化（T3）——status 远程分支 resumableTurn 拉回（wire 缺席回退 null）+ sessionResumeTurn 适配器；渲染层消费端接线（T4 `b340c426`，T3 review Ruling 条件性强制项）——chat-stream 远程分支兼订 server:event 合并通道，session.error 帧按 sessionId 过滤合成 error chunk，use-chat-send 既有 error chunk 消费端零改动收口（code 映射 toast+流态清口+invalidate+恢复标记重拉；远程 send/regenerate/editResend/resumeTurn 早期失败同缝一并补齐）+ `chat:errors.RESUME_THREAD_LOST` 双语键 + mapIpcError 码表（本地 resumeTurn 裸码 toast 一并收口）+ session-send.spec capabilities 常量源断言根修（T2 移交顺带项——字面清单缺 uitest 三域基线红，卫生批 T5 info.spec 同病先例 `toEqual([...CAPABILITIES])` 常量源根修防复发）。
>
> **drift 事实注记**：checkpoint-store 不在 drift manifest 对子清单（巡检 55 对零 checkpoint 对）——plan「checkpoint-store 对子新增 chat 函数族应同构持平」期望不适用；mirror 同构纪律由 server 侧锚套件守护（chat-checkpoint/chat-resume/chat-resume-degrade/session-resume/session-status 隔离跑），本批 drift 全量 0 ALERT（automation-repository 874/873 容差内预存态同前批口径）。

- **server 独有守卫分叉：graph 运行时未装静默降级（T1 Minor-3）**：checkpoint-store chat 面探测/清理族（chatStoreReady/deleteChatThread/deleteChatThreadsBySession/latestPendingChatTurn）在 executor-runtime 未安装时静默降级（chatStoreReady catch → null 全静默，清理/探测随之 no-op——desktop 无此中介层分叉，desktop 版直连本库无运行时装配概念）。生产装配路径恒安装（chat-runner 经 GraphModule 装配注入），不可达但属「配置错误静默降级」类：无显式报错面，排障仅 warn 日志可循（ABI 降级臂 warn-once sticky 在座，运行时未装臂全静默）。收紧方向=graph 域启动装配校验显式 fail-fast（启动校验族先例）或 chat 面降级 warn 提及连带面
- **session.error 渲染消费窗边界备案**：消费端挂在会话流订阅生命周期（chat-stream onChatStream，pane 挂载期有效）——pane 未挂载期间到达的错误帧不可见，与本地 error chunk 消费窗同口径（本地同窗不可见）；切回会话由 status 快照/streaming 恢复自愈
- **【final review I-1】desktop 被控面（server-face）恢复面双缺**：`electron/domains/server-face/routes.ts:747-763` status 恒三字段（无 resumableTurn）、全域无 session/resumeTurn 路由——**desktop→desktop HD 拓扑轮次恢复双断层重演**（server-face 是 desktop 被控面，与 apps/tianshu-server 无头端对称但本批 spec Goals 字面 scope 仅 apps/tianshu-server）；修法方向=server-face status 面接 desktop checkpoint-store chat 函数族（本地面已在座）+ resumeTurn 路由经 desktop ChatService 直调（本地 IPC 面复用）——后续批，触发条件=desktop→desktop 远程恢复诉求
- ✅ **已清偿——hygiene 收尾批（2026-12-01，commit `b5b6987`）**【final review M-1/M-2/M-5 hygiene 三小项】chat-resume-degrade.spec A 组头注陈旧（「装配不注 saver」「端点无 resumableTurn」被本批推翻）；chat.api.ts:45-49 ResumableTurnInfo 本地重复定义（悖离 RestoredApprovalItem protocol re-export 先例）；checkpoint-store 对子登记 drift manifest（server 锚套件守护替代，文本级 mirror 无自动守护）——三小项已打包清偿（chat-resume-degrade 头注/行注更新为批 13 后现状测试零改动；ResumableTurnInfo 收编 protocol re-export；checkpoint-store 对入册 `graph-checkpoint-store` 基线 diff 131 [FIXED] 固化，56 对 0 ALERT）

## 剩余台账重排（卫生批 T5 收口视角，2026-11-29）

已消化条目自批 4/5/6 台账节撤出（含批 6 两纯引用桩）；存留条目按优先级重排如下，详情仍在各批台账节原文——automation parity 批（2026-11-30）再消化 P2「desktop automation 反向缺口」行（清偿注记见卫生批台账段）；校准持久化批（2026-11-30）消化 P1「校准持久化 + F-2 配对口径劈叉」行（清偿注记见批 4 台账段两行）——P2 现余 run 行 tokens 一件；unsafe 类型化批（2026-12-01）收口新增 test 面 unsafe 类型化与 file-policy 混合分隔符硬化两行，其中 test 面行已随 test 类型化批（批 16，2026-12-01）清偿（表内 ✅）——余 file-policy 混合分隔符硬化一行（src 93 立项面已清偿归档，见卫生批台账段 ⑨ 追记）：

| 优先 | 台账项 | 出处 | 触发条件/时机 |
|---|---|---|---|
| P1 | ✅ **已清偿——审批消费批（2026-11-29，commits 6973d95c..76296d41 + T5 收尾）**：server-face 待审行清单透出 + mobile APPROVAL_RESUME_FAILED 错误码映射 + mobile UI 消费 session/status + desktop 远程分支接线（I-3 双源订阅为设计输入）+ 成员审批决议跨中断传递（成员级稳定键次级查表）——T1 argsDigest 列（d83c5e61）/T2 二级键（49b1f7cd）/T3 server resume-first + session/status 端点（38c0c7d2）/T4 mobile 双源消费 + desktop 远程接线 + 孤儿清理（76296d41），review 全 clean；留项入批台账段（resumeTurn 远程化等——resumeTurn 项已随同名著批清偿 2026-11-30，余项见审批消费批台账段） | 批 2/3 | ~~mobile/远程审批消费诉求出现时成批~~ 已成批交付 |
| P2 | run 行 tokens（sumTokens）未扩缓存求和——仍 prompt/completion 口径（anthropic 裸 input_tokens 不含缓存部分同族） | 卫生批 T3 | monitor 缓存口径扩展批同收 |
| P2 | ✅ **已清偿——test 类型化批（批 16，2026-12-01，commits ae8dc72f / 0b68a8ed / 5ee7dfdf + T4 收尾）**：server test 面 unsafe-* 466→0（立项口径 478→收口实测 466；helper 根修/大面套用/散点收官三 task；`npx eslint test` unsafe 0 + 非 unsafe 133 基线同态复核） | unsafe 类型化批 T4 | ~~下批顺带~~ 已随本批清偿 |
| P3 | cacheTokensOf 第二副本 DRY 收编（executor 姊妹函数 vs emitter 原版——输入形状不同：缺席省略 vs 恒 0） | 卫生批 T3 | 两副本形状趋同时 |
| P3 | file-policy 混合分隔符硬化：os.homedir 等用户路径 Windows 混合分隔符可绕过 blocklist 匹配（先归一化再匹配——潜在安全硬化面，非现行缺陷实证） | unsafe 类型化批 T3 review [Info] | 安全硬化批次顺带 |
| P3 | @BasicAuth basic 策略 operator.id/name 运行时 undefined 缺口休眠披露——条件限定（auth.defaultStrategy=jwt 休眠前提，auth-config.entity.ts:56 实证）未落耐久层（在码注释+roadmap 零记载），下次触碰 auth 面时在码补注一行 | unsafe 批 final review [Minor] | 下次触碰 auth 面顺带 |
| P3 | relay-admin 5 套件 test 类型化批（批 16）CI 首跑核验——本机 config.yml 缺失 import 期基线失败零运行时验证（变更面 runtime 恒等+mock 零变更+team 同 pattern 220 绿三支论证成立，CI 为指定验证器）；首跑红即回头修 | test 类型化批 final review [Minor] | 下次 CI 首跑 |
| P3 | mac CFT 可执行名缺口：chromium 下载链批 17 修复后 mac 臂 downloaded 档仍降级 Edge——CFT mac 可执行名 `Google Chrome for Testing` 不在 EXECUTABLE_NAMES（findExecutable 白名单）；Anti-goal 纪律未顺手扩，mac 支持诉求出现时扩名单+跑 mac 实证 | 下载档批 T1 [披露] | mac 诉求出现时 |
| P3 | js-tiktoken 动态导入 hooks 休眠雷：E2E harness（node 环境）不触发动态导入路径，某 src 面改动若把 js-tiktoken 引入 hooks 执行面会爆——动态导入形态在 vitest hooks 环境的行为未钉 | 下载档批 T2 [披露] | 触碰 token 计数 hooks 面时 |
| P3 | E2E harness shim 手工 curated 维护债：src 面批次合入后 e2e-uitest-smoke.ts 的 core shim/relay 拷贝件不自动跟随（批 12/13 欠账实证——断裂静默直到下次 E2E 跑）；考虑 shim 面清单化或 src 批次收尾加 E2E 冒烟 | 下载档批 T2/T2 review [Info] | E2E 轨流程化时 |
| P3 | C4 tools 路由 UI 提示（批 5）/ Langfuse 双格式导出、OTel collector 直推与实时上报、chat 面会话 span、mobile 全轮行 duplicate-key 适配（批 6）——各自触发条件见原条目 | 批 5/6 | 各自诉求出现时 |
| P3 | B2/B4 及 A1/A2 各 M 级散项与备案：成员循环分层重开（三触发条件）、真实 provider cache_read 直连补验、流式 usage 增量形态探针、openai-compatible opt-in 开关、member-loop 直调点 cacheControl、F-3~F-6/NF-6/NF-11/M-4 等备案 minors | 批 2-6 | 近距离批次顺路消化 |
