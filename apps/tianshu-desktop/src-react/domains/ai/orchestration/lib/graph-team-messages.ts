// src-react/domains/ai/orchestration/lib/graph-team-messages.ts
/**
 * 工作流团队共享的提示文案（工作流团队共享批 Task 7）：文案键常量、连接前置、阻断码、
 * 失败原因四样在发布流 / 拉取对话框 / 同步流 / 拉取更新四处共用——文案键都在
 * chat:orchestration.team 下（TEAM_KEYS 是这个前缀的唯一声明处，别处一律 import）。
 * - 连接前置（裁定 P-24）：没有团队连接 → 「请先连接无头服务端」；目标连接是不支持
 *   graphLibrary 的旧服务端 → 「当前服务端不支持工作流团队共享」；两种都 toast 并
 *   回 null，调用方不调通道。连接清单还在读（conn.loading）时静默回 null——此刻说
 *   「没连接」是误导（入口在加载期禁用，正常点不到）。
 * - 阻断（编排口的 { blocked: { code, names } }）：按 scope 取句（publish / pull / sync，
 *   拉取更新复用 pull），名字用 listSep 拼接；码不在六个已知码里走各 scope 的 unknown
 *   兜底句。
 * - 失败原因（errorText）：api 层只抛码不抛文案——直通的协议不符（PROTOCOL）与乐观锁
 *   败者（GRAPH_LIB_VERSION_CONFLICT）各有文案键；编排口与直通通道以码为消息的六个码
 *   （裁定 P-64 / P-66，CODE_MESSAGE_KEYS）也各有文案键；其余异常经 mapIpcError 去掉 Electron
 *   的 invoke 包装前缀原样给（未知码才回落到原文）。
 */
import type { TFunction } from "i18next";
import { toast } from "sonner";
import {
  mapIpcError,
  unwrapIpcError,
} from "@/domains/ai/chat/lib/error-message";
import {
  GRAPH_LIB_PROTOCOL_CODE,
  GraphLibraryRequestError,
  GraphLibraryVersionConflictError,
  blockedMessageKey,
  type GraphTeamBlockScope,
  type GraphTeamBlocked,
} from "../api/graph-team-library.api";
import type { GraphTeamConn } from "../hooks/use-graph-team-conn";

/** 团队共享的全部文案键前缀（chat 命名空间下）——唯一声明处 */
export const TEAM_KEYS = "chat:orchestration.team";

/** 团队动作的连接前置：清单还在读 → 静默 null；没连接 / 旧服务端 → toast 并回 null；
 *  否则回目标连接 id */
export function teamConnIdOrToast(
  conn: GraphTeamConn,
  t: TFunction,
): string | null {
  if (conn.loading) {
    return null;
  }
  if (conn.connId === null) {
    toast.error(t(`${TEAM_KEYS}.noConnection`));
    return null;
  }
  if (conn.unsupported) {
    toast.error(t(`${TEAM_KEYS}.unsupported`));
    return null;
  }
  return conn.connId;
}

/** 一组名字拼成一句（顿号 / 逗号随语言） */
export function joinNames(t: TFunction, names: readonly string[]): string {
  return names.join(t(`${TEAM_KEYS}.listSep`));
}

/** 阻断 → 按码的提示句 */
export function blockedText(
  t: TFunction,
  scope: GraphTeamBlockScope,
  blocked: GraphTeamBlocked["blocked"],
): string {
  return t(`chat:${blockedMessageKey(scope, blocked.code)}`, {
    names: joinNames(t, blocked.names),
    code: blocked.code,
  });
}

/** 「中心条目已删除，已转回本地工作流」（设计 §7.4）：同步 / 拉取 / 拉取更新三处同一句
 *  ——detach 之后镜像行退回纯本地，提示走 toast.warning */
export function notifyDetached(t: TFunction): void {
  toast.warning(t(`${TEAM_KEYS}.sync.detached`));
}

/** 以码为消息的六个码 → 文案键后缀（相对 orchestration.team.error；裁定 P-64 / P-66）：
 *  编排口抛的「已是镜像」/「不是镜像」/「拉取期间本地有改动」/「落地前整组校验不合法」，与
 *  直通通道的「条目已不在」/「闭包有环」（服务端的自引用边拒绝；桌面端先拦环，这是纵深防御）。
 *  编排口的码随 Electron 的 invoke 拒绝来（去壳后全等），直通的码在 GraphLibraryRequestError.code */
const CODE_MESSAGE_KEYS: Readonly<Record<string, string>> = {
  GRAPH_LIB_ALREADY_MIRRORED: "alreadyMirrored",
  GRAPH_LIB_NOT_MIRROR: "notMirror",
  GRAPH_LIB_NOT_FOUND: "notFound",
  GRAPH_LIB_LOCAL_CHANGED_DURING_PULL: "localChangedDuringPull",
  GRAPH_LIB_CLOSURE_INVALID_GRAPH: "invalidGraph",
  GRAPH_LIB_CLOSURE_CYCLE: "cycle",
};

/** 异常里以码为消息的那个码（直通错误类取 code；其余去 Electron 包装壳），不在码表回 null */
function codedMessageOf(e: unknown): string | null {
  const message =
    e instanceof GraphLibraryRequestError ? e.code : unwrapIpcError(e);
  return CODE_MESSAGE_KEYS[message] === undefined ? null : message;
}

/** 失败原因的展示文案：认识的码走文案键，其余给去壳后的 message */
export function errorText(t: TFunction, e: unknown): string {
  if (
    e instanceof GraphLibraryRequestError &&
    e.code === GRAPH_LIB_PROTOCOL_CODE
  ) {
    return t(`${TEAM_KEYS}.error.protocol`);
  }
  if (e instanceof GraphLibraryVersionConflictError) {
    return t(`${TEAM_KEYS}.error.versionConflict`, {
      version: e.version,
      lastModifiedBy: e.lastModifiedBy,
    });
  }
  const coded = codedMessageOf(e);
  if (coded !== null) {
    return t(`${TEAM_KEYS}.error.${CODE_MESSAGE_KEYS[coded]}`);
  }
  return mapIpcError(e);
}

/** 失败句：「<动作>失败：<原因>」（原因经 errorText） */
export function failedText(t: TFunction, key: string, e: unknown): string {
  return t(key, { message: errorText(t, e) });
}
