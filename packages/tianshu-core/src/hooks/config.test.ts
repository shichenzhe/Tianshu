/**
 * hook 配置解析 / 校验 / 合并 / 指纹 / matcher / 变量展开单测（HK 批，
 * spec §5.2）：全部错误形态逐码钉死（有错的文件整体不生效）、警告不影响
 * 生效、指纹稳定性（裁定 R1：含展开后 target 与 cwd）、合并去重与优先序。
 */
import { describe, expect, it } from "vitest";
import {
  HOOK_LABEL_MAX_CHARS,
  HOOK_SCOPE_ORDER,
  expandHookVariables,
  hookFingerprint,
  hookLabel,
  hookModelLabel,
  matchesTool,
  mergeHookConfigs,
  parseHookConfigFile,
  selectHooksForEvent,
  type HookScope,
  type ParsedHookFile,
  type ParseHookFileInput,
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

/** 取自 spec §5.2 样例（header 值改为 ${TIANSHU_PROJECT_DIR} 展开；环境变量在发送时解析，裁定 R29） */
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

  it("条目级 description 空白 → 回落组级", () => {
    const file = parse(
      JSON.stringify({
        hooks: {
          Stop: [
            {
              description: "组名",
              hooks: [{ type: "command", command: "a.sh", description: "   " }],
            },
          ],
        },
      }),
    );
    expect(file.hooks[0].description).toBe("组名");
  });

  it("带 UTF-8 BOM 的合法文件 → ok", () => {
    const text = `\uFEFF${JSON.stringify({
      hooks: { Stop: [{ hooks: [{ type: "command", command: "x" }] }] },
    })}`;
    expect(parse(text).state).toBe("ok");
  });

  it("cwd 非字符串或空白 → 抛错（宿主传错的程序员错误）", () => {
    const input = (cwd: unknown): ParseHookFileInput =>
      ({
        scope: "user",
        path: userPath,
        text: "{}",
        cwd,
      }) as ParseHookFileInput;
    expect(() => parseHookConfigFile(input(undefined))).toThrow(
      "parseHookConfigFile: cwd 必须是非空字符串",
    );
    expect(() => parseHookConfigFile(input(""))).toThrow(
      "parseHookConfigFile: cwd 必须是非空字符串",
    );
    expect(() => parseHookConfigFile(input("  "))).toThrow(
      "parseHookConfigFile: cwd 必须是非空字符串",
    );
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
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "x", "async": "true"}]}]}}',
      "asyncInvalid",
      "hooks.Stop[0].hooks[0].async",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "x", "async": 1}]}]}}',
      "asyncInvalid",
      "hooks.Stop[0].hooks[0].async",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "x", "timeout": 1.5}]}]}}',
      "timeoutOutOfRange",
      "hooks.Stop[0].hooks[0].timeout",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "x", "timeout": "30"}]}]}}',
      "timeoutOutOfRange",
      "hooks.Stop[0].hooks[0].timeout",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "command", "command": "x", "timeout": true}]}]}}',
      "timeoutOutOfRange",
      "hooks.Stop[0].hooks[0].timeout",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "http", "url": "https://x", "headers": {"  ": "v"}}]}]}}',
      "headersInvalid",
      "hooks.Stop[0].hooks[0].headers",
    ],
    [
      '{"hooks": {"Stop": [{"hooks": [{"type": "http", "url": "https://x", "headers": {"X-A": "1", " x-a ": "2"}}]}]}}',
      "headersInvalid",
      "hooks.Stop[0].hooks[0].headers",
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

  it("缺省超时取事件登记表（R26）：SessionEnd 省略 → 5000；显式与缺省同指纹（SessionEnd 5 / Stop 60）", () => {
    const fpOf = (text: string): string => parse(text).hooks[0].fingerprint;
    const omitted = JSON.stringify({
      hooks: { SessionEnd: [{ hooks: [{ type: "command", command: "x" }] }] },
    });
    expect(parse(omitted).hooks[0].timeoutMs).toBe(5_000);
    const explicit = JSON.stringify({
      hooks: {
        SessionEnd: [
          { hooks: [{ type: "command", command: "x", timeout: 5 }] },
        ],
      },
    });
    expect(parse(explicit).hooks[0].timeoutMs).toBe(5_000);
    expect(fpOf(explicit)).toBe(fpOf(omitted));
    const stopExplicit = JSON.stringify({
      hooks: {
        Stop: [{ hooks: [{ type: "command", command: "y", timeout: 60 }] }],
      },
    });
    const stopOmitted = JSON.stringify({
      hooks: { Stop: [{ hooks: [{ type: "command", command: "y" }] }] },
    });
    expect(fpOf(stopExplicit)).toBe(fpOf(stopOmitted));
  });

  it("空组 hooks: [] 降警告（R28）：文件 ok、同文件其余 hook 照常；hooks 缺失 / 非数组仍 error", () => {
    const file = parse(
      JSON.stringify({
        hooks: {
          Stop: [{ hooks: [{ type: "command", command: "notify.sh" }] }],
          PreToolUse: [{ hooks: [] }],
        },
      }),
    );
    expect(file.state).toBe("ok");
    expect(file.hooks.map((def) => def.target)).toEqual(["notify.sh"]);
    expect(file.warnings).toEqual([
      { path: "hooks.PreToolUse[0].hooks", code: "groupHooksMissing" },
    ]);
    expect(parse('{"hooks": {"Stop": [{}]}}').state).toBe("error");
    expect(parse('{"hooks": {"Stop": [{"hooks": "x"}]}}').state).toBe("error");
  });

  it("headersInvalid 的 detail = 空白 / 冲突头名原文（R25）", () => {
    const blank = parse(
      '{"hooks": {"Stop": [{"hooks": [{"type": "http", "url": "https://x", "headers": {"  ": "v"}}]}]}}',
    );
    expect(blank.errors[0]).toMatchObject({
      code: "headersInvalid",
      detail: "  ",
    });
    const dup = parse(
      '{"hooks": {"Stop": [{"hooks": [{"type": "http", "url": "https://x", "headers": {"X-A": "1", " x-a ": "2"}}]}]}}',
    );
    expect(dup.errors[0]).toMatchObject({
      code: "headersInvalid",
      detail: " x-a ",
    });
  });

  it("头名归一：headers 键存 trim 后原文（保留大小写），值照常展开", () => {
    const file = parse(
      JSON.stringify({
        hooks: {
          Stop: [
            {
              hooks: [
                {
                  type: "http",
                  url: "https://x",
                  headers: { " X-Token ": "${TIANSHU_PROJECT_DIR}-t" },
                },
              ],
            },
          ],
        },
      }),
    );
    expect(file.hooks[0].headers).toEqual({ "X-Token": "/w-t" });
  });

  it("头名含空格 / 头值含 CRLF → headersInvalid（R32）；正常头名照常", () => {
    const space = parse(
      '{"hooks": {"Stop": [{"hooks": [{"type": "http", "url": "https://x", "headers": {"X Bad": "v"}}]}]}}',
    );
    expect(space.errors[0]).toMatchObject({
      code: "headersInvalid",
      detail: "X Bad",
    });
    const crlf = parse(
      JSON.stringify({
        hooks: {
          Stop: [
            {
              hooks: [
                {
                  type: "http",
                  url: "https://x",
                  headers: { "X-Good": "a\r\nInjected: 1" },
                },
              ],
            },
          ],
        },
      }),
    );
    expect(crlf.errors[0]).toMatchObject({
      code: "headersInvalid",
      detail: "X-Good",
    });
    const fine = parse(
      JSON.stringify({
        hooks: {
          Stop: [
            {
              hooks: [
                {
                  type: "http",
                  url: "https://x",
                  headers: { "X-Good": "v", Authorization: "Bearer t" },
                },
              ],
            },
          ],
        },
      }),
    );
    expect(fine.state).toBe("ok");
    expect(fine.errors).toEqual([]);
  });
});

describe("指纹（裁定 R1 / R25–R27）", () => {
  const base = {
    event: "Stop" as const,
    matcher: null,
    type: "command" as const,
    target: "notify.sh",
    timeoutMs: 60_000,
    async: false,
    cwd: CWD,
    headers: null,
  };

  it("只含执行相关字段：改 description 不变；改命令 / 超时 / async / cwd / headers 任一即变", () => {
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
    expect(hookFingerprint({ ...base, headers: { "X-A": "1" } })).not.toBe(fp);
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

  it("headers 入指纹（R25）：仅 headers 不同 → 不同；键序 / 头名大小写不同 → 相同", () => {
    const http = (headers: Record<string, string>): string =>
      JSON.stringify({
        hooks: {
          Stop: [{ hooks: [{ type: "http", url: "https://x/hook", headers }] }],
        },
      });
    const fpOf = (text: string): string => parse(text).hooks[0].fingerprint;
    expect(fpOf(http({ Authorization: "Bearer a" }))).not.toBe(
      fpOf(http({ Authorization: "Bearer b" })),
    );
    expect(fpOf(http({ "A-Head": "1", "B-Head": "2" }))).toBe(
      fpOf(http({ "B-Head": "2", "A-Head": "1" })),
    );
    expect(fpOf(http({ "X-Token": "t" }))).toBe(fpOf(http({ "x-token": "t" })));
  });

  it("零键 headers 与缺省同指纹（解析期归一为 null）", () => {
    const text = (headers?: Record<string, string>): string =>
      JSON.stringify({
        hooks: {
          Stop: [{ hooks: [{ type: "http", url: "https://x/hook", headers }] }],
        },
      });
    const empty = parse(text({}));
    const omitted = parse(text(undefined));
    expect(empty.hooks[0].headers).toBeNull();
    expect(omitted.hooks[0].headers).toBeNull();
    expect(empty.hooks[0].fingerprint).toBe(omitted.hooks[0].fingerprint);
  });

  it("event / matcher / type 任一改 → 不同指纹", () => {
    const fpOf = (text: string): string => parse(text).hooks[0].fingerprint;
    const stop = JSON.stringify({
      hooks: {
        Stop: [
          { hooks: [{ type: "command", command: "notify.sh", timeout: 60 }] },
        ],
      },
    });
    const sessionEnd = JSON.stringify({
      hooks: {
        SessionEnd: [
          { hooks: [{ type: "command", command: "notify.sh", timeout: 60 }] },
        ],
      },
    });
    expect(fpOf(stop)).not.toBe(fpOf(sessionEnd));
    const matcherText = (matcher: string): string =>
      JSON.stringify({
        hooks: {
          PreToolUse: [
            { matcher, hooks: [{ type: "command", command: "x.sh" }] },
          ],
        },
      });
    expect(fpOf(matcherText("write"))).not.toBe(fpOf(matcherText("edit")));
    const command = JSON.stringify({
      hooks: { Stop: [{ hooks: [{ type: "command", command: "https://x" }] }] },
    });
    const hyp = JSON.stringify({
      hooks: { Stop: [{ hooks: [{ type: "http", url: "https://x" }] }] },
    });
    expect(fpOf(command)).not.toBe(fpOf(hyp));
  });

  it("matcher 归一（修订 R27）：* / 空串 / 缺省三者同指纹；指纹取 trim 后原文不做大小写折叠；定义 matcher 存 trim 后原文", () => {
    const group = (matcher?: string): string =>
      JSON.stringify({
        hooks: {
          PreToolUse: [{ matcher, hooks: [{ type: "command", command: "x" }] }],
        },
      });
    const fpOf = (matcher?: string): string =>
      parse(group(matcher)).hooks[0].fingerprint;
    const wildcard = fpOf("*");
    expect(wildcard).toBe(fpOf(""));
    expect(wildcard).toBe(fpOf(undefined));
    expect(fpOf("Bash")).not.toBe(fpOf("bash"));
    expect(parse(group(" Bash ")).hooks[0].matcher).toBe("Bash");
  });

  it("指纹 matcher 不折叠正则转义（修订 R27）：\\d+ 与 \\D+ 指纹不同且命中面相反", () => {
    const group = (matcher: string): string =>
      JSON.stringify({
        hooks: {
          PreToolUse: [{ matcher, hooks: [{ type: "command", command: "x" }] }],
        },
      });
    const digit = parse(group("\\d+"));
    const nonDigit = parse(group("\\D+"));
    expect(digit.hooks[0].fingerprint).not.toBe(nonDigit.hooks[0].fingerprint);
    const defs = mergeHookConfigs([digit, nonDigit]);
    expect(
      selectHooksForEvent(defs, "PreToolUse", "123").map((def) => def.matcher),
    ).toEqual(["\\d+"]);
    expect(
      selectHooksForEvent(defs, "PreToolUse", "Bash").map((def) => def.matcher),
    ).toEqual(["\\D+"]);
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

describe("hookLabel（人读标签：设置页 / 近期运行 / toast）", () => {
  it("描述优先；否则命令 / URL 压成单行截 60 字符", () => {
    expect(hookLabel({ description: "写盘后跑 lint", rawTarget: "x" })).toBe(
      "写盘后跑 lint",
    );
    expect(hookLabel({ description: null, rawTarget: "  a\n  b  " })).toBe(
      "a b",
    );
    expect(hookLabel({ description: null, rawTarget: "y".repeat(70) })).toBe(
      `${"y".repeat(60)}…`,
    );
  });

  it("description 含换行也压成单行（标签插值防跨行）", () => {
    expect(hookLabel({ description: "A\n\nB", rawTarget: "" })).toBe("A B");
  });

  it("超长 description 同样截到 HOOK_LABEL_MAX_CHARS（不因走了描述分支而免截，R70）", () => {
    expect(hookLabel({ description: "d".repeat(100), rawTarget: "x" })).toBe(
      `${"d".repeat(HOOK_LABEL_MAX_CHARS)}…`,
    );
    // 截断边界：恰 60 字符不截，61 字符截
    expect(hookLabel({ description: "e".repeat(60), rawTarget: "x" })).toBe(
      "e".repeat(60),
    );
    expect(hookLabel({ description: "e".repeat(61), rawTarget: "x" })).toBe(
      `${"e".repeat(60)}…`,
    );
  });
});

describe("hookModelLabel（进模型上下文的标签——裁定 R70）", () => {
  it("取进指纹的展开后 target（命令 / URL 预览），不看 description", () => {
    expect(hookModelLabel({ target: "npm run lint" })).toBe("npm run lint");
    expect(
      hookModelLabel({
        target: "https://example.com/hook?x=1",
      }),
    ).toBe("https://example.com/hook?x=1");
    // 类型只认 target：带 description 的定义传进来，标签仍是命令
    const def = parse(
      JSON.stringify({
        hooks: {
          PostToolUse: [
            {
              matcher: "write",
              hooks: [
                {
                  type: "command",
                  command: "./lint.sh",
                  description: "写盘后跑 lint",
                },
              ],
            },
          ],
        },
      }),
    ).hooks[0];
    expect(hookModelLabel(def)).toBe("./lint.sh");
  });

  it("压单行并截 HOOK_LABEL_MAX_CHARS（变量展开后的命令换目录即换标签）", () => {
    expect(hookModelLabel({ target: "  a\n  b  " })).toBe("a b");
    expect(hookModelLabel({ target: "y".repeat(70) })).toBe(
      `${"y".repeat(HOOK_LABEL_MAX_CHARS)}…`,
    );
    expect(
      hookModelLabel({
        target: expandHookVariables("${TIANSHU_PROJECT_DIR}/x.sh", "/w"),
      }),
    ).toBe("/w/x.sh");
  });
});
