// @vitest-environment jsdom
/**
 * 用例表格的两处渲染开销（DR 批1 终审修复，顺手 11）：拿 countSteps 的调用
 * 次数当计数器——每渲染一行、每解析一次 stepsJson 各算一次（lib/display 的
 * 替身只计数，转发到真实现）。
 * - 按步骤排序：每行只解析一次（比较器里现解析的话，500 行约 4500 次比较
 *   要解析约 9000 次）；排序结果照旧
 * - 行级 memo：输入没变的行不重渲染——同样的 props 重渲染一遍不再解析；
 *   翻一行的复选框只有那一行重渲染
 * mock：lib/display（countSteps 计数）。真实 QueryClient / 路由 / i18n /
 * Radix（交互走 case-table-test-utils 的桩）。仓库未装 jest-dom，断言直读
 * DOM。
 */
import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import "../../src-react/i18n";

const countStepsSpy = vi.hoisted(() => vi.fn());
vi.mock(
  "../../src-react/domains/ai/uitest/lib/display",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../src-react/domains/ai/uitest/lib/display")
      >();
    return {
      ...actual,
      countSteps: (stepsJson: string) => {
        countStepsSpy(stepsJson);
        return actual.countSteps(stepsJson);
      },
    };
  },
);

import type {
  UitestCaseRow,
  UitestCaseRunStat,
  UitestFolderRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import { CaseTable } from "../../src-react/domains/ai/uitest/components/case-table/case-table";
import type { CaseRowActions } from "../../src-react/domains/ai/uitest/components/case-table/case-row-menu";
import { useRowSelection } from "../../src-react/domains/ai/uitest/hooks/use-row-selection";
import {
  DEFAULT_CASE_SORT,
  sortCases,
} from "../../src-react/domains/ai/uitest/lib/case-table";
import { installRadixStubs, removeRadixStubs } from "./case-table-test-utils";

// Radix 交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

const NO_STATS: ReadonlyMap<number, UitestCaseRunStat> = new Map();
/** 目录列表：引用稳定（页面上它来自 React Query 的 data，没变就是同一个引用） */
const NO_FOLDERS: UitestFolderRow[] = [];
/** 运行中的用例：同理，引用稳定 */
const NO_RUNNING: number[] = [];
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

/** 一条带 steps 步的用例行 */
function row(id: number, steps: number): UitestCaseRow {
  const stepList = Array.from({ length: steps }, (_, index) => ({
    kind: "goto",
    url: `/step-${index}`,
  }));
  return {
    id,
    userId: 1,
    workspaceId: 7,
    name: `用例 ${id}`,
    description: null,
    baseUrl: null,
    stepsJson: JSON.stringify(stepList),
    configJson: null,
    tagsJson: null,
    enabled: true,
    storageStateRelPath: null,
    credentialId: null,
    centralId: null,
    createdBySessionId: null,
    createdAt: "2026-11-26T00:00:00.000Z",
    updatedAt: "2026-11-26T00:00:00.000Z",
    lastRunAt: null,
    folderId: null,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
  };
}

const ROW_ACTIONS: CaseRowActions = {
  workspaceId: 7,
  teamConnId: null,
  onDuplicate: () => {},
  onMove: () => {},
};

/** 真实的表格 + 真实的多选钩子（行没排序，rows 原样进表格） */
function Harness({ rows }: { rows: UitestCaseRow[] }) {
  const selection = useRowSelection();
  const [sort] = useState(DEFAULT_CASE_SORT);
  return (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <CaseTable
          rows={rows}
          folders={NO_FOLDERS}
          statsById={NO_STATS}
          runningCaseIds={NO_RUNNING}
          sort={sort}
          onSort={() => {}}
          selection={selection}
          rowActions={ROW_ACTIONS}
        />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  countStepsSpy.mockClear();
});

afterEach(cleanup);

describe("sortCases 按步骤排序的解析次数", () => {
  it("每行只解析一次 stepsJson（500 行 = 500 次，不是每次比较现解析两个）", () => {
    const rows = Array.from({ length: 500 }, (_, index) =>
      row(index + 1, (index * 37) % 97),
    );
    const sorted = sortCases(rows, { key: "steps", dir: "desc" }, NO_STATS);
    expect(countStepsSpy).toHaveBeenCalledTimes(rows.length);
    // 排序结果照旧：步骤多的在前
    const stepCounts = sorted.map(
      (r) => (JSON.parse(r.stepsJson) as unknown[]).length,
    );
    expect(stepCounts).toEqual([...stepCounts].sort((a, b) => b - a));
  });

  it("排别的列不解析步骤", () => {
    const rows = [row(1, 3), row(2, 1)];
    sortCases(rows, { key: "name", dir: "asc" }, NO_STATS);
    expect(countStepsSpy).not.toHaveBeenCalled();
  });
});

describe("CaseTable 行级 memo", () => {
  it("输入没变的行不重渲染：同样的 props 重渲染一遍不再解析；翻一行的复选框只有那一行重渲染", () => {
    const rows = [row(1, 1), row(2, 2), row(3, 3)];
    const { rerender } = render(<Harness rows={rows} />);
    expect(screen.getAllByRole("row")).toHaveLength(4);
    expect(countStepsSpy).toHaveBeenCalledTimes(3);

    rerender(<Harness rows={rows} />);
    expect(countStepsSpy).toHaveBeenCalledTimes(3);

    fireEvent.click(screen.getByTestId("case-check-2"));
    expect(
      screen.getByTestId("case-check-2").getAttribute("aria-checked"),
    ).toBe("true");
    expect(countStepsSpy).toHaveBeenCalledTimes(4);
  });
});
