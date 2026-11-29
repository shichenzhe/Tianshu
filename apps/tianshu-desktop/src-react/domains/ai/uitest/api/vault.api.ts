/**
 * 团队凭据 vault 遥控 API（uitest 四期四线 T3，spec 2026-11-29 §4）：
 * vault/* 元数据五段端点的 server:vault* 通道封装——读面 GET 一通道
 * （server:vaultList，主进程 remoteGetHandler query 串化）+ 写面 POST
 * 四通道（rollback/restore/delete/rename）。**upload/get 为 blob 面服务
 * 端点无渲染层通道**（R77/R82——仅主进程编排 transport 直调：发布携带流
 * /uitest:vaultUploadFromLocal/拉取同步对齐链，blob 明文只在主进程内存，
 * wire 层反断言钉注册面）。消费契约与 CaseLibraryApi 同款：{status, body}
 * 全信封、判错查 body.success（业务错抛 RemoteRequestError 携 code；软删
 * 越权 403/撞名 409/读面 404 在被控端直出真状态码，控制端原样透传）。
 * wire 类型为 tianshu-server vault.controller 出参 type-only 同构副本
 * （Date 经 JSON 传输为 string）。
 */
import { invoke, type IPCChannel } from "@/lib/ipc";
import { RemoteRequestError } from "@/domains/ai/server/api/server.api";

/** 版本链行（versions 倒序快照；不含 blob） */
export interface VaultVersionRow {
  version: number;
  modifiedBy: string;
  modifiedAt: string;
  byteSize: number;
}

/** 团队凭据列表行（R82 纯元数据面——含软删行 deletedAt 非null、版本链、
 *  R78 stale 陈旧徽标 14 天判定，无 blob） */
export interface VaultSummary {
  id: string;
  name: string;
  version: number;
  createdBy: string;
  lastModifiedBy: string;
  lastModifiedAt: string;
  /** 新鲜度基准=最近一次 blob 更新（R78 陈旧判定/对齐链展示） */
  lastRefreshedAt: string;
  deletedAt: string | null;
  versions: VaultVersionRow[];
  stale: boolean;
  byteSize: number;
}

/** 回滚入参（R80：以目标版密文为新版追加；软删行 404 引导先 restore） */
export interface VaultRollbackInput {
  id: string;
  targetVersion: number;
}

/** 信封拆封（requestRemote 判错语义；无 409 冲突分支——vault 无乐观锁，
 *  写面冲突只有 rename 撞名 409 直出状态码）。本 helper 即唯一信封口，
 *  不与 server.api.requestRemote 重复抽取（后者不透出原始信封） */
async function requestVault<T>(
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
    | { success?: unknown; data?: unknown; code?: unknown; message?: unknown }
    | undefined;
  if (!wire || typeof wire !== "object" || wire.success !== true) {
    throw new RemoteRequestError(
      String(wire?.code ?? "UNKNOWN"),
      String(wire?.message ?? "请求失败"),
    );
  }
  return wire.data as T;
}

/** 团队凭据 vault 遥控（元数据五直通；T4 团队 tab 凭据管理区消费面） */
export default class VaultApi {
  /** 凭据列表（R82：含软删行与版本链——软删态行灰显+恢复按钮数据源） */
  static async list(connId: string): Promise<VaultSummary[]> {
    return requestVault("server:vaultList", {}, connId);
  }

  /** 版本回滚（R80：任意 member；软删行 404 → RemoteRequestError 引导先
   *  restore） */
  static async rollback(
    input: VaultRollbackInput,
    connId: string,
  ): Promise<{ version: number }> {
    return requestVault("server:vaultRollback", input, connId);
  }

  /** 恢复软删（undelete 语义——任意 member；活跃行无操作） */
  static async restore(id: string, connId: string): Promise<void> {
    await requestVault("server:vaultRestore", { id }, connId);
  }

  /** 软删（R75 创建者或 owner——越权 403；幂等） */
  static async delete(id: string, connId: string): Promise<void> {
    await requestVault("server:vaultDelete", { id }, connId);
  }

  /** 改名（权限同软删；撞名 409——唯一含软删行，R84） */
  static async rename(
    input: { id: string; name: string },
    connId: string,
  ): Promise<void> {
    await requestVault("server:vaultRename", input, connId);
  }
}
