import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  fixPathForGuiProcess,
  isValidPathValue,
  mergePathEntries,
} from "../../electron/commons/path-env";

describe("isValidPathValue", () => {
  it("纯路径段合法（允许空段）", () => {
    expect(isValidPathValue("/usr/bin:/bin")).toBe(true);
    expect(isValidPathValue("/opt/homebrew/bin::/usr/bin")).toBe(true);
  });
  it("空值与 shell 启动杂音拒绝", () => {
    expect(isValidPathValue("")).toBe(false);
    expect(isValidPathValue("Welcome to zsh\n/opt/homebrew/bin")).toBe(false);
    expect(isValidPathValue("usr/bin:/bin")).toBe(false);
  });
});

describe("mergePathEntries", () => {
  it("探测量在前、原值兜底，去重保序", () => {
    expect(
      mergePathEntries("/opt/homebrew/bin:/usr/bin", "/usr/bin:/bin"),
    ).toBe("/opt/homebrew/bin:/usr/bin:/bin");
  });
  it("空段忽略", () => {
    expect(mergePathEntries(":/usr/bin", "/usr/bin")).toBe("/usr/bin");
  });
});

describe("fixPathForGuiProcess（真实 shell，unix only）", () => {
  const originalPath = process.env.PATH;
  const originalShell = process.env.SHELL;

  afterEach(() => {
    process.env.PATH = originalPath;
    process.env.SHELL = originalShell;
  });

  it.runIf(process.platform !== "win32")(
    "登录 shell PATH 被前置合并且无重复",
    async () => {
      process.env.SHELL = "/bin/bash";
      await fixPathForGuiProcess();
      const segments = (process.env.PATH ?? "").split(":");
      expect(segments).toContain("/usr/bin");
      expect(new Set(segments).size).toBe(segments.length);
    },
  );

  it.runIf(process.platform !== "win32")(
    "SHELL 不存在时保留原 PATH（fail-safe）",
    async () => {
      process.env.SHELL = "/nonexistent/shell";
      await fixPathForGuiProcess();
      expect(process.env.PATH).toBe(originalPath);
    },
  );

  it.runIf(process.platform !== "win32")(
    "shell 启动杂音输出被拒绝，PATH 不变",
    async () => {
      const dir = await mkdtemp(path.join(tmpdir(), "path-env-"));
      const noisyShell = path.join(dir, "noisy-shell");
      await writeFile(
        noisyShell,
        "#!/bin/sh\necho 'welcome text'\necho /opt/fake/bin\n",
        "utf-8",
      );
      await chmod(noisyShell, 0o755);
      process.env.SHELL = noisyShell;
      await fixPathForGuiProcess();
      expect(process.env.PATH).toBe(originalPath);
    },
  );

  it("win32 早退跳过：注册表 PATH 即真源，不探测不合并", async () => {
    // 跨平台钉：在 unix 跑时把 platform 钉成 win32，断言 PATH 原样
    const originalPlatform = process.platform;
    Object.defineProperty(process, "platform", { value: "win32" });
    try {
      process.env.SHELL = "/bin/bash";
      const before = process.env.PATH ?? "";
      await fixPathForGuiProcess();
      expect(process.env.PATH).toBe(before);
    } finally {
      Object.defineProperty(process, "platform", { value: originalPlatform });
    }
  });

  it("shell 挂死且忽略 SIGTERM 时硬杀兜底：快速返回、PATH 不变", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "path-env-"));
    const hungShell = path.join(dir, "hung-shell");
    // trap '' TERM：模拟交互 shell 族忽略 SIGTERM——spawnSync 缺省
    // killSignal 到点后仍会同步阻塞等进程自然退出（分钟级）
    await writeFile(hungShell, "#!/bin/sh\ntrap '' TERM\nsleep 30\n", "utf-8");
    await chmod(hungShell, 0o755);
    process.env.SHELL = hungShell;
    const t0 = Date.now();
    await fixPathForGuiProcess(400);
    expect(Date.now() - t0).toBeLessThan(5_000);
    expect(process.env.PATH).toBe(originalPath);
  }, 15_000);
});
