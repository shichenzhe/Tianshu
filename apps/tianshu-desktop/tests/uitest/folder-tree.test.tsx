// @vitest-environment jsdom
/**
 * 目录树 FolderTree（DR 批1 Task 11，规格 2026-12-19 DR10–DR12）：
 * - 渲染：两个固定项 + 嵌套目录（子目录缩进，行上带 data-depth）；行尾计数
 *   的口径——「全部用例」全量、「未分组」与点进去看到的行数同源（含目录已
 *   不存在的用例）、目录行只数直接放在该目录下的用例（不含子孙目录）
 * - 选中：点目录行 onSelect(id)、点「未分组」onSelect("none")；行内按钮与
 *   「选中」是两个点击面，点「重命名」不连带选中
 * - 新建 / 新建子目录 / 重命名：共用 FolderFormDialog——空名禁用、提交去
 *   首尾空格后的名称、提交中禁用；成功后失效 folders 查询、对话框关闭；
 *   主进程报错原样 toast 且不关对话框
 * - 删除：确认框写明用例与子目录的去向，确认后调 folderDelete 并失效
 *   folders 与 cases 两个查询；删的是选中目录（或它的子孙）时回到
 *   「全部用例」；取消不删；失败原样 toast；在途防重（DR 批1 终审修复：
 *   确认后到返回前该行的删除按钮显示禁用态并转圈，连点只发一次；P3-87：
 *   禁用态是 aria-disabled 而不是原生 disabled——点击由 ref 守卫挡，行内按钮
 *   容器靠 aria-busy 在途期间保持露出）
 * - 收起 / 展开：受控切换；useFolderTreeCollapsed 没存值且窄窗口才缺省
 *   收起，存值优先于窗口宽度，切换后写回 localStorage（"true" / "false"）
 * mock：UitestApi 三个目录方法 + sonner（写法照 case-list-central.test）；
 * 真实 QueryClient 上 spyOn invalidateQueries 断言失效的键；真实 i18n
 * （zh-CN）据文案断言；仓库未装 jest-dom，断言直读 DOM。
 */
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
import { useState } from "react";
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
import "../../src-react/i18n";
import type {
  UitestCaseRow,
  UitestFolderRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import type { FolderScope } from "../../src-react/domains/ai/uitest/lib/case-table";
import { toast } from "sonner";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    folderCreate: vi.fn(),
    folderRename: vi.fn(),
    folderDelete: vi.fn(),
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import {
  FolderTree,
  useFolderTreeCollapsed,
} from "../../src-react/domains/ai/uitest/components/case-table/folder-tree";

// Radix Dialog 交互桩（confirm-dialog.test / create-case-dialog.test 先例）
beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.HTMLElement.prototype.hasPointerCapture = () => false;
  window.HTMLElement.prototype.releasePointerCapture = () => {};
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const STORAGE_KEY = "uitest-folder-tree-collapsed";
/** jsdom 没有 window.matchMedia：运行时是 undefined（类型上仍是函数） */
const originalMatchMedia = window.matchMedia;

let queryClient: QueryClient;
let invalidateSpy: MockInstance<QueryClient["invalidateQueries"]>;

beforeEach(() => {
  localStorage.removeItem(STORAGE_KEY);
  window.matchMedia = originalMatchMedia;
  queryClient = new QueryClient();
  invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
  vi.mocked(UitestApi.folderCreate).mockReset();
  vi.mocked(UitestApi.folderRename).mockReset();
  vi.mocked(UitestApi.folderDelete).mockReset();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  // 每条用例开头都有一棵缺省的树（「登录」下挂「扫码」，三个用例）；
  // 用例自己再 renderTree 就是换一棵
  renderTree();
});

afterEach(() => {
  cleanup();
  localStorage.removeItem(STORAGE_KEY);
  // 最后那条用例把 window.matchMedia 整个换掉了，换回去
  window.matchMedia = originalMatchMedia;
  invalidateSpy.mockRestore();
});

const ISO = "2026-12-19T00:00:00.000Z";

/** 目录行夹具：parentId=0 为根；日期字段给 ISO 字符串 */
function folder(id: number, parentId: number, name: string): UitestFolderRow {
  return {
    id,
    userId: 1,
    workspaceId: 7,
    parentId,
    name,
    createdAt: ISO,
    updatedAt: ISO,
  };
}

/** 用例行夹具：这里只看 id 与所在目录（folderId=null 未分组；指向不存在的
 *  目录也算未分组） */
function row(id: number, folderId: number | null): UitestCaseRow {
  return {
    id,
    userId: 1,
    workspaceId: 7,
    name: `用例 ${id}`,
    description: null,
    baseUrl: null,
    stepsJson: "[]",
    configJson: null,
    tagsJson: null,
    enabled: true,
    storageStateRelPath: null,
    credentialId: null,
    centralId: null,
    createdBySessionId: null,
    createdAt: ISO,
    updatedAt: ISO,
    lastRunAt: null,
    folderId,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
  };
}

/** 装一个 window.matchMedia 桩：matches 由 query 决定 */
function stubMatchMedia(matches: (query: string) => boolean) {
  window.matchMedia = ((query: string) => ({
    matches: matches(query),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
}

/** 手里攥着的 Promise（提交进行中的用例用） */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const DEFAULT_FOLDERS = [folder(1, 0, "登录"), folder(2, 1, "扫码")];
const DEFAULT_CASES = [row(1, 1), row(2, 2), row(3, null)];

interface TreeOptions {
  folders?: UitestFolderRow[];
  cases?: UitestCaseRow[];
  selected?: FolderScope;
  onSelect?: (scope: FolderScope) => void;
}

/** 测试包装：收起状态照页面的用法经 useFolderTreeCollapsed 持有，选中态在
 *  本地回写（点了哪行哪行就亮） */
function TreeHarness({
  folders,
  cases,
  selected: initialSelected,
  onSelect,
}: {
  folders: UitestFolderRow[];
  cases: UitestCaseRow[];
  selected: FolderScope;
  onSelect: (scope: FolderScope) => void;
}) {
  const [collapsed, setCollapsed] = useFolderTreeCollapsed();
  const [selected, setSelected] = useState<FolderScope>(initialSelected);
  const handleSelect = (next: FolderScope) => {
    onSelect(next);
    setSelected(next);
  };
  return (
    <QueryClientProvider client={queryClient}>
      <FolderTree
        workspaceId={7}
        folders={folders}
        cases={cases}
        selected={selected}
        onSelect={handleSelect}
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
      />
    </QueryClientProvider>
  );
}

/** 渲染一棵树：先清掉上一棵，文档里同一时刻只有一棵（断言按文案查元素） */
function renderTree(options: TreeOptions = {}) {
  cleanup();
  return render(
    <TreeHarness
      folders={options.folders ?? DEFAULT_FOLDERS}
      cases={options.cases ?? DEFAULT_CASES}
      selected={options.selected ?? "all"}
      onSelect={options.onSelect ?? (() => {})}
    />,
  );
}

/** 对话框里的「确定」按钮（关闭时不存在） */
function confirmButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "确定" }) as HTMLButtonElement;
}

describe("FolderTree", () => {
  it("渲染：全部用例、未分组、两层目录（子目录缩进），行尾是直接放在该目录下的用例数", () => {
    renderTree({
      folders: [folder(1, 0, "登录"), folder(2, 1, "扫码")],
      cases: [row(1, 1), row(2, 2), row(3, null)],
    });
    expect(screen.getByText("全部用例")).toBeTruthy();
    expect(screen.getByText("未分组")).toBeTruthy();
    expect(screen.getByText("登录").closest("[data-depth='0']")).toBeTruthy();
    expect(screen.getByText("扫码").closest("[data-depth='1']")).toBeTruthy();
    expect(screen.getByTestId("folder-count-1")!.textContent).toBe("1");
    expect(screen.getByTestId("folder-count-2")!.textContent).toBe("1");
  });

  it("选中目录含子目录：点击「登录」后 onSelect(1)；点「未分组」后 onSelect('none')", () => {
    const onSelect = vi.fn();
    renderTree({ onSelect });
    fireEvent.click(screen.getByText("登录"));
    fireEvent.click(screen.getByText("未分组"));
    expect(onSelect.mock.calls).toEqual([[1], ["none"]]);
  });

  it("新建目录：提交后调 folderCreate({ workspaceId: 7, parentId: 0, name: '支付' }) 并失效 folders 查询；对话框关闭、出成功提示", async () => {
    vi.mocked(UitestApi.folderCreate).mockResolvedValue(folder(9, 0, "支付"));
    fireEvent.click(screen.getByRole("button", { name: "新建目录" }));
    fireEvent.change(await screen.findByLabelText("目录名称"), {
      target: { value: "支付" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(UitestApi.folderCreate).toHaveBeenCalledWith({
        workspaceId: 7,
        parentId: 0,
        name: "支付",
      }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "folders", 7],
    });
    expect(toast.success).toHaveBeenCalledWith("目录已创建");
  });

  it("重命名与新建子目录", async () => {
    vi.mocked(UitestApi.folderRename).mockResolvedValue(
      folder(1, 0, "登录流程"),
    );
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByRole("button", {
        name: "重命名",
      }),
    );
    fireEvent.change(await screen.findByLabelText("目录名称"), {
      target: { value: "登录流程" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(UitestApi.folderRename).toHaveBeenCalledWith(1, "登录流程"),
    );
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByRole("button", {
        name: "新建子目录",
      }),
    );
    fireEvent.change(await screen.findByLabelText("目录名称"), {
      target: { value: "扫码" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(UitestApi.folderCreate).toHaveBeenCalledWith({
        workspaceId: 7,
        parentId: 1,
        name: "扫码",
      }),
    );
  });

  it("删除目录：确认框写明用例与子目录的去向；确认后调 folderDelete 并失效 folders 与 cases", async () => {
    vi.mocked(UitestApi.folderDelete).mockResolvedValue({
      movedCases: 1,
      movedFolders: 1,
    });
    renderTree({
      folders: [folder(1, 0, "登录"), folder(2, 1, "扫码")],
      cases: [row(1, 1), row(2, 2)],
    });
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByRole("button", {
        name: "删除",
      }),
    );
    expect((await screen.findByRole("alertdialog")).textContent).toContain(
      "目录「登录」下 1 个用例将移到「未分组」，1 个子目录将上移一级",
    );
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() => expect(UitestApi.folderDelete).toHaveBeenCalledWith(1));
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "folders", 7],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases", 7],
    });
  });

  it("主进程报错（如重名）：原样 toast，不关对话框", async () => {
    vi.mocked(UitestApi.folderCreate).mockRejectedValue(
      new Error("同一目录下已有同名目录"),
    );
    fireEvent.click(screen.getByRole("button", { name: "新建目录" }));
    fireEvent.change(await screen.findByLabelText("目录名称"), {
      target: { value: "支付" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("同一目录下已有同名目录"),
    );
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("收起与展开：点击切换；窄窗口且没存过状态时缺省收起", () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes("1100"),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
    localStorage.removeItem("uitest-folder-tree-collapsed");
    renderTree({});
    expect(screen.queryByText("全部用例")).toBeNull(); // 收起态只剩一个展开按钮
    fireEvent.click(screen.getByRole("button", { name: "展开目录" }));
    expect(screen.getByText("全部用例")).toBeTruthy();
  });

  // —— 以下是对上面七条的补充：计数口径、点击面、删除后的选中、表单门控、
  //    收起状态的存值 ——

  it("行尾计数口径：「全部用例」全量；「未分组」含目录已不存在的用例；目录行不含子孙目录下的", () => {
    renderTree({
      folders: [folder(1, 0, "登录"), folder(2, 1, "扫码")],
      // 4 号用例的目录 999 已不在目录列表里——算未分组
      cases: [row(1, 1), row(2, 2), row(3, null), row(4, 999)],
    });
    expect(screen.getByTestId("folder-count-all")!.textContent).toBe("4");
    expect(screen.getByTestId("folder-count-none")!.textContent).toBe("2");
    expect(screen.getByTestId("folder-count-1")!.textContent).toBe("1");
    expect(screen.getByTestId("folder-count-2")!.textContent).toBe("1");
  });

  it("行内按钮不连带选中：点「重命名」只开对话框；选中态（aria-pressed）落在被点的那一行", async () => {
    const onSelect = vi.fn();
    renderTree({ onSelect });
    const rowButton = (testId: string) =>
      screen.getByTestId(testId).querySelector("button")!;
    expect(rowButton("folder-row-all").getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.click(screen.getByText("登录"));
    expect(onSelect.mock.calls).toEqual([[1]]);
    expect(rowButton("folder-row-1").getAttribute("aria-pressed")).toBe("true");
    expect(rowButton("folder-row-all").getAttribute("aria-pressed")).toBe(
      "false",
    );
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByRole("button", {
        name: "重命名",
      }),
    );
    expect((await screen.findByRole("dialog")).textContent).toContain(
      "重命名目录",
    );
    // 重命名对话框预填现名；点「重命名」没有再触发选中
    expect((screen.getByLabelText("目录名称") as HTMLInputElement).value).toBe(
      "登录",
    );
    expect(onSelect.mock.calls).toEqual([[1]]);
  });

  it("重命名成功：出成功提示并失效 folders 查询；新建目录与重命名都不失效 cases", async () => {
    vi.mocked(UitestApi.folderRename).mockResolvedValue(
      folder(1, 0, "登录流程"),
    );
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByRole("button", {
        name: "重命名",
      }),
    );
    fireEvent.change(await screen.findByLabelText("目录名称"), {
      target: { value: "登录流程" },
    });
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.folderRename).toHaveBeenCalledWith(1, "登录流程"),
    );
    expect(toast.success).toHaveBeenCalledWith("目录已重命名");
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "folders", 7],
    });
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: ["uitest", "cases", 7],
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("删的是当前选中的目录或它的子孙目录：删完回到「全部用例」（目录范围不悬空）", async () => {
    vi.mocked(UitestApi.folderDelete).mockResolvedValue({
      movedCases: 1,
      movedFolders: 1,
    });
    const onSelect = vi.fn();
    // 选中的是「扫码」——被删的「登录」的子目录
    renderTree({ selected: 2, onSelect });
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByRole("button", {
        name: "删除",
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "确定" }));
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith("all"));
    expect(toast.success).toHaveBeenCalledWith("目录已删除");
  });

  it("删的不是选中目录也不是它的子孙：选中不动，不调 onSelect", async () => {
    vi.mocked(UitestApi.folderDelete).mockResolvedValue({
      movedCases: 0,
      movedFolders: 0,
    });
    const onSelect = vi.fn();
    renderTree({ selected: "none", onSelect });
    fireEvent.click(
      within(screen.getByTestId("folder-row-2")).getByRole("button", {
        name: "删除",
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "确定" }));
    await waitFor(() => expect(UitestApi.folderDelete).toHaveBeenCalledWith(2));
    await waitFor(() =>
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ["uitest", "cases", 7],
      }),
    );
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("删除取消：不调 folderDelete；删除失败（子目录上移撞名）：原样 toast，不出成功提示", async () => {
    vi.mocked(UitestApi.folderDelete).mockRejectedValue(
      new Error("子目录「扫码」上移后与上级目录下的目录重名，请先重命名"),
    );
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByRole("button", {
        name: "删除",
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(UitestApi.folderDelete).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByRole("button", {
        name: "删除",
      }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "子目录「扫码」上移后与上级目录下的目录重名，请先重命名",
      ),
    );
    expect(toast.success).not.toHaveBeenCalled();
  });

  // DR 批1 终审修复（必修项 b）：useConfirm 一确认就关框，确认框留驻到请求
  // 结束的那道防重保护没有了——在途期间该行的删除按钮显示禁用态并转圈，点击
  // 由入口函数的 ref 守卫挡。P3-87：禁用态是 aria-disabled 而不是原生 disabled
  it("删除在途：确认后、folderDelete 返回前该行「删除」按钮显示禁用态（aria-disabled，不是原生 disabled）并转圈，再点不弹第二个确认框、不发第二个 folderDelete；返回后恢复", async () => {
    const pending = deferred<{ movedCases: number; movedFolders: number }>();
    vi.mocked(UitestApi.folderDelete).mockReturnValue(pending.promise);
    const deleteButton = (rowId: number) =>
      within(screen.getByTestId(`folder-row-${rowId}`)).getByRole("button", {
        name: "删除",
      }) as HTMLButtonElement;
    fireEvent.click(deleteButton(1));
    fireEvent.click(await screen.findByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(UitestApi.folderDelete).toHaveBeenCalledTimes(1),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    // 在途：该行的删除按钮 aria-busy + aria-disabled（没有原生 disabled——
    // 点击会真的走到处理函数）、图标换成转圈；别的行不受影响
    await waitFor(() =>
      expect(deleteButton(1).getAttribute("aria-busy")).toBe("true"),
    );
    expect(deleteButton(1).getAttribute("aria-disabled")).toBe("true");
    expect(deleteButton(1).disabled).toBe(false);
    expect(deleteButton(1).querySelector(".animate-spin")).not.toBeNull();
    expect(deleteButton(2).getAttribute("aria-busy")).toBe("false");
    expect(deleteButton(2).getAttribute("aria-disabled")).toBe("false");
    expect(deleteButton(2).disabled).toBe(false);
    // 真实点击：走到 requestDelete 的入口，被 deleteInFlightRef 挡住
    fireEvent.click(deleteButton(1));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(UitestApi.folderDelete).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve({ movedCases: 1, movedFolders: 1 });
    });
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("目录已删除"),
    );
    await waitFor(() =>
      expect(deleteButton(1).getAttribute("aria-busy")).toBe("false"),
    );
    expect(deleteButton(1).getAttribute("aria-disabled")).toBe("false");
    expect(deleteButton(1).disabled).toBe(false);
    expect(deleteButton(1).querySelector(".animate-spin")).toBeNull();
  });

  // P3-87：确认框一关焦点就落到 body（useConfirm 的 AlertDialog 没有 trigger，
  // Radix 关框时不还焦点——jsdom 实测，这里不钉落点），行内按钮容器靠删除
  // 按钮上的 aria-busy 保持露出；类名契约，jsdom 不应用 CSS，视觉效果待目视
  it("删除在途：确认后行内按钮容器带 has-[[aria-busy=true]]:opacity-100、里面有转圈——露出不靠焦点", async () => {
    const pending = deferred<{ movedCases: number; movedFolders: number }>();
    vi.mocked(UitestApi.folderDelete).mockReturnValue(pending.promise);
    const deleteButton = (rowId: number) =>
      within(screen.getByTestId(`folder-row-${rowId}`)).getByRole("button", {
        name: "删除",
      }) as HTMLButtonElement;
    fireEvent.click(deleteButton(1));
    fireEvent.click(await screen.findByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(UitestApi.folderDelete).toHaveBeenCalledTimes(1),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    await waitFor(() =>
      expect(deleteButton(1).getAttribute("aria-busy")).toBe("true"),
    );
    const box = deleteButton(1).parentElement as HTMLElement;
    expect(box.classList.contains("has-[[aria-busy=true]]:opacity-100")).toBe(
      true,
    );
    expect(box.querySelector("svg.animate-spin")).not.toBeNull();
    await act(async () => {
      pending.resolve({ movedCases: 1, movedFolders: 1 });
    });
    await waitFor(() =>
      expect(deleteButton(1).getAttribute("aria-busy")).toBe("false"),
    );
  });

  it("确认框里是红色确定按钮，两个数是直接放在该目录下的用例数与直接子目录数", async () => {
    renderTree({
      folders: [
        folder(1, 0, "登录"),
        folder(2, 1, "扫码"),
        folder(3, 2, "三级"),
      ],
      cases: [row(1, 1), row(2, 1), row(3, 2), row(4, 3)],
    });
    fireEvent.click(
      within(screen.getByTestId("folder-row-1")).getByRole("button", {
        name: "删除",
      }),
    );
    const alert = await screen.findByRole("alertdialog");
    expect(alert.textContent).toContain(
      "目录「登录」下 2 个用例将移到「未分组」，1 个子目录将上移一级",
    );
    expect(alert.textContent).toContain("删除目录");
    expect(
      within(alert)
        .getByRole("button", { name: "确定" })
        .className.includes("bg-destructive"),
    ).toBe(true);
  });

  it("名称去首尾空格后为空时「确定」禁用；提交的是去首尾空格后的名称，成功后对话框关闭", async () => {
    vi.mocked(UitestApi.folderCreate).mockResolvedValue(folder(9, 0, "支付"));
    fireEvent.click(screen.getByRole("button", { name: "新建目录" }));
    const input = (await screen.findByLabelText(
      "目录名称",
    )) as HTMLInputElement;
    expect(confirmButton().disabled).toBe(true);
    fireEvent.change(input, { target: { value: "   " } });
    expect(confirmButton().disabled).toBe(true);
    fireEvent.change(input, { target: { value: "  支付 " } });
    expect(confirmButton().disabled).toBe(false);
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.folderCreate).toHaveBeenCalledWith({
        workspaceId: 7,
        parentId: 0,
        name: "支付",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("提交进行中「确定」禁用：连点只调一次 folderCreate", async () => {
    const pending = deferred<UitestFolderRow>();
    vi.mocked(UitestApi.folderCreate).mockReturnValue(pending.promise);
    fireEvent.click(screen.getByRole("button", { name: "新建目录" }));
    fireEvent.change(await screen.findByLabelText("目录名称"), {
      target: { value: "支付" },
    });
    fireEvent.click(confirmButton());
    expect(UitestApi.folderCreate).toHaveBeenCalledTimes(1);
    const busy = confirmButton();
    expect(busy.disabled).toBe(true);
    fireEvent.click(busy);
    expect(UitestApi.folderCreate).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(folder(9, 0, "支付"));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("名称对话框开 → 提交 → 关：标题挂上、说明不指向不存在的元素，全程无控制台告警", async () => {
    // act 告警与 Radix 的无障碍告警都走 console.warn / console.error
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.mocked(UitestApi.folderCreate).mockResolvedValue(folder(9, 0, "支付"));
      fireEvent.click(screen.getByRole("button", { name: "新建目录" }));
      const dialog = await screen.findByRole("dialog");
      expect(dialog.textContent).toContain("新建目录");
      expect(
        document.getElementById(dialog.getAttribute("aria-labelledby") ?? "")
          ?.textContent,
      ).toBe("新建目录");
      expect(dialog.getAttribute("aria-describedby")).toBeNull();
      fireEvent.change(screen.getByLabelText("目录名称"), {
        target: { value: "支付" },
      });
      fireEvent.click(confirmButton());
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });

  it("没有 window.matchMedia 时按宽窗口处理：没存值就展开", () => {
    expect(typeof window.matchMedia).not.toBe("function");
    renderTree({});
    expect(screen.getByText("全部用例")).toBeTruthy();
  });

  it("存过收起状态就以存值为准（不看窗口宽度）；切换后写回 localStorage", () => {
    // 宽窗口 + 存了「收起」→ 收起
    stubMatchMedia((query) => !query.includes("1100"));
    localStorage.setItem(STORAGE_KEY, "true");
    renderTree({});
    expect(screen.queryByText("全部用例")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "展开目录" }));
    expect(screen.getByText("全部用例")).toBeTruthy();
    expect(localStorage.getItem(STORAGE_KEY)).toBe("false");
    // 窄窗口 + 存了「展开」→ 展开；点「收起目录」后只剩展开按钮
    stubMatchMedia((query) => query.includes("1100"));
    renderTree({});
    expect(screen.getByText("全部用例")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "收起目录" }));
    expect(screen.queryByText("全部用例")).toBeNull();
    expect(screen.queryByText("扫码")).toBeNull();
    expect(screen.queryByRole("button", { name: "新建目录" })).toBeNull();
    expect(screen.getByRole("button", { name: "展开目录" })).toBeTruthy();
    expect(localStorage.getItem(STORAGE_KEY)).toBe("true");
  });

  it('存了别的值（不是 "true" / "false"）当没存过：按窗口宽度定缺省', () => {
    localStorage.setItem(STORAGE_KEY, "collapsed");
    stubMatchMedia((query) => query.includes("1100"));
    renderTree({});
    expect(screen.queryByText("全部用例")).toBeNull();
  });
});
