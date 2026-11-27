/**
 * automation.repo uitest 臂单测（uitest 二期定时回归 Task 1，spec
 * 2026-11-27 §2）：buildTaskData 三臂之 uitest——prompt 落自动描述串
 * （R16 prompt/modelId NOT NULL 维持）、哨兵 modelId 照实落（repo 不
 * 特判）、uitestTargetJson 透传、graphId 恒 null；toTaskRecord
 * targetKind 三值显式映射回读（未知值兜底 prompt——一期二值判别延续）；
 * createTask/updateTask 校验链——uitest 跳过模型校验（零 LLM，R3）、
 * update 改写目标快照照实落。mock 三件套照 automation-repo.test.ts
 * （repo 顶层 import prisma-client/Log/electron，vitest 里 import 即崩）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const purgeRunExternals = vi.hoisted(() => vi.fn());
vi.mock("../../electron/domains/ai/orchestration/checkpoint-store", () => ({
  purgeRunExternals,
}));
vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));
vi.mock("../../electron/commons/Log", () => ({
  default: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

const prismaStub = vi.hoisted(() => ({
  automationTask: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  workspace: { findUnique: vi.fn(), findFirst: vi.fn() },
  model: { findUnique: vi.fn() },
  provider: { findFirst: vi.fn() },
  graphDefinition: { findFirst: vi.fn(), findMany: vi.fn(async () => []) },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));

import AutomationRepository, {
  toTaskRecord,
  buildTaskData,
} from "../../electron/domains/ai/automation/automation.repo";
import prisma from "../../electron/commons/prisma-client";

/** 测试用户 id（v12 起任务/运行记录按用户隔离，repo 方法末位参数） */
const UID = 1;

/** uitest 任务创建参数（UI 表单缺省面：prompt 空、哨兵 modelId=0） */
const uitestParams = {
  name: "UI 回归批",
  prompt: "",
  workspaceId: 2,
  modelId: 0,
  schedule: { mode: "periodic", kind: "daily", time: "09:00" } as const,
  scheduleText: "每天 09:00",
  startAt: undefined,
  endAt: undefined,
  missedPolicy: "skip" as const,
  templateSlug: undefined,
  targetKind: "uitest" as const,
  uitestTargetJson: '{"caseIds":[1,2],"failFast":false,"observe":false}',
};

/** uitest 任务 DB 行形状（uitestTargetJson 已落库态） */
const uitestRow = {
  id: 9,
  name: "UI 回归批",
  prompt: "UI 测试回归：UI 回归批",
  workspaceId: 2,
  modelId: 0,
  temperature: null,
  targetKind: "uitest",
  graphId: null,
  eventJson: null,
  scheduleJson: '{"mode":"periodic","kind":"daily","time":"09:00"}',
  scheduleText: "每天 09:00",
  startAt: null,
  endAt: null,
  missedPolicy: "skip",
  catchUpLimit: 1,
  accessMode: "default",
  enabled: true,
  status: "active",
  statusNote: null,
  lastRunAt: null,
  nextRunAt: new Date("2026-11-28T01:00:00Z"),
  templateSlug: null,
  projectId: null,
  uitestTargetJson: '{"caseIds":[1,2],"failFast":false,"observe":false}',
  createdAt: new Date("2026-11-27T00:00:00Z"),
  updatedAt: new Date("2026-11-27T00:00:00Z"),
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("buildTaskData uitest 臂（spec §2/R16）", () => {
  it("prompt=自动描述串、modelId 照实落（repo 不特判）、uitestTargetJson 透传、graphId null", () => {
    const data = buildTaskData(uitestParams, new Date("2026-11-27T10:00:00"));
    expect(data.targetKind).toBe("uitest");
    expect(data.prompt).toBe("UI 测试回归：UI 回归批");
    expect(data.modelId).toBe(0);
    expect(data.graphId).toBeNull();
    expect(data.uitestTargetJson).toBe(uitestParams.uitestTargetJson);
  });

  it("uitestTargetJson 缺省归一 null", () => {
    const data = buildTaskData(
      { ...uitestParams, uitestTargetJson: undefined },
      new Date("2026-11-27T10:00:00"),
    );
    expect(data.uitestTargetJson).toBeNull();
  });

  it("prompt/graph 臂显式清 uitestTargetJson（kind 切换不留残留目标）", () => {
    const promptData = buildTaskData(
      {
        ...uitestParams,
        targetKind: undefined,
        prompt: "总结资讯",
        modelId: 3,
      },
      new Date("2026-11-27T10:00:00"),
    );
    expect(promptData.targetKind).toBe("prompt");
    expect(promptData.uitestTargetJson).toBeNull();
    const graphData = buildTaskData(
      {
        ...uitestParams,
        targetKind: "graph",
        graphId: 5,
        prompt: "",
        modelId: 0,
      },
      new Date("2026-11-27T10:00:00"),
    );
    expect(graphData.targetKind).toBe("graph");
    expect(graphData.uitestTargetJson).toBeNull();
  });
});

describe("toTaskRecord targetKind 三值显式映射", () => {
  it("uitest 行回读 targetKind=uitest、graphId null；未知值兜底 prompt", () => {
    const rec = toTaskRecord(uitestRow as never, null);
    expect(rec.targetKind).toBe("uitest");
    expect(rec.graphId).toBeNull();
    const legacy = toTaskRecord(
      { ...uitestRow, targetKind: "bogus" } as never,
      null,
    );
    expect(legacy.targetKind).toBe("prompt");
  });
});

describe("createTask/updateTask uitest 臂", () => {
  it("createTask：跳过模型校验（零 LLM）、目标快照随 create 落库", async () => {
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 2,
    } as never);
    vi.mocked(prisma.automationTask.create).mockResolvedValue(
      uitestRow as never,
    );
    vi.mocked(prisma.workspace.findUnique).mockResolvedValue(null);
    const repo = new AutomationRepository();
    const rec = await repo.createTask(uitestParams, UID);
    expect(prisma.model.findUnique).not.toHaveBeenCalled();
    expect(prisma.automationTask.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          targetKind: "uitest",
          prompt: "UI 测试回归：UI 回归批",
          modelId: 0,
          uitestTargetJson: uitestParams.uitestTargetJson,
          enabled: true,
          status: "active",
          userId: UID,
        }),
      }),
    );
    expect(rec.targetKind).toBe("uitest");
  });

  it("updateTask：改写 uitestTargetJson（caseIds 调整照实落库）", async () => {
    const nextTarget = '{"caseIds":[1,3],"failFast":true,"observe":true}';
    vi.mocked(prisma.automationTask.findFirst).mockResolvedValue({
      id: 9,
    } as never);
    vi.mocked(prisma.workspace.findFirst).mockResolvedValue({
      id: 2,
    } as never);
    vi.mocked(prisma.automationTask.findUnique).mockResolvedValue(
      uitestRow as never,
    );
    vi.mocked(prisma.automationTask.update).mockResolvedValue({
      ...uitestRow,
      uitestTargetJson: nextTarget,
    } as never);
    vi.mocked(prisma.workspace.findUnique).mockResolvedValue(null);
    const repo = new AutomationRepository();
    const rec = await repo.updateTask(
      9,
      { ...uitestParams, uitestTargetJson: nextTarget },
      UID,
    );
    expect(prisma.automationTask.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 9 },
        data: expect.objectContaining({
          targetKind: "uitest",
          uitestTargetJson: nextTarget,
        }),
      }),
    );
    expect(rec.targetKind).toBe("uitest");
  });
});
