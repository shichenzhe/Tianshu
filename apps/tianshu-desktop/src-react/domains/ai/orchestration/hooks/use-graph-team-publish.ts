// src-react/domains/ai/orchestration/hooks/use-graph-team-publish.ts
/**
 * 「发布到团队」的数据面（工作流团队共享批 Task 7，设计 §6.6；裁定 P-10 / P-24）：
 * 列表行的入口 publish() 与发布确认对话框的 confirmPublish() 共用一套结局处理。
 * - 前置：没有团队连接 / 旧服务端 → toast、不调通道（lib/graph-team-messages）。
 * - 结局：needSecretConfirm → 记下密钥清单、由页面打开发布确认对话框（不提示、不
 *   失效）；published → 提示（复用了同内容条目时带一句）；blocked → 按码提示带名字；
 *   抛错 → 「发布失败：…」。
 * - 失效：除 needSecretConfirm 外的每种结局（含 blocked 与抛错）都失效图列表与
 *   镜像状态——发布在中途阻断 / 第二波子图同步抛错之前可能已经写了镜像列
 *   （detach / 复用 / 已发布的成员），界面不能信回包、只信重取（Task 6 的结论）。
 * - 在途：一次只许一个发布请求（useInFlight），在途时对话框的确认按钮禁用。
 * - 还焦点：经菜单项打开的对话框要显式把「⋯」触发器作为关框后的焦点去向
 *   （options.returnFocusTo，uitest 的 use-return-focus 口径）。
 */
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type { TFunction } from "i18next";
import type { ReturnFocusTarget } from "@/domains/ai/uitest/hooks/use-return-focus";
import type { GraphRecord } from "../api/orchestration.api";
import {
  GraphTeamLibraryApi,
  type GraphTeamBlocked,
  type GraphTeamLink,
  type GraphTeamPublishResult,
  type GraphTeamSecretHit,
} from "../api/graph-team-library.api";
import {
  blockedText,
  failedText,
  teamConnIdOrToast,
} from "../lib/graph-team-messages";
import type { GraphTeamConn } from "./use-graph-team-conn";
import { invalidateGraphTeamWrites } from "./use-graph-team-library";
import { useInFlight } from "./use-in-flight";

const KEYS = "chat:orchestration.team";

/** 发布确认对话框的一次请求：哪张图、闸列出的密钥、关框后焦点还给谁 */
export interface GraphPublishConfirm {
  graph: GraphRecord;
  hits: GraphTeamSecretHit[];
  returnFocusTo?: ReturnFocusTarget;
}

export interface GraphTeamPublish {
  /** 非空 = 发布确认对话框开着 */
  confirm: GraphPublishConfirm | null;
  /** 有一个发布请求在途 */
  publishing: boolean;
  /** 行菜单「发布到团队」 */
  publish: (
    graph: GraphRecord,
    options?: { returnFocusTo?: ReturnFocusTarget },
  ) => Promise<void>;
  /** 对话框「确认并发布」（全部密钥已勾选后才会调） */
  confirmPublish: () => Promise<void>;
  /** 对话框关框 */
  dismissConfirm: () => void;
}

/** 两个动作共用的依赖 */
interface PublishDeps {
  conn: GraphTeamConn;
  t: TFunction;
  queryClient: QueryClient;
  wrap: (task: () => Promise<void>) => Promise<void>;
  setConfirm: (confirm: GraphPublishConfirm | null) => void;
}

/** 闸之外的结局：发布成功 / 阻断 */
type PublishSettled =
  { published: GraphTeamLink[]; reused: GraphTeamLink[] } | GraphTeamBlocked;

/** 发布成功那一句：复用了同内容条目时多带一句 */
function publishedText(
  t: TFunction,
  published: GraphTeamLink[],
  reused: GraphTeamLink[],
): string {
  if (reused.length > 0) {
    return t(`${KEYS}.publishedWithReused`, {
      count: published.length,
      reused: reused.length,
    });
  }
  return t(`${KEYS}.published`, { count: published.length });
}

/** 闸之外的结局提示 */
function reportPublishOutcome(t: TFunction, result: PublishSettled): void {
  if ("published" in result) {
    toast.success(publishedText(t, result.published, result.reused));
  } else {
    toast.error(blockedText(t, "publish", result.blocked));
  }
}

/** 回包的结局处理：闸命中交给回调（什么都没写）；其余提示。回「有没有写过」 */
function settleResult(
  t: TFunction,
  result: GraphTeamPublishResult,
  onSecretConfirm: (hits: GraphTeamSecretHit[]) => void,
): boolean {
  if ("needSecretConfirm" in result) {
    onSecretConfirm(result.needSecretConfirm);
    return false;
  }
  reportPublishOutcome(t, result);
  return true;
}

/** 一次发布的结局处理：提示（或交给闸的回调）、最后失效（闸命中除外——什么都没写） */
async function settlePublish(
  request: Promise<GraphTeamPublishResult>,
  deps: PublishDeps,
  onSecretConfirm: (hits: GraphTeamSecretHit[]) => void,
): Promise<void> {
  let wrote = true;
  try {
    wrote = settleResult(deps.t, await request, onSecretConfirm);
  } catch (e) {
    toast.error(failedText(deps.t, `${KEYS}.publishFailed`, e));
  } finally {
    if (wrote) {
      await invalidateGraphTeamWrites(deps.queryClient);
    }
  }
}

/** 行菜单「发布到团队」：前置 → 发请求 → 结局处理；闸命中时记下密钥清单（带焦点去向） */
async function publishGraph(
  graph: GraphRecord,
  options: { returnFocusTo?: ReturnFocusTarget },
  deps: PublishDeps,
): Promise<void> {
  const connId = teamConnIdOrToast(deps.conn, deps.t);
  if (connId === null) {
    return;
  }
  const onSecretConfirm = (hits: GraphTeamSecretHit[]): void =>
    deps.setConfirm({ graph, hits, returnFocusTo: options.returnFocusTo });
  await deps.wrap(() =>
    settlePublish(
      GraphTeamLibraryApi.publish(graph.id, connId),
      deps,
      onSecretConfirm,
    ),
  );
}

/** 对话框「确认并发布」：前置 → 发请求 → 结局处理 → 关框 */
async function confirmGraph(
  confirm: GraphPublishConfirm | null,
  deps: PublishDeps,
): Promise<void> {
  const connId = teamConnIdOrToast(deps.conn, deps.t);
  if (confirm === null || connId === null) {
    return;
  }
  await deps.wrap(() =>
    settlePublish(
      GraphTeamLibraryApi.confirmPublish(confirm.graph.id, connId),
      deps,
      () => {},
    ),
  );
  deps.setConfirm(null);
}

/** 发布的数据面：入口 + 确认两个动作、对话框的开合、在途标记 */
export function useGraphTeamPublish(conn: GraphTeamConn): GraphTeamPublish {
  const { t } = useTranslation(["chat"]);
  const queryClient = useQueryClient();
  const { value: publishing, wrap } = useInFlight();
  const [confirm, setConfirm] = useState<GraphPublishConfirm | null>(null);
  const deps: PublishDeps = { conn, t, queryClient, wrap, setConfirm };
  const publish = useCallback(
    (graph: GraphRecord, options?: { returnFocusTo?: ReturnFocusTarget }) =>
      publishGraph(graph, options ?? {}, deps),
    [conn, t, queryClient, wrap],
  );
  const confirmPublish = useCallback(
    () => confirmGraph(confirm, deps),
    [confirm, conn, t, queryClient, wrap],
  );
  const dismissConfirm = useCallback(() => setConfirm(null), []);
  return { confirm, publishing, publish, confirmPublish, dismissConfirm };
}
