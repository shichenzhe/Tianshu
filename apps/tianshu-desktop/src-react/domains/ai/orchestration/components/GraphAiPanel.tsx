// src-react/domains/ai/orchestration/components/GraphAiPanel.tsx
/**
 * 图 AI 编排面板（spec §2）：右栏「AI 编排」tab 内容，仿 FileChatPanel
 * 精简版——组合通用 ChatPane（消息流 + 输入框 + 流式），图上下文经
 * buildSystemContext/sessionResolver 注入（lib/graph-ai-context），AI 改动
 * 经 GraphEditCard（renderMessageExtra 插槽）校验后应用进画布并保存。
 * - 会话：graphDefinition.aiSessionId 绑定（useGraphAiSession），占位
 *   哨兵 id=-1 + 首条惰建；会话已删善后清绑定再发即新建。
 * - 会话默认 ask 模式（零工具零技能，不注入工作流挂载引导）：改图只走
 *   「回复里给变更单」一条路。旧会话在面板打开时切过来；用户本次自己切走
 *   则尊重。
 * - 改动没能应用时由回执卡片带提示让模型重做一次（useGraphAiRetry）。
 * - 模型目录注入 ModelApi.listAll（AI 不得臆造 modelId，spec 复审裁定）。
 * - 回执卡片只对本轮新生成的回复自动应用。「本轮会话起点」由编辑器视图
 *   给（autoApplyAfter）——面板在画布 ↔ JSON 模式切换时会卸载重挂，起点
 *   不能记在这里；面板内置的只读快捷指令（解释当前图 / 优化建议）原样
 *   发出的回合不出卡片；远程主机下不出卡片（改动落到的是本机画布，提示
 *   也到不了被控端的模型）。
 * - 每条回复的处理记忆（应用过 / 撤销过 / 重做过）记在查询缓存上
 *   （lib/graph-ai-receipts）：面板重挂载后同一条回复不再应用第二次、
 *   同一回合不再自动重做第二次。
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { PanelRightClose, SquarePen, Wand2 } from "lucide-react";

import ChatPane, {
  type SessionResolverResult,
} from "@/domains/ai/chat/components/ChatPane";
import SessionApi, { type SessionRecord } from "@/domains/ai/api/session.api";
import { WorkspaceApi } from "@/domains/ai/api/workspace.api";
import { ModelApi, modelDisplayName } from "@/domains/ai/api/model.api";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import IconTooltip from "@/components/common/icon-tooltip";
import type { GraphJson } from "@/domains/ai/orchestration/api/graph.schema";
import type {
  GraphApplyResult,
  GraphOp,
} from "@/domains/ai/orchestration/lib/graph-ai-ops";
import { useHostStore } from "@/domains/ai/host-routing/host.store";
import { isReadOnlyTurn, locateRetryTarget } from "../lib/graph-ai-retry";
import {
  EMPTY_REPLY_MEMO,
  replyMemoKey,
  retriedTurnsKey,
  writeReplyMemo,
  type GraphAiReplyMemo,
} from "../lib/graph-ai-receipts";
import { readCachedMessages } from "@/domains/ai/chat/lib/message-cache";
import type { MessageRecord } from "@/domains/ai/api/session.api";
import { useGraphAiSession } from "../hooks/use-graph-ai-session";
import { useGraphAiRetry } from "../hooks/use-graph-ai-retry";
import GraphEditCard from "./GraphEditCard";

const HEADER_BTN =
  "rounded p-1 text-muted-foreground hover:bg-primary-subtle hover:text-primary";

/** ChatPane 设置类入口 → 主窗路由（照 FileChatPanel 映射表） */
const SETTINGS_ROUTE: Record<"providers" | "assistants" | "mcp", string> = {
  providers: "/module/ai/providers",
  assistants: "/module/ai/experts",
  mcp: "/module/ai/experts?tab=connectors",
};

type EditHandlers = Pick<
  Parameters<typeof GraphEditCard>[0],
  "onApplyOps" | "onApplyFull" | "onUndo"
>;

/** 面板会话默认的模式：ask = 零工具零技能 */
const PANEL_SESSION_MODE = "ask";

/** 「这个会话已为面板切过模式」的记录（编辑器视图持有时跨面板重挂载保留） */
type AskMigratedRef = { current: number | null };

/** 面板会话默认 ask 模式。绑定在案的旧会话可能还是 agent 模式（本修复之前
 *  建的）——面板加载到会话记录时切一次。之后用户在输入区自己切到别的
 *  模式就尊重这个选择，不在同一次打开期间悄悄切回（下次打开再切）。
 *  「切过」记在 migratedRef 里：面板在 JSON 模式下会卸载重挂，记在面板
 *  自己的 state 里的话切回来又会切一次，用户的选择就没了。切不过去就按
 *  现状模式用（面板仍可用） */
function useAskSessionMode(
  sessionRecord: SessionRecord | null,
  queryClient: QueryClient,
  migratedRef: AskMigratedRef,
): void {
  const sessionId = sessionRecord?.id;
  const mode = sessionRecord?.mode;
  useEffect(() => {
    if (sessionId === undefined || migratedRef.current === sessionId) return;
    migratedRef.current = sessionId;
    if (mode === PANEL_SESSION_MODE) return;
    SessionApi.setMode(sessionId, PANEL_SESSION_MODE)
      .then(() => queryClient.invalidateQueries({ queryKey: ["sessions"] }))
      .catch(() => {
        /* 按现状模式使用 */
      });
  }, [sessionId, mode, queryClient, migratedRef]);
}

type CardProps = Parameters<typeof GraphEditCard>[0];

/** 回执卡片的插槽：处理记忆的存取都在这一层（卡片自己只认 memo /
 *  onMemoChange）。按缓存键订阅——卡片在途被卸载时，旧实例把结果写进
 *  记忆，之后挂载的卡片靠这次订阅读到，不指望别处碰巧触发重渲染 */
function GraphEditCardSlot(props: Omit<CardProps, "memo" | "onMemoChange">) {
  const queryClient = useQueryClient();
  const { message } = props;
  // enabled: false = 只订阅缓存、不发请求；gcTime: Infinity = 不设回收期
  // （面板卸载期间没人订阅，缺省闲置 5 分钟就被回收——回收掉的话重挂载
  // 后同一条回复会被再应用一次，见 lib/graph-ai-receipts）
  const { data } = useQuery<GraphAiReplyMemo>({
    queryKey: replyMemoKey(message.id),
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const onMemoChange = useCallback(
    (patch: Partial<GraphAiReplyMemo>) =>
      writeReplyMemo(queryClient, message.id, patch),
    [queryClient, message.id],
  );
  return (
    <GraphEditCard
      {...props}
      memo={data ?? EMPTY_REPLY_MEMO}
      onMemoChange={onMemoChange}
    />
  );
}

/** 这条回复所属回合的键（不在缓存里 / 不可重做 = null）。回合键 = 该轮
 *  user 消息 id——重做后回复的 id 会变，回合键不变 */
function turnKeyOf(
  queryClient: QueryClient,
  sessionId: number,
  messageId: number,
): number | null {
  const target = locateRetryTarget(
    readCachedMessages(queryClient, sessionId),
    messageId,
  );
  return target.ok ? target.turnKey : null;
}

/** 消息级回执卡片插槽：每条 assistant 回复一张（应用结果 / 重做入口） */
function useEditCards(args: {
  sessionId: number;
  graphJson: string;
  /** 本轮会话起点（编辑器视图挂载的时刻）：早于它的回复不自动应用 */
  autoApplyAfter: number;
  isNew: boolean;
  apply: EditHandlers;
  retry: {
    retryTurn: ReturnType<typeof useGraphAiRetry>["retryTurn"];
    retriedTurns: ReadonlySet<number>;
  };
  /** 每轮请求级上下文（编排指令 + 最新图快照）——重做那一轮要再带一次 */
  buildContext: () => string;
  /** 面板内置的只读快捷指令原文：原样发出的回合不出卡片 */
  readOnlyPrompts: readonly string[];
  queryClient: QueryClient;
}): (message: MessageRecord) => ReactNode {
  const { sessionId, retry, queryClient } = args;
  const localHost = useHostStore((s) => s.activeHost.kind === "local");
  return useCallback(
    (message: MessageRecord) => {
      if (message.role !== "assistant" || !localHost) return null;
      const messages = readCachedMessages(queryClient, sessionId);
      if (isReadOnlyTurn(messages, message.id, args.readOnlyPrompts)) {
        return null;
      }
      const turnKey = turnKeyOf(queryClient, sessionId, message.id);
      return (
        <GraphEditCardSlot
          key={message.id}
          message={message}
          graphJson={args.graphJson}
          autoApplyAfter={args.autoApplyAfter}
          isNew={args.isNew}
          retried={turnKey !== null && args.retry.retriedTurns.has(turnKey)}
          onApplyOps={args.apply.onApplyOps}
          onApplyFull={args.apply.onApplyFull}
          onUndo={args.apply.onUndo}
          onRetry={(hint, opts) =>
            retry.retryTurn(
              message,
              [args.buildContext(), hint].join("\n\n"),
              opts,
            )
          }
        />
      );
    },
    [args, sessionId, retry, queryClient, localHost],
  );
}

export default function GraphAiPanel(p: {
  graphId: number;
  graphName: string;
  description?: string;
  graphJson: string;
  /** 当前选中节点 id（视图层过滤后；注入快照供 AI 定位改动对象） */
  selectedNodeIds?: string[];
  aiSessionId: number | undefined;
  onBindingChange: (sessionId: number | undefined) => void;
  /** 新建图（库里还没有这一行）：卡片的应用只落画布，整图替换不需要确认 */
  isNew?: boolean;
  /** 本轮会话起点（epoch ms，编辑器视图挂载的时刻）：早于它的回复不自动应用 */
  autoApplyAfter?: number;
  /** 「这个会话已为面板切过模式」的记录：由编辑器视图持有时，面板在
   *  画布 ⇄ JSON 切换中卸载重挂也记得用户自己切走的模式 */
  askMigratedRef?: AskMigratedRef;
  /** 应用与保存的结果（saved / 未保存及原因 / 未通过校验）——回执卡片据此出文案 */
  onApplyOps: (ops: GraphOp[]) => Promise<GraphApplyResult>;
  onApplyFull: (json: GraphJson) => Promise<GraphApplyResult>;
  /** 撤销一次 AI 应用：画布回退到应用前的图并保存 */
  onUndo: (beforeJson: string) => Promise<GraphApplyResult>;
  onCollapse: () => void;
}) {
  const { t } = useTranslation(["chat", "common"]);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const boundSessionId = p.aiSessionId;
  // 改动只落本机画布：远程主机下不出回执卡片，也不去改被控端会话的模式
  const localHost = useHostStore((s) => s.activeHost.kind === "local");

  // 会话记录（绑定在飞/已绑定时拉取；失效口径同 FileChatPanel）
  const sessionQuery = useQuery({
    queryKey: ["sessions", "graph-ai", boundSessionId],
    queryFn: () => SessionApi.getById(boundSessionId as number),
    enabled: boundSessionId !== undefined && boundSessionId > 0,
    retry: false,
  });
  const sessionRecord = sessionQuery.data ?? null;
  // 没有编辑器视图在背后持有时用面板自己的（重挂载即重新判一次）
  const ownMigratedRef = useRef<number | null>(null);
  useAskSessionMode(
    localHost ? sessionRecord : null,
    queryClient,
    p.askMigratedRef ?? ownMigratedRef,
  );

  // 模型目录注入（AI 只能用目录内 modelId 或 0 占位）
  const modelsQuery = useQuery({
    queryKey: ["models", "graph-ai"],
    queryFn: () => ModelApi.listAll(),
    staleTime: 300_000,
    retry: false,
  });
  const models = useMemo(
    () =>
      (modelsQuery.data ?? []).map((m) => ({
        id: m.id,
        name: modelDisplayName(m),
      })),
    [modelsQuery.data],
  );

  // 工作空间列表：hasModel 解析（会话当前模型 → 空间默认模型）
  const workspacesQuery = useQuery({
    queryKey: ["workspaces", "graph-ai"],
    queryFn: () => WorkspaceApi.list(),
    staleTime: 30_000,
    retry: false,
  });
  const workspaces = workspacesQuery.data;

  const {
    prepareFirstSend,
    buildSystemContext,
    startNewSession,
    handleSessionGone,
    isSessionGoneError,
  } = useGraphAiSession({
    graphId: p.graphId,
    graphName: p.graphName,
    description: p.description,
    graphJson: p.graphJson,
    models,
    boundSessionId,
    selectedNodeIds: p.selectedNodeIds,
    onBindingChange: p.onBindingChange,
  });

  // 会话已删（外部删除）：善后清绑定 + 提示，面板回占位再发即新建
  const sessionGone =
    sessionQuery.isError && isSessionGoneError(sessionQuery.error);
  useEffect(() => {
    if (sessionGone) handleSessionGone();
  }, [sessionGone, handleSessionGone]);

  // 占位会话的模型草稿：ModelPicker 哨兵分支只入草稿，不直接写不存在的
  // 会话；首条发送建会话后在 resolver 内落库（新建任务 dispatch 同链路）
  const [draftModelId, setDraftModelId] = useState<number | null>(null);

  // 占位哨兵会话（未绑定时 ChatPane 恒渲染，首条经 resolver 惰建）
  const placeholderSession = useMemo<SessionRecord>(
    () => ({
      id: -1,
      workspaceId: workspaces?.[0]?.id ?? -1,
      title: "",
      mode: PANEL_SESSION_MODE,
      currentModelId: draftModelId ?? undefined,
      createdAt: "",
      updatedAt: "",
    }),
    [workspaces, draftModelId],
  );
  const paneSession = sessionRecord ?? placeholderSession;

  const paneWorkspace = useMemo(
    () =>
      sessionRecord
        ? { id: sessionRecord.workspaceId }
        : workspaces?.[0]
          ? { id: workspaces[0].id }
          : null,
    [sessionRecord, workspaces],
  );

  // 模型目录未就绪（在飞/失败）时禁发：空目录注入会瓦解 modelId 幻觉
  // 防御（评审 Important 5）——复用 hasModel 门，ChatPane 无模型态引导配置
  const hasModel =
    Boolean(
      sessionRecord?.currentModelId ??
      draftModelId ??
      workspaces?.find((w) => w.id === paneWorkspace?.id)?.defaultModelId,
    ) && modelsQuery.isSuccess;

  // 快捷指令（纯问答，不改图）
  const quickPrompts = useMemo(
    () => [
      {
        id: "explain-graph",
        label: t("chat:orchestration.editor.ai.quickExplain"),
        prompt: t("chat:orchestration.editor.ai.quickExplainPrompt"),
      },
      {
        id: "suggest-graph",
        label: t("chat:orchestration.editor.ai.quickSuggest"),
        prompt: t("chat:orchestration.editor.ai.quickSuggestPrompt"),
      },
    ],
    [t],
  );
  const readOnlyPrompts = useMemo(
    () => quickPrompts.map((item) => item.prompt),
    [quickPrompts],
  );

  // 没给「本轮会话起点」的调用方（没有编辑器视图在背后）：以面板这次
  // 挂载为起点
  const mountTimeRef = useRef(Date.now());

  // 「重做过的回合」记在查询缓存里（面板重挂载后还在）。条目由这个只订阅
  // 的观察者建出来、不设回收期——回收掉的话这一回合会被再自动重做一次，
  // 标记变化时卡片也跟着重渲染
  useQuery<number[]>({
    queryKey: retriedTurnsKey(),
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity,
  });

  // 没能应用的改动：带提示让模型重做（每回合至多自动一次）
  const { retryTurn, retriedTurns, retrying } = useGraphAiRetry(paneSession.id);
  const renderMessageExtra = useEditCards({
    sessionId: paneSession.id,
    graphJson: p.graphJson,
    autoApplyAfter: p.autoApplyAfter ?? mountTimeRef.current,
    isNew: Boolean(p.isNew),
    apply: p,
    retry: { retryTurn, retriedTurns },
    buildContext: buildSystemContext,
    readOnlyPrompts,
    queryClient,
  });

  // resolver 失败提示归面板（单点 toast，防双弹）
  const handleResolveSession =
    useCallback(async (): Promise<SessionResolverResult> => {
      try {
        const resolved = await prepareFirstSend();
        // 模型草稿必须在 chat:send 前落到真会话：发送链起流即读会话模型
        if (draftModelId !== null) {
          await SessionApi.setModel(resolved.session.id, draftModelId);
        }
        return resolved;
      } catch (e) {
        toast.error(mapIpcError(e));
        throw e;
      }
    }, [prepareFirstSend, draftModelId]);

  const handleSessionResolved = useCallback(
    (s: SessionRecord) => {
      p.onBindingChange(s.id);
      void queryClient.invalidateQueries({
        queryKey: ["sessions", "graph-ai", s.id],
      });
    },
    [p, queryClient],
  );

  const handleOpenSettings = useCallback(
    (target: "providers" | "assistants" | "mcp") => {
      navigate(SETTINGS_ROUTE[target]);
    },
    [navigate],
  );

  const handleNewSession = useCallback(() => {
    startNewSession().catch((e: unknown) => {
      toast.error(mapIpcError(e));
    });
  }, [startNewSession]);

  const paneLoading =
    boundSessionId !== undefined &&
    boundSessionId > 0 &&
    !sessionRecord &&
    !sessionQuery.isError;
  const paneLoadFailed =
    boundSessionId !== undefined &&
    boundSessionId > 0 &&
    !sessionRecord &&
    sessionQuery.isError &&
    !sessionGone;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 items-center gap-1 border-b border-border/50 px-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <Wand2 className="h-3.5 w-3.5 text-primary" />
          {t("chat:orchestration.editor.ai.panelTitle")}
        </span>
        <IconTooltip label={t("chat:orchestration.editor.ai.newSession")}>
          <button
            type="button"
            aria-label={t("chat:orchestration.editor.ai.newSession")}
            onClick={handleNewSession}
            className={HEADER_BTN}
          >
            <SquarePen className="h-4 w-4" />
          </button>
        </IconTooltip>
        <IconTooltip label={t("chat:orchestration.editor.ai.collapse")}>
          <button
            type="button"
            aria-label={t("chat:orchestration.editor.ai.collapse")}
            onClick={p.onCollapse}
            className={`ml-auto ${HEADER_BTN}`}
          >
            <PanelRightClose className="h-4 w-4" />
          </button>
        </IconTooltip>
      </div>
      {paneLoading ? (
        <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
          {t("common:loading")}
        </div>
      ) : paneLoadFailed ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-muted-foreground">
          <p className="text-xs">
            {t("chat:orchestration.editor.ai.sendFailed")}
          </p>
          <button
            type="button"
            onClick={() => void sessionQuery.refetch()}
            className="rounded-full border border-border/50 px-3 py-1 text-xs hover:border-primary/30 hover:bg-primary-subtle hover:text-primary"
          >
            {t("common:retry")}
          </button>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {retrying && (
            <div
              data-testid="graph-ai-retrying"
              className="border-b border-border/50 bg-primary-subtle/50 px-3 py-1.5 text-xs text-muted-foreground"
            >
              {t("chat:orchestration.editor.ai.retrying")}
            </div>
          )}
          <ChatPane
            key={paneSession.id}
            session={paneSession}
            workspace={paneWorkspace}
            hasModel={hasModel}
            onOpenSettings={handleOpenSettings}
            quickPrompts={quickPrompts}
            sessionResolver={handleResolveSession}
            onSessionResolved={handleSessionResolved}
            buildSystemContext={buildSystemContext}
            onPickModel={setDraftModelId}
            renderMessageExtra={renderMessageExtra}
          />
        </div>
      )}
    </div>
  );
}
