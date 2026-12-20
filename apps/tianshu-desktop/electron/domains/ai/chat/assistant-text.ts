/** assistant blocks JSON → 纯文本（text 块拼接；解析失败返回空串）——压缩摘要
 *  回填与 hook Stop 载荷（last_assistant_message）共用 */
export function extractAssistantText(blocksJson: string): string {
  try {
    const blocks = JSON.parse(blocksJson) as Array<{
      type: string;
      text?: string;
    }>;
    return blocks
      .filter((block) => block.type === "text")
      .map((block) => block.text ?? "")
      .join("\n");
  } catch {
    return "";
  }
}
