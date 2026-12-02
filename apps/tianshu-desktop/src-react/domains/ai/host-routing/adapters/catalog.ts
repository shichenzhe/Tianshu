/** 远程适配器·catalog 域——自 remote-catalog.ts 按域拆出（2026-12-02），
 * 内容逐字迁移零行为变化；remote-catalog.ts re-export 保老 import 链 */
import ServerApi from "../../server/api/server.api";
import { RemoteWorkspaceBrief } from "@tianshu/protocol";
import { AssistantRecord } from "../../api/assistant.api";
import {
  ListRemoteResult,
  MODEL_TYPES,
  ModelCapabilities,
  ModelCreateParams,
  ModelRecord,
  ModelType,
  ModelUpdateParams,
  TestConnectionResult,
} from "../../api/model.api";
import {
  PROVIDER_TYPES,
  ProviderCreateParams,
  ProviderRecord,
  ProviderType,
  ProviderUpdateParams,
} from "../../api/provider.api";
import { WorkspaceRecord } from "../../api/workspace.api";
import { RemoteModel, RemoteProvider } from "../../server/api/server.api";
import { SkillRecord } from "../../skills/api/skill.api";

/** RemoteModel → ModelRecord（type 五值收窄防远程新类型炸枚举面；
 * null → 缺省；时间戳远端不透出缺省空串）。批5：能力矩阵 JSON 安全
 * 解析 + 单价/备选/contextWindow 透传（此前 contextWindow 亦漏映射） */
function parseRemoteCapabilities(
  raw: string | null | undefined,
): ModelCapabilities | undefined {
  if (!raw) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed !== null &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
      ? (parsed as ModelCapabilities)
      : undefined;
  } catch {
    return undefined;
  }
}

function toModelRecord(row: RemoteModel): ModelRecord {
  const type: ModelType = MODEL_TYPES.includes(row.type as ModelType)
    ? (row.type as ModelType)
    : "llm";
  return {
    id: row.id,
    providerId: row.providerId,
    modelId: row.modelId,
    ...(row.name != null ? { name: row.name } : {}),
    enabled: row.enabled,
    type,
    ...(row.temperature != null ? { temperature: row.temperature } : {}),
    ...(row.topP != null ? { topP: row.topP } : {}),
    ...(row.maxTokens != null ? { maxTokens: row.maxTokens } : {}),
    ...(row.contextWindow != null ? { contextWindow: row.contextWindow } : {}),
    capabilities: parseRemoteCapabilities(row.capabilities),
    ...(row.priceInPerMTokens != null
      ? { priceInPerMTokens: row.priceInPerMTokens }
      : {}),
    ...(row.priceOutPerMTokens != null
      ? { priceOutPerMTokens: row.priceOutPerMTokens }
      : {}),
    ...(row.fallbackModelId != null
      ? { fallbackModelId: row.fallbackModelId }
      : {}),
    createdAt: "",
    updatedAt: "",
  };
}

/** RemoteProvider → ProviderRecord（type 四值收窄；apiKey 脱敏掩码
 * 原样直传——只读展示语义，编辑保存由 providerSave 掩码回传约定承载） */
function toProviderRecord(row: RemoteProvider): ProviderRecord {
  const type: ProviderType = (PROVIDER_TYPES as readonly string[]).includes(
    row.type,
  )
    ? (row.type as ProviderType)
    : "openai-compatible";
  return {
    id: row.id,
    name: row.name,
    type,
    baseUrl: row.baseUrl,
    ...(row.apiKey != null ? { apiKey: row.apiKey } : {}),
    ...(row.extraHeaders != null ? { extraHeaders: row.extraHeaders } : {}),
    enabled: row.enabled,
    createdAt: "",
    updatedAt: "",
  };
}

/** RemoteWorkspaceBrief → WorkspaceRecord（HD-A2：侧栏远端树分组数据；
 * null → undefined 走 UI 既有缺省分支；时间戳远端不透出缺省空串） */
function toWorkspaceRecord(brief: RemoteWorkspaceBrief): WorkspaceRecord {
  return {
    id: brief.id,
    name: brief.name,
    ...(brief.directoryPath != null
      ? { directoryPath: brief.directoryPath }
      : {}),
    ...(brief.defaultModelId != null
      ? { defaultModelId: brief.defaultModelId }
      : {}),
    createdAt: "",
    updatedAt: "",
  };
}

/** 远端工作空间列表（单 UI 远程态侧栏分组树） */
export async function remoteWorkspaceList(
  connId: string,
): Promise<WorkspaceRecord[]> {
  const briefs = await ServerApi.workspaceList(connId);
  return briefs.map(toWorkspaceRecord);
}

/** 远端工作空间写面（2026-11-09 批）：Brief → Record 同款转换
 *  （时间戳远端不透出缺省空串——消费面不依赖） */
export async function remoteWorkspaceCreate(
  params: { name: string; icon?: string; defaultModelId?: number },
  connId: string,
): Promise<WorkspaceRecord> {
  return toWorkspaceRecord(await ServerApi.workspaceCreate(params, connId));
}

export async function remoteWorkspaceUpdate(
  params: {
    id: number;
    name?: string;
    icon?: string;
    defaultModelId?: number;
  },
  connId: string,
): Promise<WorkspaceRecord> {
  return toWorkspaceRecord(await ServerApi.workspaceUpdate(params, connId));
}

export async function remoteWorkspaceDelete(
  id: number,
  connId: string,
): Promise<void> {
  await ServerApi.workspaceDelete(id, connId);
}

export async function remoteModelList(connId: string): Promise<ModelRecord[]> {
  const bundle = await ServerApi.providerBundle(connId);
  return bundle.models.map(toModelRecord);
}

/** 远程技能概要行（skillsQuery 返回；protocol RemoteSkillBrief 同构） */
interface RemoteSkillBrief {
  name: string;
  description?: string | null;
  enabled?: boolean;
}

/** 远程技能行 → SkillRecord（id 恒 0——远端无库内行 id，消费面按 name
 * 索引，管理页（唯一 id 消费点）远程态已整页门控；enabled 缺省 true
 * ——远端未上报视作启用，联想面不丢技能） */
function toSkillRecord(brief: RemoteSkillBrief): SkillRecord {
  return {
    id: 0,
    name: brief.name,
    slug: null,
    version: null,
    source: "",
    dir: "",
    description: brief.description ?? null,
    enabled: brief.enabled ?? true,
    installedAt: "",
    scenarios: null,
  };
}

/** 远程技能清单（联想候选/启停子菜单/专家表单消费面） */
export async function remoteSkillList(connId: string): Promise<SkillRecord[]> {
  const briefs = await ServerApi.skillsQuery(connId);
  return briefs.map(toSkillRecord);
}

export async function remoteProviderList(
  connId: string,
): Promise<ProviderRecord[]> {
  const bundle = await ServerApi.providerBundle(connId);
  return bundle.providers.map(toProviderRecord);
}

/** 模型连通测试：远程无按模型行端点——bundle 查归属 provider 走
 * providerTest（轻探上游 /models），{ok,message} → TestConnectionResult */
export async function remoteModelTest(
  id: number,
  connId: string,
): Promise<TestConnectionResult> {
  const bundle = await ServerApi.providerBundle(connId);
  const row = bundle.models.find((m) => m.id === id);
  if (!row) {
    throw new Error("远程主机不存在该模型（列表已过期，请刷新后重试）");
  }
  const result = await ServerApi.providerTest(row.providerId, connId);
  return { success: result.ok, message: result.message };
}

/** 远程专家概要行 → AssistantRecord（发送选专家消费面：name/icon/
 * description/quickPrompts；systemPrompt 远端不透出缺省空串） */
export async function remoteAssistantList(
  connId: string,
): Promise<AssistantRecord[]> {
  const rows = await ServerApi.assistantList(connId);
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    systemPrompt: "",
    ...(row.icon != null ? { icon: row.icon } : {}),
    ...(row.description != null ? { description: row.description } : {}),
    ...(row.quickPrompts != null ? { quickPrompts: row.quickPrompts } : {}),
    builtin: false,
    createdAt: "",
    updatedAt: "",
  }));
}

// —— provider/model 写面（HD-P3a：单 UI 模型页远程可编辑，upsert 语义；
// P2-4 后 save 差量化 + 回传 savedIds——create/update 均直传免编舞） ——

/** 新建 provider：save 回传 savedProviderIds 定位新行（P2-4 前为
 * 保存前后 bundle diff 编舞） */
export async function remoteProviderCreate(
  params: ProviderCreateParams,
  connId: string,
): Promise<ProviderRecord> {
  const bundle = await ServerApi.providerSave({ providers: [params] }, connId);
  const savedId = bundle.savedProviderIds?.[0];
  const row =
    savedId != null
      ? bundle.providers.find((p) => p.id === savedId)
      : undefined;
  if (!row) {
    throw new Error("远程主机未返回新建服务商行");
  }
  return toProviderRecord(row);
}

/** 更新 provider：带 id 差量直传（P2-4 后 server DTO 可选化——未携键
 * 保留现值；apiKey/extraHeaders 未填=远端不改，掩码回传=按未传处理） */
export async function remoteProviderUpdate(
  params: ProviderUpdateParams,
  connId: string,
): Promise<ProviderRecord> {
  const saved = await ServerApi.providerSave({ providers: [params] }, connId);
  const row = saved.providers.find((p) => p.id === params.id);
  if (!row) {
    throw new Error("远程主机不存在该服务商（列表已过期，请刷新后重试）");
  }
  return toProviderRecord(row);
}

export async function remoteProviderDelete(
  id: number,
  connId: string,
): Promise<void> {
  await ServerApi.providerDelete({ providerIds: [id] }, connId);
}

/** 新建 model：save 回传 savedModelIds 定位新行。capabilities 在本地 API
 *  形为对象（批5），server save DTO 为 JSON 字符串——发送前序列化 */
type ModelSaveWire = Omit<ModelUpdateParams, "capabilities"> & {
  capabilities?: string | null;
};

function toModelSaveWire(
  params: ModelCreateParams | ModelUpdateParams,
): ModelSaveWire {
  // 联合形态先归一到 Update 形（结构子集，仅剥 capabilities 后展开）
  const { capabilities, ...rest } = params as ModelUpdateParams;
  return {
    ...rest,
    ...(capabilities !== undefined
      ? {
          capabilities:
            capabilities === null ? null : JSON.stringify(capabilities),
        }
      : {}),
  };
}

export async function remoteModelCreate(
  params: ModelCreateParams,
  connId: string,
): Promise<ModelRecord> {
  const bundle = await ServerApi.providerSave(
    { models: [toModelSaveWire(params)] },
    connId,
  );
  const savedId = bundle.savedModelIds?.[0];
  const row =
    savedId != null ? bundle.models.find((m) => m.id === savedId) : undefined;
  if (!row) {
    throw new Error("远程主机未返回新建模型行");
  }
  return toModelRecord(row);
}

export async function remoteModelUpdate(
  params: ModelUpdateParams,
  connId: string,
): Promise<ModelRecord> {
  // 同 provider 款：P2-4 后差量直传（未携键保留现值）
  const saved = await ServerApi.providerSave(
    { models: [toModelSaveWire(params)] },
    connId,
  );
  const row = saved.models.find((m) => m.id === params.id);
  if (!row) {
    throw new Error("远程主机不存在该模型（列表已过期，请刷新后重试）");
  }
  return toModelRecord(row);
}

export async function remoteModelDelete(
  id: number,
  connId: string,
): Promise<void> {
  await ServerApi.providerDelete({ modelIds: [id] }, connId);
}

/** 拉取上游模型清单：providerFetchModels 形状转换（name → ownedBy） */
export async function remoteModelListRemote(
  providerId: number,
  connId: string,
): Promise<ListRemoteResult> {
  const result = await ServerApi.providerFetchModels(providerId, connId);
  return {
    success: result.success,
    ...(result.errorCode != null ? { errorCode: result.errorCode } : {}),
    message: result.message,
    models: result.models.map((m) => ({
      modelId: m.modelId,
      ...(m.name != null ? { ownedBy: m.name } : {}),
    })),
  };
}
// ============ orchestration 域适配器（orchestration 路由化批 2026-11-10） ============
// 编排页 GraphApi 的远程数据面：graph/automation 端点（GA-T8 九端点 +
// 本批 toggle/runs/runNodes）→ 编排页 GraphRecord/GraphRunPage 形状。
// 深水功能（导入导出/AI 润色/单节点测试）依赖本地文件系统或本地
// executor，远程态由 api 层显式拒绝（orchestration.api.ts 门控），
// 不在此补适配。
