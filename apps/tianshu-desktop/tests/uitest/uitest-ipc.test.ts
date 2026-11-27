/**
 * uitest-ipc 单测（T9 装配）：九通道注册与安全义务——runList 越权先验
 * 归属（getCase null → 不查 runs）、screenshotRead 验归属 + 路径限数据根
 * uitest/runs/ 内（防 ../ 穿越）、runCase 重放 happy path（全 mock：repo/
 * host 不真启浏览器——openEphemeral 喂 fake page 经真实 makePlaywrightDriver
 * 适配）与落库中断 best-effort error 收口（runId 已落行 → finishRun error）。
 * 二期 T4：runCase observe 观察流（缺省 true——runStarted 事件推送 + CDP
 * screencast 启停；false 零 CDP 零事件；replayCase 直调面 automation 透传）。
 * handleUser 经捕获 mock 直调 handler（file-write 先例）；prisma/electron/
 * UitestHost 全 stub（uitest-repo.test 先例）。
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const prismaStub = vi.hoisted(() => ({
  testCase: {
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    findFirst: vi.fn(),
    deleteMany: vi.fn(),
  },
  testRun: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
  testStepResult: {
    findMany: vi.fn(),
    create: vi.fn(),
    deleteMany: vi.fn(),
  },
  credentialRecord: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    deleteMany: vi.fn(),
  },
  $transaction: vi.fn(),
  $executeRawUnsafe: vi.fn(),
}));

const handleUserMock = vi.hoisted(() => vi.fn());

/** security 域密封/解封替身（uitest-storage-state 读侧与 R40 解封失败路径
 *  的确定性控制面；缺省恒等——入什么返什么） */
const secretFieldMock = vi.hoisted(() => ({
  sealSecret: vi.fn(async (_field: string, value: string | null) => value),
  openSecret: vi.fn(async (_field: string, stored: string | null) => stored),
}));
vi.mock("../../electron/domains/security/secret-field", () => secretFieldMock);

/** BrowserWindow 替身：getAllWindows 按测试配置返回假窗（观察流广播捕获） */
const browserWindowMock = vi.hoisted(() => ({
  getAllWindows: vi.fn(
    (): Array<{
      isDestroyed: () => boolean;
      webContents: { send: (channel: string, payload: unknown) => void };
    }> => [],
  ),
}));

/** host 单例替身：openEphemeral 喂 fake page（per-test 配置返回值） */
const hostMock = vi.hoisted(() => ({
  openEphemeral: vi.fn(),
  openSession: vi.fn(),
  forSession: vi.fn(() => null),
  closeSession: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn((key: string) => `/tmp/tianshu-uitest-ipc/${key}`),
    isPackaged: false,
  },
  BrowserWindow: browserWindowMock,
  ipcMain: { handle: vi.fn() },
}));
// Log 模块加载即 ensureTianshuData（→ app.getAppPath 等），winston 链整体
// 替换（automation-runner.test 先例；channel 降级 warn 分支有断言）
const logMock = vi.hoisted(() => ({
  warn: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));
vi.mock("../../electron/commons/Log", () => ({ default: logMock }));
const resolveChromiumBinaryMock = vi.hoisted(() => vi.fn());
vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));
vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: (ch: string, fn: (...args: unknown[]) => unknown) =>
    handleUserMock(ch, fn),
}));
vi.mock("../../electron/domains/ai/uitest/uitest-browser", () => ({
  // 普通函数（箭头函数不可 new）：构造返回 hostMock 单例替身
  UitestHost: vi.fn(function UitestHostFake() {
    return hostMock;
  }),
}));
vi.mock("../../electron/domains/ai/uitest/binary-resolver", () => ({
  resolveChromiumBinary: resolveChromiumBinaryMock,
}));

import {
  readChromiumRevision,
  registerUitestIpc,
  replayCase,
  resolveBinaryForHost,
} from "../../electron/domains/ai/uitest/uitest-ipc";
import {
  CREDENTIAL_FIELD,
  sweepStaleTempStorageStates,
} from "../../electron/domains/ai/uitest/uitest-storage-state";
import { appDataHome } from "../../electron/commons/paths";

/** 测试用户 id（handleUser 剥 token 后注入） */
const UID = 3;

/** 取已注册的 handler（registerUitestIpc 后 handleUser 捕获） */
function handler(channel: string) {
  const call = vi
    .mocked(handleUserMock)
    .mock.calls.find(([ch]) => ch === channel);
  if (!call) throw new Error(`handler ${channel} 未注册`);
  return call[1] as (
    event: unknown,
    userId: number,
    ...args: unknown[]
  ) => Promise<unknown>;
}

/** fake page：仅 goto（goto-only 步骤的最小消费面，真实 driver 适配）+
 *  CDP 会话薄壳（observe screencast 走真实 startScreencast——context()
 *  .newCDPSession 返回记调用的 mock 会话，Page.startScreencast/detach
 *  供断言） */
function makeFakePage() {
  const cdp = {
    send: vi.fn(async (_method: string, _params?: unknown) => {}),
    on: vi.fn(),
    detach: vi.fn(async () => {}),
  };
  const newCDPSession = vi.fn(async () => cdp);
  return {
    goto: vi.fn(async () => null),
    context: vi.fn(() => ({ newCDPSession })),
    newCDPSession,
    __cdp: cdp,
  };
}

function makeCaseRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 5,
    userId: UID,
    workspaceId: 7,
    name: "登录冒烟",
    description: null,
    baseUrl: "http://example.com",
    stepsJson: '[{"kind":"goto","url":"/"}]',
    tagsJson: null,
    enabled: true,
    credentialId: null,
    storageStateRelPath: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  browserWindowMock.getAllWindows.mockReturnValue([]);
  registerUitestIpc();
});

describe("registerUitestIpc 通道注册", () => {
  it("十二通道全注册（handleUser 捕获；三期 Task 5 起含凭据三通道）", () => {
    const channels = vi
      .mocked(handleUserMock)
      .mock.calls.map(([ch]) => ch as string);
    expect(channels).toEqual(
      expect.arrayContaining([
        "uitest:caseList",
        "uitest:caseCreate",
        "uitest:caseUpdate",
        "uitest:caseDelete",
        "uitest:caseGet",
        "uitest:runCase",
        "uitest:runList",
        "uitest:runGet",
        "uitest:screenshotRead",
        "uitest:credentialList",
        "uitest:credentialRename",
        "uitest:credentialDelete",
      ]),
    );
    expect(channels).toHaveLength(12);
  });

  it("caseGet 透传 getCase（userId 归属）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    const row = await handler("uitest:caseGet")(undefined, UID, 5);
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 5, userId: UID },
    });
    expect(row).toMatchObject({ id: 5 });
  });

  it("caseList 透传 listCases（userId + workspaceId）", async () => {
    prismaStub.testCase.findMany.mockResolvedValue([makeCaseRow()]);
    const rows = await handler("uitest:caseList")(undefined, UID, 7);
    expect(prismaStub.testCase.findMany).toHaveBeenCalledWith({
      where: { userId: UID, workspaceId: 7 },
      orderBy: { updatedAt: "desc" },
    });
    expect(rows).toHaveLength(1);
  });

  it("caseCreate 透传 createCase（userId 注入）", async () => {
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow());
    await handler("uitest:caseCreate")(undefined, UID, {
      workspaceId: 7,
      name: "登录冒烟",
      stepsJson: "[]",
    });
    expect(prismaStub.testCase.create).toHaveBeenCalledWith({
      data: {
        userId: UID,
        workspaceId: 7,
        name: "登录冒烟",
        description: null,
        baseUrl: null,
        stepsJson: "[]",
        tagsJson: null,
      },
    });
  });

  it("caseDelete 透传 deleteCase（非本人 0 不动库）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    const n = await handler("uitest:caseDelete")(undefined, UID, 5);
    expect(n).toBe(0);
    expect(prismaStub.$transaction).not.toHaveBeenCalled();
  });
});

/** 凭据 vault 三通道（三期 Task 5，R35/R36）：列表只给字节数/加密标记
 *  不回显内容；重命名校验非空；删除带引用拦截（{ok:false, caseNames}） */
describe("uitest:credential 三通道（三期 Task 5，R35/R36）", () => {
  it("credentialList 透传 listCredentials（userId 隔离；encrypted/byteSize/refCount 装配）", async () => {
    prismaStub.credentialRecord.findMany.mockResolvedValue([
      {
        id: 66,
        name: "主站登录态",
        kind: "storageState",
        sealedBlob: "enc:v1:AAA",
        updatedAt: new Date("2026-11-27T08:00:00.000Z"),
        lastUsedAt: null,
      },
    ]);
    prismaStub.testCase.findMany.mockResolvedValue([
      { credentialId: 66 },
      { credentialId: 66 },
      { credentialId: 77 },
    ]);
    const rows = (await handler("uitest:credentialList")(
      undefined,
      UID,
    )) as Array<{
      id: number;
      encrypted: boolean;
      byteSize: number;
      refCount: number;
    }>;
    expect(prismaStub.credentialRecord.findMany).toHaveBeenCalledWith({
      where: { userId: UID },
      orderBy: { updatedAt: "desc" },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: 66,
      encrypted: true,
      byteSize: expect.any(Number),
      refCount: 2,
    });
  });

  it("credentialRename 校验整数 id 与非空名后透传（userId 注入）", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue({ id: 66 });
    await handler("uitest:credentialRename")(undefined, UID, 66, "新名");
    expect(prismaStub.credentialRecord.update).toHaveBeenCalledWith({
      where: { id: 66 },
      data: { name: "新名" },
    });
    await expect(
      handler("uitest:credentialRename")(undefined, UID, 66, ""),
    ).rejects.toThrow("name 必须为非空字符串");
    await expect(
      handler("uitest:credentialRename")(undefined, UID, "66", "x"),
    ).rejects.toThrow("credentialId 必须为整数");
  });

  it("credentialDelete 被引拦截：{ok:false, caseNames} 不删行", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue({ id: 66 });
    prismaStub.testCase.findMany.mockResolvedValue([
      { name: "登录冒烟" },
      { name: "下单流" },
    ]);
    const result = await handler("uitest:credentialDelete")(undefined, UID, 66);
    expect(result).toEqual({ ok: false, caseNames: ["登录冒烟", "下单流"] });
    expect(prismaStub.credentialRecord.deleteMany).not.toHaveBeenCalled();
  });

  it("credentialDelete 无引用：{ok:true} 删行（userId 隔离）", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue({ id: 66 });
    prismaStub.testCase.findMany.mockResolvedValue([]);
    prismaStub.credentialRecord.deleteMany.mockResolvedValue({ count: 1 });
    const result = await handler("uitest:credentialDelete")(undefined, UID, 66);
    expect(result).toEqual({ ok: true });
    expect(prismaStub.credentialRecord.deleteMany).toHaveBeenCalledWith({
      where: { id: 66, userId: UID },
    });
  });
});

describe("uitest:runList 越权防护（testRun 无 userId 列）", () => {
  it("getCase null → 拒绝且不查 runs（不泄露运行史）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    await expect(handler("uitest:runList")(undefined, UID, 5)).rejects.toThrow(
      "用例不存在或无权访问",
    );
    expect(prismaStub.testRun.findMany).not.toHaveBeenCalled();
  });

  it("归属通过 → 透传 listRuns（limit 可选）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    prismaStub.testRun.findMany.mockResolvedValue([]);
    await handler("uitest:runList")(undefined, UID, 5, 20);
    expect(prismaStub.testRun.findMany).toHaveBeenCalledWith({
      where: { caseId: 5 },
      orderBy: { id: "desc" },
      take: 20,
    });
  });

  it("归属通过 → 透传 slim 入参（true 注入 omit 剔除快照大列；未传不带 omit 键）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    prismaStub.testRun.findMany.mockResolvedValue([]);
    await handler("uitest:runList")(undefined, UID, 5, 1, true);
    expect(prismaStub.testRun.findMany).toHaveBeenCalledWith({
      where: { caseId: 5 },
      orderBy: { id: "desc" },
      take: 1,
      omit: { stepsSnapshotJson: true },
    });
    // slim 未传（详情展开全量）：findMany 参数无 omit 键，行为不变
    await handler("uitest:runList")(undefined, UID, 5);
    expect(prismaStub.testRun.findMany).toHaveBeenLastCalledWith({
      where: { caseId: 5 },
      orderBy: { id: "desc" },
    });
  });
});

describe("uitest:runGet / screenshotRead", () => {
  it("runGet 走 getRunWithSteps（归属内含：run→case→userId）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    const result = await handler("uitest:runGet")(undefined, UID, 9);
    expect(prismaStub.testRun.findUnique).toHaveBeenCalledWith({
      where: { id: 9 },
    });
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { id: 5, userId: UID },
      select: { id: true },
    });
    expect(result).toMatchObject({ run: { id: 9 }, steps: [] });
  });

  it("screenshotRead 越权 run → 拒绝（getRunWithSteps null）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue(null);
    await expect(
      handler("uitest:screenshotRead")(
        undefined,
        UID,
        9,
        "uitest/runs/9/a.png",
      ),
    ).rejects.toThrow("运行不存在或无权访问");
  });

  it("screenshotRead ../ 穿越拒绝（resolve 后前缀校验）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    await expect(
      handler("uitest:screenshotRead")(
        undefined,
        UID,
        9,
        "uitest/runs/../../database/local.db",
      ),
    ).rejects.toThrow("截图路径越界");
    // 兄弟目录变体（runs-evil）同样拒绝——前缀须带分隔符
    await expect(
      handler("uitest:screenshotRead")(
        undefined,
        UID,
        9,
        "uitest/runs-evil/secret.png",
      ),
    ).rejects.toThrow("截图路径越界");
  });

  it("screenshotRead 跨 run 越权拒绝：持自己 run 借 relPath 读他人 run 截图（终审 C1）", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    // 归属校验只认 runId=9，relPath 却指他人 run（10）的截图——路径校验
    // 须绑当次 runId（uitest/runs/<runId>/ 子树），runs 根校验拦不住
    await expect(
      handler("uitest:screenshotRead")(
        undefined,
        UID,
        9,
        "uitest/runs/10/step-0.png",
      ),
    ).rejects.toThrow("截图路径越界");
  });

  it("screenshotRead 归属 + 界内路径 → 返回 base64", async () => {
    prismaStub.testRun.findUnique.mockResolvedValue({ id: 9, caseId: 5 });
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5 });
    prismaStub.testStepResult.findMany.mockResolvedValue([]);
    const shotPath = path.join(
      appDataHome(),
      "uitest",
      "runs",
      "9",
      "step-0.png",
    );
    mkdirSync(path.dirname(shotPath), { recursive: true });
    writeFileSync(shotPath, Buffer.from("png-bytes"));
    const base64 = await handler("uitest:screenshotRead")(
      undefined,
      UID,
      9,
      "uitest/runs/9/step-0.png",
    );
    expect(Buffer.from(base64 as string, "base64").toString()).toBe(
      "png-bytes",
    );
    rmSync(path.dirname(shotPath), { recursive: true, force: true });
  });
});

/** 重放 happy path 桩：归属用例 + run 建行/收口 + 临时 context（runCase
 *  IPC 面与 replayCase 直调面共用） */
function stubHappyPath() {
  prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
  prismaStub.testRun.create.mockResolvedValue({ id: 9 });
  prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
  prismaStub.testCase.update.mockResolvedValue(makeCaseRow());
  // 落库中断用例的 mockRejectedValue 会跨用例残留（clearAllMocks 只清
  // calls 不清实现）——桩内统一还原健康实现，返回值 persist 不消费
  prismaStub.testStepResult.create.mockResolvedValue(undefined);
  const fake = makeFakePage();
  const close = vi.fn(async () => {});
  hostMock.openEphemeral.mockResolvedValue({ page: fake, close });
  return { close, page: fake };
}

describe("uitest:runCase 重放（openEphemeral 无会话场景）", () => {
  it("happy path：createRun(replay)→openEphemeral→runTestSteps→逐步落库→finishRun", async () => {
    const { close } = stubHappyPath();
    const summary = (await handler("uitest:runCase")(undefined, UID, 5)) as {
      id: number;
      status: string;
      passedSteps: number;
      totalSteps: number;
    };
    expect(summary).toEqual({
      id: 9,
      status: "passed",
      passedSteps: 1,
      failedSteps: 0,
      totalSteps: 1,
      error: null,
    });
    // ruling 4 时序：归属 → createRun(replay，无 sessionId) → openEphemeral
    expect(prismaStub.testRun.create.mock.invocationCallOrder[0]).toBeLessThan(
      hostMock.openEphemeral.mock.invocationCallOrder[0],
    );
    expect(prismaStub.testRun.create).toHaveBeenCalledWith({
      data: {
        caseId: 5,
        triggerType: "replay",
        stepsSnapshotJson: '[{"kind":"goto","url":"/"}]',
        status: "running",
      },
      select: { id: true },
    });
    expect(prismaStub.testStepResult.create).toHaveBeenCalledTimes(1);
    expect(prismaStub.testStepResult.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        runId: 9,
        stepIndex: 0,
        status: "passed",
      }),
    });
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: expect.objectContaining({
        status: "passed",
        passedSteps: 1,
        failedSteps: 0,
        totalSteps: 1,
      }),
      select: { caseId: true },
    });
    // finishRun 同步 lastRunAt
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { lastRunAt: expect.any(Date) },
    });
    // 验证 context 必收口
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("用例不存在/非本人 → 拒绝且不建 run", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    await expect(handler("uitest:runCase")(undefined, UID, 5)).rejects.toThrow(
      "用例不存在或无权访问",
    );
    expect(prismaStub.testRun.create).not.toHaveBeenCalled();
    expect(hostMock.openEphemeral).not.toHaveBeenCalled();
  });

  it("createRun 后落库中断（recordStepResult 拒）→ best-effort error 收口", async () => {
    const { close } = stubHappyPath();
    prismaStub.testStepResult.create.mockRejectedValue(new Error("db locked"));
    await expect(handler("uitest:runCase")(undefined, UID, 5)).rejects.toThrow(
      "db locked",
    );
    // 业务 finishRun 未达（persist 先抛）：仅 best-effort error 收口一次 update
    expect(prismaStub.testRun.update).toHaveBeenCalledTimes(1);
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: expect.objectContaining({
        status: "error",
        totalSteps: 1,
        error: expect.stringContaining("重放中断"),
      }),
      select: { caseId: true },
    });
    // 验证 context 无论成败必收口（Review Focus 5 同款）
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("openEphemeral 失败 → 已落 run 收口 error 后上抛", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
    hostMock.openEphemeral.mockRejectedValue(new Error("launch timeout"));
    await expect(handler("uitest:runCase")(undefined, UID, 5)).rejects.toThrow(
      "launch timeout",
    );
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: expect.objectContaining({ status: "error" }),
      select: { caseId: true },
    });
  });
});

/** 广播捕获：getAllWindows 返回带 webContents.send 记录的假窗（T4 观察
 *  流与三期 runFinished 完成事件两个 describe 共用，置模块层防复制） */
function captureBroadcast() {
  const sends: Array<{ channel: string; payload: unknown }> = [];
  browserWindowMock.getAllWindows.mockReturnValue([
    {
      isDestroyed: () => false,
      webContents: {
        send: (channel: string, payload: unknown) =>
          sends.push({ channel, payload }),
      },
    },
  ]);
  return sends;
}

/** T2 参数化面直调（不经 IPC）：opts.triggerType 透传 createRun（automation
 *  T3 复用）、缺省 "replay" 回归钉住、返回形状逐字段不变 */
describe("replayCase 参数化 triggerType（automation 复用）", () => {
  it('opts.triggerType:"schedule" → createRun 收到 "schedule"', async () => {
    stubHappyPath();
    await replayCase(UID, 5, { triggerType: "schedule" });
    expect(prismaStub.testRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ triggerType: "schedule" }),
      select: { id: true },
    });
  });

  it("缺省调用 createRun 仍收 replay，返回形状逐字段不变", async () => {
    stubHappyPath();
    const summary = await replayCase(UID, 5);
    expect(prismaStub.testRun.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ triggerType: "replay" }),
      select: { id: true },
    });
    expect(summary).toEqual({
      id: 9,
      status: "passed",
      passedSteps: 1,
      failedSteps: 0,
      totalSteps: 1,
      error: null,
    });
  });
});

/** 重放读侧登录态（三期 T4，R40 一期欠账补建）：用例行 credentialId ??
 *  storageStateRelPath 两源回落——vault 解封→数据根临时文件→finally 删
 *  →touch；解封失败匿名照跑（Review Focus 4）；relPath 直读；automation
 *  schedule 触发同链零分支自动继承。 */
describe("replayCase 重放读侧登录态（R40 一期欠账补建）", () => {
  /** openEphemeral 消费点桩：记录临时文件在消费瞬间的存在性与内容 */
  function stubEphemeralCapture() {
    let pathAtEphemeral: string | undefined;
    let contentAtEphemeral: string | null = null;
    hostMock.openEphemeral.mockImplementation(
      async (o: { storageStatePath?: string } = {}) => {
        pathAtEphemeral = o?.storageStatePath;
        contentAtEphemeral =
          o?.storageStatePath && existsSync(o.storageStatePath)
            ? readFileSync(o.storageStatePath, "utf8")
            : null;
        const fake = makeFakePage();
        return { page: fake, close: vi.fn(async () => {}) };
      },
    );
    return {
      get path() {
        return pathAtEphemeral;
      },
      get content() {
        return contentAtEphemeral;
      },
    };
  }

  it("credentialId 命中：解封→数据根 uitest/tmp/ 临时文件喂 openEphemeral→finally 删→touchCredentialUsed", async () => {
    const stateJson = JSON.stringify({
      cookies: [{ name: "sid", value: "abc" }],
      origins: [],
    });
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      sealedBlob: "enc:v1:SEALED",
    });
    secretFieldMock.openSecret.mockResolvedValueOnce(stateJson);
    const cap = stubEphemeralCapture();
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());

    await replayCase(UID, 5);

    const used = cap.path;
    expect(used).toBeDefined();
    expect(used.startsWith(path.join(appDataHome(), "uitest", "tmp"))).toBe(
      true,
    );
    expect(used.endsWith(".json")).toBe(true);
    expect(cap.content).toBe(stateJson);
    // 读侧解封走单点 CREDENTIAL_FIELD（AAD 附加数据——评审 Important 1
    // 相等性钉：写侧 seal 与读侧 open 必须同源常量，漂移即解封 null
    // → 静默匿名）
    expect(secretFieldMock.openSecret).toHaveBeenCalledWith(
      CREDENTIAL_FIELD,
      "enc:v1:SEALED",
    );
    // 返回后 finally 已删临时文件（凭据内容不驻盘长存）
    expect(existsSync(used)).toBe(false);
    // 命中 vault 成功加载 → touch（裸 UPDATE 只写 lastUsedAt）
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
      "UPDATE credentialRecord SET lastUsedAt = ? WHERE id = ? AND userId = ?",
      expect.any(Date),
      66,
      UID,
    );
  });

  it("解封失败（openSecret null）→ 跳过登录态匿名照跑不阻断（Review Focus 4），不 touch", async () => {
    // 先 happy 桩后覆写行（stubHappyPath 内部默认行会覆盖先前 mock）
    const { close, page } = stubHappyPath();
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      sealedBlob: "enc:v1:SEALED",
    });
    secretFieldMock.openSecret.mockResolvedValueOnce(null);

    const summary = await replayCase(UID, 5);

    expect(summary.status).toBe("passed");
    expect(hostMock.openEphemeral).toHaveBeenCalledWith({});
    expect(close).toHaveBeenCalledTimes(1);
    expect(page.__cdp.send).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("credentialId 指向他人/缺失凭据（repo null）→ 同款匿名照跑", async () => {
    stubHappyPath();
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 77 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);

    const summary = await replayCase(UID, 5);

    expect(summary.status).toBe("passed");
    expect(hostMock.openEphemeral).toHaveBeenCalledWith({});
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
  });

  it("无 credentialId 走 relPath 直读（数据根 join），不解封不 touch 不落临时文件", async () => {
    const { close } = stubHappyPath();
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({
        credentialId: null,
        storageStateRelPath: "uitest/storage-states/legacy.json",
      }),
    );

    await replayCase(UID, 5);

    expect(hostMock.openEphemeral).toHaveBeenCalledWith({
      storageStatePath: path.join(
        appDataHome(),
        "uitest",
        "storage-states",
        "legacy.json",
      ),
    });
    expect(secretFieldMock.openSecret).not.toHaveBeenCalled();
    expect(prismaStub.$executeRawUnsafe).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("两源皆无 → openEphemeral({}) 匿名重放（一期行为保持）", async () => {
    stubHappyPath();

    await replayCase(UID, 5);

    expect(hostMock.openEphemeral).toHaveBeenCalledWith({});
    expect(prismaStub.credentialRecord.findFirst).not.toHaveBeenCalled();
  });

  it("automation schedule 触发同链继承（读侧零分支——定时批自动获得登录态）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      sealedBlob: "enc:v1:SEALED",
    });
    secretFieldMock.openSecret.mockResolvedValueOnce(
      JSON.stringify({ cookies: [{ name: "sid" }], origins: [] }),
    );
    const cap = stubEphemeralCapture();
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());

    await replayCase(UID, 5, { triggerType: "schedule", observe: false });

    expect(cap.path).toBeDefined();
    expect(cap.path.startsWith(path.join(appDataHome(), "uitest", "tmp"))).toBe(
      true,
    );
    expect(existsSync(cap.path)).toBe(false);
    expect(prismaStub.$executeRawUnsafe).toHaveBeenCalledWith(
      "UPDATE credentialRecord SET lastUsedAt = ? WHERE id = ? AND userId = ?",
      expect.any(Date),
      66,
      UID,
    );
  });

  it("openEphemeral 失败窗口：已落临时文件仍被回收（不泄漏凭据内容）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      sealedBlob: "enc:v1:SEALED",
    });
    secretFieldMock.openSecret.mockResolvedValueOnce(
      JSON.stringify({ cookies: [], origins: [] }),
    );
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
    let leakedPath: string | undefined;
    hostMock.openEphemeral.mockImplementationOnce(
      async (o: { storageStatePath?: string } = {}) => {
        leakedPath = o?.storageStatePath;
        throw new Error("launch timeout");
      },
    );

    await expect(replayCase(UID, 5)).rejects.toThrow("launch timeout");

    // openEphemeral 拒前临时文件已落盘；中断路径仍回收（rm force 幂等）
    expect(leakedPath).toBeDefined();
    expect(existsSync(leakedPath)).toBe(false);
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: expect.objectContaining({ status: "error" }),
      select: { caseId: true },
    });
  });
});

describe("chromium 二进制解析装配", () => {
  it("readChromiumRevision 经 playwright-core browsers.json 读实值 1255", () => {
    // ruling 2：require.resolve("playwright-core/package.json") 的 dirname 拼
    // browsers.json（exports map 不含子路径）；当前装订 1.65.1 的 chromium 实值
    expect(readChromiumRevision()).toBe("1255");
  });

  it("resolveBinaryForHost：channel 降级记 warn 并透传结果（T6 点名）", async () => {
    resolveChromiumBinaryMock.mockResolvedValue({
      executablePath: null,
      channel: "msedge",
      source: "channel",
    });
    const resolution = await resolveBinaryForHost();
    expect(resolution).toEqual({
      executablePath: null,
      channel: "msedge",
      source: "channel",
    });
    expect(logMock.warn).toHaveBeenCalledTimes(1);
  });

  it("resolveBinaryForHost：cached 直用不记 warn，deps 携实值 revision", async () => {
    resolveChromiumBinaryMock.mockResolvedValue({
      executablePath: "C:/chromium-1255/chrome.exe",
      channel: null,
      source: "cached",
    });
    const resolution = await resolveBinaryForHost();
    expect(resolution.source).toBe("cached");
    expect(logMock.warn).not.toHaveBeenCalled();
    expect(resolveChromiumBinaryMock).toHaveBeenCalledWith(
      expect.objectContaining({
        browsersJson: { revision: "1255" },
        platform: process.platform,
      }),
    );
  });
});

/** 二期 T4 重放观察流：runCase observe 参（缺省 true）与 replayCase 直调
 *  observe 透传（automation T3 面）。广播经 browserWindowMock 假窗
 *  webContents.send 捕获；CDP 启动/停止经 fake page 的 mock CDP 会话
 *  （Page.startScreencast / detach）断言——真实 startScreencast 消费。 */
describe("uitest:runCase observe 观察流（二期 T4）", () => {
  it("observe 缺省（true）：runStarted 推送 + CDP screencast 启动 + 结束 stop detach", async () => {
    const sends = captureBroadcast();
    const { close, page } = stubHappyPath();

    const summary = (await handler("uitest:runCase")(undefined, UID, 5)) as {
      id: number;
    };

    expect(summary.id).toBe(9);
    // runStarted + runFinished（三期完成事件）两条；payload 逐字
    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "passed" },
      },
    ]);
    // CDP 会话已开且 Page.startScreencast 参数逐字（真实 startScreencast）
    expect(page.newCDPSession).toHaveBeenCalledTimes(1);
    expect(page.__cdp.send).toHaveBeenCalledWith("Page.startScreencast", {
      format: "jpeg",
      maxWidth: 1280,
      quality: 70,
    });
    // 结束 stop：detach 收口，先于验证 context close
    expect(page.__cdp.detach).toHaveBeenCalledTimes(1);
    expect(page.__cdp.detach.mock.invocationCallOrder[0]).toBeLessThan(
      close.mock.invocationCallOrder[0],
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("observe=false：不推 runStarted、不开 screencast 会话（runFinished 与 observe 解耦仍推）", async () => {
    const sends = captureBroadcast();
    const { close, page } = stubHappyPath();

    const summary = (await handler("uitest:runCase")(
      undefined,
      UID,
      5,
      false,
    )) as { id: number };

    expect(summary.id).toBe(9);
    expect(sends).toEqual([
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "passed" },
      },
    ]);
    expect(page.newCDPSession).not.toHaveBeenCalled();
    expect(page.__cdp.send).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("observe 显式 true：同缺省路径（runStarted/runFinished + screencast 启停）", async () => {
    const sends = captureBroadcast();
    const { page } = stubHappyPath();

    await handler("uitest:runCase")(undefined, UID, 5, true);

    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "passed" },
      },
    ]);
    expect(page.newCDPSession).toHaveBeenCalledTimes(1);
    expect(page.__cdp.detach).toHaveBeenCalledTimes(1);
  });

  it("replayCase 直调不传 observe（automation 缺省面）：无 runStarted 无 CDP，runFinished 仍推", async () => {
    const sends = captureBroadcast();
    const { page } = stubHappyPath();

    await replayCase(UID, 5);

    expect(sends).toEqual([
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "passed" },
      },
    ]);
    expect(page.newCDPSession).not.toHaveBeenCalled();
  });

  it("replayCase 直调 observe:true（automation T3 透传面）：runStarted/runFinished + CDP 启停", async () => {
    const sends = captureBroadcast();
    const { page } = stubHappyPath();

    await replayCase(UID, 5, { observe: true });

    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "passed" },
      },
    ]);
    expect(page.newCDPSession).toHaveBeenCalledTimes(1);
    expect(page.__cdp.send).toHaveBeenCalledWith("Page.startScreencast", {
      format: "jpeg",
      maxWidth: 1280,
      quality: 70,
    });
    expect(page.__cdp.detach).toHaveBeenCalledTimes(1);
  });

  it("observe 非布尔 → 拒绝（参数校验）", async () => {
    stubHappyPath();
    await expect(
      handler("uitest:runCase")(undefined, UID, 5, "yes"),
    ).rejects.toThrow("observe 必须为布尔值");
  });
});

/** 三期 Task 1 完成事件：replayCase 返回前广播 uitest:runFinished——手动
 *  runCase handler 与 automation executeUitestTask 双路径共用 replayCase
 *  自动覆盖；与 observe 解耦（observe=false 也推，统一收口 automation
 *  observe 完成面）；重放中断 catch 收口 error 路径同推（payload.status
 *  与 finishRun 落库 status 同源）。 */
describe("uitest:runFinished 完成事件（三期 Task 1，与 observe 解耦）", () => {
  it("passed：finishRun 后返回前广播，payload 逐字（runId/caseId/status）", async () => {
    const sends = captureBroadcast();
    stubHappyPath();

    const summary = (await handler("uitest:runCase")(undefined, UID, 5)) as {
      status: string;
    };

    expect(summary.status).toBe("passed");
    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "passed" },
      },
    ]);
  });

  it("failed：步骤失败 run → status failed（与 finishRun 落库 status 同源）", async () => {
    const sends = captureBroadcast();
    const { page } = stubHappyPath();
    page.goto.mockRejectedValue(new Error("导航失败"));

    const summary = (await handler("uitest:runCase")(undefined, UID, 5)) as {
      status: string;
    };

    expect(summary.status).toBe("failed");
    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "failed" },
      },
    ]);
    // 落库 status 与事件 status 同源（finishRun failed）
    expect(prismaStub.testRun.update).toHaveBeenCalledWith({
      where: { id: 9 },
      data: expect.objectContaining({ status: "failed" }),
      select: { caseId: true },
    });
  });

  it("error：重放中断（openEphemeral 拒）→ best-effort 收口 error 后广播再上抛", async () => {
    const sends = captureBroadcast();
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    prismaStub.testRun.create.mockResolvedValue({ id: 9 });
    prismaStub.testRun.update.mockResolvedValue({ caseId: 5 });
    hostMock.openEphemeral.mockRejectedValue(new Error("launch timeout"));

    await expect(handler("uitest:runCase")(undefined, UID, 5)).rejects.toThrow(
      "launch timeout",
    );

    expect(sends).toEqual([
      { channel: "uitest:runStarted", payload: { runId: 9, caseId: 5 } },
      {
        channel: "uitest:runFinished",
        payload: { runId: 9, caseId: 5, status: "error" },
      },
    ]);
  });
});

/** 启动清扫（评审 Important 2）：进程崩溃/断电可致解封明文滞留
 *  uitest/tmp/（finally/catch 只覆盖进程内窗口）——应用启动链在孤儿
 *  run 清扫（R12）同点全量清空该目录。残留文件→全删并计数；目录
 *  不存在（从未写过临时文件）→静默 0 不炸。 */
describe("uitest/tmp 明文临时文件启动清扫（评审 Important 2）", () => {
  const tmpDir = () => path.join(appDataHome(), "uitest", "tmp");

  it("残留文件 → 全量清除并返回删除数", async () => {
    mkdirSync(tmpDir(), { recursive: true });
    const keepOutside = path.join(appDataHome(), "uitest", "tmp-keep.json");
    writeFileSync(path.join(tmpDir(), "a.json"), "PLAINTEXT-A");
    writeFileSync(path.join(tmpDir(), "b.json"), "PLAINTEXT-B");
    writeFileSync(keepOutside, "outside-tmp-dir");

    const removed = await sweepStaleTempStorageStates(appDataHome());

    expect(removed).toBe(2);
    expect(existsSync(tmpDir())).toBe(false);
    expect(existsSync(keepOutside)).toBe(true);
    rmSync(keepOutside, { force: true });
  });

  it("目录不存在（从未写过临时文件）→ 静默 0 不炸", async () => {
    rmSync(tmpDir(), { recursive: true, force: true });

    const removed = await sweepStaleTempStorageStates(appDataHome());

    expect(removed).toBe(0);
  });

  it("半破坏目录（tmp 下有子目录）→ 一并清除", async () => {
    mkdirSync(path.join(tmpDir(), "nested"), { recursive: true });
    writeFileSync(path.join(tmpDir(), "nested", "c.json"), "PLAINTEXT-C");

    const removed = await sweepStaleTempStorageStates(appDataHome());

    expect(removed).toBe(1);
    expect(existsSync(tmpDir())).toBe(false);
  });
});
