/**
 * blocks → LangChain BaseMessage 历史回喂转换（主进程/无头端专用）。
 * 2026-12-02 自 blocks.ts 拆出（原同文件混纯解析与 LangChain 转换）——
 * 本模块依赖 @langchain/*，渲染层与 mobile 只消费 blocks.ts（纯解析），
 * 勿把本模块加入渲染进程/RN 依赖闭包。
 */
import {
  AIMessage,
  HumanMessage,
  ToolMessage,
  type BaseMessage,
} from "@langchain/core/messages";
import type { ImageBlock, MessageBlock } from "@tianshu/protocol";

/**
 * 图片读取器：imagePath（相对数据根）→ dataUrl；读不到返回 null
 * （由调用方注入实现——保持纯 Node 无 electron 依赖，测试可 stub）
 */
export type ImageDataUrlLoader = (imagePath: string) => Promise<string | null>;

/**
 * 技能全文读取器：name → SKILL.md 正文；读不到返回 null（由调用方注入
 * 实现——保持纯 Node，测试可 stub）。skill_ref 块组装侧展开：
 * `[引用技能 name]\n<全文>`（旧注入前缀口径逐字一致），多块/与正文间的
 * 分隔经 mergeTextPreamble join("\n") 合并（旧前缀注入的 "\n\n" 分隔差异
 * 为纯空白，模型语义等价）；读失败（null/抛错）降级行不阻断流
 */
export type SkillBodyLoader = (name: string) => Promise<string | null>;

/** 多模态图片 part（LangChain image_url 形态） */
type ImageUrlPart = { type: "image_url"; image_url: { url: string } };

/** 单条消息 content 的 part：文本或多模态图片 */
type ModelContentPart = { type: "text"; text: string } | ImageUrlPart;

/**
 * 图片+文本 part 归并为消息 content：纯文本时 join("\n") 归并字符串
 * （旧引擎单字符串形态），混有图片时保持 part 数组（多模态形态）。
 * flush 与 tool_call 分支共用，行为必须一致（终审 M-3 去重）
 */
function mergeTextPreamble(
  imageParts: ImageUrlPart[],
  parts: ModelContentPart[],
): string | ModelContentPart[] {
  const merged = [...imageParts, ...parts];
  const onlyText = merged.every((part) => part.type === "text");
  return onlyText
    ? merged.map((part) => (part as { text: string }).text).join("\n")
    : merged;
}

/**
 * 历史回喂转换（P1）：blocks → LangChain BaseMessage 序列（T3-3 换引擎）。
 * - text 块归并为字符串 content（纯文本时；thinking/usage 不回喂）
 * - image 块（多模态输入）经 loadImage 读盘转 image_url content block
 *   （LangChain 标准多模态形态），且**前置于文本**（Qwen-VL 系列惯例：
 *   视觉输入在指令前，小模型遵循更稳）；loader 缺席或读不到（文件被删）
 *   降级占位文本；assistant 消息不支持图片 block 同降级
 *   （T2 未测家 ollama/gemini 按标准形态传不短路，spec §6 实测记录）
 * - tool_call 块 → AIMessage.tool_calls + 紧随一条 ToolMessage 携带
 *   tool-result（续聊时模型可见自己上轮工具使用）
 * 读盘引入 async（依赖注入保持纯函数可测性），供 chat.service 与单测使用。
 */
export async function blocksToModelMessages(
  blocks: MessageBlock[],
  role: "user" | "assistant" = "assistant",
  loadImage?: ImageDataUrlLoader,
  loadSkill?: SkillBodyLoader,
): Promise<BaseMessage[]> {
  const messages: BaseMessage[] = [];
  // 图片 part 单独累积，flush 时前置（多图保持相对序）
  let imageParts: ImageUrlPart[] = [];
  let parts: ModelContentPart[] = [];

  const flush = () => {
    if (imageParts.length === 0 && parts.length === 0) {
      return;
    }
    const content = mergeTextPreamble(imageParts, parts);
    messages.push(
      role === "user"
        ? new HumanMessage({ content })
        : new AIMessage({ content }),
    );
    imageParts = [];
    parts = [];
  };

  const imageFallbackText = (block: ImageBlock): string =>
    `[图片 ${block.name ?? block.imagePath} 已失效]`;

  for (const block of blocks) {
    if (block.type === "text") {
      parts.push({ type: "text", text: block.text });
    } else if (block.type === "skill_ref") {
      // 只在 user 侧展开（assistant 消息无技能引用，防御性降级同 image）
      const body =
        role === "user" && loadSkill
          ? await loadSkill(block.name).catch(() => null)
          : null;
      parts.push({
        type: "text",
        text:
          body != null
            ? `[引用技能 ${block.name}]\n${body}`
            : `[引用技能 ${block.name}]（内容读取失败）`,
      });
    } else if (block.type === "file_ref") {
      // 内容随块落库（发送侧授权读取的结果）——组装侧直接展开旧注入
      // 前缀口径，零重读零 TOCTOU（与 skill_ref 的 loader 范式差异：
      // 文件读取有授权门时序且内容发送时已在手，重读无收益有风险）
      parts.push({
        type: "text",
        text: `[引用文件 ${block.path}]\n${block.content}`,
      });
    } else if (block.type === "image") {
      const dataUrl =
        role === "user" && loadImage ? await loadImage(block.imagePath) : null;
      if (dataUrl) {
        imageParts.push({ type: "image_url", image_url: { url: dataUrl } });
      } else {
        parts.push({ type: "text", text: imageFallbackText(block) });
      }
    } else if (block.type === "tool_call") {
      // tool_call 终结当前 assistant 消息（前导文本并入同条消息，
      // 对齐旧引擎 preamble+call 单消息形态），随后单独回喂 tool-result
      const preamble = mergeTextPreamble(imageParts, parts);
      messages.push(
        new AIMessage({
          content: preamble,
          tool_calls: [
            {
              id: block.toolCallId,
              name: block.toolName,
              args: block.args,
              type: "tool_call",
            },
          ],
        }),
      );
      imageParts = [];
      parts = [];
      messages.push(
        new ToolMessage({
          tool_call_id: block.toolCallId,
          name: block.toolName,
          content: typeof block.output === "string" ? block.output : "",
        }),
      );
    }
  }
  flush();
  return messages;
}
