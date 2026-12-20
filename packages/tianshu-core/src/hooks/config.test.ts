/**
 * hook 配置解析 / 校验 / 合并 / 指纹 / matcher / 变量展开单测（HK 批，
 * spec §5.2）：全部错误形态逐码钉死（有错的文件整体不生效）、警告不影响
 * 生效、指纹稳定性（裁定 R1：含展开后 target 与 cwd）、合并去重与优先序。
 */
import { describe, expect, it } from "vitest";
import {
  HOOK_SCOPE_ORDER,
  expandHookVariables,
  hookFingerprint,
  hookLabel,
  matchesTool,
  mergeHookConfigs,
  parseHookConfigFile,
  selectHooksForEvent,
  type HookScope,
  type ParsedHookFile,
} from "./config";

const CWD = "/w";
const userPath = "/u/settings.json";

function parse(
  text: string | null,
  scope: HookScope = "user",
  cwd = CWD,
): ParsedHookFile {
  return parseHookConfigFile({
    scope,
    path: scope === "user" ? userPath : `${cwd}/.tianshu/settings.json`,
    text,
    cwd,
  });
}

/** spec §5.2 样例原文 */
const SAMPLE = JSON.stringify({
  hooks: {
    PostToolUse: [
      {
        matcher: "write|edit",
        description: "写盘后跑 lint",
        hooks: [
          {
            type: "command",
            command: "${TIANSHU_PROJECT_DIR}/.tianshu/hooks/lint.sh",
            timeout: 30,
          },
          {
            type: "http",
            url: "https://example.internal/hook",
            timeout: 10,
            headers: { Authorization: "Bearer ${TIANSHU_PROJECT_DIR}-t" },
          },
        ],
      },
    ],
    Stop: [{ hooks: [{ type: "command", command: "notify-done.sh" }] }],
  },
});

/** 条目级错误的坏配置外面套一条合法的 Stop 定义——验证「有错的文件整体不生效」 */
const withValidSibling = (bad: string): string =>
  JSON.stringify({
    hooks: {
      Stop: [{ hooks: [{ type: "command", command: "notify-done.sh" }] }],
      ...JSON.parse(bad).hooks,
    },
  });

describe("parseHookConfigFile", () => {
  it("spec 样例：三条定义全部解析，变量展开 / 缺省值 / 归一字段到位", () => {
    const file = parse(SAMPLE);
    expect(file.state).toBe("ok");
    expect(file.errors).toEqual([]);
    const [lint, http, notify] = file.hooks;
    expect(lint).toMatchObject({
      event: "PostToolUse",
      matcher: "write|edit",
      type: "command",
      target: "/w/.tianshu/hooks/lint.sh",
      rawTarget: "${TIANSHU_PROJECT_DIR}/.tianshu/hooks/lint.sh",
      timeoutMs: 30_000,
      async: false,
      description: "写盘后跑 lint",
      scope: "user",
      configPath: userPath,
      cwd: CWD,
      headers: null,
    });
    expect(http).toMatchObject({
      type: "http",
      target: "https://example.internal/hook",
      headers: { Authorization: "Bearer /w-t" },
      timeoutMs: 10_000,
      description: "写盘后跑 lint",
    });
    expect(notify).toMatchObject({
      event: "Stop",
      matcher: null,
      timeoutMs: 60_000,
    });
    expect(new Set(file.hooks.map((def) => def.fingerprint)).size).toBe(3);
  });

  it("description 优先序：条目级非空白优先，未写条目级则继承组级", () => {
    const file = parse(
      JSON.stringify({
        hooks: {
          PostToolUse: [
            {
              description: "组级名",
              hooks: [
                { type: "command", command: "a.sh", description: "条目名" },
                { type: "command", command: "b.sh" },
              ],
            },
          ],
        },
      }),
    );
    expect(file.state).toBe("ok");
    expect(file.hooks.map((def) => def.description)).toEqual([
      "条目名",
      "组级名",
    ]);
  });

  it("文件缺席 → missing；无 hooks 键 / 空 hooks → ok 且零定义", () => {
    expect(parse(null)).toMatchObject({
      state: "missing",
      hooks: [],
      errors: [],
    });
    expect(parse('{"other": 1}')).toMatchObject({ state: "ok", hooks: [] });
    expect(parse('{"hooks": {}}')).toMatchObject({ state: "ok", hooks: [] });
  });

  it.each([
    ["not json", "invalidJson"],
    ["[]", "rootNotObject"],
    ['{"hooks": []}', "hooksNotObject"],
  ])("文件级错误 %s → %s", (text, code) => {
    const file = parse(text);
    expect(file.state).toBe("error");
    expect(file.hooks).toEqual([]);
    expect(file.errors[0]).toMatchObject({ code });
  });

  it.each([
    ['{"hooks": {"Nope": []}}', "unknownEvent", "hooks.Nope"],
    ['{"hooks": {"Stop": {}}}', "eventNotArray", "hooks.Stop"],
    ['{"hooks": {"Stop": [1]}}', "groupNotObject", "hooks.Stop[0]"],
    ['{"hooks": {"Stop": [{}]}}', "groupHooksMissing", "hooks.Stop[0].hooks"],
    [
      '{"hooks": {"Stop": [{"hooks": [1]}]}}',
      "hookNotObject",
      "hooks.Stop[0].hooks[0]",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"command": "x"}]}]}}',
      "unknownType",
      "hooks.Stop[0].hooks[0].type",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "command"}]}]}}',
      "commandMissing",
      "hooks.Stop[0].hooks[0].command",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "  "}]}]}}',
      "commandMissing",
      "hooks.Stop[0].hooks[0].command",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "http", "url": "ftp://x"}]}]}}',
      "urlInvalid",
      "hooks.Stop[0].hooks[0].url",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "http", "url": "https://x", "headers": {"a": 1}}]}]}}',
      "headersInvalid",
      "hooks.Stop[0].hooks[0].headers",
    ],
    [
      '{"hooks": {"PreToolUse": [{"matcher": "(", "hooks": [{"type": "command", "command": "x"}]}]}}',
      "matcherInvalid",
      "hooks.PreToolUse[0].matcher",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "x", "timeout": 0}]}]}}',
      "timeoutOutOfRange",
      "hooks.Stop[0].hooks[0].timeout",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "x", "timeout": 601}]}]}}',
      "timeoutOutOfRange",
      "hooks.Stop[0].hooks[0].timeout",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "x", "async": "yes"}]}]}}',
      "asyncInvalid",
      "hooks.Stop[0].hooks[0].async",
    ],
  ])("错误形态 %s → %s @ %s（有错的文件整体不生效）", (text, code, path) => {
    const file = parse(withValidSibling(text));
    expect(file.state).toBe("error");
    expect(file.hooks).toEqual([]);
    expect(file.errors[0]).toMatchObject({ code, path });
  });

  it("边界合法：timeout 1 与 600、async true、非 matcher 事件写 matcher 记警告忽略", () => {
    const file = parse(
      JSON.stringify({
        hooks: {
          Stop: [
            {
              matcher: "bash",
              hooks: [
                { type: "command", command: "x", timeout: 600, async: true },
              ],
            },
          ],
          PreToolUse: [
            { hooks: [{ type: "command", command: "y", timeout: 1 }] },
          ],
        },
      }),
    );
    expect(file.state).toBe("ok");
    expect(file.warnings).toEqual([
      { path: "hooks.Stop[0].matcher", code: "matcherIgnored", detail: "Stop" },
    ]);
    expect(file.hooks.map((def) => def.matcher)).toEqual([null, null]);
    expect(file.hooks.map((def) => def.timeoutMs)).toEqual([600_000, 1_000]);
    expect(file.hooks[0].async).toBe(true);
  });
});

describe("指纹（裁定 R1）", () => {
  const base = {
    event: "Stop" as const,
    matcher: null,
    type: "command" as const,
    target: "notify.sh",
    timeoutMs: 60_000,
    async: false,
    cwd: CWD,
  };

  it("只含执行相关字段：改 description 不变；改命令 / 超时 / async / cwd 任一即变", () => {
    const fp = hookFingerprint(base);
    expect(hookFingerprint({ ...base })).toBe(fp);
    const files = (description: string): string =>
      JSON.stringify({
        hooks: {
          Stop: [
            { description, hooks: [{ type: "command", command: "notify.sh" }] },
          ],
        },
      });
    expect(parse(files("甲")).hooks[0].fingerprint).toBe(
      parse(files("乙")).hooks[0].fingerprint,
    );
    expect(hookFingerprint({ ...base, target: "notify2.sh" })).not.toBe(fp);
    expect(hookFingerprint({ ...base, timeoutMs: 30_000 })).not.toBe(fp);
    expect(hookFingerprint({ ...base, async: true })).not.toBe(fp);
    expect(hookFingerprint({ ...base, cwd: "/other" })).not.toBe(fp);
  });

  it("指纹取变量展开后的命令：同配置在不同工作空间 = 不同指纹", () => {
    const text = JSON.stringify({
      hooks: {
        Stop: [
          {
            hooks: [
              { type: "command", command: "${TIANSHU_PROJECT_DIR}/x.sh" },
            ],
          },
        ],
      },
    });
    expect(parse(text, "workspace", "/a").hooks[0].fingerprint).not.toBe(
      parse(text, "workspace", "/b").hooks[0].fingerprint,
    );
    expect(
      expandHookVariables("a ${TIANSHU_PROJECT_DIR}/b ${HOME} $X", CWD),
    ).toBe("a /w/b ${HOME} $X");
  });
});

describe("matchesTool", () => {
  it.each([
    ["*", "anything", true],
    ["", "anything", true],
    ["write|edit", "write", true],
    ["write|edit", "Edit", true],
    ["write|edit", "bash", false],
    ["^mcp__.*$", "mcp__github", true],
    ["write", "rewrite", false],
  ])("%s × %s → %s（整串匹配、大小写不敏感）", (matcher, tool, expected) => {
    expect(matchesTool(matcher, tool)).toBe(expected);
  });
});

describe("mergeHookConfigs / selectHooksForEvent", () => {
  const notify = parse(
    JSON.stringify({
      hooks: { Stop: [{ hooks: [{ type: "command", command: "notify.sh" }] }] },
    }),
  );
  const lint = parse(
    JSON.stringify({
      hooks: {
        PreToolUse: [
          {
            matcher: "write",
            hooks: [{ type: "command", command: "lint.sh" }],
          },
        ],
      },
    }),
    "workspace",
  );
  const same = parse(
    JSON.stringify({
      hooks: {
        Stop: [
          {
            description: "重复定义",
            hooks: [{ type: "command", command: "notify.sh" }],
          },
        ],
      },
    }),
    "workspaceLocal",
  );
  const broken = { ...notify, state: "error" as const };

  it("并集按传入序（用户级 > 共享 > 本地）；同指纹先见者胜；error / missing 文件跳过", () => {
    expect(HOOK_SCOPE_ORDER).toEqual(["user", "workspace", "workspaceLocal"]);
    const merged = mergeHookConfigs([notify, lint, same, broken]);
    expect(merged.map((def) => def.target)).toEqual(["notify.sh", "lint.sh"]);
    expect(merged[0].scope).toBe("user");
  });

  it("按事件挑选；matcher 事件按工具名过滤，缺工具名时 matcher 事件不命中", () => {
    const defs = mergeHookConfigs([notify, lint]);
    expect(selectHooksForEvent(defs, "Stop").map((def) => def.target)).toEqual([
      "notify.sh",
    ]);
    expect(selectHooksForEvent(defs, "PreToolUse", "write")).toHaveLength(1);
    expect(selectHooksForEvent(defs, "PreToolUse", "bash")).toHaveLength(0);
    expect(selectHooksForEvent(defs, "PreToolUse")).toHaveLength(0);
  });
});

describe("hookLabel", () => {
  it("描述优先；否则命令 / URL 压成单行截 60 字符", () => {
    expect(
      hookLabel({
        description: "写盘后跑 lint",
        rawTarget: "x",
        type: "command",
      }),
    ).toBe("写盘后跑 lint");
    expect(
      hookLabel({
        description: null,
        rawTarget: "  a\n  b  ",
        type: "command",
      }),
    ).toBe("a b");
    expect(
      hookLabel({ description: null, rawTarget: "y".repeat(70), type: "http" }),
    ).toBe(`${"y".repeat(60)}…`);
  });
});
