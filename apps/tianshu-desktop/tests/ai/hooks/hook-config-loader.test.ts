/**
 * hook 配置文件加载单测（HK 批，spec §5.2）：作用域 → 路径、mtime + size
 * 缓存命中与失效、缺席 / 读失败两态、缓存键含 cwd（裁定 R1：同一文件在不同
 * 工作空间的展开与指纹不同）。fs 经注入替身，不落盘。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: { isPackaged: false, getVersion: () => "0.0.0-test" },
}));

import {
  createHookConfigLoader,
  hookConfigPath,
} from "../../../electron/domains/ai/hooks/hook-config-loader";
import { userSettingsPath } from "../../../electron/commons/paths";

interface StatLike {
  mtimeMs: number;
  size: number;
}

const VALID = JSON.stringify({
  hooks: {
    Stop: [
      { hooks: [{ type: "command", command: "${TIANSHU_PROJECT_DIR}/x.sh" }] },
    ],
  },
});
const enoent = (): Error & { code: string } =>
  Object.assign(new Error("ENOENT"), { code: "ENOENT" });

function harness(
  texts: Record<string, string>,
  stats: Record<string, StatLike>,
) {
  const readFile = vi.fn(async (filePath: string) => {
    if (!(filePath in texts)) throw enoent();
    return texts[filePath];
  });
  const stat = vi.fn(async (filePath: string) => {
    if (!(filePath in stats)) throw enoent();
    return stats[filePath];
  });
  return { readFile, stat, load: createHookConfigLoader({ readFile, stat }) };
}

describe("hookConfigPath", () => {
  it("用户级 = 数据根分组目录下 settings.json；工作空间两档落 .tianshu/", () => {
    expect(hookConfigPath("user", "/w")).toBe(userSettingsPath());
    expect(hookConfigPath("workspace", "/w")).toBe("/w/.tianshu/settings.json");
    expect(hookConfigPath("workspaceLocal", "/w")).toBe(
      "/w/.tianshu/settings.local.json",
    );
  });
});

describe("createHookConfigLoader", () => {
  it("读到即解析；stat 未变走缓存不重读；mtime 变了重读", async () => {
    const file = "/w/.tianshu/settings.json";
    const stat = { mtimeMs: 1, size: 10 };
    const h = harness({ [file]: VALID }, { [file]: stat });
    const first = await h.load("workspace", "/w");
    expect(first.state).toBe("ok");
    expect(first.hooks[0].target).toBe("/w/x.sh");
    expect((await h.load("workspace", "/w")).hooks[0]).toBe(first.hooks[0]);
    expect(h.readFile).toHaveBeenCalledTimes(1);
    const next = createHookConfigLoader({
      readFile: h.readFile,
      stat: async () => ({ mtimeMs: 2, size: 12 }),
    });
    await next("workspace", "/w");
    expect(h.readFile).toHaveBeenCalledTimes(2);
  });

  it("文件缺席 → missing（无错误）；读失败（EACCES）→ error + readFailed", async () => {
    const missing = harness({}, {});
    expect(await missing.load("user", "/w")).toMatchObject({
      state: "missing",
      errors: [],
    });
    const denied = createHookConfigLoader({
      stat: async () => ({ mtimeMs: 1, size: 1 }),
      readFile: async () => {
        throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      },
    });
    expect(await denied("user", "/w")).toMatchObject({
      state: "error",
      errors: [{ path: "", code: "readFailed", detail: "EACCES" }],
    });
  });

  it("缓存键含 cwd：同一文件在不同工作空间各自解析（指纹不同）", async () => {
    const file = userSettingsPath();
    const h = harness({ [file]: VALID }, { [file]: { mtimeMs: 1, size: 10 } });
    const a = await h.load("user", "/a");
    const b = await h.load("user", "/b");
    expect(h.readFile).toHaveBeenCalledTimes(2);
    expect(a.hooks[0].fingerprint).not.toBe(b.hooks[0].fingerprint);
  });
});
