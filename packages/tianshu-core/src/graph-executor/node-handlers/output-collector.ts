/** 首尾保留收集器（并行汇合批 4）：stderr 这类「报错在末尾」的流，收满上限后
 *  不再整段丢弃后续内容——头部留一半，其余额度给滚动更新的末尾，中间省略
 *  多少记数；text() 给出的串连标注在内不超过 limit。没超限之前原样拼回 */

/** 省略标注「…（已省略 N 字符）…」给 N 留的长度（N 最多 10 位） */
export const TAIL_MARKER_RESERVE = 24;

export interface TailKeeper {
  push(chunk: string): void;
  text(): string;
}

/** 超限后的文本：头部 + 标注（省略了多少）+ 收窄后的尾部 */
function keptText(head: string, tail: string, seen: number): string {
  return `${head}…（已省略 ${seen - head.length - tail.length} 字符）…${tail}`;
}

export function createTailKeeper(limit: number): TailKeeper {
  const headLimit = Math.floor(limit / 2);
  // 尾部的滚动窗口放满「上限 − 头部」；真丢了内容时再收窄，给标注腾位置
  const tailLimit = Math.max(1, headLimit - TAIL_MARKER_RESERVE);
  let head = "";
  let tail = "";
  let seen = 0;
  return {
    push(chunk) {
      seen += chunk.length;
      const taken = Math.min(chunk.length, headLimit - head.length);
      head += chunk.slice(0, taken);
      tail = `${tail}${chunk.slice(taken)}`.slice(headLimit - limit);
    },
    text: () =>
      seen <= limit
        ? head + tail
        : keptText(head, tail.slice(-tailLimit), seen),
  };
}
