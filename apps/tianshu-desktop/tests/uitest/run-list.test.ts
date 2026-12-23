/**
 * 运行记录页查询纯函数库（DR 批2 Task 4，lib/run-list.ts；规格 DR35、DR36，
 * 裁定 R-22）：筛选放 URL 查询参数（status / trigger / range / q / page），
 * 等于缺省值的键不写；非法取值回落缺省；服务端分页每页 50。
 * runLocation（DR 批4 修复波 C2-5）：进运行结果页的单份地址构造器，state 恒带
 * caseId。
 * 真实 i18n（zh-CN）据文案断言统计条五格的标签（batch-run-store.test 同款）。
 */
import type { TFunction } from "i18next";
import { describe, expect, it } from "vitest";
import "../../src-react/i18n";
import i18n from "../../src-react/i18n";
import {
  DEFAULT_RUN_LIST_QUERY,
  RUNS_PAGE_SIZE,
  RUNS_PATH,
  parseRunListQuery,
  rangeStart,
  runChips,
  runLocation,
  toRunListInput,
  toRunListSearchParams,
  totalPages,
  type RunListQuery,
} from "../../src-react/domains/ai/uitest/lib/run-list";

describe("parseRunListQuery / toRunListSearchParams（DR 批2 Task 4，DR35）", () => {
  it("没有参数：全部缺省；缺省值序列化后一个参数都不带", () => {
    expect(parseRunListQuery(new URLSearchParams())).toEqual(
      DEFAULT_RUN_LIST_QUERY,
    );
    expect([...toRunListSearchParams(DEFAULT_RUN_LIST_QUERY).keys()]).toEqual(
      [],
    );
    expect(DEFAULT_RUN_LIST_QUERY).toEqual({
      chip: "all",
      triggerType: null,
      range: "all",
      search: "",
      page: 1,
    });
  });

  it("五个参数往返一致；写进 URL 的键名是 status / trigger / range / q / page", () => {
    const query: RunListQuery = {
      chip: "failed",
      triggerType: "schedule",
      range: "7d",
      search: "登录",
      page: 3,
    };
    const params = toRunListSearchParams(query);
    expect([...params.keys()]).toEqual([
      "status",
      "trigger",
      "range",
      "q",
      "page",
    ]);
    expect(params.get("status")).toBe("failed");
    expect(params.get("trigger")).toBe("schedule");
    expect(params.get("range")).toBe("7d");
    expect(params.get("q")).toBe("登录");
    expect(params.get("page")).toBe("3");
    expect(parseRunListQuery(params)).toEqual(query);
  });

  it("等于缺省值的键不写：只剩状态格与页码时 URL 里只有这两个键", () => {
    const params = toRunListSearchParams({
      ...DEFAULT_RUN_LIST_QUERY,
      chip: "running",
      page: 2,
    });
    expect([...params.entries()]).toEqual([
      ["status", "running"],
      ["page", "2"],
    ]);
    expect(
      parseRunListQuery(new URLSearchParams("status=all&range=all&q=")),
    ).toEqual(DEFAULT_RUN_LIST_QUERY);
  });

  it("非法值回落缺省：status=zzz、trigger=manual、range=0、page=0、page=abc", () => {
    expect(
      parseRunListQuery(
        new URLSearchParams("status=zzz&trigger=manual&range=0&page=abc"),
      ),
    ).toEqual(DEFAULT_RUN_LIST_QUERY);
    expect(parseRunListQuery(new URLSearchParams("page=0")).page).toBe(1);
    // 页码只认十进制非负整数字符串：小数、负数、空串都回到第 1 页
    for (const bad of ["2.5", "-1", ""]) {
      expect(
        parseRunListQuery(new URLSearchParams({ page: bad })).page,
        `page=${bad}`,
      ).toBe(1);
    }
  });

  it("页码有上界 1e9：超出回到第 1 页（手改的超大页码会让 (page - 1) * 50 溢出主进程对 offset 的安全整数校验，页面落错误态且重试必败；C-M6）", () => {
    expect(parseRunListQuery(new URLSearchParams("page=1000000000")).page).toBe(
      1_000_000_000,
    );
    for (const bad of ["1000000001", "1000000000000000"]) {
      expect(
        parseRunListQuery(new URLSearchParams({ page: bad })).page,
        `page=${bad}`,
      ).toBe(1);
    }
  });
});

describe("rangeStart（DR35）", () => {
  const now = new Date("2026-12-20T10:30:00.000Z");

  it("今天 = 本地当天 0 点；近 7 天、近 30 天从 now 往前推；全部没有下界", () => {
    const today = rangeStart("today", now)!;
    expect(today.getHours()).toBe(0);
    expect(today.getDate()).toBe(now.getDate());
    expect(rangeStart("7d", now)!.getTime()).toBe(
      now.getTime() - 7 * 86_400_000,
    );
    expect(rangeStart("30d", now)!.getTime()).toBe(
      now.getTime() - 30 * 86_400_000,
    );
    expect(rangeStart("all", now)).toBeUndefined();
  });

  it("今天 0 点是本地时区的（分、秒、毫秒都是 0）；now 缺省取当前时间", () => {
    const now = new Date(2026, 11, 20, 10, 30, 20, 987);
    const today = rangeStart("today", now)!;
    expect(today.getFullYear()).toBe(2026);
    expect(today.getMonth()).toBe(11);
    expect(today.getDate()).toBe(20);
    expect(today.getMinutes()).toBe(0);
    expect(today.getSeconds()).toBe(0);
    expect(today.getMilliseconds()).toBe(0);
    expect(rangeStart("30d")!).toBeInstanceOf(Date);
    expect(rangeStart("today")!.getHours()).toBe(0);
  });
});

describe("toRunListInput（DR36：服务端分页每页 50）", () => {
  const now = new Date("2026-12-20T10:30:00.000Z");

  it("「全部」不落 status；搜索去首尾空格；offset 按页算；limit 恒 50；时间下界是 ISO 字符串", () => {
    expect(
      toRunListInput(
        {
          chip: "all",
          triggerType: "heal",
          range: "7d",
          search: "  登录 ",
          page: 3,
        },
        7,
        now,
      ),
    ).toEqual({
      workspaceId: 7,
      triggerType: "heal",
      search: "登录",
      from: new Date(now.getTime() - 7 * 86_400_000).toISOString(),
      offset: 100,
      limit: 50,
    });
    expect(
      toRunListInput(
        { chip: "error", triggerType: null, range: "all", search: "", page: 1 },
        7,
        now,
      ),
    ).toEqual({ workspaceId: 7, status: "error", offset: 0, limit: 50 });
    expect(RUNS_PAGE_SIZE).toBe(50);
  });

  it("等于缺省的可选键不落（对象里没有值为 undefined 的键）；只剩空格的搜索词与「全部」时间范围都不落键", () => {
    const input = toRunListInput(
      { ...DEFAULT_RUN_LIST_QUERY, search: "   " },
      9,
      now,
    );
    expect(Object.keys(input).sort()).toEqual([
      "limit",
      "offset",
      "workspaceId",
    ]);
    expect(input.offset).toBe(0);
  });
});

describe("runChips / totalPages", () => {
  const t: TFunction = i18n.t;

  it("五格：全部 = 四态之和；标签是「全部 / 通过 / 失败 / 异常 / 运行中」", () => {
    const chips = runChips({ passed: 3, failed: 2, error: 1, running: 1 }, t);
    expect(chips.map((c) => [c.key, c.label, c.count])).toEqual([
      ["all", "全部", 7],
      ["passed", "通过", 3],
      ["failed", "失败", 2],
      ["error", "异常", 1],
      ["running", "运行中", 1],
    ]);
  });

  it("totalPages：至少 1；50 条一页，51 条两页", () => {
    expect(totalPages(0)).toBe(1);
    expect(totalPages(50)).toBe(1);
    expect(totalPages(51)).toBe(2);
  });
});

describe("runLocation（DR 批4 修复波 C2-5：进结果页的单份构造器）", () => {
  it("pathname 是 RUNS_PATH/<runId>，state 恒带 caseId——形状能直接交给 navigate 或 Link", () => {
    expect(runLocation(42, 7)).toEqual({
      pathname: `${RUNS_PATH}/42`,
      state: { caseId: 7 },
    });
    expect(Object.keys(runLocation(42, 7).state)).toEqual(["caseId"]);
  });

  it("每次调用给新的 state 对象（两个入口不会共用同一个引用）", () => {
    expect(runLocation(1, 2).state).not.toBe(runLocation(1, 2).state);
    expect(runLocation(1, 2).state).toEqual({ caseId: 2 });
  });
});
