// tests/ai/automation-runner.test.ts
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// 传递依赖 resolve-attachments 的 skillsRootDir 惰性读 app.getPath
// ("userData")，照 chat.service.test.ts 先例 mock electron（无断言涉及）
vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`) },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    workspace: { findUnique: vi.fn() },
    model: { findUnique: vi.fn() },
    provider: { findUnique: vi.fn() },
    // 审批记忆查表（2026-11-01 审查批）：rememberedToolOf 消费
    toolPermission: { findMany: vi.fn(async () => []) },
    // 子系统 E：项目指令查询（全局任务不触达，项目任务按需 stub）
    project: { findUnique: vi.fn() },
    session: { create: vi.fn(), update: vi.fn() },
    message: { create: vi.fn() },
    automationRun: { create: vi.fn(), update: vi.fn() },
    automationTask: { update: vi.fn() },
    // 监控埋点（automation parity 批 Task 1）：recordLlmCall 消费面
    llmCallEvent: { create: vi.fn(async () => ({})) },
    // 校准 EMA 状态即写（校准持久化批 Task 2）：saveCalibrationState 消费面
    llmCalibration: { upsert: vi.fn(async () => ({})) },
    // targetKind=graph 分流：图存在性查询
    graphDefinition: { findUnique: vi.fn() },
  },
}));
// graph 分流单测隔离：executor 整模块 stub（真实链路由 graph-executor.test.ts
// 覆盖），runner 用例只断言分流参数与失败语义
vi.mock("../../electron/domains/ai/orchestration/graph-executor", () => ({
  executeGraphRun: vi.fn(async () => "success"),
}));
// Log 顶层读 app.getPath("userData")（winston 目录），vitest 里 import 即崩——
// 照 Task 3/5 mock 三件套先例补（断言不涉及 Log，零改动）
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));
// 凭证列解密收口（批1A）：master-key 固定替身密钥（明文行经
// isEncryptedField 短路不会触达，既有用例零影响）；createChatModel 捕获
// 构造参数（apiKey 断言锚，替身不触网）
vi.mock("../../electron/domains/security/master-key", () => ({
  getMasterKey: async () => Buffer.alloc(32, 0xab),
  isMasterKeyDegraded: () => false,
  resetMasterKeyCacheForTest: () => {},
}));
vi.mock(
  "../../electron/domains/ai/orchestration/langchain-model-factory",
  () => ({
    createChatModel: vi.fn(() => ({ invoke: vi.fn() })),
  }),
);
vi.mock("../../electron/domains/ai/chat/chat.service", () => ({
  runChatStream: vi.fn(),
}));
// loadSkills 默认行为同先前空清单；vi.fn 化供引用注入用例按需覆写
// （技能聚焦用例改返回 A/B 清单，既有用例不受影响）
vi.mock("../../electron/domains/ai/agent/skill-loader", () => ({
  loadSkills: vi.fn(() => []),
}));
// 引用注入测试基建(brief mock 组合指示)：workspace-files 整模块 stub
// (resolveFilePath 拼接 + readWorkspaceFile 按用例覆写)；fs/promises 仅替
// readFile——runner 走 defaultResolveDeps.readSkillFile(fs.readFile)，技能
// 正文内容经此注入。importActual 保留 stat/writeFile 等(测试图内
// file-tools 仍引用，仅在工具 execute 时调用，此处不被触达)
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  const readFile = vi.fn();
  return { ...actual, readFile, default: { ...actual, readFile } };
});
vi.mock("../../electron/domains/ai/chat/workspace-files", () => ({
  resolveFilePath: (dir: string, rel: string) => `${dir}/${rel}`,
  readWorkspaceFile: vi.fn(),
}));

import fs from "node:fs/promises";
import prisma from "../../electron/commons/prisma-client";
import Log from "../../electron/commons/Log";
import { runChatStream } from "../../electron/domains/ai/chat/chat.service";
import { createChatModel } from "../../electron/domains/ai/orchestration/langchain-model-factory";
import {
  calibrationRatio,
  clearCatalogOverlay,
  encryptField,
  modelFamilyKey,
  recordUsageSample,
  registerCatalogOverlay,
  resetTokenCountingForTests,
} from "@tianshu/core";
import { loadSkills } from "../../electron/domains/ai/agent/skill-loader";
import { buildSystemPrompt } from "../../electron/domains/ai/agent/skill-prompt";
import { readWorkspaceFile } from "../../electron/domains/ai/chat/workspace-files";
import { executeGraphRun } from "../../electron/domains/ai/orchestration/graph-executor";
import {
  replaceVariables,
  extractUsage,
  executeTask,
} from "../../electron/domains/ai/automation/automation-runner";

describe("replaceVariables", () => {
  it("三个变量全部替换(2026-09-06 为周日)", () => {
    const out = replaceVariables(
      "今天 {{date}} 星期{{weekday}} {{time}}",
      new Date("2026-09-06T09:05:00"),
    );
    expect(out).toBe("今天 2026-09-06 星期日 09:05");
  });
  it("无变量原样返回", () => {
    expect(replaceVariables("plain", new Date())).toBe("plain");
  });
});

describe("extractUsage", () => {
  it("从 usage 块取 input/output;无块返回 undefined", () => {
    expect(
      extractUsage([
        { type: "text", text: "hi" },
        { type: "usage", input: 12, output: 34 },
      ] as never),
    ).toEqual({ promptTokens: 12, completionTokens: 34 });
    expect(
      extractUsage([{ type: "text", text: "hi" }] as never),
    ).toBeUndefined();
  });

  // automation parity 批 Task 1（⑤）：usage 块缓存计量字段透传（可选——
  // 旧块/非缓存族缺席不产生键），双端同构（server spec 同款锚）
  it("usage 块含缓存字段时透传；缺席时不产生缓存键", () => {
    expect(
      extractUsage([
        {
          type: "usage",
          input: 12,
          output: 34,
          cacheReadTokens: 7,
          cacheCreationTokens: 9,
        },
      ] as never),
    ).toEqual({
      promptTokens: 12,
      completionTokens: 34,
      cacheReadTokens: 7,
      cacheCreationTokens: 9,
    });
    expect(
      extractUsage([{ type: "usage", input: 1, output: 2 }] as never),
    ).toEqual({ promptTokens: 1, completionTokens: 2 });
  });
});

/** executeTask 用例共用任务行（automationTask 表形状） */
const taskRow = {
  id: 1,
  name: "t",
  prompt: "p",
  workspaceId: 9,
  modelId: 1,
  temperature: 0.7,
  targetKind: "prompt",
  graphId: null,
  eventJson: null,
  userId: 7,
  scheduleJson: '{"mode":"periodic","kind":"daily","time":"09:00"}',
  scheduleText: "每天 09:00",
  startAt: null,
  endAt: null,
  missedPolicy: "skip",
  enabled: true,
  status: "active",
  statusNote: null,
  lastRunAt: null,
  nextRunAt: null,
  templateSlug: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};

/** once 任务行(advanceTask 终态语义用例:成功才 expired,失败留待重试扫描)。
 * runAt 相对真实时钟动态取过去时刻:nextRunAt=null 断言(需 runAt ≤ now)
 * 不依赖固定日历日期,任意时间运行均稳定 */
const onceRow = {
  ...taskRow,
  scheduleJson: JSON.stringify({
    mode: "periodic",
    kind: "once",
    runAt: new Date(Date.now() - 60_000).toISOString(),
  }),
};

describe("executeTask 失败短路", () => {
  it("workspace 缺失 → run failed(workspace_missing) + task error", async () => {
    const { executeTask } =
      await import("../../electron/domains/ai/automation/automation-runner");
    vi.mocked(prisma.workspace.findUnique).mockResolvedValue(null);
    // create 桩缺省 resolve undefined 会让 run.id 直接抛——补桩(仅 mock 值,断言零改动)
    vi.mocked(prisma.automationRun.create).mockResolvedValue({
      id: 1,
    } as never);
    await executeTask(taskRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(prisma.automationRun.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ taskId: 1, status: "running" }),
      }),
    );
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "failed",
          error: "workspace_missing",
          finishedAt: expect.any(Date),
        }),
      }),
    );
    expect(prisma.automationTask.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "error",
          enabled: false,
          statusNote: "workspace_missing",
        }),
      }),
    );
    expect(runChatStream).not.toHaveBeenCalled();
  });
});

/** targetKind=graph 任务行（分流用例共用；graphId=5） */
const graphTask = { ...taskRow, targetKind: "graph" as const, graphId: 5 };

/** graph 分流共用前置：workspace 存在；图存在性缺省 null（按用例覆写） */
function stubGraphTaskWorkspace() {
  vi.mocked(prisma.automationRun.create).mockResolvedValue({
    id: 1,
  } as never);
  vi.mocked(prisma.workspace.findUnique).mockResolvedValue({
    id: 9,
    directoryPath: null,
  } as never);
  vi.mocked(prisma.graphDefinition.findUnique).mockResolvedValue(null);
}

describe("executeTask targetKind=graph 分流", () => {
  it("运行前图被删 → run failed(graph_missing) + task error 停调度，不进执行器", async () => {
    stubGraphTaskWorkspace();
    vi.mocked(executeGraphRun).mockClear();
    const out = await executeTask(graphTask as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(out).toBe("failed");
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "failed",
          error: "graph_missing",
        }),
      }),
    );
    expect(prisma.automationTask.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "error",
          enabled: false,
          statusNote: "graph_missing",
        }),
      }),
    );
    expect(executeGraphRun).not.toHaveBeenCalled();
  });

  it("图存在且 enabled → 分流 executeGraphRun，run 行由执行器落库不重复建", async () => {
    stubGraphTaskWorkspace();
    vi.mocked(prisma.graphDefinition.findUnique).mockResolvedValue({
      id: 5,
      name: "demo",
      enabled: true,
    } as never);
    vi.mocked(executeGraphRun).mockClear();
    vi.mocked(prisma.automationRun.create).mockClear();
    const abort = new AbortController().signal;
    const out = await executeTask({ ...graphTask, projectId: 11 } as never, {
      triggerType: "schedule",
      attempt: 2,
      abort,
      inputs: { topic: "AI" },
    });
    expect(out).toBe("success");
    expect(executeGraphRun).toHaveBeenCalledTimes(1);
    expect(executeGraphRun).toHaveBeenCalledWith(
      expect.objectContaining({
        graph: expect.objectContaining({ id: 5 }),
        task: expect.objectContaining({ id: 1, projectId: 11 }),
        inputs: { topic: "AI" },
        triggerType: "schedule",
        attempt: 2,
        abort,
        workspace: { id: 9, directoryPath: null },
      }),
    );
    // run 行交执行器落库（防同次执行出现两条 run 记录）
    expect(prisma.automationRun.create).not.toHaveBeenCalled();
  });

  it("图被禁用 → run failed(graph_disabled)，不进执行器、不停调度", async () => {
    stubGraphTaskWorkspace();
    vi.mocked(prisma.graphDefinition.findUnique).mockResolvedValue({
      id: 5,
      name: "demo",
      enabled: false,
    } as never);
    vi.mocked(executeGraphRun).mockClear();
    vi.mocked(prisma.automationTask.update).mockClear();
    const out = await executeTask(graphTask as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(out).toBe("failed");
    expect(executeGraphRun).not.toHaveBeenCalled();
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "failed",
          error: "graph_disabled",
        }),
      }),
    );
    // 图禁用是用户主动状态（非系统故障）：任务不置 error 停调度
    expect(prisma.automationTask.update).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ enabled: false }),
      }),
    );
  });
});

describe("executeTask 成功路径", () => {
  it("prompt runner 写运行空间与任务会话分组", async () => {
    const executeTask = await stubOnceHappyPath();
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);

    await executeTask({ ...taskRow, id: 11, workspaceId: 23 } as never, {
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
    });

    const session = vi
      .mocked(prisma.session.create)
      .mock.calls.at(-1)?.[0].data;
    const run = vi
      .mocked(prisma.automationRun.create)
      .mock.calls.at(-1)?.[0].data;
    expect(session.automationTaskId).toBe(11);
    expect(run.workspaceId).toBe(23);
    vi.mocked(prisma.message.create).mockClear();
  });

  it("run 终态 update 关联 sessionId 且 status=success(spec §4 步骤7/§5 跳转)", async () => {
    const { executeTask } =
      await import("../../electron/domains/ai/automation/automation-runner");
    vi.mocked(prisma.automationRun.create).mockResolvedValue({
      id: 1,
    } as never);
    vi.mocked(prisma.workspace.findUnique).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
    vi.mocked(prisma.model.findUnique).mockResolvedValue({
      id: 1,
      providerId: 2,
      modelId: "gpt-test",
    } as never);
    vi.mocked(prisma.provider.findUnique).mockResolvedValue({
      type: "openai-compatible",
      baseUrl: "https://api.test/v1",
      apiKey: "k",
      extraHeaders: null,
    } as never);
    vi.mocked(prisma.session.create).mockResolvedValue({ id: 99 } as never);
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    await executeTask(taskRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    // 执行会话归属用户（漏写会致 listAll where userId 滤掉——运行历史
    // 「查看会话」跳转空态）：task.userId 透传
    expect(prisma.session.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ userId: 7 }),
      }),
    );
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sessionId: 99,
          status: "success",
        }),
      }),
    );
    expect(prisma.message.create).toHaveBeenCalledTimes(2);
  });

  it("provider 行 apiKey 为 enc:v1: 密文 → createChatModel 收到解密明文（批1A 收口）", async () => {
    const { executeTask } =
      await import("../../electron/domains/ai/automation/automation-runner");
    const key = Buffer.alloc(32, 0xab);
    const plain = "sk-plain-wire-123";
    vi.mocked(prisma.automationRun.create).mockResolvedValue({
      id: 1,
    } as never);
    vi.mocked(prisma.workspace.findUnique).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
    vi.mocked(prisma.model.findUnique).mockResolvedValue({
      id: 1,
      providerId: 2,
      modelId: "gpt-test",
    } as never);
    vi.mocked(prisma.provider.findUnique).mockResolvedValue({
      type: "openai-compatible",
      baseUrl: "https://api.test/v1",
      // 真实信封密文（AAD 绑定 provider.apiKey，master-key 替身同钥可解）
      apiKey: encryptField(key, "provider.apiKey", plain),
      extraHeaders: null,
    } as never);
    vi.mocked(prisma.session.create).mockResolvedValue({ id: 99 } as never);
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    await executeTask(taskRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(createChatModel).toHaveBeenCalledWith(
      expect.objectContaining({ apiKey: plain }),
      "gpt-test",
      expect.anything(),
    );
  });

  it("工具装配剔除 plan_*（定时任务无 projectId，注册表有也不进模型上下文）", async () => {
    const { executeTask } =
      await import("../../electron/domains/ai/automation/automation-runner");
    const { registerTools, unregisterTools } =
      await import("../../electron/domains/ai/agent/tool-registry");
    const probeTool = {
      name: "zz_probe_read",
      description: "探针",
      parameters: z.object({}),
      kind: "read",
      execute: async () => "",
    } as never;
    const planStub = {
      name: "todo_read",
      description: "项目计划",
      parameters: z.object({}),
      kind: "read",
      execute: async () => "",
    } as never;
    unregisterTools("plan_");
    registerTools([probeTool, planStub]);
    try {
      vi.mocked(prisma.automationRun.create).mockResolvedValue({
        id: 1,
      } as never);
      vi.mocked(prisma.workspace.findUnique).mockResolvedValue({
        id: 9,
        // 非空目录路径 → collectTools 全量注入分支（mcp-only 分支会滤掉探针）
        directoryPath: "/tmp/probe-ws",
      } as never);
      vi.mocked(prisma.model.findUnique).mockResolvedValue({
        id: 1,
        providerId: 2,
        modelId: "gpt-test",
      } as never);
      vi.mocked(prisma.provider.findUnique).mockResolvedValue({
        type: "openai-compatible",
        baseUrl: "https://api.test/v1",
        apiKey: "k",
        extraHeaders: null,
      } as never);
      vi.mocked(prisma.session.create).mockResolvedValue({ id: 99 } as never);
      vi.mocked(runChatStream).mockResolvedValue({
        blocks: [{ type: "text", text: "ok" }],
      } as never);
      await executeTask(taskRow as never, {
        triggerType: "schedule",
        attempt: 1,
        abort: new AbortController().signal,
      });
      const names = vi
        .mocked(runChatStream)
        .mock.calls.at(-1)?.[0]
        .toolDefinitions.map((def) => def.name);
      expect(names).toContain("zz_probe_read");
      expect(names?.filter((name) => name.startsWith("plan_"))).toEqual([]);
    } finally {
      // 清理探针注册，避免污染后续用例/其他测试文件的注册表
      unregisterTools("zz_probe_");
      unregisterTools("plan_");
    }
  });
});

/** once 终态两用例共用前置 stub(workspace/model/provider/session 均有效) */
async function stubOnceHappyPath() {
  const { executeTask } =
    await import("../../electron/domains/ai/automation/automation-runner");
  vi.mocked(prisma.automationRun.create).mockResolvedValue({ id: 1 } as never);
  vi.mocked(prisma.workspace.findUnique).mockResolvedValue({
    id: 9,
    directoryPath: null,
  } as never);
  vi.mocked(prisma.model.findUnique).mockResolvedValue({
    id: 1,
    providerId: 2,
    modelId: "gpt-test",
  } as never);
  vi.mocked(prisma.provider.findUnique).mockResolvedValue({
    type: "openai-compatible",
    baseUrl: "https://api.test/v1",
    apiKey: "k",
    extraHeaders: null,
  } as never);
  vi.mocked(prisma.session.create).mockResolvedValue({ id: 99 } as never);
  vi.mocked(prisma.automationTask.update).mockClear();
  return executeTask;
}

describe("executeTask once 终态(成功才 expired,失败留待重试)", () => {
  it("once 成功 → task status=expired 且 nextRunAt=null", async () => {
    const executeTask = await stubOnceHappyPath();
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    await executeTask(onceRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(prisma.automationTask.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "expired",
          nextRunAt: null,
          lastRunAt: expect.any(Date),
        }),
      }),
    );
  });
  it("once 非系统失败(stream 异常) → 不置 expired(nextRunAt=null 留给重试扫描)", async () => {
    const executeTask = await stubOnceHappyPath();
    vi.mocked(runChatStream).mockRejectedValue(new Error("ECONNRESET"));
    await executeTask(onceRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    const data = vi.mocked(prisma.automationTask.update).mock.calls[0]?.[0]
      .data;
    expect(data).toMatchObject({
      nextRunAt: null,
      lastRunAt: expect.any(Date),
    });
    expect(data).not.toHaveProperty("status");
  });
});

describe("executeTask 手动触发不消耗调度(manual 不推进调度字段)", () => {
  it("manual 成功 → run 照常收口 success,task 零推进(once 不 expired,nextRunAt/lastRunAt 不动)", async () => {
    const executeTask = await stubOnceHappyPath();
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    await executeTask(onceRow as never, {
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "success" }),
      }),
    );
    expect(prisma.automationTask.update).not.toHaveBeenCalled();
  });
  it("manual 非系统失败 → 同样零推进(once 不因测试失败被决策树提前回收)", async () => {
    const executeTask = await stubOnceHappyPath();
    vi.mocked(runChatStream).mockRejectedValue(new Error("ECONNRESET"));
    await executeTask(onceRow as never, {
      triggerType: "manual",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "failed" }),
      }),
    );
    expect(prisma.automationTask.update).not.toHaveBeenCalled();
  });
  it("对照:schedule 成功 → 推进调度字段(once 置 expired,见上「once 终态」用例)", async () => {
    const executeTask = await stubOnceHappyPath();
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    await executeTask(onceRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(prisma.automationTask.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "expired",
          nextRunAt: null,
        }),
      }),
    );
  });
});

describe("executeTask 权限接线(agent 回调随任务 accessMode 分流)", () => {
  it("full 任务 → fullAccess=true 且审批/工具放行;default 任务 → 全 false", async () => {
    const executeTask = await stubOnceHappyPath();
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    vi.mocked(runChatStream).mockClear();
    await executeTask({ ...taskRow, accessMode: "full" } as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    const fullAgent = vi.mocked(runChatStream).mock.calls[0]![0]!.agent!;
    expect(fullAgent.fullAccess()).toBe(true);
    await expect(fullAgent.requestApproval("t", "s")).resolves.toBe(true);
    await expect(fullAgent.isToolAllowed("write")).resolves.toBe(true);

    vi.mocked(runChatStream).mockClear();
    await executeTask({ ...taskRow, accessMode: "default" } as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    const defaultAgent = vi.mocked(runChatStream).mock.calls[0]![0]!.agent!;
    expect(defaultAgent.fullAccess()).toBe(false);
    await expect(defaultAgent.requestApproval("t", "s")).resolves.toBe(false);
    await expect(defaultAgent.isToolAllowed("write")).resolves.toBe(false);
  });
});

describe("executeTask 引用注入", () => {
  const wsTask = {
    ...taskRow,
    id: 2,
    prompt: "@daily.md 汇总",
    workspaceId: 9,
  };

  function stubOkWorkspace() {
    // run.id 桩(brief stubOkWorkspace 未列：vi.fn 缺省 resolve undefined
    // 会在 streamAndRecord 读 run.id 抛错，照既有用例补桩，断言零改动)
    vi.mocked(prisma.automationRun.create).mockResolvedValue({
      id: 1,
    } as never);
    vi.mocked(prisma.workspace.findUnique).mockResolvedValue({
      id: 9,
      name: "ws",
      directoryPath: "/ws",
    } as never);
    vi.mocked(prisma.model.findUnique).mockResolvedValue({
      id: 1,
      providerId: 1,
      modelId: "m",
    } as never);
    vi.mocked(prisma.provider.findUnique).mockResolvedValue({
      id: 1,
      type: "openai",
      baseUrl: "http://x",
      apiKey: "k",
      extraHeaders: null,
    } as never);
    vi.mocked(prisma.session.create).mockResolvedValue({ id: 77 } as never);
  }

  it("带文件引用的任务:user 消息含 [引用文件] 前缀块", async () => {
    stubOkWorkspace();
    vi.mocked(readWorkspaceFile).mockResolvedValue({
      kind: "text",
      content: "AAA",
      size: 3,
    } as never);
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    await executeTask(wsTask as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(prisma.message.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          role: "user",
          blocks: expect.stringContaining("[引用文件 daily.md]"),
        }),
      }),
    );
  });

  it("引用文件缺失 → run failed(attachment_missing)", async () => {
    stubOkWorkspace();
    vi.mocked(readWorkspaceFile).mockRejectedValue(new Error("ENOENT"));
    await executeTask(wsTask as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(prisma.automationRun.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "failed",
          error: expect.stringContaining("attachment_missing"),
        }),
      }),
    );
  });

  it("技能聚焦:⚡引用 → system 只含引用技能", async () => {
    stubOkWorkspace();
    // 被引用技能名须为纯 token 字符(⚡[\w-]+，CJK 不入 token)故名 "A"；
    // 未引用方保留 "B 技能"：聚焦失效时 system 必含该串，断言不落空
    vi.mocked(loadSkills).mockReturnValue([
      { name: "A", dir: "/s/a" },
      { name: "B 技能", dir: "/s/b" },
    ] as never);
    // defaultResolveDeps.readSkillFile 走 fs.readFile，技能正文经此注入
    vi.mocked(fs.readFile).mockResolvedValue("SKILL-A" as never);
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    // mock 跨用例累积，清calls保 [0] 为本次调用
    vi.mocked(runChatStream).mockClear();
    await executeTask({ ...wsTask, prompt: "⚡A 汇总" } as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    const call = vi.mocked(runChatStream).mock.calls[0]![0]!;
    expect(call.system).not.toContain("B 技能");
  });
});

describe("executeTask 项目化(子系统 E:会话归属+项目指令注入)", () => {
  /** 项目任务行(clone 共用行,projectId=11;不动既有用例的 taskRow) */
  const projectTask = { ...taskRow, projectId: 11 };

  it("项目任务:session.create 带 projectId 且 system prompt 注入项目指令", async () => {
    const executeTask = await stubOnceHappyPath();
    vi.mocked(prisma.project.findUnique).mockResolvedValue({
      systemPrompt: "# 角色：项目经理",
    } as never);
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    // mock 跨用例累积,清 calls 保证断言只看本次调用
    vi.mocked(prisma.project.findUnique).mockClear();
    vi.mocked(prisma.session.create).mockClear();
    await executeTask(projectTask as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(prisma.project.findUnique).toHaveBeenCalledWith({
      where: { id: 11 },
      select: { systemPrompt: true },
    });
    expect(prisma.session.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ projectId: 11 }),
      }),
    );
    expect(runChatStream).toHaveBeenCalledWith(
      expect.objectContaining({
        system: expect.stringContaining("# 角色：项目经理"),
      }),
    );
  });

  it("全局任务(projectId null):不查 project,会话 projectId 归一 null(行为不变)", async () => {
    const executeTask = await stubOnceHappyPath();
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    vi.mocked(prisma.project.findUnique).mockClear();
    vi.mocked(prisma.session.create).mockClear();
    await executeTask({ ...taskRow, projectId: null } as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(prisma.project.findUnique).not.toHaveBeenCalled();
    expect(prisma.session.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ projectId: null }),
      }),
    );
  });

  it("项目存在但指令空白:system 仅技能段(空白指令 trim 后不作 base)", async () => {
    const executeTask = await stubOnceHappyPath();
    vi.mocked(prisma.project.findUnique).mockResolvedValue({
      systemPrompt: "   ",
    } as never);
    // 无 ⚡ 引用 → skills=全量清单;system 应恰等于 buildSystemPrompt(undefined, skills)
    const skills = [
      {
        name: "A",
        description: "用途说明",
        dir: "/s/a",
        bodyPath: "/s/a/SKILL.md",
      },
    ];
    vi.mocked(loadSkills).mockReturnValue(skills as never);
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    vi.mocked(runChatStream).mockClear();
    await executeTask(projectTask as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(prisma.project.findUnique).toHaveBeenCalledWith({
      where: { id: 11 },
      select: { systemPrompt: true },
    });
    const call = vi.mocked(runChatStream).mock.calls[0]![0]!;
    expect(call.system).toBe(buildSystemPrompt(undefined, skills));
  });
});

describe("executeTask 调度相位重放 replayAt(批3A §6-1 错过补跑)", () => {
  /** 间隔 30 分钟任务行:重放断言 nextRunAt = replayAt + 30min */
  const intervalRow = {
    ...taskRow,
    scheduleJson: JSON.stringify({
      mode: "interval",
      value: 30,
      unit: "minute",
    }),
  };
  it("replayAt 传入 → advanceTask 按「仿佛在 replayAt 跑过」推进:lastRunAt=replayAt、nextRunAt=相位下一步", async () => {
    const executeTask = await stubOnceHappyPath();
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    const replayAt = new Date(Date.now() - 90 * 60_000);
    await executeTask(intervalRow as never, {
      triggerType: "catchUp",
      attempt: 1,
      abort: new AbortController().signal,
      replayAt,
    });
    const data = vi.mocked(prisma.automationTask.update).mock.calls[0]?.[0]
      .data;
    expect(data).toMatchObject({
      lastRunAt: replayAt,
      nextRunAt: new Date(replayAt.getTime() + 30 * 60_000),
    });
  });
  it("replayAt 缺省 → 常规推进(lastRunAt=now,既有行为不变)", async () => {
    const executeTask = await stubOnceHappyPath();
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    const before = Date.now();
    await executeTask(intervalRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    const data = vi.mocked(prisma.automationTask.update).mock.calls[0]?.[0]
      .data;
    const lastRunAt = data?.lastRunAt as Date;
    expect(lastRunAt.getTime()).toBeGreaterThanOrEqual(before);
    expect((data?.nextRunAt as Date).getTime()).toBe(
      lastRunAt.getTime() + 30 * 60_000,
    );
  });
  it("graph 分流透传 replayAt 给 executeGraphRun", async () => {
    stubGraphTaskWorkspace();
    vi.mocked(prisma.graphDefinition.findUnique).mockResolvedValue({
      id: 5,
      name: "demo",
      enabled: true,
    } as never);
    vi.mocked(executeGraphRun).mockClear();
    const { executeTask } =
      await import("../../electron/domains/ai/automation/automation-runner");
    const replayAt = new Date(Date.now() - 3_600_000);
    await executeTask(graphTask as never, {
      triggerType: "catchUp",
      attempt: 1,
      abort: new AbortController().signal,
      replayAt,
    });
    expect(executeGraphRun).toHaveBeenCalledWith(
      expect.objectContaining({ replayAt }),
    );
  });
});

// —— B2 批 Task 6（T3 review ⚠️-1 裁定并入）：automation 第五面 tools 能力
//    路由——catalog 显式 tools === false → collectTools 短路空集（模型收不
//    到 tools，纯聊天跑）+ Log.warn 一次/task run（streamAndRecord 每次 run
//    恰一次）；undefined（未收录）零拦截零变化（B4 Review Focus 4 同款
//    「只有显式否定才动作」）。谓词单源 @tianshu/core modelSupportsTools。
describe("executeTask tools 能力路由（B2 T6 第五面 gate）", () => {
  /** prompt 任务 happy path stub（「工具装配剔除 plan_*」用例同款） */
  async function stubGateHappyPath(modelSdkId: string) {
    const { executeTask } =
      await import("../../electron/domains/ai/automation/automation-runner");
    vi.mocked(prisma.automationRun.create).mockResolvedValue({
      id: 1,
    } as never);
    vi.mocked(prisma.workspace.findUnique).mockResolvedValue({
      id: 9,
      // 非空目录路径 → collectTools 全量注入分支（mcp-only 分支会滤掉探针）
      directoryPath: "/tmp/probe-ws",
    } as never);
    vi.mocked(prisma.model.findUnique).mockResolvedValue({
      id: 1,
      providerId: 2,
      modelId: modelSdkId,
    } as never);
    vi.mocked(prisma.provider.findUnique).mockResolvedValue({
      type: "openai-compatible",
      baseUrl: "https://api.test/v1",
      apiKey: "k",
      extraHeaders: null,
    } as never);
    vi.mocked(prisma.session.create).mockResolvedValue({ id: 99 } as never);
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    return executeTask;
  }

  it("tools:false 模型 → 零注入（toolDefinitions 空）+ warn 恰一次/task run", async () => {
    registerCatalogOverlay({ "no-tools-model": { tools: false } });
    try {
      const executeTask = await stubGateHappyPath("no-tools-model");
      vi.mocked(Log.warn).mockClear();
      await executeTask(taskRow as never, {
        triggerType: "schedule",
        attempt: 1,
        abort: new AbortController().signal,
      });
      const names = vi
        .mocked(runChatStream)
        .mock.calls.at(-1)?.[0]
        .toolDefinitions.map((def) => def.name);
      expect(names).toEqual([]);
      const warns = vi
        .mocked(Log.warn)
        .mock.calls.filter((call) =>
          String(call.join(" ")).includes("工具调用"),
        );
      expect(warns).toHaveLength(1);
      expect(String(warns[0].join(" "))).toContain("no-tools-model");
    } finally {
      clearCatalogOverlay();
    }
  });

  it("未收录模型（undefined）：零拦截零变化——工具照常注入且不 warn", async () => {
    const executeTask = await stubGateHappyPath("gpt-test");
    vi.mocked(Log.warn).mockClear();
    await executeTask(taskRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    const names = vi
      .mocked(runChatStream)
      .mock.calls.at(-1)?.[0]
      .toolDefinitions.map((def) => def.name);
    // read_skill 常驻（collectTools 头部注入）= 注入链未被 gate 拦截
    expect(names).toContain("read_skill");
    expect(names?.length).toBeGreaterThan(1);
    expect(
      vi
        .mocked(Log.warn)
        .mock.calls.filter((call) =>
          String(call.join(" ")).includes("工具调用"),
        ),
    ).toHaveLength(0);
  });
});

// —— automation parity 批 Task 1（2026-11-30）：desktop automation prompt
//    面四子面对齐 chat 面（chat.service.ts send 已审形态 mirror）——
//    ①anthropic 任务断点注入锚（runChatStream 收到 cacheControl）+
//    calibrationModel 族引用；②非 anthropic 现状锚（cacheControl 缺席
//    = 逐字节等价）；③校准配对回写锚（recordUsageSample：baseline>0
//    原始口径 + actual=uncached 总和，EMA clamp 可辨构造——chat.service
//    .test B4 T2 段同款）；④recordLlmCall 缓存计量两列透传锚；⑤负锚
//    （无 usage 块错误轮不写样本——chat 面同款自然不进）。
describe("executeTask B4 缓存断点与校准回写（automation parity 批 Task 1）", () => {
  const FAMILY_KEY = modelFamilyKey("openai-compatible", "gpt-test");

  beforeEach(() => {
    // EMA 表复位（校准接线面必须从干净态观测样本写入；计数编码态随
    // 复位回退——本组断言经 clamp 吸收 baseline，与计数口径无关；
    // chat.service.test B4 T2 段同款前置）
    resetTokenCountingForTests();
    vi.mocked(runChatStream).mockClear();
    vi.mocked(prisma.llmCallEvent.create).mockClear();
    // 即写捕获清零（校准持久化批）：同文件前序用例的采样也会 upsert，
    // 计数断言面（⑦）必须从干净态观测
    vi.mocked(prisma.llmCalibration.upsert).mockClear();
  });

  /** parity 锚共用前置 stub（provider 族/模型 sdk id 参数化——
   * stubOnceHappyPath 的参数化扩展） */
  async function stubParityHappyPath(providerType: string, modelSdkId: string) {
    const { executeTask } =
      await import("../../electron/domains/ai/automation/automation-runner");
    vi.mocked(prisma.automationRun.create).mockResolvedValue({
      id: 1,
    } as never);
    vi.mocked(prisma.workspace.findUnique).mockResolvedValue({
      id: 9,
      directoryPath: null,
    } as never);
    vi.mocked(prisma.model.findUnique).mockResolvedValue({
      id: 1,
      providerId: 2,
      modelId: modelSdkId,
    } as never);
    vi.mocked(prisma.provider.findUnique).mockResolvedValue({
      type: providerType,
      baseUrl: "https://api.test/v1",
      apiKey: "k",
      extraHeaders: null,
    } as never);
    vi.mocked(prisma.session.create).mockResolvedValue({ id: 99 } as never);
    vi.mocked(prisma.automationTask.update).mockClear();
    return executeTask;
  }

  /** 可辨性 usage 构造（chat.service.test B4 T5 同款）：裸 input 10 除以
   * 有界 baseline（单轮 system+tools+一 turn，远小于 33 万）≤ 0.3 → 越
   * clamp 下界 EMA 0.79；uncached 总和 10+1e6 恒越上界 3 → EMA 1.6——
   * 「裸 input」与「总和」两口径结果可辨 */
  const CACHE_USAGE_BLOCKS = [
    { type: "text", text: "ok" },
    {
      type: "usage",
      input: 10,
      output: 5,
      cacheReadTokens: 1_000_000,
      cacheCreationTokens: 0,
    },
  ];

  it("① anthropic 任务断点注入：runChatStream 收到 cacheControl {kind:anthropic} + 校准族引用", async () => {
    const executeTask = await stubParityHappyPath("anthropic", "claude-x");
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    await executeTask(taskRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    const call = vi.mocked(runChatStream).mock.calls.at(-1)![0]!;
    expect(call.cacheControl).toEqual({ kind: "anthropic" });
    expect(call.calibrationModel).toEqual({
      providerType: "anthropic",
      modelName: "claude-x",
    });
  });

  it("② 非 anthropic 现状锚：cacheControl 缺席（逐字节等价），校准族引用照传", async () => {
    const executeTask = await stubParityHappyPath(
      "openai-compatible",
      "gpt-test",
    );
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "ok" }],
    } as never);
    await executeTask(taskRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    const call = vi.mocked(runChatStream).mock.calls.at(-1)![0]!;
    expect(call.cacheControl).toBeUndefined();
    expect(call.calibrationModel).toEqual({
      providerType: "openai-compatible",
      modelName: "gpt-test",
    });
  });

  it("③ 校准配对回写：baseline>0 原始口径 + actual=uncached 总和（EMA 1.6 可辨）", async () => {
    // 预置 3 样本使比率激活于 1（第 4 样本起 EMA 可观测移动）
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY_KEY, 100, 100);
    }
    expect(calibrationRatio(FAMILY_KEY)).toBe(1);
    const executeTask = await stubParityHappyPath(
      "openai-compatible",
      "gpt-test",
    );
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: CACHE_USAGE_BLOCKS,
    } as never);
    await executeTask(taskRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    // actual=10+1e6 → 样本比率恒越 clamp 上界 3 → EMA 1×0.7+3×0.3=1.6；
    // 若 actual 误用裸 input=10（比率≤0.3 → EMA 0.79）或 baseline 非正
    // （样本被拒收比率保持 1）均不成立——配对契约与 baseline>0 同时钉住
    expect(calibrationRatio(FAMILY_KEY)).toBeCloseTo(1.6, 5);
  });

  it("④ recordLlmCall 缓存计量两列透传（usage 块 → llmCallEvent）", async () => {
    const executeTask = await stubParityHappyPath(
      "openai-compatible",
      "gpt-test",
    );
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: CACHE_USAGE_BLOCKS,
    } as never);
    await executeTask(taskRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(prisma.llmCallEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: 7,
          scene: "automation",
          modelId: 1,
          sessionId: 99,
          inputTokens: 10,
          outputTokens: 5,
          cacheReadTokens: 1_000_000,
          cacheCreationTokens: 0,
        }),
      }),
    );
  });

  it("⑤ 无 usage 块（错误轮）不写样本：比率保持预置值", async () => {
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY_KEY, 100, 100);
    }
    const executeTask = await stubParityHappyPath(
      "openai-compatible",
      "gpt-test",
    );
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [{ type: "text", text: "半截" }],
    } as never);
    await executeTask(taskRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(calibrationRatio(FAMILY_KEY)).toBe(1);
    expect(prisma.llmCallEvent.create).not.toHaveBeenCalled();
  });

  it("⑥ 首步配对（校准持久化批 F-2）：firstRun 三字段在场 → actual=首步和（EMA 0.79），非回合累计（1.6）", async () => {
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY_KEY, 100, 100);
    }
    expect(calibrationRatio(FAMILY_KEY)).toBe(1);
    const executeTask = await stubParityHappyPath(
      "openai-compatible",
      "gpt-test",
    );
    // 可辨性构造（wire 块形态 = core runChatStream 多轮真实产物，golden B2
    // 同款）：首步 input 10（/有界 baseline ≤0.3 → clamp 下界 → EMA 0.79）；
    // 回合累计 200010（/baseline ≥3 → clamp 上界 → EMA 1.6）——配对与累计
    // 两口径可辨；变异验证：actual 改回累计口径本锚红
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [
        { type: "text", text: "ok" },
        {
          type: "usage",
          input: 200_010,
          output: 5,
          firstRunInputTokens: 10,
          firstRunCacheReadTokens: 0,
          firstRunCacheCreationTokens: 0,
        },
      ],
    } as never);
    await executeTask(taskRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(calibrationRatio(FAMILY_KEY)).toBeCloseTo(0.79, 5);
  });

  it("⑦ 即写锚（校准持久化批）：采样后 llmCalibration 族行 upsert——familyKey 唯一 + 行与内存 EMA 同源", async () => {
    // 预置 2 样本 → 运行第 3 样本入 EMA → 行 samples=3
    recordUsageSample(FAMILY_KEY, 100, 100);
    recordUsageSample(FAMILY_KEY, 100, 100);
    const executeTask = await stubParityHappyPath(
      "openai-compatible",
      "gpt-test",
    );
    vi.mocked(runChatStream).mockResolvedValue({
      blocks: [
        { type: "text", text: "ok" },
        { type: "usage", input: 100, output: 5 },
      ],
    } as never);
    await executeTask(taskRow as never, {
      triggerType: "schedule",
      attempt: 1,
      abort: new AbortController().signal,
    });
    expect(prisma.llmCalibration.upsert).toHaveBeenCalledTimes(1);
    expect(prisma.llmCalibration.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { familyKey: FAMILY_KEY },
        create: expect.objectContaining({
          familyKey: FAMILY_KEY,
          providerType: "openai-compatible",
          modelName: "gpt-test",
          samples: 3,
        }),
      }),
    );
    const arg = vi.mocked(prisma.llmCalibration.upsert).mock.calls[0]![0]! as {
      create: { ratio: number };
    };
    // 行 ratio = 内存 EMA 当前值（即写读侧 calibrationStateSnapshot 同源）
    expect(arg.create.ratio).toBeCloseTo(calibrationRatio(FAMILY_KEY), 10);
  });
});

describe("listToolCandidates（编排 LLM 节点白名单候选）", () => {
  it("剔除 plan_*/uitest_*/专家推荐，read_skill 在座且轻量三列", async () => {
    const { listToolCandidates } =
      await import("../../electron/domains/ai/automation/automation-runner");
    const { registerTools, unregisterTools } =
      await import("../../electron/domains/ai/agent/tool-registry");
    const mk = (name: string) =>
      ({
        name,
        description: `desc-${name}`,
        parameters: z.object({}),
        kind: "read",
        execute: async () => "",
      }) as never;
    registerTools([
      mk("zz_cand_keep"),
      mk("todo_read"),
      mk("uitest_x"),
      mk("recommend_expert"),
    ]);
    try {
      const candidates = await listToolCandidates();
      const names = candidates.map((c) => c.name);
      expect(names).toContain("zz_cand_keep");
      expect(names).toContain("read_skill");
      expect(names).not.toContain("todo_read");
      expect(names).not.toContain("uitest_x");
      expect(names).not.toContain("recommend_expert");
      const kept = candidates.find((c) => c.name === "zz_cand_keep");
      expect(kept).toMatchObject({
        description: "desc-zz_cand_keep",
        kind: "read",
      });
    } finally {
      unregisterTools("zz_cand");
      unregisterTools("todo_read");
      unregisterTools("uitest_x");
      unregisterTools("recommend_expert");
    }
  });
});
