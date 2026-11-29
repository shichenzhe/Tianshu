# 审批消费批（Approval Consumption Batch）设计（2026-11-29）

来源：A2 批 deferred（roadmap P1 :225/:155/:156）——mobile/远程审批消费。用户已拍板三问：desktop 远程分支**仅 status 透出**（resumeTurn 远程化留后续批）；成员稳定键**落库加列**；孤儿审批纯函数**顺带清理**。

## Intent 与 Why

审批（write 工具挂起 approvalPending）的消费面在三端各有断层：①mobile 纯 chunk 单源——断线/冷启动后队列被 `failRemoteStream` 清空且无补拉，待审清单丢失（挂至服务端 10min 超时自动拒）；无头端 session/status 端点缺失（协议注释明示 defer，core `listRestored` 零调用方）。②desktop 单 UI 切远程主机：决议回传与 chunk 透传已通（HD-P2a），但 `ChatApi.status` 远程分支恒返空——远程模式重启恢复的待审**永不可见**。③成员审批决议跨中断不传递：预注入键=单 toolCallId，成员循环不在主 checkpoint 内→resume 重跑生成新 toolCallId→miss→决议丢失（重新挂起，离场 10min 自动 deny）。④无头端镜像 preseedDecision 零调用方（恢复行决议只走续新流，无 resume-first）。

## Goals

1. **无头端 session/status 端点**：server 补端点（返回形状对齐 desktop server-face 版——恢复行清单 `listRestored`，消费 core 既有单源；不含活流挂起——两源不重叠已实证：chunk=活流、status=恢复行）；openapi 同步。
2. **mobile 双源消费**：进会话与断线重连时拉 session/status 补队（恢复行入 live.approvals 或等价渲染位——与 chunk 队列的合流形态实现期定，不双计）；APPROVAL_RESUME_FAILED 已有消费保持。
3. **desktop 远程分支 status 接线**：server.api 增 `sessionStatus` 客户端方法；`ChatApi.status` 远程分支接真（远程待审清单可见 + 决议走已通 approveSession）；resumableTurn 远程恒缺席的现状披露（本批不远程化 resumeTurn——用户裁定）。
4. **成员决议跨中断**：approvalPending 加 `argsDigest` 列（desktop ensureColumn + server prisma 双 schema/迁移成对，B4 T5 惯例；落行时计算摘要——toolName+args 的确定性 hash，形态对齐预注入查询需要）；`ApprovalCoordinator.preseedDecision` 扩二级键（toolCallId miss → `sessionId+toolName+argsDigest` 查表命中）；双端镜像同步（server 侧 preseedDecision 从零调用方接线）。
5. **无头端 resume-first**：server chat-runner 恢复行决议从「只走续新流」升级 resume-first（对齐 desktop `resumeRestoredApproval` 形态——preseedDecision 后 resume，失败降级续新流 + APPROVAL_RESUME_FAILED）。
6. **孤儿清理**：删除 desktop `src-react/domains/ai/server/lib/remote-stream.ts` + `approval-queue.ts`（零消费方纯函数，T17 遗留——用户裁定顺带清理）。

## Non-goals

- resumeTurn 远程化（checkpoint 状态远程语义面大，后续批）
- desktop server-face status 端点的活流挂起扩容（两源不重叠设计维持）
- 审批 UI 重设计（三端横幅形态维持复用）
- approval-remember/pattern 面扩展（已有批过账）

## Anti-goals

- 双源双计（同一待审既从 chunk 又从 status 渲染两份——合流去重必须钉测试）
- 成员稳定键破坏主循环既有 toolCallId 预注入语义（二级键仅 miss 时兜底）
- schema 迁移破坏旧行（argsDigest 可空——旧行无摘要，仅新行可二级查表）

## Constraints

- 双端 mirror（approvalPending 加列/server 端点/chat-runner 恢复面成对）；协议改动三端 typecheck + 契约双锚；drift 收尾记录 ALERT 行数
- preseedDecision 二级键语义：消费一次失效与一级键一致；轮收尾 voidAll 清理覆盖二级残留
- i18n 双语（mobile 新文案若涉及）；main 直进/dist 不入 add/TDD/SDD/中文 commit

## Approaches（已选）

- desktop 远程深度：A 仅 status 透出（选定——resume 面大留后续）/ B resume 一并远程化
- 成员稳定键存储：A 落库加列（选定——跨重启稳定）/ B 纯内存 Map（会话内有效）
- 孤儿函数：A 顺带清理（选定）/ B 留存记台账

## 设计决定（my call）

1. argsDigest 形态：`sha256(toolName + "\n" + JSON.stringify(args))` 截 16 hex——确定性、同参同摘要（对齐 C2 spanId 派生先例的确定性原则）；列可空 + 索引（sessionId 复合查询）
2. mobile 合流去重：status 恢复行入队前按（toolCallId 或 toolName+argsDigest）查 live.approvals 已在场项——在场跳过；chunk 后到同项也经同键去重
3. server status 端点路径对齐 server-face 既有（`session/status` POST——读 server-face routes.ts 实况对齐，报告记录差异）
4. resume-first server 镜像严格对齐 desktop `resumeRestoredApproval` 形态（preseed→resume→降级链），差异点（server 无 RESUME_THREAD_LOST 的 desktop IPC 面）如实披露

## 留给 builder 的

- mobile 拉取时机精确落点（进会话 useEffect/断线重连回调——读 remote-stream 生命周期实况定）
- argsDigest 落行计算点（approval.ts request() 落行处 vs 上游——就近单源）
- server status 端点返回形状字段集（对齐 server-face 版 + listRestored 行形状）
- task 切分（writing-plans 阶段）

## 验收（roadmap 原文 + 补充）

- mobile 断线重连/冷启动进会话后，恢复的待审清单可见可决议（双源合流去重钉测试——同一待审不渲染两份）
- desktop 单 UI 切远程主机：远程重启恢复的待审清单可见、决议达（经 approveSession 既有通道）
- 成员审批决议跨中断传递：中断恢复后成员重跑新 toolCallId 场景，按二级键命中预注入不再重复询问（测试钉）；主循环既有 toolCallId 预注入零回归
- server resume-first：恢复行决议走 preseed→resume（对齐 desktop），失败降级续新流 + APPROVAL_RESUME_FAILED
- 孤儿文件删除后全仓零引用残留
- 双端 mirror 成对 + drift 零新 ALERT + 三端 typecheck
