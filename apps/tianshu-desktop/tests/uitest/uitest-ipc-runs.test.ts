/**
 * 运行记录通道单测（DR 批2 Task 1，DR35/DR36/DR66）：uitest:runListAll——
 * 跨用例的运行查询通道的入参校验与透传面。
 * - handleUser 经捕获 mock 直调 handler（uitest-ipc.test 先例）；仓储整体
 *   替换——SQL 形状与绑定参数在 uitest-repo.test 钉，这里只测通道面
 *   （userId 取自 token、入参解成 workspaceId 与过滤对象）。
 * - 可选键的形态是「没给就不落键」：渲染层传来的每个键都先过手写校验，
 *   坏入参在调仓储之前就被拒（文案渲染层原样 toast）。
 * - 「由 registerUitestIpc 末尾转调注册」这条接线由 uitest-ipc.test 的
 *   通道计数用例钉，这里直接调 registerUitestRunsIpc。
 * DR 批2 Task 2（DR37/DR66）：uitest:runPrune——清理旧记录通道的入参校验
 * 与透传面（beforeDays 只收 30 / 90 / 180、dryRun 必给布尔，R-6）；仓储
 * 语义（候选 SQL、预览零写入、删行 / 重算 / 删目录）在 uitest-repo.test 的
 * pruneRuns describe。
 * DR 批3 Task 15（DR72）：原「用例运行历史」通道（按用例查的旧 runList）的
 * 「越权防护」那组随通道删除，语义迁到 runListAll 带 caseId 的查询上——别人
 * 的用例 id 回空页、不报错、不泄露存在性（runListAll describe 第二条）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const handleUserMock = vi.hoisted(() => vi.fn());

/** 仓储替身：uitest:runListAll 只消费 listAllRuns，uitest:runPrune 只消费
 * pruneRuns——仓储整体替换，通道面只看调了谁、传了什么 */
// getCase 在替身里显式给（终审修复波 R-21）：「不预检归属」此前只靠替身缺这个方法
// 隐式钉（通道真调了会 TypeError）——显式断言它没被调
const repoStub = vi.hoisted(() => ({
  listAllRuns: vi.fn(),
  pruneRuns: vi.fn(),
  getCase: vi.fn(),
}));

vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: handleUserMock,
}));
vi.mock("../../electron/domains/ai/uitest/uitest.repo", () => ({
  default: repoStub,
}));

import { registerUitestRunsIpc } from "../../electron/domains/ai/uitest/uitest-ipc-runs";

/** 测试用户 id（handleUser 剥 token 后注入） */
const UID = 3;

/** 取已注册的 handler（registerUitestRunsIpc 后 handleUser 捕获） */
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

beforeEach(() => {
  vi.clearAllMocks();
  registerUitestRunsIpc();
});

describe("uitest:runListAll（DR 批2 Task 1，DR66）", () => {
  // 本组断言「filter 对象不落没给的键」的用例用 toStrictEqual：toHaveBeenCalledWith
  // 族把「值为 undefined 的键」与「没有键」视为相等，钉不住「不落键」；
  // from / to 那条只断言解析出的两个 Date（toBe），不走这条
  it("透传：userId 取自 token，入参解成 workspaceId 与过滤对象（取值域三个键的合法值原样过）", async () => {
    await handler("uitest:runListAll")(null, UID, {
      workspaceId: 7,
      caseId: 12,
      status: "failed",
      triggerType: "schedule",
      failureCategory: "timeout",
      offset: 20,
      limit: 50,
    });
    expect(repoStub.listAllRuns.mock.calls).toStrictEqual([
      [
        UID,
        7,
        {
          caseId: 12,
          status: "failed",
          triggerType: "schedule",
          failureCategory: "timeout",
          offset: 20,
          limit: 50,
        },
      ],
    ]);
  });

  it("别人的用例 id 回空页、不报错、不泄露存在性（不预检归属——caseId 原样进过滤对象，归属靠 token 的 userId）", async () => {
    // 原「用例运行历史」通道（旧 runList）「越权防护」那组的去处（DR 批3 Task
    // 15，DR72）：那条通道先 getCase 验归属、null 即拒；本通道不问用例在不在
    // ——归属在仓储 SQL 的归属子句里（WHERE c.userId = ? AND c.workspaceId =
    // ?，与 r.caseId = ? 同一句），别人的用例 id 查不到行、回空页而不是报错
    // （SQL 与绑定次序在 uitest-repo.test 的 listAllRuns 钉）。这里钉通道面：
    // 对任意整数 caseId 调仓储的形状都一样，userId 只取自 token
    const emptyPage = {
      total: 0,
      counts: { passed: 0, failed: 0, error: 0, running: 0 },
      rows: [],
    };
    repoStub.listAllRuns.mockResolvedValueOnce(emptyPage);
    await expect(
      handler("uitest:runListAll")(null, UID, {
        workspaceId: 7,
        caseId: 12,
        offset: 0,
        limit: 50,
      }),
    ).resolves.toEqual(emptyPage);
    expect(repoStub.listAllRuns.mock.calls).toStrictEqual([
      [UID, 7, { caseId: 12, offset: 0, limit: 50 }],
    ]);
    // 终审修复波 R-21：显式钉「不预检归属」——替身给了 getCase，它没被调
    expect(repoStub.getCase).not.toHaveBeenCalled();
  });

  it("没给的可选键不落键", async () => {
    await handler("uitest:runListAll")(null, UID, {
      workspaceId: 7,
      offset: 0,
      limit: 50,
    });
    expect(repoStub.listAllRuns.mock.calls).toStrictEqual([
      [UID, 7, { offset: 0, limit: 50 }],
    ]);
  });

  it("搜索词去首尾空格；只剩空格就不落键", async () => {
    await handler("uitest:runListAll")(null, UID, {
      workspaceId: 7,
      search: " 登录 ",
      offset: 0,
      limit: 50,
    });
    await handler("uitest:runListAll")(null, UID, {
      workspaceId: 7,
      search: "  ",
      offset: 0,
      limit: 50,
    });
    expect(repoStub.listAllRuns.mock.calls).toStrictEqual([
      [UID, 7, { search: "登录", offset: 0, limit: 50 }],
      // 只剩空格 = 没给：filter 里没有 search 这个键（不是值为 undefined）
      [UID, 7, { offset: 0, limit: 50 }],
    ]);
  });

  it("from / to：ISO 字符串与 Date 都收", async () => {
    const iso = "2026-12-01T00:00:00.000Z";
    await handler("uitest:runListAll")(null, UID, {
      workspaceId: 7,
      from: iso,
      to: new Date(iso),
      offset: 0,
      limit: 50,
    });
    const filter = repoStub.listAllRuns.mock.calls[0][2];
    expect(filter.from?.toISOString()).toBe(iso);
    expect(filter.to?.toISOString()).toBe(iso);
  });

  it.each([
    ["status", "x", "status 必须为 running / passed / failed / error"],
    [
      "triggerType",
      "manual",
      "triggerType 必须为 replay / ai / heal / schedule",
    ],
    [
      "failureCategory",
      "crash",
      "failureCategory 必须为 assertion / timeout / network / navigation / selector / credential / unknown",
    ],
    ["from", "yesterday", "from 必须为合法时间"],
    // 只收 ISO 形状（YYYY-MM-DDTHH:mm:ss 起头，终审修复 F-M5）：new Date 解析
    // 得动的 "1"（2001-01-01）、"2026"、"12/01/2026"（按本地时区）也拒——
    // 报错文案说的是「合法时间」，对这三类此前并不成立
    ["from", "1", "from 必须为合法时间"],
    ["from", "2026", "from 必须为合法时间"],
    ["from", "12/01/2026", "from 必须为合法时间"],
    // Invalid Date 实例也是非法时间；null 不算「没给」（不设边界就不传该键）
    ["from", new Date(NaN), "from 必须为合法时间"],
    ["from", null, "from 必须为合法时间"],
    ["to", "yesterday", "to 必须为合法时间"],
    ["limit", 0, "limit 必须为 1–200 的整数"],
    ["limit", 201, "limit 必须为 1–200 的整数"],
    ["limit", 1.5, "limit 必须为 1–200 的整数"],
    ["offset", -1, "offset 必须为非负整数"],
    ["offset", 1.5, "offset 必须为非负整数"],
    // 上界：MAX_SAFE_INTEGER 本身合法，再多 1 就不是安全整数了
    ["offset", Number.MAX_SAFE_INTEGER + 1, "offset 必须为非负整数"],
    ["caseId", "7", "caseId 必须为整数"],
    ["search", 7, "search 必须为字符串"],
    // 标题用 %o 而不是 %j：%j 把 Invalid Date 序列化成 null，会和真正的
    // null 条重名
  ])("坏入参即拒：%s=%o", async (key, value, message) => {
    await expect(
      handler("uitest:runListAll")(null, UID, {
        workspaceId: 7,
        offset: 0,
        limit: 50,
        [key]: value,
      }),
    ).rejects.toThrow(message);
    expect(repoStub.listAllRuns).not.toHaveBeenCalled();
  });

  it("offset 取 MAX_SAFE_INTEGER 本身合法（上界含端点）", async () => {
    await handler("uitest:runListAll")(null, UID, {
      workspaceId: 7,
      offset: Number.MAX_SAFE_INTEGER,
      limit: 50,
    });
    expect(repoStub.listAllRuns).toHaveBeenCalledWith(UID, 7, {
      offset: Number.MAX_SAFE_INTEGER,
      limit: 50,
    });
  });

  it.each([null, "x", 7, true])(
    "入参不是对象（%j）→ 一律按「缺 workspaceId」拒",
    async (input) => {
      await expect(
        handler("uitest:runListAll")(null, UID, input),
      ).rejects.toThrow("workspaceId 必须为整数");
      expect(repoStub.listAllRuns).not.toHaveBeenCalled();
    },
  );

  it("缺 workspaceId 即拒", async () => {
    await expect(
      handler("uitest:runListAll")(null, UID, { offset: 0, limit: 50 }),
    ).rejects.toThrow("workspaceId 必须为整数");
  });

  it("分页两个键必给：缺 limit / 缺 offset 即拒", async () => {
    await expect(
      handler("uitest:runListAll")(null, UID, { workspaceId: 7, offset: 0 }),
    ).rejects.toThrow("limit 必须为 1–200 的整数");
    await expect(
      handler("uitest:runListAll")(null, UID, { workspaceId: 7, limit: 50 }),
    ).rejects.toThrow("offset 必须为非负整数");
    expect(repoStub.listAllRuns).not.toHaveBeenCalled();
  });

  it("仓储抛错原样上抛", async () => {
    repoStub.listAllRuns.mockRejectedValueOnce(new Error("database is locked"));
    await expect(
      handler("uitest:runListAll")(null, UID, {
        workspaceId: 7,
        offset: 0,
        limit: 50,
      }),
    ).rejects.toThrow("database is locked");
  });
});

describe("uitest:runPrune（DR 批2 Task 2，DR37/DR66）", () => {
  it("透传：(userId, workspaceId, beforeDays, dryRun)", async () => {
    repoStub.pruneRuns.mockResolvedValueOnce({ count: 3, bytes: 4096 });
    await expect(
      handler("uitest:runPrune")(null, UID, {
        workspaceId: 7,
        beforeDays: 30,
        dryRun: true,
      }),
    ).resolves.toEqual({ count: 3, bytes: 4096 });
    expect(repoStub.pruneRuns).toHaveBeenCalledWith(UID, 7, 30, true);
  });

  it.each([
    [
      { workspaceId: 7, beforeDays: 7, dryRun: true },
      "beforeDays 必须为 30 / 90 / 180",
    ],
    [
      { workspaceId: 7, beforeDays: "30", dryRun: true },
      "beforeDays 必须为 30 / 90 / 180",
    ],
    [{ workspaceId: 7, beforeDays: 30 }, "dryRun 必须为布尔值"],
    [{ workspaceId: 7, beforeDays: 30, dryRun: "yes" }, "dryRun 必须为布尔值"],
    [{ beforeDays: 30, dryRun: true }, "workspaceId 必须为整数"],
    // 入参不是对象：一律按「缺 workspaceId」拒
    [null, "workspaceId 必须为整数"],
    [7, "workspaceId 必须为整数"],
  ])("坏入参即拒：%j", async (input, message) => {
    await expect(handler("uitest:runPrune")(null, UID, input)).rejects.toThrow(
      message,
    );
    expect(repoStub.pruneRuns).not.toHaveBeenCalled();
  });

  it("仓储抛错原样上抛", async () => {
    repoStub.pruneRuns.mockRejectedValueOnce(new Error("database is locked"));
    await expect(
      handler("uitest:runPrune")(null, UID, {
        workspaceId: 7,
        beforeDays: 30,
        dryRun: false,
      }),
    ).rejects.toThrow("database is locked");
  });
});
