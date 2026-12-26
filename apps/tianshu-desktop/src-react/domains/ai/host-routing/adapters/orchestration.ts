/** 远程适配器·orchestration 域——自 remote-catalog.ts 按域拆出（2026-12-02），
 * 内容逐字迁移零行为变化；remote-catalog.ts re-export 保老 import 链 */
import ServerApi from "../../server/api/server.api";
import RemoteGraphApi from "../../server/api/graph.api";
import {
  GraphRecord,
  GraphRunNodeRow,
  GraphRunPage,
} from "../../orchestration/api/orchestration.api";
import {
  type RemoteGraphRecord,
  type RemoteWebhookConfig,
  type RemoteWebhookManage,
} from "../../server/api/graph.api";
import {} from "../../server/api/server.api";

/** RemoteGraphRecord → GraphRecord（老无头端 updatedAt/nodeCount 缺席
 * 兜底：nodeCount 客户端从 graphJson 派生、updatedAt 回落 createdAt） */
function toGraphRecord(row: RemoteGraphRecord): GraphRecord {
  let nodeCount = row.nodeCount ?? 0;
  if (nodeCount === 0 && row.graphJson) {
    try {
      const nodes = (JSON.parse(row.graphJson) as { nodes?: unknown }).nodes;
      if (Array.isArray(nodes)) {
        nodeCount = nodes.length;
      }
    } catch {
      // 坏 JSON 兜底 0（server 侧同款容错）
    }
  }
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? undefined,
    graphJson: row.graphJson,
    version: row.version,
    enabled: row.enabled,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt ?? row.createdAt,
    nodeCount,
  };
}

const ORCH_LIST_PAGE_SIZE = 200;

/** 图列表全量拉取（编排页 list 无分页语义——大页续页到取完） */
export async function remoteGraphList(connId: string): Promise<GraphRecord[]> {
  const records: RemoteGraphRecord[] = [];
  let page = 1;
  for (;;) {
    const result = await RemoteGraphApi.graphList(
      { page, pageSize: ORCH_LIST_PAGE_SIZE },
      connId,
    );
    records.push(...result.records);
    if (records.length >= result.total || result.records.length === 0) {
      break;
    }
    page += 1;
  }
  return records.map(toGraphRecord);
}

export async function remoteGraphSave(
  params: {
    id?: number;
    name: string;
    description?: string;
    graphJson: string;
    version?: number;
  },
  connId: string,
): Promise<GraphRecord> {
  return toGraphRecord(await RemoteGraphApi.graphSave(params, connId));
}

export async function remoteGraphDelete(
  id: number,
  connId: string,
): Promise<void> {
  await RemoteGraphApi.graphDelete(id, connId);
}

export async function remoteGraphToggle(
  id: number,
  enabled: boolean,
  connId: string,
): Promise<GraphRecord> {
  return toGraphRecord(await RemoteGraphApi.graphToggle(id, enabled, connId));
}

/** 图运行历史（wire 剔 graphTrace 精简面——桌面 RunRecord.graphTrace
 * 可选，节点级详情走 runNodes 主路径，老 run trace 预览远程态缺省） */
export async function remoteGraphRuns(
  graphId: number,
  page: number,
  connId: string,
  topLevelOnly?: boolean,
): Promise<GraphRunPage> {
  const result = topLevelOnly
    ? await RemoteGraphApi.graphRuns(graphId, page, connId, undefined, true)
    : await RemoteGraphApi.graphRuns(graphId, page, connId);
  return {
    total: result.total,
    items: result.items as GraphRunPage["items"],
  };
}

export async function remoteGraphRunNodes(
  runId: number,
  connId: string,
): Promise<GraphRunNodeRow[]> {
  return (await RemoteGraphApi.graphRunNodes(
    runId,
    connId,
  )) as GraphRunNodeRow[];
}

/** 试运行：远端只跑库内版本——draftJson 与库内不一致时先保存再跑
 * （远程态「试跑=保存后跑」，与本地「试跑草稿不落库」的语义差异在
 * 此收敛；workspaceId 为远端空间 id——GraphTestRunDialog 的空间选择
 * 已走路由化 workspace api，天然取到远端 id） */
export async function remoteGraphRunTest(
  id: number,
  inputs: Record<string, unknown>,
  workspaceId: number,
  draftJson: string | undefined,
  connId: string,
): Promise<{ runId: number }> {
  const page = await RemoteGraphApi.graphList(
    { page: 1, pageSize: ORCH_LIST_PAGE_SIZE },
    connId,
  );
  const row = page.records.find((r) => r.id === id);
  if (!row) {
    throw new Error("GRAPH_NOT_FOUND");
  }
  if (draftJson != null && draftJson !== row.graphJson) {
    await RemoteGraphApi.graphSave(
      {
        id,
        version: row.version,
        name: row.name,
        description: row.description,
        graphJson: draftJson,
      },
      connId,
    );
  }
  return RemoteGraphApi.graphRun(
    id,
    connId,
    inputs as Record<string, string>,
    workspaceId,
  );
}

/** 中止试运行：远端 runAbort 按 runId——查该图最新 running run 归位
 * （graphTestInflight 互斥保证单图至多一个在途 run；查不到对齐本地
 * GRAPH_NOT_RUNNING 语义） */
export async function remoteGraphCancelTestRun(
  graphId: number,
  connId: string,
): Promise<void> {
  const runs = await RemoteGraphApi.graphRuns(graphId, 1, connId, "running");
  const runId = (runs.items as Array<{ id: number }>)[0]?.id;
  if (runId == null) {
    throw new Error("GRAPH_NOT_RUNNING");
  }
  await RemoteGraphApi.graphRunAbort(runId, connId);
}

/** 失败 run 断点续跑（A1 批 Task 3）：远端 graph/runResume 按 runId——
 * 202 受理即回新 runId（执行流经 graph.run.updated 事件回传），语义
 * 与本地 resumeRun 通道对称。resumePayload（A1 批 Task 4）：挂起 run
 * 审批决议（true/false），缺席 = 失败续跑语义 */
export async function remoteGraphResumeRun(
  runId: number,
  connId: string,
  resumePayload?: boolean,
): Promise<{ runId: number }> {
  return RemoteGraphApi.graphRunResume(runId, connId, resumePayload);
}

/** webhook 三件：远端 url 为相对路径（/webhook/<token>），direct 连接
 * 拼 baseUrl 成绝对地址（GraphPanel 同口径）；relay 无 baseUrl 时保留
 * 相对路径（webhook 本为 HTTP 入站面，relay 场景天然受限） */
async function absolutizeWebhookUrl(
  manage: RemoteWebhookManage,
  connId: string,
): Promise<RemoteWebhookManage> {
  if (!manage.url || manage.url.startsWith("http")) {
    return manage;
  }
  const list = await ServerApi.listConnections();
  const conn = list.connections.find((c) => c.id === connId);
  if (conn?.baseUrl) {
    return {
      ...manage,
      url: `${conn.baseUrl.replace(/\/+$/, "")}${manage.url}`,
    };
  }
  return manage;
}

export async function remoteGraphWebhook(
  action: "enable" | "disable" | "status",
  graphId: number,
  connId: string,
  config?: RemoteWebhookConfig,
): Promise<RemoteWebhookManage> {
  const manage =
    action === "enable"
      ? await RemoteGraphApi.webhookEnable(graphId, connId, config)
      : action === "disable"
        ? await RemoteGraphApi.webhookDisable(graphId, connId)
        : await RemoteGraphApi.webhookStatus(graphId, connId);
  return absolutizeWebhookUrl(manage, connId);
}

// —— automation 域适配器（automation/library 路由化批 2026-11-10）——
// 任务页数据面：RemoteTaskRecord 与 TaskRecord 字段同构（scheduleJson
// 两侧均为 JSON 序列字符串，组件层 JSON.parse 还原），直转补 storagePath
// 类兜底即可；toggle 无专端点——查行读改写走 save 全量（Ruling 12，与
// GraphPanel 启停先例同款）。
