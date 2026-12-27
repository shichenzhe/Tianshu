// src-react/domains/ai/orchestration/api/orchestration.api.ts
/**
 * 编排图 API（IPC 封装）。GRAPH_CHANGED_EVENT 为图变更事件通道单一
 * 事实源（主进程只由 graph-change-bus 照 AUTOMATION_CHANGED_EVENT 先例
 * import 此处推送——对话里的 workflow_write 写完图、桌面装配层在运行行
 * 创建 / 收尾之后，子运行不发；useGraphs 据此失效查询）；RunRecord 复用
 * automation 域（图运行与任务运行同表同口径，taskId 可空/graphId/
 * graphTrace 见该类型注释）。
 *
 * 主机路由化（orchestration 批 2026-11-10）：数据面通道（list/create/
 * update/remove/toggle/runs/runNodes/runTest/cancelTestRun/webhook 三件）
 * 远程态经 remote-catalog 适配器走无头端 graph/automation 端点——远程
 * 对话建图（workflow_write）落远端库，编排页远程态直读远端数据面。
 * 深水功能门控（远程态显式拒绝，防静默错位落本地库/本地文件系统）：
 * - 导入导出三通道 + pickBinaryFile：本地文件系统语义（远端导入导出
 *   =「文件在控制端、库在远端」跨端组合，待专项设计）
 * - polishPrompt/testNode：依赖本地 provider 配置与本地 executor 单跑
 *   （远端等价需 server 补端点，挂账）
 * - 版本历史三通道（工作流版本历史批）：版本行只在本地主机的库里，无头端没有
 *   对应端点
 * templates 为静态预填清单（无数据面），本地清单远程态直接复用。
 */
import { invoke } from "@/lib/ipc";
import { routeInvoke } from "@/domains/ai/host-routing/host-route";
import {
  remoteGraphCancelTestRun,
  remoteGraphDelete,
  remoteGraphList,
  remoteGraphResumeRun,
  remoteGraphRunNodes,
  remoteGraphRunTest,
  remoteGraphRuns,
  remoteGraphSave,
  remoteGraphToggle,
  remoteGraphWebhook,
} from "@/domains/ai/host-routing/remote-catalog";
import type {
  RunRecord,
  RunStatus,
} from "@/domains/ai/automation/api/automation.api";
import type {
  GraphVersionDiff,
  GraphVersionSummary,
} from "@tianshu/core/graph-version-diff";
import { remoteConnId } from "@/domains/ai/host-routing/host-route";

/** 远程态深水功能门控（统一文案出口——i18n 由 toast 层消费 Error message） */
function rejectOnRemote(feature: string): void {
  if (remoteConnId() != null) {
    throw new Error(`远程主机暂不支持${feature}（本功能仅本机可用）`);
  }
}

/** 图的最近一次顶层运行（工作流列表「最近运行」列直显；主进程 graph-last-run.ts 产出） */
export interface GraphLastRun {
  id: number;
  status: RunStatus;
  startedAt: string;
  durationMs: number | null;
  error: string | null;
  /** 这次运行里有节点降级过（轨迹条目 success + fallback） */
  degraded: boolean;
}

/** 一次手工运行的输入快照（输入记忆，设计 §6）：inputs 是上送载荷（json 字段已是容器） */
export interface RunInputSnapshot {
  inputs: Record<string, unknown>;
  workspaceId: number;
}

/** 一组预设 */
export interface RunPreset {
  id: string;
  name: string;
  inputs: Record<string, unknown>;
  workspaceId: number;
}

/** graphDefinition.runPresetsJson 一列的内容 */
export interface RunPresetsValue {
  lastInput: RunInputSnapshot | null;
  presets: RunPreset[];
}

/** 前端编排图记录（nodeCount 由后端从 graphJson 派生，列表行直显） */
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
  /** AI 编排会话绑定（1:1，null/undefined=未绑定） */
  aiSessionId?: number | null;
  /** 最近一次顶层运行（没有运行记录时没有这个键；远程主机恒缺） */
  lastRun?: GraphLastRun;
}

/** 工作流版本历史的来源（版本行 source 列的值集；类型单份在这里，主进程
 *  graph-versions.ts import type 后再导出） */
export type GraphVersionSource =
  "human" | "ai" | "tool" | "import" | "rollback";

export interface GraphCreateParams {
  name: string;
  description?: string;
  graphJson: string;
  /** 保存来源：只有 AI 编排面板带 "ai"，不填就是手工。它只是版本历史里显示的
   *  来源标签（主进程按它记版本），不影响保存本身 */
  saveSource?: "ai";
}

export interface GraphUpdateParams extends GraphCreateParams {
  version: number;
}

/** 两版的差异与摘要——实现在共享包；类型单份在这里转一手（主进程 import type 后用） */
export type { GraphVersionDiff, GraphVersionSummary };

/** 列表的一行（最新在前）。summary：相对前一版的变化摘要；第 1 版、上一版不是紧邻的前一版、
 *  或有一版解析不了时为 null */
export interface GraphVersionListItem {
  id: number;
  version: number;
  source: GraphVersionSource;
  name: string;
  description: string | null;
  createdAt: string; // ISO
  nodeCount: number;
  summary: GraphVersionSummary | null;
}
/** 某一版：元信息与相对前一版的完整差异（diff 为 null 的三种情况同上） */
export interface GraphVersionDetail {
  id: number;
  version: number;
  source: GraphVersionSource;
  name: string;
  description: string | null;
  createdAt: string;
  nodeCount: number;
  diff: GraphVersionDiff | null;
}

/** 图运行历史分页（taskName 取图名，试运行 taskId 为 null） */
export interface GraphRunPage {
  total: number;
  items: RunRecord[];
}

/** 节点内 agent 步骤行（C2 批 Task 5，trace 粒度展示面）——mirror 协议包
 * GraphNodeStepRecord（graph-contract.ts）同构就地镜像：llm 步=model/
 * tokens；tool 步=name/ok/durationMs；nodeRound=节点内 agent 循环轮（执行
 * 实例内 1 基递增，切界归属 T4 规则单源 core attachNodeSteps） */
export interface GraphNodeStepRecord {
  kind: "llm" | "tool";
  nodeRound: number;
  modelId?: number | null;
  modelName?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  toolName?: string;
  ok?: boolean;
  durationMs: number | null;
}

/** graphRunNode 节点详情行（去会话化 2026-10-28；后端原样透传，时间字段
 * 为 ISO 字符串；老 run 无行——前端回落 trace 预览）。C3-b 环图轮次行
 * 存储；C2 批 Task 3 读通道全轮行放开：同 nodeId 各轮行俱在、组内最大
 * round 行居首（旧 find() 消费仍命中末轮），round 可选透出（旧远端/
 * 单轮缺省 1），前端按 (nodeId, round) 每轮独立钻取。C2 批 Task 5：
 * steps 可选携带（节点内 agent 步骤，通道层两事件表批查直挂）——老 run/
 * 非 llm 节点零事件字段缺席（旧 UI 零感知） */
export interface GraphRunNodeRow {
  id: number;
  runId: number;
  nodeId: string;
  /** 环图重入轮次（C3-b）：首轮 1，重入逐轮 +1 */
  round?: number;
  nodeName: string | null;
  status: string;
  /** 渲染后完整输入（截 64KB） */
  input: string | null;
  /** 完整输出（截 64KB；failed 行为失败全貌文本） */
  output: string | null;
  errorJson: string | null;
  toolCallsJson: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  durationMs: number;
  startedAt: string;
  outputImage: string | null;
  errorOutput: string | null;
  fallbackJson: string | null;
  /** 节点内 agent 步骤（可选，零事件缺席） */
  steps?: GraphNodeStepRecord[];
}

/** 内置图模板（后端 graph-templates）：graphJson 为对象非序列（编辑器
 * 预填后 JSON.stringify 提交 create/update），文案只放 i18n key */
export interface GraphTemplate {
  slug: string;
  icon: string;
  titleI18nKey: string;
  descI18nKey: string;
  graphJson: object;
}

/** 删除被引用错误前缀：后端拼 `GRAPH_IN_USE:任务名,任务名`，前端解析
 * 出引用清单展示（提示先解除任务引用再删） */
export const GRAPH_IN_USE_ERROR = "GRAPH_IN_USE:";

/** 与执行核 `TestSingleNodeResult` 同形（渲染层手抄副本，真源在共享包；
 *  tests/ai/graph-test-node-outcome-binding.test.ts 在 typecheck:witness 里
 *  钉住两个方向）。errorOutput 是循环节点的失败项死信清单，不是出错策略
 *  的默认值——同名异义 */
export type TestNodeOutcome =
  | {
      ok: true;
      output: string;
      fallback?: { code: string; message: string };
      truncated?: boolean;
      errorOutput?: string;
    }
  | { ok: false; code: string; message: string; detail?: string };

export class GraphApi {
  static async list(): Promise<GraphRecord[]> {
    return routeInvoke({ ch: "orchestration:list", args: [] }, (connId) =>
      remoteGraphList(connId),
    );
  }

  static async create(params: GraphCreateParams): Promise<GraphRecord> {
    return routeInvoke(
      { ch: "orchestration:create", args: [params] },
      // 请求体逐字段组（与 update 同款）：saveSource 只是给本机主进程记版本用的
      // 标签，无头端没有这个字段
      (connId) =>
        remoteGraphSave(
          {
            name: params.name,
            description: params.description,
            graphJson: params.graphJson,
          },
          connId,
        ),
    );
  }

  static async update(
    id: number,
    params: GraphUpdateParams,
  ): Promise<GraphRecord> {
    return routeInvoke(
      { ch: "orchestration:update", args: [id, params] },
      // 请求体逐字段组：saveSource 只是给本机主进程记版本用的标签，无头端没有这个字段
      (connId) =>
        remoteGraphSave(
          {
            name: params.name,
            description: params.description,
            graphJson: params.graphJson,
            version: params.version,
            id,
          },
          connId,
        ),
    );
  }

  static async remove(id: number): Promise<void> {
    return routeInvoke({ ch: "orchestration:delete", args: [id] }, (connId) =>
      remoteGraphDelete(id, connId),
    );
  }

  static async toggle(id: number, enabled: boolean): Promise<GraphRecord> {
    return routeInvoke(
      { ch: "orchestration:toggle", args: [id, enabled] },
      (connId) => remoteGraphToggle(id, enabled, connId),
    );
  }

  /** AI 编排会话绑定回写（1:1；null=解绑）——本地编辑器能力，远程态门控 */
  static async bindAiSession(
    id: number,
    aiSessionId: number | null,
  ): Promise<GraphRecord> {
    rejectOnRemote("AI 编排会话绑定");
    return invoke<GraphRecord>("orchestration:bindAiSession", id, aiSessionId);
  }

  /** 运行输入的记忆（工作流列表第 3 批）：某个图的上次输入与预设——存在本地主机的
   *  库里，远程态门控 */
  static async runPresetsGet(id: number): Promise<RunPresetsValue> {
    rejectOnRemote("输入预设");
    return invoke<RunPresetsValue>("orchestration:runPresetsGet", id);
  }

  /** 保存预设清单（只带预设；上次输入由主进程在发起运行成功后写）；返回落库后的值 */
  static async runPresetsSave(
    id: number,
    presets: RunPreset[],
  ): Promise<RunPresetsValue> {
    rejectOnRemote("输入预设");
    return invoke<RunPresetsValue>("orchestration:runPresetsSave", id, presets);
  }

  /** 版本历史：某个图的版本列表，新的在前——本地主机的库，远程态门控
   *  （无头端没有版本历史的端点） */
  static async graphVersions(id: number): Promise<GraphVersionListItem[]> {
    rejectOnRemote("版本历史");
    return invoke<GraphVersionListItem[]>("orchestration:graphVersions", id);
  }

  /** 某一版：元信息与相对前一版的完整差异；不在（或不是本人的）回 null */
  static async graphVersionGet(
    id: number,
    versionId: number,
  ): Promise<GraphVersionDetail | null> {
    rejectOnRemote("版本历史");
    return invoke<GraphVersionDetail | null>(
      "orchestration:graphVersionGet",
      id,
      versionId,
    );
  }

  /** 恢复到某一版 = 再保存一次（带乐观锁版本号 expectedVersion、来源 rollback），
   *  返回更新后的图；版本不在抛 GRAPH_VERSION_NOT_FOUND，快照按现在的规则过不了
   *  校验抛 GRAPH_VERSION_INVALID:<码>，版本号过期抛 VERSION_CONFLICT */
  static async graphVersionRollback(
    id: number,
    versionId: number,
    expectedVersion: number,
  ): Promise<GraphRecord> {
    rejectOnRemote("版本历史");
    return invoke<GraphRecord>(
      "orchestration:graphVersionRollback",
      id,
      versionId,
      expectedVersion,
    );
  }

  static async templates(): Promise<GraphTemplate[]> {
    return invoke<GraphTemplate[]>("orchestration:templates");
  }

  /** LLM 节点工具白名单候选（与图运行注入面同源——plan 组现名 todo_*、
   * uitest_ 前缀、专家推荐组已剔除；MCP 动态面随注册表实时） */
  static async toolCandidates(): Promise<
    Array<{ name: string; description: string; kind: "read" | "write" }>
  > {
    return invoke("orchestration:toolCandidates");
  }

  /** 导出工作流（主进程另存对话框）：取消返回 null，成功返回落盘路径——
   *  本地文件系统语义，远程态门控（跨端导入导出待专项） */
  static async exportWorkflow(payload: {
    name: string;
    description?: string;
    graphJson: string;
  }): Promise<string | null> {
    rejectOnRemote("导出工作流");
    return invoke<string | null>("orchestration:exportWorkflow", payload);
  }

  /** 导入工作流（主进程文件选择 + 前置校验）：取消返回 null；
   *  kind=single 预填编辑器、kind=bundle 已批量建库（返回汇总）——
   *  本地文件系统+本地库语义，远程态门控（跨端导入导出待专项） */
  static async importWorkflow(): Promise<
    | {
        ok: true;
        kind: "single";
        name: string;
        description: string;
        graphJson: object;
      }
    | {
        ok: true;
        kind: "bundle";
        imported: string[];
        failed: Array<{ name: string; reason: string }>;
      }
    | { ok: false; reason: string }
    | null
  > {
    rejectOnRemote("导入工作流");
    return invoke<
      | {
          ok: true;
          kind: "single";
          name: string;
          description: string;
          graphJson: object;
        }
      | {
          ok: true;
          kind: "bundle";
          imported: string[];
          failed: Array<{ name: string; reason: string }>;
        }
      | { ok: false; reason: string }
      | null
    >("orchestration:importWorkflow");
  }

  /** 批量导出：选中图聚合 bundle 落盘（主进程 save dialog）；取消返回 null
   *  ——本地文件系统语义，远程态门控 */
  static async exportWorkflows(
    ids: number[],
  ): Promise<{ path: string; count: number } | null> {
    rejectOnRemote("批量导出");
    return invoke<{ path: string; count: number } | null>(
      "orchestration:exportWorkflows",
      ids,
    );
  }

  /** 图试运行：不等运行结束——回包在运行行创建之后，结果经 graphs-changed 事件
   *  刷新。draftJson 为编辑器当前草稿（可选；运行抽屉发起时不传，只跑库内已存
   *  版本）——本地有则试改后的图，远程态先保存草稿再跑（适配层收敛语义差异）。
   *  workspaceId 为所选空间（远程态=远端空间 id）。返回的 runId 给运行抽屉跟踪
   *  这一次运行（工作流列表第 2 批） */
  static async runTest(
    id: number,
    inputs: Record<string, unknown>,
    workspaceId: number,
    draftJson?: string,
  ): Promise<{ runId: number }> {
    return routeInvoke(
      {
        ch: "orchestration:runTest",
        args: [id, inputs, workspaceId, draftJson],
      },
      (connId) =>
        remoteGraphRunTest(id, inputs, workspaceId, draftJson, connId),
    );
  }

  static async runs(
    graphId: number,
    page: number,
    topLevelOnly?: boolean,
  ): Promise<GraphRunPage> {
    return routeInvoke(
      {
        ch: "orchestration:runs",
        args: topLevelOnly ? [graphId, page, true] : [graphId, page],
      },
      (connId) => remoteGraphRuns(graphId, page, connId, topLevelOnly),
    );
  }

  /** 运行节点详情行（去会话化 2026-10-28）：按 runId 拉节点级完整输入/输出 */
  static async runNodes(runId: number): Promise<GraphRunNodeRow[]> {
    return routeInvoke(
      { ch: "orchestration:runNodes", args: [runId] },
      (connId) => remoteGraphRunNodes(runId, connId),
    );
  }

  /** 运行 trace 导出（C2 批 Task 4）：OTel span 树落本机数据根
   *  traces/{runId}.json，返回落盘路径；归属不符返回 null（前端映射
   *  「无可导出」文案）。本机文件面语义（traces 目录在控制端数据根），
   *  远程态门控（文件在控制端、库在远端跨端组合待专项设计——同
   *  导入导出三通道口径）；server 侧同款能力经 automation/exportTrace
   *  端点透出（返回 span 载荷，无头端无文件消费面） */
  static async exportTrace(runId: number): Promise<string | null> {
    rejectOnRemote("导出 trace");
    return invoke<string | null>("orchestration:exportTrace", runId);
  }

  /** 手工中断试运行（无在途抛 GRAPH_NOT_RUNNING；收尾推 graphs-changed 自动刷新） */
  static async cancelTestRun(graphId: number): Promise<void> {
    return routeInvoke(
      { ch: "orchestration:cancelTestRun", args: [graphId] },
      (connId) => remoteGraphCancelTestRun(graphId, connId),
    );
  }

  /** 失败 run 断点续跑（A1 批 Task 3）：失败 run 触发重入——远端有
   * checkpoint 自断点续跑（断点前节点不重执行、trace 继承），无 saver
   * 退化全新执行 attempt+1；非失败终态抛 RUN_NOT_RESUMABLE。受理即回新
   * 运行的 id（本地与远程同形；工作流列表第 3 批）——运行抽屉靠它跟住接着
   * 跑的那一次。收尾推 graphs-changed 自动刷新。
   * resumePayload（A1 批 Task 4）：挂起 run（interrupted）的审批决议——
   * true/false 经 Command resume 重入，approve 节点按决议走 true/false
   * 分支；interrupted run 缺决议抛 RUN_DECISION_REQUIRED，失败 run 带决议
   * 抛 RUN_NOT_INTERRUPTED */
  static async resumeRun(
    runId: number,
    resumePayload?: boolean,
  ): Promise<{ runId: number }> {
    return routeInvoke(
      {
        ch: "orchestration:resumeRun",
        args: resumePayload === undefined ? [runId] : [runId, resumePayload],
      },
      (connId) => remoteGraphResumeRun(runId, connId, resumePayload),
    );
  }

  /** 提示词 AI 润色（用当前节点所选模型改写，{{}} 占位符保留）——
   *  依赖本地模型配置与本地执行，远程态门控 */
  static async polishPrompt(modelId: number, prompt: string): Promise<string> {
    rejectOnRemote("提示词 AI 润色");
    return invoke<string>("orchestration:polishPrompt", modelId, prompt);
  }

  /** HTTP binary 请求体文件选择（系统对话框，取消返回 null）——本地
   *  文件选择语义，远程态门控 */
  static async pickBinaryFile(): Promise<string | null> {
    rejectOnRemote("本地文件选择");
    return invoke<string | null>("orchestration:pickBinaryFile");
  }

  /** 入站 webhook：开启（可携响应配置，返回 URL）/ 关闭 / 查询——远程态
   *  走远端 webhook 管理面（url 适配层拼连接基址） */
  static async webhookEnable(
    graphId: number,
    config?: {
      responseTemplate?: string;
      statusCode?: number;
      async?: boolean;
      fullAccess?: boolean;
    },
  ): Promise<string> {
    const status = await routeInvoke(
      { ch: "orchestration:webhookEnable", args: [graphId, config] },
      (connId) => remoteGraphWebhook("enable", graphId, connId, config),
    );
    return status.url;
  }
  static async webhookDisable(graphId: number): Promise<void> {
    await routeInvoke(
      { ch: "orchestration:webhookDisable", args: [graphId] },
      (connId) => remoteGraphWebhook("disable", graphId, connId),
    );
  }
  static async webhookStatus(graphId: number): Promise<{
    enabled: boolean;
    url: string;
    responseTemplate?: string;
    statusCode?: number;
    async?: boolean;
    fullAccess?: boolean;
  }> {
    return routeInvoke(
      { ch: "orchestration:webhookStatus", args: [graphId] },
      (connId) => remoteGraphWebhook("status", graphId, connId),
    );
  }

  /** 单节点测试：轻量单跑该节点 handler，返回输出或错误（不落 run）——
   *  依赖本地 executor，远程态门控 */
  static async testNode(
    node: object,
    inputs: Record<string, string>,
    nodes: Record<string, { output: string }>,
    workspaceId: number,
  ): Promise<TestNodeOutcome> {
    rejectOnRemote("单节点测试");
    return invoke("orchestration:testNode", node, inputs, nodes, workspaceId);
  }
}

/** 图变更事件通道（主进程只经 graph-change-bus 发：对话里的 workflow_write
 *  写完图、运行行创建 / 收尾之后；子运行不发） */
export const GRAPH_CHANGED_EVENT = "orchestration:graphs-changed";

/** 节点状态实时事件通道（执行期逐节点 running/success/failed/degraded，
 * payload { graphId, nodeId, status }——试运行画布高亮消费） */
export const NODE_STATUS_EVENT = "orchestration:node-status";
