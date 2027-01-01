/** session 域路由 handler（自 routes.ts 拆出，逐字迁移零行为变化；
 * 注册见 routes.ts ROUTES 表） */
import { ChatSendParams } from "../../../../src-react/domains/ai/api/chat.api";
import { MessageRecord } from "../../../../src-react/domains/ai/api/session.api";
import { appDataHome } from "../../../commons/paths";
import { faceDeps } from "../deps";
import { publishFaceEvent } from "../face-events";
import { ApproveParams, SessionStatusResult } from "@tianshu/protocol";
import path from "node:path";
import {
  asInt,
  bizError,
  bizErrorFrom,
  faceHandler,
  ok,
  withUserId,
  type RouteResult,
} from "../route-utils";

export async function handleCreate(body: unknown): Promise<RouteResult> {
  const params = (body ?? {}) as {
    title?: string;
    workspaceId?: number;
    assistantId?: number;
    // 项目会话/任务会话（D1 语义内聚 repo createSession：projectId 强制
    // 解析项目资产空间防传错、planItemId 查重复用既有会话一任务一会话）
    projectId?: number;
    planItemId?: number;
  };
  return withUserId(async (userId) => {
    const deps = faceDeps();
    const projectId = asInt(params.projectId);
    const planItemId = asInt(params.planItemId);
    // workspaceId 缺省挂默认空间（用户最新一个；无空间即业务错，不自建
    // ——桌面端工作空间带目录语义，被控面不可替用户拍板目录）；项目会话
    // 例外：空间由 repo 按项目解析，不预解析默认空间（项目不可见由 repo
    // 抛 PROJECT_NOT_FOUND 经 bizErrorFrom 转 4040）
    const workspaceId =
      asInt(params.workspaceId) ??
      (projectId == null
        ? await deps.resolveDefaultWorkspaceId(userId)
        : undefined);
    if (projectId == null && workspaceId == null) {
      return bizError("4040", "工作空间不存在");
    }
    const session = await deps.sessions.createSession(
      {
        ...(workspaceId != null ? { workspaceId } : {}),
        title: params.title,
        ...(params.assistantId != null
          ? { assistantId: params.assistantId }
          : {}),
        ...(projectId != null ? { projectId } : {}),
        ...(planItemId != null ? { planItemId } : {}),
      },
      userId,
    );
    return ok(session);
  });
}

/** 会话分页查询（starter QueryResult 同构：{page,pageSize,records,total}）；
 * 过滤 keyword contains / workspaceId / archived 布尔 / activityAfter 时间窗
 * （tianshu-server session.querydecoder 同口径）。face 全表扫描优化批：数据
 * 源切换 querySessions（条件下推 + DB 分页仅当前页 enrich，不再全量聚合后
 * 内存过滤切片）；分页钳制（page>=1、pageSize 1~500）内聚 repo，协议不变 */
export async function handleQuery(body: unknown): Promise<RouteResult> {
  const params = (body ?? {}) as {
    page?: number;
    pageSize?: number;
    keyword?: string;
    workspaceId?: number;
    archived?: boolean;
    activityAfter?: string;
    projectId?: number;
  };
  // A11 时间筛选批：畸形时间串按 5000 参数不合法拒（跟随本 handler
  // 参数错误惯例）；阈值由客户端按本机时区算好上送（被控端时区不可信）
  let since: Date | null = null;
  if (typeof params.activityAfter === "string") {
    const parsed = new Date(params.activityAfter).getTime();
    if (Number.isNaN(parsed)) {
      return bizError("5000", "activityAfter 参数不合法");
    }
    since = new Date(parsed);
  }
  return withUserId(async (userId) => {
    const data = await faceDeps().sessions.querySessions(
      {
        page: asInt(params.page) ?? undefined,
        pageSize: asInt(params.pageSize) ?? undefined,
        // 空串 keyword 历史上等同不过滤（falsy 短路），保持兼容不传
        ...(typeof params.keyword === "string" && params.keyword
          ? { keyword: params.keyword }
          : {}),
        ...(params.workspaceId != null
          ? { workspaceId: params.workspaceId }
          : {}),
        // #16 批：项目组深翻页定向过滤（无头端同构——项目会话恒 null）
        ...(asInt(params.projectId) != null
          ? { projectId: asInt(params.projectId) as number }
          : {}),
        ...(typeof params.archived === "boolean"
          ? { archived: params.archived }
          : {}),
        ...(since !== null ? { activityAfter: since } : {}),
      },
      userId,
    );
    return ok(data);
  });
}

/** 会话详情：会话 + 消息历史（blocks 原样字符串，按 id 升序）。
 * listMessages 为游标分页（H6，页内时间正序、游标自新向旧翻页），此处翻页
 * 拉全量后按 id 升序整体排序——直接拼接会以 500 条/块整块倒序（终审
 * Issue 2：长会话远控历史渲染错乱） */
export async function handleGetById(body: unknown): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id == null) {
    return bizError("4040", "会话不存在");
  }
  return withUserId(async (userId) => {
    const deps = faceDeps();
    const session = await deps.sessions.getSessionById(id, userId);
    const messages: MessageRecord[] = [];
    let beforeId: number | undefined;
    // 安全上限 200 页 × 500 条（10 万条）防畸形数据死循环
    for (let i = 0; i < 200; i += 1) {
      const page = await deps.sessions.listMessages(id, userId, {
        ...(beforeId !== undefined ? { beforeId } : {}),
        limit: 500,
      });
      messages.push(...page.items);
      if (!page.hasMore || page.nextBeforeId == null) break;
      beforeId = page.nextBeforeId;
    }
    // 页块间按 id 升序收口（id 单调递增，等价时间正序）
    messages.sort((a, b) => a.id - b.id);
    return ok({
      session,
      messages: messages.map((m) => ({
        id: m.id,
        role: m.role,
        blocks: m.blocks,
        // 时间/模型管道（CU 批）：本地 MessageRecord.createdAt 已 ISO 字符串
        createdAt: m.createdAt,
        modelId: m.modelId ?? null,
        // 耗时管道（durationMs 批）：message 表列透传（v9 round 计时落库；
        // user 行/旧库缺省 null——控制端不展示）
        durationMs: m.durationMs ?? null,
      })),
    });
  });
}

export async function handleDelete(body: unknown): Promise<RouteResult> {
  const id = asInt((body as { id?: unknown } | null)?.id);
  if (id == null) {
    return bizError("4040", "会话不存在");
  }
  return withUserId((userId) =>
    faceDeps()
      .sessions.deleteSession(id, userId)
      .then(() => ok(null)),
  );
}

// —— send 桥（T12）：预检（sessionId 不存在/他人会话 → 4040 业务错）→
// 202 受理即返回；轮次 setImmediate 异步走 chat.send(params, userId,
// undefined)（无渲染层 sender），chunk 流经 tap 桥到 SSE/relay，收尾经
// face 事件总线回传 session.updated / session.error（tianshu-server T7
// dispatchRound 同构语义）——
/** chat 层已知错误码 → session.error 事件的用户可读文案（tianshu-server
 * SessionService.SEND_ERROR_MESSAGES 同构副本） */
export const SEND_ERROR_MESSAGES: Record<string, string> = {
  NO_MODEL: "未选择模型：请先在该会话选择模型再发送",
  MODEL_OR_PROVIDER_MISSING: "模型或服务商配置缺失",
  SESSION_NOT_FOUND: "会话不存在",
  ARCHIVED_SESSION: "会话已归档",
  CONCURRENT_REQUEST: "会话已有进行中的请求",
  MESSAGE_NOT_FOUND: "消息不存在或不是助手消息",
  NOTHING_TO_REGENERATE: "没有可重新生成的回复",
};

export function describeSendError(sessionId: number, error: unknown): void {
  const code = error instanceof Error ? error.message : String(error);
  publishFaceEvent({
    type: "session.error",
    payload: {
      sessionId,
      code,
      message: SEND_ERROR_MESSAGES[code] ?? `会话执行失败: ${code}`,
    },
  });
}

/** P1 未读角标批：轮次收尾/读毕统一发布 enriched session.updated——
 *  getSessionSummary 一次取回（末条摘要 + 未读数 + updatedAt 库值，绝不
 *  伪造时间戳）；会话已删/无归属静默跳过（事件无消费者可作用对象） */
export async function publishSessionUpdated(
  sessionId: number,
  userId: number,
): Promise<void> {
  const summary = await faceDeps().sessions.getSessionSummary(
    sessionId,
    userId,
  );
  if (!summary) {
    return;
  }
  publishFaceEvent({
    type: "session.updated",
    payload: {
      id: summary.id,
      title: summary.title,
      updatedAt: summary.updatedAt,
      unreadCount: summary.unreadCount,
      lastMessage: summary.lastMessage,
    },
  });
}

export async function handleSend(body: unknown): Promise<RouteResult> {
  const params = (body ?? {}) as {
    sessionId?: unknown;
    content?: unknown;
    modelId?: number;
    assistantId?: number;
    /** FA 批：图片附件（数据根相对路径——files/uploadImage 返回值）。
     *  face 桥此前静默丢弃该字段（移动端发图「消失」的根因），现转为
     *  ChatSendParams.images 的 {absPath}（join appDataHome） */
    images?: unknown;
  };
  const sessionId = asInt(params.sessionId);
  const content = params.content;
  if (sessionId == null || typeof content !== "string" || content === "") {
    return bizError("5000", "sessionId/content 参数不合法");
  }
  // images 形态校验：string[]（相对路径）→ 绝对路径；attachs 前缀外拒收
  const sendImages =
    Array.isArray(params.images) &&
    params.images.every(
      (p) => typeof p === "string" && p.startsWith("attachments/"),
    )
      ? (params.images as string[]).map((p) => ({
          absPath: path.join(appDataHome(), p),
        }))
      : undefined;
  if (params.images != null && sendImages == null) {
    return bizError("5000", "images 须为 attachments/ 相对路径数组");
  }
  return withUserId(async (userId) => {
    // 预检：不存在与他人会话同报错（存在性不泄露口径与 repo 一致）
    const session = await faceDeps().sessions.getSession(sessionId);
    if (!session || session.userId !== userId) {
      return bizError("4040", "会话不存在");
    }
    // 归档只读：同步拒绝（渲染层同款语义；错误码走业务错非事件）
    if (session.archivedAt) {
      return bizError("5000", "会话已归档");
    }
    const sendParams: ChatSendParams = {
      sessionId,
      content,
      ...(params.modelId != null ? { modelId: params.modelId } : {}),
      // 专家选择（FA 批）：send DTO 同款透传，ChatService 持久会话当前值
      ...(params.assistantId != null
        ? { assistantId: params.assistantId }
        : {}),
      ...(sendImages != null ? { images: sendImages } : {}),
    };
    setImmediate(() => {
      faceDeps()
        .chat.send(sendParams, userId, undefined)
        // 正常收尾（含 stop 中止）：enriched session.updated（P1 批）
        .then(() => publishSessionUpdated(sessionId, userId))
        .catch((error: unknown) => describeSendError(sessionId, error));
    });
    return ok({ accepted: true }, 202);
  });
}

/** session/regenerate 桥：定位/截断/重跑全在 ChatService.regenerate；
 * 收尾事件与 send 同口径（updated / error） */
export async function handleRegenerate(body: unknown): Promise<RouteResult> {
  const params = (body ?? {}) as {
    sessionId?: unknown;
    messageId?: unknown;
  };
  const sessionId = asInt(params.sessionId);
  if (sessionId == null) {
    return bizError("4040", "会话不存在");
  }
  const messageId = asInt(params.messageId) ?? undefined;
  return withUserId(async (userId) => {
    const session = await faceDeps().sessions.getSession(sessionId);
    if (!session || session.userId !== userId) {
      return bizError("4040", "会话不存在");
    }
    if (session.archivedAt) {
      return bizError("5000", "会话已归档");
    }
    setImmediate(() => {
      faceDeps()
        .chat.regenerate(sessionId, userId, messageId, undefined)
        .then(() => publishSessionUpdated(sessionId, userId))
        .catch((error: unknown) => describeSendError(sessionId, error));
    });
    return ok({ accepted: true }, 202);
  });
}

export async function handleAbort(body: unknown): Promise<RouteResult> {
  const sessionId = asInt((body as { sessionId?: unknown } | null)?.sessionId);
  if (sessionId == null) {
    return bizError("4040", "会话不存在");
  }
  return withUserId(async (userId) => {
    const session = await faceDeps().sessions.getSession(sessionId);
    if (!session || session.userId !== userId) {
      return bizError("4040", "会话不存在");
    }
    // mirror ChatService.stop 无返回值：受理即视为已中止（无进行中流为空操作）
    faceDeps().chat.stop(sessionId);
    return ok({ aborted: true });
  });
}

// —— 审批应答 / 模型面 / 图片只读（移动端 Task 3）：approve 转发
// ChatService.respondApproval（T2），provider/query 聚合两仓储，image 经
// deps 桥读盘（防穿越/白名单/≤10MB 在 readImageWithinRoot 收口）——
export async function handleApprove(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as Partial<ApproveParams>;
  if (
    typeof p.sessionId !== "number" ||
    typeof p.toolCallId !== "string" ||
    typeof p.approved !== "boolean" ||
    (p.remember !== undefined && typeof p.remember !== "boolean") ||
    (p.toolName !== undefined && typeof p.toolName !== "string") ||
    // 参数级审批批（security P1-3）：pattern 可选字符串（空串视同未上送）
    (p.pattern !== undefined && typeof p.pattern !== "string")
  ) {
    return bizError("5000", "sessionId/toolCallId/approved 参数不合法");
  }
  // 纯应答不校验归属（审批卡产生于已校验归属的会话流内，toolCallId
  // 一次性；与渲染层 agent:approve 同口径——chat.service.ts L408 注记）；
  // remember 是持久权限行写入——升格 withUserId，会话归属校验在
  // respondApprovalRemember 内 assert（同 permission:rememberTool 口径）
  return withUserId(async (userId) => {
    const r = await faceDeps().approvals.respondRemember(
      p.sessionId!,
      p.toolCallId!,
      p.approved!,
      userId,
      p.remember === true,
      p.toolName ?? null,
      p.pattern != null && p.pattern !== "" ? p.pattern : null,
    );
    if (!r.hit) {
      return bizError("4040", "审批不存在或已应答");
    }
    return ok({ responded: true, remembered: r.remembered });
  });
}

// —— A2 批 Task 6（A1 deferred 清偿）：session/status 待审清单透出——
// 远程端可查重启恢复的挂起审批行（chat:status.pendingApprovals 同源同形；
// 活流挂起仍由 approval-request chunk 推送渲染，两源不重叠）；决议走既有
// session/approve。归属门先行（同 handleAbort 口径：4040 不触达清单源）
export async function handleSessionStatus(body: unknown): Promise<RouteResult> {
  const sessionId = asInt((body as { sessionId?: unknown } | null)?.sessionId);
  if (sessionId == null) {
    return bizError("4040", "会话不存在");
  }
  return withUserId(async (userId) => {
    const session = await faceDeps().sessions.getSession(sessionId);
    if (!session || session.userId !== userId) {
      return bizError("4040", "会话不存在");
    }
    const data: SessionStatusResult = {
      sessionId,
      pendingApprovals: faceDeps().approvals.listRestored(sessionId),
    };
    return ok(data);
  });
}

/** session/update：重命名（桥本地 renameSession——归属/空标题校验同款） */
export async function handleSessionUpdate(body: unknown): Promise<RouteResult> {
  const params = (body ?? {}) as {
    sessionId?: unknown;
    title?: unknown;
    mode?: unknown;
    archived?: unknown;
    pinned?: unknown;
    assistantId?: unknown;
    currentModelId?: unknown;
  };
  const sessionId = params.sessionId;
  const title = typeof params.title === "string" ? params.title.trim() : "";
  const mode =
    params.mode === "agent" || params.mode === "ask" || params.mode === "plan"
      ? params.mode
      : null;
  const archived =
    params.archived === true ? true : params.archived === false ? false : null;
  const pinned =
    params.pinned === true ? true : params.pinned === false ? false : null;
  const assistantId =
    typeof params.assistantId === "number"
      ? params.assistantId
      : params.assistantId === null
        ? null
        : undefined;
  const currentModelId =
    typeof params.currentModelId === "number"
      ? params.currentModelId
      : params.currentModelId === null
        ? null
        : undefined;
  if (
    typeof sessionId !== "number" ||
    (title === "" &&
      mode === null &&
      archived === null &&
      pinned === null &&
      assistantId === undefined &&
      currentModelId === undefined)
  ) {
    return bizError(
      "5000",
      "sessionId/title/mode/archived/pinned/assistantId/currentModelId 参数不合法",
    );
  }
  return withUserId(async (userId) => {
    if (title !== "") {
      await faceDeps().sessions.renameSession(sessionId, title, userId);
    }
    if (mode !== null) {
      await faceDeps().sessions.setMode(sessionId, mode, userId);
    }
    if (archived !== null) {
      await faceDeps().sessions.archiveSession(sessionId, archived, userId);
    }
    if (pinned !== null) {
      await faceDeps().sessions.pinSession(sessionId, pinned, userId);
    }
    if (assistantId !== undefined) {
      await faceDeps().sessions.setSessionAssistant(
        sessionId,
        assistantId,
        userId,
      );
    }
    if (currentModelId !== undefined) {
      await faceDeps().sessions.setSessionModel(
        sessionId,
        currentModelId,
        userId,
      );
    }
    return ok({ updated: true });
  });
}

/** session/editAndResend 桥：改写 user 消息+截断+重跑全在
 * ChatService.editAndResend；收尾事件与 send 同口径 */
export async function handleEditAndResend(body: unknown): Promise<RouteResult> {
  const params = (body ?? {}) as {
    sessionId?: unknown;
    messageId?: unknown;
    content?: unknown;
  };
  const sessionId = asInt(params.sessionId);
  const messageId = asInt(params.messageId);
  const content = params.content;
  if (
    sessionId == null ||
    messageId == null ||
    typeof content !== "string" ||
    content === ""
  ) {
    return bizError("5000", "sessionId/messageId/content 参数不合法");
  }
  return withUserId(async (userId) => {
    const session = await faceDeps().sessions.getSession(sessionId);
    if (!session || session.userId !== userId) {
      return bizError("4040", "会话不存在");
    }
    if (session.archivedAt) {
      return bizError("5000", "会话已归档");
    }
    setImmediate(() => {
      faceDeps()
        .chat.editAndResend(sessionId, userId, messageId, content, undefined)
        .then(() => publishSessionUpdated(sessionId, userId))
        .catch((error: unknown) => describeSendError(sessionId, error));
    });
    return ok({ accepted: true }, 202);
  });
}

/** session/usage 桥（chat:usage 同口径五类估算；未配模型 null） */
export async function handleSessionUsage(body: unknown): Promise<RouteResult> {
  const sessionId = asInt((body as { sessionId?: unknown } | null)?.sessionId);
  if (sessionId == null) {
    return bizError("4040", "会话不存在");
  }
  return withUserId(async (userId) => {
    const session = await faceDeps().sessions.getSession(sessionId);
    if (!session || session.userId !== userId) {
      return bizError("4040", "会话不存在");
    }
    return ok(await faceDeps().chat.getUsageBreakdown(sessionId, userId));
  });
}

/** session/compact 桥（A9 批）：异步语义对齐 send 先例——预检（归属/归档）
 *  后 202 受理即返回；setImmediate 后台执行 chat.compact，正常收尾（含
 *  中止）publish enriched session.updated，异常经 session.error 回传——
 *  移动端订阅事件后重拉 getById 刷新压缩态 */
export async function handleCompact(body: unknown): Promise<RouteResult> {
  const sessionId = asInt((body as { sessionId?: unknown } | null)?.sessionId);
  if (sessionId == null) {
    return bizError("5000", "sessionId 参数不合法");
  }
  return withUserId(async (userId) => {
    const session = await faceDeps().sessions.getSession(sessionId);
    if (!session || session.userId !== userId) {
      return bizError("4040", "会话不存在");
    }
    if (session.archivedAt) {
      return bizError("5000", "会话已归档");
    }
    setImmediate(() => {
      faceDeps()
        .chat.compact(sessionId, userId)
        .then(() => publishSessionUpdated(sessionId, userId))
        .catch((error: unknown) => describeSendError(sessionId, error));
    });
    return ok({ accepted: true }, 202);
  });
}

/** session/polish 桥（A9 批）：同步 await 包装 chat.polish（30s 超时语义在
 *  service 内 AbortSignal.timeout(30_000)，超时/无模型走 5000 业务错）；
 * workspaceId 缺省解析用户默认工作空间；style 缺省/未知回退 professional
 * （与桌面 STYLE_PROMPTS 缺省口径一致） */
/** session/handoverSummary（#15 转办批）：AI 交接摘要（同步 LLM 调用；
 *  归属校验内聚 ChatService；控制端 Loading 语义放宽超时） */
export function handleHandoverSummary(body: unknown): Promise<RouteResult> {
  const sessionId = asInt((body as { sessionId?: unknown } | null)?.sessionId);
  if (sessionId === null) {
    return Promise.resolve(bizError("5000", "sessionId 参数不合法"));
  }
  return faceHandler(
    (d) => d.chat,
    "chat",
    (chat, userId) => chat.handoverSummary(sessionId, userId),
  );
}

export async function handlePolish(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as {
    workspaceId?: unknown;
    text?: unknown;
    style?: unknown;
  };
  if (typeof p.text !== "string" || p.text === "") {
    return bizError("5000", "text 参数不合法");
  }
  const style =
    p.style === "professional" ||
    p.style === "concise" ||
    p.style === "translate-en"
      ? p.style
      : "professional";
  return withUserId(async (userId) => {
    const workspaceId =
      asInt(p.workspaceId) ??
      (await faceDeps().resolveDefaultWorkspaceId(userId));
    if (workspaceId == null) {
      return bizError("4040", "工作空间不存在");
    }
    try {
      return ok(
        await faceDeps().chat.polish(
          { workspaceId, text: p.text as string, style },
          userId,
        ),
      );
    } catch (error: unknown) {
      return bizErrorFrom(error);
    }
  });
}

/** P1 未读角标批 session/read：已读游标单调推进（归属/message 属会话校验
 *  在 repo 层，同报 SESSION_NOT_FOUND → 4040 存在性不泄露；单调/并发安全
 *  updateMany 条件写在 repo 层）。响应按生效游标现算 unreadCount；游标推进
 *  了才复用 enriched session.updated 事件清远端角标（RD1——没推进 = 没有
 *  任何客户端的角标会变，推进那次的广播已经发过；再发只会让控制端重拉 →
 *  上报 → 再重拉成环；updatedAt 保持库值）。仓储回包的 advanced 是宿主
 *  内部字段：回包前剥掉，线上响应仍是协议形状 SessionReadResult */
export async function handleSessionRead(body: unknown): Promise<RouteResult> {
  const p = (body ?? {}) as { sessionId?: unknown; messageId?: unknown };
  const sessionId = asInt(p.sessionId);
  const messageId = asInt(p.messageId);
  if (sessionId == null || messageId == null) {
    return bizError("5000", "sessionId/messageId 参数不合法");
  }
  return withUserId(async (userId) => {
    const { advanced, ...result } = await faceDeps().sessions.markSessionRead(
      sessionId,
      messageId,
      userId,
    );
    // 只有明确回 false 才不广播——不带字段的装配照旧发布
    if (advanced !== false) {
      await publishSessionUpdated(sessionId, userId);
    }
    return ok(result);
  });
}

/** session/accessMode 桥（get/set 合一：mode 缺省查询） */
export async function handleAccessMode(body: unknown): Promise<RouteResult> {
  const sessionId = asInt((body as { sessionId?: unknown } | null)?.sessionId);
  const rawMode = (body as { mode?: unknown } | null)?.mode;
  if (sessionId == null) {
    return bizError("4040", "会话不存在");
  }
  const mode = rawMode === "default" || rawMode === "full" ? rawMode : null;
  return withUserId(async (userId) => {
    const session = await faceDeps().sessions.getSession(sessionId);
    if (!session || session.userId !== userId) {
      return bizError("4040", "会话不存在");
    }
    if (mode !== null) {
      await faceDeps().chat.setAccessMode(sessionId, mode, userId);
    }
    return ok({ mode: await faceDeps().chat.getAccessMode(sessionId, userId) });
  });
}
