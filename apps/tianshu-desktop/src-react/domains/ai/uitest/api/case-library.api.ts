/**
 * 中心共享用例库遥控 API（uitest 四期二线 T4，spec 2026-11-28 §4）：
 * case-library/* 十段端点的 server:* 通道封装——读面 GET 三通道
 * （server:caseLibraryList/Get/Versions，主进程 remoteGetHandler query 串
 * 化）+ 写面 POST 七通道（create/update/delete/rollback/lease/
 * leaseHeartbeat/leaseRelease）。publish 无直通通道——发布走
 * uitest:casePublishToTeam 编排通道（拒发前置 + 载荷收窄 + centralId 回填
 * 在主进程）。消费契约与 server.api.requestRemote 同款：{status, body} 全
 * 信封、判错查 body.success（业务错抛 RemoteRequestError 携 code）；乐观
 * 锁败者 409 恰三键载荷信封 {success:false, version, lastModifiedBy}（无
 * code/message 键，TeamStatusFilter 载荷型冲突分支）→
 * CaseVersionConflictError 机器可判（R63/R71——UI 据此提示「已被
 * <lastModifiedBy> 更新为 v<version>」+刷新重试）。wire 类型为
 * tianshu-server case-library.controller 出参 type-only 同构副本。
 */
import { invoke, type IPCChannel } from "@/lib/ipc";
import { RemoteRequestError } from "@/domains/ai/server/api/server.api";

/** 中心用例行（list 列表行/get 详情共通基面；不含 stepsJson——列表瘦身） */
export interface CentralCaseSummary {
  id: string;
  name: string;
  baseUrl: string;
  description: string | null;
  tagsJson: string | null;
  version: number;
  createdBy: string;
  lastModifiedBy: string;
  lastModifiedAt: string;
  /** 软租约占用（R63 非排他提示面；无人在场 null——「<显示名> 正在编辑」
   *  徽标数据源） */
  editing: { displayName: string; since: string } | null;
}

/** 中心用例详情全量（get 出参——pull 的 server 面，含步骤快照） */
export type CentralCaseDetail = CentralCaseSummary & { stepsJson: string };

/** 版本历史行（versions 倒序 append-only 快照链；不含 stepsJson） */
export interface CentralCaseVersionRow {
  version: number;
  name: string;
  baseUrl: string;
  modifiedBy: string;
  modifiedAt: string;
}

/** 发布/团队区新建入参（R61/R62 载荷面恰五字段——凭据/登录态字段不在
 *  本类型，发布拒发前置在主进程编排层） */
export interface CentralCaseUpsertInput {
  name: string;
  baseUrl: string;
  description?: string | null;
  stepsJson: string;
  tagsJson?: string | null;
}

/** 局部更新 patch（缺省字段不连带；description/tagsJson 显式 null 即清空
 *  ——service 的 Prisma undefined 语义=不动该列） */
export interface CentralCasePatchInput {
  name?: string;
  baseUrl?: string;
  description?: string | null;
  stepsJson?: string;
  tagsJson?: string | null;
}

/** 更新入参（乐观锁 R63/R71）：expectedVersion 不匹配 → 409
 *  CaseVersionConflictError */
export interface CentralCaseUpdateInput {
  id: string;
  expectedVersion: number;
  patch: CentralCasePatchInput;
}

/** 回滚入参（R66/R71）：目标版快照为新 version 追加，乐观锁同 update */
export interface CentralCaseRollbackInput {
  caseId: string;
  targetVersion: number;
  expectedVersion: number;
}

/** 乐观锁败者（409 恰三键载荷信封翻译）：currentVersion 为被控端现值——
 *  调用方提示归因并按此值刷新重试 */
export class CaseVersionConflictError extends Error {
  readonly version: number;
  readonly lastModifiedBy: string;
  constructor(version: number, lastModifiedBy: string) {
    super(`已被 ${lastModifiedBy} 更新为 v${version}`);
    this.name = "CaseVersionConflictError";
    this.version = version;
    this.lastModifiedBy = lastModifiedBy;
  }
}

/** 信封拆封（requestRemote 判错语义 + 409 三键分支前置）：409 载荷信封
 *  无 code/message 键——先按 {success:false, version} 形状判乐观锁败者，
 *  再走通用判错。本 helper 即唯一信封口（update/rollback 两消费面共用），
 *  不与 server.api.requestRemote 重复抽取（后者不透出原始信封） */
async function requestCaseLibrary<T>(
  channel: IPCChannel,
  body: unknown,
  connId: string,
): Promise<T> {
  const envelope = await invoke<{ status: number; body: unknown }>(
    channel,
    body,
    connId,
  );
  const wire = envelope?.body as
    | {
        success?: unknown;
        data?: unknown;
        code?: unknown;
        message?: unknown;
        version?: unknown;
        lastModifiedBy?: unknown;
      }
    | undefined;
  if (
    wire &&
    typeof wire === "object" &&
    wire.success === false &&
    typeof wire.version === "number"
  ) {
    throw new CaseVersionConflictError(
      wire.version,
      typeof wire.lastModifiedBy === "string" ? wire.lastModifiedBy : "",
    );
  }
  if (!wire || typeof wire !== "object" || wire.success !== true) {
    throw new RemoteRequestError(
      String(wire?.code ?? "UNKNOWN"),
      String(wire?.message ?? "请求失败"),
    );
  }
  return wire.data as T;
}

export default class CaseLibraryApi {
  /** 中心用例列表（lastModifiedAt 倒序；不含 stepsJson） */
  static async list(connId: string): Promise<CentralCaseSummary[]> {
    return requestCaseLibrary("server:caseLibraryList", {}, connId);
  }

  /** 详情全量（含 stepsJson——pull 的 server 面） */
  static async get(id: string, connId: string): Promise<CentralCaseDetail> {
    return requestCaseLibrary("server:caseLibraryGet", { id }, connId);
  }

  /** 版本历史（倒序；不含 stepsJson） */
  static async versions(
    caseId: string,
    connId: string,
  ): Promise<CentralCaseVersionRow[]> {
    return requestCaseLibrary("server:caseLibraryVersions", { caseId }, connId);
  }

  /** 团队区新建草稿（建 v1；发布面走 uitest:casePublishToTeam 编排口）。
   *  FG 批（混版本能力门控，台账 P2-9）——本方法把 stepsJson 原样送进中心库，
   *  自己不判 frames：门控是调用约定。凡向中心库送 stepsJson 的新入口都必须
   *  先过 frames 门控（hooks/use-frames-gate 的 allowsSteps /
   *  allowsCentralCases），否则带 frames 的用例会被旧服务端 / 陈旧 core dist
   *  静默剥掉 frames、落到主 frame 假绿。现有入口：团队区编辑器保存走 update
   *  （TeamLibraryPanel 的 CentralCaseEditor）；本方法目前没有调用方 */
  static async create(
    input: CentralCaseUpsertInput,
    connId: string,
  ): Promise<{ id: string; version: number }> {
    return requestCaseLibrary("server:caseLibraryCreate", input, connId);
  }

  /** 更新（乐观锁 R63/R71）：败者 409 → CaseVersionConflictError 携
   *  version/lastModifiedBy。FG 批（混版本能力门控，台账 P2-9）：同 create——
   *  stepsJson 原样上行、门控在调用方（CentralCaseEditor 保存先过
   *  useFramesGate.allowsSteps）；新的调用方送带 frames 的步骤前同样先过门控。
   *  本地用例发布不在此（uitest:casePublishToTeam 的门控在主进程） */
  static async update(
    input: CentralCaseUpdateInput,
    connId: string,
  ): Promise<{ version: number }> {
    return requestCaseLibrary("server:caseLibraryUpdate", input, connId);
  }

  /** 删除（R65 权限在被控端 service 判 role；越权 403 → RemoteRequestError） */
  static async delete(id: string, connId: string): Promise<void> {
    await requestCaseLibrary("server:caseLibraryDelete", { id }, connId);
  }

  /** 回滚到目标版本（乐观锁同 update，败者 409） */
  static async rollback(
    input: CentralCaseRollbackInput,
    connId: string,
  ): Promise<{ version: number }> {
    return requestCaseLibrary("server:caseLibraryRollback", input, connId);
  }

  /** 取软锁（R63 非排他）：他人有效租约在场 → occupant（提示不阻断） */
  static async lease(
    caseId: string,
    connId: string,
  ): Promise<{
    occupant: { displayName: string; since: string } | null;
  }> {
    return requestCaseLibrary("server:caseLibraryLease", { caseId }, connId);
  }

  /** 心跳续租（仅本人有效租约续期；≤60s 间隔由编辑面定时器驱动） */
  static async leaseHeartbeat(caseId: string, connId: string): Promise<void> {
    await requestCaseLibrary(
      "server:caseLibraryLeaseHeartbeat",
      { caseId },
      connId,
    );
  }

  /** 释放租约（仅清本人租约——他人/不在场静默无操作） */
  static async leaseRelease(caseId: string, connId: string): Promise<void> {
    await requestCaseLibrary(
      "server:caseLibraryLeaseRelease",
      { caseId },
      connId,
    );
  }
}
