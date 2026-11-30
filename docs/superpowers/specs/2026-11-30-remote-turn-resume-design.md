# resumeTurn 远程化批（Batch 13: Remote Turn Resume）设计（2026-11-30）

来源：审批消费批 T4 披露的 resumableTurn 远程恒缺席。用户拍板：wire=**status 扩形**（SessionStatusResult 加形可选 resumableTurn），端点=**SSE 续跑流**（对齐 server chatSend 形态）。

## Intent 与 Why

HD 单 UI 切远程主机时轮次恢复双断层：①探测面缺——desktop ChatApi.status 本地版返 resumableTurn（checkpoint-store GLOB 扫 pending 轮），远程 sessionStatus wire 恰三字段行无轮次面——远程中断轮的恢复按钮不可见；②执行面缺——desktop resumeTurn IPC（null 重入重放，RESUME_THREAD_LOST 降级链）无远程等价，远程中断轮只能等降级链或彻底丢。审批消费批已清偿恢复行（挂起行）可见可决议，本批补轮次恢复——**恢复行=决议面、轮次恢复=执行面**，两语义互补成完整恢复面。

**重大减项**：server `checkpoint-store.ts` 已在座且已有 `getCheckpointSaver`（graph 域副本，checkpoints.db 落数据根「三目录同根派生」先例）——本批不建新 checkpoint 基建，只把 chat 面接上：装配注入 + chat thread 函数族 mirror（desktop 同名函数族，GLOB 扫形态照抄）。

## Goals

1. **server chat checkpoint 面**：chat-runner 装配注入 checkpointer（desktop :2505 同款 `getCheckpointSaver()`）+ checkpoint-store 增 chat thread 函数族（chatThreadId/latestPendingChatTurn/chatThreadLastCheckpointAt/deleteChatThread/deleteChatThreadsBySession——desktop mirror，GLOB `chat-{sessionId}-turn-*` 前缀与 graph run thread 共库隔离）。
2. **server findResumableTurn 等价 + status 扩形**：ChatRunnerService（或就近域）增探测面（desktop :3124 形态照抄——aborts 门+latestPendingChatTurn+幽灵缝时间窗+就地清扫），session/status 响应扩可选 `resumableTurn`（wire 形状对齐 desktop ResumableTurnInfo 实况；老端无字段客户端回退）。
3. **server resumeTurn 端点**：POST session/resumeTurn（SSE 续跑流——对齐 server chatSend SSE 形态；归属门+archivedAt 门先行；RESUME_THREAD_LOST 远程语义=错误事件面（客户端 toast 同 desktop 语义），不静默吞；恢复轮 chunk 透传同通道）。
4. **desktop host-route 路由化**：chat.api status 远程分支接 resumableTurn 拉回（wire 缺席回退 null）+ resumeTurn 远程适配器（host-route 既有模式照抄——本地 invoke 原通道零变化、远程 server:chatResume 通道+形状转换）。
5. **测试锚**：server（探测面锚/端点归属门锚/SSE 透传锚/RESUME_THREAD_LOST 错误事件锚/checkpoint 注入锚）；desktop（路由化双分支锚——本地零变化/远程拉回与适配器形状）。

## Non-goals

- mobile 面（纯 chunk 消费端，无 resumableTurn/resumeTurn 消费位——恢复面走 chunk 流态+status 拉回已有）
- desktop 本地版行为零变化（本地 invoke 通道原样）
- graph 域 checkpoint 面不动（仅共享 checkpoints.db 文件与 getCheckpointSaver 单例）
- 校准/缓存面（批 12 已清偿）

## Anti-goals

- wire 加形破坏旧端兼容（老 server 无 resumableTurn 字段客户端回退 null——逐字节等价纪律）
- RESUME_THREAD_LOST 静默吞（错误事件面必达客户端）
- 单轮场景行为变化（本地版零变化锚）
- server 新建 checkpoint 基建（checkpoint-store 在座——仅 chat 函数族增补，勿造平行实现）

## Constraints

- mirror 照抄纪律（desktop checkpoint-store chat 函数族逐行同构；wire 形状对齐 desktop ResumableTurnInfo 实况）；注释块随行
- core/protocol 改动后 dist 重建（server/mobile 消费 dist）；drift 收尾记录 ALERT 行数
- main 直进、dist 不入 add、git add 只加自己的文件（并行会话同在 main）、TDD、中文 commit
- 测试基线在册归族（desktop ~115/server 11+/mobile 770，含⑨ member-loop④ 确定性红在册）——相关单跑全绿零未归因
- 禁用 git worktree/junction 对照（历史事故）

## Approaches（已选）

- wire 面：**status 扩形**（选定——单端点双面拉回）vs 独立探测端点（语义纯净但端点面多一个）
- 端点流式：**SSE 续跑流**（选定——恢复过程可见可中断）vs 一次性返回（恢复黑箱）
- checkpoint 载体：**共享 checkpoints.db**（getCheckpointSaver 单例在座，chat-* 前缀 GLOB 隔离——desktop 同款形态）vs 新库（不必要）

## 设计决定（my call）

1. protocol SessionStatusResult 加形可选 `resumableTurn?: {turnKey: string; ...}`——形状对齐 desktop ResumableTurnInfo 实况（builder 读实况定字段集，报告披露差异）
2. resumeTurn 通道名按 host-route 适配器模式实况定（server:chatResume 或端点直连——读实况定，报告披露）；SSE chunk 透传复用 chatSend 通道消费链
3. RESUME_THREAD_LOST 远程语义=端点错误事件（HTTP 面 SSE 错误帧或 4xx 前置——读 server chatSend 错误面实况对齐）
4. checkpoint 落点=server 数据根 checkpoints.db 同文件（graph 域「三目录同根派生」先例——chat-* 前缀 GLOB 隔离；desktop 同款形态）
5. 终态清理双端同构（streamAndPersist finally deleteChatThread——desktop 形态照抄；server 终态轮删 thread 保 pending 探测面语义）
6. 幽灵缝时间窗与就地清扫双端同构（desktop :3124 形态）

## 留给 builder 的

- protocol ResumableTurnInfo wire 字段集精确定形（读 desktop ResumableTurnInfo 实况对齐，报告披露差异）
- server resumeTurn 端点与 desktop IPC resumeTurn 的语义差披露（IPC 直调 vs HTTP SSE——错误面/中止面差异如实披露）
- server chat-runner 装配注入的 threadId 生成与 resume 分流（desktop streamAndPersist 形态照抄）
- 测试桩形态（BaseChatModel 子类 port 注入先例）
- task 切分（writing-plans 阶段）

## 验收

- server 中断轮重启后 session/status 返回 resumableTurn（探测面锚——GLOB 扫 pending 轮+幽灵缝过滤）；老端（无字段）客户端回退 null 逐字节等价
- server resumeTurn 端点 SSE 续跑流：恢复轮 chunk 透传（mock 桩请求面可观测 checkpoint 重放不重执行）、RESUME_THREAD_LOST 错误事件面、归属门 4040
- desktop 远程分支：status 拉回 resumableTurn 渲染恢复按钮、resumeTurn 远程适配器接线（决议/手动按钮路径达）
- desktop 本地版零变化（本地锚）
- 三端 typecheck + drift 零新 ALERT + 相关套件单跑全绿零未归因
