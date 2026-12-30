/**
 * graph 线上契约类型（GA-T1 自 mirror 收编，原位改 re-export）：
 * - GraphIssue：validateGraph 结构化校验问题的协议形态（编辑器与执行器
 *   共用，服务端二期 run/automation 消费同构）。
 * - GraphRecord/TaskRecord/GraphRunStatus（M2a）：编排区记录契约，自
 *   tianshu-server repository 收编，三端单源（详见下节头注释）。
 * - AutomationRunRecord/AutomationRunPage（CRUD 批）：runPage 运行历史
 *   载荷——桌面 RunRecord 剔 graphTrace 精简面。
 * 收编边界（协议包零运行时依赖铁律）：graph.schema 的 zod schema 常量
 * （节点联合/边/图等全部 schema）与其 z.infer 推断类型（GraphNode/
 * GraphEdge/GraphJson 等）依赖 schema 运行时，留 mirror 原位；本包只收
 * 与 zod 无耦合的纯类型声明。历史出处在 mirror
 * src-react/domains/ai/orchestration/api/graph.schema.ts（现为
 * re-export 兼容层，老 import 链不变）。
 */

/**
 * 结构化校验问题（CLAUDE.md i18n 红线）：code 供渲染端查
 * `chat:orchestration.validation.<code>` 本地化，params 为插值变量；
 * zod 层错误包装为 code:"schema"，message（zod 原文）原样展示；path 中
 * nodes.<下标> 还原为节点 id 并附带 nodeId 供编辑器定位（节点级 refine
 * 的标记 issue 例外，还原为自身 code+params）。
 * 已知 codes：duplicateNodeId / reservedNodeId / uniqueEntry /
 * danglingEdge / conditionNotBranchable / conditionValueOutOfRange /
 * branchOptionsRequired / iterateItemsRequired / iterateCountRequired /
 * iterateBreakRequired / duplicateStartNode / startIncomingEdge / schema /
 * waitForAllOnCycle。
 */
import type { GraphRunUpdatedPayload } from "./server-event";

export interface GraphIssue {
  code: string;
  params?: Record<string, string | number>;
}

/**
 * 编排区记录契约（M2a 自 tianshu-server repository 收编，三端单源）：
 * - GraphRecord：图记录（出处 src/modules/graph/graph.repository.ts，与
 *   mirror orchestration.api.ts 逐字段一致）；
 * - TaskRecord：自动化任务记录（出处 src/modules/automation/
 *   automation.repository.ts，与 mirror automation.api.ts 逐字段一致）及
 *   其字面量枚举（AutomationSource/TaskTargetKind/MissedPolicy/
 *   AccessMode/AutomationStatus）。
 * server 仓后续可改 import 此处消双份（本次仅收编，不改动其消费）。
 * 时间字段 ISO string——wire 口径同 server-event 头注记（server 仓内
 * toGraphRecord/toTaskRecord 出参即 .toISOString() 字符串，无 Date 直传）。
 * 收编边界（协议包零运行时依赖铁律）：TaskCreateParams 等入参类型依赖
 * @tianshu/core 的 ScheduleConfig（zod schema 运行时域），留各仓原位；
 * 本包只收与运行时无耦合的记录形态。
 */
export type AutomationStatus = "active" | "error" | "expired";
export type AutomationSource = "local" | "project";
export type MissedPolicy = "skip" | "catchUpOnce";
export type AccessMode = "default" | "full";

/** 任务执行体（prompt 单模型 | graph 编排 | uitest 定时回归，uitest 二期
 * spec 2026-11-27 §2——server 端执行为独立后续 spec，wire 类型先行） */
export type TaskTargetKind = "prompt" | "graph" | "uitest";

/** 前端图记录（nodeCount 由 graphJson 派生，坏 JSON 容错 0，列表卡片直显） */
export interface GraphRecord {
  id: number;
  name: string;
  description?: string;
  graphJson: string;
  /** 乐观锁：编辑保存需携带，与库内不符 → VERSION_CONFLICT */
  version: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  nodeCount: number;
  // —— 工作流团队共享镜像三列（2026-12-30 移动端接入批，无头端迁移 20；
  // 桌面 v23 同形态。旧服务端不带字段——undefined 按纯本地图处理，不做
  // 存量回填，NULL = 纯本地）——
  /** 中心工作流库条目 id（uuid）；null/缺省 = 纯本地 */
  centralId?: string | null;
  /** 上次拉取/同步时中心的版本号 */
  centralVersion?: number | null;
  /** 上次对齐时本地的乐观锁 version（「本地有改」判定基线） */
  lastSyncedLocalVersion?: number | null;
}

export interface TaskRecord {
  id: number;
  name: string;
  prompt: string;
  workspaceId: number;
  workspaceName: string;
  source: AutomationSource;
  modelId: number;
  temperature?: number;
  /** 任务执行体：graph 任务模型在各节点，modelId=0 占位 */
  targetKind: TaskTargetKind;
  /** targetKind=graph 时指向编排图，prompt 任务为 null */
  graphId: number | null;
  /** 事件触发配置（EventTriggerConfig 的 JSON 序列），null=未配置 */
  eventJson: string | null;
  /** ScheduleConfig 的 JSON 序列（组件用 JSON.parse 还原） */
  scheduleJson: string;
  scheduleText: string;
  startAt?: string;
  endAt?: string;
  missedPolicy: MissedPolicy;
  /** 错过补跑上限（missedPolicy=catchUpOnce 生效，缺省 1；批3A） */
  catchUpLimit: number;
  accessMode: AccessMode;
  enabled: boolean;
  status: AutomationStatus;
  statusNote?: string;
  lastRunAt?: string;
  nextRunAt?: string;
  templateSlug?: string;
  /** 所属项目 id，null = 全局任务（子系统 E） */
  projectId: number | null;
  createdAt: string;
  updatedAt: string;
}

/** 运行状态（automationRun.status；RunStatus 值域，桌面 automation.api.ts
 * 同款——interrupted（A1 批 Task 4）= approve 节点挂起等待人工决议，
 * 恢复后另起新 run） */
export type AutomationRunStatus =
  "running" | "success" | "failed" | "skipped" | "interrupted";

/** 触发类型（automationRun.triggerType，桌面 automation.api.ts TriggerType 同款） */
export type AutomationTriggerType =
  "schedule" | "catchUp" | "retry" | "manual" | "event" | "subflow" | "webhook";

/**
 * 运行记录契约（automation/runPage 端点载荷，移动端 CRUD+运行历史批）：
 * 桌面 RunRecord（automation.api.ts）剔 graphTrace——节点轨迹 JSON 体积大
 * 且小屏无消费面，轨迹详情留档；桌面被控面与无头端 runPage 同构产出。
 * 时间字段 ISO string，口径同上节注记。
 */
export interface AutomationRunRecord {
  id: number;
  /** 图试运行无任务归属时为 null（taskName 取图名） */
  taskId: number | null;
  taskName: string;
  /** 图运行关联的编排图（prompt 任务 run 无此字段） */
  graphId?: number;
  /** 运行实际使用的工作空间（历史 run 可缺省） */
  workspaceId?: number;
  /** 图运行初始无会话；首次追问补建伴随会话后回写，face wire 实际可空 */
  sessionId?: number | null;
  attempt: number;
  triggerType: AutomationTriggerType;
  status: AutomationRunStatus;
  durationMs?: number;
  promptTokens?: number;
  completionTokens?: number;
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

/** 固定运行入口读模型：任务/图各自命名空间内的 ownerId 不跨类型混用 */
export interface RunGroupRecord {
  kind: "task" | "graph";
  ownerId: number;
  name: string;
  workspaceId?: number;
  projectId?: number | null;
  latestRun?: AutomationRunRecord;
  hasRuns: boolean;
}

/** 单 run 详情：完整节点轨迹只在此返回，不进入列表页记录 */
export interface AutomationRunDetail extends AutomationRunRecord {
  graphTrace?: string;
  /** 执行时图结构快照（automationRun.graphJsonSnapshot），仅单运行详情
   *  返回——runGroups/runPage 列表面永不携带；缺省/null = 旧运行无快照，
   *  消费端按步骤日志降级，不回读当前编辑器图 */
  graphJsonSnapshot?: string | null;
}

/** 首次追问懒建/复用伴随会话的统一结果 */
export interface RunSessionResult {
  runId: number;
  sessionId: number;
  created: boolean;
}

/** runPage 分页载荷（total + 当前页 items） */
export interface AutomationRunPage {
  total: number;
  items: AutomationRunRecord[];
}

/**
 * 节点内 agent 步骤行（C2 批 Task 5，trace 粒度展示面）：T2 per-step
 * 事件（llmCallEvent/toolCallEvent 三键行）经 T4 切界归属规则挂
 * AutomationRunNodeRecord.steps——desktop orchestration:runNodes 与 server
 * automation/runNodes 同源 wire 面。llm 步带 model/promptTokens/
 * completionTokens；tool 步带 toolName/ok/durationMs；nodeRound=节点内
 * agent 循环轮（执行实例内 1 基递增）。
 */
export interface GraphNodeStepRecord {
  /** llm=agent 轮 LLM 调用；tool=工具执行 */
  kind: "llm" | "tool";
  /** 节点内 agent 循环轮（1 基，执行实例内） */
  nodeRound: number;
  /** llm 步：model 行 id（llmCallEvent.modelId） */
  modelId?: number | null;
  /** llm 步：模型名（通道层批查 model 表补位；未命中 null——展示层
   * 回落 #id 形态） */
  modelName?: string | null;
  /** llm 步：轮 usage */
  promptTokens?: number | null;
  completionTokens?: number | null;
  /** tool 步：工具名 */
  toolName?: string;
  /** tool 步：toolCallEvent.state done→true（denied/error→false） */
  ok?: boolean;
  /** 步耗时 ms（llm=轮耗时；tool=工具耗时；缺席 null） */
  durationMs: number | null;
}

/**
 * 运行节点详情契约（automation/runNodes 端点载荷，移动端执行详情批）：
 * mirror 桌面 GraphRunNodeRow（orchestration.api.ts）同构 wire 面——
 * graphRunNode 表逐字段原样透传（input/output 全文库里已截 64KB），
 * server 仓 repository 出参即 ISO string——graphRunNode.startedAt 为
 * String 列直传（非 Date 序列化；列改 DateTime 会静默破坏移动端
 * toRunNodeRow 的 typeof 门禁，勿「顺手修」）。
 * 老图 run 无节点行（runNodes 前落库）——消费端按空数组回落 run 级展示。
 * C3-b（A3 批 Task 5，2026-11-25）环图重入轮次：库内
 * (runId, nodeId, round) 逐轮落新行；C2 批 Task 3（2026-11-29）读通道
 * 收敛放开——全轮行透出（每轮全文可独立钻取），排序保证同 nodeId 最大
 * round 行组内居首（旧 find() 消费仍命中末轮，远端版本 skew 降级消除；
 * 单轮 run 形态不变），round 随行可选透出（旧远端缺省视为 1）。
 */
export interface AutomationRunNodeRecord {
  id: number;
  runId: number;
  nodeId: string;
  /** 环图重入轮次（C3-b）：首轮 1，重入逐轮 +1；读通道全轮行透出、
   *  同 nodeId 最大 round 行组内居首（旧远端/单轮缺省 1） */
  round?: number;
  nodeName: string | null;
  /** "success" | "failed"（graphRunNode.status） */
  status: string;
  /** 渲染后完整输入（截 64KB） */
  input: string | null;
  /** 完整输出（截 64KB；failed 行为失败全貌文本） */
  output: string | null;
  /** 失败结构化 JSON 序列：{ code, message, detail }，同 trace error */
  errorJson: string | null;
  /** 工具调用摘要数组 JSON 序列：[{ name, ok, durationMs }]，同 trace */
  toolCallsJson: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  durationMs: number;
  startedAt: string;
  /** imageGen 产物相对数据根路径（移动端无文件通道，暂不消费） */
  outputImage: string | null;
  /** 循环节点死信（onItemError=continue 的失败项清单） */
  errorOutput: string | null;
  /** 降级继续标记 JSON 序列：{ code, message } */
  fallbackJson: string | null;
  /** 节点内 agent 步骤（C2 批 Task 5，可选）：T2 per-step 事件经 T4 切界
   *  归属挂行（core attachNodeSteps 单源）；老 run/chat 类/非 llm 节点
   *  零事件时字段整体缺席（wire 兼容，旧 UI 零感知） */
  steps?: GraphNodeStepRecord[];
}

/** run 状态投影便捷别名（单源自 server-event GraphRunUpdatedPayload 的
 * state——勿在别处双写枚举值；aborted=failed+user_aborted 展示精化，
 * queued 保留给控制层队列语义，见该处注释。M2c 改名 State→Status：与
 * @tianshu/core 的 GraphRunState 执行态 interface 同名异义，移动端遥控
 * 消费面先撞名，三端以 Status 统称投影枚举） */
export type GraphRunStatus = GraphRunUpdatedPayload["state"];
