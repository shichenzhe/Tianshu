/**
 * 中心用例库编排三通道单测（四期 T4，spec 2026-11-28 §3）：发布/拉取/同步
 * 的主进程编排语义——
 * - 发布（R61/R62/R73）：前置拒发全在主进程（登录态两源任一在场/空
 *   baseUrl → 拒且 remote 未被调），载荷恰六字段（configJson nullable
 *   直传——EN1 工程版批 1；凭据/登录态字段永不外发），remote 失败本地
 *   不动（先远端后本地，半写窗口为零），成功后
 *   attachCentral 回填 centralId；
 * - 发布口 FG 混版本门控（台账 P2-9）：带 frames 的用例才 GET info 现取
 *   能力，缺 uitestFrames / 请求失败 / 回包不成形一律拒发（fail-closed），
 *   不带 frames 零额外请求；
 * - 拉取（R68 幂等双用途）：remote get 全量 → upsertCentralCache 新建/
 *   刷新两分支（真装配：真 repo + mock prisma，断言落库入参）；
 * - 同步（R67/R68）：本地行查 centralId（无 → 拒且 remote 未被调）→
 *   remote get：HTTP 404 → detachCentral（中心已删恢复私有）、成功 →
 *   upsertCentralCache 刷新。
 * - 版本来源 team（DR 批1 Task 6，DR61/DR62）：拉取建行落第 1 版、同步内容
 *   没变不产生版本、同步改了内容产生一版（仓储语义的穷举在
 *   uitest-repo.test「版本记录」）。
 * handleUser 经捕获 mock 直调 handler（uitest-ipc.test 先例）；prisma/
 * electron/UitestHost/连接注册表全 stub（connections 模块 mock——编排
 * 只消费 registry.request 单一入口）。
 */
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
  // 版本历史表（testCaseVersion，DR 批1 v20——Task 6 起 upsertCentralCache
  // 建行/刷新落版本行，来源 team）：缺桩时版本写入失败会被吞成一条 warn，
  // 测试照样绿却没走到版本记录
  testCaseVersion: {
    create: vi.fn(),
    deleteMany: vi.fn(),
  },
  $transaction: vi.fn(),
  $executeRawUnsafe: vi.fn(),
}));

const handleUserMock = vi.hoisted(() => vi.fn());

/** 连接注册表替身：编排三通道只消费 registry.request（connId, method,
 *  wirePath, body）→ {status, body} 信封 */
const remoteRequest = vi.hoisted(() => vi.fn());
vi.mock("../../electron/domains/console/connections", () => ({
  serverConnections: { request: remoteRequest },
}));

/** security 域密封/解封替身（uitest-storage-state 模块加载面） */
const secretFieldMock = vi.hoisted(() => ({
  sealSecret: vi.fn(async (_field: string, value: string | null) => value),
  openSecret: vi.fn(async (_field: string, stored: string | null) => stored),
}));
vi.mock("../../electron/domains/security/secret-field", () => secretFieldMock);

/** electron 替身（uitest-ipc.test 先例）：注册期无窗无对话框 */
vi.mock("electron", () => ({
  app: {
    getPath: vi.fn((key: string) => `/tmp/tianshu-uitest-central/${key}`),
    isPackaged: false,
  },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
  ipcMain: { handle: vi.fn() },
  dialog: { showSaveDialog: vi.fn(async () => ({ canceled: true })) },
}));

const logMock = vi.hoisted(() => ({
  warn: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));
vi.mock("../../electron/commons/Log", () => ({ default: logMock }));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));
vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: (ch: string, fn: (...args: unknown[]) => unknown) =>
    handleUserMock(ch, fn),
}));
vi.mock(
  "../../electron/domains/ai/uitest/uitest-browser",
  async (importOriginal) => ({
    // 批 4（EN12）：真实模块常量面照载（CONTEXT_VIEWPORT——uitest-ipc 值引用）
    ...(await importOriginal<object>()),
    UitestHost: vi.fn(function UitestHostFake() {
      return {
        openEphemeral: vi.fn(),
        openSession: vi.fn(),
        forSession: vi.fn(() => null),
        closeSession: vi.fn(),
        dispose: vi.fn(),
      };
    }),
  }),
);
const resolveChromiumBinaryMock = vi.hoisted(() => vi.fn());
vi.mock("../../electron/domains/ai/uitest/binary-resolver", () => ({
  resolveChromiumBinary: resolveChromiumBinaryMock,
}));

import { registerUitestIpc } from "../../electron/domains/ai/uitest/uitest-ipc";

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

function makeCaseRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 5,
    userId: UID,
    workspaceId: 7,
    name: "登录冒烟",
    description: null,
    baseUrl: "http://example.com",
    stepsJson: '[{"kind":"goto","url":"/"}]',
    configJson: null,
    tagsJson: null,
    enabled: true,
    credentialId: null,
    storageStateRelPath: null,
    centralId: null,
    // DR 批1 v20 新列（Task 6 顺手补齐，照 TestCaseRow 实际列）：version 是
    // 版本记录取快照版本号的来源——updateCase / upsertCentralCache 刷新径
    // 把更新后的行交给版本记录，夹具缺这一列时快照的 version 是 undefined
    folderId: null,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
    ...overrides,
  };
}

/** 中心 get/publish 端点全量行（tianshu-server case-library.controller
 *  get 出参同构；configJson——EN1 工程版批 1 Task 12a 起 server 全量透出，
 *  旧 server 载荷缺席 → 编排侧 ?? null 归一） */
function centralDetail(overrides: Record<string, unknown> = {}) {
  return {
    id: "ct-1",
    name: "登录冒烟",
    baseUrl: "http://central.example.com",
    description: "团队用例",
    tagsJson: null,
    version: 2,
    stepsJson: '[{"kind":"goto","url":"/central"}]',
    configJson: null,
    createdBy: "张三",
    lastModifiedBy: "李四",
    lastModifiedAt: "2026-11-28T10:00:00.000Z",
    editing: null,
    ...overrides,
  };
}

const OK_ENVELOPE = (data: unknown) => ({
  status: 200,
  body: { code: "2000", success: true, data, message: "success" },
});
const FAIL_ENVELOPE = (status: number, message: string) => ({
  status,
  body: { code: "4000", success: false, data: null, message },
});

/** 本地行挂 centralId 后的中心权威六字段刷新载荷（upsertCentralCache
 *  刷新分支落库形状——评审 Important I1 只刷权威字段语义；configJson
 *  EN1 工程版批 1 Task 12a 入集——编排转发 detail.configJson，缺席/旧
 *  server 归一 null=全缺省） */
const REFRESH_SIX_FIELDS = (detail: ReturnType<typeof centralDetail>) => ({
  name: detail.name,
  baseUrl: detail.baseUrl,
  description: detail.description,
  stepsJson: detail.stepsJson,
  tagsJson: detail.tagsJson,
  configJson: detail.configJson ?? null,
});

beforeEach(() => {
  vi.clearAllMocks();
  registerUitestIpc();
});

describe("uitest:casePublishToTeam 发布编排（R61/R62/R73）", () => {
  it("happy path：前置通过 → remote POST publish 载荷恰六字段（含 configJson——EN1）→ attachCentral 回填 centralId → {centralId, version}", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ centralId: "ct-1" }),
    );
    remoteRequest.mockResolvedValue(OK_ENVELOPE({ id: "ct-1", version: 1 }));

    const result = (await handler("uitest:casePublishToTeam")(undefined, UID, {
      caseId: 5,
      connId: "c1",
    })) as { centralId: string; version: number };

    expect(result).toEqual({ centralId: "ct-1", version: 1 });
    // 载荷恰六字段（Review Focus 4 深度断言 Object.keys；configJson
    // nullable 直传——EN1 工程版批 1）：凭据/登录态字段（credentialId/
    // storageStateRelPath/centralId/enabled/...）永不外发
    expect(remoteRequest).toHaveBeenCalledTimes(1);
    const [connId, method, wirePath, payload] =
      vi.mocked(remoteRequest).mock.calls[0];
    expect(connId).toBe("c1");
    expect(method).toBe("POST");
    expect(wirePath).toBe("case-library/publish");
    expect(Object.keys(payload as object).sort()).toEqual([
      "baseUrl",
      "configJson",
      "description",
      "name",
      "stepsJson",
      "tagsJson",
    ]);
    expect(payload).toEqual({
      name: "登录冒烟",
      baseUrl: "http://example.com",
      description: null,
      stepsJson: '[{"kind":"goto","url":"/"}]',
      tagsJson: null,
      configJson: null,
    });
    // 回填：attachCentral 直写 centralId（不经 updateCase——R69 语义是拦
    // 编辑，且其 patch 白名单无 centralId）
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { centralId: "ct-1" },
    });
    // 先远端后本地：remote 成功才回填（失败窗口零半写）
    expect(remoteRequest.mock.invocationCallOrder[0]).toBeLessThan(
      prismaStub.testCase.update.mock.invocationCallOrder[0],
    );
  });

  it("含 credentialId 行 carry=false 拒发（R62 维持——remote 未被调、本地不写；缺省携带面在 uitest-ipc-vault.test）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66 }),
    );
    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
        carryCredential: false,
      }),
    ).rejects.toThrow("登录态用例待团队凭据线");
    expect(remoteRequest).not.toHaveBeenCalled();
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("含 storageStateRelPath 行拒发（R85 永久拒发——legacy 登录态不可携带，文案引导重录铸凭据）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ storageStateRelPath: "uitest/storage-states/legacy.json" }),
    );
    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow("请先重录铸凭据再发布");
    expect(remoteRequest).not.toHaveBeenCalled();
  });

  it("baseUrl 空拒发（remote 未被调）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ baseUrl: null }),
    );
    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow("请先补 baseUrl");
    expect(remoteRequest).not.toHaveBeenCalled();
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("remote 失败 → 错误透传（message 原文）且本地不动（零半写）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    remoteRequest.mockResolvedValue(FAIL_ENVELOPE(400, "名称不能为空"));
    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow("名称不能为空");
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("用例不存在/非本人 → 拒且 remote 未被调", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 99,
        connId: "c1",
      }),
    ).rejects.toThrow("用例不存在或无权访问");
    expect(remoteRequest).not.toHaveBeenCalled();
  });

  // AI 判定批 4（AJ30 导出闸，spec 2026-12-31-uitest-llm-judgment）：三处
  // 守之一——发布前遍历（含 loop / branch 子步平铺）确认没有缺 prompt 的
  // ai 断言步（编辑器闸在 step-forms 的 EXPECT_REQUIRED_KEYS、驱动侧在
  // runner 的 runAiExpect，本闸守发布）。
  it("AJ30 导出闸：ai 步缺 prompt / 纯空白 → 拒发（含 loop 与 branch else 臂的子步），remote 未被调", async () => {
    const gateCases: string[] = [
      '[{"kind":"expect","matcher":"ai","args":{}}]',
      '[{"kind":"expect","matcher":"ai","args":{"prompt":"   "}}]',
      '[{"kind":"loop","count":2,"steps":[{"kind":"expect","matcher":"ai","args":{}}]}]',
      '[{"kind":"branch","condition":{"left":"x","op":"eq","right":"y"},"then":[{"kind":"goto","url":"/"}],"else":[{"kind":"expect","matcher":"ai","args":{}}]}]',
    ];
    for (const stepsJson of gateCases) {
      prismaStub.testCase.findFirst.mockResolvedValue(
        makeCaseRow({ stepsJson }),
      );
      await expect(
        handler("uitest:casePublishToTeam")(undefined, UID, {
          caseId: 5,
          connId: "c1",
        }),
      ).rejects.toThrow("AI 判定断言必须填写判定提示词（args.prompt）后再发布");
      expect(remoteRequest).not.toHaveBeenCalled();
      expect(prismaStub.testCase.update).not.toHaveBeenCalled();
    }
  });

  it("AJ30 导出闸：ai 步带 prompt → 照常发布（闸不拦合规用例）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({
        stepsJson:
          '[{"kind":"expect","matcher":"ai","args":{"prompt":"页面显示登录成功"}}]',
      }),
    );
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ centralId: "ct-9" }),
    );
    remoteRequest.mockResolvedValue(OK_ENVELOPE({ id: "ct-9", version: 1 }));

    const result = (await handler("uitest:casePublishToTeam")(undefined, UID, {
      caseId: 5,
      connId: "c1",
    })) as { centralId: string; version: number };

    expect(result).toEqual({ centralId: "ct-9", version: 1 });
    expect(remoteRequest).toHaveBeenCalledTimes(1);
  });

  it("AJ30 导出闸：stepsJson 解析失败 → 受控报错（同 replayCase 口径——发布不送解析不了的步骤），remote 未被调", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ stepsJson: "not json" }),
    );
    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow("步骤快照解析失败");
    expect(remoteRequest).not.toHaveBeenCalled();
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  // FG 批（混版本能力门控，台账 P2-9，spec 2027-01-02-uitest-frames-capability-
  // gate §5.4）：带 frames 的用例只发给上报 uitestFrames 的服务端——旧服务
  // 端或陈旧 core dist 会把 frames 静默剥掉、步骤落到主 frame，可能假绿。
  // 能力现取（GET info）不读连接注册表：直连传输的能力清单来自后台 SSE
  // 首帧，空闲连接此刻注册表里可能还是空的（本文件的注册表替身只有
  // request 一个口——读 list 即炸）。
  const FRAMES_STEPS_JSON =
    '[{"kind":"goto","url":"/"},{"kind":"act","action":"click","locators":[{"by":"css","selector":"#a"}],"frames":[[{"by":"css","selector":"iframe"}]]}]';

  it("FG 混版本门控：带 frames + 服务端没上报 uitestFrames → 拒发：只发了一次 GET info，零凭据上传、零发布、本地不写", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ stepsJson: FRAMES_STEPS_JSON, credentialId: 66 }),
    );
    remoteRequest.mockResolvedValue(
      OK_ENVELOPE({ capabilities: ["chat", "caseLibrary"] }),
    );

    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow("当前服务端不支持 frame 定位");
    // 带 credentialId 的用例被拒时只走到 GET info——凭据解封/上传都没发生
    // （拒发不留孤儿凭据 blob），本地不写
    expect(remoteRequest).toHaveBeenCalledTimes(1);
    // 能力探测是只读 GET：非粘性（整批终审 M-3）——拒发不切走应用的活动连接
    // （graphLibrary 读面同款，P-63）
    expect(remoteRequest).toHaveBeenCalledWith("c1", "GET", "info", undefined, {
      sticky: false,
    });
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("FG 混版本门控：带 frames + 服务端上报了 → 照发：GET info 先于发布", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ stepsJson: FRAMES_STEPS_JSON }),
    );
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ centralId: "ct-1" }),
    );
    remoteRequest
      .mockResolvedValueOnce(OK_ENVELOPE({ capabilities: ["uitestFrames"] }))
      .mockResolvedValueOnce(OK_ENVELOPE({ id: "ct-1", version: 1 }));

    const result = (await handler("uitest:casePublishToTeam")(undefined, UID, {
      caseId: 5,
      connId: "c1",
    })) as { centralId: string; version: number };

    // 现取能力先于发布：恰两次 remote 调用、次序固定
    expect(remoteRequest.mock.calls.map((c) => c[2])).toEqual([
      "info",
      "case-library/publish",
    ]);
    // 只有探测非粘性；发布本身是用户动作，照旧粘性（整批终审 M-3）
    expect(remoteRequest.mock.calls[0][4]).toEqual({ sticky: false });
    expect(remoteRequest.mock.calls[1][4]).toBeUndefined();
    expect(result).toEqual({ centralId: "ct-1", version: 1 });
  });

  it("FG 混版本门控：frames 空数组 / 不带 frames → 不发 GET info", async () => {
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ centralId: "ct-1" }),
    );
    remoteRequest.mockResolvedValue(OK_ENVELOPE({ id: "ct-1", version: 1 }));
    const stepsJsonList = [
      // 空数组 = 主 frame，不算用到 frames
      '[{"kind":"act","action":"click","locators":[{"by":"css","selector":"#a"}],"frames":[]}]',
      makeCaseRow().stepsJson,
    ];
    for (const stepsJson of stepsJsonList) {
      prismaStub.testCase.findFirst.mockResolvedValue(
        makeCaseRow({ stepsJson }),
      );
      const callsBefore = remoteRequest.mock.calls.length;

      await handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      });

      expect(
        remoteRequest.mock.calls.slice(callsBefore).map((c) => c[2]),
      ).toEqual(["case-library/publish"]);
    }
  });

  it("FG 混版本门控：GET info 失败或回包不成形 → 同样拒发（fail-closed）；不成形且无 message 时兜底文案说的是能力信息（M-5）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ stepsJson: FRAMES_STEPS_JSON }),
    );
    // 回包成形但没有 capabilities（旧 server / 中间层回的别的形状）→ 按
    // 不支持处理
    remoteRequest.mockResolvedValueOnce(OK_ENVELOPE({}));
    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow("当前服务端不支持 frame 定位");
    // 请求本身失败（连接断 / 超时）→ 原样透传，不猜能力
    remoteRequest.mockRejectedValueOnce(new Error("ECONNREFUSED"));
    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow("ECONNREFUSED");
    // 信封不成功且不带 message（非 JSON 回包解析成 null / 中间层回的别的形状）
    // → 兜底文案是「读取服务端能力信息失败」：/info 与用例库无关，不借用
    // requireCentralData 的缺省「团队用例库…失败」
    remoteRequest.mockResolvedValueOnce({ status: 502, body: null });
    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow("读取服务端能力信息失败");
    remoteRequest.mockResolvedValueOnce({
      status: 200,
      body: { code: "5000", success: false, data: null },
    });
    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow("读取服务端能力信息失败");
    // 带 message 的失败信封照旧透传原文（兜底只在无 message 时出场）
    remoteRequest.mockResolvedValueOnce(FAIL_ENVELOPE(200, "能力信息读取被拒"));
    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow("能力信息读取被拒");
    // 五次都只走到 GET info：零发布调用、本地不写
    expect(remoteRequest.mock.calls.map((c) => c[2])).toEqual([
      "info",
      "info",
      "info",
      "info",
      "info",
    ]);
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });
});

describe("uitest:casePullFromTeam 拉取编排（R68 幂等双用途）", () => {
  it("新建分支：remote GET get?id=… 全量 → upsertCentralCache 建行（enabled=true/credentialId=null/storageStateRelPath=null）→ {caseId, created:true}", async () => {
    remoteRequest.mockResolvedValue(OK_ENVELOPE(centralDetail()));
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    prismaStub.testCase.create.mockResolvedValue({ id: 42 });

    const result = (await handler("uitest:casePullFromTeam")(undefined, UID, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    })) as { caseId: number; created: boolean };

    expect(result).toEqual({ caseId: 42, created: true });
    expect(remoteRequest).toHaveBeenCalledWith(
      "c1",
      "GET",
      "case-library/get?id=ct-1",
    );
    // upsertCentralCache 入参断言（经真 repo 落库形状）——六字段直写
    //（configJson 编排暂未携带 → repo 归一 null）+ 本地字段收口（凭据
    // 引用不随拉取建行）
    expect(prismaStub.testCase.findFirst).toHaveBeenCalledWith({
      where: { userId: UID, workspaceId: 7, centralId: "ct-1" },
    });
    expect(prismaStub.testCase.create).toHaveBeenCalledWith({
      data: {
        userId: UID,
        workspaceId: 7,
        name: "登录冒烟",
        baseUrl: "http://central.example.com",
        description: "团队用例",
        stepsJson: '[{"kind":"goto","url":"/central"}]',
        tagsJson: null,
        configJson: null,
        enabled: true,
        credentialId: null,
        storageStateRelPath: null,
        centralId: "ct-1",
      },
      select: { id: true },
    });
  });

  it("刷新分支：已有 centralId 行 → 仅刷六字段（id 稳定、本地字段不入 data；内容变了带 version 自增并落一版——DR 批1 Task 6）→ {caseId, created:false}", async () => {
    remoteRequest.mockResolvedValue(OK_ENVELOPE(centralDetail()));
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({
        id: 5,
        centralId: "ct-1",
        stepsJson: '[{"kind":"goto","url":"/old"}]',
      }),
    );
    // 桩回的是刷新后的行（六字段已是中心内容、version 已加一）
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ version: 2, ...REFRESH_SIX_FIELDS(centralDetail()) }),
    );

    const result = (await handler("uitest:casePullFromTeam")(undefined, UID, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    })) as { caseId: number; created: boolean };

    expect(result).toEqual({ caseId: 5, created: false });
    expect(prismaStub.testCase.create).not.toHaveBeenCalled();
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: {
        ...REFRESH_SIX_FIELDS(centralDetail()),
        version: { increment: 1 },
      },
    });
    expect(prismaStub.testCaseVersion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ caseId: 5, version: 2, source: "team" }),
    });
  });

  it("configJson 转发（EN1 工程版批 1 Task 12a）：server 详情含配置 → 建行携带；载荷缺席（旧 server）→ 归一 null 不炸", async () => {
    const CFG = '{"vars":{"user":"admin"},"retryCount":1}';
    // server 透出配置 → 建行落库携带（否则 publish→pull 往返丢配置）
    remoteRequest.mockResolvedValue(
      OK_ENVELOPE(centralDetail({ configJson: CFG })),
    );
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    prismaStub.testCase.create.mockResolvedValue({ id: 43 });
    await handler("uitest:casePullFromTeam")(undefined, UID, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    });
    expect(prismaStub.testCase.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ configJson: CFG, centralId: "ct-1" }),
      select: { id: true },
    });
    // 旧 server 载荷缺席（字段 undefined）→ ?? null 归一（全缺省等值）
    remoteRequest.mockResolvedValue(
      OK_ENVELOPE(centralDetail({ configJson: undefined })),
    );
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ id: 5, centralId: "ct-1" }),
    );
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());
    await handler("uitest:casePullFromTeam")(undefined, UID, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    });
    expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
      where: { id: 5 },
      data: expect.objectContaining({ configJson: null }),
    });
  });

  it("remote 失败 → 错误透传且本地不动（不建行不刷新）", async () => {
    remoteRequest.mockResolvedValue(FAIL_ENVELOPE(403, "需要成员身份"));
    await expect(
      handler("uitest:casePullFromTeam")(undefined, UID, {
        centralCaseId: "ct-1",
        connId: "c1",
        workspaceId: 7,
      }),
    ).rejects.toThrow("需要成员身份");
    expect(prismaStub.testCase.findFirst).not.toHaveBeenCalled();
    expect(prismaStub.testCase.create).not.toHaveBeenCalled();
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });
});

describe("uitest:caseSyncFromTeam 同步编排（R67/R68）", () => {
  it("HTTP 404 → detachCentral（centralId 置 null 恢复私有）→ {synced:false, detached:true}，不落刷新", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ centralId: "ct-1" }),
    );
    remoteRequest.mockResolvedValue(FAIL_ENVELOPE(404, "Not Found"));

    const result = (await handler("uitest:caseSyncFromTeam")(undefined, UID, {
      caseId: 5,
      connId: "c1",
    })) as { synced: boolean; detached: boolean };

    expect(result).toEqual({ synced: false, detached: true });
    expect(remoteRequest).toHaveBeenCalledWith(
      "c1",
      "GET",
      "case-library/get?id=ct-1",
    );
    expect(prismaStub.testCase.update).toHaveBeenCalledTimes(1);
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { centralId: null },
    });
  });

  it("成功 → upsertCentralCache 刷新六字段 → {synced:true, detached:false}", async () => {
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(makeCaseRow({ centralId: "ct-1" })) // getCase
      .mockResolvedValueOnce(
        makeCaseRow({ id: 5, centralId: "ct-1", stepsJson: "old" }),
      ); // upsert 查径
    remoteRequest.mockResolvedValue(OK_ENVELOPE(centralDetail()));
    // 桩回的是刷新后的行（六字段已是中心内容、version 已加一）
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ version: 2, ...REFRESH_SIX_FIELDS(centralDetail()) }),
    );

    const result = (await handler("uitest:caseSyncFromTeam")(undefined, UID, {
      caseId: 5,
      connId: "c1",
    })) as { synced: boolean; detached: boolean };

    expect(result).toEqual({ synced: true, detached: false });
    // 刷新查径沿用本地行 workspaceId（行随空间移动后仍命中自己）
    expect(prismaStub.testCase.findFirst).toHaveBeenNthCalledWith(2, {
      where: { userId: UID, workspaceId: 7, centralId: "ct-1" },
    });
    // 内容变了 → 六字段之外带 version 自增（DR 批1 Task 6）
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: {
        ...REFRESH_SIX_FIELDS(centralDetail()),
        version: { increment: 1 },
      },
    });
  });

  it("configJson 转发（EN1 工程版批 1 Task 12a）：server 配置变更 → 刷新落库携带（否则 publish→sync 往返把本地配置覆 null）", async () => {
    const CFG = '{"vars":{"user":"admin"},"retryCount":1}';
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(
        makeCaseRow({ centralId: "ct-1", configJson: null }),
      ) // getCase
      .mockResolvedValueOnce(makeCaseRow({ id: 5, centralId: "ct-1" })); // upsert 查径
    remoteRequest.mockResolvedValue(
      OK_ENVELOPE(centralDetail({ configJson: CFG })),
    );
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());

    await handler("uitest:caseSyncFromTeam")(undefined, UID, {
      caseId: 5,
      connId: "c1",
    });

    expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
      where: { id: 5 },
      data: expect.objectContaining({ configJson: CFG }),
    });
  });

  it("本地行无 centralId → Error 且 remote 未被调", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    await expect(
      handler("uitest:caseSyncFromTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow();
    expect(remoteRequest).not.toHaveBeenCalled();
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("用例不存在/非本人 → 拒且 remote 未被调", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    await expect(
      handler("uitest:caseSyncFromTeam")(undefined, UID, {
        caseId: 99,
        connId: "c1",
      }),
    ).rejects.toThrow("用例不存在或无权访问");
    expect(remoteRequest).not.toHaveBeenCalled();
  });

  it("remote 非 404 失败 → 错误透传且本地不动（不误 detach）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ centralId: "ct-1" }),
    );
    remoteRequest.mockResolvedValue(FAIL_ENVELOPE(500, "internal"));
    await expect(
      handler("uitest:caseSyncFromTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow("internal");
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });
});

/** 版本记录的 team 来源（DR 批1 Task 6，DR61/DR62）：拉取建行落第 1 版、同步
 *  内容没变不产生版本、同步改了内容产生一版——经两条编排通道走真 repo
 *  （断言落库入参）；仓储语义的穷举在 uitest-repo.test「版本记录」 */
describe("版本来源 team（DR 批1 Task 6）", () => {
  it("版本来源 team：拉取建行落第 1 版；同步内容没变不产生版本；同步改了步骤产生一版", async () => {
    const detail = centralDetail();
    // 1) 经 uitest:casePullFromTeam 建缓存行
    remoteRequest.mockResolvedValue(OK_ENVELOPE(detail));
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    prismaStub.testCase.create.mockResolvedValue({ id: 1 });
    await handler("uitest:casePullFromTeam")(undefined, UID, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    });
    expect(prismaStub.testCaseVersion.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ version: 1, source: "team" }),
    });
    // 2) 经 uitest:caseSyncFromTeam 同步完全相同的内容（缓存行就是上一步按
    //    同一份中心详情建出来的）：六字段照写、不带 version 自增
    const cached = makeCaseRow({
      id: 1,
      centralId: "ct-1",
      ...REFRESH_SIX_FIELDS(detail),
    });
    prismaStub.testCase.findFirst.mockResolvedValue(cached);
    prismaStub.testCase.update.mockResolvedValue(cached);
    await handler("uitest:caseSyncFromTeam")(undefined, UID, {
      caseId: 1,
      connId: "c1",
    });
    expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
      where: { id: 1 },
      data: REFRESH_SIX_FIELDS(detail),
    });
    expect(prismaStub.testCaseVersion.create).toHaveBeenCalledTimes(1);
    // 3) 再同步一次，步骤内容不同
    remoteRequest.mockResolvedValue(
      OK_ENVELOPE(
        centralDetail({ stepsJson: '[{"kind":"goto","url":"/changed"}]' }),
      ),
    );
    prismaStub.testCase.update.mockResolvedValue({ ...cached, version: 2 });
    await handler("uitest:caseSyncFromTeam")(undefined, UID, {
      caseId: 1,
      connId: "c1",
    });
    expect(prismaStub.testCase.update).toHaveBeenLastCalledWith({
      where: { id: 1 },
      data: expect.objectContaining({ version: { increment: 1 } }),
    });
    expect(prismaStub.testCaseVersion.create).toHaveBeenLastCalledWith({
      data: expect.objectContaining({ version: 2, source: "team" }),
    });
  });
});

describe("中心库编排通道注册面", () => {
  it("三通道全注册（handleUser 捕获）", () => {
    const channels = vi
      .mocked(handleUserMock)
      .mock.calls.map(([ch]) => ch as string);
    expect(channels).toEqual(
      expect.arrayContaining([
        "uitest:casePublishToTeam",
        "uitest:casePullFromTeam",
        "uitest:caseSyncFromTeam",
      ]),
    );
  });
});
