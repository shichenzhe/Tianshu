// tests/ai/graph-checkpoint-store.test.ts
// A1 批 Task 2（2026-11-25）：checkpoints.db 独立库装配层——懒建单例/幂等/
// deleteThreadByRun 反解与删除/关闭幂等单元行为 + executor 集成（装配层经
// graphCompileOptions port 注入真 SqliteSaver，两节点图跑通后 checkpoints
// 表有 thread 行，thread 清理联动可见）。库文件落 tests/setup.ts 隔离的
// TIANSHU_DATA_ROOT 临时根（better-sqlite3 经 vitest alias 吃 .native-node
// node-ABI 副本——双 ABI 根治体系）。
import { describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`) },
}));
vi.mock("../../electron/domains/ai/automation/automation-change-bus", () => ({
  emitAutomationChanged: vi.fn(),
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    // runId 9（graph-executor.test.ts 同款桩）——thread 即 graph-5-run-9
    automationRun: { create: vi.fn(async () => ({ id: 9 })), update: vi.fn() },
    automationTask: { update: vi.fn() },
    model: {
      findUnique: vi.fn(async () => ({
        id: 1,
        providerId: 2,
        modelId: "test-model",
      })),
    },
    provider: {
      findUnique: vi.fn(async () => ({
        id: 2,
        type: "openai-compatible",
        baseUrl: "http://localhost:9",
        apiKey: "k",
        extraHeaders: null,
      })),
    },
    graphRunNode: {
      upsert: vi.fn(async () => ({ id: 1 })),
      count: vi.fn(async () => 0),
    },
  },
}));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
vi.mock("../../electron/domains/ai/agent/skill-loader", () => ({
  loadSkills: vi.fn(() => []),
}));

const modelMock = { invoke: vi.fn() };
vi.mock(
  "../../electron/domains/ai/orchestration/langchain-model-factory",
  () => ({
    createChatModel: vi.fn(() => modelMock),
  }),
);

import Database from "better-sqlite3";
import {
  checkpointsDbPath,
  workflowAssetsDir,
} from "../../electron/commons/paths";
import {
  closeCheckpointStore,
  deleteThreadByRun,
  getCheckpointSaver,
  purgeRunExternals,
  threadIdOfRun,
} from "../../electron/domains/ai/orchestration/checkpoint-store";
import { executeGraphRun } from "../../electron/domains/ai/orchestration/graph-executor";

/** 直连检查用第二连接（与 store 单例连接独立，SQLite 多连接常态；用毕
 * 即关——Windows 打开句柄会阻 setup.ts 退出清场） */
const threadRowCount = (threadId: string): number => {
  const db = new Database(checkpointsDbPath());
  try {
    return Number(
      db
        .prepare("SELECT COUNT(*) AS c FROM checkpoints WHERE thread_id = ?")
        .get(threadId)!.c,
    );
  } finally {
    db.close();
  }
};

/** 直连写入（同上用毕即关） */
const execProbe = (sql: string): void => {
  const db = new Database(checkpointsDbPath());
  try {
    db.exec(sql);
  } finally {
    db.close();
  }
};

/** 两节点直链图（research → report，均 text 输出——不依赖分支桩） */
const graph = {
  id: 5,
  name: "demo",
  graphJson: JSON.stringify({
    version: 1,
    inputSchema: { topic: "string" },
    nodes: [
      {
        id: "research",
        name: "调研",
        kind: "llm",
        modelId: 1,
        prompt: "调研 {{input.topic}}",
        tools: false,
        outputMode: "text",
      },
      {
        id: "report",
        name: "成文",
        kind: "llm",
        modelId: 1,
        prompt: "基于 {{nodes.research.output}} 成文",
        tools: false,
        outputMode: "text",
      },
    ],
    edges: [
      { from: "research", to: "report" },
      { from: "report", to: "END" },
    ],
  }),
  version: 1,
  enabled: true,
  userId: 1,
  createdAt: new Date(),
  updatedAt: new Date(),
} as never;

describe("executor 集成：装配层注入真 SqliteSaver（A1 批 Task 2）", () => {
  it("两节点图跑通且 checkpoints 表有 thread 行（graph-5-run-9）", async () => {
    modelMock.invoke
      .mockResolvedValueOnce({ content: "调研结论" })
      .mockResolvedValueOnce({ content: "最终报告" });
    const status = await executeGraphRun({
      graph,
      task: null,
      inputs: { topic: "AI" },
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
      workspace: { id: 9, directoryPath: null },
    });
    expect(status).toBe("success");
    expect(existsSync(checkpointsDbPath())).toBe(true);
    expect(threadRowCount("graph-5-run-9")).toBeGreaterThan(0);
  });

  it("deleteThreadByRun 清该 run 的 thread（thread_id 可反解）", async () => {
    expect(threadRowCount("graph-5-run-9")).toBeGreaterThan(0);
    await deleteThreadByRun(5, 9);
    expect(threadRowCount("graph-5-run-9")).toBe(0);
  });
});

// —— 单元面（依赖上方集成已驱动 saver.setup 建表：同文件顺序执行，库文件
// 与单例连接跨 describe 复用；关闭/重开用例自行恢复现场）——

describe("checkpoint-store 单元", () => {
  it("threadIdOfRun 映射与 executor invoke 注入一致（graph-{graphId}-run-{runId} 可反解）", () => {
    expect(threadIdOfRun(5, 9)).toBe("graph-5-run-9");
    expect(threadIdOfRun(12, 345)).toMatch(/^graph-(\d+)-run-(\d+)$/);
    const parsed = /^graph-(\d+)-run-(\d+)$/.exec(threadIdOfRun(12, 345))!;
    expect(parsed.slice(1).map(Number)).toEqual([12, 345]);
  });

  it("懒建单例：重复访问同一 saver 实例（不重建连接）", () => {
    const first = getCheckpointSaver();
    expect(getCheckpointSaver()).toBe(first);
  });

  it("close 幂等；关闭后重开为全新连接（老连接已关不炸）", () => {
    const first = getCheckpointSaver();
    closeCheckpointStore();
    closeCheckpointStore();
    const second = getCheckpointSaver();
    expect(second).not.toBe(first);
    // 重开后 thread 清理照常可用（setup 幂等，既有数据仍在）
    expect(() => deleteThreadByRun(5, 9)).not.toThrow();
  });

  it("purgeRunExternals：删 checkpoint thread + run-assets 外置目录；graphId null 只删目录", async () => {
    // thread 侧：给 graph-5-run-12 造一行（graph-5-run-13 不造——prompt run
    // 无 thread），经直连插入（表结构已由集成段 setup 建立）
    execProbe(
      "INSERT OR REPLACE INTO checkpoints (thread_id, checkpoint_ns, checkpoint_id) VALUES ('graph-5-run-12', '', 'stub-1')",
    );
    // 资产侧：run-assets/12 与 13 各造一目录一文件
    const assetsRoot = path.join(workflowAssetsDir(), "run-assets");
    for (const runId of [12, 13]) {
      const dir = path.join(assetsRoot, String(runId));
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        path.join(dir, "node-collect-output-r1.txt"),
        "x".repeat(10),
      );
    }

    await purgeRunExternals([
      { id: 12, graphId: 5 },
      { id: 13, graphId: null },
    ]);

    expect(threadRowCount("graph-5-run-12")).toBe(0);
    expect(existsSync(path.join(assetsRoot, "12"))).toBe(false);
    expect(existsSync(path.join(assetsRoot, "13"))).toBe(false);
    // 保留 run 的 thread 不受波及（集成段 thread 已在上文删净，此处以
    // graph-5-run-9 无行 + 不炸为下界断言）
    await expect(purgeRunExternals([])).resolves.toBeUndefined();
  });

  it("deleteThreadByRun 对无表/无 thread 的库静默无操作", async () => {
    // 现库表已建：直接断言目标无行时删除为 no-op
    await expect(deleteThreadByRun(999, 999)).resolves.toBeUndefined();
    expect(threadRowCount("graph-999-run-999")).toBe(0);
  });

  it("清理面惰性：库文件缺席时 deleteThreadByRun 零落盘（不物化空库，review F-4）", async () => {
    closeCheckpointStore();
    rmSync(checkpointsDbPath(), { force: true });

    await deleteThreadByRun(5, 9);

    expect(existsSync(checkpointsDbPath())).toBe(false);
  });
});
