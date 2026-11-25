/**
 * graphRunNode 超长 IO 外置（C3-a，A3 批 Task 4，2026-11-25）：节点
 * input/output/errorOutput 超 NODE_IO_LIMIT（64KB）时不再裸截断——全量
 * 内容经 writeRunAsset port（宿主装配层实现）落盘 workflow-assets/
 * run-assets/{runId}/node-{nodeId}-{field}-r{round}.txt，行内存前
 * inlinePrefix（2048）字符 + 外置标注（N 为全量字符数，路径取 port 返回
 * 值）；port 缺席/返回 null/抛错一律降级现状 64KB 裸截断——外置失败绝不
 * 炸 run。
 *
 * C3-b（A3 批 Task 5）：文件名加轮次段 r{round}——环图重入同节点逐轮
 * 落新行，外置文件同样逐轮成一份不再互覆；首轮亦带 r1（命名统一，按
 * run 清理面简单）。
 *
 * 纯决策模块：落盘动作由 ctx.writeRunAsset 注入，本文件不触碰 fs
 * （core 保持宿主 import 零依赖）。nodeId 经 graph-schema 约束为
 * kebab-case（无路径分隔符），relPath 无越界面；字符计数与旧截断
 * 同口径（String.length，UTF-16 码元）。
 */

/** 行内截断上限（字节语义沿用原 slice 截断：UTF-16 码元计） */
export const NODE_IO_LIMIT = 64 * 1024;

/** 外置成功时行内保留前缀长度 */
export const OVERFLOW_INLINE_PREFIX = 2048;

/** 现状裸截断（外置降级路径；graphJsonSnapshot 恒用本形态——snapshot
 * 是图定义非节点产出，不外置，plan Task 4 Step 5 裁定） */
export const clipNodeIo = (text: string): string =>
  text.slice(0, NODE_IO_LIMIT);

/** 外置判定入参（writeRunAsset 形状同 GraphExecutorPorts 可选成员） */
export interface NodeOverflowContext {
  /** 节点详情行归属 run：null=单节点即席试跑无外置归属，降级截断 */
  runId: number | null;
  nodeId: string;
  /** 行字段名（input/output/errorOutput——外置文件名尾段） */
  field: string;
  /** 写入轮次（C3-b 环图重入）：外置文件名轮次段 r{round}——同节点
   * 逐轮各外置一份不互覆；首轮即 1 */
  round: number;
  /** 截断上限（缺省 NODE_IO_LIMIT；测试缝） */
  limit?: number;
  /** 外置成功行内保留前缀长度（缺省 2048；测试缝） */
  inlinePrefix?: number;
  /** 全量落盘 port（相对 workflowAssetsDir 的 relPath → 可展示路径；
   * null=不可写/失败） */
  writeRunAsset?: (relPath: string, content: string) => Promise<string | null>;
}

/** 外置文件相对路径（run-assets/{runId}/node-{nodeId}-{field}-r{round}.txt） */
export function overflowRelPath(ctx: {
  runId: number;
  nodeId: string;
  field: string;
  round: number;
}): string {
  return `run-assets/${ctx.runId}/node-${ctx.nodeId}-${ctx.field}-r${ctx.round}.txt`;
}

/**
 * 超长 IO 外置判定（async：外置写盘需 await；≤limit 快路径行为与旧
 * clipNodeIo 逐字节一致——slice(0, limit) 对短串为恒等）。
 */
export async function clipWithOverflow(
  value: string,
  ctx: NodeOverflowContext,
): Promise<{ text: string }> {
  const limit = ctx.limit ?? NODE_IO_LIMIT;
  if (value.length <= limit) {
    return { text: value };
  }
  // 即席试跑（runId=null）无外置归属 + port 缺席：降级现状裸截断
  if (ctx.runId === null || !ctx.writeRunAsset) {
    return { text: value.slice(0, limit) };
  }
  try {
    const absPath = await ctx.writeRunAsset(
      overflowRelPath({
        runId: ctx.runId,
        nodeId: ctx.nodeId,
        field: ctx.field,
        round: ctx.round,
      }),
      value,
    );
    if (!absPath) {
      return { text: value.slice(0, limit) };
    }
    const prefix = ctx.inlinePrefix ?? OVERFLOW_INLINE_PREFIX;
    return {
      text: `${value.slice(0, prefix)}\n…[已外置 ${value.length} 字符，完整内容: ${absPath}]`,
    };
  } catch {
    return { text: value.slice(0, limit) };
  }
}
