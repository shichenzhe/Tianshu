/**
 * HookHost（宿主无关门面）单测——HK 批 3 Task 2：门面自桌面 hook-service 上收
 * （裁定 R73）后，宿主注入面（isEnabled / childEnv / warn / userConfigPath）是
 * 本模块新增的接缝，这里钉住。行为面（审阅制、SessionStart、Stop 续跑、成员
 * 事件、删除面、fail-open…）由桌面 tests/ai/hooks/hook-service.test.ts 经桌面
 * 适配层全量覆盖——上收时那些用例零改动。
 */
import { describe, expect, it, vi } from "vitest";
import { parseHookConfigFile, type ParsedHookFile } from "./config";
import { HookHost, type HookHostDeps } from "./host";

const CWD = "/data";

function hookFile(event: string, command: string): ParsedHookFile {
  return parseHookConfigFile({
    scope: "user",
    path: `${CWD}/settings.json`,
    cwd: CWD,
    text: JSON.stringify({
      hooks: { [event]: [{ hooks: [{ type: "command", command }] }] },
    }),
  });
}

const missing = (): ParsedHookFile => ({
  scope: "workspace",
  path: `${CWD}/.tianshu/settings.json`,
  state: "missing",
  hooks: [],
  errors: [],
  warnings: [],
});

function makeHost(overrides: Partial<HookHostDeps> = {}) {
  const rows: Array<{ name: string; value: string }> = [];
  const db = {
    findMany: vi.fn(async () => [...rows]),
    updateMany: vi.fn(
      async ({
        where,
        data,
      }: {
        where: { name: string };
        data: { value: string };
      }) => {
        const hit = rows.find((row) => row.name === where.name);
        if (!hit) {
          return { count: 0 };
        }
        hit.value = data.value;
        return { count: 1 };
      },
    ),
    create: vi.fn(
      async ({ data }: { data: { name: string; value: string } }) => {
        rows.push({ name: data.name, value: data.value });
      },
    ),
  };
  const file = hookFile("PreToolUse", "pre.sh");
  const command = vi.fn(async () => ({
    outcome: "success" as const,
    exitCode: 0,
    stdout: "",
    stderr: "",
  }));
  const warn = vi.fn();
  const enabled = vi.fn(async () => true);
  const deps: HookHostDeps = {
    db,
    loader: async (scope) => (scope === "user" ? file : missing()),
    executors: { command, http: vi.fn() },
    childEnv: (cwd) => ({ PATH: "/usr/bin", TIANSHU_PROJECT_DIR: cwd }),
    userConfigPath: () => `${CWD}/settings.json`,
    isEnabled: enabled,
    warn,
    cwdOfSession: async () => CWD,
    messageCount: async () => 1,
    lastAssistantMessage: async () => null,
    transcriptPathOf: async () => null,
    recordHook: async () => undefined,
    broadcast: vi.fn(),
    assertWorkspaceOwned: async () => undefined,
    workspaceDirectoryOf: async () => CWD,
    dataHome: () => CWD,
    now: Date.now,
    sessionEndBudgetMs: 20,
    ...overrides,
  };
  return { host: new HookHost(deps), file, command, warn, enabled };
}

const portOf = (host: HookHost) =>
  host.toolHooksFor({
    sessionId: 1,
    cwd: CWD,
    permissionMode: "default",
    abortTurn: vi.fn(),
  });

describe("HookHost 宿主注入面", () => {
  it("总开关读值取自 isEnabled；子进程环境取自 childEnv", async () => {
    const t = makeHost();
    const port = portOf(t.host);
    // 审阅制：未批准不执行
    expect((await port.preToolUse("write", {}, {})).decision).toBe("none");
    expect(t.command).not.toHaveBeenCalled();
    await t.host.approve(t.file.hooks[0].fingerprint, 1);
    await port.preToolUse("write", {}, {});
    expect(t.command).toHaveBeenCalledTimes(1);
    expect(t.command.mock.calls[0][0].env.TIANSHU_PROJECT_DIR).toBe(CWD);
    expect(t.enabled).toHaveBeenCalled();

    const off = makeHost({ isEnabled: async () => false });
    await off.host.approve(off.file.hooks[0].fingerprint, 1);
    await portOf(off.host).preToolUse("write", {}, {});
    expect(off.command).not.toHaveBeenCalled();
  });

  it("告警只经宿主 warn 出口；用户级配置路径取自 userConfigPath", async () => {
    const broken = makeHost({
      loader: async () => {
        throw new Error("disk");
      },
    });
    await expect(
      portOf(broken.host).preToolUse("write", {}, {}),
    ).resolves.toMatchObject({ decision: "none" });
    expect(broken.warn).toHaveBeenCalled();
    expect(String(broken.warn.mock.calls[0][0])).toContain("fail-open");

    const createConfigFile = vi.fn(async () => undefined);
    const opened = makeHost({
      createConfigFile,
      openPath: vi.fn(async () => ""),
    });
    await expect(opened.host.openConfig("user", null, 1)).resolves.toBe(
      `${CWD}/settings.json`,
    );
    expect(createConfigFile).toHaveBeenCalledWith(
      `${CWD}/settings.json`,
      "user",
    );
  });

  it("warn 出口抛错不外溢：端口仍不 reject（修复轮 B 的结构保证随上移保留）", async () => {
    const t = makeHost({
      loader: async () => {
        throw new Error("disk");
      },
      warn: () => {
        throw new Error("log down");
      },
    });
    await expect(
      portOf(t.host).preToolUse("write", {}, {}),
    ).resolves.toMatchObject({ decision: "none" });
  });
});
