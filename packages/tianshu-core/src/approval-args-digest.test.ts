/**
 * 审批消费批 Task 1：审批参数摘要单源函数（设计决定 1）。
 * 形态逐字 spec：sha256(toolName + "\n" + JSON.stringify(args)) 截 16 hex
 * ——成员审批决议跨中断传递的成员级稳定键三要素之一（sessionId+toolName+
 * argsDigest），T2/T3 查表匹配消费。确定性锚（同参恒同摘要/异参异摘要）
 * 与形态钉（16 hex）由本测试钉死。
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { approvalArgsDigest } from "./approval-args-digest";

/** 权威参考实现（spec 逐字，独立于被测实现计算） */
const specReference = (toolName: string, args: unknown): string =>
  createHash("sha256")
    .update(`${toolName}\n${JSON.stringify(args)}`)
    .digest("hex")
    .slice(0, 16);

describe("approvalArgsDigest（审批参数摘要单源）", () => {
  it("确定性锚：同 toolName+args 恒同摘要（且命中独立计算的硬编码锚）", () => {
    const first = approvalArgsDigest("bash", { command: "ls" });
    const second = approvalArgsDigest("bash", { command: "ls" });
    expect(first).toBe(second);
    expect(first).toBe("a3b28e181957b9ec");
    expect(first).toBe(specReference("bash", { command: "ls" }));
  });

  it("不同 args 不同摘要；不同 toolName 不同摘要", () => {
    expect(approvalArgsDigest("bash", { command: "ls" })).not.toBe(
      approvalArgsDigest("bash", { command: "ls -la" }),
    );
    expect(approvalArgsDigest("bash", { command: "ls" })).not.toBe(
      approvalArgsDigest("write", { command: "ls" }),
    );
  });

  it("形态钉：16 位小写 hex", () => {
    const digest = approvalArgsDigest("bash", { command: "ls" });
    expect(digest).toMatch(/^[0-9a-f]{16}$/);
  });

  it("args 键序敏感（同参同序恒同摘要——重放/checkpoint 源自同一 JSON）", () => {
    // JSON.stringify 键序 = 插入序：解析自同一模型 JSON 的参数恒同序恒同摘要
    expect(
      approvalArgsDigest("bash", JSON.parse('{"command":"ls","cwd":"/tmp"}')),
    ).toBe(specReference("bash", { command: "ls", cwd: "/tmp" }));
  });

  it("args undefined 归一 null（确定性降级，不抛异常）", () => {
    expect(approvalArgsDigest("write", undefined)).toBe(
      approvalArgsDigest("write", null),
    );
    expect(approvalArgsDigest("write", undefined)).toBe("31e927865754ae49");
  });

  it("不可序列化 args（循环引用）确定性降级，不抛异常", () => {
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    const first = approvalArgsDigest("bash", circular);
    const second = approvalArgsDigest("bash", circular);
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
  });
});
