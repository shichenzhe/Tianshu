/**
 * 迁移 v21 的三列经模型面写读（真库）：钉住「生成的 Prisma 客户端已随 schema 重新
 * 生成」——替身测试与迁移重放都看不到「客户端不认识新列」这种漏。另钉降级判定的
 * 两份实现（core 与渲染层）结论相同。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// 失败即停闸（早于一切 import 的副作用）：数据根由 tests/setup.ts 指到临时目录——
// 环境变量缺席时路径解析会落到真实的 ~/.tianshu
const dataRoot = vi.hoisted(() => {
  const root = process.env.TIANSHU_DATA_ROOT;
  if (!root) {
    throw new Error(
      "真库测试要求 TIANSHU_DATA_ROOT 指向临时数据根（tests/setup.ts 负责）",
    );
  }
  return root;
});

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn(() => `${dataRoot}/electron-user-data`),
    getAppPath: vi.fn(() => `${dataRoot}/electron-app`),
    isPackaged: false,
    getName: vi.fn(() => "tianshu"),
    getVersion: vi.fn(() => "0.0.0-test"),
    on: vi.fn(),
  },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
}));

vi.mock("../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import prisma from "../../electron/commons/prisma-client";
import { Constants } from "../../electron/Constants";
import { runMigrations } from "../../electron/infrastructure/migrations/runner";
import { isDegradedTraceEntry } from "@tianshu/core";
import { isDegradedEntry } from "../../src-react/domains/ai/orchestration/lib/trace-degrade";

beforeAll(async () => {
  await runMigrations(Constants.DATABASE_VERSION);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("v21 的三列（真库）", () => {
  it("运行行带 inputJson 与 degraded 写读；图带 runPresetsJson 写读；缺省是空与 false", async () => {
    const graph = await prisma.graphDefinition.create({
      data: {
        name: "记忆",
        graphJson: "{}",
        runPresetsJson: '{"lastInput":null,"presets":[]}',
      },
    });
    expect(graph.runPresetsJson).toBe('{"lastInput":null,"presets":[]}');
    const withInput = await prisma.automationRun.create({
      data: {
        graphId: graph.id,
        triggerType: "manual",
        status: "running",
        inputJson: '{"q":"x"}',
        degraded: true,
      },
    });
    expect(withInput).toMatchObject({
      inputJson: '{"q":"x"}',
      degraded: true,
    });
    const plain = await prisma.automationRun.create({
      data: { graphId: graph.id, triggerType: "manual", status: "running" },
    });
    expect(plain).toMatchObject({ inputJson: null, degraded: false });
  });

  it("两条索引在库上", async () => {
    const rows = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM pragma_index_list('automationRun')",
    );
    expect(rows.map((row) => row.name)).toEqual(
      expect.arrayContaining([
        "automationRun_graphId_triggerType_taskId_startedAt_idx",
        "automationRun_taskId_startedAt_idx",
      ]),
    );
  });
});

describe("降级判定的两份实现", () => {
  it("core 的 isDegradedTraceEntry 与渲染层的 isDegradedEntry 对同一组条目结论相同", () => {
    const fallback = { code: "timeout", message: "超时" };
    const entries = [
      { status: "success", fallback },
      { status: "success" },
      { status: "failed", fallback },
      { status: "skipped" },
      { status: "interrupted" },
    ] as const;
    for (const entry of entries) {
      expect(isDegradedTraceEntry(entry)).toBe(isDegradedEntry(entry));
    }
    expect(isDegradedTraceEntry(entries[0]!)).toBe(true);
  });
});
