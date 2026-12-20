/**
 * hook 事件登记表 + 载荷构建单测（HK 批，spec §5.1 / §5.4）：登记表是事件
 * 的唯一声明处——十二事件在册、matcher / 阻断 / 生效字段 / 退出码语义逐一
 * 钉死；载荷字段顺序与截断口径同钉。
 */
import { describe, expect, it } from "vitest";
import {
  HOOK_EVENT_NAMES,
  HOOK_EVENTS,
  HOOK_PAYLOAD_FIELD_LIMIT,
  buildHookPayload,
  hookEventMeta,
  truncateHookField,
  type HookEventName,
} from "./events";

const NAMES: HookEventName[] = [
  "PreToolUse",
  "PostToolUse",
  "PostToolUseFailure",
  "PermissionRequest",
  "UserPromptSubmit",
  "Notification",
  "Stop",
  "SubagentStart",
  "SubagentStop",
  "PreCompact",
  "SessionStart",
  "SessionEnd",
];

describe("hook 事件登记表", () => {
  it("十二事件逐一在册、名字互不重复", () => {
    expect([...HOOK_EVENT_NAMES].sort()).toEqual([...NAMES].sort());
    expect(new Set(HOOK_EVENT_NAMES).size).toBe(12);
  });

  it("matcher 事件恰为工具四件；其余事件 matcher 无效", () => {
    const matcherEvents = HOOK_EVENTS.filter((meta) => meta.matcher).map(
      (meta) => meta.name,
    );
    expect(matcherEvents.sort()).toEqual(
      [
        "PermissionRequest",
        "PostToolUse",
        "PostToolUseFailure",
        "PreToolUse",
      ].sort(),
    );
  });

  it("可阻断事件 = 工具三件 + 提示 + Stop；SessionEnd 缺省超时 5 秒、其余 60 秒", () => {
    const blocking = HOOK_EVENTS.filter((meta) => meta.blocking).map(
      (meta) => meta.name,
    );
    expect(blocking.sort()).toEqual(
      [
        "PermissionRequest",
        "PostToolUse",
        "PreToolUse",
        "Stop",
        "UserPromptSubmit",
      ].sort(),
    );
    expect(hookEventMeta("SessionEnd")?.defaultTimeoutMs).toBe(5_000);
    expect(hookEventMeta("PreToolUse")?.defaultTimeoutMs).toBe(60_000);
  });

  it("退出码 2 语义：PermissionRequest 不当决议；Stop 两件可缺脚本降级；上下文事件两件", () => {
    expect(hookEventMeta("PermissionRequest")?.exit2Blocks).toBe(false);
    expect(hookEventMeta("PreToolUse")?.exit2Blocks).toBe(true);
    expect(
      HOOK_EVENTS.filter((meta) => meta.stopLike)
        .map((meta) => meta.name)
        .sort(),
    ).toEqual(["Stop", "SubagentStop"]);
    expect(
      HOOK_EVENTS.filter((meta) => meta.plainStdoutAsContext)
        .map((meta) => meta.name)
        .sort(),
    ).toEqual(["SessionStart", "UserPromptSubmit"]);
  });

  it("生效字段：permissionDecision / updatedInput 为 PreToolUse 独占；continue 仅工具两件", () => {
    expect(hookEventMeta("PreToolUse")?.outputs).toEqual([
      "permissionDecision",
      "updatedInput",
      "additionalContext",
      "continue",
      "systemMessage",
    ]);
    for (const meta of HOOK_EVENTS) {
      const has = (field: string) => meta.outputs.includes(field as never);
      if (meta.name !== "PreToolUse") {
        expect(has("permissionDecision")).toBe(false);
        expect(has("updatedInput")).toBe(false);
      }
      expect(has("continue")).toBe(
        meta.name === "PreToolUse" || meta.name === "PostToolUse",
      );
    }
    expect(hookEventMeta("nope")).toBeUndefined();
  });
});

describe("buildHookPayload", () => {
  it("公共字段在前、事件专属字段居中、成员标识殿后；transcript_path 缺席时不出现", () => {
    const payload = buildHookPayload(
      {
        session_id: "12",
        cwd: "/w",
        permission_mode: "default",
        hook_event_name: "PostToolUse",
        agent_id: "reviewer",
        agent_type: "reviewer",
      },
      { tool_name: "write", tool_input: { path: "a" } },
    );
    expect(Object.keys(payload)).toEqual([
      "session_id",
      "cwd",
      "permission_mode",
      "hook_event_name",
      "tool_name",
      "tool_input",
      "agent_id",
      "agent_type",
    ]);
    expect(
      Object.keys(
        buildHookPayload(
          {
            session_id: "1",
            transcript_path: "/t/1.jsonl",
            cwd: "/w",
            permission_mode: "full",
            hook_event_name: "Stop",
          },
          { stop_hook_active: false, absent: undefined },
        ),
      ),
    ).toEqual([
      "session_id",
      "transcript_path",
      "cwd",
      "permission_mode",
      "hook_event_name",
      "stop_hook_active",
    ]);
  });

  it("超限字符串带标记截断；超限对象降为 _truncated 预览；未超限原样", () => {
    const long = "x".repeat(HOOK_PAYLOAD_FIELD_LIMIT + 10);
    const cut = truncateHookField(long) as string;
    expect(cut.startsWith("x".repeat(HOOK_PAYLOAD_FIELD_LIMIT))).toBe(true);
    expect(cut).toContain("truncated 10 chars");
    const big = truncateHookField({ blob: long });
    expect(big).toMatchObject({ _truncated: true });
    expect(truncateHookField({ a: 1 })).toEqual({ a: 1 });
    expect(truncateHookField(42)).toBe(42);
  });
});
