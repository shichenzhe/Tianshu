// @vitest-environment jsdom
/**
 * UitestApi 详情页封装层直测（DR 批3 Task 7；规格 DR61–DR67，通道是 DR 批3
 * Task 3 / Task 5 落的主进程契约）：照 uitest-api-runs.test.ts 经
 * window.ipcRenderer.invoke 的桩直接驱动 UitestApi。
 * - caseVersions / caseVersionGet / caseRollback / harList 四个薄封装：通道名与
 *   位置参数；日期归一（主进程回 Date 实例 → ISO 字符串，字符串 wire 形状同
 *   出口）；其余列原样；主进程的拒绝原样上抛（不被封装层吞掉、不改写）。
 * - caseVersionGet：通道回 null（版本不存在或不是本人）→ null；tagsJson 是库
 *   里的可空列，null 兜成 "[]"；出参恰是声明的九个键。
 * - caseRollback：乐观锁过期（UITEST_CASE_STALE 前缀）→ CaseStaleConflictError
 *   ——与 caseUpdate 同一映射（回滚经 updateCase 走同一把锁，DR61）；既有
 *   caseUpdate 路径的识别一并钉住。终审修复波 R-01：Electron 的 invoke 把
 *   处理器的错误包成「Error invoking remote method '<通道>': Error: <原文>」，
 *   识别按子串定位——裸前缀与真实包装形状各钉一条。
 * - runCase：不带 harName 时入参形状不变（caseId, observe）；带 harName 时是
 *   (caseId, observe, undefined, undefined, harName)。
 * invoke 桩照 batch-run-store.test 的写法（vi.stubGlobal("ipcRenderer", …)——
 * jsdom 环境下 window 就是全局对象）；实参末尾一个是 lib/ipc 的 invoke 统一
 * 追加的登录 token（未登录缺省空串）。断言实参的地方用 toStrictEqual（比
 * toEqual 严）：连实参个数与 undefined 占位一起钉——「不带 harName 时末尾
 * 没有多补 undefined」靠它。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CaseStaleConflictError,
  UitestApi,
} from "../../src-react/domains/ai/uitest/api/uitest.api";

const invokeMock = vi.fn();

beforeEach(() => {
  invokeMock.mockReset();
  vi.stubGlobal("ipcRenderer", { invoke: invokeMock });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 通道回的用例行（线上形状：testCase 表全列；日期给 Date 实例） */
function caseWireRow() {
  return {
    id: 9,
    userId: 7,
    workspaceId: 3,
    name: "登录冒烟",
    description: null,
    baseUrl: "https://example.com",
    stepsJson: "[]",
    configJson: '{"stepScreenshots":true}',
    tagsJson: null,
    enabled: true,
    storageStateRelPath: null,
    credentialId: null,
    centralId: null,
    createdBySessionId: null,
    createdAt: new Date("2026-12-01T02:00:00.000Z"),
    updatedAt: new Date("2026-12-21T03:04:05.000Z"),
    lastRunAt: null,
    folderId: 4,
    priority: 1,
    lastRunId: null,
    lastRunStatus: null,
    version: 3,
  };
}

/** 通道拒绝时拿到的错误对象（不抛出） */
const rejectionOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.catch((e: unknown) => e);

describe("UitestApi.caseVersions（DR61 / DR64：版本历史的瘦身行，最新在前）", () => {
  it('invoke 的实参是 ("uitest:caseVersions", 9)；行上 createdAt 归一成 ISO，summary 与次序原样', async () => {
    const summary = {
      stepsAdded: 1,
      stepsRemoved: 0,
      stepsChanged: 2,
      meta: ["name"],
      configKeys: ["retryCount"],
    };
    invokeMock.mockResolvedValue([
      {
        version: 3,
        source: "human",
        createdAt: new Date("2026-12-21T01:00:00.000Z"),
        summary,
      },
      {
        version: 2,
        source: "rollback",
        createdAt: new Date("2026-12-20T01:00:00.000Z"),
        summary: null,
      },
    ]);
    const rows = await UitestApi.caseVersions(9);
    expect(invokeMock.mock.calls[0]).toStrictEqual([
      "uitest:caseVersions",
      9,
      "",
    ]);
    expect(rows).toStrictEqual([
      {
        version: 3,
        source: "human",
        createdAt: "2026-12-21T01:00:00.000Z",
        summary,
      },
      {
        version: 2,
        source: "rollback",
        createdAt: "2026-12-20T01:00:00.000Z",
        summary: null,
      },
    ]);
  });

  it("日期是字符串的 wire 形状（JSON 中转）同样归一成 ISO（带时区的归一到 UTC）", async () => {
    invokeMock.mockResolvedValue([
      {
        version: 1,
        source: "human",
        createdAt: "2026-12-21T09:00:00.000+08:00",
        summary: null,
      },
    ]);
    const rows = await UitestApi.caseVersions(9);
    expect(rows[0].createdAt).toBe("2026-12-21T01:00:00.000Z");
  });

  it("别人的用例：主进程的拒绝原样上抛", async () => {
    invokeMock.mockRejectedValue(new Error("用例不存在或无权访问"));
    const error = await rejectionOf(UitestApi.caseVersions(9));
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe("用例不存在或无权访问");
  });
});

describe("UitestApi.caseVersionGet（DR64：某一版的整行）", () => {
  it('invoke 的实参是 ("uitest:caseVersionGet", 9, 2)；出参恰是声明的九个键——createdAt 归一 ISO、tagsJson 的 null 兜成 "[]"，库列 id / userId / caseId 不带出', async () => {
    invokeMock.mockResolvedValue({
      id: 55,
      userId: 7,
      caseId: 9,
      version: 2,
      source: "heal",
      createdAt: new Date("2026-12-20T01:00:00.000Z"),
      name: "登录冒烟",
      baseUrl: "https://example.com",
      description: "改了密码框的定位",
      tagsJson: null,
      stepsJson: '[{"kind":"goto","url":"/login"}]',
      configJson: null,
    });
    const detail = await UitestApi.caseVersionGet(9, 2);
    expect(invokeMock.mock.calls[0]).toStrictEqual([
      "uitest:caseVersionGet",
      9,
      2,
      "",
    ]);
    expect(detail).toStrictEqual({
      version: 2,
      source: "heal",
      createdAt: "2026-12-20T01:00:00.000Z",
      name: "登录冒烟",
      baseUrl: "https://example.com",
      description: "改了密码框的定位",
      tagsJson: "[]",
      stepsJson: '[{"kind":"goto","url":"/login"}]',
      configJson: null,
    });
  });

  it("tagsJson 有值时原样带回（不被兜底改写）", async () => {
    invokeMock.mockResolvedValue({
      id: 56,
      userId: 7,
      caseId: 9,
      version: 3,
      source: "team",
      createdAt: new Date("2026-12-21T01:00:00.000Z"),
      name: "登录冒烟",
      baseUrl: null,
      description: null,
      tagsJson: '["冒烟"]',
      stepsJson: "[]",
      configJson: '{"retryCount":1}',
    });
    const detail = await UitestApi.caseVersionGet(9, 3);
    expect(detail?.tagsJson).toBe('["冒烟"]');
    expect(detail?.baseUrl).toBeNull();
    expect(detail?.configJson).toBe('{"retryCount":1}');
  });

  it("通道回 null（版本不存在或不是本人）→ 返回 null", async () => {
    invokeMock.mockResolvedValue(null);
    expect(await UitestApi.caseVersionGet(9, 99)).toBeNull();
  });
});

describe("UitestApi.caseRollback（DR61：回滚到某一版，带乐观锁）", () => {
  const EXPECTED_UPDATED_AT = "2026-12-21T03:04:05.000Z";

  it('invoke 的实参是 ("uitest:caseRollback", 9, 2, "<expectedUpdatedAt>")；返回更新后的用例行（日期归一 ISO）', async () => {
    invokeMock.mockResolvedValue({ ...caseWireRow(), version: 4 });
    const row = await UitestApi.caseRollback(9, 2, EXPECTED_UPDATED_AT);
    expect(invokeMock.mock.calls[0]).toStrictEqual([
      "uitest:caseRollback",
      9,
      2,
      EXPECTED_UPDATED_AT,
      "",
    ]);
    expect(row.version).toBe(4);
    expect(row.createdAt).toBe("2026-12-01T02:00:00.000Z");
    expect(row.updatedAt).toBe("2026-12-21T03:04:05.000Z");
    expect(row.lastRunAt).toBeNull();
    expect(row.configJson).toBe('{"stepScreenshots":true}');
  });

  it("乐观锁过期（UITEST_CASE_STALE 前缀）→ CaseStaleConflictError，message 是剥掉前缀的文案", async () => {
    invokeMock.mockRejectedValue(
      new Error("UITEST_CASE_STALE: 用例已被其他窗口或 AI 更新，请刷新后重试"),
    );
    const error = await rejectionOf(
      UitestApi.caseRollback(9, 2, EXPECTED_UPDATED_AT),
    );
    expect(error).toBeInstanceOf(CaseStaleConflictError);
    expect((error as Error).message).toBe(
      "用例已被其他窗口或 AI 更新，请刷新后重试",
    );
  });

  // DR 批 3 终审修复波 R-01：真实运行时 Electron 的 ipcRenderer.invoke 对
  // 处理器抛出的错误一律重新包装成「Error invoking remote method '<通道>':
  // Error: <原文>」——主进程的 UITEST_CASE_STALE 不在 message 开头，按
  // startsWith 识别永远命中不了（回滚冲突的 UX 走不到）；按子串定位
  it("乐观锁过期（Electron invoke 的真实包装形状）→ 同样识别成 CaseStaleConflictError，message 只取后半段", async () => {
    invokeMock.mockRejectedValue(
      new Error(
        "Error invoking remote method 'uitest:caseRollback': Error: UITEST_CASE_STALE: 用例已被其他窗口或 AI 更新，请刷新后重试",
      ),
    );
    const error = await rejectionOf(
      UitestApi.caseRollback(9, 2, EXPECTED_UPDATED_AT),
    );
    expect(error).toBeInstanceOf(CaseStaleConflictError);
    expect((error as Error).message).toBe(
      "用例已被其他窗口或 AI 更新，请刷新后重试",
    );
  });

  it("其余失败原样上抛：不是 CaseStaleConflictError，文案不改写", async () => {
    for (const message of [
      "版本不存在或已被清理",
      "用例不存在或无权访问",
      "已发布用例请在团队区编辑",
    ]) {
      invokeMock.mockRejectedValueOnce(new Error(message));
      const error = await rejectionOf(
        UitestApi.caseRollback(9, 2, EXPECTED_UPDATED_AT),
      );
      expect(error).toBeInstanceOf(Error);
      expect(error).not.toBeInstanceOf(CaseStaleConflictError);
      expect((error as Error).message).toBe(message);
    }
  });
});

describe("caseUpdate 的乐观锁冲突识别（R8；映射抽成与 caseRollback 共用后钉住既有路径）", () => {
  it("UITEST_CASE_STALE 前缀 → CaseStaleConflictError（剥前缀）；其余失败原样上抛", async () => {
    invokeMock.mockRejectedValue(
      new Error("UITEST_CASE_STALE: 用例已被其他窗口或 AI 更新，请刷新后重试"),
    );
    const stale = await rejectionOf(UitestApi.caseUpdate(9, { name: "x" }));
    expect(stale).toBeInstanceOf(CaseStaleConflictError);
    expect((stale as Error).message).toBe(
      "用例已被其他窗口或 AI 更新，请刷新后重试",
    );

    invokeMock.mockRejectedValue(new Error("name 必须为字符串"));
    const other = await rejectionOf(UitestApi.caseUpdate(9, { name: "x" }));
    expect(other).toBeInstanceOf(Error);
    expect(other).not.toBeInstanceOf(CaseStaleConflictError);
    expect((other as Error).message).toBe("name 必须为字符串");
  });

  // DR 批 3 终审修复波 R-01（详见 caseRollback 那条）：保存冲突的 UX 靠这条
  it("UITEST_CASE_STALE（Electron invoke 的真实包装形状）→ CaseStaleConflictError，message 只取后半段", async () => {
    invokeMock.mockRejectedValue(
      new Error(
        "Error invoking remote method 'uitest:caseUpdate': Error: UITEST_CASE_STALE: 用例已被其他窗口或 AI 更新，请刷新后重试",
      ),
    );
    const stale = await rejectionOf(UitestApi.caseUpdate(9, { name: "x" }));
    expect(stale).toBeInstanceOf(CaseStaleConflictError);
    expect((stale as Error).message).toBe(
      "用例已被其他窗口或 AI 更新，请刷新后重试",
    );
  });

  it("成功路径：patch 原样透传（configJson 的 null 也照传——清配置），返回用例行", async () => {
    invokeMock.mockResolvedValue({ ...caseWireRow(), configJson: null });
    const patch = { name: "登录冒烟 v2", configJson: null };
    const row = await UitestApi.caseUpdate(9, patch);
    expect(invokeMock.mock.calls[0]).toStrictEqual([
      "uitest:caseUpdate",
      9,
      patch,
      "",
    ]);
    expect(row.configJson).toBeNull();
    expect(row.updatedAt).toBe("2026-12-21T03:04:05.000Z");
  });
});

describe("UitestApi.harList（DR46：该用例已录的 HAR 文件，新到旧）", () => {
  it('invoke 的实参是 ("uitest:harList", 9)；recordedAt 归一成 ISO，name / size 与次序原样', async () => {
    invokeMock.mockResolvedValue([
      {
        name: "b.har",
        size: 2048,
        recordedAt: new Date("2026-12-21T05:00:00.000Z"),
      },
      {
        name: "a.har",
        size: 1024,
        recordedAt: new Date("2026-12-20T05:00:00.000Z"),
      },
    ]);
    const files = await UitestApi.harList(9);
    expect(invokeMock.mock.calls[0]).toStrictEqual(["uitest:harList", 9, ""]);
    expect(files).toStrictEqual([
      { name: "b.har", size: 2048, recordedAt: "2026-12-21T05:00:00.000Z" },
      { name: "a.har", size: 1024, recordedAt: "2026-12-20T05:00:00.000Z" },
    ]);
  });

  it("目录不存在时通道回空数组 → 原样", async () => {
    invokeMock.mockResolvedValue([]);
    expect(await UitestApi.harList(9)).toStrictEqual([]);
  });

  it("别人的用例：主进程的拒绝原样上抛", async () => {
    invokeMock.mockRejectedValue(new Error("用例不存在或无权访问"));
    const error = await rejectionOf(UitestApi.harList(9));
    expect((error as Error).message).toBe("用例不存在或无权访问");
  });
});

describe("UitestApi.runCase（DR 批3 Task 3：通道多一个位置参数 harName）", () => {
  const SUMMARY = {
    id: 31,
    status: "passed",
    passedSteps: 2,
    failedSteps: 0,
    totalSteps: 2,
    error: null,
  };

  it("不带 harName：入参形状不变——(caseId, observe)，末尾不补 undefined；出参原样", async () => {
    invokeMock.mockResolvedValue(SUMMARY);
    expect(await UitestApi.runCase(9)).toStrictEqual(SUMMARY);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock.mock.calls[0]).toStrictEqual([
      "uitest:runCase",
      9,
      undefined,
      "",
    ]);
  });

  it("不带 harName、给了 observe：仍是两个位置参数", async () => {
    await UitestApi.runCase(9, { observe: false });
    expect(invokeMock.mock.calls[0]).toStrictEqual([
      "uitest:runCase",
      9,
      false,
      "",
    ]);
  });

  it("带 harName：(caseId, observe, undefined, undefined, harName)", async () => {
    await UitestApi.runCase(9, { observe: true, harName: "a.har" });
    expect(invokeMock.mock.calls[0]).toStrictEqual([
      "uitest:runCase",
      9,
      true,
      undefined,
      undefined,
      "a.har",
      "",
    ]);
  });
});
