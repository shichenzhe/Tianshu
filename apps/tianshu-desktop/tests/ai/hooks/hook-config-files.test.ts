/**
 * hook 配置文件落盘助手单测（HK 批修复轮 F-5）：骨架创建（父目录、已存在
 * 不覆盖）与 workspaceLocal 档的 .gitignore 维护（三种初始态 / 已有行幂等 /
 * user 档不碰）。真实临时目录。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  createHookConfigFile,
  ensureGitignore,
} from "../../../electron/domains/ai/hooks/hook-config-files";

const dirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hook-cfg-"));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length > 0) {
    fs.rmSync(dirs.pop() as string, { recursive: true, force: true });
  }
});

describe("createHookConfigFile", () => {
  it("user 作用域：建父目录与骨架文件", async () => {
    const filePath = path.join(tempDir(), "a", "b", "settings.json");
    await createHookConfigFile(filePath, "user");
    expect(fs.readFileSync(filePath, "utf8")).toBe('{\n  "hooks": {}\n}\n');
  });

  it("已存在的文件不被覆盖（内容保持）", async () => {
    const filePath = path.join(tempDir(), "settings.json");
    fs.writeFileSync(filePath, '{"hooks":{"Stop":[]}}');
    await createHookConfigFile(filePath, "user");
    expect(fs.readFileSync(filePath, "utf8")).toBe('{"hooks":{"Stop":[]}}');
  });

  it("workspaceLocal：.gitignore 缺席时新建并写入条目", async () => {
    const base = tempDir();
    await createHookConfigFile(
      path.join(base, ".tianshu", "settings.local.json"),
      "workspaceLocal",
    );
    expect(
      fs.readFileSync(path.join(base, ".tianshu", ".gitignore"), "utf8"),
    ).toBe("settings.local.json\n");
  });

  it("workspaceLocal：.gitignore 已有内容且带尾换行时追加一行", async () => {
    const base = tempDir();
    fs.mkdirSync(path.join(base, ".tianshu"));
    fs.writeFileSync(
      path.join(base, ".tianshu", ".gitignore"),
      "node_modules\n",
    );
    await createHookConfigFile(
      path.join(base, ".tianshu", "settings.local.json"),
      "workspaceLocal",
    );
    expect(
      fs.readFileSync(path.join(base, ".tianshu", ".gitignore"), "utf8"),
    ).toBe("node_modules\nsettings.local.json\n");
  });

  it("workspaceLocal：.gitignore 末尾无换行时先补换行再追加", async () => {
    const base = tempDir();
    fs.mkdirSync(path.join(base, ".tianshu"));
    fs.writeFileSync(path.join(base, ".tianshu", ".gitignore"), "node_modules");
    await createHookConfigFile(
      path.join(base, ".tianshu", "settings.local.json"),
      "workspaceLocal",
    );
    expect(
      fs.readFileSync(path.join(base, ".tianshu", ".gitignore"), "utf8"),
    ).toBe("node_modules\nsettings.local.json\n");
  });

  it("ensureGitignore：已有该行时文件内容不变", async () => {
    const gitignore = path.join(tempDir(), ".gitignore");
    fs.writeFileSync(gitignore, "node_modules\nsettings.local.json\n");
    await ensureGitignore(gitignore);
    expect(fs.readFileSync(gitignore, "utf8")).toBe(
      "node_modules\nsettings.local.json\n",
    );
  });

  it("user 作用域：不碰 .gitignore", async () => {
    const base = tempDir();
    await createHookConfigFile(path.join(base, "settings.json"), "user");
    expect(fs.existsSync(path.join(base, ".gitignore"))).toBe(false);
  });
});
