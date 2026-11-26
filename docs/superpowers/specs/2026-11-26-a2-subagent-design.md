# A2 完整 subagent 设计（2026-11-26）

来源：架构迭代 roadmap 批 3（2026-11-24 主流 AI Agent 对比评审 A2 项）+ A1 批 deferred 清偿（聊天面全恢复、server-face 待审清单、mobile 错误码）。用户已拍板：范围全并入；成员循环复用 runChatStream；聊天面恢复手动继续。

## Intent 与 Why

专家团成员当前是**单轮非流式补全**（`dispatch-member-tool.ts` 的 `deps.modelText`——无工具、无循环、无流式），与主流 subagent（Claude Code/LangGraph 范式）差距：成员不能查资料/读文件，主理人拿到的报告是纯文本盲答。目标：成员升级为完整 agent 循环（受限工具集、流式渐进反馈、并行调度），保留 dispatch 兼容协议（主理人模型零感知升级）；同时清偿 A1 deferred——聊天面 agent 循环接 checkpointer（崩溃/重启后手动继续**原流**，替代 T5 的消息级重建折中，T5 持久化面保留用于审批挂起行）。

## Goals

1. 成员可调用工具（验收例：read_file / library_search），多步循环（recursionLimit 保险丝），产出渐进流式可见
2. dispatch 协议兼容：工具名/参数/返回形态不变（主理人 prompt 与既有测试零改动），成员报告仍经 memberReport 块渲染
3. 并行成员调度：主理人一轮回多个 dispatch 调用并行执行（langgraph 并行工具调用天然支持），成员级并发/预算钳制
4. 聊天面 checkpointer：runChatStream 接 saver，**每轮独立 thread**（thread 命名空间含轮次键，输入仍为全量历史——现有截断/compact/编辑重发/server 溢出保护契约零改动，builder check 后用户拍板），流意外中断后重启渲染「从中断处继续」，点击 resume 原流（含审批挂起——决议即 resume 原流，T5 消息级续新流升级为真恢复，续新流降级为 checkpoint 丢失时的兜底）
5. server-face 待审行清单透出 + mobile APPROVAL_RESUME_FAILED 错误码映射（A1 deferred 小尾巴）

## Non-goals

- 成员级 LangGraph checkpointer（成员任务短、易失可接受；runChatStream 接 saver 后成员循环技术上继承但**不承诺**成员断点恢复语义）
- per-member 工具白名单配置 UI（结构留覆盖口，本批默认只读白名单硬编码）
- 成员产出编辑/重发、成员间互调（防递归：成员工具集不含 dispatch）
- B2 工具面动态化（批 5）、C2 trace 粒度（批 6）

## Anti-goals

- 造第二套 agent 循环装配（roadmap 单份化主题；A3 刚收编双份执行器的教训）
- 破坏既有专家团测试与 MemberReportCard 渲染协议
- 聊天面自动续跑（重启后自动发起 LLM 调用——用户明确选择手动继续）

## Constraints

- 双端 mirror（desktop/server 装配对称；工具域、审批域、server-face 面各守 drift/check 惯例）
- runChatStream 是三端共享 core 单份——成员模式经 options 注入面表达，不 fork
- i18n 双语（新 UI 面：继续按钮/成员运行态文案）、主题变量、审批面复用 T5 持久化
- main 直进、dist 不入 add、TDD、subagent-driven（SDD 沿用）

## Approaches（已选 A）

- **A. 复用 runChatStream（选定）**：成员装配注入 system=成员 prompt、history=[task 单消息]、受限 toolDefinitions、成员预算、审批路由到主理人会话。最大复用单份引擎；checkpointer 接入后成员循环天然继承；与 roadmap 单份化一致。
- B. 抽共享「agent 循环核」：分层最干净，但要重构主聊天流路径且与 checkpointer 接入叠加两次动核心——缝风险高，分层重构留给 B2（批 5 动引擎时）。
- C. 成员独立 createReactAgent 直调：最少侵入但造第二套循环装配，违背单份化主题，弃。

## 设计决定（用户拍板）

1. 范围全并入（五 Goals 一次做齐，约 7 task）
2. 成员循环形态 A
3. 聊天面恢复 = 手动继续按钮（与 T4 graph approve 恢复按钮同款交互；审批决议按钮即 resume 原流）

## 设计决定（builder 前裁定，my call）

1. **成员工具白名单**：默认只读集 read_file / library_search / read_skill（工具 kind=read 过滤 + 显式名单双保险）；结构上 deps 注入面留 per-member 覆盖口（`memberTools?: string[]`），本批不接 UI/不落库
2. **防递归**：成员工具集构造时剔除 DISPATCH_MEMBER_TOOL_NAME
3. **成员审批路由**：成员工具调用的审批请求挂主理人会话 sessionId（复用 ApprovalCoordinator + T5 持久化行；argSummary 标注成员名前缀）
4. **流式反馈形态**：memberReport 块增 state（running/done/error）+ content 渐进更新；成员循环 onChunk 经主理人流转发（新 chunk 型 memberUpdate：memberId/content 增量/工具调用步骤摘要）——前端 MemberReportCard 渲染 running 态与工具步骤行
5. **并行钳制**：同请求内 dispatch 并行（Promise.all 天然），成员级 recursionLimit（默认 12，低于主理人 25）+ 成员 token 预算（估算钳制，超限收敛报告并标注）
6. **聊天面 thread 命名空间**：`chat-{sessionId}`（与 graph-{graphId}-run-{runId} 区隔）；checkpoint 清理挂会话删除面（chat thread 全量删）+ 会话无滚动清理（低频长会话增长可控，F-4 同族备案）
7. **聊天面恢复语义**：中断流检测 = runChatStream 启动时对 thread 做 getTuple 探测有 pending（__interrupt__ 或未终态）；「继续」按钮 resume（Command resume 审批决议 / null 重入未完成步）；与 T5 的关系——T5 挂起行保留（审批中心地基），决议路径从「续新流」切到「resume 原流」，续新流作为 resume 失败（checkpoint 丢失）的降级路径
8. **mobile 错误码 + server-face 清单**：协议端点补 pendingApprovals 透出（server-face 现有 status 面扩展）+ mobile mapIpcError 等价面补 APPROVAL_RESUME_FAILED

## 设计决定（builder check 后补定，2026-11-26）

builder check（对照实码）五问全部裁定：

1. **聊天面 thread 模型 = 每轮独立 thread**（用户拍板）：thread 命名空间 `chat-{sessionId}-turn-{turnKey}`（turnKey 在发送时分配，实现记于 assistant 消息行或等价映射，builder 定精确载体）；输入仍全量历史——`add_messages` 累积语义与全量重发不冲突（每轮新 thread 无既有 checkpoint）；会话删除时按前缀批清该会话全部 thread（`chat-{sessionId}-*`）
2. **审批决议 resume 机制 = 重放 + 预注入**（my call）：**不改** tool-gate 审批为 LangGraph interrupt（爆炸半径：chunk 协议/超时语义/abort/server autoDeny 变体全要重写）；resume 从 checkpoint 重放 pending 工具节点 → 工具执行重触发审批 → **决议预注入**协调器（T5 挂起行被预注入消费，立即 resolve）→ 续流。行为上=「决议即续原流」
3. **可恢复谓词 = 仅意外中断**（用户拍板）：崩溃/意外中断留 thread 供恢复；**用户主动停止与审批超时拒绝是终态**——收尾时主动 deleteThread（不出现继续按钮）；有 pending thread 时用户发新消息 = 新消息接管（pending thread 作废清理）。崩溃前部分块随内存 snapshot 丢失，resumed 轮产出单条 assistant 消息行（内容连续性来自 checkpoint 状态，UI 块连续性尽力）
4. **server 范围收窄**（my call，事实修正）：server 是**有意裁剪**专家团/dispatch 的（chat-runner 头注「不移植」）——成员面维持 desktop-only；server 本批只保共享面：runChatStream core 改动编译/行为不回归、恢复通道在其 saverUnavailable 降级态优雅退化、审批模式（autoDeny/manual）不变
5. **成员 saver 显式关**（my call）：成员模式装配显式不注 checkpointer + 守卫测试（成员 thread 永不写 checkpoints.db；聊天 thread 命名空间不被成员污染）——「技术上继承」表述作废，防库无限增长

## 留给 builder 的

- runChatStream 成员模式注入的具体 options 形状与内部分支点（history 单消息/无 fallback/审批 ctx 注入）——以最小侵入为准，报告记录
- memberUpdate chunk 的协议字段精确形状（@tianshu/protocol）
- 聊天面中断检测与 resume 的实现位置（chat.service vs runChatStream 内）及与 T5 ApprovalBanner/挂起行的两源协同
- server/mobile 面的具体通道命名
- 7 task 切分与 SDD brief 结构（writing-plans 阶段定）

## 验收（roadmap 原文 + 本设计补充）

- 成员可调用工具（读文件/library_search）；专家团会话成员产出流式可见；既有专家团测试绿 + 新增 subagent 行为测试
- dispatch 协议不变：既有 dispatch/memberReport 测试零改动通过
- 聊天面：意外中断（模拟崩溃）后「从中断处继续」可恢复原流（工具步不重执行的断言）；审批挂起决议 resume 原流（预注入语义）；主动停止/审批超时不出现继续按钮；pending 时新消息接管
- server 共享面：runChatStream 改动不回归（chat-runner 测试绿）、恢复通道降级优雅、审批模式不变；成员面 desktop-only 维持现状裁剪
