// @vitest-environment jsdom
/**
 * 清理旧记录对话框 PruneRunsDialog（DR 批2 Task 8；规格 DR37）：
 * - 打开即预览：runPrune({ workspaceId, beforeDays: 30, dryRun: true })，显示「将删除
 *   N 条运行记录，释放约 X」（size 走 formatBytes）；预览经 React Query 取（键
 *   ["uitest","runs","prunePreview",workspaceId,beforeDays]、enabled: open）——关着
 *   时不发
 * - 换天数（30 / 90 / 180）重新预览；预览中「正在统计…」；预览为 0 条显示「没有可
 *   清理的记录」且「删除」禁用
 * - 确认：runPrune({ …, dryRun: false }) → 成功 toast、onPruned、关框；进行中按钮
 *   显示「正在删除…」且两个按钮与天数下拉都禁用，Esc / 叉关不掉框（评审修复轮 1），
 *   落定后才关
 * - 真删失败：toast 报错、对话框不关、还能再试；预览失败：显示预览失败文案，「删除」
 *   禁用
 * - 预览区 aria-live="polite"（读屏播报「正在统计…」→「将删除 N 条」）
 * - 关闭对话框（取消 / 右上角叉）不触发任何删除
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
 *  页面把它打开 */
function Harness({
  initialOpen,
  onPruned,
}: {
  initialOpen: boolean;
  onPruned: () => void;
}) {
  const [open, setOpen] = useState(initialOpen);
  return (
    <QueryClientProvider client={queryClient}>
      <button data-testid="open-dialog" onClick={() => setOpen(true)}>
        打开
      </button>
      <PruneRunsDialog
        open={open}
        onOpenChange={setOpen}
        workspaceId={7}
        onPruned={onPruned}
      />
    </QueryClientProvider>
  );
}

function renderDialog(initialOpen = true) {
  const onPruned = vi.fn();
  render(<Harness initialOpen={initialOpen} onPruned={onPruned} />);
  return { onPruned };
}

const dialog = () => screen.getByRole("dialog");
const confirmButton = () =>
  screen.getByTestId("prune-confirm") as HTMLButtonElement;
const previewText = () => screen.getByTestId("prune-preview").textContent;

/** 缺省替身：30 天预览 3 条 / 4 KB，90 天预览 0 条，真删删掉 3 条 */
function stubPrune(
  overrides: Partial<Record<"30" | "90" | "180", UitestRunPruneResult>> = {},
): void {
  vi.mocked(UitestApi.runPrune).mockImplementation(
    async ({ beforeDays, dryRun }) => {
      const byDays: Record<number, UitestRunPruneResult> = {
        30: { count: 3, bytes: 4096 },
        90: { count: 0, bytes: 0 },
        180: { count: 0, bytes: 0 },
        ...overrides,
      };
      return dryRun ? byDays[beforeDays]! : { count: 3, bytes: 4096 };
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

  it("换天数重新预览（90 天）；预览为 0 条显示「没有可清理的记录」且「删除」禁用", async () => {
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
