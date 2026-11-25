// tests/ai/graph-node-overflow.test.ts
// A3 批 Task 4 / C3-a：desktop 装配层 writeRunAsset port 落盘直证——
// 装配模块加载即 install 进程级单例，经 @tianshu/core 的 graphExecutor()
// 取 port（测试与装配层同 alias 消费 packages/tianshu-core/src，同模块
// 实例）；真实 fs 写 TIANSHU_DATA_ROOT 隔离根（tests/setup.ts）下
// workflow-assets（临时根全新，同步证 recursive mkdir）；失败面（路径
// 前缀撞既有文件 ENOTDIR）吞错返回 null——降级语义，外置绝不炸 run。
// mock 前导沿用 graph-executor.test.ts 同源装配链（vi.mock 按解析后
// 模块 ID 拦截，与 import 写法无关）。
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";

vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`) },
}));
const emitAutomationChangedMock = vi.hoisted(() => vi.fn());
vi.mock("../../electron/domains/ai/automation/automation-change-bus", () => ({
  emitAutomationChanged: emitAutomationChangedMock,
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    automationRun: { create: vi.fn(), update: vi.fn() },
    automationTask: { update: vi.fn() },
    graphRunNode: {
      // C3-b 环图轮次：findNodeRounds port 读现存行数（本测不执行 run，
      // 装配面闭包晚绑定——mock 面保持与同源装配链一致）
      upsert: vi.fn(),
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
vi.mock("@langchain/langgraph/prebuilt", () => ({
  createReactAgent: vi.fn(),
  ToolNode: class MockToolNode {
    tools: unknown[] = [];
  },
}));

// 装配层（模块加载即 installGraphExecutor——writeRunAsset 由此可达）
import "../../electron/domains/ai/orchestration/graph-executor";
import { graphExecutor } from "@tianshu/core";
import { workflowAssetsDir } from "../../electron/commons/paths";

/** 取装配层 writeRunAsset port（缺席即装配缺口，测试失败） */
function port(): (relPath: string, content: string) => Promise<string | null> {
  const writeRunAsset = graphExecutor().writeRunAsset;
  if (!writeRunAsset) {
    throw new Error("desktop 装配层未实现 writeRunAsset port");
  }
  return writeRunAsset;
}

describe("desktop 装配层 writeRunAsset（C3-a 外置落盘）", () => {
  it("全量落盘 workflow-assets 并返回绝对路径（含 recursive mkdir）", async () => {
    const writeRunAsset = port();
    const content = "x".repeat(3000); // 量级无关紧要：port 不做长度判定
    const absPath = await writeRunAsset(
      "run-assets/9/node-llm-output.txt",
      content,
    );
    // 返回绝对路径：与 workflowAssetsDir() 拼接一致（隔离临时根下
    // dev/workflow-assets，目录树全新——递归建目录同步得证）
    expect(absPath).toBe(
      path.join(workflowAssetsDir(), "run-assets/9/node-llm-output.txt"),
    );
    expect(path.isAbsolute(absPath as string)).toBe(true);
    expect(await fs.readFile(absPath as string, "utf8")).toBe(content);
  });

  it("落盘失败吞错返回 null（降级截断语义，外置绝不炸 run）", async () => {
    const writeRunAsset = port();
    // 前缀撞既有文件：…/collide.txt 已是文件，其下再建子路径 → ENOTDIR
    await writeRunAsset("run-assets/9/collide.txt", "先占位");
    const absPath = await writeRunAsset(
      "run-assets/9/collide.txt/node-output.txt",
      "y",
    );
    expect(absPath).toBeNull();
  });
});
