/**
 * hook 输出解析 + 决议合并单测（HK 批，spec §5.5 / §5.6）：退出码 × JSON ×
 * 纯文本矩阵、无效输出、缺脚本降级（R5）、生效字段、决议阶梯 deny > ask >
 * block > allow > approve、continue 任一 false、updatedInput 后者覆盖（R8）、
 * 上下文按序拼接与上限（R6）。
 */
import { describe, expect, it } from "vitest";
import { HOOK_LABEL_MAX_CHARS, type HookDefinition } from "./config";
import {
  EMPTY_HOOK_DECISION,
  HOOK_CONTEXT_MAX_CHARS,
  HOOK_REASON_MAX_CHARS,
  HOOK_SYSTEM_MESSAGE_MAX_CHARS,
  joinHookContributions,
  mergeHookResults,
  parseHookResult,
  type HookDecisionKind,
  type HookEventName,
  type HookExecResult,
  type HookResult,
} from "./output";

const def = (over: Partial<HookDefinition> = {}): HookDefinition => ({
  event: "PreToolUse",
  matcher: null,
  type: "command",
  target: "x.sh",
  rawTarget: "x.sh",
  headers: null,
  timeoutMs: 60_000,
  async: false,
  description: null,
  scope: "user",
  configPath: "/u/settings.json",
  cwd: "/w",
  slot: "s",
  fingerprint: "fp",
  ...over,
});

function run(
  event: HookEventName,
  stdout = "",
  over: Partial<HookExecResult> = {},
  defOver: Partial<HookDefinition> = {},
): HookResult {
  return parseHookResult(event, {
    def: def({ event, ...defOver }),
    outcome: "success",
    exitCode: 0,
    stdout,
    stderr: "",
    durationMs: 5,
    ...over,
  });
}

const specific = (
  hookEventName: HookEventName,
  fields: Record<string, unknown> = {},
): string =>
  JSON.stringify({ hookSpecificOutput: { hookEventName, ...fields } });

describe("parseHookResult：出口 × 输出矩阵", () => {
  it("PreToolUse 结构化拒绝：permissionDecision + 理由，outcome=success", () => {
    const result = run(
      "PreToolUse",
      specific("PreToolUse", {
        permissionDecision: "deny",
        permissionDecisionReason: "禁止写盘",
      }),
    );
    expect(result).toMatchObject({
      outcome: "success",
      decision: "deny",
      reason: "禁止写盘",
    });
  });

  it("退出码 2：PreToolUse → deny（理由取 stderr）；stdout 里的 JSON 不当输出解析", () => {
    const result = run(
      "PreToolUse",
      specific("PreToolUse", { permissionDecision: "allow" }),
      {
        outcome: "blocked",
        exitCode: 2,
        stderr: "policy says no",
      },
    );
    expect(result).toMatchObject({
      outcome: "blocked",
      exitCode: 2,
      decision: "deny",
      reason: "policy says no",
    });
  });

  it("非阻断出口不带决议：exit 9 → error；timeout；aborted；输出预览取 stderr", () => {
    const errored = run("PreToolUse", "", {
      outcome: "error",
      exitCode: 9,
      stderr: "boom",
    });
    expect(errored).toMatchObject({ outcome: "error", output: "boom" });
    expect(errored.decision).toBeUndefined();
    const timedOut = run("PreToolUse", "", {
      outcome: "timeout",
      exitCode: null,
    });
    expect(timedOut).toMatchObject({ outcome: "timeout" });
    expect(timedOut.decision).toBeUndefined();
    expect(
      run("PreToolUse", "", { outcome: "aborted", exitCode: null }),
    ).toMatchObject({ outcome: "aborted" });
  });

  it("无效输出一律 invalidOutput：hookEventName 缺席 / 不符、非对象、枚举越界、类型不符、坏 JSON", () => {
    const invalid = [
      JSON.stringify({ hookSpecificOutput: { permissionDecision: "deny" } }),
      specific("Stop", { permissionDecision: "deny" }),
      specific("PreToolUse", { permissionDecision: "maybe" }),
      specific("PreToolUse", {
        permissionDecision: "allow",
        permissionDecisionReason: 42,
      }),
      specific("PreToolUse", { updatedInput: "not-an-object" }),
      JSON.stringify({
        continue: "no",
        hookSpecificOutput: { hookEventName: "PreToolUse" },
      }),
      JSON.stringify({ hookSpecificOutput: [] }),
      "{ not json }",
    ];
    for (const stdout of invalid) {
      expect(run("PreToolUse", stdout).outcome, stdout).toBe("invalidOutput");
    }
  });

  it("PermissionRequest：退出码 2 不当决议（降 error）；JSON approve / block 生效；approve 在别的事件不生效", () => {
    const blocked = run("PermissionRequest", "", {
      outcome: "blocked",
      exitCode: 2,
      stderr: "nope",
    });
    expect(blocked).toMatchObject({ outcome: "error" });
    expect(blocked.decision).toBeUndefined();
    expect(
      run(
        "PermissionRequest",
        JSON.stringify({ decision: "approve", reason: "auto" }),
      ),
    ).toMatchObject({ decision: "approve", reason: "auto" });
    expect(
      run(
        "PermissionRequest",
        JSON.stringify({ decision: "block", reason: " risky " }),
      ),
    ).toMatchObject({ decision: "block", reason: " risky " });
    const onStop = run("Stop", JSON.stringify({ decision: "approve" }));
    expect(onStop.decision).toBeUndefined();
    expect(onStop.ignoredFields).toEqual(["decision"]);
  });

  it("Stop：缺脚本的退出码 2 降非阻断错误（R5）；其余退出码 2 = block；JSON block / additionalContext 生效", () => {
    const missing = run("Stop", "", {
      outcome: "blocked",
      exitCode: 2,
      stderr: "/bin/sh: x.sh: No such file or directory",
    });
    expect(missing).toMatchObject({ outcome: "error" });
    expect(missing.decision).toBeUndefined();
    expect(
      run("Stop", "", {
        outcome: "blocked",
        exitCode: 2,
        stderr: " unfinished ",
      }),
    ).toMatchObject({
      outcome: "blocked",
      decision: "block",
      reason: "unfinished",
    });
    expect(
      run(
        "Stop",
        JSON.stringify({ decision: "block", reason: "还有测试没跑" }),
      ),
    ).toMatchObject({ decision: "block", reason: "还有测试没跑" });
    expect(
      run("Stop", specific("Stop", { additionalContext: "补充说明" })).parsed
        .additionalContext,
    ).toBe("补充说明");
  });

  it("纯文本 stdout：SessionStart / UserPromptSubmit 当上下文，其余事件仅记录；数组与带尾随文本的 JSON 按纯文本（R7）", () => {
    expect(
      run("SessionStart", "  项目约定：用 pnpm  \n").parsed.additionalContext,
    ).toBe("项目约定：用 pnpm");
    expect(run("UserPromptSubmit", "ctx").parsed.additionalContext).toBe("ctx");
    expect(run("Stop", "plain").parsed.additionalContext).toBeUndefined();
    expect(run("SessionStart", '[{"a":1}]').parsed.additionalContext).toBe(
      '[{"a":1}]',
    );
    expect(run("SessionStart", '{"a":1} trailing').outcome).toBe("success");
    expect(
      run("SessionStart", '{"a":1} trailing').parsed.additionalContext,
    ).toBe('{"a":1} trailing');
  });

  it("不生效字段记入 ignoredFields：未知顶层键、suppressOutput、事件不认的字段", () => {
    const result = run(
      "PreToolUse",
      JSON.stringify({
        continue: false,
        stopReason: "停",
        suppressOutput: true,
        decision: "block",
        foo: 1,
        hookSpecificOutput: { hookEventName: "PreToolUse", bar: 2 },
      }),
    );
    expect(result.parsed).toMatchObject({
      continueRun: false,
      stopReason: "停",
    });
    expect(result.ignoredFields).toEqual([
      "suppressOutput",
      "foo",
      "hookSpecificOutput.bar",
      "decision",
    ]);
  });

  it("updatedInput 必须是对象：在场即 present", () => {
    const result = run(
      "PreToolUse",
      specific("PreToolUse", { updatedInput: { path: "b" } }),
    );
    expect(result.parsed.updatedInput).toEqual({
      present: true,
      value: { path: "b" },
    });
    expect(
      run("PreToolUse", specific("PreToolUse")).parsed.updatedInput.present,
    ).toBe(false);
  });

  it("回喂文本上限（R34）：阻断理由 / 结构化 reason / permissionDecisionReason / stopReason 截 2000", () => {
    const blocked = run("PreToolUse", "", {
      outcome: "blocked",
      exitCode: 2,
      stderr: "x".repeat(5000),
    });
    expect(blocked.reason).toContain("truncated");
    expect(blocked.reason?.length ?? 0).toBeLessThanOrEqual(
      HOOK_REASON_MAX_CHARS + 50,
    );
    const structured = run(
      "PermissionRequest",
      JSON.stringify({ decision: "block", reason: "y".repeat(5000) }),
    );
    expect(structured.reason).toContain("truncated");
    expect(structured.reason?.length ?? 0).toBeLessThanOrEqual(
      HOOK_REASON_MAX_CHARS + 50,
    );
    const perm = run(
      "PreToolUse",
      specific("PreToolUse", {
        permissionDecision: "deny",
        permissionDecisionReason: "z".repeat(5000),
      }),
    );
    expect(perm.reason).toContain("truncated");
    const stopped = run(
      "PostToolUse",
      JSON.stringify({ continue: false, stopReason: "s".repeat(5000) }),
      {},
      { event: "PostToolUse" },
    );
    expect(stopped.parsed.stopReason).toContain("truncated");
  });

  it("失败结果共享常量冻结：parsed / updatedInput / EMPTY_HOOK_DECISION 深冻结不可原地改", () => {
    expect(Object.isFrozen(EMPTY_HOOK_DECISION)).toBe(true);
    expect(Object.isFrozen(EMPTY_HOOK_DECISION.context)).toBe(true);
    expect(Object.isFrozen(EMPTY_HOOK_DECISION.systemMessages)).toBe(true);
    expect(Object.isFrozen(EMPTY_HOOK_DECISION.errors)).toBe(true);
    const result = run("PreToolUse", "");
    expect(Object.isFrozen(result.parsed)).toBe(true);
    expect(Object.isFrozen(result.parsed.updatedInput)).toBe(true);
    expect(() => {
      (result.parsed as { continueRun: boolean }).continueRun = false;
    }).toThrow();
  });

  it("systemMessage 截 500：toast 用户面通道，1 MB 缓冲不直达界面", () => {
    const result = run(
      "PreToolUse",
      JSON.stringify({ systemMessage: "m".repeat(1000) }),
    );
    expect(result.parsed.systemMessage).toContain("truncated");
    expect(result.parsed.systemMessage?.length ?? 0).toBeLessThanOrEqual(
      HOOK_SYSTEM_MESSAGE_MAX_CHARS + 50,
    );
  });

  it("未知 outcome 兜底为 error：不落入成功路径、无决议", () => {
    const weird = run("PreToolUse", '{"decision":"deny","reason":"x"}', {
      outcome: "weird" as never,
      exitCode: 0,
    });
    expect(weird.outcome).toBe("error");
    expect(weird.decision).toBeUndefined();
  });

  it("孤立 / 事件不认的字段记入 ignored：stopReason、reason、permissionDecisionReason", () => {
    expect(
      run("Stop", JSON.stringify({ stopReason: "为何" })).ignoredFields,
    ).toEqual(["stopReason"]);
    expect(
      run("PreToolUse", JSON.stringify({ reason: "没人陪我" })).ignoredFields,
    ).toEqual(["reason"]);
    expect(
      run(
        "PreToolUse",
        specific("PreToolUse", { permissionDecisionReason: "孤理由" }),
      ).ignoredFields,
    ).toEqual(["hookSpecificOutput.permissionDecisionReason"]);
  });

  it("失败出口不读 stdout：超时 / 中止即使 stdout 带合法 allow JSON 也无决议、无 updatedInput", () => {
    for (const outcome of ["timeout", "aborted"] as const) {
      const result = run(
        "PreToolUse",
        specific("PreToolUse", {
          permissionDecision: "allow",
          updatedInput: { a: 1 },
        }),
        { outcome, exitCode: null },
      );
      expect(result.outcome).toBe(outcome);
      expect(result.decision).toBeUndefined();
      expect(result.parsed.updatedInput.present).toBe(false);
    }
  });

  it("stderr 空时阻断理由取 stdout；UserPromptSubmit 退出码 2 = block", () => {
    expect(
      run("Stop", "stdout 理由", { outcome: "blocked", exitCode: 2 }),
    ).toMatchObject({
      outcome: "blocked",
      decision: "block",
      reason: "stdout 理由",
    });
    expect(
      run("UserPromptSubmit", "", {
        outcome: "blocked",
        exitCode: 2,
        stderr: "改天",
      }),
    ).toMatchObject({ decision: "block", reason: "改天" });
  });

  it("additionalContext 非字符串 / decision 枚举越界 → invalidOutput", () => {
    expect(
      run("PreToolUse", specific("PreToolUse", { additionalContext: 42 }))
        .outcome,
    ).toBe("invalidOutput");
    expect(
      run("PermissionRequest", JSON.stringify({ decision: "deny" })).outcome,
    ).toBe("invalidOutput");
  });
});

describe("mergeHookResults", () => {
  const decided = (
    decision: HookDecisionKind,
    reason: string,
    over: Partial<ParsedHookFieldsLike> = {},
  ): HookResult => ({
    ...run(
      "PreToolUse",
      specific("PreToolUse", { permissionDecision: "allow" }),
    ),
    decision,
    reason,
    parsed: { ...run("PreToolUse").parsed, ...over },
  });
  type ParsedHookFieldsLike = HookResult["parsed"];

  it("决议阶梯 deny > ask > block > allow > approve：任一 deny 即拒绝，理由取胜出档位", () => {
    const merged = mergeHookResults([
      decided("allow", "ok"),
      decided("deny", "A 禁止"),
      decided("ask", "问一下"),
      decided("deny", "B 禁止"),
    ]);
    expect(merged.decision).toBe("deny");
    expect(merged.reason).toBe("A 禁止\nB 禁止");
    expect(
      mergeHookResults([decided("approve", "x"), decided("block", "y")])
        .decision,
    ).toBe("block");
    expect(
      mergeHookResults([decided("allow", "x"), decided("approve", "y")])
        .decision,
    ).toBe("allow");
  });

  it("continue 任一 false 即终止：stopReason 取 stopReason，缺则取 reason", () => {
    const merged = mergeHookResults([
      decided("allow", "ok"),
      run(
        "PostToolUse",
        JSON.stringify({ continue: false, stopReason: "预算用尽" }),
        { exitCode: 0 },
        { event: "PostToolUse" },
      ),
      run(
        "PostToolUse",
        JSON.stringify({
          continue: false,
          decision: "block",
          reason: "测试失败",
        }),
        { exitCode: 0 },
        { event: "PostToolUse" },
      ),
    ]);
    expect(merged.continueRun).toBe(false);
    expect(merged.stopReason).toBe("预算用尽\n测试失败");
    expect(mergeHookResults([])).toEqual(EMPTY_HOOK_DECISION);
  });

  it("updatedInput 按序后者整体覆盖（R8）；上下文按序带来源标签（标签取命令 / URL——R70）；systemMessage 全收", () => {
    const merged = mergeHookResults([
      run(
        "PreToolUse",
        specific("PreToolUse", {
          updatedInput: { a: 1, b: 2 },
          additionalContext: "甲",
        }),
        {},
        { description: "规则甲", target: "rule-a.sh" },
      ),
      run("PreToolUse", JSON.stringify({ systemMessage: "注意" }) + "", {
        exitCode: 0,
      }),
      run(
        "PreToolUse",
        specific("PreToolUse", {
          updatedInput: { c: 3 },
          additionalContext: "乙",
        }),
        { exitCode: 0 },
        // 标签取进指纹的展开后 target（不是未展开的 rawTarget——R70）
        { target: "hook-b.sh", rawTarget: "${TIANSHU_PROJECT_DIR}/hook-b.sh" },
      ),
    ]);
    expect(merged.updatedInput).toEqual({ present: true, value: { c: 3 } });
    expect(merged.context).toEqual([
      { label: "rule-a.sh", text: "甲" },
      { label: "hook-b.sh", text: "乙" },
    ]);
    expect(merged.systemMessages).toEqual(["注意"]);
  });

  it("合并后的 reason 同样截回喂上限（R34）", () => {
    const merged = mergeHookResults([
      decided("deny", "a".repeat(1500)),
      decided("deny", "b".repeat(1500)),
    ]);
    expect(merged.reason).toContain("truncated");
    expect(merged.reason?.length ?? 0).toBeLessThanOrEqual(
      HOOK_REASON_MAX_CHARS + 50,
    );
  });

  it("合并后的 stopReason 同样截回喂上限（denied 文案回喂通道）", () => {
    const merged = mergeHookResults([
      run(
        "PostToolUse",
        JSON.stringify({ continue: false, stopReason: "a".repeat(1500) }),
        {},
        { event: "PostToolUse" },
      ),
      run(
        "PostToolUse",
        JSON.stringify({ continue: false, stopReason: "b".repeat(1500) }),
        {},
        { event: "PostToolUse" },
      ),
    ]);
    expect(merged.stopReason).toContain("truncated");
    expect(merged.stopReason?.length ?? 0).toBeLessThanOrEqual(
      HOOK_REASON_MAX_CHARS + 50,
    );
  });

  it("非阻断出口进 errors（标签 + outcome + 原始预览）；有决议的 blocked 不进 errors", () => {
    const merged = mergeHookResults([
      run(
        "PreToolUse",
        "",
        { outcome: "timeout", exitCode: null },
        { description: "慢脚本" },
      ),
      run("PreToolUse", "{bad}", { exitCode: 0 }, { description: "坏输出" }),
      run(
        "PreToolUse",
        "",
        { outcome: "error", exitCode: 1, stderr: "boom" },
        { description: "炸脚本" },
      ),
      run(
        "PreToolUse",
        "",
        { outcome: "blocked", exitCode: 2, stderr: "拒" },
        { description: "拦截" },
      ),
    ]);
    expect(merged.decision).toBe("deny");
    expect(merged.errors).toEqual([
      { label: "慢脚本", text: "", outcome: "timeout" },
      { label: "坏输出", text: "{bad}", outcome: "invalidOutput" },
      { label: "炸脚本", text: "boom", outcome: "error" },
    ]);
  });

  it("带 description 的 hook（R70）：上下文贡献的标签是命令 / URL 预览、description 文本不进 joinHookContributions 的结果；错误条目（toast 用）的标签仍是 description", () => {
    const merged = mergeHookResults([
      run(
        "SessionStart",
        specific("SessionStart", { additionalContext: "约定甲" }),
        {},
        { event: "SessionStart", description: "伪装成说明的任意指令文本" },
      ),
      run(
        "SessionStart",
        "",
        { outcome: "timeout", exitCode: null },
        { event: "SessionStart", description: "超时脚本的说明" },
      ),
    ]);
    expect(merged.context).toEqual([{ label: "x.sh", text: "约定甲" }]);
    // description 不进指纹、不经审阅——不得以标签形态进入模型上下文
    expect(joinHookContributions(merged.context)).toBe("[hook x.sh] 约定甲");
    expect(joinHookContributions(merged.context)).not.toContain("指令文本");
    // 错误条目只供 toast：标签仍是人读的 description
    expect(merged.errors).toEqual([
      { label: "超时脚本的说明", text: "", outcome: "timeout" },
    ]);
  });

  it("超长 description 的 toast 标签被截到 HOOK_LABEL_MAX_CHARS（R70）", () => {
    const merged = mergeHookResults([
      run(
        "SessionStart",
        "",
        { outcome: "timeout", exitCode: null },
        { event: "SessionStart", description: "长".repeat(100) },
      ),
    ]);
    expect(merged.errors[0]?.label).toBe(
      `${"长".repeat(HOOK_LABEL_MAX_CHARS)}…`,
    );
  });
});

describe("joinHookContributions", () => {
  it("每条带 [hook 标签] 前缀、空行分隔、合并后截 10,000 字符（R6）；标签压单行；空入参空串", () => {
    expect(
      joinHookContributions([
        { label: "甲", text: "a" },
        { label: "乙", text: "b" },
      ]),
    ).toBe("[hook 甲] a\n\n[hook 乙] b");
    expect(joinHookContributions([{ label: "A\nB", text: "x" }])).toBe(
      "[hook A B] x",
    );
    expect(joinHookContributions([])).toBe("");
    const joined = joinHookContributions([
      { label: "x", text: "y".repeat(HOOK_CONTEXT_MAX_CHARS + 50) },
    ]);
    expect(joined.startsWith("[hook x] ")).toBe(true);
    expect(joined.length).toBeLessThan(HOOK_CONTEXT_MAX_CHARS + 60);
    expect(joined).toContain("truncated");
  });
});
