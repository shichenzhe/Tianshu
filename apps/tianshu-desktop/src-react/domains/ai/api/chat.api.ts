/**
 * Chat 调用 API：发送（invoke）+ 流式事件订阅
 * 线上契约类型（ChatModelParams/ChatSendImage/ChatSendParams/
 * ChatStreamChunk）已收编 @tianshu/protocol（共享 core 重构 RC-T1），
 * 本文件 re-export 兼容——老 import 链不变；ChatStatusResult/PolishStyle
 * 为本机 IPC 形态非线上契约，留原地。
 * 流式五方法（send/regenerate/editAndResend/stop/usage）、onChatStream、
 * status、审批 approveToolCall 与权限 get/set、compact/polish 已主机路由
 * 化：本地 invoke 原通道参数逐字；远程走 server:* 对应端点（A9 批两端
 * 被控面 session/compact、session/polish 齐备）。其余方法（工作空间记忆
 * 等）仍本地 IPC。
 */

import { invoke } from "@/lib/ipc";
import type {
  ChatModelParams,
  ChatSendImage,
  ChatSendParams,
  ChatStreamChunk,
  // A2 批 Task 6：待审行 wire 契约收编单份（session/status 响应复用）
  RestoredApprovalItem,
  // resumeTurn 远程化批 Task 2：中断可恢复轮 wire 契约收编单份
  //（session/status resumableTurn 载荷）
  ResumableTurnInfo,
  SessionUsageBreakdown,
} from "@tianshu/protocol";
import { routeInvoke } from "@/domains/ai/host-routing/host-route";
import { onChatStream as routeOnChatStream } from "@/domains/ai/host-routing/chat-stream";
import * as remoteFiles from "@/domains/ai/host-routing/remote-files";
import ServerApi from "@/domains/ai/server/api/server.api";

export type {
  ChatModelParams,
  ChatSendImage,
  ChatSendParams,
  ChatStreamChunk,
  // A2 批 Task 6：待审行 wire 契约收编 @tianshu/protocol（session/status
  // 响应复用同型）——本文件不再本地定义
  RestoredApprovalItem,
  // resumeTurn 远程化批 Task 2 收编 @tianshu/protocol（同文件先例形态）——
  // 本文件不再本地定义
  ResumableTurnInfo,
};

export type PolishStyle = "professional" | "concise" | "translate-en";

export interface ChatStatusResult {
  streaming: boolean;
  /** P3：会话工具权限模式（default 询问 / full 放行），切回会话恢复胶囊状态用 */
  accessMode: "default" | "full";
  text: string;
  thinking: string;
  /** P1：流式工具态（保序），切回会话恢复 agent 进度用 */
  tools: {
    order: string[];
    map: Record<
      string,
      {
        toolName: string;
        args?: unknown;
        state: string;
        output?: string;
        argSummary?: string;
      }
    >;
  };
  /** A1 批 Task 5：重启恢复的待审行（活流挂起横幅仍由 tools 流态渲染） */
  pendingApprovals: RestoredApprovalItem[];
  /** A2 批 Task 4：中断可恢复轮（在飞轮/孤儿幽灵不透——主进程判定单源） */
  resumableTurn?: ResumableTurnInfo | null;
}

export default class ChatApi {
  /**
   * 查询会话流状态（切回会话恢复 UI，spec §4）；活跃流由 UI stream 订阅态
   * 表达，断连残留竞态由 server.connected 重连全量刷新兜底。
   * 远程分支（审批消费批 Task 4 接真）：pendingApprovals 走 session/status
   * ——重启恢复的待审行可见（决议走既有 approveSession 通道，ApprovalBanner
   * 决议链零改动）；老被控端无端点 → 空清单降级（恒空 P1 简化退役）。
   * resumableTurn 远程拉回（resumeTurn 远程化批 Task 3）：wire 缺席/老端
   * 无端点回退 null——本地版语义 resumableTurn: null 等价（逐字节等价纪律，
   * 按钮存在性判定两主机同源）。accessMode 远程走 sessionAccessMode 查询
   * 对齐本地快照语义。
   */
  static async status(sessionId: number): Promise<ChatStatusResult> {
    return routeInvoke(
      { ch: "chat:status", args: [sessionId] },
      async (connId) => {
        const [mode, status] = await Promise.all([
          ServerApi.sessionAccessMode(sessionId, undefined, connId),
          ServerApi.sessionStatus(sessionId, connId).catch(() => null),
        ]);
        return {
          streaming: false,
          accessMode: mode.mode,
          text: "",
          thinking: "",
          tools: { order: [], map: {} },
          pendingApprovals: status?.pendingApprovals ?? [],
          // 恢复标记拉回：wire 缺席（老端）/端点 404 均 null 降级
          resumableTurn: status?.resumableTurn ?? null,
        };
      },
    );
  }

  /**
   * 发送消息（结果经 chat:stream:{sessionId} 事件推送，无返回值）；
   * 空 images 归一化掉（无附件时载荷与既往一致）
   */
  static async send(params: ChatSendParams): Promise<void> {
    const { images, skillRefs, contentRefs, ...rest } = params;
    // 远程链（FA-T3 图片批）：带 base64 的图逐张上传被控端 attachments/
    // （files/uploadImage），返回的数据根相对路径进 sessionSend.images
    // 落 ImageBlock——远端引擎 loadImage 回喂零适配。图片引用不正常
    // （无 base64 的本地路径图——补齐链 [粘贴 LT-T1/剪贴板兜底] 以外的
    // 场景，如资料库图片 pill；上传业务错/网络错由 ServerApi throw）一律
    // 阻断发送（裁定 2026-10-21：明确图片正常才发文本，不静默剔图发纯文）。
    // skillRefs（skill_ref 批）直传落块——省「手机/控制端拉全文再上行」
    // 双程流量，远端组装侧展开
    return routeInvoke(
      {
        ch: "chat:send",
        args: [{ ...rest, ...(images && images.length > 0 ? { images } : {}) }],
      },
      async (connId) => {
        // 先全量校验再上传（快速失败——不因序列后半的坏图浪费前半上传）
        if ((images ?? []).some((image) => !image.base64)) {
          throw new Error("REMOTE_IMAGE_UNAVAILABLE");
        }
        const remoteImages: string[] = [];
        for (const image of images ?? []) {
          const { imagePath } = await remoteFiles.uploadImage(
            {
              name: image.absPath.split("/").pop() || "image.png",
              base64: image.base64!,
            },
            connId,
          );
          remoteImages.push(imagePath);
        }
        await ServerApi.sessionSend(
          params.sessionId,
          params.content,
          connId,
          params.modelId,
          undefined,
          remoteImages.length > 0 ? remoteImages : undefined,
          skillRefs && skillRefs.length > 0 ? skillRefs : undefined,
          contentRefs && contentRefs.length > 0 ? contentRefs : undefined,
        );
      },
    );
  }

  /**
   * 重新生成最后一条回复（删除尾部消息原位重跑）。requestSystem：只对
   * 重跑这一轮生效的请求级上下文（本地主机专用——经主进程追加进末条
   * user 消息尾部的回喂副本；远程主机的被控端通道没有这个参数，忽略）。
   * 重跑从库里的消息重建上下文，而调用方每轮注入的上下文（图 AI 指令与
   * 快照）不落库——不带的话那一轮里模型既没有规则也没有图
   */
  static async regenerate(
    sessionId: number,
    messageId?: number,
    requestSystem?: string,
  ): Promise<void> {
    const hint = requestSystem?.trim();
    return routeInvoke(
      {
        ch: "chat:regenerate",
        args: hint ? [sessionId, messageId, hint] : [sessionId, messageId],
      },
      (connId) => ServerApi.sessionRegenerate(sessionId, messageId, connId),
    );
  }

  /**
   * 编辑 user 消息并重发（更新内容、删除其后全部消息、重跑流）。
   * requestSystem 同 regenerate：重发那一轮的请求级上下文，由调用方再带一次
   */
  static async editAndResend(
    sessionId: number,
    messageId: number,
    content: string,
    requestSystem?: string,
  ): Promise<void> {
    const hint = requestSystem?.trim();
    return routeInvoke(
      {
        ch: "chat:editAndResend",
        args: hint
          ? [sessionId, messageId, content, hint]
          : [sessionId, messageId, content],
      },
      (connId) =>
        ServerApi.sessionEditResend(sessionId, messageId, content, connId),
    );
  }

  /**
   * 停止会话进行中的流
   */
  static async stop(sessionId: number): Promise<void> {
    return routeInvoke({ ch: "chat:stop", args: [sessionId] }, (connId) =>
      ServerApi.sessionAbort(sessionId, connId),
    );
  }

  /**
   * 中断恢复·手动继续（A2 批 Task 4）：resume 原流（checkpoint 重放）。
   * resumeTurn 远程化批 Task 3 主机路由化：本地 invoke 原通道参数逐字
   * （RESUME_THREAD_LOST 等早期失败 invoke 拒绝——ChatPane toast 兜底，
   * 本地语义零变化）；远程 ServerApi.sessionResumeTurn 202 受理，恢复轮
   * chunk 经 server:chunk:* 回传（send 同通道），早期失败走 session.error
   * 事件帧必达（code 原样保留）——消费端在 chat-stream 远程分支（本批
   * Task 4 接线：session.error 帧按 sessionId 过滤合成 error chunk，
   * use-chat-send 既有 error chunk 消费端零改动收口），不另开通道
   */
  static async resumeTurn(sessionId: number, turnKey: string): Promise<void> {
    return routeInvoke(
      { ch: "chat:resumeTurn", args: [sessionId, turnKey] },
      (connId) => ServerApi.sessionResumeTurn(sessionId, turnKey, connId),
    );
  }

  /** 上下文用量五类拆解（本地 ContextUsageBreakdown 与远程
   * SessionUsageBreakdown 同构；未配模型 null——UI 灰态） */
  static async usage(sessionId: number): Promise<SessionUsageBreakdown | null> {
    return routeInvoke({ ch: "chat:usage", args: [sessionId] }, (connId) =>
      ServerApi.sessionUsage(sessionId, connId),
    );
  }

  /**
   * 审批决议（P1：渲染层 → 主进程，resolve 挂起的 write 工具）；
   * HD-P2a 主机路由：本地 agent:approve 只收 toolCallId（sessionId
   * 不上行——参数逐字）；远程 approveSession 需 sessionId 定位会话；
   * rememberToolName（审批记住批）仅远程分支消费——远程态「允许并
   *  记住」单次上送（本地走 rememberTool IPC 两步，原语义不变）
   */
  static async approveToolCall(
    sessionId: number,
    toolCallId: string,
    approved: boolean,
    rememberToolName?: string,
    /** 参数级审批批：下拉「始终允许」前缀选项的 pattern（仅远程分支
     *  随 remember 上送；本地走 rememberTool IPC 两步带 pattern） */
    rememberPattern?: string,
  ): Promise<void> {
    return routeInvoke(
      { ch: "agent:approve", args: [toolCallId, approved] },
      (connId) =>
        // 无 remember 保持原四参形状（既有路由测试断言零扰动）
        rememberToolName != null
          ? ServerApi.approveSession(
              connId,
              sessionId,
              toolCallId,
              approved,
              rememberPattern != null
                ? { toolName: rememberToolName, pattern: rememberPattern }
                : { toolName: rememberToolName },
            )
          : ServerApi.approveSession(connId, sessionId, toolCallId, approved),
    );
  }

  /** 查询会话工具权限模式（P3）：default 询问 / full 放行；
   *  远程 sessionAccessMode get 合一端点（mode 缺省查询） */
  static async getPermission(sessionId: number): Promise<"default" | "full"> {
    return routeInvoke(
      { ch: "permission:get", args: [sessionId] },
      async (connId) =>
        (await ServerApi.sessionAccessMode(sessionId, undefined, connId)).mode,
    );
  }

  /**
   * 确认卡决议（切片 B 2026-10-29：confirm_form 工具挂起 → 渲染层
   * ConfirmFormCard 确认/取消）：本地 IPC agent:confirmRespond（sessionId
   * 键控协调器；远程主机路由化不在本切片范围——远程会话无 confirm_form
   * 注入，卡片不出现即无决议可回）
   */
  static async confirmFormRespond(
    sessionId: number,
    decision:
      | {
          action: "confirm";
          values: Record<string, string | number | boolean>;
        }
      | {
          action: "cancel";
        },
  ): Promise<boolean> {
    return invoke<boolean>("agent:confirmRespond", sessionId, decision);
  }

  /** /compact 会话压缩(v8):摘要走一次流式 send 后落 session；远程
   *  sessionCompact（A9 批：202 受理后台执行，完成后 session.updated
   *  事件驱动 app 级缓存失效刷新——受理即回即可） */
  static async compact(sessionId: number): Promise<void> {
    return routeInvoke({ ch: "chat:compact", args: [sessionId] }, (connId) =>
      ServerApi.sessionCompact(sessionId, connId),
    );
  }

  /** 设置会话工具权限模式（P3；主进程内存态，无会话校验）；
   *  远程 sessionAccessMode set 语义（被控端内存态） */
  static async setPermission(
    sessionId: number,
    mode: "default" | "full",
  ): Promise<void> {
    return routeInvoke(
      { ch: "permission:set", args: [sessionId, mode] },
      async (connId) => {
        await ServerApi.sessionAccessMode(sessionId, mode, connId);
      },
    );
  }

  /** 工作空间级工具记忆（P4，参照 Claude Code allowed-tools）：记住后免审；
   *  pattern（参数级审批批）可选——bash 命令前缀（`git *`）/ write·rm
   *  路径 glob（`src/**`），缺席 = 整工具记忆 */
  static async rememberTool(
    workspaceId: number,
    toolName: string,
    pattern?: string,
  ): Promise<void> {
    return invoke<void>(
      "permission:rememberTool",
      workspaceId,
      toolName,
      pattern,
    );
  }

  /** 已记忆工具清单（工作空间级） */
  static async listAllowedTools(workspaceId: number): Promise<string[]> {
    return invoke<string[]>("permission:listAllowedTools", workspaceId);
  }

  /** 撤销某工具的工作空间记忆 */
  static async forgetTool(
    workspaceId: number,
    toolName: string,
  ): Promise<void> {
    return invoke<void>("permission:forgetTool", workspaceId, toolName);
  }

  /** 新建任务落地页润色（一次性补全，不落库不建 session）；远程
   *  sessionPolish 同形透传——workspaceId 为远端空间 id（单 UI 远程态
   *  落地页列表值；修复前恒走本地通道：无同 id 空间即报错、自增 id
   *  撞号时用本地空间模型润色远端草稿——跨主机串数据） */
  static async polish(params: {
    workspaceId: number;
    text: string;
    style: PolishStyle;
  }): Promise<{ text: string }> {
    return routeInvoke({ ch: "chat:polish", args: [params] }, (connId) =>
      ServerApi.sessionPolish(params, connId),
    );
  }

  /** 会话转办交接摘要（批 12）：五段式 markdown，一次性补全不落库 */
  static async handoverSummary(sessionId: number): Promise<string> {
    return invoke<string>("chat:handoverSummary", sessionId);
  }

  /** dataUrl 图片另存为（聊天输出导出批）：主进程弹保存对话框（校验与
   *  默认名清洗见 media-export），用户取消返回 null。本地专属（无远程端点，
   *  截图/导出均针对本机窗口与文件） */
  static async saveImageFile(
    dataUrl: string,
    defaultName: string,
  ): Promise<string | null> {
    return invoke<string | null>("file:saveDataUrl", dataUrl, defaultName);
  }

  /** widget 图表区域截图（iframe getBoundingClientRect，DIP）→ PNG dataUrl */
  static async captureWidget(rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): Promise<string> {
    return invoke<string>("widget:capture", rect);
  }
}

/**
 * 订阅会话流式 chunk，返回卸载函数（HD-T3 主机路由：本地
 * chat:stream:<sessionId> / 远程 server:chunk:<connId>:<sessionId>，
 * 载荷同为 ChatStreamChunk 原样透传）
 */
export function onChatStream(
  sessionId: number,
  listener: (chunk: ChatStreamChunk) => void,
): () => void {
  return routeOnChatStream(sessionId, listener);
}
