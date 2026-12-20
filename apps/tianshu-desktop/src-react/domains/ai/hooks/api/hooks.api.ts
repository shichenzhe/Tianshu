/**
 * Hook 设置 API（HK 批，spec 2026-12-19 §5.10）：通道由主进程 hook-ipc.ts 提供。
 * 契约内联（不跨层 import electron 文件——GA-T3 先例）；渲染层不得 import
 * `@tianshu/core/hooks`（Node 侧子路径）。远程主机态（HK 批 3，裁定 R86）：
 * list / approve / reject / recentRuns 经 routeInvoke 走 `server:hooks*` 四直通
 * （无头端 hooks/* 端点全 owner 专属——成员 403、未知指纹与未绑定空间 404
 * 直出真状态码，信封拆解复用 `ServerApi.requestRemote`）；openConfig 仅本地。
 */
import { invoke } from "@/lib/ipc";
import { routeInvoke } from "@/domains/ai/host-routing/host-route";
import {
  RemoteRequestError,
  requestRemote,
} from "@/domains/ai/server/api/server.api";

export type HookScope = "user" | "workspace" | "workspaceLocal";
export type HookApproval = "pending" | "approved" | "rejected";
/** 运行结果六值（与 core 的 HookRunOutcome 对齐——core 的 HookOutcome 是
 *  会话记录里的七值联合，同名不同义，修复轮 1 审阅 Mi-9 改名） */
export type HookRunOutcome =
  "success" | "blocked" | "error" | "timeout" | "aborted" | "invalidOutput";

export interface HookConfigIssue {
  /** 配置内定位：`hooks.Stop[0].hooks[1].timeout`；文件级为空串 */
  path: string;
  code: string;
  detail?: string;
}

export interface HookConfigFile {
  scope: HookScope;
  path: string;
  /** missing = 文件不存在；error = 解析 / 读失败（整个文件不生效） */
  state: "missing" | "ok" | "error";
  hooks: unknown[];
  errors: HookConfigIssue[];
  warnings: HookConfigIssue[];
}

export interface HookListItem {
  fingerprint: string;
  event: string;
  matcher: string | null;
  type: "command" | "http";
  /** 变量展开后的命令 / URL（实际执行内容） */
  target: string;
  rawTarget: string;
  /** http 的请求头（原样文本）——审阅时须看得到（裁定 R31） */
  headers: Record<string, string> | null;
  description: string | null;
  scope: HookScope;
  configPath: string;
  cwd: string;
  async: boolean;
  timeoutSec: number;
  approval: HookApproval;
  /** 同一位置先前批准过的版本（内容变化后的对照） */
  previous: {
    decision: "approved" | "rejected";
    target: string;
    decidedAt: string;
  } | null;
}

export interface HooksListView {
  enabled: boolean;
  files: HookConfigFile[];
  hooks: HookListItem[];
  pendingCount: number;
}

export interface HookRunRecord {
  at: number;
  sessionId: number | null;
  event: string;
  scope: HookScope;
  hookType: "command" | "http";
  target: string;
  description: string | null;
  outcome: HookRunOutcome;
  exitCode: number | null;
  durationMs: number;
  decision?: string;
  summary: string;
}

/** 成员访问 owner 专属审阅端点：被控端 403 直出（ErrorCodeEnum.FORBIDDEN） */
export const HOOKS_FORBIDDEN_CODE = "4030";

/** 是否「成员账号无权审阅」（远程 403）——设置页据此给 owner-only 提示而非错误 toast */
export function isHooksForbidden(e: unknown): boolean {
  return e instanceof RemoteRequestError && e.code === HOOKS_FORBIDDEN_CODE;
}

/** approve / reject 远程出参（被控端 hooks.controller HookDecisionView 同形） */
export interface HookDecisionView {
  fingerprint: string;
  approval: HookApproval;
}

/** POST 写面载荷（未选工作空间不带 workspaceId——被控端 DTO 该字段可选） */
function decisionBody(
  fingerprint: string,
  workspaceId: number | null,
): { fingerprint: string; workspaceId?: number } {
  return {
    fingerprint,
    ...(workspaceId === null ? {} : { workspaceId }),
  };
}

export class HooksApi {
  /** 列表 / 配置文件状态 / 审阅态（未选工作空间只看用户级） */
  static list(workspaceId: number | null): Promise<HooksListView> {
    return routeInvoke({ ch: "hooks:list", args: [workspaceId] }, (connId) =>
      requestRemote<HooksListView>(
        "server:hooksList",
        workspaceId === null ? {} : { workspaceId },
        connId,
      ),
    );
  }

  /** 批准——审阅的唯一入口之一 */
  static approve(
    fingerprint: string,
    workspaceId: number | null,
  ): Promise<void> {
    return routeInvoke(
      { ch: "hooks:approve", args: [fingerprint, workspaceId] },
      async (connId) => {
        await requestRemote<HookDecisionView>(
          "server:hooksApprove",
          decisionBody(fingerprint, workspaceId),
          connId,
        );
      },
    );
  }

  /** 拒绝——审阅的唯一入口之一 */
  static reject(
    fingerprint: string,
    workspaceId: number | null,
  ): Promise<void> {
    return routeInvoke(
      { ch: "hooks:reject", args: [fingerprint, workspaceId] },
      async (connId) => {
        await requestRemote<HookDecisionView>(
          "server:hooksReject",
          decisionBody(fingerprint, workspaceId),
          connId,
        );
      },
    );
  }

  /** 近期运行（进程内环形缓冲） */
  static recentRuns(): Promise<HookRunRecord[]> {
    return routeInvoke({ ch: "hooks:recentRuns", args: [] }, (connId) =>
      requestRemote<HookRunRecord[]>("server:hooksRecentRuns", {}, connId),
    );
  }

  /** 打开配置文件（缺席时建骨架） */
  static openConfig(
    target: HookScope,
    workspaceId: number | null,
  ): Promise<string> {
    return invoke<string>("hooks:openConfig", target, workspaceId);
  }
}
