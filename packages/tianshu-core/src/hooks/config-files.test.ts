/**
 * hook 配置文件落盘助手单测（HK 批修复轮 F-5）：骨架创建（父目录、已存在
 * 不覆盖）与 workspaceLocal 档的 .gitignore 维护（三种初始态 / 已有行幂等 /
 * user 档不碰）。真实临时目录。
 * HK 批 3 Task 2（裁定 R73）：随实现自桌面 tests/ai/hooks 上收。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { createHookConfigFile, ensureGitignore } from "./config-files";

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

/** 对照：.gitignore 维护改追加写后的结果与改前逐字节相同 */
describe("ensureGitignore 结果对照", () => {
  it.each([
    ["带尾换行", "node_modules\n", "node_modules\nsettings.local.json\n"],
    ["无尾换行", "node_modules", "node_modules\nsettings.local.json\n"],
    ["空文件", "", "settings.local.json\n"],
    ["CRLF 行尾", "node_modules\r\n", "node_modules\r\nsettings.local.json\n"],
  ])(
    "已有内容（%s）→ 追加后恰为「原内容 + 必要的换行 + 条目」",
    async (_label, before, after) => {
      const gitignore = path.join(tempDir(), ".gitignore");
      fs.writeFileSync(gitignore, before);
      await ensureGitignore(gitignore);
      expect(fs.readFileSync(gitignore, "utf8")).toBe(after);
    },
  );
});

/** 工作空间里的配置目录 / 文件须是真实目录与常规文件（R68）：仓库可提交
 *  符号链接，「建骨架 / 维护 .gitignore」不得被引向工作空间之外 */
describe.skipIf(process.platform === "win32")("符号链接防御（R68）", () => {
  it.each([
    ["workspace", "settings.json"],
    ["workspaceLocal", "settings.local.json"],
  ])(
    "%s：配置文件是指向别处文件的符号链接 → 拒绝（文案含「符号链接」），链接目标内容不变",
    async (scope, name) => {
      const base = tempDir();
      const outside = path.join(base, "outside-target.json");
      fs.writeFileSync(outside, "原内容");
      const dir = path.join(base, "ws", ".tianshu");
      fs.mkdirSync(dir, { recursive: true });
      const filePath = path.join(dir, name);
      fs.symlinkSync(outside, filePath);
      await expect(createHookConfigFile(filePath, scope)).rejects.toThrow(
        /符号链接/,
      );
      expect(fs.readFileSync(outside, "utf8")).toBe("原内容");
    },
  );

  it(".gitignore 是符号链接 → 拒绝，目标文件内容不变（骨架文件已建、不追加）", async () => {
    const base = tempDir();
    const target = path.join(base, "gitconfig-target");
    fs.writeFileSync(target, "[core]\n");
    const dir = path.join(base, "ws", ".tianshu");
    fs.mkdirSync(dir, { recursive: true });
    fs.symlinkSync(target, path.join(dir, ".gitignore"));
    await expect(
      createHookConfigFile(
        path.join(dir, "settings.local.json"),
        "workspaceLocal",
      ),
    ).rejects.toThrow(/符号链接/);
    expect(fs.readFileSync(target, "utf8")).toBe("[core]\n");
  });

  it(".tianshu 目录本身是符号链接 → 拒绝，目标目录内不新增文件", async () => {
    const base = tempDir();
    const elsewhere = tempDir();
    const ws = path.join(base, "ws");
    fs.mkdirSync(ws, { recursive: true });
    fs.symlinkSync(elsewhere, path.join(ws, ".tianshu"));
    await expect(
      createHookConfigFile(
        path.join(ws, ".tianshu", "settings.local.json"),
        "workspaceLocal",
      ),
    ).rejects.toThrow(/符号链接/);
    expect(fs.readdirSync(elsewhere)).toEqual([]);
  });

  it("ensureGitignore 直调：.gitignore 是符号链接 → 拒绝且不写目标", async () => {
    const base = tempDir();
    const target = path.join(base, "target");
    fs.writeFileSync(target, "原内容");
    const link = path.join(base, ".gitignore");
    fs.symlinkSync(target, link);
    await expect(ensureGitignore(link)).rejects.toThrow(/符号链接/);
    expect(fs.readFileSync(target, "utf8")).toBe("原内容");
  });

  it("对照：user 作用域下配置文件是符号链接 → 不拒绝（数据根下的链接是用户自己的安排）", async () => {
    const base = tempDir();
    const target = path.join(base, "user-settings-target.json");
    fs.writeFileSync(target, '{"hooks":{}}');
    const link = path.join(base, "a", "settings.json");
    fs.mkdirSync(path.join(base, "a"));
    fs.symlinkSync(target, link);
    await expect(createHookConfigFile(link, "user")).resolves.toBeUndefined();
    expect(fs.readFileSync(target, "utf8")).toBe('{"hooks":{}}');
  });
});
