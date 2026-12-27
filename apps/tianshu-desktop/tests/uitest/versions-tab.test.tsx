// @vitest-environment jsdom
/**
 * 用例详情页「版本历史」标签页 VersionsTab 与差异面板 VersionDiffPane（DR 批3
 * Task 12；规格 DR47、DR63、DR64，裁定 B3-11、B3-20）。
 * - 四态：读取中 versions-loading / 读取失败 versions-error（「重试」重拉后进就绪
 *   态）/ 没有版本行 versions-empty / 就绪（左列表 + 右差异）。
 * - 列表：倒序；第一行（当前版本）标「当前」；每行是版本号、来源徽标、变化摘要
 *   （summary 为 null 的行显示「—」）、相对时间；点一行选中它。
 * - 默认选中当前版本（B3-20）：右边是「上一版（第 2 版）→ 这一版（第 3 版）」；
 *   「信息变化」每个变了字段一行「旧 → 新」、变了的配置键一行两边的 JSON 值；
 *   「步骤变化」一条条目一行：删除的在左格（红底）、新增的在右格（绿底）、修改的
 *   两格都在，没变的也在（灰）；每格可展开看 JSON。
 * - 没有可对照的上一版：第 1 版「这是第一个版本」；上一版已被裁剪「更早的版本
 *   已清理，无法对照」（不去取不在列表里的那一版，仍可回滚）；有一版步骤解析不了
 *   → 说明，「信息变化」照常显示。
 * - 右栏四态（评审修复轮 1）：详情取数中 versions-diff-loading（不是空白）/ 取数失败
 *   versions-diff-error + versions-diff-retry（这一版或上一版失败都说「读取失败」，不
 *   说成「已清理」）/ 这一版已不在（通道回 null）出说明 / 差异。「回滚到这一版」只在
 *   选中那一版的内容已在手时出——看不见内容不能发起回滚。
 * - 回滚：先确认（标题带版本号、正文写明替换范围与清基线）；取消不调通道；确认
 *   → caseRollback(caseId, version, expectedUpdatedAt)，成功 toast、失效版本列表与
 *   用例、onRolledBack 收到返回的行；冲突（CaseStaleConflictError）toast 冲突提示、
 *   不调 onRolledBack、失效；其余失败 toast 操作失败。当前版本与 canRollback=false
 *   不出按钮；在途中按钮看着禁用、再点不开框；关框后焦点回到按钮。回滚成功后新一版
 *   排到最上并标「当前」，并清掉「另选」——选中跟着走到新的当前版本（右栏随即是
 *   这次回滚的改动：上一版 → 这一版，没有回滚按钮；控制器裁定）；浏览时点过一行就
 *   停在那儿；没另选过时选中跟着当前版本走（页面的 currentVersion 变了就选中新的
 *   当前版本）。
 * - 终审修复波（V-01 / V-02 / V-03 / V-06 / V-09 / V-10）：差异面板喂了过不了
 *   schema 的步骤（旧快照里的 {"kind":"branch"}、{"kind":"expect","matcher":"text"}）
 *   渲染得出——描述换成说明、图标问号、「查看 JSON」照出；有数据时后台重取失败
 *   不进出错态；右栏出错时不出回滚按钮、出错框撑满滚动区；「查看 JSON」的展开状态
 *   不串到另一版的同位条目；每格的类型图标有断言。
 * vi.mock 只替 uitest.api 的三个通道；差异经 core 的 diffCaseVersions 真算；真实
 * QueryClient 上 spyOn invalidateQueries 断言失效的键。Radix 交互桩见
 * case-table-test-utils；真实 i18n（zh-CN）据成品文案断言；仓库未装 jest-dom，
 * 断言直读 DOM。
 */
import { useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import type {
  UitestCaseRow,
  UitestCaseVersionDetail,
  UitestCaseVersionRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import { VersionsTab } from "../../src-react/domains/ai/uitest/components/case-detail/versions-tab";
import {
  deferred,
  installRadixStubs,
  removeRadixStubs,
} from "./case-table-test-utils";
import "../../src-react/i18n";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => {
  class CaseStaleConflictError extends Error {}
  return {
    CaseStaleConflictError,
    UitestApi: {
      caseVersions: vi.fn(),
      caseVersionGet: vi.fn(),
      caseRollback: vi.fn(),
    },
  };
});

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import {
  CaseStaleConflictError,
  UitestApi,
} from "../../src-react/domains/ai/uitest/api/uitest.api";

// Radix Dialog 在 jsdom 的交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

// —— 夹具 ——

const CASE_ID = 9;
const EXPECTED_UPDATED_AT = "2026-12-21T10:00:00.000Z";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 夹具时间：相对此刻，相对时间落在确定的档位（向下取整，多减 5 秒防边界） */
const FIVE_MINUTES_AGO = new Date(
  Date.now() - 5 * MINUTE - 5_000,
).toISOString();
const AN_HOUR_AGO = new Date(Date.now() - HOUR - 5_000).toISOString();
const TWO_DAYS_AGO = new Date(Date.now() - 2 * DAY - 5_000).toISOString();

const goto = (url: string): UitestStep => ({ kind: "goto", url });
const click = (name: string): UitestStep => ({
  kind: "act",
  action: "click",
  locators: [{ by: "role", role: "button", name }],
});
const stepsJson = (steps: UitestStep[]) => JSON.stringify(steps);

function versionDetail(
  patch: Partial<UitestCaseVersionDetail> &
    Pick<UitestCaseVersionDetail, "version">,
): UitestCaseVersionDetail {
  return {
    source: "human",
    createdAt: AN_HOUR_AGO,
    name: "登录冒烟",
    baseUrl: null,
    description: null,
    tagsJson: "[]",
    stepsJson: "[]",
    configJson: null,
    ...patch,
  };
}

/**
 * 三个版本的整行。第 2 → 3 版的步骤对照（LCS 配对 a / k / m / d）：
 * same a、removed R1、same k、changed B → B2、same m、added N1、same d
 */
const V1 = versionDetail({
  version: 1,
  createdAt: TWO_DAYS_AGO,
  stepsJson: stepsJson([goto("/login")]),
});
const V2 = versionDetail({
  version: 2,
  name: "旧名称",
  stepsJson: stepsJson([
    goto("/a"),
    click("R1"),
    goto("/k"),
    click("B"),
    goto("/m"),
    goto("/d"),
  ]),
});
const V3 = versionDetail({
  version: 3,
  source: "heal",
  createdAt: FIVE_MINUTES_AGO,
  name: "新名称",
  stepsJson: stepsJson([
    goto("/a"),
    goto("/k"),
    click("B2"),
    goto("/m"),
    click("N1"),
    goto("/d"),
  ]),
});
/** 回滚产生的新版本（整行）：内容等于第 2 版 */
const V4 = versionDetail({
  version: 4,
  source: "rollback",
  createdAt: FIVE_MINUTES_AGO,
  name: "旧名称",
  stepsJson: V2.stepsJson,
});
const DETAILS: Record<number, UitestCaseVersionDetail> = {
  1: V1,
  2: V2,
  3: V3,
  4: V4,
};

/** 缺省的版本列表（最新在前）：第 1 版与「上一版已裁剪」的行 summary 为 null */
const ROWS: UitestCaseVersionRow[] = [
  {
    version: 3,
    source: "heal",
    createdAt: FIVE_MINUTES_AGO,
    summary: {
      stepsAdded: 1,
      stepsRemoved: 1,
      stepsChanged: 1,
      meta: ["name"],
      configKeys: [],
    },
  },
  {
    version: 2,
    source: "human",
    createdAt: AN_HOUR_AGO,
    summary: {
      stepsAdded: 5,
      stepsRemoved: 0,
      stepsChanged: 0,
      meta: [],
      configKeys: [],
    },
  },
  { version: 1, source: "human", createdAt: TWO_DAYS_AGO, summary: null },
];

/** 回滚产生的新一版（列表行；与 V4 整行对应） */
const ROW4: UitestCaseVersionRow = {
  version: 4,
  source: "rollback",
  createdAt: FIVE_MINUTES_AGO,
  summary: {
    stepsAdded: 1,
    stepsRemoved: 1,
    stepsChanged: 1,
    meta: ["name"],
    configKeys: [],
  },
};

function caseRow(patch: Partial<UitestCaseRow> = {}): UitestCaseRow {
  return {
    id: CASE_ID,
    userId: 1,
    workspaceId: 7,
    name: "新名称",
    description: null,
    baseUrl: null,
    stepsJson: V3.stepsJson,
    configJson: null,
    tagsJson: "[]",
    enabled: true,
    storageStateRelPath: null,
    credentialId: null,
    centralId: null,
    createdBySessionId: null,
    createdAt: TWO_DAYS_AGO,
    updatedAt: EXPECTED_UPDATED_AT,
    lastRunAt: null,
    folderId: null,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 4,
    ...patch,
  };
}

// —— 挂载 ——

interface MountOptions {
  currentVersion?: number;
  canRollback?: boolean;
  /** 页面收到 onRolledBack 后把 currentVersion 跟到返回的行（页面的做法） */
  followRolledBack?: boolean;
}

let queryClient: QueryClient;
let invalidateSpy: MockInstance<QueryClient["invalidateQueries"]>;

function Tab({
  caseId,
  currentVersion,
  canRollback,
  onRolledBack,
}: {
  caseId: number;
  currentVersion: number;
  canRollback: boolean;
  onRolledBack: (row: UitestCaseRow) => void;
}) {
  return (
    <VersionsTab
      caseId={caseId}
      currentVersion={currentVersion}
      canRollback={canRollback}
      expectedUpdatedAt={EXPECTED_UPDATED_AT}
      onRolledBack={onRolledBack}
    />
  );
}

/** 挂载：缺省 currentVersion 3、可回滚；返回 onRolledBack 替身 */
function mount(options: MountOptions = {}) {
  const onRolledBack = vi.fn<(row: UitestCaseRow) => void>();
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
  function Follow() {
    const [current, setCurrent] = useState(options.currentVersion ?? 3);
    return (
      <Tab
        caseId={CASE_ID}
        currentVersion={current}
        canRollback={options.canRollback ?? true}
        onRolledBack={(row) => {
          onRolledBack(row);
          if (options.followRolledBack) setCurrent(row.version);
        }}
      />
    );
  }
  const view = render(
    <QueryClientProvider client={queryClient}>
      <Follow />
    </QueryClientProvider>,
  );
  return { ...view, onRolledBack };
}

beforeEach(() => {
  vi.mocked(UitestApi.caseVersions).mockReset().mockResolvedValue(ROWS);
  vi.mocked(UitestApi.caseVersionGet)
    .mockReset()
    .mockImplementation(async (_caseId, version) => DETAILS[version] ?? null);
  vi.mocked(UitestApi.caseRollback).mockReset().mockResolvedValue(caseRow());
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

afterEach(() => {
  cleanup();
  invalidateSpy.mockRestore();
});

// —— 查询助手 ——

/** 版本列表各行的 testid，按显示次序（不含行内的 version-row-summary） */
const rowIds = () =>
  screen
    .getAllByTestId(/^version-row-\d+$/)
    .map((node) => node.getAttribute("data-testid"));

const rollbackButton = () =>
  screen.getByTestId("versions-rollback") as HTMLButtonElement;

/** 失效过的键前缀 */
const invalidatedKeys = () =>
  invalidateSpy.mock.calls.map(([filters]) => filters?.queryKey);

// —— 四态 ——

describe("VersionsTab 四态（DR47）", () => {
  it("读取中：versions-loading「正在读取版本历史…」；没有列表、没有差异面板", async () => {
    let resolve!: (rows: UitestCaseVersionRow[]) => void;
    vi.mocked(UitestApi.caseVersions).mockReturnValue(
      new Promise<UitestCaseVersionRow[]>((res) => {
        resolve = res;
      }),
    );
    mount();
    expect(screen.getByTestId("versions-loading").textContent).toContain(
      "正在读取版本历史…",
    );
    expect(screen.queryByTestId(/^version-row-/)).toBeNull();
    expect(screen.queryByTestId("versions-diff")).toBeNull();
    await act(async () => {
      resolve(ROWS);
    });
    expect(await screen.findByTestId("version-row-3")).toBeTruthy();
    expect(screen.queryByTestId("versions-loading")).toBeNull();
  });

  it("读取失败：versions-error「版本历史读取失败」带原因；「重试」重拉 caseVersions，成功后进就绪态", async () => {
    vi.mocked(UitestApi.caseVersions).mockRejectedValue(
      new Error("数据库已关闭"),
    );
    mount();
    const error = await screen.findByTestId("versions-error");
    expect(error.textContent).toContain("版本历史读取失败");
    expect(error.textContent).toContain("数据库已关闭");
    // 列表的出错框按 flex-1 撑开，不用右栏那套 h-full（终审修复波 V-06）
    expect(error.className).toContain("flex-1");
    expect(error.className).not.toContain("h-full");
    expect(screen.getByTestId("versions-retry").textContent).toBe("重试");
    expect(UitestApi.caseVersions).toHaveBeenCalledTimes(1);
    vi.mocked(UitestApi.caseVersions).mockResolvedValue(ROWS);
    fireEvent.click(screen.getByTestId("versions-retry"));
    expect(await screen.findByTestId("version-row-3")).toBeTruthy();
    expect(screen.queryByTestId("versions-error")).toBeNull();
    expect(UitestApi.caseVersions).toHaveBeenCalledTimes(2);
  });

  it("没有版本行：versions-empty「还没有版本历史」；不出差异面板、不出回滚", async () => {
    vi.mocked(UitestApi.caseVersions).mockResolvedValue([]);
    mount({ currentVersion: 0 });
    const empty = await screen.findByTestId("versions-empty");
    expect(empty.textContent).toContain("还没有版本历史");
    expect(screen.queryByTestId("versions-diff")).toBeNull();
    expect(screen.queryByTestId("versions-rollback")).toBeNull();
    expect(UitestApi.caseVersionGet).not.toHaveBeenCalled();
  });
});

// —— 列表 ——

describe("VersionsTab 列表（DR47）", () => {
  it("倒序 3、2、1；第一行标「当前」、来源徽标「AI 修复」、摘要、相对时间；summary 为 null 的行显示「—」；只有当前版本带「当前」", async () => {
    mount();
    await screen.findByTestId("version-row-3");
    expect(rowIds()).toEqual([
      "version-row-3",
      "version-row-2",
      "version-row-1",
    ]);
    const current = screen.getByTestId("version-row-3");
    expect(current.textContent).toContain("第 3 版");
    expect(within(current).getByTestId("version-current-3").textContent).toBe(
      "当前",
    );
    expect(current.textContent).toContain("AI 修复");
    expect(current.textContent).toContain(
      "新增 1 步，删除 1 步，修改 1 步，改了名称",
    );
    expect(current.textContent).toContain("5 分钟前");
    expect(screen.getAllByTestId(/^version-current-/)).toHaveLength(1);
    const second = screen.getByTestId("version-row-2");
    expect(second.textContent).toContain("你");
    expect(second.textContent).toContain("新增 5 步");
    expect(second.textContent).toContain("1 小时前");
    const first = screen.getByTestId("version-row-1");
    expect(first.textContent).toContain("2 天前");
    expect(within(first).getByTestId("version-row-summary").textContent).toBe(
      "—",
    );
  });

  it("点某一行选中它（aria-current）；默认选中的是当前版本（B3-20）", async () => {
    mount();
    await screen.findByTestId("version-row-3");
    expect(
      screen.getByTestId("version-row-3").getAttribute("aria-current"),
    ).toBe("true");
    expect(
      (await screen.findByTestId("versions-this-heading")).textContent,
    ).toBe("这一版（第 3 版）");
    fireEvent.click(screen.getByTestId("version-row-2"));
    expect(
      screen.getByTestId("version-row-2").getAttribute("aria-current"),
    ).toBe("true");
    expect(
      screen.getByTestId("version-row-3").getAttribute("aria-current"),
    ).toBeNull();
    expect(
      (await screen.findByTestId("versions-this-heading")).textContent,
    ).toBe("这一版（第 2 版）");
    // 两个版本各取一次（第 3 版、它的上一版第 2 版；点第 2 版后第 2、1 版已在缓存里不再取）
    expect(UitestApi.caseVersionGet).toHaveBeenCalledWith(CASE_ID, 3);
    expect(UitestApi.caseVersionGet).toHaveBeenCalledWith(CASE_ID, 2);
    expect(UitestApi.caseVersionGet).toHaveBeenCalledWith(CASE_ID, 1);
  });
});

// —— 差异面板 ——

describe("VersionsTab 默认选中当前版本（B3-20）与差异面板（DR47、DR63）", () => {
  it("右边是「上一版（第 2 版）→ 这一版（第 3 版）」；信息变化一行「名称：旧名称 → 新名称」；步骤条目按显示次序：删除的在左（红底）、修改的两边都在、新增的在右（绿底）、没变的灰", async () => {
    mount();
    await screen.findByTestId("version-row-3");
    const pane = await screen.findByTestId("versions-diff");
    expect(within(pane).getByTestId("versions-prev-heading").textContent).toBe(
      "上一版（第 2 版）",
    );
    expect(within(pane).getByTestId("versions-this-heading").textContent).toBe(
      "这一版（第 3 版）",
    );
    // 信息变化
    expect(
      within(pane)
        .getAllByTestId("version-meta-row")
        .map((row) => row.textContent),
    ).toEqual(["名称：旧名称 → 新名称"]);
    // 步骤变化：same a、removed R1、same k、changed B→B2、same m、added N1、same d
    const entries = within(pane).getAllByTestId("version-step-entry");
    expect(entries.map((entry) => entry.getAttribute("data-op"))).toEqual([
      "same",
      "removed",
      "same",
      "changed",
      "same",
      "added",
      "same",
    ]);
    const removed = entries[1]!;
    const removedCells = within(removed).getAllByTestId("version-step-cell");
    expect(removedCells.map((cell) => cell.getAttribute("data-side"))).toEqual([
      "before",
    ]);
    expect(removedCells[0]!.textContent).toContain("点击「R1」");
    expect(removedCells[0]!.className).toContain("destructive");
    const changed = entries[3]!;
    expect(
      within(changed)
        .getAllByTestId("version-step-cell")
        .map((cell) => cell.textContent),
    ).toEqual([
      expect.stringContaining("点击「B」"),
      expect.stringContaining("点击「B2」"),
    ]);
    const added = entries[5]!;
    const addedCells = within(added).getAllByTestId("version-step-cell");
    expect(addedCells.map((cell) => cell.getAttribute("data-side"))).toEqual([
      "after",
    ]);
    expect(addedCells[0]!.textContent).toContain("点击「N1」");
    expect(addedCells[0]!.className).toContain("emerald");
    // 没变的条目：两格都在，序号对得上（第 4 条是第 4 步 m）
    const same = entries[4]!;
    const sameCells = within(same).getAllByTestId("version-step-cell");
    expect(sameCells.map((cell) => cell.getAttribute("data-side"))).toEqual([
      "before",
      "after",
    ]);
    expect(
      within(sameCells[0]!).getByTestId("version-step-number").textContent,
    ).toBe("5");
    expect(sameCells[0]!.className).not.toMatch(/emerald|destructive|amber/);
    // 当前版本没有回滚
    expect(screen.queryByTestId("versions-rollback")).toBeNull();
  });

  it("每格有类型图标、类型徽标、一句话描述与序号；「查看 JSON」展开这一步的 JSON", async () => {
    mount();
    await screen.findByTestId("version-row-3");
    const pane = await screen.findByTestId("versions-diff");
    const cell = within(pane).getAllByTestId("version-step-cell")[0]!;
    // 类型图标（终审修复波 V-10 补断言）：这一格是 goto，图标是地球
    expect(cell.querySelector("svg")?.getAttribute("class")).toContain("globe");
    expect(within(cell).getByTestId("version-step-number").textContent).toBe(
      "1",
    );
    expect(within(cell).getByTestId("version-step-kind").textContent).toBe(
      "打开",
    );
    expect(within(cell).getByTestId("version-step-desc").textContent).toBe(
      "打开 /a",
    );
    const toggle = within(cell).getByRole("button", { name: "查看 JSON" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("version-step-json")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("version-step-json").textContent).toBe(
      JSON.stringify({ kind: "goto", url: "/a" }, null, 2),
    );
    fireEvent.click(toggle);
    expect(screen.queryByTestId("version-step-json")).toBeNull();
  });

  /** 第 2 → 3 版的步骤对照里夹一个过不了 schema 的对象（终审修复波 V-01）：
   *  prevBad 在上一版第 2 步、nextBad 在这一版第 2 步——同位的 changed 条目；
   *  返回这一条的两个格子 [上一版, 这一版] */
  async function mountWithBadStep(prevBad: unknown, nextBad: unknown) {
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) =>
        version === 2
          ? versionDetail({
              version: 2,
              name: "旧名称",
              stepsJson: JSON.stringify([goto("/a"), prevBad, goto("/k")]),
            })
          : version === 3
            ? versionDetail({
                version: 3,
                name: "新名称",
                stepsJson: JSON.stringify([goto("/a"), nextBad, goto("/k")]),
              })
            : (DETAILS[version] ?? null),
    );
    mount();
    await screen.findByTestId("version-row-3");
    const pane = await screen.findByTestId("versions-diff");
    const entries = within(pane).getAllByTestId("version-step-entry");
    expect(entries.map((entry) => entry.getAttribute("data-op"))).toEqual([
      "same",
      "changed",
      "same",
    ]);
    return within(entries[1]!).getAllByTestId("version-step-cell");
  }

  it('过不了 schema 的步骤（旧快照里的 {kind:"branch"}，缺 condition）：格子渲染得出——描述换成一句说明、图标是问号、「查看 JSON」照出且能看原文（终审修复波 V-01）', async () => {
    const [before, after] = await mountWithBadStep(
      { kind: "branch" },
      goto("/x"),
    );
    expect(within(before!).getByTestId("version-step-desc").textContent).toBe(
      "无法识别这一步，展开 JSON 查看",
    );
    expect(before!.querySelector("svg")?.getAttribute("class")).toContain(
      "circle",
    );
    fireEvent.click(within(before!).getByRole("button", { name: "查看 JSON" }));
    expect(within(before!).getByTestId("version-step-json").textContent).toBe(
      JSON.stringify({ kind: "branch" }, null, 2),
    );
    // 同一条的另一格是过得了 schema 的步，照常一句话描述、地球图标
    expect(within(after!).getByTestId("version-step-desc").textContent).toBe(
      "打开 /x",
    );
    expect(after!.querySelector("svg")?.getAttribute("class")).toContain(
      "globe",
    );
  });

  it('过不了 schema 的步骤（{kind:"expect","matcher":"text"}，缺 args）：同样渲染得出、出说明（终审修复波 V-01）', async () => {
    const [, after] = await mountWithBadStep(goto("/x"), {
      kind: "expect",
      matcher: "text",
    });
    expect(within(after!).getByTestId("version-step-desc").textContent).toBe(
      "无法识别这一步，展开 JSON 查看",
    );
    expect(after!.querySelector("svg")?.getAttribute("class")).toContain(
      "circle",
    );
    expect(
      within(after!).getByRole("button", { name: "查看 JSON" }),
    ).toBeTruthy();
  });

  it('kind 是原型上的名字（"toString"）：图标退到问号，不把 Object.prototype.toString 当组件渲染（终审修复波 V-01）', async () => {
    const [before] = await mountWithBadStep({ kind: "toString" }, goto("/x"));
    expect(before!.querySelector("svg")?.getAttribute("class")).toContain(
      "circle",
    );
    expect(before!.textContent).not.toContain("[object");
    expect(within(before!).queryByTestId("version-step-kind")).toBeNull();
  });

  it("「查看 JSON」的展开状态不串到另一版（终审修复波 V-09）：三版都在缓存里后，在第 3 版展开了第一条的 JSON、切到第 2 版——同位的条目是另一步，不再展开", async () => {
    mount();
    await screen.findByTestId("versions-diff");
    // 先来回一趟把第 1、2、3 版都取进缓存：之后切换不再经过取数中（面板不卸载）
    fireEvent.click(screen.getByTestId("version-row-2"));
    await waitFor(() =>
      expect(screen.getByTestId("versions-this-heading").textContent).toBe(
        "这一版（第 2 版）",
      ),
    );
    await screen.findByTestId("versions-prev-heading");
    fireEvent.click(screen.getByTestId("version-row-3"));
    await waitFor(() =>
      expect(screen.getByTestId("versions-this-heading").textContent).toBe(
        "这一版（第 3 版）",
      ),
    );
    const first = screen.getAllByTestId("version-step-entry")[0]!;
    expect(first.getAttribute("data-op")).toBe("same");
    fireEvent.click(
      within(first).getAllByRole("button", { name: "查看 JSON" })[0]!,
    );
    expect(screen.getByTestId("version-step-json").textContent).toContain(
      '"/a"',
    );
    // 第 1 → 2 版没有对得上的步：同位的第 0 条是 changed（/login → /a）——不是刚展开的那一条
    fireEvent.click(screen.getByTestId("version-row-2"));
    await waitFor(() =>
      expect(screen.getByTestId("versions-this-heading").textContent).toBe(
        "这一版（第 2 版）",
      ),
    );
    expect(screen.queryByTestId("versions-diff-loading")).toBeNull();
    expect(
      screen.getAllByTestId("version-step-entry")[0]!.getAttribute("data-op"),
    ).toBe("changed");
    expect(screen.queryByTestId("version-step-json")).toBeNull();
  });

  it("复合 key 相同的两版（都是 changed:1:1）切过去也不带展开态（复审补修 S-4）：差异面板按选中的版本号重挂", async () => {
    // 三版的中间那一步各不同：1 → 2、2 → 3 的对照都是 same / changed:1:1 / same
    const middle: Record<number, UitestStep> = {
      1: goto("/x"),
      2: goto("/y"),
      3: goto("/z"),
    };
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_c, version) =>
        versionDetail({
          version,
          stepsJson: stepsJson([goto("/a"), middle[version]!, goto("/k")]),
        }),
    );
    mount();
    const headingIs = (text: string) =>
      waitFor(() =>
        expect(screen.getByTestId("versions-this-heading").textContent).toBe(
          text,
        ),
      );
    await screen.findByTestId("versions-diff");
    // 来回一趟把三版都取进缓存（之后切换不经过取数中、面板不卸载）
    fireEvent.click(screen.getByTestId("version-row-2"));
    await headingIs("这一版（第 2 版）");
    await screen.findByTestId("versions-prev-heading");
    fireEvent.click(screen.getByTestId("version-row-3"));
    await headingIs("这一版（第 3 版）");
    const entries = () => screen.getAllByTestId("version-step-entry");
    expect(entries()[1]!.getAttribute("data-op")).toBe("changed");
    const cells = within(entries()[1]!).getAllByTestId("version-step-cell");
    fireEvent.click(
      within(cells[1]!).getByRole("button", { name: "查看 JSON" }),
    );
    expect(screen.getByTestId("version-step-json").textContent).toContain("/z");
    // 切到第 2 版：第 1 → 2 版同位也是 changed:1:1（/x → /y）——另一版，不带展开态
    fireEvent.click(screen.getByTestId("version-row-2"));
    await headingIs("这一版（第 2 版）");
    expect(screen.queryByTestId("versions-diff-loading")).toBeNull();
    expect(entries()[1]!.getAttribute("data-op")).toBe("changed");
    expect(screen.queryByTestId("version-step-json")).toBeNull();
  });

  it("标签与配置变了：标签按数组比、显示成逗号分隔；配置键一行显示两边的 JSON 值；描述从无到有显示「— → …」", async () => {
    const sameSteps = stepsJson([goto("/a"), click("B")]);
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) =>
        ({
          2: versionDetail({
            version: 2,
            description: null,
            tagsJson: JSON.stringify(["冒烟", "P1"]),
            stepsJson: sameSteps,
            configJson: JSON.stringify({ retryCount: 1, viewport: "A" }),
          }),
          3: versionDetail({
            version: 3,
            description: "说明",
            tagsJson: JSON.stringify(["冒烟", "P2"]),
            stepsJson: sameSteps,
            configJson: JSON.stringify({ retryCount: 2, viewport: "A" }),
          }),
        })[version] ?? null,
    );
    mount();
    await screen.findByTestId("version-row-3");
    const pane = await screen.findByTestId("versions-diff");
    expect(
      within(pane)
        .getAllByTestId("version-meta-row")
        .map((row) => row.textContent),
    ).toEqual([
      "描述：— → 说明",
      "标签：冒烟, P1 → 冒烟, P2",
      "配置 retryCount：1 → 2",
    ]);
    // 步骤没变：条目全是 same
    expect(
      within(pane)
        .getAllByTestId("version-step-entry")
        .map((entry) => entry.getAttribute("data-op")),
    ).toEqual(["same", "same"]);
  });

  it("选中的版本没有可对照的上一版：第 1 版（只有一版）→「这是第一个版本」；没有回滚（它是当前版本）", async () => {
    vi.mocked(UitestApi.caseVersions).mockResolvedValue([ROWS[2]!]);
    mount({ currentVersion: 1 });
    await screen.findByTestId("version-row-1");
    expect((await screen.findByTestId("versions-notice")).textContent).toBe(
      "这是第一个版本",
    );
    expect(screen.queryByTestId("versions-prev-heading")).toBeNull();
    expect(screen.queryByTestId("versions-rollback")).toBeNull();
    expect(UitestApi.caseVersionGet).toHaveBeenCalledTimes(1);
    expect(UitestApi.caseVersionGet).toHaveBeenCalledWith(CASE_ID, 1);
  });

  it("上一版已被裁剪：选中它 →「更早的版本已清理，无法对照」；不取不在列表里的那一版；仍可回滚到它", async () => {
    vi.mocked(UitestApi.caseVersions).mockResolvedValue([
      ROWS[0]!,
      { ...ROWS[1]!, summary: null },
    ]);
    mount();
    await screen.findByTestId("version-row-3");
    // 第 3 版的上一版（第 2 版）在列表里：正常对照
    expect(await screen.findByTestId("versions-prev-heading")).toBeTruthy();
    fireEvent.click(screen.getByTestId("version-row-2"));
    expect(screen.getByTestId("versions-notice").textContent).toBe(
      "更早的版本已清理，无法对照",
    );
    expect(screen.queryByTestId("versions-prev-heading")).toBeNull();
    expect(screen.getByTestId("versions-rollback")).toBeTruthy();
    expect(UitestApi.caseVersionGet).not.toHaveBeenCalledWith(CASE_ID, 1);
  });

  it("有一版的步骤解析不了：右栏说明无法逐条对照；「信息变化」照常显示", async () => {
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) =>
        version === 2
          ? versionDetail({ version: 2, name: "旧名称", stepsJson: "{bad" })
          : (DETAILS[version] ?? null),
    );
    mount();
    await screen.findByTestId("version-row-3");
    const pane = await screen.findByTestId("versions-diff");
    expect(within(pane).getByTestId("versions-notice").textContent).toBe(
      "有一版的步骤无法解析，无法逐条对照",
    );
    expect(
      within(pane)
        .getAllByTestId("version-meta-row")
        .map((row) => row.textContent),
    ).toEqual(["名称：旧名称 → 新名称"]);
    expect(within(pane).queryByTestId("version-step-entry")).toBeNull();
  });

  it("元信息与配置都没变：「信息变化」下出「没有变化」；两版都没有步骤时「步骤变化」也出「没有变化」", async () => {
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) => versionDetail({ version }),
    );
    mount();
    await screen.findByTestId("version-row-3");
    const pane = await screen.findByTestId("versions-diff");
    expect(within(pane).queryByTestId("version-meta-row")).toBeNull();
    expect(within(pane).getByTestId("versions-meta").textContent).toBe(
      "没有变化",
    );
    expect(within(pane).queryByTestId("version-step-entry")).toBeNull();
    expect(within(pane).getByTestId("versions-steps").textContent).toBe(
      "没有变化",
    );
  });
});

// —— 回滚 ——

describe("VersionsTab 回滚（DR47、B3-11）", () => {
  /** 另选第 2 版，等「回滚到这一版」出来（按钮只在选中那一版的内容已在手时才出） */
  async function selectSecond() {
    await screen.findByTestId("version-row-3");
    fireEvent.click(screen.getByTestId("version-row-2"));
    return (await screen.findByTestId(
      "versions-rollback",
    )) as HTMLButtonElement;
  }

  it("点「回滚到这一版」→ 确认框标题「回滚到第 2 版？」、正文写明替换范围与清基线；「取消」不调通道，焦点回到按钮", async () => {
    mount();
    const button = await selectSecond();
    expect(button.textContent).toBe("回滚到这一版");
    act(() => {
      button.focus();
    });
    fireEvent.click(button);
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("回滚到第 2 版？")).toBeTruthy();
    const body = within(dialog).getByText(/会被第 2 版的内容替换/).textContent!;
    expect(body).toContain("并留下一个新版本");
    expect(body).toContain("登录态凭据、启用状态、目录、优先级不变");
    expect(body).toContain("视觉断言已有的基线会被清掉");
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(UitestApi.caseRollback).not.toHaveBeenCalled();
    await waitFor(() => expect(document.activeElement).toBe(button));
  });

  it("确认「回滚」→ caseRollback(9, 2, expectedUpdatedAt)；成功 toast、失效版本列表与用例；onRolledBack 收到返回的行", async () => {
    const rolled = caseRow({
      version: 4,
      updatedAt: "2026-12-21T11:00:00.000Z",
    });
    vi.mocked(UitestApi.caseRollback).mockResolvedValue(rolled);
    const { onRolledBack } = mount();
    fireEvent.click(await selectSecond());
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "回滚",
      }),
    );
    await waitFor(() => expect(onRolledBack).toHaveBeenCalledWith(rolled));
    expect(UitestApi.caseRollback).toHaveBeenCalledTimes(1);
    expect(UitestApi.caseRollback).toHaveBeenCalledWith(
      CASE_ID,
      2,
      EXPECTED_UPDATED_AT,
    );
    expect(toast.success).toHaveBeenCalledWith("已回滚到第 2 版");
    expect(toast.error).not.toHaveBeenCalled();
    expect(invalidatedKeys()).toEqual(
      expect.arrayContaining([
        ["uitest", "versions"],
        ["uitest", "cases"],
      ]),
    );
    await waitFor(() =>
      expect(UitestApi.caseVersions).toHaveBeenCalledTimes(2),
    );
  });

  it("回滚后列表多了新一版（来源 rollback）并标「当前」，旧「当前」标记消失；清掉另选——选中跟着走到新的当前版本，右栏随即显示这次回滚改了什么（上一版（第 3 版）→ 这一版（第 4 版）），没有回滚按钮（控制器裁定）", async () => {
    const rolled = caseRow({ version: 4 });
    vi.mocked(UitestApi.caseRollback).mockResolvedValue(rolled);
    vi.mocked(UitestApi.caseVersions).mockResolvedValueOnce(ROWS);
    vi.mocked(UitestApi.caseVersions).mockResolvedValue([ROW4, ...ROWS]);
    mount({ followRolledBack: true });
    fireEvent.click(await selectSecond());
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "回滚",
      }),
    );
    await screen.findByTestId("version-row-4");
    expect(rowIds()).toEqual([
      "version-row-4",
      "version-row-3",
      "version-row-2",
      "version-row-1",
    ]);
    expect(
      within(screen.getByTestId("version-row-4")).getByTestId(
        "version-current-4",
      ).textContent,
    ).toBe("当前");
    expect(
      within(screen.getByTestId("version-row-4")).getByTestId(
        "version-source-4",
      ).textContent,
    ).toBe("回滚");
    expect(screen.queryByTestId("version-current-3")).toBeNull();
    // 回滚成功清掉了「另选」：选中跟着当前版本走到第 4 版（页面在 onRolledBack 里
    // 把 currentVersion 跟到返回的行）——右栏是「上一版（第 3 版）→ 这一版（第 4 版）」，
    // 左边回滚前的内容、右边恢复出来的内容
    await waitFor(() =>
      expect(
        screen.getByTestId("version-row-4").getAttribute("aria-current"),
      ).toBe("true"),
    );
    expect(
      screen.getByTestId("version-row-2").getAttribute("aria-current"),
    ).toBeNull();
    expect(screen.getByTestId("versions-this-heading").textContent).toBe(
      "这一版（第 4 版）",
    );
    expect(screen.getByTestId("versions-prev-heading").textContent).toBe(
      "上一版（第 3 版）",
    );
    expect(
      within(screen.getByTestId("versions-diff"))
        .getAllByTestId("version-meta-row")
        .map((row) => row.textContent),
    ).toEqual(["名称：新名称 → 旧名称"]);
    // 第 4 版是当前版本：没有回滚按钮
    await waitFor(() =>
      expect(screen.queryByTestId("versions-rollback")).toBeNull(),
    );
  });

  /** 列表在别处保存后多出第 4 版的替身；返回点「别处保存」的函数（页面把 currentVersion
   *  跟到 4 并失效版本列表） */
  async function mountStepping() {
    vi.mocked(UitestApi.caseVersions).mockResolvedValueOnce(ROWS);
    vi.mocked(UitestApi.caseVersions).mockResolvedValue([
      {
        version: 4,
        source: "human",
        createdAt: FIVE_MINUTES_AGO,
        summary: {
          stepsAdded: 0,
          stepsRemoved: 0,
          stepsChanged: 0,
          meta: [],
          configKeys: [],
        },
      },
      ...ROWS,
    ]);
    const onRolledBack = vi.fn<(row: UitestCaseRow) => void>();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    function Stepping() {
      const [current, setCurrent] = useState(3);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setCurrent(4);
              void queryClient.invalidateQueries({
                queryKey: ["uitest", "versions"],
              });
            }}
          >
            别处保存
          </button>
          <Tab
            caseId={CASE_ID}
            currentVersion={current}
            canRollback
            onRolledBack={onRolledBack}
          />
        </>
      );
    }
    render(
      <QueryClientProvider client={queryClient}>
        <Stepping />
      </QueryClientProvider>,
    );
    expect(
      (await screen.findByTestId("versions-this-heading")).textContent,
    ).toBe("这一版（第 3 版）");
    return async () => {
      fireEvent.click(screen.getByRole("button", { name: "别处保存" }));
      await screen.findByTestId("version-row-4");
    };
  }

  it("没另选过版本时选中跟着当前版本走：页面的 currentVersion 变了（别处保存产生新一版）→ 新的当前版本被选中", async () => {
    const saveElsewhere = await mountStepping();
    await saveElsewhere();
    expect(
      screen.getByTestId("version-row-4").getAttribute("aria-current"),
    ).toBe("true");
    expect(screen.getByTestId("versions-this-heading").textContent).toBe(
      "这一版（第 4 版）",
    );
    expect(screen.queryByTestId("versions-rollback")).toBeNull();
  });

  it("另选某一行后浏览时停在那儿：点第 2 版后别处保存多了一版、currentVersion 跟着变，选中的仍是第 2 版（钉住规则只对回滚成功让路）", async () => {
    const saveElsewhere = await mountStepping();
    fireEvent.click(screen.getByTestId("version-row-2"));
    expect(
      (await screen.findByTestId("versions-this-heading")).textContent,
    ).toBe("这一版（第 2 版）");
    await saveElsewhere();
    expect(
      screen.getByTestId("version-row-2").getAttribute("aria-current"),
    ).toBe("true");
    expect(screen.getByTestId("versions-this-heading").textContent).toBe(
      "这一版（第 2 版）",
    );
    // 新的当前版本在列表最上面标「当前」，但没被选中
    expect(
      within(screen.getByTestId("version-row-4")).getByTestId(
        "version-current-4",
      ).textContent,
    ).toBe("当前");
    expect(
      screen.getByTestId("version-row-4").getAttribute("aria-current"),
    ).toBeNull();
    // 第 2 版不是当前版本：回滚按钮照出
    expect(screen.getByTestId("versions-rollback")).toBeTruthy();
  });

  it("冲突：caseRollback 抛 CaseStaleConflictError → toast 冲突提示；onRolledBack 没被调；版本列表与用例被失效", async () => {
    vi.mocked(UitestApi.caseRollback).mockRejectedValue(
      new CaseStaleConflictError("stale"),
    );
    const { onRolledBack } = mount();
    fireEvent.click(await selectSecond());
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "回滚",
      }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "用例已被其他窗口或 AI 更新，请刷新后重试",
      ),
    );
    expect(onRolledBack).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(invalidatedKeys()).toEqual(
      expect.arrayContaining([
        ["uitest", "versions"],
        ["uitest", "cases"],
      ]),
    );
  });

  it("其余失败：toast「操作失败：原因」；onRolledBack 没被调、不失效、按钮恢复可用", async () => {
    vi.mocked(UitestApi.caseRollback).mockRejectedValue(
      new Error("版本不存在或已被清理"),
    );
    const { onRolledBack } = mount();
    fireEvent.click(await selectSecond());
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "回滚",
      }),
    );
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "操作失败：版本不存在或已被清理",
      ),
    );
    expect(onRolledBack).not.toHaveBeenCalled();
    expect(invalidateSpy).not.toHaveBeenCalled();
    // 失败后按钮恢复可用：空闲时 aria-disabled / aria-busy 整个属性不出（不是
    // "false"）
    expect(rollbackButton().getAttribute("aria-disabled")).toBeNull();
    expect(rollbackButton().getAttribute("aria-busy")).toBeNull();
  });

  it("在途防重：回滚在途时按钮看着禁用（aria-disabled），再点不开确认框、不发第二个请求", async () => {
    let resolve!: (row: UitestCaseRow) => void;
    vi.mocked(UitestApi.caseRollback).mockReturnValue(
      new Promise<UitestCaseRow>((res) => {
        resolve = res;
      }),
    );
    const { onRolledBack } = mount();
    fireEvent.click(await selectSecond());
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "回滚",
      }),
    );
    await waitFor(() =>
      expect(UitestApi.caseRollback).toHaveBeenCalledTimes(1),
    );
    const button = rollbackButton();
    expect(button.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(button);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onRolledBack).not.toHaveBeenCalled();
    await act(async () => {
      resolve(caseRow({ version: 4 }));
    });
    await waitFor(() => expect(onRolledBack).toHaveBeenCalledTimes(1));
    // 成功后清掉「另选」、选中跟着当前版本走（这个挂载的页面没有把 currentVersion
    // 跟到新一版，仍是第 3 版）：当前版本没有回滚按钮，按钮连同在途标记一起消失
    await waitFor(() =>
      expect(screen.queryByTestId("versions-rollback")).toBeNull(),
    );
    expect(UitestApi.caseRollback).toHaveBeenCalledTimes(1);
  });

  it("canRollback: false → 选中旧版本也没有回滚按钮", async () => {
    mount({ canRollback: false });
    await screen.findByTestId("version-row-3");
    fireEvent.click(screen.getByTestId("version-row-2"));
    expect(
      (await screen.findByTestId("versions-this-heading")).textContent,
    ).toBe("这一版（第 2 版）");
    expect(screen.queryByTestId("versions-rollback")).toBeNull();
  });
});

// —— 右栏差异区的四态（评审修复轮 1）——

describe("VersionsTab 右栏差异区的四态：取数中 / 取数失败 / 这一版已不在 / 差异", () => {
  it("两个版本的详情取数中：列表到手后右栏是 versions-diff-loading（转圈），不是空白；两个都到了才换差异", async () => {
    const third = deferred<UitestCaseVersionDetail | null>();
    const second = deferred<UitestCaseVersionDetail | null>();
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) =>
        version === 3 ? third.promise : second.promise,
    );
    mount();
    await screen.findByTestId("version-row-3");
    expect(screen.getByTestId("versions-diff-loading").textContent).toContain(
      "正在读取版本历史…",
    );
    expect(screen.queryByTestId("versions-diff")).toBeNull();
    // 这一版先到、上一版还挂着：仍是读取态
    await act(async () => {
      third.resolve(V3);
    });
    expect(screen.getByTestId("versions-diff-loading")).toBeTruthy();
    expect(screen.queryByTestId("versions-diff")).toBeNull();
    await act(async () => {
      second.resolve(V2);
    });
    expect(await screen.findByTestId("versions-diff")).toBeTruthy();
    expect(screen.queryByTestId("versions-diff-loading")).toBeNull();
  });

  it("这一版的详情读取失败：右栏出错文案 + 重试；另选旧版本后也不出「回滚到这一版」（看不见内容不能发起回滚）；重试成功后恢复并出回滚", async () => {
    vi.mocked(UitestApi.caseVersionGet).mockRejectedValue(
      new Error("数据库已关闭"),
    );
    mount();
    const error = await screen.findByTestId("versions-diff-error");
    expect(error.textContent).toContain("版本历史读取失败");
    expect(error.textContent).toContain("数据库已关闭");
    expect(screen.queryByTestId("versions-diff")).toBeNull();
    expect(screen.queryByTestId("versions-notice")).toBeNull();
    expect(screen.getByTestId("versions-diff-retry").textContent).toBe("重试");
    expect(UitestApi.caseVersionGet).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByTestId("version-row-2"));
    // 另选的第 2 版先取数中（转圈）、随后被拒：两段里都不出「回滚到这一版」
    expect(screen.queryByTestId("versions-rollback")).toBeNull();
    expect(await screen.findByTestId("versions-diff-error")).toBeTruthy();
    expect(screen.queryByTestId("versions-rollback")).toBeNull();
    // 重试：失败的那两个查询（这一版第 2 版、它的上一版第 1 版）重拉，到手后差异出来、回滚按钮跟着出
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) => DETAILS[version] ?? null,
    );
    const callsBefore = vi.mocked(UitestApi.caseVersionGet).mock.calls.length;
    fireEvent.click(screen.getByTestId("versions-diff-retry"));
    expect(
      (await screen.findByTestId("versions-this-heading")).textContent,
    ).toBe("这一版（第 2 版）");
    expect(screen.getByTestId("versions-rollback")).toBeTruthy();
    expect(screen.queryByTestId("versions-diff-error")).toBeNull();
    expect(
      vi.mocked(UitestApi.caseVersionGet).mock.calls.length - callsBefore,
    ).toBe(2);
  });

  it("上一版的详情读取失败：说「读取失败」并给重试，不说成「更早的版本已清理」；重试成功后正常对照", async () => {
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) => {
        if (version === 2) throw new Error("数据库已关闭");
        return DETAILS[version] ?? null;
      },
    );
    mount();
    const error = await screen.findByTestId("versions-diff-error");
    expect(error.textContent).toContain("数据库已关闭");
    expect(screen.queryByTestId("versions-notice")).toBeNull();
    expect(screen.queryByTestId("versions-diff")).toBeNull();
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) => DETAILS[version] ?? null,
    );
    const callsBefore = vi.mocked(UitestApi.caseVersionGet).mock.calls.length;
    fireEvent.click(screen.getByTestId("versions-diff-retry"));
    expect(
      (await screen.findByTestId("versions-prev-heading")).textContent,
    ).toBe("上一版（第 2 版）");
    expect(screen.queryByTestId("versions-diff-error")).toBeNull();
    // 只重拉失败的那一个查询（第 2 版）；第 3 版在缓存里好好的（终审修复波 V-02 补断言）
    expect(
      vi.mocked(UitestApi.caseVersionGet).mock.calls.length - callsBefore,
    ).toBe(1);
    expect(UitestApi.caseVersionGet).toHaveBeenLastCalledWith(CASE_ID, 2);
  });

  it("有数据时后台重取失败不进出错态（终审修复波 V-02）：两个详情查询重取都被拒，手里的数据还在——差异照旧显示、不出错框", async () => {
    mount();
    expect(await screen.findByTestId("versions-diff")).toBeTruthy();
    vi.mocked(UitestApi.caseVersionGet).mockRejectedValue(
      new Error("数据库已关闭"),
    );
    // 失效这一版与上一版两个详情键（caseVersionKey 的前缀 ["uitest","version",caseId]）
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "version", CASE_ID],
      });
    });
    expect(UitestApi.caseVersionGet).toHaveBeenCalledTimes(4);
    // 两个查询都已是 error 态、数据还在（React Query 对重取失败保留手里的数据）
    const states = queryClient
      .getQueryCache()
      .getAll()
      .filter((query) => query.queryKey[1] === "version")
      .map((query) => query.state);
    expect(states).toHaveLength(2);
    for (const state of states) {
      expect(state.status).toBe("error");
      expect(state.data).toBeDefined();
    }
    // React Query 的订阅通知经 setTimeout(0) 批量派发：等一个宏任务让渲染层跟上
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.getByTestId("versions-diff")).toBeTruthy();
    expect(
      within(screen.getByTestId("versions-diff")).getAllByTestId(
        "version-step-entry",
      ),
    ).toHaveLength(7);
    expect(screen.queryByTestId("versions-diff-error")).toBeNull();
  });

  it("上一版首次取数失败：右栏是出错框时底下不出「回滚到这一版」（终审修复波 V-03）；右栏的出错框撑满滚动区（V-06）", async () => {
    vi.mocked(UitestApi.caseVersions).mockResolvedValue([ROW4, ...ROWS]);
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) => {
        if (version === 2) throw new Error("数据库已关闭");
        return DETAILS[version] ?? null;
      },
    );
    mount({ currentVersion: 4 });
    await screen.findByTestId("version-row-4");
    // 当前是第 4 版：选中第 3 版（不是当前版本、内容在手——平时该出回滚）
    fireEvent.click(screen.getByTestId("version-row-3"));
    const error = await screen.findByTestId("versions-diff-error");
    expect(error.textContent).toContain("数据库已关闭");
    expect(screen.queryByTestId("versions-rollback")).toBeNull();
    // 右栏的出错框撑满滚动区（与转圈同款；列表的那个是 flex-1）
    expect(error.className).toContain("h-full");
    // 重试成功后：差异出来、回滚按钮跟着出
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) => DETAILS[version] ?? null,
    );
    fireEvent.click(screen.getByTestId("versions-diff-retry"));
    expect(await screen.findByTestId("versions-prev-heading")).toBeTruthy();
    expect(screen.getByTestId("versions-rollback")).toBeTruthy();
  });

  it("这一版已不在（caseVersionGet 回 null 而列表行还在）：右栏说明「这一版已被清理，无法显示」；没有回滚按钮", async () => {
    vi.mocked(UitestApi.caseVersionGet).mockImplementation(
      async (_caseId, version) =>
        version === 2 ? null : (DETAILS[version] ?? null),
    );
    mount();
    // 默认选中的第 3 版：上一版（第 2 版）取不到 → 说的是上一版已清理
    expect((await screen.findByTestId("versions-notice")).textContent).toBe(
      "更早的版本已清理，无法对照",
    );
    fireEvent.click(screen.getByTestId("version-row-2"));
    expect((await screen.findByTestId("versions-notice")).textContent).toBe(
      "这一版已被清理，无法显示",
    );
    expect(screen.queryByTestId("versions-diff-error")).toBeNull();
    expect(screen.queryByTestId("versions-rollback")).toBeNull();
    expect(UitestApi.caseRollback).not.toHaveBeenCalled();
  });
});
