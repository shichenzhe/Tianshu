/**
 * 项目仓储单测：create 重名/资产空间挂接/模型全局继承/欢迎消息/关联写入、
 * remove 级联删除（含资产目录树清理）、update 重名与不存在校验、
 * setBindings 全量替换、getDetail 一期旧项目资产空间自愈（二期 spec §3.2）、
 * listMembers 成员列表（joinedAt 序 + join user 昵称回退，三期子系统 A）、
 * remove 级联清计划事项附件关联（v6：按事项 id 集删，先于 planItem 删除）、
 * remove 级联清项目定时任务（子系统 E：projectId 精确匹配，全局任务不受影响）、
 * remove 级联清审批挂起行（A2 批 final review M2：approvalPending 无 projectId
 * 列，按项目会话 id 集批删——A1 批 Task 5 session/workspace 清理联动对齐）、
 * list 主会话 D2 定序（createdAt 最早，多会话语义稳定）。
 * 依赖经 vi.mock 替换（electron ipcMain+app / Log / node:fs/promises /
 * prisma client），沿用 personalization-repo.test.ts 的 mock 模式。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import path from "node:path";

// 资产目录断言口径 = 数据根 dev 分组（projectsDir 同源；全局 setup 已隔离）
const { USER_DATA, fsStub } = vi.hoisted(() => ({
  USER_DATA: `${process.env.TIANSHU_DATA_ROOT}/dev`,
  fsStub: {
    mkdir: vi.fn(),
    rm: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(),
  },
}));

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  app: { getPath: vi.fn(() => USER_DATA) },
  // 批③：repo 写面 emitProjectChanged → change-bus 全窗广播（无窗=空扇出）
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));
// project.repo 引 commons/Log（Winston，模块加载即建 transport）——mock 掉避免测试写日志
vi.mock("../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
// fs stub：mkdir/rm 按 create/remove 生命周期断言（default 键兼容命名空间默认导入）
vi.mock("node:fs/promises", () => ({ default: fsStub, ...fsStub }));

// prisma stub：各测试按需覆写实现（vi.hoisted 使其在 vi.mock 工厂执行前初始化）
const prismaStub = vi.hoisted(() => ({
  project: {
    // 默认返回 ownerId=UID 行（v12 归属校验数据源；clearAllMocks 不清实现）
    findUnique: vi.fn().mockResolvedValue({ id: 11, ownerId: 1 }),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
  projectMember: {
    create: vi.fn(),
    deleteMany: vi.fn(),
    findMany: vi.fn(),
    findFirst: vi.fn(),
  },
  projectBinding: {
    createMany: vi.fn(),
    deleteMany: vi.fn(),
    findMany: vi.fn(),
  },
  session: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  message: { create: vi.fn(), deleteMany: vi.fn() },
  workspace: { findFirst: vi.fn(), create: vi.fn(), delete: vi.fn() },
  planItem: { findMany: vi.fn(), deleteMany: vi.fn() },
  planItemAttachment: { deleteMany: vi.fn() },
  // 子系统 E：删项目级联清项目定时任务
  automationTask: { deleteMany: vi.fn() },
  planView: { deleteMany: vi.fn() },
  // A2 批 final review M2：审批挂起行内存表（remove 级联「行清」断言用，
  // chat.service.test.ts 同款 rows 模式；deleteMany 兼容单 id / in 集形态）
  approvalPendingRows: [] as Array<{ toolCallId: string; sessionId: number }>,
  approvalPending: {
    deleteMany: vi.fn(
      async (args?: { where?: { sessionId?: number | { in: number[] } } }) => {
        const where = args?.where ?? {};
        const hit = (row: { sessionId: number }) =>
          where.sessionId === undefined
            ? true
            : typeof where.sessionId === "number"
              ? row.sessionId === where.sessionId
              : (where.sessionId.in ?? []).includes(row.sessionId);
        const before = prismaStub.approvalPendingRows.length;
        prismaStub.approvalPendingRows = prismaStub.approvalPendingRows.filter(
          (row) => !hit(row),
        );
        return { count: before - prismaStub.approvalPendingRows.length };
      },
    ),
  },
  assistant: { findMany: vi.fn() },
  skillRecord: { findMany: vi.fn() },
  mcpServer: { findMany: vi.fn() },
  user: { findMany: vi.fn() },
  $transaction: vi.fn((fn) => fn(prismaStub)),
}));

vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));

// HK 修复轮 R62：删项目级联对项目会话发 SessionEnd 并删记录文件——
// hook 门面与 transcript 门面以替身注入（断言逐会话链与顺序）
const hooksStub = vi.hoisted(() => ({
  sessionDeleted: vi.fn(async () => undefined),
}));
vi.mock("../../electron/domains/ai/hooks/hook-service", () => ({
  hooks: () => hooksStub,
}));
const transcriptsStub = vi.hoisted(() => ({
  remove: vi.fn(async () => undefined),
}));
vi.mock("../../electron/domains/ai/chat/session-transcript", () => ({
  sessionTranscripts: () => transcriptsStub,
}));

import ProjectRepository from "../../electron/domains/project/project.repo";
import {
  PROJECT_NAME_EXISTS,
  PROJECT_NOT_FOUND,
} from "../../electron/domains/project/project.entity";

const repo = new ProjectRepository();

/** 测试用户 id（v12 起 userId 由 token 解出，repo 方法末位参数） */
const UID = 1;

/** 期望中的资产目录/项目根目录（与实现 path.join 口径一致） */
const assetsDir = (projectId: number) =>
  path.join(USER_DATA, "projects", String(projectId), "assets");
const projectRootDir = (projectId: number) =>
  path.join(USER_DATA, "projects", String(projectId));

describe("ProjectRepository.create", () => {
  beforeEach(() => vi.clearAllMocks());

  it("同名项目 → 抛 PROJECT_NAME_EXISTS", async () => {
    prismaStub.project.findFirst.mockResolvedValue({ id: 1 });
    await expect(
      repo.create({ ownerId: 1, name: "test" }, UID),
    ).rejects.toThrow(PROJECT_NAME_EXISTS);
    expect(prismaStub.project.create).not.toHaveBeenCalled();
  });

  it("同用户最近选过模型 → 项目 session 继承该模型（v12 继承限本人会话）", async () => {
    prismaStub.project.findFirst.mockResolvedValue(null);
    prismaStub.project.create.mockResolvedValue({ id: 11, name: "t2" });
    prismaStub.workspace.create.mockResolvedValue({ id: 30 });
    prismaStub.session.findFirst.mockResolvedValueOnce({ currentModelId: 42 });
    prismaStub.session.create.mockResolvedValue({ id: 22, projectId: 11 });

    await repo.create({ ownerId: 1, name: "t2" }, UID);

    expect(prismaStub.session.findFirst).toHaveBeenCalledTimes(1);
    expect(prismaStub.session.findFirst).toHaveBeenCalledWith({
      where: { currentModelId: { not: null }, userId: UID },
      orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
      select: { currentModelId: true },
    });
    expect(prismaStub.session.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          projectId: 11,
          workspaceId: 30,
          title: "t2",
          currentModelId: 42,
          userId: UID,
        },
      }),
    );
  });

  it("全局无选过模型的会话 → 项目 session 不带模型字段", async () => {
    prismaStub.project.findFirst.mockResolvedValue(null);
    prismaStub.project.create.mockResolvedValue({ id: 12, name: "t3" });
    prismaStub.workspace.create.mockResolvedValue({ id: 31 });
    prismaStub.session.findFirst.mockResolvedValueOnce(null);
    prismaStub.session.create.mockResolvedValue({ id: 23, projectId: 12 });

    await repo.create({ ownerId: 1, name: "t3" }, UID);

    expect(prismaStub.session.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { projectId: 12, workspaceId: 31, title: "t3", userId: UID },
      }),
    );
  });

  it("正常创建 → 建 project + 资产目录 + 资产空间 + owner member + 项目 session + 欢迎消息", async () => {
    prismaStub.project.findFirst.mockResolvedValue(null);
    prismaStub.project.create.mockResolvedValue({
      id: 11,
      name: "test",
      ownerId: UID,
    });
    prismaStub.workspace.create.mockResolvedValue({ id: 30 });
    prismaStub.session.findFirst.mockResolvedValueOnce({ currentModelId: 42 });
    prismaStub.session.create.mockResolvedValue({ id: 21, projectId: 11 });

    const result = await repo.create(
      {
        ownerId: 1,
        name: "test",
        welcomeMessage: "欢迎",
      },
      UID,
    );

    expect(fsStub.mkdir).toHaveBeenCalledWith(assetsDir(11), {
      recursive: true,
    });
    expect(prismaStub.workspace.create).toHaveBeenCalledWith({
      data: {
        name: "资产 · test",
        directoryPath: assetsDir(11),
        projectId: 11,
        userId: UID,
      },
    });
    expect(prismaStub.projectMember.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { projectId: 11, userId: 1, role: "owner" },
      }),
    );
    // 项目 session 挂资产空间（workspaceId=30），模型走本人最近会话继承
    expect(prismaStub.session.findFirst).toHaveBeenCalledTimes(1);
    expect(prismaStub.session.findFirst).toHaveBeenCalledWith({
      where: { currentModelId: { not: null }, userId: UID },
      orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
      select: { currentModelId: true },
    });
    expect(prismaStub.session.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          projectId: 11,
          workspaceId: 30,
          title: "test",
          currentModelId: 42,
          userId: UID,
        },
      }),
    );
    expect(prismaStub.message.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ sessionId: 21, role: "assistant" }),
      }),
    );
    expect(result.sessionId).toBe(21);
  });

  it("无欢迎消息 → 不写欢迎 message", async () => {
    prismaStub.project.findFirst.mockResolvedValue(null);
    prismaStub.project.create.mockResolvedValue({ id: 12, name: "t2" });
    prismaStub.workspace.create.mockResolvedValue({ id: 31 });
    prismaStub.session.findFirst.mockResolvedValueOnce(null);
    prismaStub.session.create.mockResolvedValue({ id: 22, projectId: 12 });
    await repo.create({ ownerId: 1, name: "t2" }, UID);
    expect(prismaStub.message.create).not.toHaveBeenCalled();
  });

  it("创建时携带 bindings → 写入挂载", async () => {
    prismaStub.project.findFirst.mockResolvedValue(null);
    prismaStub.project.create.mockResolvedValue({ id: 11, name: "b" });
    prismaStub.workspace.create.mockResolvedValue({ id: 30 });
    prismaStub.session.findFirst.mockResolvedValueOnce(null);
    prismaStub.session.create.mockResolvedValue({ id: 21, projectId: 11 });
    await repo.create(
      {
        ownerId: 1,
        name: "b",
        bindings: [{ itemType: "assistant", itemId: 3 }],
      },
      UID,
    );
    expect(prismaStub.projectBinding.createMany).toHaveBeenCalledWith({
      data: [{ projectId: 11, itemType: "assistant", itemId: 3 }],
    });
  });

  it("创建时不带 bindings → 不写挂载", async () => {
    prismaStub.project.findFirst.mockResolvedValue(null);
    prismaStub.project.create.mockResolvedValue({ id: 11, name: "b" });
    prismaStub.workspace.create.mockResolvedValue({ id: 30 });
    prismaStub.session.findFirst.mockResolvedValueOnce(null);
    prismaStub.session.create.mockResolvedValue({ id: 21, projectId: 11 });
    await repo.create({ ownerId: 1, name: "b" }, UID);
    expect(prismaStub.projectBinding.createMany).not.toHaveBeenCalled();
  });

  it("资产目录创建失败 → 抛中文错误，不落 workspace 行/项目会话", async () => {
    prismaStub.project.findFirst.mockResolvedValue(null);
    prismaStub.project.create.mockResolvedValue({ id: 11, name: "t" });
    fsStub.mkdir.mockRejectedValueOnce(new Error("EACCES: permission denied"));
    await expect(repo.create({ ownerId: 1, name: "t" }, UID)).rejects.toThrow(
      /资产目录创建失败/,
    );
    expect(prismaStub.workspace.create).not.toHaveBeenCalled();
    expect(prismaStub.session.create).not.toHaveBeenCalled();
  });
});

describe("ProjectRepository.remove", () => {
  beforeEach(() => vi.clearAllMocks());

  it("无资产空间（一期旧项目未自愈） → 跳过目录清理，级联删除不变", async () => {
    prismaStub.workspace.findFirst.mockResolvedValue(null);
    prismaStub.planItem.findMany.mockResolvedValue([{ id: 101 }, { id: 102 }]);
    prismaStub.session.findMany.mockResolvedValue([{ id: 21 }, { id: 22 }]);
    await repo.remove(11, UID);
    expect(fsStub.rm).not.toHaveBeenCalled();
    expect(prismaStub.workspace.delete).not.toHaveBeenCalled();
    // 三期级联：项目计划事项随项目删除（本地任务 projectId null 不受影响）
    expect(prismaStub.planItem.deleteMany).toHaveBeenCalledWith({
      where: { projectId: 11 },
    });
    expect(prismaStub.message.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: { in: [21, 22] } },
    });
    expect(prismaStub.session.deleteMany).toHaveBeenCalledWith({
      where: { projectId: 11 },
    });
    expect(prismaStub.projectMember.deleteMany).toHaveBeenCalledWith({
      where: { projectId: 11 },
    });
    expect(prismaStub.projectBinding.deleteMany).toHaveBeenCalledWith({
      where: { projectId: 11 },
    });
    expect(prismaStub.project.delete).toHaveBeenCalledWith({
      where: { id: 11 },
    });
    expect(prismaStub.planView.deleteMany).toHaveBeenCalledWith({
      where: { projectId: 11 },
    });
    // v6 附件关联级联：附件表无 projectId 列，按事项 id 集删（先于 planItem 删除）
    expect(prismaStub.planItem.findMany).toHaveBeenCalledWith({
      where: { projectId: 11 },
      select: { id: true },
    });
    expect(prismaStub.planItemAttachment.deleteMany).toHaveBeenCalledWith({
      where: { planItemId: { in: [101, 102] } },
    });
    expect(
      prismaStub.planItemAttachment.deleteMany.mock.invocationCallOrder[0],
    ).toBeLessThan(prismaStub.planItem.deleteMany.mock.invocationCallOrder[0]);
    // 子系统 E 级联：项目定时任务随项目删除（全局任务 projectId null 不受影响）
    expect(prismaStub.automationTask.deleteMany).toHaveBeenCalledWith({
      where: { projectId: 11 },
    });
  });

  it("项目会话挂起审批行随项目删除批清（A2 final review M2：无 projectId 列按会话 id 集 in 删，先于 session 删除，非项目会话行不受影响）", async () => {
    prismaStub.workspace.findFirst.mockResolvedValue(null);
    prismaStub.planItem.findMany.mockResolvedValue([]);
    prismaStub.session.findMany.mockResolvedValue([
      { id: 21, userId: UID },
      { id: 22, userId: null },
    ]);
    // 建「项目 → 会话 → 挂起行」链：两条项目会话挂起行 + 一条无关会话行
    prismaStub.approvalPendingRows = [
      { toolCallId: "call-1", sessionId: 21 },
      { toolCallId: "call-2", sessionId: 22 },
      { toolCallId: "call-keep", sessionId: 99 },
    ];

    await repo.remove(11, UID);

    // deleteWorkspace 同款 in 集形态（approvalPending 无 projectId 列）
    expect(prismaStub.approvalPending.deleteMany).toHaveBeenCalledWith({
      where: { sessionId: { in: [21, 22] } },
    });
    // 行清：项目会话挂起行删净，非项目会话行（99）保留
    expect(prismaStub.approvalPendingRows).toEqual([
      { toolCallId: "call-keep", sessionId: 99 },
    ]);
    // deleteWorkspace 同序：approval → message → session
    expect(
      prismaStub.approvalPending.deleteMany.mock.invocationCallOrder[0],
    ).toBeLessThan(prismaStub.message.deleteMany.mock.invocationCallOrder[0]);
    expect(
      prismaStub.approvalPending.deleteMany.mock.invocationCallOrder[0],
    ).toBeLessThan(prismaStub.session.deleteMany.mock.invocationCallOrder[0]);
  });

  it("命中资产空间 → 删整棵 projects/<id> 目录树 + workspace 行，先于会话级联", async () => {
    prismaStub.workspace.findFirst.mockResolvedValueOnce({
      id: 30,
      directoryPath: assetsDir(11),
    });
    prismaStub.planItem.findMany.mockResolvedValue([]);
    prismaStub.session.findMany.mockResolvedValue([{ id: 21 }]);
    await repo.remove(11, UID);
    expect(fsStub.rm).toHaveBeenCalledWith(projectRootDir(11), {
      recursive: true,
      force: true,
    });
    expect(prismaStub.workspace.delete).toHaveBeenCalledWith({
      where: { id: 30 },
    });
    // 资产清理先于 message 级联（invocationCallOrder 跨 mock 全局递增）
    expect(
      prismaStub.workspace.delete.mock.invocationCallOrder[0],
    ).toBeLessThan(prismaStub.message.deleteMany.mock.invocationCallOrder[0]);
    expect(prismaStub.project.delete).toHaveBeenCalledWith({
      where: { id: 11 },
    });
  });

  it("资产目录删除失败 → 记日志后仍删 workspace 行与项目（DB 级联不中断）", async () => {
    prismaStub.workspace.findFirst.mockResolvedValueOnce({
      id: 30,
      directoryPath: assetsDir(11),
    });
    fsStub.rm.mockRejectedValueOnce(new Error("EACCES: permission denied"));
    prismaStub.planItem.findMany.mockResolvedValue([]);
    prismaStub.session.findMany.mockResolvedValue([]);
    await expect(repo.remove(11, UID)).resolves.toBeUndefined();
    expect(prismaStub.workspace.delete).toHaveBeenCalledWith({
      where: { id: 30 },
    });
    expect(prismaStub.project.delete).toHaveBeenCalledWith({
      where: { id: 11 },
    });
  });

  it("删项目后对项目会话发 SessionEnd 并删记录文件（HK 修复轮 R62：逐会话链、先结算后删文件）", async () => {
    prismaStub.workspace.findFirst.mockResolvedValue(null);
    prismaStub.planItem.findMany.mockResolvedValue([]);
    prismaStub.session.findMany.mockResolvedValue([
      { id: 21, userId: UID },
      { id: 22, userId: null },
    ]);
    await repo.remove(11, UID);
    // 逐会话各成一链（互不等待）：sessionDeleted([21]) / sessionDeleted([22])
    expect(hooksStub.sessionDeleted.mock.calls).toEqual([[[21]], [[22]]]);
    await new Promise((resolve) => setImmediate(resolve));
    expect(transcriptsStub.remove.mock.calls).toEqual([[[21]], [[22]]]);
    // 每条链内 SessionEnd 先结算、记录文件随后删
    expect(hooksStub.sessionDeleted.mock.invocationCallOrder[0]).toBeLessThan(
      transcriptsStub.remove.mock.invocationCallOrder[0],
    );
    expect(hooksStub.sessionDeleted.mock.invocationCallOrder[1]).toBeLessThan(
      transcriptsStub.remove.mock.invocationCallOrder[1],
    );
    // 联动在会话行删除之后（会话行已删，SessionEnd 才按记住的目录结算）
    expect(
      prismaStub.session.deleteMany.mock.invocationCallOrder[0],
    ).toBeLessThan(hooksStub.sessionDeleted.mock.invocationCallOrder[0]);
  });
});

describe("ProjectRepository.getDetail（一期旧项目自愈）", () => {
  beforeEach(() => vi.clearAllMocks());

  const projectRow = {
    id: 11,
    name: "旧项目",
    systemPrompt: null,
    templateKey: null,
    ownerId: 1,
    createdAt: new Date("2026-09-01T00:00:00Z"),
    updatedAt: new Date("2026-09-02T00:00:00Z"),
  };
  const sessionRow = {
    id: 21,
    workspaceId: 7,
    projectId: 11,
    assistantId: null,
    currentModelId: null,
    title: "旧项目",
    mode: null,
    pinnedAt: null,
    archivedAt: null,
    createdAt: new Date("2026-09-01T00:00:00Z"),
    updatedAt: new Date("2026-09-02T00:00:00Z"),
    lastMessageAt: null,
  };

  it("项目无资产空间 → 补建目录 + workspace + 重绑 session，返回 assetWorkspaceId", async () => {
    prismaStub.project.findUnique.mockResolvedValue(projectRow);
    prismaStub.session.findFirst.mockResolvedValue(sessionRow);
    prismaStub.workspace.findFirst.mockResolvedValue(null);
    prismaStub.workspace.create.mockResolvedValue({
      id: 30,
      name: "资产 · 旧项目",
      directoryPath: assetsDir(11),
      projectId: 11,
    });
    prismaStub.projectBinding.findMany.mockResolvedValue([]);

    const detail = await repo.getDetail(11, UID);

    expect(fsStub.mkdir).toHaveBeenCalledWith(assetsDir(11), {
      recursive: true,
    });
    expect(prismaStub.workspace.create).toHaveBeenCalledWith({
      data: {
        name: "资产 · 旧项目",
        directoryPath: assetsDir(11),
        projectId: 11,
        userId: UID,
      },
    });
    expect(prismaStub.session.updateMany).toHaveBeenCalledWith({
      where: { projectId: 11 },
      data: { workspaceId: 30 },
    });
    expect(detail.assetWorkspaceId).toBe(30);
    // 响应内 session 立即反映重绑结果
    expect(detail.session.workspaceId).toBe(30);
    expect(detail.project.sessionId).toBe(21);
  });

  it("已有资产空间 → 幂等零副作用（不建目录/不建行/不重绑）", async () => {
    prismaStub.project.findUnique.mockResolvedValue(projectRow);
    prismaStub.session.findFirst.mockResolvedValue(sessionRow);
    prismaStub.workspace.findFirst.mockResolvedValue({
      id: 30,
      directoryPath: assetsDir(11),
      projectId: 11,
    });
    prismaStub.projectBinding.findMany.mockResolvedValue([]);

    const detail = await repo.getDetail(11, UID);

    expect(fsStub.mkdir).not.toHaveBeenCalled();
    expect(prismaStub.workspace.create).not.toHaveBeenCalled();
    expect(prismaStub.session.updateMany).not.toHaveBeenCalled();
    expect(detail.assetWorkspaceId).toBe(30);
  });

  it("项目或会话不存在 → 抛 PROJECT_NOT_FOUND", async () => {
    prismaStub.project.findUnique.mockResolvedValue(null);
    prismaStub.session.findFirst.mockResolvedValue(null);
    await expect(repo.getDetail(99, UID)).rejects.toThrow(PROJECT_NOT_FOUND);
    expect(prismaStub.workspace.create).not.toHaveBeenCalled();
  });

  it("项目会话被删光 → 自愈重建主会话（D10：title=项目名、无欢迎消息、继承最近模型），不再 404", async () => {
    prismaStub.project.findUnique.mockResolvedValue(projectRow);
    prismaStub.workspace.findFirst.mockResolvedValue({
      id: 30,
      directoryPath: assetsDir(11),
      projectId: 11,
    });
    // 主会话查询无命中 → 触发自愈；随后为模型继承查询（命中 42）
    prismaStub.session.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ currentModelId: 42 });
    prismaStub.session.create.mockResolvedValue({ id: 99, projectId: 11 });
    prismaStub.projectBinding.findMany.mockResolvedValue([]);

    const detail = await repo.getDetail(11, UID);

    expect(prismaStub.session.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          projectId: 11,
          workspaceId: 30,
          title: "旧项目",
          currentModelId: 42,
          userId: UID,
        },
      }),
    );
    // 不传 welcomeMessage：不写欢迎 message
    expect(prismaStub.message.create).not.toHaveBeenCalled();
    expect(detail.project.sessionId).toBe(99);
  });
});

describe("ProjectRepository.list（主会话 D2 定序）", () => {
  beforeEach(() => vi.clearAllMocks());

  it("主会话按 createdAt 升序取最早——多会话后仍指向项目创建时建的那条", async () => {
    prismaStub.project.findMany.mockResolvedValue([
      {
        id: 11,
        name: "p",
        systemPrompt: null,
        templateKey: null,
        ownerId: UID,
        createdAt: new Date("2026-09-01T00:00:00Z"),
        updatedAt: new Date("2026-09-02T00:00:00Z"),
      },
    ]);
    prismaStub.session.findFirst.mockResolvedValue({ id: 21 });

    const rows = await repo.list(UID);

    expect(prismaStub.session.findFirst).toHaveBeenCalledWith({
      where: { projectId: 11 },
      orderBy: { createdAt: "asc" },
    });
    expect(rows[0].sessionId).toBe(21);
  });
});

describe("ProjectRepository.update", () => {
  it("改名校验同用户重名 → 抛 PROJECT_NAME_EXISTS", async () => {
    prismaStub.project.findUnique.mockResolvedValue({
      id: 1,
      ownerId: 1,
      name: "a",
    });
    prismaStub.project.findFirst.mockResolvedValue({ id: 2 });
    await expect(repo.update({ id: 1, name: "b" }, UID)).rejects.toThrow(
      PROJECT_NAME_EXISTS,
    );
  });

  it("项目不存在 → 抛 PROJECT_NOT_FOUND", async () => {
    prismaStub.project.findUnique.mockResolvedValue(null);
    await expect(repo.update({ id: 99, name: "x" }, UID)).rejects.toThrow(
      PROJECT_NOT_FOUND,
    );
  });
});

describe("ProjectRepository.setBindings", () => {
  it("全量替换：先清空再批量写入", async () => {
    // 归属校验数据源（上一 describe 曾把 findUnique 覆写为 null，需复位）
    prismaStub.project.findUnique.mockResolvedValue({ id: 11, ownerId: UID });
    await repo.setBindings(
      11,
      [
        { itemType: "assistant", itemId: 3 },
        { itemType: "skill", itemId: 4 },
      ],
      UID,
    );
    expect(prismaStub.projectBinding.deleteMany).toHaveBeenCalledWith({
      where: { projectId: 11 },
    });
    expect(prismaStub.projectBinding.createMany).toHaveBeenCalledWith({
      data: [
        { projectId: 11, itemType: "assistant", itemId: 3 },
        { projectId: 11, itemType: "skill", itemId: 4 },
      ],
    });
  });
});

describe("ProjectRepository.getPromptContext", () => {
  beforeEach(() => vi.clearAllMocks());

  it("项目不存在 → null（调用方回退助手 prompt）", async () => {
    prismaStub.project.findUnique.mockResolvedValue(null);
    await expect(repo.getPromptContext(99)).resolves.toBeNull();
    expect(prismaStub.projectBinding.findMany).not.toHaveBeenCalled();
  });

  it("三源挂载 → 专家 prompt/技能名/连接器名按挂载顺序收集", async () => {
    prismaStub.project.findUnique.mockResolvedValue({
      id: 11,
      name: "p",
      systemPrompt: "项目指令",
    });
    // 挂载顺序：assistant(5,3) → skill(4) → mcpServer(6)；assistant 5 无 prompt 行
    prismaStub.projectBinding.findMany.mockResolvedValue([
      { id: 1, projectId: 11, itemType: "assistant", itemId: 5 },
      { id: 2, projectId: 11, itemType: "assistant", itemId: 3 },
      { id: 3, projectId: 11, itemType: "skill", itemId: 4 },
      { id: 4, projectId: 11, itemType: "mcpServer", itemId: 6 },
    ]);
    // findMany 返回乱序：验证按挂载 id 顺序重排
    prismaStub.assistant.findMany.mockResolvedValue([
      { id: 3, systemPrompt: "专家B" },
      { id: 5, systemPrompt: "专家A" },
    ]);
    prismaStub.skillRecord.findMany.mockResolvedValue([
      { id: 4, name: "技能1" },
    ]);
    prismaStub.mcpServer.findMany.mockResolvedValue([
      { id: 6, name: "连接器1" },
    ]);

    await expect(repo.getPromptContext(11)).resolves.toEqual({
      projectName: "p",
      systemPrompt: "项目指令",
      boundAssistantPrompts: ["专家A", "专家B"],
      boundSkillNames: ["技能1"],
      boundConnectorNames: ["连接器1"],
      memoryMarkdown: null,
    });
  });

  it("已删挂载源 → 出队不计入（兜底不产生 #id 占位）", async () => {
    prismaStub.project.findUnique.mockResolvedValue({
      id: 11,
      name: "p",
      systemPrompt: null,
    });
    prismaStub.projectBinding.findMany.mockResolvedValue([
      { id: 1, projectId: 11, itemType: "assistant", itemId: 5 },
      { id: 2, projectId: 11, itemType: "skill", itemId: 4 },
    ]);
    prismaStub.assistant.findMany.mockResolvedValue([]); // 专家已删
    prismaStub.skillRecord.findMany.mockResolvedValue([]); // 技能已删

    await expect(repo.getPromptContext(11)).resolves.toEqual({
      projectName: "p",
      systemPrompt: null,
      boundAssistantPrompts: [],
      boundSkillNames: [],
      boundConnectorNames: [],
      memoryMarkdown: null,
    });
  });

  it("挂载连接器仅取启用行（声明与注册工具集一致，二期 §3.7）", async () => {
    prismaStub.project.findUnique.mockResolvedValue({
      id: 11,
      name: "p",
      systemPrompt: null,
    });
    prismaStub.projectBinding.findMany.mockResolvedValue([
      { id: 1, projectId: 11, itemType: "mcpServer", itemId: 6 },
      { id: 2, projectId: 11, itemType: "mcpServer", itemId: 7 },
    ]);
    // 禁用行（id=7）由 DB where 过滤：mock 返回值即查询结果
    prismaStub.mcpServer.findMany.mockResolvedValue([
      { id: 6, name: "启用连接器" },
    ]);

    await expect(repo.getPromptContext(11)).resolves.toEqual({
      projectName: "p",
      systemPrompt: null,
      boundAssistantPrompts: [],
      boundSkillNames: [],
      boundConnectorNames: ["启用连接器"],
      memoryMarkdown: null,
    });
    expect(prismaStub.mcpServer.findMany).toHaveBeenCalledWith({
      where: { id: { in: [6, 7] }, enabled: true },
      select: { id: true, name: true },
    });
  });
});

describe("ProjectRepository.listMembers", () => {
  beforeEach(() => vi.clearAllMocks());

  it("返回成员列表（joinedAt 序）并 join user 取昵称（缺昵称回退用户名）", async () => {
    // 归属校验数据源（防前序用例覆写污染）
    prismaStub.project.findUnique.mockResolvedValue({ id: 11, ownerId: UID });
    const now = new Date("2026-09-01T00:00:00Z");
    prismaStub.projectMember.findMany.mockResolvedValue([
      { projectId: 11, userId: 2, role: "member", joinedAt: now },
      { projectId: 11, userId: 1, role: "owner", joinedAt: now },
    ]);
    prismaStub.user.findMany.mockResolvedValue([
      { id: 1, nickname: "黄", username: "hjx" },
      { id: 2, nickname: "", username: "ai_bot" },
    ]);
    const members = await repo.listMembers(11, UID);
    expect(members).toEqual([
      { userId: 2, nickname: "ai_bot", username: "ai_bot", role: "member" },
      { userId: 1, nickname: "黄", username: "hjx", role: "owner" },
    ]);
    expect(prismaStub.projectMember.findMany).toHaveBeenCalledWith({
      where: { projectId: 11 },
      orderBy: { joinedAt: "asc" },
    });
    expect(prismaStub.user.findMany).toHaveBeenCalledWith({
      where: { id: { in: [2, 1] } },
    });
  });
});

/* ---------- 批8：项目记忆回写（P0） + 项目域审计（P2） ---------- */

import {
  mergeMemoryContent,
  MEMORY_FILE,
  parseMemorySections,
} from "../../electron/domains/project/project-memory";
import type { SecurityEvent } from "../../src-react/domains/security/model/types";

describe("ProjectRepository.appendMemory（批8 P0）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 默认：可见项目（owner=UID）+ 已有资产空间行
    prismaStub.project.findUnique.mockResolvedValue({
      id: 11,
      ownerId: UID,
      name: "p",
    });
    prismaStub.workspace.findFirst.mockResolvedValue({
      id: 30,
      directoryPath: assetsDir(11),
    });
    // 首建口径：文件缺失（ENOENT）
    fsStub.readFile.mockRejectedValue(
      Object.assign(new Error("ENOENT"), { code: "ENOENT" }),
    );
    fsStub.writeFile.mockResolvedValue(undefined);
  });

  it("首建：写入资产空间根 memory.md，内容 = 固定头 + 单条目（标题/摘要/产出物）", async () => {
    await repo.appendMemory(
      11,
      {
        title: "项目交接",
        summary: "## 关键结论\n已敲定方案",
        artifacts: ["attachments/spec.pdf"],
      },
      UID,
    );
    expect(fsStub.writeFile).toHaveBeenCalledWith(
      path.join(assetsDir(11), MEMORY_FILE),
      expect.stringContaining("项目交接"),
      "utf-8",
    );
    const content = fsStub.writeFile.mock.calls[0][1] as string;
    expect(content).toContain("# 项目记忆");
    expect(content).toContain("已敲定方案");
    expect(content).toContain("- attachments/spec.pdf");
    expect(parseMemorySections(content)).toHaveLength(1);
  });

  it("追加：已有内容保留，新条目接在尾（时间序）", async () => {
    const existing = mergeMemoryContent(null, {
      title: "旧条目",
      summary: "a",
    });
    fsStub.readFile.mockResolvedValue(existing);
    await repo.appendMemory(11, { title: "新条目", summary: "b" }, UID);
    const content = fsStub.writeFile.mock.calls[0][1] as string;
    expect(content.indexOf("旧条目")).toBeLessThan(content.indexOf("新条目"));
    expect(parseMemorySections(content)).toHaveLength(2);
  });

  it("不可见项目 → PROJECT_NOT_FOUND，不落盘", async () => {
    prismaStub.project.findUnique.mockResolvedValue({ id: 11, ownerId: 2 });
    prismaStub.projectMember.findFirst.mockResolvedValue(null);
    await expect(
      repo.appendMemory(11, { title: "t", summary: "s" }, UID),
    ).rejects.toThrow(PROJECT_NOT_FOUND);
    expect(fsStub.writeFile).not.toHaveBeenCalled();
  });
});

describe("ProjectRepository.getPromptContext 记忆读入（批8 P0）", () => {
  beforeEach(() => vi.clearAllMocks());

  it("memory.md 存在 → memoryMarkdown 携带正文（剥固定头）", async () => {
    prismaStub.project.findUnique.mockResolvedValue({
      id: 11,
      name: "p",
      systemPrompt: null,
    });
    prismaStub.projectBinding.findMany.mockResolvedValue([]);
    prismaStub.workspace.findFirst.mockResolvedValue({
      directoryPath: assetsDir(11),
    });
    fsStub.readFile.mockResolvedValue(
      mergeMemoryContent(null, { title: "交接", summary: "决议内容" }),
    );
    await expect(repo.getPromptContext(11)).resolves.toMatchObject({
      memoryMarkdown: expect.stringContaining("决议内容"),
    });
    expect(fsStub.readFile).toHaveBeenCalledWith(
      path.join(assetsDir(11), MEMORY_FILE),
      "utf-8",
    );
  });

  it("workspace 行缺失/文件缺失 → memoryMarkdown null（尽力而为不注入）", async () => {
    prismaStub.project.findUnique.mockResolvedValue({
      id: 11,
      name: "p",
      systemPrompt: null,
    });
    prismaStub.projectBinding.findMany.mockResolvedValue([]);
    prismaStub.workspace.findFirst.mockResolvedValue(null);
    await expect(repo.getPromptContext(11)).resolves.toMatchObject({
      memoryMarkdown: null,
    });
  });
});

describe("ProjectRepository 项目域审计（批8 P2）", () => {
  const sink = vi.hoisted(() => vi.fn());
  const events = () => sink.mock.calls.map((call) => call[0] as SecurityEvent);

  beforeEach(() => {
    vi.clearAllMocks();
    sink.mockReset();
    repo.installAuditSink(sink);
  });

  it("remove → project.removed 入账（detail 携带项目标识）", async () => {
    prismaStub.project.findUnique.mockResolvedValue({
      id: 11,
      ownerId: UID,
      name: "待删项目",
    });
    prismaStub.workspace.findFirst.mockResolvedValue(null);
    prismaStub.planItem.findMany.mockResolvedValue([]);
    prismaStub.session.findMany.mockResolvedValue([]);

    await repo.remove(11, UID);

    expect(events()).toHaveLength(1);
    expect(events()[0]).toMatchObject({
      eventType: "project.removed",
      detail: { projectId: 11, name: "待删项目" },
    });
  });

  it("setBindings → project.bindingChanged 入账（diff 按 itemType:itemId 键）", async () => {
    prismaStub.project.findUnique.mockResolvedValue({
      id: 11,
      ownerId: UID,
      name: "p",
    });
    prismaStub.projectBinding.findMany.mockResolvedValue([
      { projectId: 11, itemType: "skill", itemId: 4 },
      { projectId: 11, itemType: "assistant", itemId: 9 },
    ]);

    await repo.setBindings(11, [{ itemType: "assistant", itemId: 3 }], UID);

    expect(events()[0]).toMatchObject({
      eventType: "project.bindingChanged",
      detail: { added: ["assistant:3"], removed: ["skill:4", "assistant:9"] },
    });
  });

  it("审计 sink 未安装 → 写路径行为不变（remove 正常完成）", async () => {
    repo.installAuditSink(null);
    prismaStub.project.findUnique.mockResolvedValue({
      id: 11,
      ownerId: UID,
      name: "p",
    });
    prismaStub.workspace.findFirst.mockResolvedValue(null);
    prismaStub.planItem.findMany.mockResolvedValue([]);
    prismaStub.session.findMany.mockResolvedValue([]);

    await expect(repo.remove(11, UID)).resolves.toBeUndefined();
    expect(sink).not.toHaveBeenCalled();
    // 还原后续用例的 sink 安装
    repo.installAuditSink(sink);
  });
});
