/**
 * 详情页通道单测（DR 批3 Task 5，DR45/DR61–DR64/DR66）：用例详情页的四个
 * 通道——版本历史 caseVersions / 单版读取 caseVersionGet / 回滚 caseRollback
 * 与 HAR 清单 harList——的入参校验、归属与透传面。
 * - handleUser 经捕获 mock 直调 handler（uitest-ipc-runs.test 先例）；仓储
 *   整体替换——归属查询与版本行读取的 SQL 形状在 uitest-repo.test 钉，这里
 *   只测通道面（userId 取自 token、位置参数解成什么传给仓储）。
 * - caseVersions 的变化摘要现算（core 的 version-diff）：每行相对上一行，
 *   第 1 行与「上一行不是紧邻的前一版」（更早的已裁剪）为 null；出参不带
 *   stepsJson（瘦身行——单版的步骤走 caseVersionGet）。
 * - harList 走真文件系统：文件在 uitest/har/<caseId>/ 现建、修改时间用
 *   utimesSync 显式设（不靠写入先后——同一毫秒内写完的文件分不出先后），
 *   afterEach 删掉；electron app 照 har-files.test 替身（数据根取
 *   TIANSHU_DATA_ROOT，由 tests/setup.ts 指到临时目录）。
 * - 「由 registerUitestIpc 末尾转调注册」这条接线由 uitest-ipc.test 的通道
 *   计数用例钉，这里直接调 registerUitestCaseDetailIpc。
 */
import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const handleUserMock = vi.hoisted(() => vi.fn());

/** 仓储替身：四个通道只消费这四个方法——仓储整体替换，通道面只看调了
 *  谁、传了什么（listCaseVersions / getCaseVersion 回 null 是「不是本人的」
 *  信号，rollbackCase 抛错原样上抛，getCaseOwnership 是 harList 的归属预检） */
const repoStub = vi.hoisted(() => ({
  listCaseVersions: vi.fn(),
  getCaseVersion: vi.fn(),
  rollbackCase: vi.fn(),
  getCaseOwnership: vi.fn(),
}));

vi.mock("electron", () => ({
  app: {
    getPath: vi.fn((key: string) => `/tmp/tianshu-uitest-case-detail/${key}`),
    isPackaged: false,
  },
}));
vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: handleUserMock,
}));
vi.mock("../../electron/domains/ai/uitest/uitest.repo", () => ({
  default: repoStub,
}));

import { appDataHome } from "../../electron/commons/paths";
import { registerUitestCaseDetailIpc } from "../../electron/domains/ai/uitest/uitest-ipc-case-detail";

/** 测试用户 id（handleUser 剥 token 后注入） */
const UID = 7;

/** 取已注册的 handler（registerUitestCaseDetailIpc 后 handleUser 捕获） */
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

/** 与 uitestHarDir() 同值（断言里另算一遍，不让实现与测试共用同一个拼法） */
const HAR_DIR = path.join(appDataHome(), "uitest", "har");

/** testCaseVersion 的一行（全列——仓储回给通道的形状） */
function makeVersionRow(
  version: number,
  overrides: Record<string, unknown> = {},
) {
  return {
    id: 100 + version,
    userId: UID,
    caseId: 1,
    version,
    source: "human",
    name: "登录冒烟",
    baseUrl: "https://example.com",
    description: null,
    // tagsJson 是可空列（建用例的写径落 null）——通道喂给 diffCaseVersions
    // 时兜成 "[]"
    tagsJson: null,
    stepsJson: '[{"kind":"goto","url":"/"}]',
    configJson: null,
    createdAt: new Date(`2026-12-2${version}T00:00:00.000Z`),
    ...overrides,
  };
}

// resetAllMocks（终审修复波 F-07）：每条用例都显式给替身设值（不靠上一条
// 残留的实现——clearAllMocks 只清 calls）；vitest 3 起 mockReset 把
// vi.fn(impl) 还原成 impl，electron 替身的 app.getPath 照常可用
beforeEach(() => {
  vi.resetAllMocks();
  registerUitestCaseDetailIpc();
});

describe("uitest:caseVersions（DR 批3 Task 5，DR63/DR64）", () => {
  it("别人的用例（仓储回 null）→ 抛「用例不存在或无权访问」", async () => {
    repoStub.listCaseVersions.mockResolvedValue(null);

    await expect(handler("uitest:caseVersions")(null, UID, 1)).rejects.toThrow(
      "用例不存在或无权访问",
    );
  });

  it('三版（v1；v2 改名；v3 多一步）→ 出参倒序 [3, 2, 1]；v1 的 summary 是 null；v2 的 summary.meta 是 ["name"]；v3 的 summary.stepsAdded 是 1；每一行都没有 stepsJson 键', async () => {
    repoStub.listCaseVersions.mockResolvedValue([
      makeVersionRow(1),
      makeVersionRow(2, { name: "登录冒烟 v2" }),
      makeVersionRow(3, {
        name: "登录冒烟 v2",
        stepsJson:
          '[{"kind":"goto","url":"/"},{"kind":"act","action":"click"}]',
      }),
    ]);

    const rows = (await handler("uitest:caseVersions")(null, UID, 1)) as Array<
      Record<string, unknown>
    >;

    expect(repoStub.listCaseVersions).toHaveBeenCalledWith(1, UID);
    expect(rows.map((row) => row.version)).toEqual([3, 2, 1]);
    // 出参是瘦身行：只带四个键（stepsJson 不出——单版走 caseVersionGet）
    expect(Object.keys(rows[0]!).sort()).toEqual([
      "createdAt",
      "source",
      "summary",
      "version",
    ]);
    for (const row of rows) expect(row).not.toHaveProperty("stepsJson");
    // 最新在前：第 2 个元素是 v2（相对 v1 只改了名）、第 3 个是 v1（没有上一行）
    const [, v2, v1] = rows;
    expect(v1!.summary).toBeNull();
    expect(v2!.summary).toMatchObject({
      meta: ["name"],
      stepsAdded: 0,
      stepsRemoved: 0,
      stepsChanged: 0,
      configKeys: [],
    });
    expect(rows[0]!.summary).toMatchObject({
      meta: [],
      stepsAdded: 1,
      stepsRemoved: 0,
      stepsChanged: 0,
      configKeys: [],
    });
  });

  it("库里最早是 v5（更早的已裁剪）→ v5 的 summary 是 null，v6 的照常相对 v5 算", async () => {
    repoStub.listCaseVersions.mockResolvedValue([
      makeVersionRow(5),
      makeVersionRow(6, { configJson: '{"retryCount":1}' }),
    ]);

    const rows = (await handler("uitest:caseVersions")(null, UID, 1)) as Array<{
      version: number;
      summary: { configKeys: string[] } | null;
    }>;

    expect(rows.map((row) => row.version)).toEqual([6, 5]);
    expect(rows[1]!.summary).toBeNull();
    expect(rows[0]!.summary?.configKeys).toEqual(["retryCount"]);
  });

  it.each([
    ["x", "caseId 必须为整数"],
    [1.5, "caseId 必须为整数"],
    [null, "caseId 必须为整数"],
    [undefined, "caseId 必须为整数"],
  ])("caseId=%j → 抛，不触仓储", async (caseId, message) => {
    await expect(
      handler("uitest:caseVersions")(null, UID, caseId),
    ).rejects.toThrow(message);
    expect(repoStub.listCaseVersions).not.toHaveBeenCalled();
  });

  it("仓储抛错原样上抛", async () => {
    repoStub.listCaseVersions.mockRejectedValueOnce(
      new Error("database is locked"),
    );
    await expect(handler("uitest:caseVersions")(null, UID, 1)).rejects.toThrow(
      "database is locked",
    );
  });
});

describe("uitest:caseVersionGet（DR 批3 Task 5，DR64）", () => {
  it("回仓储的整行（含 stepsJson、configJson）；仓储回 null 时回 null", async () => {
    const row = makeVersionRow(2, {
      stepsJson: '[{"kind":"goto","url":"/login"}]',
      configJson: '{"vars":{"u":"alice"}}',
    });
    repoStub.getCaseVersion
      .mockResolvedValueOnce(row)
      .mockResolvedValueOnce(null);

    await expect(
      handler("uitest:caseVersionGet")(null, UID, 1, 2),
    ).resolves.toBe(row);
    expect(repoStub.getCaseVersion).toHaveBeenNthCalledWith(1, 1, 2, UID);

    // 不是本人的 / 版本不存在：仓储回 null，通道原样回 null（不抛、不泄露）
    await expect(
      handler("uitest:caseVersionGet")(null, UID, 1, 9),
    ).resolves.toBeNull();
  });

  it.each([0, -1, 1.5, "2", null, undefined])(
    "version=%j 不是正整数 → 抛（文案含 version），不触仓储",
    async (version) => {
      await expect(
        handler("uitest:caseVersionGet")(null, UID, 1, version),
      ).rejects.toThrow(/version/);
      expect(repoStub.getCaseVersion).not.toHaveBeenCalled();
    },
  );

  it("caseId 不是整数 → 抛，不触仓储", async () => {
    await expect(
      handler("uitest:caseVersionGet")(null, UID, "1", 2),
    ).rejects.toThrow("caseId 必须为整数");
    expect(repoStub.getCaseVersion).not.toHaveBeenCalled();
  });
});

describe("uitest:caseRollback（DR 批3 Task 5，DR61）", () => {
  it("转调 rollbackCase(1, 2, 7, { expectedUpdatedAt: <入参> })；出参是仓储的返回值", async () => {
    const updated = { id: 1, userId: UID, name: "第二版", version: 4 };
    repoStub.rollbackCase.mockResolvedValueOnce(updated);

    await expect(
      handler("uitest:caseRollback")(
        null,
        UID,
        1,
        2,
        "2026-12-21T00:00:00.000Z",
      ),
    ).resolves.toBe(updated);
    expect(repoStub.rollbackCase).toHaveBeenCalledWith(1, 2, UID, {
      expectedUpdatedAt: "2026-12-21T00:00:00.000Z",
    });
  });

  it.each([
    [undefined, "没给"],
    [null, "null"],
    ["yesterday", "非 ISO 形状"],
    ["2026", "只有年份"],
    ["2026-12-21", "只有日期"],
    [123, "数字"],
    [new Date(NaN), "Invalid Date"],
  ])(
    "expectedUpdatedAt %s（%s）→ 抛「expectedUpdatedAt 必须为 ISO 字符串」，不触仓储",
    async (value) => {
      await expect(
        handler("uitest:caseRollback")(null, UID, 1, 2, value),
      ).rejects.toThrow("expectedUpdatedAt 必须为 ISO 字符串");
      expect(repoStub.rollbackCase).not.toHaveBeenCalled();
    },
  );

  it("带时区偏移的 ISO 串也收，给仓储的是 toISOString()（UTC 形状）", async () => {
    repoStub.rollbackCase.mockResolvedValueOnce({});
    await handler("uitest:caseRollback")(
      null,
      UID,
      1,
      2,
      "2026-12-21T08:00:00.000+08:00",
    );
    expect(repoStub.rollbackCase).toHaveBeenCalledWith(1, 2, UID, {
      expectedUpdatedAt: "2026-12-21T00:00:00.000Z",
    });
  });

  // requireIntId 只问「是不是整数」——0 与负数放行，由仓储的归属查询回绝
  it.each([
    [1.5, "caseId"],
    ["1", "caseId"],
  ])("caseId=%j → 抛，不触仓储", async (caseId, label) => {
    await expect(
      handler("uitest:caseRollback")(
        null,
        UID,
        caseId,
        2,
        "2026-12-21T00:00:00.000Z",
      ),
    ).rejects.toThrow(`${label} 必须为整数`);
    expect(repoStub.rollbackCase).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, "2", null, undefined])(
    "version=%j 不是正整数 → 抛（文案含 version），不触仓储",
    async (version) => {
      await expect(
        handler("uitest:caseRollback")(
          null,
          UID,
          1,
          version,
          "2026-12-21T00:00:00.000Z",
        ),
      ).rejects.toThrow(/version/);
      expect(repoStub.rollbackCase).not.toHaveBeenCalled();
    },
  );

  // 归属、版本不在、团队只读行（R69）、乐观锁未命中的拒绝都在仓储——通道
  // 不改写文案（渲染层原样 toast；UITEST_CASE_STALE 前缀由 mapIpcError 识别）
  it.each([
    "用例不存在或无权访问",
    "版本不存在或已被清理",
    "已发布用例请在团队区编辑",
    "UITEST_CASE_STALE: 用例已被其他窗口或 AI 更新，请刷新后重试",
  ])("仓储抛「%s」→ 原样上抛", async (message) => {
    repoStub.rollbackCase.mockRejectedValueOnce(new Error(message));
    await expect(
      handler("uitest:caseRollback")(
        null,
        UID,
        1,
        2,
        "2026-12-21T00:00:00.000Z",
      ),
    ).rejects.toThrow(message);
  });
});

describe("uitest:harList（DR 批3 Task 5，DR66/DR67）", () => {
  /** 用例 1 的 HAR 目录里现建一份录制（内容长度即字节数），并把修改
   *  时间显式设成给定时刻——排序不靠写入先后 */
  function writeHar(
    fileName: string,
    size: number,
    modifiedAt: Date,
    caseId = 1,
  ): string {
    const file = path.join(HAR_DIR, String(caseId), fileName);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, "x".repeat(size));
    utimesSync(file, modifiedAt, modifiedAt);
    return file;
  }

  afterEach(() => {
    rmSync(HAR_DIR, { recursive: true, force: true });
  });

  it("别人的用例（归属预检回 null）→ 抛「用例不存在或无权访问」", async () => {
    // 目录里有文件也不该被看到：归属先于文件系统
    writeHar("a.har", 3, new Date("2026-12-21T10:00:00.000Z"), 99);
    repoStub.getCaseOwnership.mockResolvedValue(null);

    await expect(handler("uitest:harList")(null, UID, 99)).rejects.toThrow(
      "用例不存在或无权访问",
    );
    expect(repoStub.getCaseOwnership).toHaveBeenCalledWith(99, UID);
  });

  it("三个文件 → 按修改时间从新到旧，带字节数；子目录与不是 .har 的文件不列", async () => {
    writeHar("a.har", 3, new Date("2026-12-21T10:00:00.000Z"));
    writeHar("c.har", 5, new Date("2026-12-21T12:00:00.000Z"));
    writeHar("b.har", 4, new Date("2026-12-21T11:00:00.000Z"));
    writeHar("notes.txt", 7, new Date("2026-12-21T13:00:00.000Z"));
    mkdirSync(path.join(HAR_DIR, "1", "sub"));
    // 名字过了 .har 守卫的子目录也不列——只有 isFile() 那一关拦得住它
    mkdirSync(path.join(HAR_DIR, "1", "dir.har"));
    // 别的用例的录制不串门
    writeHar("other.har", 9, new Date("2026-12-21T13:00:00.000Z"), 2);
    repoStub.getCaseOwnership.mockResolvedValue({ id: 1, centralId: null });

    const rows = (await handler("uitest:harList")(null, UID, 1)) as Array<{
      name: string;
      size: number;
      recordedAt: Date;
    }>;

    expect(repoStub.getCaseOwnership).toHaveBeenCalledWith(1, UID);
    expect(rows.map((row) => row.name)).toEqual(["c.har", "b.har", "a.har"]);
    expect(rows.map((row) => row.size)).toEqual([5, 4, 3]);
    expect(rows.map((row) => new Date(row.recordedAt).toISOString())).toEqual([
      "2026-12-21T12:00:00.000Z",
      "2026-12-21T11:00:00.000Z",
      "2026-12-21T10:00:00.000Z",
    ]);
  });

  it("目录不存在 → 回 []（详情页据此显示「还没有录制」）", async () => {
    repoStub.getCaseOwnership.mockResolvedValue({ id: 1, centralId: null });

    await expect(handler("uitest:harList")(null, UID, 1)).resolves.toEqual([]);
  });

  it("目录在但只放得下子目录与非 .har 文件 → 回 []", async () => {
    mkdirSync(path.join(HAR_DIR, "1", "sub"), { recursive: true });
    mkdirSync(path.join(HAR_DIR, "1", "dir.har"));
    writeHar("notes.txt", 2, new Date("2026-12-21T10:00:00.000Z"));
    repoStub.getCaseOwnership.mockResolvedValue({ id: 1, centralId: null });

    await expect(handler("uitest:harList")(null, UID, 1)).resolves.toEqual([]);
  });

  it.each([
    ["x", "caseId 必须为整数"],
    [1.5, "caseId 必须为整数"],
    [null, "caseId 必须为整数"],
  ])("caseId=%j → 抛，不触仓储、不碰文件系统", async (caseId, message) => {
    await expect(handler("uitest:harList")(null, UID, caseId)).rejects.toThrow(
      message,
    );
    expect(repoStub.getCaseOwnership).not.toHaveBeenCalled();
  });
});
