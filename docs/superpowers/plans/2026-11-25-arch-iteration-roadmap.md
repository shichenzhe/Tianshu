# 架构迭代 roadmap（主流 AI Agent 对比评审差距清偿）

来源：2026-11-24 对比评审（Claude Code / LangGraph 官方范式 / Dify / MCP 生态基准）。
原则：**逐项迭代、不跳项、不遗漏**；每项走 spec（有技术选型分歧才单独过审）→ plan → TDD 实施 → 测试绿 → 单独提交。

## 执行结构

- **主线串行**（A 系文件强耦合 + 依赖链，一项做完才做下一项）：C1 → A3(+C3) → A1 → A2 → B4 → B2 → C2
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
| 批 5 | B2 工具面动态化（视 langgraph 演进裁剪） | M | 主线 | ☐ |
| 批 6 | C2 trace 粒度提升（span 导出） | M | 主线 | ☐ |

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

- **现状**：langgraph prebuilt 工具集静态绑定 → 自研 `mcp-surface-budget` list_tools/call_tool 两跳折叠补丁（`mcp-surface-budget.ts`）；`tool-registry.ts` 模块级单例数组（进程级非请求级）。
- **目标**：升级 langgraph 评估官方动态工具面能力，能原生则退役自研折叠层；registry 改请求级装配快照（MCP 注册/注销不再碰活数组）。
- **验收**：折叠层退役后 MCP 工具调用路径回归测试绿；并发会话 + MCP 重连竞态测试通过。
- **前置**：A1/A2 稳定后再动引擎面。

## C2 · trace 粒度提升（M，批 6）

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
- **→ 批 6 C2 消化**：①node-run-dialog.tsx:50 过时唯一性注释勘误；②多轮节点早期 trace 钻取取末轮全文的粒度语义（trace 钻取粒度本就是 C2 主题）
- **Drop（验证无害/无需动作）**：server eager db-client import（better-sqlite3 12 首次 new 才加载原生绑定，实证无害）、T5 三处顺带格式化、B1 statuses 冗余 guard、B1 rename 丢 oauthToken（update() 不含该列，实证非问题）、B1 降级明文姿态（桌面 OAuth by design）、B1 same-tick 残留（窗口收窄数个量级+失败安全）、B3 并发 upsert 影子竞态（下次检索自愈）、B3 完整打包复验（T7 已完成验证）

## 批 2 收尾 deferred 台账（A1 批 Task 6 汇总自 ledger，2026-11-26）

- **server checkpoint 运行时生效路径**：SqliteSaver 在 server jest/运行时解析到 Electron ABI 的 better-sqlite3（NODE_MODULE_VERSION 149 vs 137）即触发降级（sticky warn-once，降级面闭环）——.native-node 运行时解析 vs Docker 白名单扩容待裁（T2 defer；降级语义已双锚回归钉住）
- **server PG 引擎变体不接 saver**：本批仅默认 SQLite 引擎接 checkpoint，PG 变体（prisma/pg 派生）不装配（ruling defer）
- **M-4 64KB 快照截断回落**：graphRunNode input/output 64KB 截断的快照回落路径挂账批后（T3 review 挂账）
- **NF-6 嵌套 subflow approve 父图无成功路径**：嵌套 subflow 内 approve 挂起时父图缺成功路径（显式裁定 subflow_failed 语义下的备案，T4 备案）
- **NF-11 resumeRun 互斥 TOCTOU 窄窗**：resumeRun 占位与 inflight 判定间存在窄窗竞态（inflight 占位已消主竞态，残余窄窗备案，T4 备案）
- **server-face 恢复行清单透出 + mobile APPROVAL_RESUME_FAILED 错误码映射**：决议链已通，被控面待审行清单透出与移动端错误码映射未做（T5 defer）
- **LangGraph 聊天面全恢复**：聊天面审批恢复走消息级重建折中（挂起行落库+决议续新流），agent 循环级 LangGraph checkpoint resume defer 至 A2（ruling defer）
- **调度器 retry 未接 resume**：调度器失败重试仍全新执行、未接 resumeFromRunId 断点续跑（T3 挂账）
- **F-3 崩溃中断的 resume run 丢失续跑链**：graphTrace 仅在 finishRun 落库——恢复 run 执行中崩溃被启动 sweep 翻 failed 后 trace 为空，resumeChainRunIds 无法回溯祖先 thread，再续跑降级全新执行（approve 图重新挂起、重新审批）。安全性成立（无审批绕过），仅损失断点；可改对原 interrupted 行再决议恢复（final review 备案，低优先级）
- **F-4 checkpoints.db 无容量上限/vacuum**：每节点一 checkpoint（全量 state 序列化）+ deleteThread 后 SQLite freelist 不还文件——长图大输出高水位增长。清理联动与 retention 已约束在库 run 数，实际风险受控；必要时补 per-thread checkpoint 数上限或定期 vacuum（final review 备案）
- **F-5 server 降级态 deleteThreadByRun 静默跳过**：saverUnavailable 时直接 return（desktop 无条件尝试开库删除）——降级进程本不写 checkpoint，跨进程残留交非降态进程清理，良性不对称（final review 备案）
- **F-6 解冻窗口同图并发（F-1 修复取舍残留）**：manual 起源恢复 run 在途（task=null，仅 graphTestInflight）期间 tick 可并发发射同图调度 run——调度发射路径从不消费 graphTestInflight（A1 前既有缝）。无 thread 碰撞、相位推进正当，代价为同图并发双份副作用；收紧方向＝解冻条件升「图级最新行已终态」+ 调度发射补图级互斥（final review 备案）

## 批 3 收尾 deferred 台账（A2 批 Task 7 汇总自 ledger，2026-11-27 + final review 补录）

- **成员审批决议跨中断不传递（final review Important-1，复合缝）**：聊天流中断恢复时 dispatch 重放=成员循环从头重跑（成员无 checkpoint，设计裁定 5）→ 成员工具新 toolCallId → 预注入「同 id 重放稳定」仅对主循环工具成立 → 恢复行 `[成员:X]` 决议不达重放轮（批准/拒绝后被再次询问，离场场景 10 分钟自动 deny）。安全收敛无悬挂/越权。**修复属设计决策**：成员级稳定键（sessionId+toolName+args 摘要）次级查表——随审批消费批（mobile/desktop 消费接线批）与上条 I-3 双源订阅同批消化
- **mobile UI 消费 session/status + desktop 远程分支接线**：`POST session/status` 端点与 server-face 待审清单透出已就位（A2-T6），mobile/desktop 消费面未接（T6 defer）；**I-3 设计输入**：完整审批视图须双源订阅——approval-request chunk + session/status 拉取（chunk 仅请求时刻推送，status 端点两源不重叠已实证）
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
- **校准比率持久化**：本批内存级，重启回退基线；spec Non-goal，视效果另批
- **openai-compatible 网关 opt-in 开关**：跑 claude 的网关目前不标 cache_control，不享受但不 400；后续按 provider 开关支持
- **C4 tools 字段消费路由留 B2 批**：本批只做了 vision 字段计数口径层
- **成员循环（member-loop）与 automation-runner:506 直调点未接 cacheControl**：现状字节等价，后续批统一接
- **T2: requestBaselineTokens 与 runChatStreamCore 组装重复**（T5 已评估接口变更另议）；visionWarnedSessions Set 无上界（重启清零）；MCP connect 计数态竞态（init 窗口极窄重连自愈）
- **T3: appendRequestContext 无去重守卫**：生产链每轮自 DB 新取历史不可达，防御性
- **T4: conversation 断点 payload 级断言未达 committed 层**（LangChain 升级风险锚）；三族零污染为消息对象级断言；probeSendCost skipForCache 无专项测试
- **T5: T2 组④锚补 calibration 在座变体**（守护盲区，生产形态有 desktop 锚钉）；addStreamReport 早退丢纯缓存 chunk（现实影响趋零）；recordLlmCall 吞错为既有行为 + server 部署 prisma:generate 运维注意
- **server session-send.spec 全量超时未跑**（Windows 临时库开销，定向 202 用例已实证穿过全部新接线）——Task 6 全量跑复现同性质（518s 套级超时族，非新失败形态）
- **graph 面 usage 闭环断链（final review F-1）**——graph llm 节点已获 cache_control 断点（T4）但 extractTokenUsage/buildGraphMonitorEvents 不采缓存计量（executor.ts:2022、monitor-events.ts:128）→ graph 场景 llmCallEvent 行 token 低计、monitor 命中率恒 0（anthropic input_tokens 不含缓存部分）；修复面约 4 文件（graph executor usage 提取 + monitor-events 采缓存 + 双端测试），随卫生批落
- **校准样本配对口径劈叉（final review F-2）**——recordUsageSample 的 baseline 为单发请求基线而 actual 为 N 步工具循环回合总量（chat.service.ts:2546、server chat-runner.service.ts:1233）→ 工具密集会话比率被抬高，N≥3 步即 clamp 到 3 上界，截断/autoCompact 预算 ~3× 高估过早收紧；随校准持久化批（拆步配对或回合级口径）落
