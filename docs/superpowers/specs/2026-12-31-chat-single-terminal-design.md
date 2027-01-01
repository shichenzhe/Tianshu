# 一次发送一次终态 · 模型目录补现役 Claude 窗口 · 中途裁剪真模型探针（设计）

> **会话压缩战线清欠批 4**。三个待定口径来自
> [2026-12-30-session-compaction-hardening-design](2026-12-30-session-compaction-hardening-design.md)
> 三批交付后的延后项（复杂度台账 P3-244 / P3-245 / P3-246）。2026-12-31
> 用户回「按你建议的来」：
>
> - 做：发送中途 `finish` 的根治（ST）、内置模型目录补现役 Claude 的真实窗口（CW）；
> - 做成命令：批 3「中途裁剪生效后副本剥掉思考块」的真模型探针（PB）——本机跑不了
>   （会话走本地代理 + 非 Anthropic 的 key，直连官方 API 回 403），交用户在有
>   Claude key 的环境执行；
> - 不做：编辑重发 / 重新生成的首步溢出恢复（P3-249）、Kimi 报文归类（P3-247）。
>
> 条款代号：`ST`（single terminal）、`CW`（catalog windows）、`PB`（probe），都是这份
> spec 自己的条款号；设计期裁定 `ST-R1`… 在 §10。执行计划：
> [2026-12-31-chat-single-terminal](../plans/2026-12-31-chat-single-terminal.md)。

## 1. 背景

批 3 把「首步溢出恢复用的压缩轮」改成了对控制端静默（C3-19），起因是控制端把
一次发送中途的第一个 `finish` 当作发送结束——移动端在那里收尾并解锁，其后的回答
增量被丢。同样的形态还留在两条存量路径上：

1. **发送前自动压缩的摘要轮**（桌面）：成功时自己的 `finish`，失败时带 `quiet` 的
   `error`（含编排器抛错后补发的那个）；
2. **Stop 续跑**（桌面与无头端）：每个非末轮各推一次 `finish`（HK 批「每轮各推一次」）。

另一个独立问题：内置模型目录收录到 Claude 4.5 为止（20 万窗口）。厂商参考里现役的
Claude——Opus 4.6 / 4.7 / 4.8 / 5 / 5.5、Sonnet 4.6 / 5 / 5.5、Haiku 5.5、Fable /
Mythos 5 / 5.1 / 5.2——都是 100 万窗口，一条都没有收录。目录按归一化后的模型 id 查表
（小写、去路径前缀、去日期后缀、别名表），不做前缀或族匹配；这些模型没手填窗口时落到
131072：约 10.5 万 token 就自动压缩、约 12.5 万就中途裁剪。

批 3 的「裁剪生效后喂给模型的副本剥掉思考块」只离线核过请求体，没有真模型验证
（P3-245，人眼清单第 8 条）。

## 2. 目标、非目标、反目标

**目标**

- ST：一次用户发送——连同它的发送前自动压缩轮与 Stop 续跑轮——对控制端恰好是
  「一段连续的发送态 + 一个终态」。
- CW：现役 Claude 模型没手填窗口时按真实窗口（100 万）生效。
- PB：一条命令在真模型上核批 3 的摘块修法，带离线自检。

**非目标**

- 不改压缩算法、摘要请求与自动压缩策略（阈值仍是生效窗口的 80%）。
- 不动 Stop 续跑的语义：每轮各落一条 assistant 行、各评估一次 Stop。
- 不做移动端的 `notice` 渲染；不做 Anthropic Models API 覆盖层；不给未收录的
  `claude-*` 做族级兜底。
- 不扩首步溢出恢复的范围；不给 Kimi 报文补表。

**反目标**

- 控制端在主进程还在跑的时候看到「发送已结束」（现状）。
- 为了过界引入新的卡死：过界之后没有终态可达。
- 旧控制端连新主机时行为变差。

## 3. 参照做法

- **pi**（本地克隆 1.12.0，`packages/coding-agent/src/core/agent-session.ts`）：
  压缩是独立事件 `compaction_start` / `compaction_end`（reason：manual | threshold |
  overflow），`agent_end` 每次提问只发一次。
- **流式协议的通行形态**：一轮一个事件、整次运行一个结束（Anthropic Messages 每条
  消息一个 `message_stop`；Vercel AI SDK 的 step 事件与最终 `finish`）——凭已有
  了解，未逐个复核。
- **批 3 的先例 C3-19**：恢复用的压缩轮对控制端静默，注释原话「一次发送的流里只有
  一个终态」。
- **模型窗口**：厂商 Models API 的 `max_input_tokens`（本机厂商参考 `claude-api` 技能
  `shared/models.md`）。天枢已有一层运行时覆盖层：桌面连通性探测与无头端模型仓库拉到
  `/v1/models` 后注册，OpenAI 兼容、Anthropic、Gemini、Ollama 四条路都拉；窗口取自
  各家 `/models` 行上的提示字段（`context_length` / `max_model_len` /
  `max_context_length` / `inputTokenLimit`）。Anthropic 的 Models API 把窗口放在
  `max_input_tokens`，提示字段表里没有它——Anthropic 这条路现在只登记「模型存在」，
  不带窗口（CW6 补上）。

## 4. 现状（改动前）

- 终态 chunk 的发射点（两端同形）：编排器 finally 里的 `terminalChunk`、首步溢出暂挂轮
  的 `stop()` / `fail()`、摘要轮编排器抛错后的补发、UserPromptSubmit 被拦截时的 `error`。
- 控制端三处把每个终态当发送结束：
  - 桌面 `src-react/domains/ai/chat/hooks/use-chat-send.ts`：`finish` / `error` →
    `endStream()`（`finishStream` + 重取消息 + 重拉可恢复轮标记）；
  - 桌面 `src-react/domains/project/components/ProjectChatBar.tsx`：一次性监听，
    `finish` / `error` 时失效计划缓存并自解绑；
  - 移动端 `apps/tianshu-mobile/src/store/stream.store.ts`：`sending: false` + 定稿
    重拉；归并函数 `apps/tianshu-mobile/src/logic/remote-stream.ts` 此后丢弃增量
    （active 门）。
- 存量毛刺（台账 P3-244 / P3-232 / P3-233）：摘要尾部残留进下一个气泡；摘要结束到
  回答开始之间停止键消失、发送可用（再发送撞 `CONCURRENT_REQUEST`）；自动压缩后
  真回合结束时计划缓存不再失效；移动端在这两类终态处收尾，后面的回答要重取才看得到。
- 乐观用户消息：桌面 `appendOptimisticMessage` 用负 id 占位、靠重取替换成真行。
  发送前自动压缩发生在用户消息落库**之前**（`send()` 里压缩在前、`persistSendTurn`
  在后），所以中途的任何一次重取都会把它抹掉——P3-232 记的是「一瞬间」，按这次
  的次序读，要到下一次重取（真回合的终态）才回来。
- 转录、钩子、用量埋点、起标题都不经 chunk，不受影响。

## 5. ST：一次发送一次终态

**ST1 协议**：`ChatStreamChunk` 增一个**非终态** chunk
`{ type: "round-end"; reason: "compaction" | "continuation" }`——一次发送里的一轮到头
了、后面还有轮次。终态 chunk（`finish` / `error`）的形状不变，含义收紧为「这次发送
结束了」：一次发送恰好一个，且总在所有 `round-end` 之后。消费端对未知 chunk 类型
静默忽略（同 `notice`）。

**ST2 发送前自动压缩的摘要轮不下发自己的终态**（桌面）：不静默的自动压缩轮里，
摘要轮的 `finish`、带 `quiet` 的 `error`、以及编排器抛错后补发的那个 `error` 都不出
主进程；这一轮结算完（提交或回滚之后）发一次 `round-end(compaction)`，先于同一轮的
任何 `notice`。静默的恢复轮（CH15）不变；手动 `/compact` 不变（它的终态就是这次操作
的终态，不发 `round-end`）。

**ST3 Stop 续跑的非末轮不发 `finish`**（桌面与无头端）：Stop 评估要求续跑、且终态
落定时中止信号未置位的那一轮，不推自己的 `finish`；回合包装层在该轮返回之后、下一轮
起跑之前发 `round-end(continuation)`。评估不续跑、或评估后的收尾窗口里被「停止」的
那一轮照常推 `finish`。回合包装层的所有入口都适用：`send` / `regenerate` /
`editAndResend` / `resumeTurn` / 首步溢出的重跑轮。

**ST4 过界之后一定有终态**：

- (a) 过界之后、下一轮起跑之前被「停止」——包装层不空跑下一轮，补推一个 `finish`
  收场；
- (b) 过界之后本流抛错逃逸（下一轮的预检段抛错、或发送前自动压缩之后的落库段抛
  错）——补推一个带 `quiet` 的终态 `error` 再上抛，让没发起这次发送的控制端也能
  收尾；发起端照旧由 IPC 拒绝收尾，`quiet` 让它不弹第二次；
- 终态一经下发，本流的过界标记作废——同一次发送里不会出现第二个补推的终态。

**ST5 既有终态出口的发射方式不变**：首步溢出暂挂轮的 `stop()` / `fail()`、恢复重跑轮
自己的终态（它就是这次发送的终态）、手动压缩、被拦截的发送，都照旧。

**ST6 桌面渲染层**：`round-end` 到达时——

- 冲掉还没吐出的文本 / 思考 / 成员缓冲并丢弃结果（`StreamBuffer` 没有计时器，残留
  只会在下一次 push 时吐出；做法与切回会话恢复快照时相同——落库行里是完整内容）；
- 当前流式气泡定稿：`finishStream`，随即 `startStream` 开一个新空气泡——发送态
  保持：停止键在、发送不可用、消息上的重新生成 / 编辑不露出；
- 不置 `ended`、不重拉可恢复轮标记（那是收尾动作）；
- `reason === "continuation"`：重取消息（这一轮的 assistant 行已落库，用户消息早已
  落库）；
- `reason === "compaction"`：本端有在途乐观用户消息（ST7）时只把消息查询标脏、不
  立即重取；否则重取；
- 发送进行中到达的 `notice` 同款：有在途乐观用户消息时只标脏，否则照旧重取。原因：
  失败回滚删掉的行，只有重取过的缓存才需要再重取一次去抹掉；过界处没有重取，
  缓存里就没有那些行。

`ProjectChatBar` 不改：一次性监听只在真终态触发。

**ST7 乐观用户消息登记**：登记收在乐观消息的插入助手 `appendOptimisticMessage` 里——
两个插入点（会话页的 `send()`、新任务页哨兵会话的直发）自动登记；`endStream` 与发送
失败时清除。登记只是「本端这次发送的在途乐观消息」的记号，不做内容比对。

**ST8 移动端**：`round-end` 到达时——`sending` 为真：`live` 换成新的一份（下一个
气泡），`sending` 不动；`reason === "continuation"` 或本会话没有在途乐观消息时重拉
history，否则不重拉。`sending` 为假：忽略。归并函数对 `round-end` 不变。

**ST9 无头端**：ST3 与 ST4 同构（无头端没有发送前自动压缩）。SSE、relay 帧、桌面
被控面都是原样透传，不改。

**ST10 快照**：`round-end` 不进流态快照（既有快照累加对未知类型本就不做事）。
过界后、下一轮首个增量前，`chat:status` 回「流式中 + 空快照」，与今天切回会话的
恢复路径一致。

**ST11 兼容性**：

- 旧控制端 + 新主进程：认不出 `round-end`、忽略；也不再收到中途的终态，所以发送态
  不会提前解锁。它的 live 气泡会把摘要 / 首轮回答与后面的回答并成一段，直到终态后
  的重拉——比现状（回答被丢、提前解锁）好。
- 新控制端 + 旧主进程：收不到 `round-end`，行为同现状。
- 不需要三端同批升级。

## 6. CW：内置目录补现役 Claude 窗口

**CW1** 补 15 个条目，`contextWindow: 1_000_000`、`vision: true`、`tools: true`：

| 模型 id             | 输入 / 输出单价（USD / 1M token） |
| ------------------- | --------------------------------- |
| `claude-opus-5-5`   | 4 / 20                            |
| `claude-opus-5`     | 5 / 25                            |
| `claude-opus-4-8`   | 5 / 25                            |
| `claude-opus-4-7`   | 5 / 25                            |
| `claude-opus-4-6`   | 5 / 25                            |
| `claude-sonnet-5-5` | 2 / 10                            |
| `claude-sonnet-5`   | 2 / 10                            |
| `claude-sonnet-4-6` | 3 / 15                            |
| `claude-haiku-5-5`  | 0.1 / 0.5                         |
| `claude-fable-5-2`  | 8 / 40                            |
| `claude-mythos-5-2` | 8 / 40                            |
| `claude-fable-5-1`  | 10 / 50                           |
| `claude-mythos-5-1` | 10 / 50                           |
| `claude-fable-5`    | 10 / 50                           |
| `claude-mythos-5`   | 10 / 50                           |

**CW2 出处**：窗口与能力取自本机厂商参考（`claude-api` 技能 `shared/models.md` 的
Current Models 表，2026-12-31）。价格同处写明的照录；没写明的三条（Opus 4.6 / 4.7、
Sonnet 4.6）取公开发布价，注释标明。Haiku 5.5 超过 10 万 token 的部分单价是 5 倍，
目录只有一档，录 10 万以内那档并注释。

**CW3 只补有出处的**：其它厂商的新型号本机离线核不到，不猜（记台账）。

**CW4 行为提醒**：窗口按真实值之后，这 15 个模型默认要到约 80 万 token 才自动压缩，
费用随之上升；在乎费用的用户在模型设置里把上下文窗口手动调小——模型显式值优先于
目录，这条链路不变。

**CW5 不做**：未收录 `claude-*` 的族级兜底、其它厂商新型号的窗口（记台账）。

**CW6 覆盖层认 Anthropic 的窗口字段**：运行时覆盖层的窗口提示字段表加 Anthropic Models
API 的 `max_input_tokens`。Anthropic 类型的服务商拉到模型清单后，条目从此带真实窗口
（覆盖层给出的字段优先于静态表）；桌面与无头端共用同一个纯函数，一处生效。协议中转站
的 `/v1/models` 多半不回这个字段，行为不变。

## 7. PB：中途裁剪的真模型探针

**PB1 位置与用法**：`packages/tianshu-core/scripts/probe-midrun-trim.mjs`，
`npm run probe:midrun-trim`（在 `packages/tianshu-core` 里跑；依赖仓库根提升的
`@langchain/anthropic`，先 `sync:core` 出 dist）。环境变量：`ANTHROPIC_API_KEY`
（必填）、`ANTHROPIC_BASE_URL`（可选，网关）、`PROBE_MODEL`（缺省
`claude-haiku-5-5`）。不进任何测试套件与 CI。

**PB2 做什么**：用真实的 `runChatStream` + `ChatAnthropic`，一个返回大段文本的工具
`blob`，系统提示词要求连续调用 4 次后回答「done」；`contextWindow` 设小（缺省
24000），每个工具结果约 9000 token——第 3、4 次模型调用前预算超限，中途裁剪生效。
包一层 `fetch` 抓每个请求体与响应 usage，逐步打印：请求序号、带的思考块数、最大
工具结果字符数、输入 token。

**PB3 判定**：流正常收尾，且至少有一个请求满足「更早的请求带过思考块、这个请求不
带、且历史被改写」→ **PASS**。任何 400 → **FAIL**，打印响应体；退路是在
`run-chat-stream.ts` 的 `attemptOnce` 里对 anthropic 族不建裁剪器（`contextWindow` 在场
时它对每个族都会建，`midrun-trim.ts` 看不到模型；主尝试与备选尝试各一处）。
**对照**：把裁剪生效后的那个请求
体原样重发一次、但把思考块放回去——期望 400，证明这把 key / 这个模型上思考块前缀
校验在生效；对照回 200 则结论标 **inconclusive**（校验没生效，PASS 说明不了问题）。

**PB4 离线自检** `--self-test`：脚本内置一个 Anthropic Messages API 的 SSE 桩
（`127.0.0.1` 随机端口；按脚本序列回思考块 + 工具调用，末轮回文本），并模拟前缀校验
（同一个思考块签名在更早的前缀被改写后重放 → 400）。不要 key、不联网；断言 PB3 的
PASS 与对照的 400 都成立。自检验证的是探针自己的机理（抓包、裁剪触发、判定），不是
真模型的行为。

**PB5 花费**：Haiku 5.5 上是几分钱量级；换 Fable 级模型约 1 美元。由用户决定何时跑。

## 8. 协议与数据变更

- `packages/tianshu-protocol`：`ChatStreamChunk` 增一型（纯增量）。
- 数据库：无。配置：无。
- 约定：改 packages 后 `npm run sync:core -w apps/tianshu-server` 刷新 dist（无头端与
  移动端经 dist 消费）。

## 9. 测试策略

- 目录：每个新 id、带日期后缀、大小写、`effectiveContextWindow` 的目录层命中与模型
  显式值优先。
- 桌面主进程：ST2（摘要轮成功 / 失败 / 被停止 / 编排器抛错四路：无终态、
  `round-end(compaction)` 在回滚或提交之后、在 `notice` 之前）；ST3（续跑：首轮无
  `finish`、有 `round-end(continuation)`、末轮一个 `finish`；不续跑 / 收尾窗口被停止：
  `finish` 照发）；ST4 (a)(b)；ST5（手动压缩、静默恢复轮不变）。
- 桌面渲染层：`round-end` 后仍在流式态、旧气泡定稿、新气泡从空开始、缓冲不串；
  `continuation` 重取、`compaction` 有在途乐观消息时不重取；发送中的 `notice` 同款；
  终态后重取替换乐观消息；`ProjectChatBar` 只在真终态失效计划缓存。
- 无头端：ST3 / ST4 同构用例。
- 移动端：`round-end`（`sending` 真 / 假、两种 reason）。
- 探针：`--self-test` 全绿。

## 10. 设计期裁定

设计稿先经一次独立审查（实现者视角，2026-12-31）：只剩一个问题（ST3 是否覆盖回合包装层
的全部入口——是，见 ST3 与 ST5 的措辞），另订正六处与代码不符的描述；由此新增
CW-R3 与 ST-R5。

- **ST-R1 过界用非终态 chunk，不给终态加过渡标记**（台账 P3-244 原记的方向是后者）。
  理由：所有现存把 `finish` 当发送结束的消费方（含没找到的）自动正确；旧移动端连
  新主机只会变好；与批 3 C3-19 是同一个原则。代价：主进程多两处「终态不下发」的
  分支与 ST4 的兜底。若错：退回「终态带标记」要改三端消费方，改动面相当。
- **ST-R2 `reason` 字段**：压缩过界时用户消息还没落库，重取会抹掉乐观消息；续跑过界
  时早已落库。两种过界对重取的需要不同，让 chunk 自己说明是哪一种，比渲染层猜可靠。
- **ST-R3 「只标脏不重取」而不是「重取后把乐观消息补回去」**：后者要判断「真行到了
  没有」，而压缩指令行也是 user 行、图片发送的真行与乐观行的块不同——没有一个不靠
  内容比对的判据。代价：压缩过界后，压缩指令行 / 摘要行与压缩标记要到最后一次重取
  才出现。
- **ST-R4 ST4 (b) 的补推终态带 `quiet`**：发起端会同时收到 chunk 与 IPC 拒绝，`quiet`
  让它只弹一次。
- **ST-R5 乐观消息的登记收在插入助手里**，不在 `send()` 里单独调一次：插入点有两个
  （会话页 `send()`、新任务页哨兵会话的直发），收在助手处漏不掉。
- **CW-R1 只补 Claude**；**CW-R2 三条价格取公开发布价**（见 CW2）。
- **CW-R3 覆盖层加 `max_input_tokens`**：设计初稿以为 Anthropic 服务商没有覆盖层来源
  （并据此把「接 Models API」记为不做），审查核出四条路都拉 `/v1/models`，缺的只是
  这一个字段名。改动是一个表项加测试，收益是 Anthropic 服务商往后出新模型不必等
  目录更新。
- **PB-R1 探针脚本进仓**：人眼清单第 8 条变成一条命令，换适配器版本后可以重跑；
  不接入测试套件（依赖 dist 与根提升的依赖，接进去会脆）。

## 11. 延后项（设计期）

- 移动端不消费 `notice`（自动压缩失败 / 被停止在移动端没有提示）——存量。
- 自动压缩成功后 `["sessions"]` 不失效（P3-232）。
- Anthropic 协议中转站不回 `max_input_tokens` 时窗口仍落静态表或兜底值；未收录
  `claude-*` 的族级兜底；其它厂商新型号的窗口（CW3 / CW5）。
- 发送中途主进程抛错且从没发过终态时，非发起端控制端的流态收尾（ST4 (b) 只覆盖
  过界之后）。
- 窗口焦点等非本批路径触发的重取仍会抹掉在途乐观消息（现状）。

## 12. 执行记录（2027-01-01，清欠批 4）

七个任务（计划 `docs/superpowers/plans/2026-12-31-chat-single-terminal.md`）全部通过评审；整批终审
按领域拆三份、一次修复波、范围化复审按组全过。行为面与本文的出入如下；计划级裁定
`P-1` 至 `P-13` 与延后项见 `docs/architecture/complexity-budget.md` 的 P3-252 至 P3-261。

- **ST2**：预算计划阶段判定「不压缩」、提前收场时也发 `round-end(compaction)`——同一个登记
  点，渲染层不必区分。
- **ST3 的落点**：交给编排器的发射口是回合发射器 `turnEmitter`（五步判定：静默轮不发 →
  该轮要求扣留终态的不发 → `finish` 且未中止且 Stop 评估要求续跑的不发并登记「已扣下」→
  终态将发出时清本流的过界登记 → 发）；`runTurn` 把「本轮 finish 确被扣下」作为事实交回
  （`finishHeld`），回合包装层只按这个事实补推——不依赖「`onContinue` 到终态发射之间只有
  微任务」的调度事实（裁定 P-6）。桌面另在 `runTurn` 的 `.catch` 里兜底（`closeHeldTurn`：
  扣下 finish 之后编排器异常逃逸，补推一条带 `quiet` 的终态——生产不可达）；无头端没有这
  一处（不对称，台账 P3-253）——2027-01-01 补充修复已补上同形 `closeHeldTurn`，两端 `crossings`
  同批改为 `WeakSet`。
- **ST4 补一条——调用方自己必发终态的入口不补推**（裁定 P-8，两端）：审批恢复入口在流失
  败时自己发 `APPROVAL_RESUME_FAILED` 的终态 `error`，包装层在过界后的补推在这里是多余
  的（成双终态）；反过来压掉调用方的那个会让失败静默，不取。做法：按 `AbortController`
  登记的 `callerTerminals` + 入口选项 `{ failureTerminal: "caller" }`（桌面 `send` /
  `resumeTurn` 的第四参；无头端 `run` 的第二参），`closeCrossedSend` 先清过界登记、没登记
  就返回、带标记就返回、否则才发静默终态。IPC 与被控面入口不传。带 `quiet` 的终态 `error`
  因此有三处发射点（手动 `/compact` 的摘要轮、过界后的补推、扣下 finish 后的兜底）。
- **ST6 第一条的做法改为重建缓冲**：过界处把文本 / 思考 / 成员三组缓冲各换成新的，而不是
  `flush()` 后沿用——`flush()` 会把 `lastFlush` 打成当前时刻，下一轮首个增量若落在 30ms
  内会被缓冲到下一次 push 才吐。落库行里仍是完整内容。
- **ST7**：登记只在实际插入时发生（发送那一刻没有消息缓存，就没有乐观行可保护）；清除点
  三个——`endStream`、发送失败、哨兵直发在 `ChatApi.send` 解析后（兜底：生产的三个宿主
  在 resolver 阶段已换绑真会话，终态由换绑后的订阅消费）。
- **ST8 补两点**（整批终审 B）：① 换气泡是**懒的**（`roundEndPending`）——首轮的 `live`
  保留到重拉返回、随 `history` 原子替换；下一轮首个 chunk 先到就先换；不重拉的分支照旧
  立即换。立即换会让首轮回答消失一个网络往返（改动前是无缝的）。② 已读上报按会话去重
  （裁定 P-10）：会话页「已读上报 → 服务端无条件广播 `session.updated` → 重拉」成环是存量
  （三处都从初始提交起就在），本批在移动端一侧断环——同一会话的最大真实消息 id 没有超过
  上次上报的值就不报。只按读码确认、没有真机实证。
- **ST10**：补了一条测试（过界回调里同步调 `status`，断言流式中且快照为空）。
- **CW4 的受益面写准**（裁定 P-11）：100 万窗口只对「上下文窗口」一栏为空的模型行生效——
  桌面新建模型的对话框预填 131072 并落库、移动端编辑时预填并回写，模型显式值优先于目
  录。本批不改对话框缺省值（输出长度上限批的既定裁定、产品缺省值；台账 P3-258 待用户
  定）。要用上真实窗口：把模型设置里的「上下文窗口」一栏清空。
- **CW6 的两个没核过的前提**（台账 P3-257）：清单请求带 `anthropic-version: 2023-06-01`
  时 Models API 是否回 `max_input_tokens`；字段表不分服务商类型——openai-compatible 中转
  站回同名字段也会被当成窗口并赢过静态表。
- **PB1**：缺省模型仍是 `claude-haiku-5-5`，但要一次得到确定结论用
  `PROBE_MODEL=claude-fable-5-2`（见 PB3）；可选 `PROBE_THINKING=adaptive`。
- **PB2**：「第 3、4 次模型调用前预算超限」是近似——第 3 次超预算但两个工具结果都在最近
  两轮之内、改不了，第 4 次才第一次真改写。
- **PB3 加强**（整批终审 C）：厂商参考写明不带 `prefix_mismatch_behavior` 时，Fable 5.1 /
  Opus 5.5 / Sonnet 5.5 / Haiku 5.5 上失败的前缀校验「可能 400、可能不 400」，只有
  Fable 5.2 / Mythos 5.2 对全部账号强制——所以对照请求带确定性开关
  （`anthropic-beta: thinking-binding-controls-2026-08-01` +
  `thinking.block_binding.prefix_mismatch_behavior: "error"`；网关剥头时退回并注明）；对照
  的 400 要分类（含 `bound to a different conversation` 才算前缀校验，只有
  `Invalid signature` 判 inconclusive）；「把思考块放回去」的来源是产生那条 assistant 消
  息的响应（请求 #4 里第三条 assistant 的思考块在任何请求体里都没以未剥形态出现过）；主
  流程 `maxRetries: 0` + SDK 超时 + 总看门狗，读完一个响应就打印一步；PASS 核全部被改写
  的请求；「流正常收尾」按「工具调用恰 4 次且最终文本是 done」判。
- **PB4**：自检从一条 PASS 路扩成 17 个场景的离线场景集（负例：关前缀校验、回 CRLF、对照
  回 500 或挂起、熔断等）；桩缺省回空文本加签名（厂商缺省）。
- **真模型探针没有跑过**（本机环境不是 Claude）：在有 Claude key 的环境跑
  `npm run probe:midrun-trim --prefix packages/tianshu-core`。
