/**
 * len/2 退化估算（1 token ≈ 2 字符 P0 近似，中文场景够用）。B4 批
 * Task 2 从 history-truncate.ts 拆出单源：history-truncate（换用面
 * re-export 保持老 import 链）与 token-count（回退口径）双侧消费——
 * 两模块互需对方时经由本叶模块，闭包自洽不引环。
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 2);
}
