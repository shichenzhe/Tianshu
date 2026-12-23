// @vitest-environment jsdom
/**
 * 清理旧记录对话框 PruneRunsDialog（DR 批2 Task 8；规格 DR37；终审修复 R-b1 / R-b7）：
 * - 打开即预览：runPrune({ workspaceId: 7, beforeDays: 30, dryRun: true })，显示「将删除
 *   N 条运行记录，释放约 X」（size 走 formatBytes）；预览经 React Query 取（键
 *   ["uitest","prunePreview",workspaceId,beforeDays]、enabled: open）——关着时不发；
 *   键不在 ["uitest","runs"] 下，runStarted 对那个前缀的失效不再让开着的对话框
 *   重算预览（A-M7）
 * - 换天数（30 / 90 / 180）重新预览；预览中「正在统计…」；预览为 0 条且没有残留
 *   目录显示「没有可清理的记录」且「删除」禁用
 * - 只有残留目录（0 条、bytes > 0）：预览「没有早于 N 天的运行记录；将清理约 X 的
 *   残留目录」、「删除」可点，点了发 dryRun: false，成功 toast 是只清目录的变体
 *   （C-I1：主进程对「没有候选、只有孤儿目录」照删目录，界面上要走得到）
 * - 真删结果 0 条且 0 字节（DR 批4 Task 16，台账 P3-140）：成功 toast 复用预览的
 *   「这个范围之内没有可清理的记录」，不说「已清理约 0 B 的残留目录」
 * - 「删除」只在预览此刻可信时可点：预览成功后后台重取失败（同键失败保留上次的
 *   data）→ 禁用；真删成功之后到关框之间（退出动画期间）不可再点（C-M1）
 * - 确认：runPrune({ …, dryRun: false }) → 成功 toast、onPruned、关框；进行中按钮
 *   显示「正在删除…」且两个按钮与天数下拉都禁用，Esc / 叉关不掉框（评审修复轮 1），
 *   落定后才关
 * - 真删失败：toast 报错、对话框不关、还能再试；预览失败：显示预览失败文案，「删除」
 *   禁用
 * - 预览区 aria-live="polite"（读屏播报「正在统计…」→「将删除 N 条」）
 * - 关闭对话框（取消 / 右上角叉）不触发任何删除；确认键的文字取 common:delete（D-M2）
 * UitestApi.runPrune 替身、sonner 替身；selectOption 展开 Radix Select（天数下拉）；
 * 真实 i18n（zh-CN）据成品文案断言；仓库未装 jest-dom，断言直读 DOM。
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
} from "vitest";
import "../../src-react/i18n";
import type { UitestRunPruneResult } from "../../src-react/domains/ai/uitest/api/uitest.api";
import {
  deferred,
  installRadixStubs,
  removeRadixStubs,
  selectOption,
} from "./case-table-test-utils";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: { runPrune: vi.fn() },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { PruneRunsDialog } from "../../src-react/domains/ai/uitest/components/prune-runs-dialog";

// Radix Dialog / Select 在 jsdom 的交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

let queryClient: QueryClient;

/** 受控挂载：open 是本地的 state（对话框自己请求关框时真的会关）；外部按钮模拟
 *  页面把它打开。holdOpen：压下关框请求——真删成功后 onDone 调外层的 onOpenChange
 *  (false)，真浏览器里 Radix 的退出动画让内容再挂约 200 毫秒；jsdom 没有动画、
 *  关了立刻卸载，用它把「成功到关框之间」这个窗口撑开 */
function Harness({
  initialOpen,
  onPruned,
  holdOpen = false,
}: {
  initialOpen: boolean;
  onPruned: () => void;
  holdOpen?: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);
  const handleOpenChange = (next: boolean) => {
    if (!next && holdOpen) return;
    setOpen(next);
  };
  return (
    <QueryClientProvider client={queryClient}>
      <button data-testid="open-dialog" onClick={() => setOpen(true)}>
        打开
      </button>
      <PruneRunsDialog
        open={open}
        onOpenChange={handleOpenChange}
        workspaceId={7}
        onPruned={onPruned}
      />
    </QueryClientProvider>
  );
}

function renderDialog(initialOpen = true, holdOpen = false) {
  const onPruned = vi.fn();
  render(
    <Harness
      initialOpen={initialOpen}
      onPruned={onPruned}
      holdOpen={holdOpen}
    />,
  );
  return { onPruned };
}

const dialog = () => screen.getByRole("dialog");
const confirmButton = () =>
  screen.getByTestId("prune-confirm") as HTMLButtonElement;
const previewText = () => screen.getByTestId("prune-preview").textContent;

/** 缺省替身：30 天预览 3 条 / 4 KB，90 天与 180 天预览 0 条；真删删掉 3 条（real
 *  覆写真删的结果） */
function stubPrune(
  overrides: Partial<Record<"30" | "90" | "180", UitestRunPruneResult>> = {},
  real: UitestRunPruneResult = { count: 3, bytes: 4096 },
): void {
  vi.mocked(UitestApi.runPrune).mockImplementation(
    async ({ beforeDays, dryRun }) => {
      const byDays: Record<number, UitestRunPruneResult> = {
        30: { count: 3, bytes: 4096 },
        90: { count: 0, bytes: 0 },
        180: { count: 0, bytes: 0 },
        ...overrides,
      };
      return dryRun ? byDays[beforeDays]! : real;
    },
  );
}

/** 攥着的预览 / 真删落定（包在 act 里等界面跟上） */
async function settle(
  pending: ReturnType<typeof deferred<UitestRunPruneResult>>,
  value: UitestRunPruneResult,
): Promise<void> {
  await act(async () => {
    pending.resolve(value);
  });
}

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  vi.mocked(UitestApi.runPrune).mockReset();
  stubPrune();
  vi.mocked(toast.success).mockReset();
  vi.mocked(toast.error).mockReset();
});

afterEach(cleanup);

describe("PruneRunsDialog（DR 批2 Task 8，DR37）", () => {
  it("打开即预览：runPrune({ workspaceId: 7, beforeDays: 30, dryRun: true })，显示「将删除 3 条运行记录，释放约 4.0 KB」", async () => {
    renderDialog();
    await waitFor(() =>
      expect(previewText()).toBe("将删除 3 条运行记录，释放约 4.0 KB"),
    );
    expect(UitestApi.runPrune).toHaveBeenCalledTimes(1);
    expect(UitestApi.runPrune).toHaveBeenCalledWith({
      workspaceId: 7,
      beforeDays: 30,
      dryRun: true,
    });
    // 标题、后果说明、天数下拉（缺省 30 天）、「删除」可点
    expect(within(dialog()).getByText("清理旧记录")).toBeTruthy();
    expect(
      within(dialog()).getByText(
        "删除指定天数之前的运行记录（运行中的不删），连同它们的步骤结果、截图与网络记录。这一操作不能撤销。",
      ),
    ).toBeTruthy();
    expect(screen.getByTestId("prune-days").textContent).toContain("30 天");
    expect(confirmButton().textContent).toBe("删除");
    expect(confirmButton().disabled).toBe(false);
    // 读屏播报「正在统计…」→「将删除 N 条」的变化
    expect(screen.getByTestId("prune-preview").getAttribute("aria-live")).toBe(
      "polite",
    );
  });

  it("换天数重新预览（90 天）；预览为 0 条且没有残留目录（bytes 0）显示「没有可清理的记录」且「删除」禁用", async () => {
    // 90 天的预览攥在手里：先看到「正在统计…」
    const pending = deferred<UitestRunPruneResult>();
    vi.mocked(UitestApi.runPrune).mockImplementation(async ({ beforeDays }) =>
      beforeDays === 90 ? pending.promise : { count: 3, bytes: 4096 },
    );
    renderDialog();
    await screen.findByText("将删除 3 条运行记录，释放约 4.0 KB");
    await selectOption(screen.getByTestId("prune-days"), "90 天");
    expect(UitestApi.runPrune).toHaveBeenLastCalledWith({
      workspaceId: 7,
      beforeDays: 90,
      dryRun: true,
    });
    await waitFor(() => expect(previewText()).toBe("正在统计…"));
    expect(confirmButton().disabled).toBe(true);
    await settle(pending, { count: 0, bytes: 0 });
    await waitFor(() =>
      expect(previewText()).toBe("这个范围之内没有可清理的记录"),
    );
    expect(confirmButton().disabled).toBe(true);
    expect(screen.getByTestId("prune-days").textContent).toContain("90 天");
  });

  it("只有残留目录（0 条、4096 字节）：预览「没有早于 30 天的运行记录；将清理约 4.0 KB 的残留目录」、「删除」可点；点了发 dryRun: false，成功 toast 是只清目录的变体（C-I1）", async () => {
    const orphans = { count: 0, bytes: 4096 };
    stubPrune({ 30: orphans }, orphans);
    const { onPruned } = renderDialog();
    await waitFor(() =>
      expect(previewText()).toBe(
        "没有早于 30 天的运行记录；将清理约 4.0 KB 的残留目录",
      ),
    );
    expect(screen.queryByText("这个范围之内没有可清理的记录")).toBeNull();
    expect(confirmButton().disabled).toBe(false);
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.runPrune).toHaveBeenCalledWith({
        workspaceId: 7,
        beforeDays: 30,
        dryRun: false,
      }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    // 不说「已删除 0 条运行记录」
    expect(toast.success).toHaveBeenCalledWith(
      "没有可清理的运行记录；已清理约 4.0 KB 的残留目录",
    );
    expect(onPruned).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("真删结果 0 条且 0 字节：成功 toast 是「这个范围之内没有可清理的记录」，不说「已清理约 0 B 的残留目录」（P3-140）", async () => {
    // 预览 0 条 / 4096 字节（「删除」可点）；真删落定时 0 条 / 0 字节——预览之后残留目录已被别处清掉
    stubPrune({ 30: { count: 0, bytes: 4096 } }, { count: 0, bytes: 0 });
    const { onPruned } = renderDialog();
    await screen.findByText(
      "没有早于 30 天的运行记录；将清理约 4.0 KB 的残留目录",
    );
    expect(confirmButton().disabled).toBe(false);
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.runPrune).toHaveBeenCalledWith({
        workspaceId: 7,
        beforeDays: 30,
        dryRun: false,
      }),
    );
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith("这个范围之内没有可清理的记录");
    expect(toast.error).not.toHaveBeenCalled();
    expect(onPruned).toHaveBeenCalledTimes(1);
  });

  it('预览键不在 ["uitest","runs"] 下：runStarted 对那个前缀的失效不再让开着的对话框重算预览（A-M7）', async () => {
    renderDialog();
    await screen.findByText("将删除 3 条运行记录，释放约 4.0 KB");
    const keys = queryClient
      .getQueryCache()
      .getAll()
      .map((query) => query.queryKey);
    expect(keys).toContainEqual(["uitest", "prunePreview", 7, 30]);
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["uitest", "runs"] });
    });
    expect(UitestApi.runPrune).toHaveBeenCalledTimes(1);
    // 整体失效（runFinished）照旧盖得到：预览重取一次
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: ["uitest"] });
    });
    expect(UitestApi.runPrune).toHaveBeenCalledTimes(2);
    expect(confirmButton().disabled).toBe(false);
  });

  it("预览成功后后台重取失败：显示「预览失败：…」、「删除」禁用——同键失败保留上次的 data，不能靠它可点（C-M1）", async () => {
    renderDialog();
    await screen.findByText("将删除 3 条运行记录，释放约 4.0 KB");
    expect(confirmButton().disabled).toBe(false);
    vi.mocked(UitestApi.runPrune).mockRejectedValueOnce(
      new Error("数据库已关闭"),
    );
    await act(async () => {
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "prunePreview"],
      });
    });
    await waitFor(() => expect(previewText()).toBe("预览失败：数据库已关闭"));
    expect(confirmButton().disabled).toBe(true);
  });

  it("真删成功之后到关框之间「删除」不可再点：退出动画期间不发第二次真删（C-M1）", async () => {
    // 关框请求被压着：模拟退出动画那约 200 毫秒里内容还挂着
    const { onPruned } = renderDialog(true, true);
    await screen.findByText("将删除 3 条运行记录，释放约 4.0 KB");
    fireEvent.click(confirmButton());
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(onPruned).toHaveBeenCalledTimes(1);
    // 成功了、框还没关：按钮文字已回到「删除」，但不可点
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(confirmButton().textContent).toBe("删除");
    expect(confirmButton().disabled).toBe(true);
    fireEvent.click(confirmButton());
    await act(async () => {});
    const realDeletes = vi
      .mocked(UitestApi.runPrune)
      .mock.calls.filter(([input]) => input.dryRun === false);
    expect(realDeletes).toHaveLength(1);
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it("180 天也是合法取值：换过去即以 180 天重新预览", async () => {
    stubPrune({ 180: { count: 12, bytes: 5 * 1024 * 1024 } });
    renderDialog();
    await screen.findByText("将删除 3 条运行记录，释放约 4.0 KB");
    await selectOption(screen.getByTestId("prune-days"), "180 天");
    await waitFor(() =>
      expect(previewText()).toBe("将删除 12 条运行记录，释放约 5.0 MB"),
    );
    expect(UitestApi.runPrune).toHaveBeenLastCalledWith({
      workspaceId: 7,
      beforeDays: 180,
      dryRun: true,
    });
  });

  it("确认：runPrune({ …, dryRun: false }) → 成功 toast、onPruned、关框（Review Focus 3 的入口）", async () => {
    const { onPruned } = renderDialog();
    await screen.findByText("将删除 3 条运行记录，释放约 4.0 KB");
    // 真删攥在手里：进行中按钮显示「正在删除…」、两个按钮与天数下拉都禁用
    const pending = deferred<UitestRunPruneResult>();
    vi.mocked(UitestApi.runPrune).mockReturnValue(pending.promise);
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.runPrune).toHaveBeenLastCalledWith({
        workspaceId: 7,
        beforeDays: 30,
        dryRun: false,
      }),
    );
    await waitFor(() => expect(confirmButton().textContent).toBe("正在删除…"));
    expect(confirmButton().disabled).toBe(true);
    expect(
      (
        within(dialog()).getByRole("button", {
          name: "取消",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId("prune-days") as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(onPruned).not.toHaveBeenCalled();
    await settle(pending, { count: 3, bytes: 4096 });
    await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(toast.success).toHaveBeenCalledWith(
      "已删除 3 条运行记录，释放约 4.0 KB",
    );
    expect(onPruned).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("删除进行中 Esc / 右上角叉不关框（关掉再重开会新建一份 mutation、可再点一次）；真删落定后才关", async () => {
    const { onPruned } = renderDialog();
    await screen.findByText("将删除 3 条运行记录，释放约 4.0 KB");
    const pending = deferred<UitestRunPruneResult>();
    vi.mocked(UitestApi.runPrune).mockReturnValue(pending.promise);
    fireEvent.click(confirmButton());
    await waitFor(() => expect(confirmButton().textContent).toBe("正在删除…"));
    // Radix 的 Escape 监听在 document 上；叉是 DialogContent 自带的关闭按钮
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
    await act(async () => {});
    expect(screen.getByRole("dialog")).toBeTruthy();
    // 叉是 DialogContent 自带的关闭按钮（sr-only 文字 Close）
    const closeButton = within(dialog())
      .getByText("Close")
      .closest("button") as HTMLButtonElement;
    fireEvent.click(closeButton);
    await act(async () => {});
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(confirmButton().textContent).toBe("正在删除…");
    expect(onPruned).not.toHaveBeenCalled();
    await settle(pending, { count: 3, bytes: 4096 });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(onPruned).toHaveBeenCalledTimes(1);
  });

  it("真删失败：toast 报错、对话框不关、还能再试", async () => {
    const { onPruned } = renderDialog();
    await screen.findByText("将删除 3 条运行记录，释放约 4.0 KB");
    vi.mocked(UitestApi.runPrune).mockRejectedValueOnce(new Error("磁盘只读"));
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("清理失败：磁盘只读"),
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(onPruned).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
    expect(confirmButton().textContent).toBe("删除");
  });

  it("预览失败：显示预览失败文案，「删除」禁用", async () => {
    vi.mocked(UitestApi.runPrune).mockRejectedValue(new Error("数据库已关闭"));
    renderDialog();
    await waitFor(() => expect(previewText()).toBe("预览失败：数据库已关闭"));
    expect(confirmButton().disabled).toBe(true);
    expect(screen.queryByText("将删除 3 条运行记录，释放约 4.0 KB")).toBeNull();
  });

  it("关闭对话框不触发任何删除：关着时不预览；打开后点「取消」只关框", async () => {
    const { onPruned } = renderDialog(false);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(UitestApi.runPrune).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("open-dialog"));
    await screen.findByText("将删除 3 条运行记录，释放约 4.0 KB");
    fireEvent.click(within(dialog()).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(UitestApi.runPrune).toHaveBeenCalledTimes(1);
    expect(UitestApi.runPrune).toHaveBeenCalledWith({
      workspaceId: 7,
      beforeDays: 30,
      dryRun: true,
    });
    expect(onPruned).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
});
