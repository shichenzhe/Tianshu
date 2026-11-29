# desktop automation 反向缺口批（Batch 11: Automation Prompt Parity）设计（2026-11-30）

来源：卫生批 T1 发现台账项——desktop automation prompt 面不传 cacheControl/calibrationModel。摸底核实为**四子面全缺**，用户拍板范围 **C 完整对称**（双端 automation 面对齐各自 chat 面）。

## Intent 与 Why

B4 prompt caching 与校准的装配面覆盖对照（摸底 2026-11-30）：

| 面 | cacheControl | calibrationModel | recordUsageSample 回写 | recordLlmCall 缓存计量两列 |
|---|---|---|---|---|
| desktop chat（chat.service.ts send） | ✅ B4 T4 | ✅ B4 T5 | ✅ | ✅ |
| server chat（chat-runner.service.ts） | ✅ B2 T6 | ✅ B4 T5 | ✅ | ✅ |
| server automation（automation-runner.ts） | ✅ 卫生批 T1 | ✅ 卫生批 T1 | ❌ | ❌ |
| **desktop automation** | **❌** | **❌** | **❌** | **❌** |

为什么值得补全而非只补两参数：automation 定时任务是**同 prompt 高频重跑**——恰是 B4 校准（EMA 样本积累慢的痛点）与缓存计量（anthropic 前缀缓存的收益在长期任务最大，用量页 automation 场景当前不可见）的优质数据源。结构性约束：`extractUsage` 是 desktop/server 双份在册 drift 对子，desktop 单面扩缓存提取必触发 ALERT——成对改是纪律自然解。

## Goals

1. **desktop automation prompt 面四子面补齐**：runChatStream 增 cacheControl（anthropic 严格 provider.type 门控）+ calibrationModel（恒传族引用）；请求前 requestBaselineTokens 构造 baseline，响应后 recordUsageSample 回写；recordLlmCall 增缓存计量两列。
2. **server automation 面后两子面补齐**：对齐 server chat-runner 已审形态（requestBaselineTokens + recordUsageSample + recordLlmCall 缓存两列）；前两项已在座不动。
3. **extractUsage 成对扩**：双份同构函数扩缓存列提取（input/output → +cacheReadTokens/cacheCreationTokens，usage 块既有字段）。
4. **测试锚**：双端 automation 面——anthropic 断点注入锚（cache_control 经 createChatModel 请求面可观测）/ 校准回写配对锚（baseline 原始口径 + actual=uncached 总和）/ 缓存计量落库锚 / 非 anthropic 逐字节等价锚（cacheControl 缺席）。

## Non-goals

- graph 面（卫生批 T3 已修缓存计量提取口径）/ uitest 面（零 LLM）
- fallback 面（automation 无 fallback 模型）
- C4 tools gate（双端 automation 已在座——B2 T6 第五面）
- 校准持久化（跨重启 EMA 存续——台账既有独立项，触发条件=真实效果反馈）

## Anti-goals

- baseline 回灌已校准数（EMA 自指收敛到 1——token-count.recordUsageSample 契约）
- 非 anthropic 传 cacheControl（缺席=现状逐字节等价纪律；openai-compatible 网关跑 claude 不标）
- 错误轮回写样本（usage 块缺席自然不进——chat 面同款）

## Constraints

- mirror 照抄已审形态零新设计：desktop 照抄 chat.service.ts:2489-2525/:2585-2599；server 照抄 chat-runner.service.ts:1156-1170/:1284-1300（注释块随行——含「3 样本前恒 1」「uncached 总和口径」等契约注释）
- extractUsage 成对改后 drift 对子差异应回落或持平；收尾记录 ALERT 行数（教训⑤）
- main 直进、dist 不入 add、git add 只加自己的文件（并行会话同在 main）、TDD、中文 commit
- desktop 测试基线 ~115 在册归族；server 11+ 基线套——相关单跑全绿零未归因

## Approaches（已选）

- 范围：**C 完整对称**（选定）vs A 最小 mirror（仅两参数，读有据写无源留空转）vs B 仅 desktop（extractUsage drift 别扭）
- baseline 构造：**requestBaselineTokens 单源**（选定——与 chat 面同口径）vs 手工求和（口径劈叉风险）

## 设计决定（my call）

1. automation baseline 构造：`requestBaselineTokens({system, toolDefinitions, history, skipForCache: anthropic 同口径, calibration: 同 calibrationModel 值})`——单轮场景 trim/truncate 实际无操作，但口径与 runChatStream 组装同源，防未来多轮化时劈叉
2. contextWindow/maxTokens 来源：读 automation ctx 与 model 行实况定（model 行 contextWindow 字段在座；单轮几乎不可能触发截断，值仅作预算输入）
3. actual 口径 = usage.input + cacheReadTokens + cacheCreationTokens（uncached 总和——缓存命中时裸 input 系统性偏小，chat 面 :2587-2599 同款注释照抄）
4. recordUsageSample 在 extractUsage 命中且非错误轮时执行；automation 无 fallback 故无 fallbackUsed 排除面

## 留给 builder 的

- 双端 automation-runner 内 baseline 计算点精确落位（runChatStream 调用前、collectTools 之后——toolDefinitions 需先就位）
- 测试形态：双端 automation 套件既有 mock 模型桩（BaseChatModel 子类 port 注入先例——vi.mock 拦不到 alias 内联 core 外部化 import，见 memory）上扩断点/usage 断言
- task 切分（writing-plans 阶段）

## 验收

- desktop anthropic automation 任务请求带 cache_control 断点（测试钉）；响应后校准样本回写（baseline/actual 配对锚——变异验证：删回写锚红）
- 双端 automation recordLlmCall 落缓存计量两列（anthropic 任务非空、非 anthropic 可缺席）
- 非 anthropic 任务行为逐字节等价（cacheControl 缺席——现状锚）
- extractUsage 对子成对同构、drift 零新 ALERT
- 三端 typecheck；desktop/server 相关套件单跑全绿零未归因
