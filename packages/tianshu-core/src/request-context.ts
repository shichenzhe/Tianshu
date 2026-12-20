/**
 * 请求级隐藏上下文后移装配（B4 批 Task 3，前缀稳定改造）：图编排会话
 * 每轮经 requestContext 刷新编排指令与图快照，此前 mergeRequestSystem
 * 将其拼进 system——system 前缀字节每轮变化，Anthropic 前缀缓存每轮
 * miss。现注入最后一条 user 消息尾部文本块（形态对齐 time-context
 * withTimeBlock 先例——那边注头部、这边注尾部），system 与历史前缀
 * 字节恒定；后移 ≠ 丢失——快照文本仍在 messages 内可检索（模型可见
 * 性不变）。注入只改回喂副本，调用方 DB blocks/会话 UI 不受影响。
 * 注入文本原样携带（调用方内容自带「当前图快照」等标签，不再包一层
 * 头缀——与旧 system 段逐字一致，纯位置后移）。
 * requestContext 空（undefined/空白）或历史无 user 消息（空历史/纯
 * assistant）→ 原样返回同一引用（零行为变化路径）。
 * 纯函数（禁 import electron/fs）。
 */
import { parseBlocks, serializeBlocks } from "./blocks";

export function appendRequestContext(
  history: Array<{ role: "user" | "assistant"; blocks: string }>,
  requestContext: string | undefined,
): Array<{ role: "user" | "assistant"; blocks: string }> {
  if (!requestContext || requestContext.trim() === "") {
    return history;
  }
  // 倒序找最后一条 user 消息（findLastIndex 为 ES2023，lib 只到 ES2022，
  // time-context 同款倒序循环）
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === "user") {
      const next = history.slice();
      next[i] = {
        ...history[i],
        blocks: serializeBlocks([
          ...parseBlocks(history[i].blocks),
          { type: "text", text: requestContext },
        ]),
      };
      return next;
    }
  }
  return history;
}

/** 历史末尾追加一条合成 user 轮（回喂副本，不落库、UI 不显示）——HK 批 Stop
 *  续跑指令须置于刚落库的 assistant 回复之后（appendRequestContext 注的是最后
 *  一条 user 消息尾部，位置在本轮回复之前，裁定 R2）。空白文本原样返回同一引用 */
export function appendSyntheticUserTurn(
  history: Array<{ role: "user" | "assistant"; blocks: string }>,
  text: string,
): Array<{ role: "user" | "assistant"; blocks: string }> {
  if (!text || text.trim() === "") {
    return history;
  }
  return [
    ...history,
    { role: "user", blocks: serializeBlocks([{ type: "text", text }]) },
  ];
}

/** 请求级上下文拼接（HK 修复轮 H.1 去重；HK 批 3 Task 5 自桌面 chat.service 私有
 *  函数上收——桌面 sendRound / runTurn / probeSendCost 三处与服务端回合包装层
 *  同用）：过滤缺席段后以空行连接，全空 = undefined。纯函数 */
export function joinContextParts(
  ...parts: Array<string | undefined>
): string | undefined {
  return parts.filter(Boolean).join("\n\n") || undefined;
}
