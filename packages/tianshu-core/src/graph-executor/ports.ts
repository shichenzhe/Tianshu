/**
 * graph-executor 宿主注入面（A3 批 Task 1，2026-11-25）：desktop/server
 * 逐行 mirror 的 executor 主体（./executor）对宿主的全部依赖收敛为本
 * 接口——数据面（run/节点详情/模型行/任务行落查）、推送面（节点状态/
 * 桌面通知/监控埋点/automation 变更）、路径面（skills/library/
 * workflow-assets 三目录）、引擎面（LangChain 模型/工具工厂 + 凭证解密
 * + ACS3 签名 + 可选编译口透传）、安全面（命令/文件判定门 + 工作空间
 * 路径归一 + 技能加载）、automation 面（断环摘取四符号——runner 调 executor、executor
 * 不反调 runner，经注入恢复单向依赖）、编排服务面（doc 提取/向量库/DB
 * 查询三组宿主模块）与杂项（log / 可选 resolveDataSource / 可选
 * httpUrlPolicy）。
 *
 * 签名按 desktop 原调用点（electron/domains/ai/orchestration/
 * graph-executor.ts）反推；成员一律方法语法（参数双变）——装配层可直接
 * 落宿主原函数，实现不得依赖 this。行类型为结构子集（消费面字段），
 * 宿主 prisma 行天然满足。
 */
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { StructuredToolInterface } from "@langchain/core/tools";
import type { GraphHttpUrlPolicy } from "../graph-http-guard";
import type { FusedHit } from "../retrieval";
import type { GraphCompileOptions } from "../graph-compiler";
import type { ToolResult } from "../tool-result";
import type { NodeContext } from "./executor";

// ---------------------------------------------------------------------------
// 结构类型（宿主行/宿主模块契约的最小消费面投影）
// ---------------------------------------------------------------------------

/** 命令安全判定（desktop domains/security/command-policy 同名联合） */
export type CommandDecision = "block" | "ask" | "allow" | "default";

/** 文件安全判定（desktop domains/security/file-policy 同名联合） */
export type FileAccessDecision = "block" | "allow" | "default";

/** 技能条目（desktop agent/skill-loader SkillInfo 结构同形） */
export interface SkillInfo {
  /** frontmatter name（与目录名不一致时以此为准；同名去重键） */
  name: string;
  /** 一句话用途说明（注入 system prompt 供模型按需取用） */
  description: string;
  /** frontmatter 可选 `tools` 声明（原样保留，值域过滤在门控层收口） */
  tools?: string[];
  /** skill 条目目录（含 SKILL.md） */
  dir: string;
  /** SKILL.md 绝对路径（read_skill 工具按此读正文） */
  bodyPath: string;
  /** 来源：用户级（同名优先）或工作空间级 */
  source: "user" | "workspace";
}

/** 工具执行上下文（desktop agent/tool-gate AgentStreamOptions 的 executor
 * 消费面子集——buildAgentContext 可产出的字段 + 工具适配器读取的判定
 * 面；宿主完整类型含更多可选回调，结构兼容） */
export interface AgentStreamOptions {
  /** 图执行无会话传 null（去会话化 2026-10-28） */
  sessionId: number | null;
  /** 绑定目录的规范化绝对路径（无尾部分隔符）；未绑定目录时缺省 */
  workspacePath?: string;
  /** 会话归属项目 id（非项目图执行为 null） */
  projectId?: number | null;
  /** 完全访问实时判定：每次 write 工具判定与执行前查询 */
  fullAccess: () => boolean;
  /** 工作空间级工具记忆（命中 toolPermission 表跳过审批直执行） */
  isToolAllowed: (toolName: string, input?: unknown) => Promise<boolean>;
  /** 挂起等待审批决议；resolve false = 拒绝 */
  requestApproval: (toolCallId: string, argSummary: string) => Promise<boolean>;
  /** 命令安全判定门（缺省走宿主 commandGate 模块单例） */
  decideCommand?: (command: string) => CommandDecision;
  /** 文件安全判定门（缺省走宿主 fileGate 模块单例） */
  decideFileAccess?: (
    absPath: string,
    workspacePath: string,
  ) => FileAccessDecision;
  /** 无人值守流（automation）：ask 命中强制拒绝而非挂起审批 */
  unattended?: boolean;
}

/** 无人值守权限分流结果（automation-runner / server 断环摘取段同形） */
export interface AutomationPermissions {
  fullAccess: () => boolean;
  isToolAllowed: (toolName: string, input?: unknown) => Promise<boolean>;
  requestApproval: () => Promise<boolean>;
}

/** 审批记忆查表闭包（rememberedToolOf 的返回形态） */
export type RememberedToolLookup = (
  toolName: string,
  input?: unknown,
) => Promise<boolean>;

/** automationTask 行（executor 消费面字段的结构投影；宿主 prisma 行
 * 天然满足——advanceTask port 透传原行） */
export interface AutomationTaskRow {
  id: number;
  /** 图归属用户（监控埋点归属；null=历史行） */
  userId: number | null;
  /** 任务绑定工作空间（审批记忆查表键） */
  workspaceId: number;
  /** 项目归属（agent ctx.projectId；null=全局任务） */
  projectId: number | null;
  /** 访问模式（full/default——代码/写节点授权依据） */
  accessMode: string;
}

/** graphDefinition 行（executor 消费面字段：run 落库/graphJson 解析/
 * userId 隔离子图查询；宿主 prisma 行天然满足） */
export interface GraphRow {
  id: number;
  graphJson: string;
  userId: number | null;
}

/** provider 行（loadProviderRow/openProviderSecrets 消费面） */
export interface ProviderRow {
  type: string;
  baseUrl: string;
  apiKey?: string | null;
  extraHeaders?: string | null;
}

/** 模型行（loadModelRow 消费面） */
export interface ModelRow {
  id: number;
  providerId: number;
  /** 模型 SDK id（createChatModel 第二参） */
  modelId: string;
  /** 模型类型位（llm/embedding/reranker…；历史桩行 null 兜底 llm） */
  type: string | null;
}

/** provider 运行时信息（desktop provider-runtime 同形——createChatModel
 * 第一参） */
export interface ProviderRuntimeInfo {
  type: string;
  baseUrl: string;
  apiKey?: string;
  extraHeaders?: string | null;
}

/** 模型调用参数（desktop langchain-model-factory ModelCallOptions 同形） */
export interface ModelCallOptions {
  temperature?: number;
  topP?: number;
  maxTokens?: number;
}

/** 工具定义（desktop agent/file-tools ToolDefinition 的结构投影——
 * executor 侧仅按 name 过滤并透传工具适配器） */
export interface ExecutorToolDefinition {
  name: string;
  description: string;
  /** zod schema（内置工具）或 JSON Schema 对象（MCP 工具） */
  parameters: object;
  kind: "read" | "write";
  /** 执行结果（A1 批 Task 1 自 Promise<object> 放宽）：ToolResult 单源
   * （tool-result.ts string | 判别联合）——与双端宿主 ToolDefinition 的
   * execute 返回精确互容，装配层四处 `as unknown as` 类型桥 retired */
  execute(...args: never[]): Promise<ToolResult>;
}

/** 工具适配器选项（desktop langchain-tool-adapter ToolAdapterOptions 的
 * executor 消费面子集） */
export interface ToolAdapterOptions {
  abortSignal?: AbortSignal;
  onToolCall?: (call: { name: string; ok: boolean }) => void;
}

/** 通知通道回执：shown=已送达；no_channel=宿主无通知通道（无头端）；
 * send_failed=发送失败——后两者落 trace notifySkipped 标注 */
export type NotifyOutcome = "shown" | "no_channel" | "send_failed";

/** 节点状态实时推送载荷（desktop=orchestration:node-status 广播；
 * server=graph.run.updated progress 投影——runId 必带（协议
 * GraphRunUpdatedPayload 必填，Task 3 前置 2026-11-25 ruling）；desktop
 * 广播透传多一字段向后兼容，UI 按 nodeId/status 消费） */
export interface GraphNodeStatusPayload {
  /** 归属 run（子图执行即子图自身 run） */
  runId: number;
  graphId: number;
  nodeId: string;
  /** degraded = 节点失败后按出错策略（onError=defaultValue）以默认值
   *  继续执行 */
  status: "running" | "success" | "failed" | "degraded";
}

/** run 终态事件载荷（server graph.run.updated 终态投影源；desktop 不注入
 * publishRunFinished 不发——Task 3 前置 ruling：finalOutput 跨边界取完整值，
 * 不经 trace 200 字预览重建） */
export interface GraphRunFinishedPayload {
  runId: number;
  graphId: number;
  status: "success" | "failed" | "interrupted";
  /** 成功路径最后成功节点完整输出（失败路径缺席） */
  finalOutput?: string;
  /** 失败聚合：code 供 aborted 展示精化判定，formatted 为 run 表 error
   * 同源文案（node:<id> <code>: <msg> 截 500） */
  error?: { code: string; formatted: string };
  promptTokens?: number;
  completionTokens?: number;
  durationMs: number;
}

/** run 行创建载荷（desktop prisma.automationRun.create data 同形；执行
 * 时 graphJson 快照截 64KB 对齐 graphRunNode 上限） */
export interface GraphRunCreateData {
  taskId: number | null;
  graphId: number;
  workspaceId: number;
  attempt: number;
  triggerType: string;
  status: "running";
  startedAt: Date;
  graphJsonSnapshot: string;
  /** 当次输入的 JSON（原始 inputs；空对象不带；截 64KB——截断后可能不再是
   *  合法 JSON，读的一侧防御性解析；序列化失败时不带）。宿主逐字段取值的
   *  实现可以不落这一列 */
  inputJson?: string;
}

/** run 收尾载荷（desktop prisma.automationRun.update data 同形
 * （`runId` / `triggerType` 除外）；graphTrace 为序列化 trace，error 为
 * 聚合格式化文案或 null；interrupted（A1 批 Task 4）= approve 挂起等待
 * 决议（error null，trace 含挂起条目） */
export interface GraphRunFinishData {
  runId: number;
  /** 这次运行的触发方式（宿主据此区分子运行）；不是列，宿主不得落库——
   *  desktop 装配层解构剥除后再 update */
  triggerType: string;
  status: "success" | "failed" | "interrupted";
  graphTrace: string;
  error: string | null;
  durationMs: number;
  promptTokens?: number;
  completionTokens?: number;
  finishedAt: Date;
  /** 这次运行里有节点降级继续（轨迹里有 success + fallback 的条目）。落列之后
   *  轨迹被保留策略置空，这个标记还在 */
  degraded: boolean;
}

/** graphRunNode 行数据（desktop nodeRecordData 产物同形；C3-b 环图
 * 重入逐轮落新行——round 递增（首轮 1），(runId, nodeId, round) 复合
 * 唯一键 upsert 载体，create/update 同 data 全量覆盖） */
export interface GraphRunNodeRecordData {
  runId: number;
  nodeId: string;
  /** 环图重入轮次（C3-b）：首轮 1，重入逐轮 max+1——外置文件名与
   * 唯一键共用 */
  round: number;
  nodeName: string;
  status: "success" | "failed";
  input: string;
  output: string;
  toolCallsJson: string | null;
  promptTokens?: number;
  completionTokens?: number;
  durationMs: number;
  startedAt: string;
  outputImage?: string;
  errorOutput: string | null;
  fallbackJson: string | null;
  /** 失败转降级把失败行改写成成功行时显式置 `null`——宿主的 upsert 对
   *  `undefined` 不落库 */
  errorJson?: string | null;
}

/** 断点续跑原 run 行（A1 批 Task 3，core 消费面投影）：resumeFromRunId
 * 分流的前置校验（存在/失败类终态）与语义派生（attempt+1、trace 继承）
 * 的数据源；宿主 prisma 行天然满足 */
export interface GraphRunResumeRow {
  id: number;
  /** 图运行行非空（prompt 型 run graphId null——不可续跑） */
  graphId: number | null;
  /** run 行 status 值域 running|success|failed|skipped——可续跑=failed */
  status: string;
  attempt: number;
  /** 节点级轨迹 JSON（继承断点前成功节点的源） */
  graphTrace: string | null;
}

/** 图面 per-step LLM 事件载荷（C2 批 Task 2，trace 粒度）：executor 节点内
 * 每轮 LLM 调用一条（runToolNode agent 循环逐轮 + runPlainNode 单轮），
 * 宿主落库装配经 recordLlmCall 直写 llmCallEvent——scene="graph"、三键
 * （graphRunId/graphNodeId/nodeRound）+ modelId + 逐轮 usage。逐事件求和
 * 即 monitor 图面新口径（run 尾派生录制已随本链退役——保留即双计，spec
 * 设计决定 3）。fire-and-forget 吞错在宿主实现（recordLlmCall 自吞错） */
export interface GraphLlmStepEvent {
  /** 事件归属图 id（llmCallEvent.graphId） */
  graphId: number;
  /** 事件归属用户（task 缺席回退图归属——finishRun 同口径） */
  userId: number | null;
  /** 关联 automationRun.id（llmCallEvent.graphRunId） */
  graphRunId: number;
  /** 关联节点字符串 id（graphRunNode.nodeId） */
  graphNodeId: string;
  /** 节点内第几轮 agent 循环（1 基；plain 单轮节点恒 1） */
  nodeRound: number;
  /** DB model 行 id（llmCallEvent.modelId——per-step 链后 graph 场景有值） */
  modelId: number;
  /** 本轮 usage（usage_metadata 缺席的轮次整条不落——不硬造，旧派生面同口径） */
  inputTokens: number;
  outputTokens: number;
  /** 缓存读命中 token（卫生批 Task 3，B4 F-1 终修）：anthropic
   * additional_kwargs.usage.cache_read_input_tokens 优先，openai 系
   * usage_metadata.input_token_details.cache_read 兜底；两源皆缺席
   * （不硬造——列 null = 无缓存计量面，LlmCallEventInput 同口径） */
  cacheReadTokens?: number;
  /** 缓存写 token（anthropic cache_creation_input_tokens 等价面；
   * 缺席不落） */
  cacheCreationTokens?: number;
  /** 本轮 LLM 调用耗时（handleLLMStart→End 近似值） */
  durationMs: number;
}

/** 图面 per-step 工具事件载荷（C2 批 Task 2）：每工具步一条，宿主落库装配
 * 经 recordToolCall 直写 toolCallEvent——三键 + name/ok/durationMs 近似
 * （adapter 只在完成时刻回调，durationMs 为上次事件以来的间隔值） */
export interface GraphToolStepEvent {
  graphId: number;
  userId: number | null;
  graphRunId: number;
  graphNodeId: string;
  /** 归属轮 = 请求该工具的 LLM 响应轮 */
  nodeRound: number;
  toolName: string;
  ok: boolean;
  /** 近似耗时（executor trackToolCall 既有口径） */
  durationMs: number;
}

/** executor 日志面（desktop commons/Log / server Logger 包装同构） */
export interface ExecutorLog {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

/** 数据源引用解析结果（desktop orchestration/datasource-resolver 同形
 * 判别联合——desktop 独有面，server 未注入即 database 节点
 * dataSourceId 报 datasource_unsupported_host） */
export interface ResolvedDataSource {
  engine: "postgres";
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  ssl: boolean;
}

export type ResolveDataSourceResult =
  | { ok: true; config: ResolvedDataSource }
  | { ok: false; code: string; message: string };

/** ACS3 签名入参（desktop orchestration/acs3-sign Acs3SignInput 消费面
 * 子集——宿主实现可含 now/nonce 测试注入口） */
export interface Acs3SignInput {
  method: string;
  url: URL;
  headers: Record<string, string>;
  /** 签名参与体（binary 请求体为 Uint8Array——sha256 update 双收） */
  body: string | Uint8Array;
  accessKeyId: string;
  accessKeySecret: string;
  headerPrefix?: string;
  algorithm?: string;
}

export interface Acs3SignResult {
  headers: Record<string, string>;
  authorization: string;
}

/** 文档提取结果判别（宿主 DocExtractError 平面化——ok:false 携
 * code/message 映射节点失败） */
export type DocExtractOutcome =
  { ok: true; text: string } | { ok: false; code: string; message: string };

/** 向量库条目 upsert 载荷（desktop orchestration/vector-store
 * upsertChunks 同形） */
export interface VectorUpsertParams {
  userId: number;
  collection: string;
  sourceName: string;
  model: string;
  chunks: Array<{ seq: number; text: string; vector: number[] }>;
}

/** 语义检索命中（desktop vector-store VectorHit 同形） */
export interface VectorHit {
  chunkId: number;
  sourceName: string;
  collection: string;
  text: string;
  score: number;
}

export interface VectorSearchParams {
  userId: number;
  collection: string;
  model: string;
  queryVector: number[];
  topK: number;
}

export interface FtsSearchParams {
  userId: number;
  collection: string;
  queryTokens: string[];
  limit: number;
}

/** 数据库查询（desktop orchestration/db-client 消费面：ctx 供 sqlite
 * 工作空间授权；DbError 鸭子判定（constructor.name）在 executor 侧） */
export interface DbQueryParams {
  engine: string;
  sqlitePath: string;
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  ssl?: boolean;
  sql: string;
  params: Array<string | number | boolean>;
  maxRows: number;
  batchRows: string[][] | null;
  ctx: NodeContext;
}

export interface DbQueryResult {
  rows?: Array<Record<string, unknown>>;
  rowCount?: number;
}

/** 任务级调度触发类型（automation-runner ExecuteTaskOptions 同形） */
export type AutomationTriggerType =
  "schedule" | "catchUp" | "retry" | "manual" | "event";

// ---------------------------------------------------------------------------
// 注入接口
// ---------------------------------------------------------------------------

export interface GraphExecutorPorts {
  // ---- 数据面（run/节点详情/模型行/图行/资料库/任务行） ----
  /** run 行创建（desktop prisma.automationRun.create；返回 runId） */
  createRunRow(data: GraphRunCreateData): Promise<number>;
  /** run 收尾落库（desktop prisma.automationRun.update；run 行可能已被
   * 删除——适配层吞错或上抛由 executor 统一兜底） */
  finishRunRow(data: GraphRunFinishData): Promise<void>;
  /** 节点详情行 upsert（desktop prisma.graphRunNode.upsert，C3-b 起
   * (runId, nodeId, round) 三列复合唯一键——首轮 round=1，重入逐轮新行；
   * upsert 保持首轮路径幂等（同轮重写覆盖，跨轮恒 create）） */
  upsertNodeRecord(data: GraphRunNodeRecordData): Promise<unknown>;
  /** (runId, nodeId) 现存轮次行数（C3-b 环图轮次保真）：轮次连续无缺口
   * （每轮 = 当前行数 + 1），行数即最大轮次——executor 据此定下一轮
   * round（外置文件名与唯一键共用）；无行返回 0 */
  findNodeRounds(runId: number, nodeId: string): Promise<number>;
  /** 断点续跑原 run 行加载（A1 批 Task 3）：resumeFromRunId 分流前置
   * 校验（存在/失败类终态/归属图一致）与 attempt+1/trace 继承的数据源；
   * 缺席时 resume 请求报 resume_unsupported（旧装配面兼容——非 resume
   * 路径零影响） */
  findRunRow?(runId: number): Promise<GraphRunResumeRow | null>;
  /** 子工作流图行加载（desktop prisma.graphDefinition.findFirst，
   * userId 隔离） */
  findGraphRow(graphId: number, userId: number): Promise<GraphRow | null>;
  /** 模型行加载（desktop prisma.model.findUnique） */
  loadModelRow(modelId: number): Promise<ModelRow | null>;
  /** 服务商行加载（desktop prisma.provider.findUnique） */
  loadProviderRow(providerId: number): Promise<ProviderRow | null>;
  /** 资料库文件行清单（desktop prisma.libraryItem.findMany
   * kind=file 投影；librarySearch 节点消费） */
  listLibraryFileRows(
    userId: number,
  ): Promise<Array<{ id: number; name: string }>>;
  /** model_missing 停调度（desktop advanceTaskAfterRun 的
   * automationTask.update error+disabled 分支；data 载荷精确为
   * `{status:"error", enabled:false, statusNote:"model_missing"}`） */
  markTaskModelMissing(taskId: number): Promise<void>;

  // ---- 推送面 ----
  /** 节点状态实时推送（试运行画布高亮；尽力而为不炸 run） */
  pushNodeStatus(payload: GraphNodeStatusPayload): void;
  /** notify 节点桌面通知通道（desktop=Electron Notification；
   * 无头端=no_channel） */
  notify(title: string, body?: string): NotifyOutcome | Promise<NotifyOutcome>;
  /** 图面 per-step LLM 事件落库（C2 批 Task 2，trace 粒度）：节点内每轮
   * LLM 调用一条（三键+modelId+逐轮 usage）——替代 run 尾派生录制
   * （recordMonitorEvents 已退役，保留即双计）。fire-and-forget 吞错在宿主
   * 实现；缺席即跳过（旧装配面/测试 mock 零改动兼容） */
  recordLlmStep?(event: GraphLlmStepEvent): void | Promise<void>;
  /** 图面 per-step 工具事件落库：每工具步一条（三键+name/ok/durationMs
   * 近似）；缺席即跳过（同上） */
  recordToolStep?(event: GraphToolStepEvent): void | Promise<void>;
  /** automation 变更广播（desktop finishRun 尾部；server 未注入跳过） */
  emitAutomationChanged?(taskId: number): void;
  /** run 终态事件（server graph.run.updated 终态投影源；run 行收尾落库
   * 后、任务调度推进前触发——desktop 不注入走既有 emitAutomationChanged） */
  publishRunFinished?(payload: GraphRunFinishedPayload): void;

  // ---- 路径面（数据根三目录） ----
  skillsDir(): string;
  libraryDir(): string;
  workflowAssetsDir(): string;
  /** 节点超长 IO 外置落盘（C3-a，A3 批 Task 4）：content 为节点产出
   * 超长 IO（>64KB）的全量落盘，relPath 相对 workflowAssetsDir()
   * （run-assets/{runId}/node-{nodeId}-{field}-r{round}.txt——C3-b 起带
   * 轮次段，同节点逐轮各一份）；返回可供展示引用
   * 的路径（装配层定为准对路径），不可写/失败返回 null——executor 降级
   * 64KB 截断，外置绝不炸 run。缺席即降级（旧装配面/测试零改动兼容） */
  writeRunAsset?(relPath: string, content: string): Promise<string | null>;

  // ---- 引擎面（LangChain 工厂 + 凭证 + 签名 + 编译口） ----
  /** compile 口透传项（A1 批 Task 1）：checkpointer/interruptBefore/
   * interruptAfter 经 compileStateGraph 第三参直落 StateGraph.compile()。
   * 进程级资源经 install 面注入（与 A3 装配习惯一致——Task 2 的
   * checkpoint-store 单例懒建正合 install 生命周期）；缺席即不传第三参，
   * 未接 saver 的路径 deps mock 两参量纲不变（行为零变化） */
  graphCompileOptions?(): GraphCompileOptions;
  /** LangChain 模型构造（desktop langchain-model-factory） */
  createChatModel(
    provider: ProviderRuntimeInfo,
    modelId: string,
    options?: ModelCallOptions,
  ): BaseChatModel;
  /** 工具定义 → LangChain 工具（desktop langchain-tool-adapter） */
  toLangChainTools(
    defs: ExecutorToolDefinition[],
    agent: AgentStreamOptions,
    opts: ToolAdapterOptions,
  ): StructuredToolInterface[];
  /** provider 凭证列解密（desktop provider-runtime openProviderSecrets；
   * 密文行解密后再喂 createChatModel） */
  openProviderSecrets(row: {
    apiKey?: string | null;
    extraHeaders?: string | null;
  }): Promise<{ apiKey?: string; extraHeaders?: string }>;
  /** 阿里云 ACS3-HMAC-SHA256 签名（desktop/server acs3-sign 单份镜像；
   * http 节点 acs3 鉴权消费） */
  signAcs3(input: Acs3SignInput): Acs3SignResult;

  // ---- 安全面 ----
  /** 命令安全判定门（无人值守 ask 即拒，与 bash 同语义） */
  commandGate(command: string): CommandDecision;
  /** 文件安全判定门 */
  fileGate(absPath: string, workspacePath: string): FileAccessDecision;
  /** 工作空间路径归一（resolve 绝对化 + 去尾部分隔符） */
  normalizeWorkspacePath(directoryPath: string): string;
  /** 技能目录扫描（用户级在前优先；frontmatter 解析在宿主实现） */
  loadSkills(
    dirs: Array<{ dir: string; source: "user" | "workspace" }>,
  ): SkillInfo[];

  // ---- automation 面（断环摘取四符号——runner 调 executor、executor
  // 经注入单向回调，core 不内联任何一份实现） ----
  /** 工具集组装（read_skill 常驻 + 注册表注入层过滤） */
  collectTools(
    workspacePath: string | undefined,
    skills: SkillInfo[],
    disabled?: () => string[],
  ): Promise<ExecutorToolDefinition[]>;
  /** 无人值守权限分流（full=完全访问+审批放行；default=只读+记忆查表） */
  resolveAutomationPermissions(
    accessMode: "default" | "full",
    rememberedTool?: RememberedToolLookup,
  ): AutomationPermissions;
  /** 审批记忆查表闭包（workspaceId 缺席恒 false） */
  rememberedToolOf(
    workspaceId: number | null | undefined,
  ): RememberedToolLookup;
  /** 任务调度推进（manual/event 直返；其余按 scheduleJson 算下次运行） */
  advanceTask(
    task: AutomationTaskRow,
    now: Date,
    outcome: "success" | "failed",
    triggerType: AutomationTriggerType,
    replayAt?: Date,
  ): Promise<void>;

  // ---- 编排服务面（宿主 orchestration 模块组） ----
  /** 文档提取（PDF/docx/文本 → 纯文本；DocExtractError 平面化为
   * ok:false 判别） */
  extractDocumentText(filePath: string): Promise<DocExtractOutcome>;
  /** 向量库条目级 upsert（同 collection+sourceName 先删后插幂等） */
  upsertChunks(params: VectorUpsertParams): Promise<void>;
  /** 语义检索（同模型余弦 topK） */
  searchChunks(params: VectorSearchParams): Promise<VectorHit[]>;
  /** 关键词检索（FTS BM25） */
  searchFts(params: FtsSearchParams): Promise<FusedHit[]>;
  /** 数据库查询（五引擎统一 (sql, params) → 行集/影响行数） */
  runDatabaseQuery(params: DbQueryParams): Promise<DbQueryResult>;
  /** 查询结果 → 节点 output 文本 */
  formatDbResult(result: DbQueryResult, maxRows: number): string;

  // ---- 杂项 ----
  /** 日志面（warn/error；desktop commons/Log、server Logger 包装） */
  log: ExecutorLog;
  /** 数据源引用解析（desktop 独有：dataSourceId → 元库连接配置；
   * 缺席时 database 节点 dataSourceId 报 datasource_unsupported_host） */
  resolveDataSource?(params: {
    dataSourceId: number | undefined;
    userId: number;
  }): Promise<ResolveDataSourceResult | null>;
  /** HTTP 节点 URL 守卫策略（desktop=内网全权 allowPrivateNetwork:true；
   * server 部署态经 config 显式登记。缺席即 desktop 缺省） */
  httpUrlPolicy?: GraphHttpUrlPolicy;
}
