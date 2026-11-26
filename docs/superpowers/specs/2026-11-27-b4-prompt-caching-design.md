# B4 prompt caching + 精确 token 计数 设计（2026-11-27）

来源：架构迭代 roadmap 批 4 + 批 1 deferred（C4 catalog vision/tools 字段消费）。用户已拍板：计数=混合方案具体化（js-tiktoken 本地基线 + usage 回读校准）；缓存覆盖面=chat + graph llm。

## Intent 与 Why

天枢的 token 预算体系（截断/compact 触发/工具面预算）全建立在 `len/2` 估算上（core `history-truncate.ts`，中文场景误差可达 ±40%），长会话截断点漂移、compact 误触发；Anthropic 系 provider 无显式 `cache_control`，长会话+工具循环全额计费。目标：校准计数替换估算（同输入同截断），Anthropic 族显式缓存标记——**前提是前缀稳定性改造**（时间/场景上下文坐在 system position 0 是头号 silent invalidator；旧轮工具输出瘦身改写历史字节同样打掉 messages 缓存）。

## Goals

1. **精确计数**：core 新 `token-count.ts`——js-tiktoken（纯 JS 懒加载单编码）按模型族近似基线 + per-model usage 回读校准比率（llmCallEvent 历史为数据源，内存缓存会话内有效）；截断/compact/surface-budget/tool-output-trim 四消费面全换用；退化路径（tiktoken 加载失败/未知模型族）回退现 len/2 估算
2. **前缀稳定性改造**（缓存生效前提）：时间/场景动态上下文从 system 前缀移至**最后一条 user 消息尾部文本块**（provider 中性，对全部 provider 缓存/上下文友好）；system 拆稳定段（身份/规则/技能，打断点）
3. **Anthropic cache_control**：chat 面（工具集+system 稳定段+conversation 增长点）与 graph llm 节点面（工具集断点+system 静态前缀）；断点预算 4 = tools/system 合并 1 + conversation 增长 1 + 预留 2；TTL 5min 默认（agent 循环 <5min 间隔严格更省）
4. **缓存感知的工具输出瘦身**：Anthropic 族跳过旧轮工具输出瘦身（缓存读 0.1× 比改写前缀重付 1× 便宜），其余族维持现状
5. **usage 闭环**：`cache_read/cache_creation_input_tokens` 计入 llmCallEvent（ensureColumn）+ monitor 展示缓存命中率——验收的 ground truth
6. **C4 catalog 字段消费**：vision 字段消费于 image 块计数面（非 vision 模型 image 块告警/降级口径）

## Non-goals

- 非 Anthropic provider 显式缓存标记（OpenAI auto/Gemini implicit 各自服务端处理，不客户端标记）
- Anthropic `count_tokens` API 进请求热路径（仅诊断用途可选，本批不做）
- graph 非 llm 节点；graph llm 节点的跨 run 缓存承诺（inputs 模板渲染每 run 不同，命中有限——如实披露，主要收益在节点内多步工具循环）
- 校准比率持久化（本批内存级，重启回退基线；持久化视效果另批）

## Anti-goals

- 破坏既有截断语义（非 Anthropic 族路径行为等价）；为缓存牺牲工具输出瘦身的功能价值
- 每请求网络往返计数（延迟回归）

## Constraints

- core 三端共享单份：js-tiktoken 作为 tianshu-core 常规依赖（懒加载，主进程/renderer/test 三面可用）；peer 面不破坏
- LangChain 透传面需实现期验证：`@langchain/anthropic` 的 system content `cache_control`（additional_kwargs）与 tools schema 透传——若 tools 面不支持则合并断点（system 尾块标记覆盖 tools+system，权威口径）
- 双端 mirror（server 同步 ensureColumn/monitor 面）；i18n 双语（monitor 展示文案）
- main 直进、dist 不入 add、TDD、SDD；llmCallEvent 增列走 ensureColumn 惯例
- 同输入同截断：校准比率只在响应后更新，请求前计数确定性

## Approaches（已选）

- **计数**：A 本地库全族精确（Anthropic 无本地库，缺）/ B count API（延迟不可接受）/**C 混合具体化（选定）**：js-tiktoken o200k/cl100k 按模型族映射为基线 + usage 回读校准 per-model 比率——业界主流形态（Claude Code/LibreChat/OpenWebUI 同思路），零热路径延迟，校准后 ~5% 内
- **缓存标记**：ChatAnthropic 经 LangChain additional_kwargs/tool schema 透传（实现期验证），factory 按模型族 gating（仅 Anthropic 族注标记）

## 设计决定（my call）

1. **动态上下文后移落点**：最后一条 user 消息尾部文本块（不用 mid-conversation system message——模型门控面窄且非 provider 中性）
2. **断点形态**：system 尾块断点（覆盖 tools+system）+ conversation 最后 user turn 断点，共 2 个显式（预算留余）；graph llm 节点面同款减 conversation 断点
3. **校准器**：per-model EMA（指数移动平均）比率 = 实测 input_tokens / 基线计数；3 个样本起生效；异常样本（缓存命中导致 input_tokens 偏小）剔除——校准用 uncached 口径：input_tokens + cache_read + cache_creation 总和
4. **IMAGE_TOKEN_ESTIMATE 保留**为退化口径，vision 模型经 catalog 字段校准（多图会话按模型实测占位升级 defer）
5. **C4 tools 字段**消费面本批限定 catalog 完整性展示（provider 页能力徽标），不做工具面路由（B2 批主题）

## 设计决定（builder check 后补定，2026-11-27）

builder check（对照实码）七问全部裁定：

1. **Anthropic 族判定 = 严格 provider.type 门控**（用户拍板）：仅 type=anthropic 注 cache_control/瘦身豁免；openai-compatible 网关跑 claude 不标（不享受但不 400）；网关支持面后续按需加 provider 开关
2. **前缀稳定性改造的真实落点（文档前提勘误）**：时间上下文**已后移**（withTimeBlock 注 user 消息头部，现状已缓存友好，不动）；场景段按会话稳定（不动——移走改语义）；**真正要做的是图编排 requestContext**（每轮带图快照刷新 system）后移至 messages 尾部（同款 user 尾部文本块）；验收「system+tools 前缀字节一致」在图编排会话**也须成立**
3. **校准样本=请求时现场配对**（my call）：发送前基线计数 vs 响应后 usage 进程内存 EMA；键 = provider.type + 模型名（graph 面 modelId 列恒 null 不作键）；llmCallEvent 落库旁证非数据源——Goal 1 原文「llmCallEvent 历史为数据源」作废
4. **计数入口保持同步**（my call）：`ensureTokenCounting()` 异步 init 一次（js-tiktoken 懒加载）后同步读；init 点 = desktop 主进程启动 / server chat-core module init / vitest setup；renderer 本批无消费者不接
5. **「全换用」语义**（my call）：四消费面全族换用校准计数（截断点移动是目标非回归）；既有 len/2 手算断言按新基线更新（改写清单如实披露）；tool-output-trim 阈值换算 token 口径（6000/3000/1000 字符 ≈ 3000/1500/500 token，语义不变量=同输入确定性）
6. **usage 管道走协议扩展**（my call）：@tianshu/protocol usage 块增可选 cacheRead/cacheCreation 字段（向后兼容；emitter 补读 additional_kwargs.usage），前端逐消息面板可见缓存计量——roadmap「cache read token 计入 usage」的完整兑现
7. **vision 消费只做计数口径层**（my call）：非 vision 模型 image 块计数告警 log；发送前置拦截维持既有 deferred（provider-model.md 裁定不推翻）

## 留给 builder 的

- js-tiktoken 编码→模型族映射表精确形态（openai o200k/cl100k、anthropic 近似 o200k、google 近似 cl100k、ollama 本地族回退估算）
- LangChain cache_control 透传的精确 API 形态（additional_kwargs 结构/tool schema 字段）与版本兼容
- monitor 缓存命中率展示形态（复用既有聚合面板）
- graph llm 节点面的 factory gating 落点（A3 ports 的 createChatModel 链）
- task 切分（writing-plans 阶段）

## 验收（roadmap 原文 + 补充）

- 长会话 Anthropic 计费口径下缓存命中：集成测试断言第二次请求 `cache_read_input_tokens > 0`（mock/真实 provider 二选一，报告记录）；monitor 可见 cache read 计量
- 截断点可预测：同输入同截断（校准比率不变时确定性断言）
- 四计数消费面换用校准计数后既有测试绿（行为等价面零回归）
- 前缀稳定性：连续两请求 system+tools 前缀字节一致（时间上下文已后移）断言
- 非 Anthropic 族路径行为等价（瘦身/截断不回归）
