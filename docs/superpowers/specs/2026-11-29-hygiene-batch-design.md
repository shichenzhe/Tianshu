# 卫生批（Hygiene Batch）设计（2026-11-29）

来源：主线七批（C1→A3→A1→A2→B4→B2→C2）收官后的 deferred 台账消化——第一批取「明确该修」的功能级缺口与测试基建/基线维护项。用户「继续」授权启动。

## Ruling（范围裁定）

- **校准持久化 + F-2 配对口径劈叉不进本批**：B4 spec 原文「视效果另批」——校准比率至今无真实使用效果实测（本机无直连 anthropic 端点），提前持久化是无据优化；维持延后，触发条件=有真实校准效果反馈或 F-2 劈叉造成可观测误截断。
- 审批消费批（A2 deferred 大项）独立批另行；C4 UI 提示维持触发条件（catalog overlay 接入）。

## Goals

1. **server automation prompt 面三缺口收口**（B2 批间发现的孪生残留，B2 final review F-1）：`apps/tianshu-server/src/modules/automation/automation-runner.ts` 的 collectTools 旁路（tools gate）+ runChatStream 不传 cacheControl + 不传 calibrationModel——三缺口同面一次收口（desktop 面的 B2 T6 修法照抄 mirror：gate 用 core `modelSupportsTools`、cacheControl 严格 anthropic 门控、calibration 与 context-usage 口径对齐）。
2. **graph-executor 基线条目修复**（C2 收尾新立条目，2 失败）：langgraph 1.6.0 真 createReactAgent 的 bindTools 类方法校验 × `vi.mock("@langchain/langgraph/prebuilt")` 对 @tianshu/core 内联执行器 import 不拦截——测试基建修复（mock 边界改真模块路径 or 夹具改用受控 fake model 绕 bindTools 校验面，实现期定），使 2 失败归零并入正常回归面。
3. **F-1 残核核实与修复**（B4 final review F-1 在 C2 per-step 链后的新形态）：C2 T2 已换 per-step 链（recordLlmCall 每轮 usage→monitor-events 缓存字段通道在），核实 executor 采集点的 usage 提取口径（extractTokenUsage 是否读 additional_kwargs.usage 缓存三字段）——缺则补齐使 graph 面缓存计量真正闭环（B4 F-1 终修）；在则记录已闭环证据。
4. **基线维护**：Windows 基线快照 105→117 确定性失败的 memory 再基注记（新增形态族：graph-webhook 真 HTTP×7、e2e-crypto OpenSSL、supervisor SIGTERM 等归族清单）；server `info.spec` capabilities 静态期望更新（补 team+caseLibrary）；server lint 5 既有项处置（修或注记归档）。
5. **traces/ 清理策略**（C2 台账：导出文件无清理——循事件表 90 天先例落清理逻辑）+ 杂项勘误（core index.ts:28 groupByInstance 陈旧注释、B2/B4 台账 M 级散项中成本低者）。

## Non-goals

- 校准持久化、F-2 配对口径（Ruling 延后）
- 审批消费批、C4 UI 提示、Langfuse 双格式、OTel collector、mobile 适配（各自台账触发条件未满足）
- Windows 基线失败的**根修**（本批只做快照注记归族——基线族多为环境性，根修性价比另行评估）

## Anti-goals

- 修复中引入新行为面（三缺口收口严格 mirror desktop 已审形态，零新设计）
- 基线再基掩盖真实回归（117 条逐条归族后才注记，非本批引入的失败才可入基线）

## Constraints

- 双端 mirror（server automation 面修复的测试锚对齐 desktop B2 T6 形态）；drift 收尾记录 ALERT 行数；main 直进/dist 不入 add/TDD/SDD/中文 commit
- 测试基建修复不动产品代码语义（mock 边界/夹具形态变更，断言语义不变）

## Approaches（已选）

- graph-executor 基线修复：A mock 边界改真模块路径（拦截 core 内联 import）/ B 夹具绕 bindTools 校验面 / **实现期 probe 定**（两路径均属测试基建，无产品语义差）
- 其余各项均为台账既定修法照抄，无 approach 分歧

## 验收

- server automation prompt 任务面：tools:false 零注入 + anthropic 缓存标记 + 校准估算三测试锚绿；desktop/server 相关套件零回归
- graph-executor.test.ts 2 失败归零且全量跑不再依赖基线条目豁免
- F-1 残核：graph 面 per-step 事件缓存字段提取口径核实（补齐则测试钉：anthropic 图节点缓存计量入 llmCallEvent）
- 基线快照注记后 desktop 全量「零未归因」口径可复算；traces/ 清理有测试；杂项勘误落盘
