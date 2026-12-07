# 2026-12-06 OM 批（新人可维护性）执行记录

> 设计文档：[2026-12-06-om-onboarding-maintainability-design.md](2026-12-06-om-onboarding-maintainability-design.md)
> 计划：[../../superpowers/plans/2026-12-06-om-onboarding-maintainability.md](../plans/2026-12-06-om-onboarding-maintainability.md)（18 任务）
> worktree：`om-onboarding-maintainability`（基线 ec5f623c，reset 自 fresh——EnterWorktree 默认 origin/main 滞后再现，校验拦截生效）

## 第一段：入口与导读（9 提交，零行为风险）

- [x] T1 `docs/onboarding.md`（`d9a2f543`）——九节：环境/五分钟代码地图/一条消息的旅程（10 层实勘）/三条模板路径/验证矩阵/常见坑/求助地图
- [x] T2 docs 顶层索引 + 根 README 补 `test:e2e:*` 系列/架构树域名对齐/onboarding 链接（双语同步，`13d7eb93`）
- [x] T3 desktop README（三端唯一缺失）+ packages 两包 README+description（`a9056b14`）
- [x] T4 guide.md 三坑修复（路径基准声明/GlobalSidebar×3/迁移注册表形态+库位置）+ CLAUDE.md 对齐 console/face 改名与 v17 注册表（`cfa732be`+`3506ad09`——第 6 步 navItems 残留精确正则复验清零）
- [x] T5 glossary 增补：§八 host 辨析行 + §九核心概念速查八条（`2f922ca5`）——**blocks 块型实勘修正**：非「七型」而是八型（text/thinking/usage/tool_call/image/skill_ref/file_ref/memberReport），且「双份双改」纪律已随 RC 收编过时——现单源 protocol（类型）+ core（实现），三端 blocks.ts 均薄壳
- [x] T6 design/ 13 篇旧域名批替换 61 处（`38b9b2ba`）——映射三词人判（provider-model 的「`data-source` 域连接」为真数据源语义保留）；`server-face.ts`/`routes.ts` 经核实为 face 域实际现存文件名（替换后路径合法）；chat-core 五处行号引用对齐 AR-T5 后结构+挂账项状态注记
- [x] T7 三巨石模块头导读（`3ac8573c`）——chat.service 六块职责地图+五模块委托图+终态裁定注记；session.repo UI 副作用警示挂账；connections 任务史精简
- [x] T8 归档三篇入 docs/archive/（git mv 可回溯）+ server README 剥脚手架营销段改天枢定位头 + mobile README 目录导览与四条防线（`0f7e5fd6`）；**config.yml 裁定变更**：`apps/config/config.yml` 从未入库（worktree 内不存在、全历史无记录）——主树本地 untracked 遗留，按 R2 不动，建议用户自清

## 第二段：低风险清偿（4 提交）

- [x] S1 expert-market 细切（`43937c5b`）——四文件贪心分片 ≤1500 行（mvp-dev-expert-team 单条 3981 行为认知原子不可再切，自成一片）；原文件转聚合点，index.ts 与 SCENARIOS 校验零改动；477 例+三端 typecheck 绿。**事故拦截**：首版脚本把 systemPrompt 内嵌代码的顶格 `];` 误判为数组尾（expert-02 截断至 5101 行丢 3100+ 行）——校验「边界数==slug 数」拦截，恢复重切
- [x] S2 SessionTreePanel 拆 8 文件（`27fe1389`+`a549a887`）——2089→主组件 1131+7 文件（49-331 行）；纯搬家+import 三形态精简（FileWindowResource 三处为 eslint 误报保留）；lint 0/typecheck 0/sidebar 守护 8/8
- [x] S3 server lint P1-1 清偿（`3159257e`）——34 格式错 --fix 清零（diff 审计纯格式）+ CI lint 步恢复（generate 后跑）+ 353 条压制入册 P2-2。**环境教训（CI 注记入档）**：relay-admin prisma generated 未生成时 type-aware 规则假红 1843 错——worktree 全新 checkout 必须先 `prisma:generate`（jest 91 suite 挂同根因，补跑后 149/1557 全绿）；「~190 语义性错误」为过时数字，「subtree 冲突面」在单根历史下不成立

## 第三段：chat-runner 五刀同构（5 提交，2151→964 行 -55%）

- [x] S4b 首刀 `chat-context-assembly.ts`（`d7714960`，370 行）——assembleContext/collectSkills/firstEnabledLlmModelId/buildModeSystem/PLAN_MODE_INSTRUCTION；ChatContextAssemblyDeps 显式注入（prisma/config 派生/permissions+approvals 运行态窄面/lastUserMessageId+runFollowupContext 回调）
- [x] S4c 二刀 `chat-aux-completions.ts`（`77f9f078`，325 行）——polish/autotitle/runFollowupContext/runOwnerName/getUsageBreakdown（STYLE_PROMPTS/aiMessageContentToText/runFollowupDetail 随迁）；ChatAuxDeps
- [x] S4d 三刀 `chat-approval-resume.ts`（`36c3d8e9`，221 行）——审批恢复面八方法；ApprovalCoordinator/PermissionStore 留门面经 deps 下行；this.run 续跑回调倒置；findResumableTurn/resumeTurn 属编排主循环**留门面**（对齐桌面端归属）
- [x] S4e 四刀 `chat-stream-orchestrator.ts`（`d1876080`+`d35577b2` 收尾，492 行）——streamAndPersist/loadFallbackModel/readImageAsDataUrl/runChatStream 包装；服务 re-export 保测试 import 面；aborts/approvals 经 onStreamEnd/voidApprovals 回调；loadFallbackModel 留薄委托（测试直构面）；ChatRunnerRunOptions type-only 回引（边界例外注记，后续可下沉独立模块）
- [x] S4f 五刀 `chat-toolset.ts`（`d35577b2`，147 行）——collectChatToolDefinitions/workflowTools；toolsWarnedSessions 随迁模块级（与既有「内存态可接受」同性质）
- 门面终态：964 行（编排主循环+运行态持有+端点薄委托+注入装配），头注释职责地图+五模块委托图重写
- 每刀验收：server jest 149 suite/1557 例全绿 + tsc 干净（仅存量 TS5101 baseUrl 弃用配置项）逐刀提交

## 验证总账

| 面 | 结果 |
|---|---|
| packages 477 例 | ✅ 全绿 |
| desktop vitest | ✅ 6323 过 + 7 红（**非本批引入双证据**：①基线对照——checkout ec5f623c 无我任何改动跑同样 7 红；②主树合并后同样 7 红（非 worktree 差异））。**2026-12-07 终局定性**（ci-red-triage 批 `9ae5a594`，推翻本表初版「环境红」归因）：file-tools×3 = C1 批 `fe8e88a6`（11-25）漏迁 ToolResult 结构化断言（错误臂已变 `{error,message,code}`，实现防护全部正常）；run-session-view×1 = C2 批 `628a35a1`（11-29）漏更 fixture（`return []` 与新门控自相矛盾）与 react-query 异步等待——**4 个实为陈旧测试非环境红**，已修复；e2e-crypto×1 = 真环境红（vitest 4 对 root 外 packages/*/src 源码的 builtin mock 不传播——root 内 electron/ 正常，root 内外是唯一分野；低阶防线提取 assertNonZeroSharedSecret 导出纯函数直测），已修复；e2e-crypto×1 = 真环境红（vitest 4 对 root 外 packages/*/src 源码的 builtin mock 不传播——root 内 electron/ 正常，root 内外是唯一分野；低阶防线提取 assertNonZeroSharedSecret 导出纯函数直测），已修复；binary-resolver×2 = 下载归位用例漏裹 withArch（cftPlatformName 读真实 process.arch，ARM 机器上 linux 场景错配）——「缺浏览器二进制」为误归因，已修复（318dc808）。**CI 三处 Test 红的终局另案**：修复后 CI 仍红，终局根因 = CI node 22 vs 开发态 26 原生模块 ABI 错配（255 例 node-22-only），用户裁定 CI 升 node 26（f1d89dd9） |
| server jest | ✅ 149/1557 全绿（每刀+终态） |
| server lint | ✅ 0 错（P1-1 清偿） |
| e2e:server | ①-⑤ 段全 PASS（chat 双链路/团队鉴权/用例库/vault 明文不落盘）；⑥ server Playwright 批超时——**主树同样超时**（非 worktree 差异），与 desktop binary-resolver 红同族：本机 chromium/OpenSSL 环境态既有问题，登记主树行动项（非本批引入，基线对照成立） |
| drift | 本批不动双份文件，check:drift 不受影响 |

## 偏差与裁定实录

1. R6 worktree 纪律执行中三处方案内调整（均有据）：
   - S4a「运行态归位」收敛为五刀 deps 回调内嵌（桌面端 StreamDeps 同构实证：isStreaming/onStreamEnd/voidApprovals 全回调——运行态天然属门面，无需独立 Runtime 类型）
   - findResumableTurn/resumeTurn 留门面（桌面端归属同构）
   - lint 假红根因（generated 缺失）与 jest 失败同源，补 generate 后同清
2. 执行中事故全部当场拦截零残留：expert-market 数据截断（slug 数校验）/ SessionTree glob 误删 Panel（即恢复）/ import 清理器三处 bug（双层花括号/多行正则吞括号——修复脚本补回后 jest 全绿复验）
3. Task 0 基线冒烟的管道假绿（`npm run test | tail` 吃退出码）在二段发现并修正——后续全部用 rtk proxy 拿真实退出态

## 第四段挂账（spec §5 H1-H9 登记，另批裁定）

session.repo UI 剥离 / ChatInput+GraphEditorView 拆分 / server automation 域 / mobile 千行路由页 / SessionTree 主组件内部 42 hooks / IPC 注册集中化 / P2-2 353 条 eslint-disable / generated 入库形态 / sessions.store 并发守卫测试。
