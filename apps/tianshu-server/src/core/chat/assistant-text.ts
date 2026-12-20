/**
 * assistant blocks JSON → 纯文本（text 块拼接；解析失败返回空串——mirror
 * chat.service extractAssistantText 无头版）。compact 摘要回填与 hook 门面的
 * Stop / SessionEnd 载荷（last_assistant_message）共用（HK 批 3 Task 3 自
 * chat-runner.service 模块私有函数抽出）。
 */
export function extractAssistantText(blocksJson: string): string {
  try {
    const blocks = JSON.parse(blocksJson) as Array<{
      type: string;
      text?: string;
    }>;
    return blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text ?? '')
      .join('\n');
  } catch {
    return '';
  }
}
