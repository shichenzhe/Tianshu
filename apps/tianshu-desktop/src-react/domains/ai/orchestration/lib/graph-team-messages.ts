// src-react/domains/ai/orchestration/lib/graph-team-messages.ts
/**
 * 工作流团队共享的提示文案（工作流团队共享批 Task 7）：连接前置、阻断码、失败句
 * 三样在发布流 / 拉取对话框 / 同步流 / 拉取更新四处共用——文案键都在
 * chat:orchestration.team 下。
 * - 连接前置（裁定 P-24）：没有团队连接 → 「请先连接无头服务端」；目标连接是不支持
 *   graphLibrary 的旧服务端 → 「当前服务端不支持工作流团队共享」；两种都 toast 并
 *   回 null，调用方不调通道。
 * - 阻断（编排口的 { blocked: { code, names } }）：按 scope 取句（publish / pull / sync，
 *   拉取更新复用 pull），名字用 listSep 拼接；码不在六个已知码里走各 scope 的 unknown
 *   兜底句。
 * - 失败：异常消息经 mapIpcError 去掉 Electron 的 invoke 包装前缀再进「xx失败：」句。
 */
import type { TFunction } from "i18next";
import { toast } from "sonner";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  blockedMessageKey,
  type GraphTeamBlockScope,
  type GraphTeamBlocked,
} from "../api/graph-team-library.api";
import type { GraphTeamConn } from "../hooks/use-graph-team-conn";

const KEYS = "chat:orchestration.team";

/** 团队动作的连接前置：没连接 / 旧服务端 → toast 并回 null；否则回目标连接 id */
export function teamConnIdOrToast(
  conn: GraphTeamConn,
  t: TFunction,
): string | null {
  if (conn.connId === null) {
    toast.error(t(`${KEYS}.noConnection`));
    return null;
  }
  if (conn.unsupported) {
    toast.error(t(`${KEYS}.unsupported`));
    return null;
  }
  return conn.connId;
}

/** 一组名字拼成一句（顿号 / 逗号随语言） */
export function joinNames(t: TFunction, names: readonly string[]): string {
  return names.join(t(`${KEYS}.listSep`));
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

/** 失败句：「<动作>失败：<去壳后的原因>」 */
export function failedText(t: TFunction, key: string, e: unknown): string {
  return t(key, { message: mapIpcError(e) });
}
