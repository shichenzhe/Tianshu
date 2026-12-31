/**
 * 发送链路：invoke chat:send → 订阅 chat:stream → StreamBuffer 节流写 store
 * → finish/error 后 invalidate messages 并清空缓冲；error 附错误码映射的 i18n 提示
 * （带 quiet 的终态错误不弹——手动 /compact 摘要轮自己的那条由紧随其后的
 * notice 说明原因，过界之后本流抛错时补推的那条发起端另有 IPC 拒绝）；
 * notice（会话压缩加固批 1，CH5）按 code 出 toast 并失效 messages，不改流状态；
 * round-end（清欠批 4，ST6）只定稿当前气泡、不结束发送态——真终态才收尾
 */
import { useCallback, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import ChatApi, {
  onChatStream,
  type ChatModelParams,
  type ChatSendImage,
} from "../../api/chat.api";
import {
  hookPromptBlockedMessage,
  isStreamErrorToastSuppressed,
} from "../lib/error-message";
import { activeHost } from "@/domains/ai/host-routing/host.store";
import { memberStreamKey, useChatStore } from "../store/chat.store";
import { StreamBuffer } from "../store/stream-buffer";
import {
  appendOptimisticMessage,
  buildOptimisticUserMessage,
  clearPendingOptimistic,
  hasPendingOptimistic,
} from "../lib/optimistic-user-message";
import { showStreamNotice } from "../lib/stream-notice";

export function useChatSend(sessionId: number) {
  const queryClient = useQueryClient();
  const { t } = useTranslation(["chat"]);
  // 逐个选择器取 action（引用稳定），避免整库订阅导致每次 delta 重渲染
  const startStream = useChatStore((state) => state.startStream);
  const appendDelta = useChatStore((state) => state.appendDelta);
  const finishStream = useChatStore((state) => state.finishStream);
  const setStreamContent = useChatStore((state) => state.setStreamContent);
  const setRestoredApprovals = useChatStore(
    (state) => state.setRestoredApprovals,
  );
  const setResumableTurn = useChatStore((state) => state.setResumableTurn);
  const updateTool = useChatStore((state) => state.updateTool);
  const applyMemberUpdate = useChatStore((state) => state.applyMemberUpdate);
  const buffers = useRef({
    text: new StreamBuffer(),
    thinking: new StreamBuffer(),
    // 成员文本增量缓冲（A2 批 Task 2）：memberId#round 键各一，与主文本
    // 同 30ms 批量节奏；工具步骤行/done 即时应用（应用前先冲刷保序）
    members: new Map<string, StreamBuffer>(),
  });

  useEffect(() => {
    // 哨兵 id（<=0，文件窗惰建期 useFileSession 传 -1）：会话未建，
    // 不订阅不查状态；真实 id 换入后本 effect 重跑建立流订阅
    if (sessionId <= 0) return;
    // 流结束标记：迟到的 status 响应不得复活已结束的流状态（spec §4）
    let ended = false;
    // 恢复标记重拉（A2 批 Task 4）：主进程先清 thread 后推终态（时序裁定
    // ——无「终态已判、thread 未删」残留窗口），endStream 重拉即真实面
    const refreshResumableTurn = () => {
      void ChatApi.status(sessionId)
        .then((status) =>
          setResumableTurn(sessionId, status.resumableTurn ?? null),
        )
        .catch(() => {
          /* 会话已删等：无恢复标记 */
        });
    };
    // 消息失效（清欠批 4，ST6）：refetch 为真即重取（既有行为）；为假只标脏
    // ——本端有在途乐观用户消息（ST7）时，发送进行中的重取会把它抹掉（用户
    // 消息要等发送前自动压缩之后才落库），真终态收尾时再重取
    const invalidateMessages = (refetch: boolean) => {
      void queryClient.invalidateQueries({
        queryKey: ["messages", sessionId],
        ...(refetch ? {} : { refetchType: "none" as const }),
      });
    };
    // finish/error 公共收尾：尾部不足 30ms 的缓冲不补吐，invalidate 重取已含完整持久化内容
    const endStream = () => {
      ended = true;
      // ST7：先清在途乐观消息的登记再重取
      clearPendingOptimistic(sessionId);
      finishStream(sessionId);
      invalidateMessages(true);
      refreshResumableTurn();
    };
    // 过界（清欠批 4，ST6）：一次发送里的一轮到头、后面还有轮次（发送前自动
    // 压缩的摘要轮结算完 / Stop 续跑的非末轮返回）——非终态，只定稿当前气泡：
    // 重建三组缓冲（文本 / 思考 / 成员；StreamBuffer 没有计时器，旧缓冲的
    // 残留只会在下一次 push 时吐出；落库行里是完整内容），旧气泡定稿、
    // 随即开一个新空气泡——发送态保持（停止键在、发送不可用）；不置 ended、
    // 不重拉可恢复轮标记（那是收尾动作）
    const crossRoundEnd = (reason: "compaction" | "continuation") => {
      // 重建三组缓冲而不是 flush() 后沿用：flush 会把 lastFlush 打成当前时刻，
      // 下一轮首个增量若落在 30ms 内会被缓冲到下一次 push 才吐——新一轮的
      // 第一次 push 要立即吐（新缓冲的 lastFlush 从 0 起）
      buffers.current = {
        text: new StreamBuffer(),
        thinking: new StreamBuffer(),
        members: new Map<string, StreamBuffer>(),
      };
      finishStream(sessionId);
      startStream(sessionId);
      // 续跑过界时用户消息与这一轮的 assistant 行已落库，重取；压缩过界时
      // 用户消息尚未落库——本端有在途乐观用户消息就只标脏，否则（外部流 /
      // 发送那一刻没有消息缓存、没有乐观行可保护）照旧重取
      invalidateMessages(
        reason === "continuation" || !hasPendingOptimistic(sessionId),
      );
    };

    const off = onChatStream(sessionId, (chunk) => {
      // 主进程发起的流（A1 批 Task 5 review NF-1）：恢复审批决议的续跑流
      // （主进程 send 发起，本端仅贡献决议 invoke）与被控面发起的流不经
      // 本端 send——内容型 chunk 到达而本端无流态时补挂流态，否则实时
      // 气泡/进度行/审批横幅（渲染门均为 isStreaming）全不渲染（续跑中
      // 模型重发工具过门后横幅不可见 → 挂起至超时自动拒绝）。
      // 控制型 chunk（finish/error/title-updated）不触发（防孤儿流态）；
      // ended 复位——同一挂载内顺序多次外部流
      if (
        !useChatStore.getState().isStreaming[sessionId] &&
        (chunk.type === "text-delta" ||
          chunk.type === "reasoning-delta" ||
          chunk.type === "tool-update" ||
          chunk.type === "approval-request" ||
          chunk.type === "member-update")
      ) {
        ended = false;
        startStream(sessionId);
      }
      if (chunk.type === "text-delta") {
        const flushed = buffers.current.text.push(chunk.text);
        if (flushed) {
          appendDelta(sessionId, "text", flushed);
        }
      } else if (chunk.type === "reasoning-delta") {
        const flushed = buffers.current.thinking.push(chunk.text);
        if (flushed) {
          appendDelta(sessionId, "thinking", flushed);
        }
      } else if (chunk.type === "error") {
        endStream();
        // 主文案用错误码映射的 i18n 文案，原始 upstream 信息作详情；
        // HK：本地主机的 Hook 拦截由 send() 的 reject 链弹（前缀码文案，理由
        // 内插），此处不重复；远程主机 send 202 即受理、不因拦截拒绝——拦截
        // 只经这条 error chunk 到达，弹与本地 reject 链同款文案（裁定 R80）。
        // quiet（CH5 / ST4 b）：带 quiet 的终态错误——手动 /compact 摘要轮自己
        // 的、过界之后本流抛错时补推的、扣下 finish 后编排器异常逃逸的兜底
        // （生产不可达）——照常收尾流状态，但通用 toast 不弹：第一类由紧随
        // 其后的 notice 说明原因，第二类发起端另有 IPC 拒绝（只弹一次）
        if (
          chunk.errorCode === "HOOK_PROMPT_BLOCKED" &&
          activeHost().kind === "remote"
        ) {
          toast.error(hookPromptBlockedMessage(chunk.message));
        } else if (
          !chunk.quiet &&
          !isStreamErrorToastSuppressed(chunk.errorCode)
        ) {
          toast.error(t(`chat:errors.${chunk.errorCode ?? "UNKNOWN"}`), {
            description: chunk.message,
          });
        }
      } else if (chunk.type === "finish") {
        endStream();
      } else if (chunk.type === "round-end") {
        crossRoundEnd(chunk.reason);
      } else if (chunk.type === "notice") {
        // CH5：主进程提示——不改流状态；失败回滚后重取消息（那一轮的指令与
        // 残文行已删）。ST6：本端有在途乐观用户消息时只标脏——过界处没重取过，
        // 缓存里没有那些行
        invalidateMessages(!hasPendingOptimistic(sessionId));
        showStreamNotice(chunk, t);
      } else if (chunk.type === "title-updated") {
        // AI 起名完成 → 刷新侧边栏会话列表（spec §6）
        void queryClient.invalidateQueries({ queryKey: ["sessions"] });
      } else if (chunk.type === "tool-update") {
        // P1：工具流式状态进 store 缓冲（args/output 缺省由 updateTool 跳过合并）
        updateTool(sessionId, chunk.toolCallId, {
          toolName: chunk.toolName,
          args: chunk.args,
          state: chunk.state,
          output: chunk.output,
        });
      } else if (chunk.type === "approval-request") {
        // P1：审批请求仅补 argSummary，待渲染层弹审批 UI（后续任务接线）
        updateTool(sessionId, chunk.toolCallId, {
          toolName: chunk.toolName,
          argSummary: chunk.argSummary,
        });
      } else if (chunk.type === "member-update") {
        // A2 批 Task 2：成员流式增量按 memberId#round 路由落卡——文本
        // 走 30ms 批量（首推即吐，与主文本同节奏）；步骤行/done 即时
        // 应用，应用前先冲刷该成员缓冲文本（done 前保内容时序）
        const key = memberStreamKey(chunk.memberId, chunk.round);
        const buffer = buffers.current.members.get(key) ?? new StreamBuffer();
        buffers.current.members.set(key, buffer);
        if (chunk.phase === "text" && !chunk.done) {
          const flushed = buffer.push(chunk.text);
          if (flushed) {
            applyMemberUpdate(sessionId, { ...chunk, text: flushed });
          }
        } else {
          const flushed = buffer.flush();
          if (flushed) {
            // 冲刷以文本相位落卡（done/步骤信息随后一条 chunk 应用）
            applyMemberUpdate(sessionId, {
              ...chunk,
              phase: "text",
              text: flushed,
              done: false,
            });
          }
          applyMemberUpdate(sessionId, chunk);
        }
      }
    });
    // 切回会话：先订阅再查询，streaming 则以主进程快照恢复（spec §4）；
    // 响应迟到于流结束时忽略，避免复活已结束的流状态
    void ChatApi.status(sessionId)
      .then((status) => {
        // 重启恢复待审（A1 批 Task 5）：与流态无关，无条件覆写本地缓存
        setRestoredApprovals(sessionId, status.pendingApprovals ?? []);
        // 中断可恢复轮（A2 批 Task 4）：主进程判定单源（在飞轮/幽灵不透）
        setResumableTurn(sessionId, status.resumableTurn ?? null);
        if (!ended && status.streaming) {
          // FIFO 下快照已含未 flush 的缓冲增量，先清空缓冲避免重复渲染
          buffers.current.text.flush();
          buffers.current.thinking.flush();
          setStreamContent(sessionId, {
            text: status.text,
            thinking: status.thinking,
            // P1：主进程快照已含工具态，整体透传恢复 agent 进度
            tools: status.tools,
          });
        }
      })
      .catch(() => {
        /* 查询失败按非流式处理，不阻塞挂载 */
      });
    // 卸载/换绑时除了解绑监听，还要清流状态：否则流在无监听期间结束时，
    // isStreaming[sessionId] 永远为 true（发送按钮卡在「停止」且无法再发送）。
    // 若此时流仍在进行，主进程会照常持久化，重新进入会话时由 query 重取补齐。
    // 卸载后迟到的 status 响应同样不得复活流状态，置位结束标记
    return () => {
      ended = true;
      off();
      // 成员缓冲随流解绑清空（缓冲键不分会话，防换绑残留串卡）
      buffers.current.members.clear();
      finishStream(sessionId);
    };
  }, [
    sessionId,
    appendDelta,
    applyMemberUpdate,
    finishStream,
    setResumableTurn,
    setStreamContent,
    setRestoredApprovals,
    updateTool,
    queryClient,
    t,
  ]);

  const sending = useChatStore(
    (state) => state.isStreaming[sessionId] ?? false,
  );

  /** 单次请求参数覆盖（spec §4.2 第三优先级）；regenerate 不支持（沿用原请求参数）。
   *  三个发送回调引用须稳定（H4）：下游 ChatPane 的 useCallback 以它们为
   *  依赖，引用逐渲染变化会击穿 memo 的 MessageItem 列表 */
  const send = useCallback(
    async (
      content: string,
      modelId?: number,
      overrides?: ChatModelParams,
      images?: ChatSendImage[],
      skillRefs?: string[],
      contentRefs?: Array<{ path: string; content: string }>,
      systemContext?: string,
    ) => {
      startStream(sessionId);
      // 乐观插入：chat:send 要等整轮流结束才 resolve（后端 send 内
      // await streamAndPersist），若只依赖 finish 的 invalidate 重取，
      // 用户消息将从发送起缺失整轮、与 assistant 完整消息一起在流末
      // 才出现——发送瞬间本地写入负 id 占位；finish/error 的 invalidate
      // 拿回服务器真值替换（早期失败未落库时乐观消息即被清除）
      appendOptimisticMessage(
        queryClient,
        sessionId,
        buildOptimisticUserMessage(sessionId, content, skillRefs, contentRefs),
      );
      try {
        await ChatApi.send({
          sessionId,
          content,
          modelId,
          overrides,
          images,
          ...(skillRefs && skillRefs.length > 0 ? { skillRefs } : {}),
          ...(contentRefs && contentRefs.length > 0 ? { contentRefs } : {}),
          ...(systemContext ? { systemContext } : {}),
        });
      } catch (e) {
        // 早期失败（会话不存在/并发请求/未选模型）时用户消息可能已落库，失效重取
        // （ST7：先清在途乐观消息的登记——这次发送不会有终态 chunk 来清）
        clearPendingOptimistic(sessionId);
        finishStream(sessionId);
        void queryClient.invalidateQueries({
          queryKey: ["messages", sessionId],
        });
        throw e;
      }
    },
    [sessionId, startStream, finishStream, queryClient],
  );

  /** systemContext：重跑那一轮的请求级上下文（ChatPane 的 buildSystemContext）
   *  ——每轮注入的上下文不落库，重新生成要从库里的消息重建，得由调用方再带 */
  const regenerate = useCallback(
    async (messageId?: number, systemContext?: string) => {
      startStream(sessionId);
      try {
        await ChatApi.regenerate(sessionId, messageId, systemContext);
      } catch (e) {
        finishStream(sessionId);
        void queryClient.invalidateQueries({
          queryKey: ["messages", sessionId],
        });
        throw e;
      }
    },
    [sessionId, startStream, finishStream, queryClient],
  );

  /** 中断恢复·手动继续（A2 批 Task 4）：resume 原流（checkpoint 重放）——
   *  流态先行（外部流态补挂机制同 send：主进程 resume 的内容 chunk 到达时
   *  无流态也会自挂，见订阅侧注释），失败收尾重取+恢复标记重拉自愈 */
  const resumeTurn = useCallback(
    async (turnKey: string) => {
      startStream(sessionId);
      try {
        await ChatApi.resumeTurn(sessionId, turnKey);
      } catch (e) {
        finishStream(sessionId);
        void queryClient.invalidateQueries({
          queryKey: ["messages", sessionId],
        });
        throw e;
      }
    },
    [sessionId, startStream, finishStream, queryClient],
  );

  /** 编辑 user 消息并重发（与 regenerate 同模式：流式状态先行，失败收尾重取；
   *  systemContext 同上——重发那一轮的请求级上下文） */
  const editResend = useCallback(
    async (messageId: number, content: string, systemContext?: string) => {
      startStream(sessionId);
      try {
        await ChatApi.editAndResend(
          sessionId,
          messageId,
          content,
          systemContext,
        );
      } catch (e) {
        finishStream(sessionId);
        void queryClient.invalidateQueries({
          queryKey: ["messages", sessionId],
        });
        throw e;
      }
    },
    [sessionId, startStream, finishStream, queryClient],
  );

  return {
    sending,
    send,
    regenerate,
    editResend,
    resumeTurn,
    stop: useCallback(() => ChatApi.stop(sessionId), [sessionId]),
  };
}
