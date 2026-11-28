/**
 * B2 批 Task 1：tool-registry 请求级快照化（写时复制）契约测试。
 * 活数组语义下 ①（快照隔离）④（并发时序）必红；②（unregisterTools 返回移除
 * 数量）③（find 老名归一）为回归守护——签名与返回值语义零改动验收面。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
    isPackaged: false,
  },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  webContents: { getAll: vi.fn(() => []) },
  shell: {},
}));

vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    message: { findMany: async () => [] },
  },
}));

import {
  registry,
  registerTools,
  unregisterTools,
} from "../../electron/domains/ai/agent/tool-registry";
import type { ToolDefinition } from "../../electron/domains/ai/agent/file-tools";

/** 本套件专用前缀（afterEach 清场，不污染注册表） */
const PREFIX = "mcp__snapreg__";

const makeDef = (name: string): ToolDefinition => ({
  name,
  description: "快照化契约测试工具",
  parameters: { type: "object" },
  kind: "read",
  execute: async () => "ok",
});

afterEach(() => {
  unregisterTools(PREFIX);
});

describe("tool-registry 请求级快照化（B2 Task 1）", () => {
  it("① 快照隔离：getDefinitions 每次返回新数组，register/unregister 后旧快照冻结", () => {
    // t0：注册前拿快照 a
    const a = registry.getDefinitions();
    const aLen = a.length;

    // t1：注册新工具——a 不含新工具，新快照含
    registerTools([makeDef(`${PREFIX}t1`)]);
    expect(a.some((d) => d.name === `${PREFIX}t1`)).toBe(false);
    expect(
      registry.getDefinitions().some((d) => d.name === `${PREFIX}t1`),
    ).toBe(true);

    // t2：拿快照 b（此刻 t1 在场）后注销——b 仍含被注销工具，新快照不含
    const b = registry.getDefinitions();
    expect(b.some((d) => d.name === `${PREFIX}t1`)).toBe(true);
    const removed = unregisterTools(PREFIX);
    expect(removed).toBe(1);
    expect(b.some((d) => d.name === `${PREFIX}t1`)).toBe(true);
    expect(
      registry.getDefinitions().some((d) => d.name === `${PREFIX}t1`),
    ).toBe(false);
    // 快照 a 长度始终冻结在 t0
    expect(a).toHaveLength(aLen);
    // 数组引用每次新建；元素引用共享（浅拷贝不深拷贝）
    expect(registry.getDefinitions()).not.toBe(registry.getDefinitions());
    const builtin = registry.find("bash");
    expect(builtin).toBeDefined();
    expect(registry.getDefinitions()).toContain(builtin);
    expect(a).toContain(builtin);
  });

  it("② unregisterTools 返回移除数量（语义不变）", () => {
    registerTools([makeDef(`${PREFIX}t1`), makeDef(`${PREFIX}t2`)]);
    expect(unregisterTools(PREFIX)).toBe(2);
    // 幂等：无匹配返回 0
    expect(unregisterTools(PREFIX)).toBe(0);
  });

  it("③ find 老名归一不受快照化影响（内置与动态注册工具同路归一）", () => {
    // 内置：老名 run_command 经 canonicalToolName 命中新名 bash
    expect(registry.find("run_command")?.name).toBe("bash");
    expect(registry.find("bash")?.name).toBe("bash");
    // 动态注册工具：老名 plan_create_item 归一新名 todo_write 命中
    registerTools([makeDef("todo_write")]);
    expect(registry.find("plan_create_item")?.name).toBe("todo_write");
    // 注册后老名归一路径照常；注销后 find 落空（快照化不影响归一路由）
    unregisterTools("todo_write");
    expect(registry.find("plan_create_item")).toBeUndefined();
  });

  it("④ 并发时序：两会话先后取快照，注册+注销交错，各自冻结在获取时点", () => {
    // t1：会话 A 装配（X 在场）
    registerTools([makeDef(`${PREFIX}t1`)]);
    const sessionA = registry.getDefinitions();

    // t2：MCP 重连注销 X（模拟另一会话路径的注册表面突变）
    unregisterTools(PREFIX);

    // t3：会话 B 装配（X 不在场）后 X2 注册
    const sessionB = registry.getDefinitions();
    registerTools([makeDef(`${PREFIX}t2`)]);
    const sessionC = registry.getDefinitions();

    // 三快照互不串扰，各自反映获取时点状态
    expect(sessionA.some((d) => d.name === `${PREFIX}t1`)).toBe(true);
    expect(sessionB.some((d) => d.name === `${PREFIX}t1`)).toBe(false);
    expect(sessionB.some((d) => d.name === `${PREFIX}t2`)).toBe(false);
    expect(sessionC.some((d) => d.name === `${PREFIX}t2`)).toBe(true);
    // 相互隔离：sessionA 快照仍冻结含 t1，即便注册表此刻只有 t2
    expect(sessionA.some((d) => d.name === `${PREFIX}t2`)).toBe(false);
    expect(
      registry.getDefinitions().some((d) => d.name === `${PREFIX}t1`),
    ).toBe(false);
  });
});
