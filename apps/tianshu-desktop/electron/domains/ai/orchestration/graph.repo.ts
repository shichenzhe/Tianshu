/**
 * 编排图仓储 + IPC（spec §6/§8）。userId 隔离（handleUser 解 token）；
 * 保存期 validateGraph 阻断非法图；update 乐观锁（version 不符 →
 * VERSION_CONFLICT）；删除先查任务引用拒绝悬空；runTest 试运行互斥走
 * graphTestInflight，fire-and-forget 收尾发布 taskFinished(targetType=graph)
 * 事件（T10 留的图试运行发布点）；刷新信号由装配层在运行行创建 / 收尾后
 * 广播（graph-change-bus）；
 * cancelTestRun 手工中断在途试运行（executor 侧归一 user_aborted）。
 * 版本历史（工作流版本历史批）：两个写入点 createGraph / updateGraph 落库后各记
 * 一版（graph-versions.ts；对话里的 workflow_write 工具经 onSaved 记），删图连带
 * 删版本行。
 * server twin: apps/tianshu-server/src/modules/graph/graph.repository.ts
 * （drift 守护对 graph-repository——改本文件前后跑 `npm run check:drift`，
 * 语义改动须双侧同构或显式过账基线）。
 */
import { dialog, ipcMain } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import prisma from "../../../commons/prisma-client";
import Log from "../../../commons/Log";
import { handleUser } from "../../../commons/ipc-user";
import { tracesDir, workflowAssetsDir } from "../../../commons/paths";
import type { AutomationRunNodeRecord } from "@tianshu/protocol";
import {
  allRoundsLatestFirst,
  attachNodeSteps,
  buildOtelSpanTree,
  resumeGraphJsonOf,
} from "@tianshu/core";
import {
  graphNodeSchema,
  normalizeGraph,
  validateGraph,
  normalizeGraphInputs,
  parseInputSchema,
  type GraphInputValue,
} from "../../../../src-react/domains/ai/orchestration/api/graph.schema";
import {
  buildWorkflowBundle,
  dedupeName,
  parseWorkflowBundle,
} from "./workflow-bundle";
import { purgeRunExternals } from "./checkpoint-store";
import { registerTools } from "../agent/tool-registry";
import {
  makeGetWorkflowRunTool,
  makeRunWorkflowTool,
  makeWorkflowReadTool,
  makeWorkflowWriteTool,
  type AppDefinitionPrismaLike,
  type SessionPrismaLike,
  type WorkspacePrismaLike,
  type WorkflowGraphPrismaLike,
  type WorkflowRunNodePrismaLike,
  type WorkflowRunPrismaLike,
} from "./create-workflow";
import type {
  RunPage,
  RunRecord,
} from "../../../../src-react/domains/ai/automation/api/automation.api";
import type { GraphLastRun } from "../../../../src-react/domains/ai/orchestration/api/orchestration.api";
import { executeGraphRun, polishNodePrompt } from "./graph-executor";
import { notifyGraphsChanged } from "./graph-change-bus";
import { lastRunsByGraph } from "./graph-last-run";
import {
  recordGraphVersion,
  registerGraphVersionHandlers,
  saveSourceOf,
  type GraphVersionSource,
} from "./graph-versions";
import { registerGraphTeamLibraryHandlers } from "./graph-team-library-ipc";
import {
  getRunPresets,
  recordLastInput,
  saveRunPresets,
} from "./graph-run-presets";
import { listGraphTemplates, type GraphTemplate } from "./graph-templates";
import { graphTestInflight } from "./graph-inflight";
import { trackedRunId } from "./tracked-run-id";
import { publishAutomationEvent } from "../automation/automation-event-bus";
import { inflight } from "../automation/automation-inflight";
import type { AutomationTaskRow } from "../automation/automation-runner";
import { clearRunSessionOwners } from "../automation/run-session-owner";

type GraphRow = NonNullable<
  Awaited<ReturnType<typeof prisma.graphDefinition.findFirst>>
>;
type RunRow = NonNullable<
  Awaited<ReturnType<typeof prisma.automationRun.findFirst>>
>;

/** 图运行历史分页大小（对齐 automation listRuns 的 PAGE_SIZE=20） */
const RUN_PAGE_SIZE = 20;

/** 消耗调度相位的 run 起源族（review NF-9 门控）：schedule/catchUp/retry
 * 起因的挂起相位未消费、决议恢复后应推进；manual/event（runNow 试跑/
 * taskFinished 链式）不消耗调度相位（automation-runner advanceTask 明文
 * 不变量），恢复不得借道 triggerType:"retry" 推进（once 静默 expired） */
const SCHEDULE_CONSUMING_TRIGGERS = new Set(["schedule", "catchUp", "retry"]);

/** 前端图记录（nodeCount 由 graphJson 派生，列表「节点」格直显） */
export interface GraphRecord {
  id: number;
  name: string;
  description?: string;
  graphJson: string;
  version: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
  nodeCount: number;
  /** AI 编排会话绑定（1:1，null=未绑定） */
  aiSessionId: number | null;
  /** 最近一次顶层运行（没有运行记录时没有这个键；远程主机恒缺） */
  lastRun?: GraphLastRun;
}

/** DB 行 → 前端记录（历史脏行坏 JSON 容错 nodeCount=0，不炸列表） */
export function toGraphRecord(row: GraphRow): GraphRecord {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? undefined,
    graphJson: row.graphJson,
    version: row.version,
    enabled: row.enabled,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    nodeCount: countNodes(row.graphJson),
    aiSessionId: row.aiSessionId ?? null,
  };
}

function countNodes(graphJson: string): number {
  try {
    const nodes = (JSON.parse(graphJson) as { nodes?: unknown }).nodes;
    return Array.isArray(nodes) ? nodes.length : 0;
  } catch {
    return 0;
  }
}

/** 运行行上可空的两列 → 记录上的可选成员（没有就不带键） */
function optionalRunColumns(
  row: RunRow,
): Pick<RunRecord, "workspaceId" | "inputJson"> {
  return {
    ...(row.workspaceId != null && { workspaceId: row.workspaceId }),
    ...(row.inputJson != null && { inputJson: row.inputJson }),
  };
}

/** run 行 → RunRecord（图运行历史视图）。taskName 复用图名——试运行与
 * 任务挂图运行同口径（automation.repo toRunRecord 的图侧轻量版，
 * taskName 字段沿用 RunRecord 形态） */
function toGraphRunRecord(row: RunRow, graphName: string): RunRecord {
  return {
    id: row.id,
    taskId: row.taskId,
    taskName: graphName,
    graphId: row.graphId ?? undefined,
    graphTrace: row.graphTrace ?? undefined,
    ...optionalRunColumns(row),
    sessionId: row.sessionId ?? undefined,
    attempt: row.attempt,
    triggerType: row.triggerType as RunRecord["triggerType"],
    status: row.status as RunRecord["status"],
    durationMs: row.durationMs ?? undefined,
    promptTokens: row.promptTokens ?? undefined,
    completionTokens: row.completionTokens ?? undefined,
    error: row.error ?? undefined,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString(),
  };
}

export interface GraphCreateParams {
  name: string;
  description?: string;
  graphJson: string;
  /** 保存来源：只有 AI 编排面板带 "ai"，不填就是手工。它只是版本历史里显示的
   *  来源标签（记版本时按它标），不影响保存本身 */
  saveSource?: "ai";
}

export interface GraphUpdateParams extends GraphCreateParams {
  version: number;
}

/** graphJson 字符串 → 校验并规范化序列（先例 buildTaskData 的 eventJson：
 * 非法 JSON/结构不合保存期即拒，错误码即校验 issues；zod 默认值随
 * 规范化落库）。校验通过后 normalizeGraph 归一补齐——start 节点缺失
 * 与末节点断头（AI 技能生成的图常省略"无执行语义"的 start；无出边
 * 叶子在画布上 END 连线缺失），保存统一口在此自愈（执行语义不变） */
function parseGraphJson(graphJson: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(graphJson);
  } catch (e) {
    throw new Error(
      `graphJson 不是合法 JSON: ${e instanceof Error ? e.message : String(e)}`,
      { cause: e },
    );
  }
  const validated = validateGraph(parsed);
  if (!validated.ok) {
    // 码列表（渲染端按 chat:orchestration.validation.<code> 本地化；
    // 前端保存前已内联校验，此为后端兜底）
    throw new Error(validated.issues.map((issue) => issue.code).join("; "));
  }
  return JSON.stringify(normalizeGraph(validated.value));
}

export default class GraphRepository {
  /** 工具禁用清单闭包（先例 AutomationRepository，SP6 裁定 2）：
   * Application 注入实时读安全配置，缺省不滤（测试）；试运行与调度/
   * 手动/事件触发同一过滤口径 */
  constructor(private disabledTools: () => string[] = () => []) {
    // workflow_write/read 静态注册进 P1 聚合点（先例 skill.repo 的
    // create_skill；2026-10-29 六件坍缩四件），chat.service 从 registry
    // 透传零侵入
    const graphDelegate =
      prisma.graphDefinition as unknown as WorkflowGraphPrismaLike;
    const sessionDelegate = prisma.session as unknown as SessionPrismaLike;
    // 会话应用作用域（切片 C）：run/list/create 三工具按会话 appId 收窄
    const appDelegate =
      prisma.appDefinition as unknown as AppDefinitionPrismaLike;
    registerTools([
      makeWorkflowWriteTool({
        graphDefinition: graphDelegate,
        session: sessionDelegate,
        app: appDelegate,
        // 对话建图无前端调用方 invalidate，落库即广播列表失效
        notify: () => notifyGraphsChanged(),
        // 对话里的新建与修改各记一版版本历史（来源 tool）；工具会等它兑现才广播
        onSaved: (info) => recordGraphVersion(info.id, info.userId, "tool"),
      }),
      makeWorkflowReadTool({
        graphDefinition: graphDelegate,
        session: sessionDelegate,
        app: appDelegate,
      }),
      makeRunWorkflowTool({
        graphDefinition: graphDelegate,
        session: sessionDelegate,
        app: appDelegate,
        workspace: prisma.workspace as unknown as WorkspacePrismaLike,
        // 异步发射（fire-and-forget）：互斥/收尾在 launchTestRun 内
        launch: (p) =>
          this.launchTestRun(p.graph as never, p.inputs, p.workspace),
      }),
      makeGetWorkflowRunTool({
        graphDefinition: graphDelegate,
        session: sessionDelegate,
        runs: prisma.automationRun as unknown as WorkflowRunPrismaLike,
        // 终点完整输出反查（demo 切片 2026-10-28）：trace 预览 200 字截断，
        // 节点级详情行有全量 output
        runNodes: prisma.graphRunNode as unknown as WorkflowRunNodePrismaLike,
      }),
    ]);
    this.registerHandlers();
    // 版本历史的三个通道登记在 graph-versions.ts；写面留在类里才够得着私有的
    // updateGraph（恢复复用它的乐观锁）
    registerGraphVersionHandlers({
      updateGraph: (id, p, userId, source) =>
        this.updateGraph(id, p, userId, source),
    });
    // 团队共享的五个编排通道登记在 graph-team-library-ipc.ts；拉取落地要经这两个
    // 写入口（校验 / 规范化 / 记本地版本，来源 import），同样只有类里够得着
    registerGraphTeamLibraryHandlers({
      createGraph: (p, userId, source) => this.createGraph(p, userId, source),
      updateGraph: (id, p, userId, source) =>
        this.updateGraph(id, p, userId, source),
    });
  }

  private registerHandlers(): void {
    handleUser("orchestration:list", (_, userId) => this.listGraphs(userId));
    handleUser("orchestration:create", (_, userId, p: GraphCreateParams) =>
      this.createGraph(p, userId),
    );
    handleUser(
      "orchestration:update",
      (_, userId, id: number, p: GraphUpdateParams) =>
        this.updateGraph(id, p, userId),
    );
    handleUser("orchestration:delete", (_, userId, id: number) =>
      this.deleteGraph(id, userId),
    );
    // AI 编排会话绑定（1:1，资源侧拥有）：局部 update 不动 graphJson/
    // version——绑定回写走此专用通道，避免全量覆盖 update 误清
    handleUser(
      "orchestration:bindAiSession",
      (_, userId, id: number, aiSessionId: number | null) =>
        this.bindAiSession(id, aiSessionId, userId),
    );
    handleUser(
      "orchestration:toggle",
      (_, userId, id: number, enabled: boolean) =>
        this.toggleGraph(id, enabled, userId),
    );
    // templates 为静态模板：不涉用户数据，保留匿名通道（先例
    // automation:templates；渲染端统一追加的 token 会被忽略）
    ipcMain.handle("orchestration:templates", (): GraphTemplate[] =>
      listGraphTemplates(),
    );
    // LLM 节点工具白名单候选（渲染层勾选清单；与图运行注入面同源——
    // plan_ 与 uitest_ 前缀、专家推荐组已剔除）。动态 import：
    // automation-runner ↔ orchestration/graph-executor 已有函数级环，
    // 静态引入会把 chat.service 拉进 graph.repo 的载入序（ports 面同款
    // idiom）
    handleUser("orchestration:toolCandidates", async () => {
      const { listToolCandidates } =
        await import("../automation/automation-runner");
      return listToolCandidates();
    });
    // 返回 { runId }（工作流列表第 2 批）：运行抽屉据此跟踪这一次运行——渲染层在
    // 运行行创建之后才拿到回包，节点状态事件按 runId 缓冲（run-progress.ts）。
    // 回包之前先把这次的输入记为上次输入（工作流列表第 3 批），见 runTestAndRecordInput
    handleUser(
      "orchestration:runTest",
      (
        _,
        userId,
        id: number,
        inputs: Record<string, unknown>,
        workspaceId: number,
        draftJson?: string,
      ) =>
        this.runTestAndRecordInput(id, inputs, workspaceId, userId, draftJson),
    );
    // 手工中断试运行（渲染端运行历史弹窗与运行抽屉的「中断运行」；错误码
    // GRAPH_NOT_RUNNING / GRAPH_NOT_FOUND 由渲染端映射文案）
    handleUser("orchestration:cancelTestRun", (_, userId, id: number) =>
      this.cancelTestRun(id, userId),
    );
    // 失败 run 断点续跑（A1 批 Task 3；渲染端运行历史失败行「从断点续跑」
    // 入口；错误码由渲染端映射文案）。resumePayload（A1 批 Task 4）在座
    // = 挂起 run 审批决议恢复（approve true/false），缺席 = T3 失败续跑。
    // 回包 { runId }（工作流列表第 3 批）：运行抽屉据此跟住接着跑的那一次
    handleUser(
      "orchestration:resumeRun",
      async (_, userId, runId: number, resumePayload?: boolean) => ({
        runId: await this.resumeRun(runId, userId, resumePayload),
      }),
    );
    // 运行输入的记忆（工作流列表第 3 批）：预设的读与写——只动 graphDefinition 的
    // runPresetsJson 一列，不动 version / updatedAt；本地主机的库，渲染层远程态门控
    handleUser("orchestration:runPresetsGet", (_, userId, id: number) =>
      getRunPresets(id, userId),
    );
    handleUser(
      "orchestration:runPresetsSave",
      (_, userId, id: number, presets: unknown) =>
        saveRunPresets(id, userId, presets),
    );
    handleUser(
      "orchestration:runs",
      (_, userId, graphId: number, page: number, topLevelOnly?: boolean) =>
        this.listGraphRuns(graphId, page, userId, topLevelOnly),
    );
    // 节点详情行（去会话化 2026-10-28，spec §4 三层下钻第三层）：
    // 归属两段校验与 id asc 排序内聚 listRunNodes（执行详情批起
    // server-face automation/runNodes 桥同源消费）
    handleUser("orchestration:runNodes", (_, userId, runId: number) =>
      this.listRunNodes(runId, userId),
    );
    // 运行 trace 导出（C2 批 Task 4）：OTel span 树落 tracesDir/
    // {runId}.json——落盘文件面语义（本机数据根），归属两段校验与
    // runNodes 同源（不符返回 null 不落盘不暴露存在性）
    handleUser("orchestration:exportTrace", (_, userId, runId: number) =>
      this.exportTrace(runId, userId),
    );
    // 提示词 AI 润色（编辑器轻量能力，不走图执行链路）
    handleUser(
      "orchestration:polishPrompt",
      (_, _userId, modelId: number, prompt: string) =>
        polishNodePrompt(modelId, prompt),
    );
    // HTTP 节点 binary 请求体文件选择（系统对话框，取消返回 null）：
    // 选择即固化——拷贝到 userData/workflow-assets/，工作流引用拷贝路径，
    // 源文件后续移动/修改不影响执行（Coze 云上传同款语义）
    handleUser(
      "orchestration:pickBinaryFile",
      async (): Promise<string | null> => this.pickBinaryFile(),
    );
    // 导入/导出（渲染层发起，对话框与文件 IO 在主进程；见方法注释）
    handleUser(
      "orchestration:exportWorkflow",
      (
        _,
        _userId,
        p: { name: string; description?: string; graphJson: string },
      ) => this.exportWorkflow(p),
    );
    // bundle 导入直接建库需归属 userId（单图分支仅预填不用）；渲染端
    // invoke 本就统一追加 token，匿名注册改为鉴权通道对前端零改动
    handleUser("orchestration:importWorkflow", (_, userId) =>
      this.importWorkflow(userId),
    );
    // 批量导出：选中图聚合 bundle 落盘（dialog 与 IO 同单导出，见方法注释）
    handleUser("orchestration:exportWorkflows", (_, userId, ids: number[]) =>
      this.exportWorkflows(ids, userId),
    );
    // 入站 webhook：开启（生成新 token）/ 关闭 / 查询（返回完整 URL）
    handleUser(
      "orchestration:webhookEnable",
      async (
        _,
        userId,
        graphId: number,
        config?: {
          responseTemplate?: string;
          statusCode?: number;
          async?: boolean;
          fullAccess?: boolean;
        },
      ): Promise<string> => {
        const graph = await prisma.graphDefinition.findFirst({
          where: { id: graphId, userId },
        });
        if (!graph) {
          throw new Error(`graph ${graphId} not found`);
        }
        const { registerWebhook } = await import("./webhook-server");
        return registerWebhook(graphId, userId, config);
      },
    );
    handleUser(
      "orchestration:webhookDisable",
      async (_, userId, graphId: number): Promise<void> => {
        const { unregisterWebhook } = await import("./webhook-server");
        await unregisterWebhook(graphId, userId);
      },
    );
    handleUser(
      "orchestration:webhookStatus",
      async (
        _,
        userId,
        graphId: number,
      ): Promise<{
        enabled: boolean;
        url: string;
        responseTemplate?: string;
        statusCode?: number;
        async?: boolean;
        fullAccess?: boolean;
      }> => {
        const { getWebhookRegistration } = await import("./webhook-server");
        const reg = await getWebhookRegistration(graphId, userId);
        return {
          enabled: reg !== null,
          url: reg?.url ?? "",
          ...(reg
            ? {
                responseTemplate: reg.responseTemplate,
                statusCode: reg.statusCode,
                async: reg.async,
                fullAccess: reg.fullAccess === true,
              }
            : {}),
        };
      },
    );
    // 单节点测试：zod 校验入参节点后轻量单跑（不落 run 记录）
    handleUser(
      "orchestration:testNode",
      async (
        _,
        userId,
        rawNode: object,
        inputs: Record<string, string>,
        nodes: Record<string, { output: string }>,
        workspaceId: number,
      ) => {
        const parsedNode = graphNodeSchema.safeParse(rawNode);
        if (!parsedNode.success) {
          throw new Error("node_invalid: 节点数据不合法");
        }
        const workspace = await prisma.workspace.findFirst({
          where: { id: workspaceId, userId },
        });
        if (!workspace) {
          throw new Error("WORKSPACE_NOT_FOUND");
        }
        const { testSingleNode } = await import("./graph-executor");
        return testSingleNode({
          node: parsedNode.data,
          inputs,
          nodes,
          workspace: {
            id: workspace.id,
            directoryPath: workspace.directoryPath,
          },
          userId,
        });
      },
    );
  }

  /** binary 文件固化拷贝上限（与执行器 readBinaryBody 同限，选择期
   * 前置拦截，错误更友好） */
  private static readonly BINARY_LIMIT = 10 * 1024 * 1024;

  async pickBinaryFile(): Promise<string | null> {
    const result = await dialog.showOpenDialog({
      properties: ["openFile"],
      title: "选择上传文件",
    });
    if (result.canceled || !result.filePaths[0]) {
      return null;
    }
    const source = result.filePaths[0];
    const stat = await fs.stat(source);
    if (stat.size > GraphRepository.BINARY_LIMIT) {
      throw new Error("HTTP_BINARY_TOO_LARGE");
    }
    const dir = workflowAssetsDir();
    await fs.mkdir(dir, { recursive: true });
    // 时间戳前缀防重名互相覆盖；basename 天然无路径分隔符，不越目录
    const dest = path.join(dir, `${Date.now()}-${path.basename(source)}`);
    await fs.copyFile(source, dest);
    return dest;
  }

  /** 导出工作流：系统另存对话框 → 写自包含 JSON（kind 魔术标识 +
   * name/description + graphJson 对象）。取消返回 null；graphJson 由
   * 调用方序列化（编辑器传当前草稿序列，所见即所得） */
  async exportWorkflow(payload: {
    name: string;
    description?: string;
    graphJson: string;
  }): Promise<string | null> {
    const result = await dialog.showSaveDialog({
      title: "导出工作流",
      defaultPath: `${(payload.name || "workflow").replace(/[\\/:*?"<>|]/g, "_")}.json`,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (result.canceled || !result.filePath) {
      return null;
    }
    let graph: object;
    try {
      graph = JSON.parse(payload.graphJson) as object;
    } catch (e) {
      throw new Error(
        `graphJson 不是合法 JSON: ${e instanceof Error ? e.message : e}`,
        { cause: e },
      );
    }
    const doc = {
      kind: "tianshu-workflow",
      version: 1,
      name: payload.name,
      description: payload.description ?? "",
      graphJson: graph,
    };
    await fs.writeFile(result.filePath, JSON.stringify(doc, null, 2), "utf8");
    return result.filePath;
  }

  /** 导入工作流：文件选择（10MB 上限——bundle 多图聚合）→ 解析（bundle
   *  聚合优先逐项校验建库；单图包裹格式优先，裸 graphJson 兼容、文件名
   *  兜底为名称）→ validateGraph 前置校验（不合法带错误码返回，不进预填
   *  链路）；取消返回 null */
  async importWorkflow(userId: number): Promise<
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
    const result = await dialog.showOpenDialog({
      properties: ["openFile"],
      title: "导入工作流",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (result.canceled || !result.filePaths[0]) {
      return null;
    }
    const source = result.filePaths[0];
    const stat = await fs.stat(source);
    if (stat.size > 10 * 1024 * 1024) {
      return { ok: false, reason: "文件超过 10MB 上限" };
    }
    const raw = await fs.readFile(source, "utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      return {
        ok: false,
        reason: `不是合法 JSON: ${e instanceof Error ? e.message : e}`,
      };
    }
    // bundle 分支：聚合文件逐项校验建库（名称冲突加后缀），不走单图预填
    const bundle = parseWorkflowBundle(parsed);
    if (bundle.ok) {
      const used = new Set(
        (
          await prisma.graphDefinition.findMany({
            select: { name: true },
          })
        ).map((row) => row.name),
      );
      const imported: string[] = [];
      const failed = [...bundle.failed];
      for (const item of bundle.items) {
        const validated = validateGraph(item.graphJson);
        if (!validated.ok) {
          failed.push({
            name: item.name,
            reason: `图校验未通过: ${validated.issues
              .map((issue) => issue.code)
              .join("; ")}`,
          });
          continue;
        }
        await this.createGraph(
          {
            name: dedupeName(item.name, used),
            description: item.description || undefined,
            graphJson: JSON.stringify(validated.value),
          },
          userId,
          "import",
        );
        imported.push(item.name);
      }
      return { ok: true, kind: "bundle", imported, failed };
    }
    const wrapped =
      parsed !== null &&
      typeof parsed === "object" &&
      (parsed as { kind?: unknown }).kind === "tianshu-workflow"
        ? (parsed as {
            name?: unknown;
            description?: unknown;
            graphJson?: unknown;
          })
        : null;
    const graphCandidate = wrapped ? wrapped.graphJson : parsed;
    if (
      graphCandidate === null ||
      typeof graphCandidate !== "object" ||
      Array.isArray(graphCandidate)
    ) {
      return {
        ok: false,
        reason: "文件内容不是工作流定义（缺少 graphJson 对象）",
      };
    }
    const name =
      wrapped && typeof wrapped.name === "string" && wrapped.name !== ""
        ? wrapped.name
        : path.basename(source, ".json");
    const description =
      wrapped && typeof wrapped.description === "string"
        ? wrapped.description
        : "";
    const validated = validateGraph(graphCandidate);
    if (!validated.ok) {
      return {
        ok: false,
        reason: `图校验未通过: ${validated.issues
          .map((issue) => issue.code)
          .join("; ")}`,
      };
    }
    return {
      ok: true,
      kind: "single",
      name,
      description,
      graphJson: validated.value,
    };
  }

  /** 批量导出：选中图（userId 隔离）聚合 bundle → save dialog 落盘；
   *  取消返回 null；查不到任何图（越权/空选）抛错 */
  async exportWorkflows(
    ids: number[],
    userId: number,
  ): Promise<{ path: string; count: number } | null> {
    const rows = await prisma.graphDefinition.findMany({
      where: { id: { in: ids }, userId },
    });
    if (rows.length === 0) {
      throw new Error("GRAPH_NOT_FOUND");
    }
    const bundle = buildWorkflowBundle(
      rows.map((row) => ({
        name: row.name,
        description: row.description ?? undefined,
        graphJson: row.graphJson,
      })),
    );
    const date = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
    const result = await dialog.showSaveDialog({
      title: "批量导出工作流",
      defaultPath: `workflows-${stamp}.json`,
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (result.canceled || !result.filePath) {
      return null;
    }
    await fs.writeFile(
      result.filePath,
      JSON.stringify(bundle, null, 2),
      "utf8",
    );
    return { path: result.filePath, count: bundle.workflows.length };
  }

  /** 校验图归当前用户（不存在与他人所有同报错，不泄露存在性） */
  private async assertGraphOwned(id: number, userId: number): Promise<void> {
    const row = await prisma.graphDefinition.findFirst({
      where: { id, userId },
    });
    if (!row) {
      throw new Error(`graph ${id} not found`);
    }
  }

  /** 列表行带最近一次顶层运行（lastRunsByGraph：一次批量步骤、两条查询）；
   *  没有运行记录的图不带 lastRun 这个键。其余 toGraphRecord 调用点都是单图
   *  回写，不带 */
  async listGraphs(userId: number): Promise<GraphRecord[]> {
    const rows = await prisma.graphDefinition.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
    });
    const lastRuns = await lastRunsByGraph(rows.map((row) => row.id));
    return rows.map((row) => ({
      ...toGraphRecord(row),
      ...(lastRuns.has(row.id) ? { lastRun: lastRuns.get(row.id) } : {}),
    }));
  }

  /** 新建图落库后记第 1 版。来源缺省取参数里的 saveSource（只有 AI 面板带
   *  "ai"）；批量包导入由 importWorkflow 显式传 "import" */
  private async createGraph(
    p: GraphCreateParams,
    userId: number,
    source: GraphVersionSource = saveSourceOf(p),
  ): Promise<GraphRecord> {
    const graphJson = parseGraphJson(p.graphJson);
    const row = await prisma.graphDefinition.create({
      data: {
        name: p.name,
        description: p.description ?? null,
        graphJson,
        userId,
      },
    });
    await recordGraphVersion(row.id, userId, source);
    return toGraphRecord(row);
  }

  /** graphJson 是否含 subflow/iterate 节点引用指定图（删除引用检查用；
   * 坏 JSON 容错 false） */
  private refOfGraphJson(graphJson: string, graphId: number): boolean {
    try {
      const nodes = (JSON.parse(graphJson) as { nodes?: unknown[] }).nodes;
      return (
        Array.isArray(nodes) &&
        nodes.some(
          (node) =>
            node !== null &&
            typeof node === "object" &&
            ((node as { kind?: unknown }).kind === "subflow" ||
              (node as { kind?: unknown }).kind === "iterate") &&
            (node as { graphId?: unknown }).graphId === graphId,
        )
      );
    } catch {
      return false;
    }
  }

  /** eventJson 是否为指向指定图的 taskFinished 链式配置（删除引用检查
   * 用；空/坏 JSON 容错 false） */
  private refOfEventJson(eventJson: string | null, graphId: number): boolean {
    if (!eventJson) {
      return false;
    }
    try {
      const parsed = JSON.parse(eventJson) as {
        source?: unknown;
        targetType?: unknown;
        targetId?: unknown;
      };
      return (
        parsed.source === "taskFinished" &&
        parsed.targetType === "graph" &&
        parsed.targetId === graphId
      );
    } catch {
      return false;
    }
  }

  /** 乐观锁落库：校验并规范化 graphJson → 带版本条件 updateMany → 读回落库后的行。
   * 乐观锁：前端携带的 version 与库内不符（他人已改/基于旧版编辑）→
   * VERSION_CONFLICT；通过则 version+1 落库（updateMany 支持 where 带
   * 非唯一字段 version，count=0 即冲突或已不归本人） */
  private async writeGraphUpdate(
    id: number,
    p: GraphUpdateParams,
    userId: number,
  ): Promise<GraphRow> {
    const graphJson = parseGraphJson(p.graphJson);
    const res = await prisma.graphDefinition.updateMany({
      where: { id, userId, version: p.version },
      data: {
        name: p.name,
        description: p.description ?? null,
        graphJson,
        version: { increment: 1 },
      },
    });
    if (res.count === 0) {
      throw new Error("VERSION_CONFLICT");
    }
    return prisma.graphDefinition.findUniqueOrThrow({ where: { id } });
  }

  /** 全量覆盖更新：归属校验 → 乐观锁落库 → 记一版（工作流版本历史）→ 回包。
   *  来源缺省取参数里的 saveSource（只有 AI 面板带 "ai"）；恢复到某一版由主进程
   *  显式传 "rollback"。记版本等完才回包：连着两次保存靠它排成先后（记不上不影响
   *  保存——recordGraphVersion 永不抛） */
  private async updateGraph(
    id: number,
    p: GraphUpdateParams,
    userId: number,
    source: GraphVersionSource = saveSourceOf(p),
  ): Promise<GraphRecord> {
    await this.assertGraphOwned(id, userId);
    const row = await this.writeGraphUpdate(id, p, userId);
    await recordGraphVersion(id, userId, source);
    return toGraphRecord(row);
  }

  /** AI 编排会话绑定回写：归属校验 + 局部更新 aiSessionId（null=解绑），
   *  不触碰 graphJson/version（与全量覆盖的 updateGraph 互不影响） */
  private async bindAiSession(
    id: number,
    aiSessionId: number | null,
    userId: number,
  ): Promise<GraphRecord> {
    await this.assertGraphOwned(id, userId);
    const res = await prisma.graphDefinition.updateMany({
      where: { id, userId },
      data: { aiSessionId },
    });
    if (res.count === 0) {
      throw new Error("GRAPH_NOT_FOUND");
    }
    const row = await prisma.graphDefinition.findUniqueOrThrow({
      where: { id },
    });
    return toGraphRecord(row);
  }

  /** 删除引用检查：被本人 graph 任务 / 其他图 subflow·iterate 节点 /
   * 任务 eventJson（taskFinished→graph）引用 → GRAPH_IN_USE:清单（渲染端
   * 按码映射文案）；无引用则先清 webhook 注册再事务先删节点行/run/版本行后删图
   * （应用层级联，SQLite 无外键，先例 automation delete）。归属前置必须
   * 有——automationRun 无 userId 列，否则他人图 id 会先删光其全部 run */
  private async deleteGraph(id: number, userId: number): Promise<void> {
    await this.assertGraphOwned(id, userId);
    const refs = await prisma.automationTask.findMany({
      where: { targetKind: "graph", graphId: id, userId },
      select: { name: true },
    });
    // eventJson 链式引用：JSON 列无法精确查询，取非空行内存解析匹配
    const eventRows = await prisma.automationTask.findMany({
      where: { userId, eventJson: { not: null } },
      select: { name: true, eventJson: true },
    });
    // 跨图引用（subflow/iterate 引用本图）：保存期不拦跨图合法性，
    // 删除期集中检查——悬空引用只在运行期 subflow_missing 暴露太晚
    const graphRows = await prisma.graphDefinition.findMany({
      where: { userId },
      select: { id: true, name: true, graphJson: true },
    });
    const names = [
      ...refs.map((row) => row.name),
      ...eventRows
        .filter((row) => this.refOfEventJson(row.eventJson, id))
        .map((row) => `${row.name}（事件触发）`),
      ...graphRows
        .filter(
          (row) => row.id !== id && this.refOfGraphJson(row.graphJson, id),
        )
        .map((row) => `${row.name}（子工作流）`),
    ];
    if (names.length > 0) {
      throw new Error(`GRAPH_IN_USE:${names.join(",")}`);
    }
    // webhook 注册先行清理（option 行 + 内存路由 + 在途运行中止），
    // 避免悬空 token 重启后复活
    const { unregisterWebhook } = await import("./webhook-server");
    await unregisterWebhook(id, userId);
    // graphRunNode 无 graphId 列（去会话化 2026-10-28，spec §3.1）：run 行
    // 删除前先取 run id 集合连带删节点行，避免孤儿行（SQLite 无外键）
    const runIds = (
      await prisma.automationRun.findMany({
        where: { graphId: id },
        select: { id: true },
      })
    ).map((row) => row.id);
    await prisma.$transaction(async (tx) => {
      await clearRunSessionOwners(tx, runIds, { graphIds: [id] });
      await tx.graphRunNode.deleteMany({ where: { runId: { in: runIds } } });
      await tx.automationRun.deleteMany({ where: { graphId: id } });
      // 版本历史行同样手工级联（工作流版本历史批）
      await tx.graphDefinitionVersion.deleteMany({ where: { graphId: id } });
      await tx.graphDefinition.deleteMany({ where: { id, userId } });
    });
    // run 级外置清理（A1 批 Task 2）：本图全部 run 的 checkpoint thread
    // （thread 前缀 graph-{id}-run-*）+ run-assets 目录，事务成功后吞错清
    await purgeRunExternals(
      runIds.map((runId) => ({ id: runId, graphId: id })),
    );
  }

  private async toggleGraph(
    id: number,
    enabled: boolean,
    userId: number,
  ): Promise<GraphRecord> {
    await this.assertGraphOwned(id, userId);
    const row = await prisma.graphDefinition.update({
      where: { id },
      data: { enabled },
    });
    return toGraphRecord(row);
  }

  async listGraphRuns(
    graphId: number,
    page: number,
    userId: number,
    topLevelOnly?: boolean,
  ): Promise<RunPage> {
    await this.assertGraphOwned(graphId, userId);
    const where = {
      graphId,
      ...(topLevelOnly
        ? { taskId: null, triggerType: { not: "subflow" } }
        : {}),
    };
    const [total, rows] = await Promise.all([
      prisma.automationRun.count({ where }),
      prisma.automationRun.findMany({
        where,
        orderBy: { startedAt: "desc" },
        skip: (page - 1) * RUN_PAGE_SIZE,
        take: RUN_PAGE_SIZE,
      }),
    ]);
    const graph = await prisma.graphDefinition.findUnique({
      where: { id: graphId },
      select: { name: true },
    });
    return {
      total,
      items: rows.map((r) => toGraphRunRecord(r, graph?.name ?? "-")),
    };
  }

  /** 运行节点详情行（去会话化 2026-10-28，spec §4 三层下钻第三层；
   *  执行详情批起 server-face automation/runNodes 同源消费）：graphRunNode
   *  无用户列，归属两段校验——先查 run 的 graphId（prompt 型 run graphId
   *  null 直拒），再查图 userId 精确匹配（终审收紧：null-userId 图在
   *  图列表/runPage 均不可见，节点详情不得倒置可读；原 null 宽容系
   *  误移植——executor subflow 归属亦为精确匹配）；老 run 无节点行
   *  返回空集，前端回落预览。C3-b（A3 批 Task 5）环图轮次行存储；C2 批
   *  Task 3（2026-11-29）读侧收敛放开：全轮行透出（每轮全文可独立
   *  钻取），排序保证同 nodeId 最大 round 行组内居首——旧 find() 消费
   *  仍命中末轮（relay 远端版本 skew 降级消除）；单轮 run 与旧 wire
   *  形态逐字节一致，行透出 round 供 UI 轮次消费。C2 批 Task 5
   *  （2026-11-29）steps 步骤直挂：两事件表按 graphRunId 各一次批查
   *  （无 N+1），模型名批查补位（monitor.repo 同款），core
   *  attachNodeSteps 切界归属挂行（server automation/runNodes mirror
   *  同源）；零事件行 steps 字段缺席（旧 wire 兼容） */
  async listRunNodes(
    runId: number,
    userId: number,
  ): Promise<AutomationRunNodeRecord[]> {
    const run = await prisma.automationRun.findFirst({
      where: { id: runId, graphId: { not: null } },
      select: { graphId: true },
    });
    if (!run?.graphId) {
      return [];
    }
    const graph = await prisma.graphDefinition.findUnique({
      where: { id: run.graphId },
      select: { userId: true },
    });
    if (!graph || graph.userId !== userId) {
      return [];
    }
    // id 升序 = 执行序：allRoundsLatestFirst 全轮行放开——每 nodeId 最大
    // round 行组内居首（旧 find() 语义保留），头行位置保持首次出现序，
    // 早轮行尾随透出（core 单份，server automation.repository 同源）；
    // 两事件表同轮询批查（graphRunId 直查各一次，非逐节点 N+1）
    const [rows, llmRows, toolRows] = await Promise.all([
      prisma.graphRunNode.findMany({
        where: { runId },
        orderBy: { id: "asc" },
      }),
      prisma.llmCallEvent.findMany({
        where: { graphRunId: runId },
        orderBy: { id: "asc" },
      }),
      prisma.toolCallEvent.findMany({
        where: { graphRunId: runId },
        orderBy: { id: "asc" },
      }),
    ]);
    const nodeRows = allRoundsLatestFirst(rows);
    // 模型名批查补位（monitor.repo 同款先例）：仅当 llm 事件带 modelId
    const modelIds = [
      ...new Set(
        llmRows.map((r) => r.modelId).filter((id): id is number => id !== null),
      ),
    ];
    const models = modelIds.length
      ? await prisma.model.findMany({
          where: { id: { in: modelIds } },
          select: { id: true, name: true },
        })
      : [];
    return attachNodeSteps(nodeRows, llmRows, toolRows, models);
  }

  /** 运行 trace 导出（C2 批 Task 4）：OTel span 树（core buildOtelSpanTree
   *  单源——节点父 span + 步骤子 span，id 确定性派生）JSON 落
   *  tracesDir()/{runId}.json，返回落盘路径。归属两段校验与 listRunNodes
   *  同源（run.graphId → graph.userId 精确匹配，prompt 型 run graphId
   *  null 直拒）；不符返回 null 不落盘（与 runNodes 空集语义同口径——
   *  不暴露存在性）。节点行/事件行均按 id 升序（执行序）直查，导出器
   *  消费原始执行序（非 listRunNodes 的展示排序）；老 run 无行无事件
   *  导出空 span 数组（校验通过即落盘） */
  async exportTrace(runId: number, userId: number): Promise<string | null> {
    const run = await prisma.automationRun.findFirst({
      where: { id: runId, graphId: { not: null } },
      select: { graphId: true },
    });
    if (!run?.graphId) {
      return null;
    }
    const graph = await prisma.graphDefinition.findUnique({
      where: { id: run.graphId },
      select: { userId: true },
    });
    if (!graph || graph.userId !== userId) {
      return null;
    }
    const [nodeRows, llmRows, toolRows] = await Promise.all([
      prisma.graphRunNode.findMany({
        where: { runId },
        orderBy: { id: "asc" },
      }),
      prisma.llmCallEvent.findMany({
        where: { graphRunId: runId },
        orderBy: { id: "asc" },
      }),
      prisma.toolCallEvent.findMany({
        where: { graphRunId: runId },
        orderBy: { id: "asc" },
      }),
    ]);
    const spans = buildOtelSpanTree(
      nodeRows,
      llmRows,
      toolRows.map((r) => ({ ...r, ok: r.state === "done" })),
    );
    const dir = tracesDir();
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, `${runId}.json`);
    await fs.writeFile(file, JSON.stringify(spans, null, 2), "utf8");
    return file;
  }

  /** 试运行（spec §5 手动触发）：无任务上下文，workspace 行须自查归属
   * （任务运行经 assertTaskRefsOwned，此处试运行自行校验）；互斥
   * GRAPH_ALREADY_RUNNING；执行 fire-and-forget。draftJson
   * 为编辑器当前草稿（有则覆盖库内版本执行——试的是改后的图，运行
   * 记录仍归属原图；合法性由 executor parseGraphJson 兜底落库可见）。
   * 输入归一（切片 D）：按目标图（含草稿覆盖）inputSchema 做 required
   * 校验与 default 填充——缺参在此结构化报错，不再等模板渲染期才炸。
   * 返回的 runId 在运行行创建之后才回包（不等执行结束），创建之前失败则拒绝 */
  async runTest(
    id: number,
    rawInputs: Record<string, unknown>,
    workspaceId: number,
    userId: number,
    draftJson?: string,
  ): Promise<number> {
    const graph = await prisma.graphDefinition.findFirst({
      where: { id, userId },
    });
    if (!graph) {
      throw new Error(`graph ${id} not found`);
    }
    const workspace = await prisma.workspace.findFirst({
      where: { id: workspaceId, userId },
    });
    if (!workspace) {
      throw new Error("WORKSPACE_NOT_FOUND");
    }
    if (graphTestInflight.has(id)) {
      throw new Error("GRAPH_ALREADY_RUNNING");
    }
    const target =
      typeof draftJson === "string" && draftJson.trim() !== ""
        ? { ...graph, graphJson: draftJson }
        : graph;
    const inputs = this.normalizeInputsFor(target, rawInputs);
    return this.launchTestRun(target, inputs, workspace);
  }

  /** 目标图 inputSchema → 入口归一（required 校验 + default 填充 + 类型
   *  归一；schema 不可解析时按无声明直通——旧图无 schema 场景不设障） */
  private normalizeInputsFor(
    graph: GraphRow,
    rawInputs: Record<string, unknown>,
  ): Record<string, GraphInputValue> {
    let schema: unknown;
    try {
      schema = (JSON.parse(graph.graphJson) as { inputSchema?: unknown })
        .inputSchema;
    } catch {
      return {};
    }
    const result = normalizeGraphInputs(
      parseInputSchema(schema as Record<string, unknown>),
      rawInputs,
    );
    if (!result.ok) {
      throw new Error(
        `输入参数无效：\n${result.issues.map((issue) => `- ${issue.message}`).join("\n")}`,
      );
    }
    return result.inputs;
  }

  /** 试运行的通道入口（输入记忆，工作流列表第 3 批，设计 §6）：发起成功 → 先把这次
   *  的输入记为上次输入、再回包。回包排在写之后——渲染层收到回包后重取输入记忆，
   *  取到的就是这次的输入。记的是上送的原始输入（入口归一之前的）；recordLastInput
   *  永不抛，记不上不影响发起 */
  private async runTestAndRecordInput(
    id: number,
    inputs: Record<string, unknown>,
    workspaceId: number,
    userId: number,
    draftJson?: string,
  ): Promise<{ runId: number }> {
    const runId = await this.runTest(
      id,
      inputs,
      workspaceId,
      userId,
      draftJson,
    );
    await recordLastInput(id, userId, { inputs, workspaceId });
    return { runId };
  }

  /** 互斥占位后发射（check→set 间无 await，防并发双跑）：executor 吞
   * 异常落库，catch 仅兜 create run 之前的意外；收尾清 inflight、发布
   * taskFinished(targetType=graph) 事件——T10 留的图试运行发布点（事件
   * 触发的图链式任务由此续上）。run_workflow 工具异步触发共用此发射口
   * （工具侧仅前置互斥，互斥 set 在此收口）。返回的 Promise 在运行行
   * 创建后兑现 runId、创建之前失败则拒绝（工作流列表第 2 批）；
   * run_workflow 工具的发射口不读它 */
  launchTestRun(
    graph: GraphRow,
    inputs: Record<string, GraphInputValue>,
    workspace: { id: number; directoryPath: string | null },
  ): Promise<number> {
    const abort = new AbortController();
    const tracked = trackedRunId();
    graphTestInflight.set(graph.id, abort);
    void executeGraphRun({
      graph,
      task: null,
      inputs,
      triggerType: "manual",
      attempt: 1,
      abort: abort.signal,
      workspace: { id: workspace.id, directoryPath: workspace.directoryPath },
      disabledTools: this.disabledTools,
      onRunId: tracked.resolve,
    })
      .catch((e): "failed" => {
        Log.error("图试运行失败", graph.id, e);
        tracked.reject(e);
        return "failed";
      })
      .then((outcome) => this.publishTestOutcome(graph.id, outcome))
      .finally(() => {
        graphTestInflight.delete(graph.id);
      });
    return tracked.promise;
  }

  /** 试运行的收尾发布（launchTestRun 的 then 段）：挂起等待审批不是终态，不发
   * taskFinished 链式事件（resume 通道从不发布该事件——T3 既有语义，链式下游在
   * 挂起+恢复后错过该次事件，已知边界；此处发即 outcome-agnostic 链双触发） */
  private publishTestOutcome(
    graphId: number,
    outcome: Awaited<ReturnType<typeof executeGraphRun>>,
  ): void {
    if (outcome === "interrupted") {
      return;
    }
    void publishAutomationEvent({
      source: "taskFinished",
      targetType: "graph",
      targetId: graphId,
      outcome,
    });
  }

  /** 手工中断试运行：归属校验后 abort 在途控制器（reason=USER_CANCELLED
   *  供 executor 区分用户中断与 webhook 超时/调度退出类 abort）；run
   *  终态由执行收尾落 failed（error 归一见 executor user_aborted） */
  async cancelTestRun(id: number, userId: number): Promise<void> {
    const graph = await prisma.graphDefinition.findFirst({
      where: { id, userId },
    });
    if (!graph) {
      throw new Error("GRAPH_NOT_FOUND");
    }
    const abort = graphTestInflight.get(id);
    if (!abort) {
      throw new Error("GRAPH_NOT_RUNNING");
    }
    abort.abort(new Error("USER_CANCELLED"));
  }

  /** 失败 run 断点续跑（A1 批 Task 3）：校验原 run（归属图/失败终态/
   *  工作空间可解析）后按原 run 的 graphJsonSnapshot 覆盖发射——core
   *  resume 分流按 checkpoint 探测二择：saver 在座自断点重入（断点前
   *  节点不重执行、trace 继承），否则退化全新执行 attempt+1（不误报
   *  断点）；attempt/triggerType 由 core 权威派生（新 run 行
   *  attempt=原行+1、triggerType=retry）。目标图版本裁定：快照优先
   *  （checkpoint 状态由快照结构产生，图改后按现行版本续跑会结构错位
   *  ——resumeGraphJsonOf 单份，坏快照回落现行版本）。
   *  挂起恢复（A1 批 Task 4）：原 run 为 interrupted 时 resumePayload
   *  （审批决议 true/false）必带——core 以 Command({resume}) 重入同
   *  thread，approve 节点按决议走 true/false 分支；缺决议/失败 run 带
   *  决议均在通道层拒绝。挂起原行挂任务时反解任务行传入（review NF-1
   *  闭环：恢复 run 收尾推进调度相位一次）。
   *  返回的 Promise 在运行行创建后兑现新运行的 id、创建之前失败则拒绝
   *  （与 launchTestRun 同款，工作流列表第 3 批）
   */
  async resumeRun(
    runId: number,
    userId: number,
    resumePayload?: boolean,
  ): Promise<number> {
    // 通道层类型硬化（review NF-4，对齐 server DTO @IsBoolean）：IPC 无
    // schema 校验，字符串 "true" 等乱值若放行会被 core === true 收窄静默
    // 落拒绝——显式可读拒绝（缺席 = T3 失败续跑语义，合法）
    if (resumePayload !== undefined && typeof resumePayload !== "boolean") {
      throw new Error("RUN_DECISION_INVALID");
    }
    const run = await prisma.automationRun.findUnique({
      where: { id: runId },
    });
    if (!run?.graphId) {
      throw new Error("RUN_NOT_FOUND");
    }
    const graph = await prisma.graphDefinition.findFirst({
      where: { id: run.graphId, userId },
    });
    if (!graph) {
      throw new Error("GRAPH_NOT_FOUND");
    }
    if (run.status !== "failed" && run.status !== "interrupted") {
      throw new Error("RUN_NOT_RESUMABLE");
    }
    if (run.status === "interrupted" && resumePayload === undefined) {
      throw new Error("RUN_DECISION_REQUIRED");
    }
    if (run.status === "failed" && resumePayload !== undefined) {
      throw new Error("RUN_NOT_INTERRUPTED");
    }
    if (run.workspaceId == null) {
      throw new Error("RUN_NOT_RESUMABLE");
    }
    const workspace = await prisma.workspace.findFirst({
      where: { id: run.workspaceId, userId },
    });
    if (!workspace) {
      throw new Error("WORKSPACE_NOT_FOUND");
    }
    if (graphTestInflight.has(graph.id)) {
      throw new Error("GRAPH_ALREADY_RUNNING");
    }
    // 挂起恢复推进闭环（review NF-1 后半 + NF-9 门控）：interrupted 原行
    // 反解任务行传入——恢复 run 收尾经 advanceTaskAfterRun→advanceTask 推进
    // 调度相位（lastRunAt/nextRunAt 前进，挂起环解除；新 run 行并落 taskId
    // 归属）。门控三面：① failed 续跑（T3）相位已在原失败收尾消费——维持
    // task:null 不双计；② NF-9 原行起源限调度族（schedule/catchUp/retry）
    // ——manual（runNow 试跑）/event（链式触发）起源本就不消耗调度相位
    // （advanceTask 明文不变量），恢复 run 恒以 triggerType:"retry" 发射，
    // 若放行会借道推进（once 任务被静默 expired）；retry 起源虽可溯至
    // manual 根（重试扫描不滤起源），但同起源 run 正常完成即推进（既有
    // advanceTask 语义按 run 自身 triggerType），恢复与不挂起孪生行为
    // 一致，不做链回溯；③ 任务行缺席（试运行挂起/任务已删/不归本人）回
    // 落试运行语义（不推进）
    const task =
      run.status === "interrupted" &&
      run.taskId != null &&
      SCHEDULE_CONSUMING_TRIGGERS.has(run.triggerType)
        ? await prisma.automationTask.findFirst({
            where: { id: run.taskId, userId },
          })
        : null;
    // 任务在途互斥（review NF-10）：任务 run 在途（调度/retry/runNow）时
    // 恢复同任务旧挂起 run = 同任务双 run 并发——与 runNow 的
    // TASK_ALREADY_RUNNING 互斥同判，亦避免发射侧占位覆盖在途控制器；
    // 位于图互斥占位之前，拒绝路径不泄漏 graphTestInflight
    if (task && inflight.has(task.id)) {
      throw new Error("TASK_ALREADY_RUNNING");
    }
    return this.launchResumeRun(
      {
        ...graph,
        graphJson: resumeGraphJsonOf(graph.graphJson, run.graphJsonSnapshot),
      },
      { id: workspace.id, directoryPath: workspace.directoryPath },
      runId,
      resumePayload,
      task,
    );
  }

  /** 断点续跑发射（mirror launchTestRun：互斥占位（check→set 间无
   *  await）+ fire-and-forget + 收尾清 inflight；
   *  executor 吞异常落库，catch 仅兜 create run 之前的意外；断点续跑
   *  语义的 attempt/triggerType/trace 继承全在 core resume 分流收口。
   *  挂起恢复（A1 批 Task 4）：resumePayload 透传 core（interrupted
   *  原挂起 run 以 Command resume 重入；缺席 = T3 null 重入语义）；
   *  task（review NF-1 闭环）= 挂起原行反解的任务行——恢复 run 收尾
   *  推进调度相位（failed 续跑/试运行挂起为 null，不推进）。
   *  任务 inflight 占位（review NF-10）：恢复 run 收尾链（run 行翻终态
   *  → advanceTask 推相位）两次提交非原子——run 行一翻 success 调度
   *  冻结即解除，窗口内 tick 读「success + 相位未推进 + 不在任务
   *  inflight」判 execute 重复拉起全图（正常调度 run 免疫：任务
   *  inflight 贯穿其收尾链）。task 在座时占入共享任务 inflight（同一
   *  AbortController 双注册——runNow 互斥与 stop abort 联动同权），
   *  清理在 .finally（executeGraphRun settle 后收尾链已全部提交），
   *  与 scheduler launch 生命周期同构——catch/异常路径均经 finally，
   *  无泄漏面。返回的 Promise 在运行行创建后兑现新运行的 id、创建之前
   *  失败则拒绝（与 launchTestRun 同款，工作流列表第 3 批）
   */
  launchResumeRun(
    graph: GraphRow,
    workspace: { id: number; directoryPath: string | null },
    resumeFromRunId: number,
    resumePayload?: boolean,
    task: AutomationTaskRow | null = null,
  ): Promise<number> {
    const abort = new AbortController();
    const tracked = trackedRunId();
    graphTestInflight.set(graph.id, abort);
    if (task) {
      inflight.set(task.id, abort);
    }
    void executeGraphRun({
      graph,
      task,
      // inputs 仅降级全新执行路径消费（断点重入 null 输入，输入态在
      // checkpoint 里）；空对象在 core 降级分支经 inputSchema 归一
      // （default 填充/required 缺失抛 resume_inputs_invalid——review I-1
      // 修复，此前「default 兜底」宣称不实）
      inputs: {},
      triggerType: "retry",
      attempt: 1,
      abort: abort.signal,
      workspace: { id: workspace.id, directoryPath: workspace.directoryPath },
      disabledTools: this.disabledTools,
      resumeFromRunId,
      onRunId: tracked.resolve,
      ...(resumePayload !== undefined ? { resumePayload } : {}),
    })
      .catch((e): "failed" => {
        Log.error("图断点续跑失败", graph.id, e);
        tracked.reject(e);
        return "failed";
      })
      .finally(() => this.releaseResumeSlots(graph.id, task));
    return tracked.promise;
  }

  /** 断点续跑的两表释放（launchResumeRun 的 finally 段，review NF-10）：任务占位随
   *  收尾链提交后释放（executeGraphRun settle 时 advanceTask 已落库——此后 tick 读到
   *  的相位已前进，窗口不存在），再释放图占位。catch/异常路径均经 finally，无泄漏面 */
  private releaseResumeSlots(
    graphId: number,
    task: AutomationTaskRow | null,
  ): void {
    if (task) {
      inflight.delete(task.id);
    }
    graphTestInflight.delete(graphId);
  }
}
