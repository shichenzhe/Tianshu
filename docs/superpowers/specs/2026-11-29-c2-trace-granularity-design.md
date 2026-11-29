# C2 trace 粒度提升 设计（2026-11-29）

来源：架构迭代 roadmap 批 6（主线最后一批）+ A3 批 deferred（node-run-dialog 注释勘误、多轮钻取粒度）。用户已拍板三问：步骤持久化=**事件表加关联键**（零新表，monitor 单一数据源）；导出格式=**OTel 基**（Langfuse 双格式后续按需）；多轮钻取=**每轮全文行**（唯一键改 runId+nodeId+round）。

## Intent 与 Why

图 trace 现状止于节点级：GraphRunTraceView 节点行 + graphRunNode 全文行（A3/C3-b 已落每轮行但前端收敛最大 round 消费，早期轮黑箱）；llm 节点内 agent 多步仅 `{name, ok, durationMs}` 摘要，**步骤级计量（token/时序/模型）无持久化**——图面监控事件是 run 尾从 trace 摘要一次性派生（每节点一条、modelId 恒 null、tokens 只取末消息 usage 的低估缺陷）；llmCallEvent/toolCallEvent 与节点/run 零关联；span 级观测导出面为零——与主流 agent 平台（LangSmith/Langfuse）的可观测面差距在此。步骤级**参数/输出**不在本批粒度内（见 Goals 粒度边界）。

关键路径判断：monitor 两张事件表天然是步骤级数据源（每步一条：模型/token/耗时/工具名/ok），缺的只是**与 graphRunNode 的关联键**——补键 + 导出器拼树是最短路径，不新建 span 存储（避免三源并存）。

## Goals

1. **事件表关联键**：llmCallEvent/toolCallEvent 各加可空列 `graphRunId?/graphNodeId?/nodeRound?`（desktop ensureColumn 惯例 + server prisma schema/迁移成对——B4 T5 两列先例）；chat 面事件三列恒 null（零行为变化）。
2. **图面 per-step 事件链（本批最大工作项，builder check 事实修正：现状图面零 per-step 链——run 尾一次 recordGraphMonitorEvents 从 trace 摘要派生，每节点仅一条 llmCallEvent 且 modelId 恒 null、tokens 只取末消息 usage）**：core executor 新建 per-step 记录——LLM 逐轮 usage 采集（runToolNode 循环内每轮 LLM 调用一条，经 ports recordLlmCall 带三键+modelId）+ onToolCall 逐工具落库（recordToolCall 带三键）；替换（非并存）run 尾派生录制——monitor 图面口径迁移为逐事件求和（修现状「只计末消息 usage」低估缺陷，B4 F-1 同族面），聚合面测试按新口径断言。
3. **graphRunNode 每轮行的前端/查询形状**（builder check 事实修正：存储半已随 A3/C3-b 落地——round 列+三列唯一索引+executor 逐轮落行+server 镜像俱在，本 goal 只剩）：`orchestration:runNodes` 收敛放开返回全部轮次行（排序保证同 nodeId 首行=最大 round——旧消费方 find() 仍命中末轮，relay 远端版本 skew 降级消除）；GraphRunTraceView ×N 徽标与钻取按轮适配（每轮全文独立钻取）；node-run-dialog:50 过时唯一性注释消解。
4. **OTel span 导出器**：core 纯函数 `buildOtelSpanTree(runNodes, llmEvents, toolEvents)` —— **traceId = 32-hex 确定性派生 hash(graphRunId)（builder check 事实修正：graphRunId 为 Int 自增非 uuid，直填非法 OTel）**；节点为父 span（attributes：nodeId/name/status/durationMs/tokens/round）、节点内每步为子 span（llm 步：model/promptTokens/completionTokens；tool 步：name/ok/durationMs——**durationMs 为近似值**（adapter 只在完成时刻回调，距上次事件间隔，executor 注释自认），接受近似零改动）；spanId 确定性派生（hash(runId+nodeId+round+stepIndex)——同输入同导出）；导出入口=运行详情弹窗「导出 trace」按钮（JSON 文件落数据根，i18n 双语）。
5. **GraphRunTraceView 节点内步骤展开**：llm 节点行展开区新增步骤列表（每步：工具名/耗时/token/ok 状态点——数据经 runNodes API 单查询携带关联事件，避免 N+1），多轮节点按轮分组显示。

**粒度边界（builder check 问题 5 裁定）**：本批为**计量/观测粒度**——步骤级持久化仅 model/tokens/duration/ok（事件表本无参数/输出列且不加），步骤参数/输出留节点级 input/output；非 LangSmith 式全 I/O 落库。Intent 中「参数/输出」措辞按此修正。

## Non-goals

- Langfuse 双格式导出（OTel 基打稳后按需加）
- OTel collector 直推/实时上报（本批导出文件形态）
- chat 面会话 span（本批 graph 面；chat 面会话本有消息级粒度）
- graph 非 llm 节点内部步骤化（database/http 等节点维持节点级）

## Anti-goals

- 破坏既有 monitor 聚合**面**（聚合功能/查询不回归；数字口径按设计决定 3 迁移并在验收钉新值——相对旧口径上移是修正低估缺陷）
- graphRunNode 既有行的语义丢失（A3 已落的每轮行语义被前端放开消费，老 run 钻取不劣化）
- 自研 span 方言（OTel 字段名/结构严格对齐标准形态）

## Constraints

- 双端 mirror：事件表加列与导出器/查询面 desktop+server 成对（check:drift 基线同步——B2 教训⑤：mirror 面改动在 task brief Files 显式点名 server 侧，收尾跑记录 ALERT 行数）
- 事件表三列可空——旧行/chat 面零迁移零行为变化；server prisma 迁移成对（B4 T5 惯例）
- runNodes API 返回形状向后兼容（新增字段可选，旧 UI 不炸）
- i18n 双语（导出按钮/步骤区文案）；主题变量（禁硬编码色）
- main 直进、dist 不入 add、TDD、SDD、中文 commit

## Approaches（已选）

- **步骤持久化**：A 事件表加关联键（选定——单一数据源/聚合复用/零新表）/ B graphRunNode 内嵌 stepsJson（双源+大 JSON 列）/ C 独立 span 表（三源并存）
- **导出格式**：A OTel 标准 span JSON 为基（选定——Langfuse 等 OTel 消费端通吃）/ B OTel+Langfuse 双格式一步到位（无真实消费端验证，测试面翻倍）
- **多轮钻取**：A 每轮全文行（选定——粒度目标匹配、注释勘误自然消解）/ B 保持末轮+勘误（早期轮黑箱）

## 设计决定（my call）

1. 关联键三列合一组（graphRunId/graphNodeId/nodeRound）而非单 spanId 冗余列——查询拼树直接 SQL/Prisma 关联，导出器不依赖预生成 id
2. spanId 确定性派生（非随机）——「同输入同导出」便于测试与 diff 对比；traceId = 32-hex 派生 hash(graphRunId)（Int 自增非 uuid，builder check 修正）
3. **run 尾 recordGraphMonitorEvents 派生录制移除**（问题 2 裁定）：per-step 链就位后保留会双计；图面聚合口径迁移为逐事件求和——修「只计末消息 usage」低估缺陷（B4 F-1 同族），验收按新口径断言
4. runNodes 全部轮次行排序保证同 nodeId 首行=最大 round（问题 4 裁定）——旧消费方 find() 语义保留、relay 远端 skew 消除
5. 步骤粒度=计量面（问题 5 裁定，见 Goals 末粒度边界）；工具步 durationMs 接受近似（问题 6 裁定——adapter 补 start 事件面记 deferred，精确计时收益不抵 adapter 双端扩面）
6. 导出文件落数据根 `~/.tianshu/<分组>/traces/{graphRunId}.json`（paths.ts 具名函数）；文件写入用既有 IPC 文件面惯例

## 留给 builder 的

- OTel span JSON 的精确字段集（对齐 OTel SDK spans 数据模型的最小可用子集——name/kind/timestamps/attributes/status/parentSpanId 必备，resource/links 可缺席）
- executor 写行点（多轮 insert）与 ×N 徽标 UI 适配的精确形态
- runNodes API 形状扩展（可选字段名）
- 导出按钮落位（GraphRunHistoryDialog vs GraphRunTraceView 工具栏）
- task 切分（writing-plans 阶段）

## 验收（roadmap 原文 + 补充）

- 一次 graph run 可导出完整 span 树（含节点内 agent 步骤）——OTel JSON 结构断言（traceId 32-hex/spanId/parent 关系/attributes）
- **monitor 聚合口径迁移断言**（builder check 问题 2 裁定：run 尾派生录制移除，图面聚合= per-step 事件求和）：聚合面测试全绿且新口径断言钉新值（多轮 agent 节点 token 总量=逐轮求和、modelId 有值）——**数字相对旧口径上移是修正非回归**（旧口径只计末消息 usage 系低估缺陷）
- 多轮节点每轮全文可独立钻取；runNodes 排序保证旧消费方语义（同 nodeId 首行=最大 round）；老 run 钻取不劣化
- chat 面事件三列恒 null 零行为变化（测试钉）
- 双端 mirror 成对 + drift 零新 ALERT
