/**
 * @tianshu/core：天枢双仓共享核心逻辑包（chat 纯函数实现）。
 * - mirror 仓内经 alias 消费 src 源码（vite 顶层/主进程、vitest、tsconfig
 *   paths 四处登记——同 @tianshu/protocol，vite-plugin-electron 的 main
 *   构建是独立实例，顶层 alias 不传递）；
 * - tianshu-server 仓经 npm file: 消费 dist 产物（build 前置协议包构建，
 *   其 d.ts 经本包 tsconfig paths 解析——src 源码映射会把协议源文件拉入
 *   编译范围触发 rootDir 溢出，故映射 dist）；
 * - 类型/常量契约在 @tianshu/protocol，本包只承载实现；包内模块仅依赖
 *   协议包 + @langchain/core + @langchain/langgraph（runChatStream，RC-T4）
 *   + zod/date-fns（graph-schema/schedule-schema，GA-T2）+ 包内相对
 *   （闭包自洽准入，RC-T3/T4、GA-T2）。
 */
// B4 批（prompt caching + 精确 token 计数 §6 项 1）：js-tiktoken 基线
// 计数 + per-model-family usage 回读 EMA 校准（校准比率应用面在消费方；
// estimateTokens 退化口径单源在 token-estimate，经 history-truncate
// re-export——两路径不同名导出，无 barrel 星导冲突）
export * from "./token-count";
// blocks 纯解析（零 LangChain）与 LangChain 回喂转换分模——渲染层/mobile
// 深路径只引前者；barrel 星导两者合计与拆分前导出面不变
export * from "./blocks";
export * from "./blocks-to-messages";
export * from "./monitor-events";
export * from "./monitor-stats";
// C2 批 Task 4（trace 粒度 2026-11-29）：OTel span 树导出器纯函数——
// graph run 三行集（graphRunNode + 两事件表）→ 节点父 span + 步骤子
// span（id 确定性派生、环图重入以事件行 id 入 hash 免撞）；desktop
// exportTrace 通道与 server automation/exportTrace 端点同源消费
export * from "./otel-export";
// C2 批 Task 5（trace 粒度 2026-11-29）：runNodes 展示侧步骤直挂纯函数——
// 两事件表批查行按 T4 切界归属规则挂 graphRunNode 行（segmentNodeEvents
// 切界单源直用；纯工具节点零 llm 锚才退化 groupByInstance 兜底）；
// desktop orchestration:runNodes 与 server automation/runNodes
// 同源消费
export * from "./node-step-rows";
export * from "./workspace-files-scan";
export * from "./history-truncate";
export * from "./tool-output-trim";
// 会话压缩加固批 3（2026-12-31，CH16）：回合中途的确定性裁剪——createReactAgent
// 函数形 prompt 每次模型调用前的预算检查（超预算先截旧工具结果、再丢最旧整轮；
// 只影响发给模型的副本）与 LangChain 消息级 token 计数；运行时只依赖
// @langchain/core/messages 的消息类与包内的计数 / 瘦身函数
export * from "./midrun-trim";
export * from "./param-merge";
export * from "./error-classify";
// 会话压缩加固批 3（2026-12-31，CH14 / CH15）：上下文溢出识别（各家上游溢出
// 文案的模式表，逐条取自 pi；先排除限流类）与首步溢出判据（未中止 + 溢出
// 码 + 零可见块）——classifyError 与两端回合编排器同源消费；零运行时依赖
// （只引协议包类型）
export * from "./context-overflow";
export * from "./time-context";
// B4 批 Task 3（前缀稳定改造）：requestContext 后移装配（appendRequestContext，
// 接替已删除的 mergeRequestSystem——图编排快照注最后一条 user 消息尾部文本块）
export * from "./request-context";
// B4 批 Task 4（Anthropic prompt caching）：cache_control 断点装配纯函数
// （system 尾块覆盖 tools+system + conversation 最后 user turn +
// isAnthropicFamily 引擎侧二次门控）——run-chat-stream/graph-executor
// 双面消费，desktop factory anthropicCacheControl 装配辅助单源
export * from "./cache-breakpoint";
export * from "./scenario-prompt";
// 输出长度上限「识别并明说」（2026-12-27）：模型输出结束原因的归一函数——
// 四家适配器字段名与取值各不相同，聊天回调追踪器与工作流 LLM 节点共用；零依赖
export * from "./llm-stop-reason";
// 会话压缩加固批 1（2026-12-30，CH2）：摘要轮验收判定纯函数——按回合结局
// 判 被停止 / 模型出错 / 被截断 / 没有正文 / 成功（裁定 R8 单份），桌面
// chat.service 压缩轮与无头端 ChatRunnerService.compact 同源消费；零依赖
export * from "./compaction-verdict";
// 会话压缩加固批 2（2026-12-31，CH9–CH13）：压缩计划（保留窗口切点 + 待摘要范围）、
// 对话文本化与摘要输入的预算适配、摘要提示词、文件清单的纯函数——两端服务层
// 压缩段的前置段同源消费（入口 prepareCompaction / withFileLists）；零运行时
// 依赖（只引包内的 token 计数函数与协议包类型）
export * from "./compaction-summary";
// 输出长度上限：聊天流的回调追踪器（挂 streamEvents callbacks，只读）
export * from "./agent-stop-reason";
export * from "./agent-chunk-emitter";
export * from "./run-chat-stream";
export * from "./run-session";
export * from "./run-session-context";
// GA-T2：编排纯逻辑 + graph/schedule zod schema 全量入包（controller
// ruling 3；schedule-schema 为 schedule.ts 的闭包随行件）
export * from "./graph-schema";
export * from "./graph-inputs";
export * from "./schedule-schema";
export * from "./graph-compiler";
export * from "./graph-prompt";
export * from "./graph-http-guard";
export * from "./crypto-envelope";
// 备份档口令加密（安全审查 2026-11-02 剩余待办 1）：scrypt 派生 +
// AES-256-GCM 档级流式加密，tsbak:v1 自描述头（旧明文档零迁移兼容）
export * from "./backup-archive-crypto";
export * from "./schedule";
// 批3A（automation-scheduled-tasks §6-4/6-6）：重试指数退避 + 错误分类
// 可重试面 / 每日统计 rollup 聚合桶——双端调度器同构消费单源
export * from "./automation-retry";
export * from "./automation-rollup";
// automation/library 路由化批（2026-11-10）：健康度总览聚合纯函数 +
// AutomationStats wire 类型单源（桌面主进程 IPC 聚合与渲染层远程态
// 适配器双消费；mobile 深路径可用）
export * from "./automation-stats";
// E2E-T1：relay 端到端加密核心（X25519+HKDF+GCM 信封+重放窗口，纯
// node:crypto；信封/握手 kind 常量为跨仓单份 wire 契约）
export * from "./e2e-crypto";
// relay 多租户（spec §5.4）：access token 续期阈值判断纯函数，四端共享
export * from "./relay-credential";
// PL-1：个性化 prompt 拼接 + config 纯常量段入包（server 读侧与 chat
// system 注入同源消费；option 行解析 fromAppOptions 含 option-store
// 依赖留消费方，不随行）
export * from "./personalization-config";
export * from "./personalization-prompt";
// P6 预算治理（批9 2026-11-05）：画像注入预算裁剪纯函数（桌面
// assembleContext 消费；前端不依赖，主进程与 core 测试同源）
export * from "./personalization-budget";
// A7：计划视图筛选引擎 + 日期基础下沉（桌面 src-react 改 re-export，
// 移动端消费 dist；农历/月历网格/甘特留桌面本地，lunar 不进本包）
export * from "./plan-view-engine";
export * from "./plan-date";
// A2：专家市场静态数据（12 分类分片 + 聚合 + toCreateParams 纯函数，
// 零依赖纯数据——聚合进 barrel 安全：不拖 Node 侧依赖进 renderer；桌面
// src-react 原位 re-export，被控面 marketList/marketDetail 端点消费）
export * from "./expert-market";
export * from "./tool-alias";
// GA 系（混合检索 Task 1）：检索纯逻辑入包——tokenize/rankBm25/rrfFuse
// （FTS5 否决 pivot 内存 BM25），mirror vitest 单测 tests/core/ 同源消费
export * from "./retrieval";
// 批2（library-rag §6 P0-1/P1-2）：资料库写侧向量化编排收编三端单份
// （db/embed/upsert 必填注入面，两端薄壳接线）——分块本体即上项 chunkText
export * from "./library-vectorize";
// 批5（provider-model §6 项 1b/5/7）：内置模型目录（窗口/价格/能力 +
// effectiveContextWindow 四层兜底）与模型类型启发式（桌面/移动双份收编）
export * from "./model-catalog";
export * from "./model-type";
// 批7（skills-tools-mcp §6-3/6-6 + security P1-3）：MCP 折叠预算会话级
// 自适应纯函数 + toolPermission 参数级 pattern 匹配/记忆查表单源（双端
// tool-gate 装配与桌面审批横幅建议同源消费）
export * from "./mcp-surface-budget";
export * from "./permission-pattern";
// 审批消费批 Task 1（2026-11-29）：审批参数摘要单源（sha256(toolName\n+
// JSON.stringify(args)) 截 16 hex）——成员审批决议跨中断传递稳定键三要素
// 之一，双端 ApprovalCoordinator.request 落行时计算，T2 查表/T3 端点消费
export * from "./approval-args-digest";
// C1 批（结构化工具错误协议 2026-11-25）：ToolResult 判别联合 + 构造/
// 判定/转文本三纯函数——工具错误不再混入 string 通道，后续工具域
// （桌面 + server）同源消费
export * from "./tool-result";
// A3 批（graph 执行器单份收编 2026-11-25）：graph-executor 主体自
// desktop/server mirror 平移入包——全部宿主依赖（prisma/BrowserWindow/
// Notification/Log/commons/paths/automation-runner/provider-runtime/
// security/skill-loader/monitor/vector-store/db-client/doc-extract/
// acs3-sign/datasource-resolver）收敛为 GraphExecutorPorts 注入面，
// desktop/server 经薄装配层 install/re-export（导出面与 mirror 原文一致）
export * from "./graph-executor";
// uitest 批（2026-11-26）：UI 自动化步骤 schema（六 kind 判别联合 +
// 定位链 + parse/serialize + 预算常量）——执行核/driver/工具组消费面
export * from "./uitest/schema";
// uitest 批 Task 2：执行核 runTestSteps（失败即停/单步限时/预算闸/
// onDispose 回收）+ UitestDriver 注入面——T4 driver/T8 工具组/T9 重放消费
export * from "./uitest/runner";
// uitest 批 Task 3：ariaSnapshot 文本解析 + 语义定位链折算（spec R4，
// 产物零 ref/idx）——T8 save_case 轨迹折算消费
export * from "./uitest/aria";
// uitest 工程版批 1（2026-12-07，EN2）：变量插值纯函数（interpolateStep/
// interpolateString + mergeVars 多层变量池合并——后层胜）——桌面 replayCase
// 宿主接线的 vars 静态层/dataset 行/varsOverride 三层合并消费面
export * from "./uitest/interpolate";
// uitest 批 Task 4：Playwright driver 适配（makePlaywrightDriver/
// resolveLocator + Page/Locator 最小结构面）——T8 工具组/T9 重放接线消费
export * from "./uitest/playwright-driver";
// uitest 三期（2026-11-27）：视觉基线比对纯函数（pngjs 解码 +
// pixelmatch 比对，pass/diff/size_mismatch 三态；per-pixel threshold
// 0.1 内置）——runner 视觉分支同源消费，桌面 replayCase 视觉接线与
// server 三期复用（VisualContext 注入面在 uitest/runner 随包导出）
export * from "./uitest/visual";
// uitest 工程版批 2（2026-12-08，EN7/EN8）：网络桩纯函数（globToRegExp
// 零依赖 glob→RegExp + harToNetMocks HAR→netMocks 转换、超 1MB 条目跳过
// 留计数 + HAR_TO_MOCKS_BODY_MAX 上限常量）——runner 位/双端接线/HAR
// 落盘消费面（Task 2/3/5/6）
export * from "./uitest/netmock";
// uitest 工程版批 6（2026-12-09，EN15/EN16）：flake 抖动聚合 + 失败聚类
// 词表纯函数（flakeSummaryOf 近窗 passed/failed 集合判定，error 滤类 +
// classifyUitestFailure 七类 hint 顺序敏感正则词表）——桌面 uitest.repo
// 与 server uitest-run.repository 双端聚合/聚类消费面（Task 3/4 接线）
export * from "./uitest/flake-summary";
export * from "./uitest/failure-classify";
// uitest PA 批 4b Task 1：upload 契约单份（步骤 schema 与会话工具参数面共用）
export * from "./uitest/upload";
// uitest PA 批 4b Task 3：修复 prompt 的上传内容省略与保存时的回填、内容保全
export * from "./uitest/upload-omit";
// uitest PA 批 4c Task 3（2026-12-15）：页面事件记录模块（对话框 / 下载的
// 环形缓冲记录、act 的对话框策略闸含留驻窗、expect 的 dialog / download 两个
// matcher 的单轮探测、缺面文案与「被缺省取消」的提示）——playwright-driver
// 装配层（attachPageEvents）与 runner 的通过步提示（describeDismissedDialogs）
// 消费面
export * from "./uitest/page-events";
// uitest DR 批 3 Task 2（2026-12-21，DR63）：版本差异纯函数（diffCaseVersions
// 顶层步骤按序列化文本求 LCS 配对、没对上的段落按位置配成改/增/删 + 元信息
// 与配置键比对，summarizeVersionDiff 按 op 计数——读取时现算不落库；零
// 依赖，schema 只取类型）——桌面主进程与渲染层都按子路径 uitest/version-diff
// 值导入（uitest:caseVersions 出变化摘要、版本历史页现算对照）；这一行
// barrel 导出目前没有消费者
export * from "./uitest/version-diff";
// 工作流版本历史 Task 2（2026-12-27，方案 A：完整快照表）：两版对比的纯函数
// （diffGraphVersions 图信息 / 节点按 id 逐顶层字段 / 连线按起终点与分支端口
// 配对——值按 JSON 规范形比、两份图先过 normalizeGraph；条件变化是没配上的
// 一删一加配成 changed；summarizeGraphVersionDiff 按 op 计数——读取时现算
// 不落库；运行时只依赖 graph-schema 的 normalizeGraph）——桌面主进程与
// 渲染层都按子路径 graph-version-diff 值导入（版本列表每行与上一行比出
// 摘要、版本对话框现算差异；canonicalJsonValue 另供渲染层比输入变量）；
// 这一行 barrel 导出目前没有消费者
export * from "./graph-version-diff";
// 清欠批 4 补充修复（2027-01-01，设计 2027-01-01-chat-single-terminal-followup
// §2 SP）：仅自适应思考的 Claude 的采样参数拆分（前缀表逐字取自
// @langchain/anthropic 的 ADAPTIVE_ONLY_MODEL_PREFIXES、同一判据裸 startsWith
// 的 isAdaptiveOnlyClaude、splitAnthropicSampling 命中全丢 / 不命中原样）与
// 「采样参数被忽略」提示口（每个模型 id 每进程提示一次，日志器由宿主启动时
// 经 setAnthropicSamplingDropSink 接入、缺省不提示）——桌面
// langchain-model-factory 与无头端 model-factory 的 anthropic 分支同源消费
// （twin 对）；零运行时依赖
export * from "./anthropic-sampling";
