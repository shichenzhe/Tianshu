/**
 * 团队凭据 vault 编排单测（四期四线 T3，spec 2026-11-29）：发布三态、
 * 拉取/同步对齐四分支、上传编排与注册面——
 * - 发布三态（R61/R62/R85）：credentialId 用例缺省携带（vault/upload 上传
 *   → publish 载荷 +credentialRef）；carry=false 维持 R62 拒发（零 remote）；
 *   storageStateRelPath 用例永久拒发（新文案「请先重录铸凭据再发布」，
 *   不调 upload）；解封失败拒发（凭据不可用不外发半成品）；
 * - 拉取/同步对齐（R83 统一「对齐到中心当前版」）：未持有→vaultGet+新建
 *   +挂接；已持有且中心 version 变化→vaultGet 就地刷新（id 不变照 R41）；
 *   已最新→零 vaultGet；vaultGet 404（软删/竞态）→跳过+保留本地+返回
 *   credentialSkipped（不中断不落半成品）。对齐账本（对照值不落库，计划
 *   裁定——避免 v6 之外再加列）在编排模块进程内存记 vaultGet 响应版本，
 *   测试经两次连续拉取驱动；各用例用独立 teamCredentialId（tv-A1 等）
 *   防同文件内账本串扰；
 * - 上传编排（R77/R82）：vaultUploadFromLocal 载荷恰 {name, plaintext}
 *   （无 blob/密文字段），invoke 返回值恰 {id, version, restored} 无
 *   plaintext（Review Focus 1：blob 明文只在主进程内存）。
 * DR 批1 Task 6（DR61/DR62）：prismaStub 补 testCaseVersion 桩、makeCaseRow 补
 * v20 新列（拉取/同步经 upsertCentralCache 走到版本记录，来源 team）；同步
 * 刷新六字段的 update 多带 version 自增（内容变了）。
 * handleUser 经捕获 mock 直调 handler（uitest-ipc-central.test 先例）；
 * prisma/electron/UitestHost/连接注册表/secret-field 全 stub。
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

/** 连接注册表替身：编排通道只消费 registry.request（connId, method,
 *  wirePath, body）→ {status, body} 信封 */
const remoteRequest = vi.hoisted(() => vi.fn());
vi.mock("../../electron/domains/console/connections", () => ({
  serverConnections: { request: remoteRequest },
}));

/** security 域密封/解封替身（缺省透传——各用例按需 mockResolvedValue） */
const secretFieldMock = vi.hoisted(() => ({
  sealSecret: vi.fn(async (_field: string, value: string | null) => value),
  openSecret: vi.fn(async (_field: string, stored: string | null) => stored),
}));
vi.mock("../../electron/domains/security/secret-field", () => secretFieldMock);

/** electron 替身（uitest-ipc-central.test 先例）：注册期无窗无对话框 */
vi.mock("electron", () => ({
  app: {
    getPath: vi.fn((key: string) => `/tmp/tianshu-uitest-vault/${key}`),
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
import { IPC_INVOKE_ALLOWLIST } from "../../electron/commons/ipc-channels";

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
    // 版本记录取快照版本号的来源——upsertCentralCache 刷新径把更新后的行
    // 交给版本记录，夹具缺这一列时快照的 version 是 undefined
    folderId: null,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
    ...overrides,
  };
}

/** 中心 get/publish 端点全量行（tianshu-server case-library.controller
 *  get 出参同构；credential 元数据块 T2 起附带） */
function centralDetail(overrides: Record<string, unknown> = {}) {
  return {
    id: "ct-1",
    name: "登录冒烟",
    baseUrl: "http://central.example.com",
    description: "团队用例",
    tagsJson: null,
    version: 2,
    stepsJson: '[{"kind":"goto","url":"/central"}]',
    createdBy: "张三",
    lastModifiedBy: "李四",
    lastModifiedAt: "2026-11-28T10:00:00.000Z",
    editing: null,
    credential: null,
    ...overrides,
  };
}

/** 团队 vault 列表项（vault.controller list 出参同构，T2 VaultSummary） */
function vaultItem(overrides: Record<string, unknown> = {}) {
  return {
    id: "tv-A1",
    name: "团队登录态",
    version: 1,
    createdBy: "张三",
    lastModifiedBy: "张三",
    lastModifiedAt: "2026-11-29T08:00:00.000Z",
    lastRefreshedAt: "2026-11-29T08:00:00.000Z",
    deletedAt: null,
    versions: [],
    stale: false,
    byteSize: 16,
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

/** 按 wirePath 过滤 remoteRequest 调用（断言某端点被调/未调几次） */
function remoteCallsByPath(path: string) {
  return vi
    .mocked(remoteRequest)
    .mock.calls.filter(([, , wirePath]) => wirePath === path);
}

beforeEach(() => {
  // resetAllMocks（非 clearAllMocks）：编排测试大量 mockResolvedValueOnce
  // 链——once 队列跨用例残留会污染后续用例首跳（clear 只清调用记录不清
  // 队列）；重置后重建 sealSecret/openSecret 透传缺省
  vi.resetAllMocks();
  secretFieldMock.sealSecret.mockImplementation(
    async (_field: string, value: string | null) => value,
  );
  secretFieldMock.openSecret.mockImplementation(
    async (_field: string, stored: string | null) => stored,
  );
  registerUitestIpc();
});

describe("uitest:casePublishToTeam 发布携带三态（R61/R62/R85）", () => {
  it("缺省携带（不传 carryCredential = true）：vault/upload 上传 → publish 载荷恰六字段+credentialRef → attachCentral → {centralId, version}", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66 }),
    );
    // getCredential（本地凭据名）+ getCredentialPlaintext（解封）两次查行
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      name: "后台登录态",
      sealedBlob: "enc:v1:OLD",
    });
    secretFieldMock.openSecret.mockResolvedValue('{"cookies":[],"origins":[]}');
    remoteRequest
      .mockResolvedValueOnce(
        OK_ENVELOPE({ id: "tv-1", version: 1, restored: false }),
      )
      .mockResolvedValueOnce(OK_ENVELOPE({ id: "ct-1", version: 3 }));

    const result = (await handler("uitest:casePublishToTeam")(undefined, UID, {
      caseId: 5,
      connId: "c1",
    })) as { centralId: string; version: number };

    expect(result).toEqual({ centralId: "ct-1", version: 3 });
    expect(remoteRequest).toHaveBeenCalledTimes(2);
    // vault/upload：载荷恰两键（Review Focus 1——无 blob/密文/引用字段），
    // 名字缺省本地凭据名
    const [upConn, upMethod, upPath, upPayload] =
      vi.mocked(remoteRequest).mock.calls[0];
    expect(upConn).toBe("c1");
    expect(upMethod).toBe("POST");
    expect(upPath).toBe("vault/upload");
    expect(Object.keys(upPayload as object).sort()).toEqual([
      "name",
      "plaintext",
    ]);
    expect(upPayload).toEqual({
      name: "后台登录态",
      plaintext: '{"cookies":[],"origins":[]}',
    });
    // publish：六字段 + credentialRef 恰七键（configJson nullable 直传
    // ——EN1 工程版批 1；凭据/登录态本地字段仍不外发）
    const [, pubMethod, pubPath, pubPayload] =
      vi.mocked(remoteRequest).mock.calls[1];
    expect(pubMethod).toBe("POST");
    expect(pubPath).toBe("case-library/publish");
    expect(Object.keys(pubPayload as object).sort()).toEqual([
      "baseUrl",
      "configJson",
      "credentialRef",
      "description",
      "name",
      "stepsJson",
      "tagsJson",
    ]);
    expect(pubPayload).toMatchObject({ credentialRef: "tv-1" });
    // 先远端后本地：upload → publish → attachCentral 回填
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { centralId: "ct-1" },
    });
    expect(remoteRequest.mock.invocationCallOrder[0]).toBeLessThan(
      remoteRequest.mock.invocationCallOrder[1],
    );
    expect(remoteRequest.mock.invocationCallOrder[1]).toBeLessThan(
      prismaStub.testCase.update.mock.invocationCallOrder[0],
    );
  });

  it("teamCredentialName 显式指定 → upload 名用团队名（非本地名）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      name: "后台登录态",
      sealedBlob: "enc:v1:OLD",
    });
    secretFieldMock.openSecret.mockResolvedValue("PLAIN");
    remoteRequest
      .mockResolvedValueOnce(
        OK_ENVELOPE({ id: "tv-2", version: 1, restored: false }),
      )
      .mockResolvedValueOnce(OK_ENVELOPE({ id: "ct-2", version: 1 }));

    await handler("uitest:casePublishToTeam")(undefined, UID, {
      caseId: 5,
      connId: "c1",
      teamCredentialName: "环境A登录态",
    });
    expect(vi.mocked(remoteRequest).mock.calls[0][3]).toEqual({
      name: "环境A登录态",
      plaintext: "PLAIN",
    });
  });

  it("carryCredential=false → 维持 R62 拒发（零 remote、本地不写）", async () => {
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

  it("storageStateRelPath 用例 → 永久拒发新文案「请先重录铸凭据再发布」，不调 upload（R85）", async () => {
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
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("重录迁移完成态（credentialId 非空、relPath 已清）→ 携带发布放行——R85 引导可达（终审 I1：铸凭据清残留后 legacy 用例走 carry 流）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66, storageStateRelPath: null }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      name: "重录登录态",
      sealedBlob: "enc:v1:NEW",
    });
    secretFieldMock.openSecret.mockResolvedValue('{"cookies":[],"origins":[]}');
    remoteRequest
      .mockResolvedValueOnce(
        OK_ENVELOPE({ id: "tv-3", version: 1, restored: false }),
      )
      .mockResolvedValueOnce(OK_ENVELOPE({ id: "ct-3", version: 1 }));

    const result = (await handler("uitest:casePublishToTeam")(undefined, UID, {
      caseId: 5,
      connId: "c1",
    })) as { centralId: string; version: number };

    // 不再被 R85 残留 relPath 拒发——全 carry 流走通：upload → publish
    // （+credentialRef）→ attachCentral 回填
    expect(result).toEqual({ centralId: "ct-3", version: 1 });
    expect(remoteCallsByPath("vault/upload")).toHaveLength(1);
    expect(vi.mocked(remoteRequest).mock.calls[1][3]).toMatchObject({
      credentialRef: "tv-3",
    });
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { centralId: "ct-3" },
    });
  });

  it("解封失败（openSecret null）→ 拒发「凭据解封失败」，upload 未被调（不外发半成品）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      name: "后台登录态",
      sealedBlob: "enc:v1:OLD",
    });
    secretFieldMock.openSecret.mockResolvedValue(null);
    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow("凭据解封失败");
    expect(remoteRequest).not.toHaveBeenCalled();
  });

  it("remote upload 失败 → 错误透传且 publish/attach 均不发生（先远端后本地）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(
      makeCaseRow({ credentialId: 66 }),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      name: "后台登录态",
      sealedBlob: "enc:v1:OLD",
    });
    secretFieldMock.openSecret.mockResolvedValue("PLAIN");
    remoteRequest.mockResolvedValue(FAIL_ENVELOPE(403, "需要成员身份"));
    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow("需要成员身份");
    expect(remoteRequest).toHaveBeenCalledTimes(1);
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("无凭据用例维持二线行为：载荷恰六字段（含 configJson）、无 credentialRef 键（零 vault 调用）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue(makeCaseRow());
    remoteRequest.mockResolvedValue(OK_ENVELOPE({ id: "ct-1", version: 1 }));
    await handler("uitest:casePublishToTeam")(undefined, UID, {
      caseId: 5,
      connId: "c1",
    });
    expect(remoteCallsByPath("vault/upload")).toHaveLength(0);
    const payload = vi.mocked(remoteRequest).mock.calls[0][3] as object;
    expect(Object.keys(payload).sort()).toEqual([
      "baseUrl",
      "configJson",
      "description",
      "name",
      "stepsJson",
      "tagsJson",
    ]);
  });

  it("publish 成功后 attachCentral 失败（P2-4 廉价缓解）：错误文案带 centralId 指引自救 + Log.warn 记 caseId/centralId/错误，前置段零重放", async () => {
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(makeCaseRow({ credentialId: 66 })) // getCase
      // attachCentral 归属查径：行已挂其他 centralId → throw（竞态/重发窗口）
      .mockResolvedValueOnce({ id: 5, centralId: "ct-other" });
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      name: "后台登录态",
      sealedBlob: "enc:v1:OLD",
    });
    secretFieldMock.openSecret.mockResolvedValue("PLAIN");
    remoteRequest
      .mockResolvedValueOnce(
        OK_ENVELOPE({ id: "tv-9", version: 1, restored: false }),
      )
      .mockResolvedValueOnce(OK_ENVELOPE({ id: "ct-9", version: 3 }));

    await expect(
      handler("uitest:casePublishToTeam")(undefined, UID, {
        caseId: 5,
        connId: "c1",
      }),
    ).rejects.toThrow(
      "发布成功但本地关联失败（centralId=ct-9 已在团队库）——重试发布将产生重复，请以该 centralId 拉取对齐或联系管理员清理",
    );
    // 前置段零重放：upload/publish 各恰一次、凭据解封与取名各恰一次
    //（失败不自动重跑全链——重跑会再传一份凭据/再发一份用例）
    expect(remoteCallsByPath("vault/upload")).toHaveLength(1);
    expect(remoteCallsByPath("case-library/publish")).toHaveLength(1);
    expect(prismaStub.credentialRecord.findFirst).toHaveBeenCalledTimes(2);
    // 事故可诊断：warn 带 caseId 与 centralId（进程日志侧留痕）
    const warnMsg = vi
      .mocked(logMock.warn)
      .mock.calls.map((args) => args.join(" "))
      .join("\n");
    expect(warnMsg).toContain("case 5");
    expect(warnMsg).toContain("ct-9");
  });
});

describe("uitest:casePullFromTeam 凭据对齐四分支（R83）", () => {
  it("未持有 → vaultGet + sealSecret（CREDENTIAL_FIELD 钉住）+ upsertCredentialFromTeam 新建 + 挂接（upsertCentralCache 之后）", async () => {
    remoteRequest
      .mockResolvedValueOnce(
        OK_ENVELOPE(
          centralDetail({
            credential: {
              ref: "tv-A1",
              version: 1,
              lastRefreshedAt: "2026-11-29T08:00:00.000Z",
            },
          }),
        ),
      )
      .mockResolvedValueOnce(
        OK_ENVELOPE({
          plaintext: "PLAIN",
          version: 1,
          lastRefreshedAt: "2026-11-29T08:00:00.000Z",
        }),
      )
      .mockResolvedValueOnce(OK_ENVELOPE([vaultItem()])); // vault/list 名字查（get 成功后）
    secretFieldMock.sealSecret.mockResolvedValue("enc:v1:SEALED");
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    prismaStub.credentialRecord.create.mockResolvedValue({ id: 9 });
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(null) // upsertCentralCache 新建分支
      .mockResolvedValueOnce(makeCaseRow({ id: 42, centralId: "ct-1" })); // attachCaseCredential
    prismaStub.testCase.create.mockResolvedValue({ id: 42 });
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ id: 42, credentialId: 9 }),
    );

    const result = (await handler("uitest:casePullFromTeam")(undefined, UID, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    })) as { caseId: number; created: boolean; credentialSkipped?: boolean };

    expect(result).toEqual({ caseId: 42, created: true });
    expect(result.credentialSkipped).toBeUndefined();
    // remote 序列：case get → vault/get（明文，404 分支先行）→ vault/list（名字）
    expect(
      vi.mocked(remoteRequest).mock.calls.map(([, , path]) => path),
    ).toEqual(["case-library/get?id=ct-1", "vault/get?id=tv-A1", "vault/list"]);
    // sealSecret 用 CREDENTIAL_FIELD 单源（AAD 漂移即全量解封失败）
    expect(secretFieldMock.sealSecret).toHaveBeenCalledWith(
      "uitest.credential",
      "PLAIN",
    );
    // 新建：teamCredentialId 落行、version 不落库（对照值即时比对）
    expect(prismaStub.credentialRecord.create).toHaveBeenCalledWith({
      data: {
        userId: UID,
        name: "团队登录态",
        sealedBlob: "enc:v1:SEALED",
        teamCredentialId: "tv-A1",
      },
      select: { id: true },
    });
    // 挂接：upsertCentralCache 之后补挂 credentialId——create data 恒
    // credentialId:null（upsertCentralCache 不动本地字段），引用只经
    // attachCaseCredential 直写
    expect(prismaStub.testCase.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ centralId: "ct-1", credentialId: null }),
      select: { id: true },
    });
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 42 },
      data: { credentialId: 9 },
    });
    // 挂接在 case 行建行之后
    expect(prismaStub.testCase.create.mock.invocationCallOrder[0]).toBeLessThan(
      prismaStub.testCase.update.mock.invocationCallOrder[0],
    );
  });

  it("vaultList 查无此 ref（竞态）→ 本地名回退「团队凭据（<case 名>）」", async () => {
    remoteRequest
      .mockResolvedValueOnce(
        OK_ENVELOPE(
          centralDetail({
            credential: {
              ref: "tv-F1",
              version: 1,
              lastRefreshedAt: "2026-11-29T08:00:00.000Z",
            },
          }),
        ),
      )
      .mockResolvedValueOnce(
        OK_ENVELOPE({
          plaintext: "PLAIN",
          version: 1,
          lastRefreshedAt: "2026-11-29T08:00:00.000Z",
        }),
      )
      .mockResolvedValueOnce(OK_ENVELOPE([vaultItem({ id: "tv-OTHER" })])); // 名字查 miss（get 成功后）
    secretFieldMock.sealSecret.mockResolvedValue("enc:v1:SEALED");
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    prismaStub.credentialRecord.create.mockResolvedValue({ id: 10 });
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeCaseRow({ id: 43 }));
    prismaStub.testCase.create.mockResolvedValue({ id: 43 });
    prismaStub.testCase.update.mockResolvedValue(
      makeCaseRow({ id: 43, credentialId: 10 }),
    );

    await handler("uitest:casePullFromTeam")(undefined, UID, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    });
    expect(prismaStub.credentialRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ name: "团队凭据（登录冒烟）" }),
      select: { id: true },
    });
  });

  it("已持有且中心 version 前进 → vaultGet 就地刷新（id 不变照 R41），账本前进", async () => {
    // 第一拉：未持有 → 新建（账本记 v1）
    remoteRequest
      .mockResolvedValueOnce(
        OK_ENVELOPE(
          centralDetail({
            credential: {
              ref: "tv-B1",
              version: 1,
              lastRefreshedAt: "2026-11-29T08:00:00.000Z",
            },
          }),
        ),
      )
      .mockResolvedValueOnce(
        OK_ENVELOPE({
          plaintext: "PLAIN1",
          version: 1,
          lastRefreshedAt: "2026-11-29T08:00:00.000Z",
        }),
      )
      .mockResolvedValueOnce(
        OK_ENVELOPE([vaultItem({ id: "tv-B1", name: "B凭据" })]),
      ); // vault/list 名字查（get 成功后）
    secretFieldMock.sealSecret.mockResolvedValue("enc:v1:S1");
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    prismaStub.credentialRecord.create.mockResolvedValue({ id: 11 });
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeCaseRow({ id: 44 }));
    prismaStub.testCase.create.mockResolvedValue({ id: 44 });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 44 }));

    await handler("uitest:casePullFromTeam")(undefined, UID, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    });
    expect(prismaStub.credentialRecord.create).toHaveBeenCalledTimes(1);

    // 第二拉：中心 version 2 → vaultGet 就地刷新（id 11 不变，无 create）
    vi.mocked(remoteRequest).mock.calls.length = 0;
    remoteRequest
      .mockResolvedValueOnce(
        OK_ENVELOPE(
          centralDetail({
            credential: {
              ref: "tv-B1",
              version: 2,
              lastRefreshedAt: "2026-11-29T09:00:00.000Z",
            },
          }),
        ),
      )
      .mockResolvedValueOnce(
        OK_ENVELOPE({
          plaintext: "PLAIN2",
          version: 2,
          lastRefreshedAt: "2026-11-29T09:00:00.000Z",
        }),
      )
      .mockResolvedValueOnce(
        OK_ENVELOPE([vaultItem({ id: "tv-B1", name: "B凭据" })]),
      ); // vault/list 名字查（get 成功后）
    secretFieldMock.sealSecret.mockResolvedValue("enc:v1:S2");
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      id: 11,
      teamCredentialId: "tv-B1",
    });
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(makeCaseRow({ id: 44, centralId: "ct-1" })) // upsert 刷新分支
      .mockResolvedValueOnce(makeCaseRow({ id: 44, credentialId: 11 })); // attach
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 44 }));

    const result = (await handler("uitest:casePullFromTeam")(undefined, UID, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    })) as { caseId: number; created: boolean };

    expect(result).toEqual({ caseId: 44, created: false });
    expect(
      remoteCallsByPath("vault/get?id=tv-B1").length,
    ).toBeGreaterThanOrEqual(1);
    // 就地刷新：update where id=11（id 不变）、无第二次 create（R41）
    expect(prismaStub.credentialRecord.create).toHaveBeenCalledTimes(1);
    expect(prismaStub.credentialRecord.update).toHaveBeenCalledWith({
      where: { id: 11 },
      data: { sealedBlob: "enc:v1:S2", name: "B凭据" },
    });
  });

  it("已持有且已最新（对照版本一致）→ 零 vaultGet（连续两拉仅第一拉 remote 凭据面）", async () => {
    // 第一拉：新建（账本记 v1）
    remoteRequest
      .mockResolvedValueOnce(
        OK_ENVELOPE(
          centralDetail({
            credential: {
              ref: "tv-C1",
              version: 1,
              lastRefreshedAt: "2026-11-29T08:00:00.000Z",
            },
          }),
        ),
      )
      .mockResolvedValueOnce(
        OK_ENVELOPE({
          plaintext: "PLAIN",
          version: 1,
          lastRefreshedAt: "2026-11-29T08:00:00.000Z",
        }),
      )
      .mockResolvedValueOnce(
        OK_ENVELOPE([vaultItem({ id: "tv-C1", name: "C凭据" })]),
      ); // vault/list 名字查（get 成功后）
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    prismaStub.credentialRecord.create.mockResolvedValue({ id: 12 });
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(makeCaseRow({ id: 45 }));
    prismaStub.testCase.create.mockResolvedValue({ id: 45 });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 45 }));

    await handler("uitest:casePullFromTeam")(undefined, UID, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    });
    expect(remoteCallsByPath("vault/get?id=tv-C1")).toHaveLength(1);

    // 第二拉：中心仍 v1 → 零 vaultGet、零凭据写、仅 case 刷新+挂接
    vi.mocked(remoteRequest).mock.calls.length = 0;
    remoteRequest.mockResolvedValueOnce(
      OK_ENVELOPE(
        centralDetail({
          credential: {
            ref: "tv-C1",
            version: 1,
            lastRefreshedAt: "2026-11-29T08:00:00.000Z",
          },
        }),
      ),
    );
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      id: 12,
      teamCredentialId: "tv-C1",
    });
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(makeCaseRow({ id: 45, centralId: "ct-1" }))
      .mockResolvedValueOnce(makeCaseRow({ id: 45, credentialId: 12 }));
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 45 }));

    const result = (await handler("uitest:casePullFromTeam")(undefined, UID, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    })) as { caseId: number; created: boolean; credentialSkipped?: boolean };

    expect(result).toEqual({ caseId: 45, created: false });
    // 已最新：本拉零 vaultGet（calls 已清零——计数即第二拉的调用）
    expect(remoteCallsByPath("vault/get?id=tv-C1")).toHaveLength(0);
    // 零凭据写
    expect(prismaStub.credentialRecord.update).not.toHaveBeenCalled();
    expect(prismaStub.credentialRecord.create).toHaveBeenCalledTimes(1);
    // 挂接照常（幂等补挂——多用例共享凭据各自挂接）
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 45 },
      data: { credentialId: 12 },
    });
  });

  it("vaultGet 404（软删/竞态）→ 跳过+保留本地+credentialSkipped:true（不落凭据半成品、不挂接）", async () => {
    remoteRequest
      .mockResolvedValueOnce(
        OK_ENVELOPE(
          centralDetail({
            credential: {
              ref: "tv-D1",
              version: 1,
              lastRefreshedAt: "2026-11-29T08:00:00.000Z",
            },
          }),
        ),
      )
      // vault/get 404（软删行）；vault/list 不被调（名字查仅成功径需要）
      .mockResolvedValueOnce(FAIL_ENVELOPE(404, "凭据已删除，恢复后可读取"));
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    prismaStub.testCase.findFirst.mockResolvedValue(null);
    prismaStub.testCase.create.mockResolvedValue({ id: 46 });

    const result = (await handler("uitest:casePullFromTeam")(undefined, UID, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    })) as { caseId: number; created: boolean; credentialSkipped?: boolean };

    expect(result).toEqual({
      caseId: 46,
      created: true,
      credentialSkipped: true,
    });
    expect(remoteCallsByPath("vault/get?id=tv-D1")).toHaveLength(1);
    // 不落凭据半成品
    expect(prismaStub.credentialRecord.create).not.toHaveBeenCalled();
    expect(prismaStub.credentialRecord.update).not.toHaveBeenCalled();
    // 不挂接（不清引用不中断）
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("跨账号（同机双 userId）账本互不干扰（评审 F-1）：账号 3 对齐 v1 后账号 4 未持有仍 vaultGet 新建，各自记账；账号 4 第二拉才走已最新零 vaultGet", async () => {
    // 三次编排调用序列：U3 拉（未持有）→ U4 拉（未持有——不借 U3 账本快速路径）
    // → U4 再拉（已持有已最新——零 vaultGet）
    const credDetail = () =>
      centralDetail({
        credential: {
          ref: "tv-U1",
          version: 1,
          lastRefreshedAt: "2026-11-29T08:00:00.000Z",
        },
      });
    remoteRequest
      .mockResolvedValueOnce(OK_ENVELOPE(credDetail()))
      .mockResolvedValueOnce(
        OK_ENVELOPE({
          plaintext: "PLAIN",
          version: 1,
          lastRefreshedAt: "2026-11-29T08:00:00.000Z",
        }),
      )
      .mockResolvedValueOnce(
        OK_ENVELOPE([vaultItem({ id: "tv-U1", name: "U凭据" })]),
      )
      .mockResolvedValueOnce(OK_ENVELOPE(credDetail()))
      .mockResolvedValueOnce(
        OK_ENVELOPE({
          plaintext: "PLAIN",
          version: 1,
          lastRefreshedAt: "2026-11-29T08:00:00.000Z",
        }),
      )
      .mockResolvedValueOnce(
        OK_ENVELOPE([vaultItem({ id: "tv-U1", name: "U凭据" })]),
      )
      .mockResolvedValueOnce(OK_ENVELOPE(credDetail()));
    prismaStub.credentialRecord.findFirst
      .mockResolvedValueOnce(null) // U3 对齐查：未持有
      .mockResolvedValueOnce(null) // U3 upsert 查径：未持有 → 新建
      .mockResolvedValueOnce(null) // U4 对齐查：未持有（不共享账本）
      .mockResolvedValueOnce(null) // U4 upsert 查径：未持有 → 新建
      .mockResolvedValueOnce({ id: 10, teamCredentialId: "tv-U1" }); // U4 二拉：持有
    prismaStub.credentialRecord.create
      .mockResolvedValueOnce({ id: 9 })
      .mockResolvedValueOnce({ id: 10 });
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(null) // U3 upsert 新建
      .mockResolvedValueOnce(makeCaseRow({ id: 42 })) // U3 attach
      .mockResolvedValueOnce(null) // U4 upsert 新建
      .mockResolvedValueOnce(makeCaseRow({ id: 43 })) // U4 attach
      .mockResolvedValueOnce(makeCaseRow({ id: 43, centralId: "ct-1" })) // U4 二拉 upsert 刷新
      .mockResolvedValueOnce(makeCaseRow({ id: 43, credentialId: 10 })); // U4 二拉 attach
    prismaStub.testCase.create
      .mockResolvedValueOnce({ id: 42 })
      .mockResolvedValueOnce({ id: 43 });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 43 }));

    await handler("uitest:casePullFromTeam")(undefined, UID, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    });
    expect(remoteCallsByPath("vault/get?id=tv-U1")).toHaveLength(1);
    await handler("uitest:casePullFromTeam")(undefined, 4, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    });
    // U4 未持有 → 自己的 vaultGet（若账本误共享则此处零调用即红）
    expect(remoteCallsByPath("vault/get?id=tv-U1")).toHaveLength(2);
    expect(prismaStub.credentialRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 3, teamCredentialId: "tv-U1" }),
      select: { id: true },
    });
    expect(prismaStub.credentialRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: 4, teamCredentialId: "tv-U1" }),
      select: { id: true },
    });
    await handler("uitest:casePullFromTeam")(undefined, 4, {
      centralCaseId: "ct-1",
      connId: "c1",
      workspaceId: 7,
    });
    // U4 第二拉：自己账本命中 → 零 vaultGet（总调用数不增）
    expect(remoteCallsByPath("vault/get?id=tv-U1")).toHaveLength(2);
  });
});

describe("uitest:caseSyncFromTeam 凭据对齐（与拉取同径）", () => {
  it("同步遇凭据对齐：已持有未记账（重启模拟）→ vaultGet 就地刷新 → {synced:true}（404 同径跳过见下例）", async () => {
    // 重启模拟：本地行在场但账本空（对照值不落库）→ vaultGet 刷新（幂等）
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(
        makeCaseRow({ id: 5, centralId: "ct-1", credentialId: 5 }),
      ) // getCase
      .mockResolvedValueOnce(
        makeCaseRow({ id: 5, centralId: "ct-1", credentialId: 5 }),
      ) // upsert 刷新分支
      .mockResolvedValueOnce(
        makeCaseRow({ id: 5, centralId: "ct-1", credentialId: 5 }),
      ); // attach
    remoteRequest
      .mockResolvedValueOnce(
        OK_ENVELOPE(
          centralDetail({
            credential: {
              ref: "tv-S1",
              version: 1,
              lastRefreshedAt: "2026-11-29T08:00:00.000Z",
            },
          }),
        ),
      )
      .mockResolvedValueOnce(
        OK_ENVELOPE({
          plaintext: "PLAIN",
          version: 1,
          lastRefreshedAt: "2026-11-29T08:00:00.000Z",
        }),
      )
      .mockResolvedValueOnce(
        OK_ENVELOPE([vaultItem({ id: "tv-S1", name: "S凭据" })]),
      ); // vault/list 名字查（get 成功后）
    secretFieldMock.sealSecret.mockResolvedValue("enc:v1:S9");
    prismaStub.credentialRecord.findFirst
      .mockResolvedValueOnce({ id: 5, teamCredentialId: "tv-S1" }) // 对齐查（持有）
      .mockResolvedValueOnce({ id: 5, teamCredentialId: "tv-S1" }); // upsert 查（刷新）
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 5 }));

    const result = (await handler("uitest:caseSyncFromTeam")(undefined, UID, {
      caseId: 5,
      connId: "c1",
    })) as { synced: boolean; detached: boolean; credentialSkipped?: boolean };

    expect(result).toEqual({ synced: true, detached: false });
    expect(remoteCallsByPath("vault/get?id=tv-S1")).toHaveLength(1);
    // 就地刷新（id 5 不变）
    expect(prismaStub.credentialRecord.update).toHaveBeenCalledWith({
      where: { id: 5 },
      data: { sealedBlob: "enc:v1:S9", name: "S凭据" },
    });
  });

  it("同步遇 vaultGet 404 → {synced:true, credentialSkipped:true}（case 照常刷新、不清引用）", async () => {
    prismaStub.testCase.findFirst
      .mockResolvedValueOnce(
        makeCaseRow({ id: 6, centralId: "ct-1", credentialId: 6 }),
      )
      .mockResolvedValueOnce(
        makeCaseRow({ id: 6, centralId: "ct-1", credentialId: 6 }),
      );
    remoteRequest
      .mockResolvedValueOnce(
        OK_ENVELOPE(
          centralDetail({
            credential: {
              ref: "tv-S2",
              version: 1,
              lastRefreshedAt: "2026-11-29T08:00:00.000Z",
            },
          }),
        ),
      )
      .mockResolvedValueOnce(FAIL_ENVELOPE(404, "凭据已删除，恢复后可读取"));
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      id: 6,
      teamCredentialId: "tv-S2",
    });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ id: 6 }));

    const result = (await handler("uitest:caseSyncFromTeam")(undefined, UID, {
      caseId: 6,
      connId: "c1",
    })) as { synced: boolean; detached: false; credentialSkipped?: boolean };

    expect(result).toEqual({
      synced: true,
      detached: false,
      credentialSkipped: true,
    });
    // case 六字段照常刷新（凭据跳过不中断同步主流程；configJson 编排
    // 暂未携带 → repo 归一 null）；本地行内容与中心不同 → 带 version 自增
    // （DR 批1 Task 6，DR62）
    expect(prismaStub.testCase.update).toHaveBeenCalledWith({
      where: { id: 6 },
      data: {
        name: "登录冒烟",
        baseUrl: "http://central.example.com",
        description: "团队用例",
        stepsJson: '[{"kind":"goto","url":"/central"}]',
        tagsJson: null,
        configJson: null,
        version: { increment: 1 },
      },
    });
    // 凭据不挂接不清引用（testCase.update 仅六字段刷新一次）
    expect(prismaStub.testCase.update).toHaveBeenCalledTimes(1);
  });
});

describe("uitest:vaultUploadFromLocal 上传编排（R77/R82）", () => {
  it("本地凭据 → 载荷恰 {name, plaintext}（无 blob 字段）→ 返回恰 {id, version, restored} 无 plaintext（Review Focus 1）", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      name: "后台登录态",
      sealedBlob: "enc:v1:OLD",
    });
    secretFieldMock.openSecret.mockResolvedValue('{"cookies":[]}');
    remoteRequest.mockResolvedValue(
      OK_ENVELOPE({ id: "tv-9", version: 1, restored: false }),
    );

    const result = (await handler("uitest:vaultUploadFromLocal")(
      undefined,
      UID,
      { localCredentialId: 66, connId: "c1" },
    )) as Record<string, unknown>;

    // invoke 返回值恰三键——blob 明文只在主进程内存
    expect(Object.keys(result).sort()).toEqual(["id", "restored", "version"]);
    expect(result).toEqual({ id: "tv-9", version: 1, restored: false });
    // 载荷恰两键，名字缺省本地凭据名
    expect(remoteRequest).toHaveBeenCalledTimes(1);
    const [, method, wirePath, payload] =
      vi.mocked(remoteRequest).mock.calls[0];
    expect(method).toBe("POST");
    expect(wirePath).toBe("vault/upload");
    expect(Object.keys(payload as object).sort()).toEqual([
      "name",
      "plaintext",
    ]);
    expect(payload).toEqual({
      name: "后台登录态",
      plaintext: '{"cookies":[]}',
    });
  });

  it("显式 name 覆盖缺省；解封失败 → 拒且 remote 未被调", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue({
      name: "后台登录态",
      sealedBlob: "enc:v1:OLD",
    });
    secretFieldMock.openSecret.mockResolvedValue(null);
    await expect(
      handler("uitest:vaultUploadFromLocal")(undefined, UID, {
        localCredentialId: 66,
        name: "自定义名",
        connId: "c1",
      }),
    ).rejects.toThrow("凭据解封失败");
    expect(remoteRequest).not.toHaveBeenCalled();

    // 解封成功 + 显式名
    secretFieldMock.openSecret.mockResolvedValue("PLAIN");
    remoteRequest.mockResolvedValue(
      OK_ENVELOPE({ id: "tv-10", version: 2, restored: true }),
    );
    const result = (await handler("uitest:vaultUploadFromLocal")(
      undefined,
      UID,
      { localCredentialId: 66, name: "自定义名", connId: "c1" },
    )) as { id: string; restored: boolean };
    expect(result.restored).toBe(true);
    expect(vi.mocked(remoteRequest).mock.calls[0][3]).toEqual({
      name: "自定义名",
      plaintext: "PLAIN",
    });
  });

  it("本地凭据不存在/他人 → 拒且 remote 未被调", async () => {
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    await expect(
      handler("uitest:vaultUploadFromLocal")(undefined, UID, {
        localCredentialId: 99,
        connId: "c1",
      }),
    ).rejects.toThrow("凭据不存在或无权访问");
    expect(remoteRequest).not.toHaveBeenCalled();
  });
});

describe("注册面", () => {
  it("四通道注册（publish/pull/sync/vaultUploadFromLocal）", () => {
    const channels = vi
      .mocked(handleUserMock)
      .mock.calls.map(([ch]) => ch as string);
    expect(channels).toEqual(
      expect.arrayContaining([
        "uitest:casePublishToTeam",
        "uitest:casePullFromTeam",
        "uitest:caseSyncFromTeam",
        "uitest:vaultUploadFromLocal",
      ]),
    );
  });

  it("vaultUploadFromLocal 在 invoke 白名单（preload 放行面）", () => {
    expect(IPC_INVOKE_ALLOWLIST).toContain("uitest:vaultUploadFromLocal");
  });
});
