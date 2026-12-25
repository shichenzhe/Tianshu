/**
 * lastRunsByGraph 的真库用例（工作流列表第 1 批）：替身那一份断的是口径与归并，这里
 * 断两条查询在 SQLite 上真的取得到行——groupBy 回传的最大起始时间是 Date，再按它
 * 等值取整行取得到同一条；图有起始时间不同的多条运行时取的是最近那一条（替身的
 * groupBy 是手写的，分不出最近与最早）。临时数据根上的真库（tests/setup.ts），跑迁移
 * 建表，不用替身（electron / Log 为桩），不改 ~/.tianshu。先例 tests/ai/rm-acceptance.test.ts。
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

import { Constants } from "../../electron/Constants";
import prisma from "../../electron/commons/prisma-client";
import { runMigrations } from "../../electron/infrastructure/migrations/runner";
import { lastRunsByGraph } from "../../electron/domains/ai/orchestration/graph-last-run";

const AT = new Date("2026-12-25T08:00:00.000Z");

/** 建一个图，返回 id */
async function graphId(name: string): Promise<number> {
  const graph = await prisma.graphDefinition.create({
    data: { name, graphJson: "{}" },
  });
  return graph.id;
}

beforeAll(async () => {
  await runMigrations(Constants.DATABASE_VERSION);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("lastRunsByGraph（真库）", () => {
  it("每个图取最近的那一条：起始时间早的不算、子运行不算、定时任务的运行算、同一时刻取 id 大的、降级从轨迹现算", async () => {
    const [parent, scheduled, never] = await Promise.all([
      graphId("带子运行的图"),
      graphId("定时跑过的图"),
      graphId("没跑过的图"),
    ]);
    // 起始时间早 60 秒的顶层运行：这个图因此分得出「取最近」与「取最早」（groupBy
    // 取 _min 这类口径错会在这里红）；同一时刻取 id 大的仍由后面同刻的两条钉
    await prisma.automationRun.create({
      data: {
        graphId: scheduled,
        triggerType: "manual",
        status: "success",
        startedAt: new Date(AT.getTime() - 60_000),
        durationMs: 1,
      },
    });
    const earlier = await prisma.automationRun.create({
      data: {
        graphId: scheduled,
        taskId: 7,
        triggerType: "schedule",
        status: "success",
        startedAt: AT,
        durationMs: 3,
      },
    });
    const latest = await prisma.automationRun.create({
      data: {
        graphId: scheduled,
        triggerType: "webhook",
        status: "failed",
        startedAt: AT,
        durationMs: 5,
        error: "node:a x: y",
        graphTrace: JSON.stringify([
          {
            id: "a",
            name: "甲",
            status: "success",
            fallback: { code: "http_500", message: "x" },
          },
        ]),
      },
    });
    await prisma.automationRun.createMany({
      data: [
        {
          graphId: parent,
          triggerType: "subflow",
          status: "success",
          startedAt: new Date(AT.getTime() + 60_000),
        },
        {
          graphId: parent,
          triggerType: "manual",
          status: "success",
          startedAt: AT,
          durationMs: 1,
        },
      ],
    });
    const result = await lastRunsByGraph([parent, scheduled, never]);
    expect(result.has(never)).toBe(false);
    expect(result.get(parent)).toMatchObject({
      status: "success",
      durationMs: 1,
      startedAt: AT.toISOString(),
      degraded: false,
    });
    expect(result.get(scheduled)).toEqual({
      id: latest.id,
      status: "failed",
      startedAt: AT.toISOString(),
      durationMs: 5,
      error: "node:a x: y",
      degraded: true,
    });
    expect(earlier.id).toBeLessThan(latest.id);
  });
});
