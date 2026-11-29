import { createHash } from "node:crypto";

/**
 * 审批参数摘要（审批消费批 Task 1，设计决定 1）：成员审批决议跨中断传递
 * 的成员级稳定键三要素之一（sessionId+toolName+argsDigest）——落
 * approvalPending 行时由双端 ApprovalCoordinator.request 计算（摘要算入
 * 时机=落行时，非决议时），T2 查表/T3 端点按 (sessionId, toolName,
 * argsDigest) 匹配消费。
 *
 * 形态逐字 spec：sha256(toolName + "\n" + JSON.stringify(args)) 截 16 hex。
 * 确定性依据：同参同序恒同摘要（工具参数解析自同一模型 JSON，键序插入序
 * 稳定；checkpoint 重放/续跑源同一 JSON）；异参异摘要（16 hex 64bit 指纹
 * 对审批参数空间碰撞可忽略）。
 *
 * 降级（确定性，不抛异常）：args undefined/null 归一 "null"（缺席参数与
 * 显式 null 同摘要）；循环引用等不可序列化参数落固定占位串——摘要函数
 * 总性优先，审批链不受异常打断。
 */
export function approvalArgsDigest(toolName: string, args: unknown): string {
  let serialized: string;
  try {
    serialized = JSON.stringify(args ?? null);
  } catch {
    serialized = '"<unserializable>"';
  }
  return createHash("sha256")
    .update(`${toolName}\n${serialized}`)
    .digest("hex")
    .slice(0, 16);
}
