# 校准持久化 + F-2 配对口径批（Batch 12: Calibration Persistence & Pairing）设计（2026-11-30）

来源：批 4 台账 P1 项（roadmap :181/:242）。用户拍板三问：F-2 修法=**首步配对**；持久化=**专门表**（用户裁定独立表，覆盖 controller 的 option 表推荐）；B4 时的「无依据不预做」Ruling 由批 11 接通 automation 样本源 + desktop 重启丢样本的结构性事实清偿。

## Intent 与 Why

两个 Goal 同病根（B4 校准的装配面遗留）：

1. **F-2 配对口径劈叉**：`makeUsageAccumulator.absorb` 把每轮（每步 LLM 调用）usage 累加（agent-chunk-emitter.ts :349-356）——usage 块 input 是 N 步工具循环**回合累计**；而 baseline 只计了首发请求前 payload 一次（chat.service.ts/:chat-runner requestBaselineTokens 单次调用）。工具密集会话（N≥3 步）比率 ≈ N× → clamp [0.3,3] 上界 → 截断/autoCompact 预算 3× 高估过早收紧。契约原文（token-count.recordUsageSample）要求「同一请求发送前对同一 payload 的基线计数」——**首步 LLM 调用才是与 baseline 同 payload 的请求**。
2. **校准重启全丢**：`calibrationMap` 进程内存 Map（token-count.ts:365-366），desktop 一天重启 2-5 次 × EMA 收敛需 10-20 回合样本 → 校准几乎常驻重学期不生效；批 11 接通的 automation 长期任务样本浪费。业界对标（aider 内存态）丢得起（几秒重收敛），天枢丢不起。

## Goals

1. **F-2 首步配对**：core accumulator 暴露首步 usage（runUsage Map 每轮细账已存在），finish() 载荷加形可选扩首步字段（签名不动——B4 T5 EmitterUsage 加形可选兼容先例）；装配面四处调用点（desktop chat / desktop automation / server chat-runner / server automation）recordUsageSample 的 actual 改取首步三值（input+cacheRead+cacheCreation）。
2. **EMA 持久化（专门表）**：core 导出面单源（`calibrationStateSnapshot(): Array<{familyKey, samples, ratio}>` + `loadCalibrationState(entries)`——core 保持零运行时依赖）；双端独立表 `llmCalibration`（每族一行 upsert：familyKey 唯一/providerType/modelName/samples/ratio/updatedAt）；装配面 init 回灌 → recordUsageSample 后即写（fire-and-forget，每采样一次 SQLite upsert 低频）；desktop ensureTable 启动幂等 + v7 版本增量 + server 双 schema 迁移成对。
3. **测试锚**：F-2 工具循环 N≥2 步比率不被抬高锚（mock 逐步 usage——首步配对后期望值精确断言）；持久化回灌存续锚（写入→模拟重启（reset+load）→比率生效）；双端表 mirror 成对锚；单轮场景逐字节等价锚（无工具循环时首步=总账，行为零变化）。

## Non-goals

- 拆步配对（core 引擎逐轮采样回调——改造大热路径开销，已拍板否）
- 拆步 baseline 计数（每步 payload 计数热路径开销）
- 样本流水表（EMA 状态表已足——流水只增不减无消费面）
- mobile 面（mobile 无 LLM 直调链——纯 chunk 消费端）
- 校准比率 UI 透出/手调（未拍板不做）

## Anti-goals

- actual 回灌已校准数（EMA 自指收敛——recordUsageSample 契约）
- 首步配对改变非工具循环场景行为（单轮/纯聊天首步=总账，逐字节等价）
- 持久化写失败静默吞错导致主链路失败（fire-and-forget 自吞——监控埋点同款先例）
- core 引入存储依赖（core 零运行时依赖纪律——持久化在装配面）

## Constraints

- mirror 照抄纪律：core 导出面单源 + 双端装配面同构（desktop/server option 面不同但形态一致）
- db version 6→7（desktop ensureTable 幂等 + script/v7 建表 + 快照指纹不破——发布前并入快照语义按 snapshot-guard 实况；server 双 schema 迁移成对）
- drift 收尾记录 ALERT 行数；core 改动后 dist 重建（server/mobile 消费 dist）
- main 直进、dist 不入 add、git add 只加自己的文件、TDD、中文 commit
- 测试基线在册归族（desktop ~115/server 11+/mobile 770）——相关单跑全绿零未归因
- 禁用 git worktree/junction 对照（历史事故）

## Approaches（已选）

- F-2 修法：**首步配对**（选定）vs 拆步配对（core 改造大热路径开销）vs 回合级近似（不可精确）
- 持久化：**专门表 llmCalibration**（用户裁定）vs option 表 JSON（controller 原推荐——用户裁定独立表）vs 内存态（aider 同款——天枢丢不起）
- 写时机：**每采样即写**（低频，丢失窗口最小）vs 节流定时写（过度设计）

## 设计决定（my call）

1. 首步取值面：EmitterUsage/finish() 载荷加形可选扩（具体形态——自嵌套 first 字段或独立访问器——实现期按「签名即契约勿改」边界取最小侵入式，报告记录）
2. 首步三值 = 首步 run 的 input+cacheRead+cacheCreation（cacheRead/cacheCreation 缺席恒 0 语义不变）
3. llmCalibration 表行 = EMA 状态（非样本流水）：`{id, familyKey unique, providerType, modelName, samples, ratio REAL, updatedAt}`；upsert 幂等
4. 回灌时序：装配面 init（desktop ensureTianshuData 后 / server bootstrap）load 一次；回灌值视作既有 EMA 状态（samples>3 直接生效比率）
5. 无存量迁移面：内存态重启即丢无存量；持久化首启表为空自然从头积累
6. 单轮场景（无工具循环）首步=总账——四处调用点行为零变化（等价锚钉）
7. 校准样本的失败轮/中止轮不采样（usage 块缺席自然不进——既有口径不变）

## 留给 builder 的

- core 首步暴露的精确形态（自嵌套 vs 访问器——按「签名即契约勿改」最小侵入定，报告记录）
- llmCalibration 的 ensureTable 落点与 v7 脚本形态（对齐 v2-v6 先例）
- 双端回灌/即写的精确接线点（desktop 装配面/server bootstrap——读实况定）
- 测试桩形态（BaseChatModel 子类 port 注入先例）
- task 切分（writing-plans 阶段）

## 验收

- 工具循环 N≥2 步 mock 场景：比率不被抬高（期望值精确断言——变异验证：改回回合累计锚红）
- 单轮/纯聊天场景行为逐字节等价（首步=总账锚）
- desktop 重启回灌后比率立即生效（3 样本门槛存续——回灌锚）；双端 llmCalibration 表结构 mirror 成对；ensureTable 幂等
- core 导出面单源、双端装配同构、drift 零新 ALERT、三端 typecheck
