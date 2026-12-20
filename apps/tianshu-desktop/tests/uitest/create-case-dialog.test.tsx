// @vitest-environment jsdom
/**
 * 新建用例对话框 CreateCaseDialog（DR 批1 Task 12，规格 2026-12-19 DR25）与
 * 两个本地下拉 FolderSelect / PrioritySelect：
 * - 表单：名称、目录、优先级、入口地址、描述、标签；没有步骤 JSON 输入框
 * - 名称必填（去首尾空格后为空时「确定」禁用）；目录初值取 defaultFolderId；
 *   空的可选字段不传键（目录「未分组」、优先级「未设置」同样不传键——
 *   caseCreate 的 folderId 不收 null）
 * - 可选字段填了才传键：标签逗号分隔去空转 JSON、优先级 0 是 P0
 * - 创建成功：先失效 ["uitest","cases"]，再跳 /module/ai/uitest/case/<id>?edit=1
 * - 创建失败：toast 主进程给的原因，对话框不关；提交进行中「确定」禁用
 * - 名称 / 入口地址 / 标签框里按回车即「确定」（输入法组合中的回车、描述框
 *   的回车都不提交；DR 批1 终审修复）
 * - FolderSelect：「未分组」+ 按 buildFolderTree 层序缩进的目录；
 *   allowUngrouped 为假时没有「未分组」选项、值为空显示占位；值指向的目录
 *   不在列表里（还没加载到 / 已删）也显示占位
 * - PrioritySelect：「未设置」+ P0–P3
 * mock：UitestApi（caseCreate / caseDuplicate / folderList）+ sonner；
 * useNavigate 部分替身（run-detail.test 先例）；真实 QueryClient 上 spyOn
 * invalidateQueries 断言失效的键；真实 i18n（zh-CN）据文案断言；仓库未装
 * jest-dom，断言直读 DOM。Radix 交互桩、selectOption、deferred、folder() 夹具
 * 见 case-table-test-utils（Task 13 归并）。
 */
import { useState } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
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
  type MockInstance,
} from "vitest";
import "../../src-react/i18n";
import type {
  UitestCaseRow,
  UitestFolderRow,
  UitestPriority,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import { toast } from "sonner";
import {
  ISO,
  MOUSE_POINTER_DOWN,
  deferred,
  folder,
  installRadixStubs,
  removeRadixStubs,
  selectOption,
} from "./case-table-test-utils";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    caseCreate: vi.fn(),
    caseDuplicate: vi.fn(),
    folderList: vi.fn(),
  },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const navigateMock = vi.fn();
vi.mock("react-router-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-router-dom")>();
  return { ...actual, useNavigate: () => navigateMock };
});

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { CreateCaseDialog } from "../../src-react/domains/ai/uitest/components/case-table/create-case-dialog";
import {
  FolderSelect,
  PrioritySelect,
} from "../../src-react/domains/ai/uitest/components/case-table/selects";

// Radix Dialog / Select 交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

/** 创建成功的返回行（id=9——跳转目标 /module/ai/uitest/case/9） */
function createdRow(): UitestCaseRow {
  return {
    id: 9,
    userId: 1,
    workspaceId: 7,
    name: "支付回调",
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
    folderId: null,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
  };
}

let queryClient: QueryClient;
let invalidateSpy: MockInstance<QueryClient["invalidateQueries"]>;

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
  vi.mocked(UitestApi.caseCreate).mockReset();
  vi.mocked(UitestApi.caseDuplicate).mockReset();
  vi.mocked(UitestApi.folderList).mockReset().mockResolvedValue([]);
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  navigateMock.mockReset();
});

afterEach(() => {
  cleanup();
  invalidateSpy.mockRestore();
});

interface DialogOptions {
  defaultFolderId?: number | null;
  /** 目录列表（folderList 桩的返回值） */
  folders?: UitestFolderRow[];
  onOpenChange?: (open: boolean) => void;
}

function renderDialog(options: DialogOptions = {}) {
  vi.mocked(UitestApi.folderList).mockResolvedValue(options.folders ?? []);
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <CreateCaseDialog
          open
          onOpenChange={options.onOpenChange ?? (() => {})}
          workspaceId={7}
          defaultFolderId={options.defaultFolderId ?? null}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

/** 对话框里的「确定」按钮 */
function confirmButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "确定" }) as HTMLButtonElement;
}

function fillName(text: string) {
  fireEvent.change(screen.getByLabelText("用例名称"), {
    target: { value: text },
  });
}

/** caseCreate 收到的首参 */
function createParams() {
  return vi.mocked(UitestApi.caseCreate).mock.calls[0]![0];
}

describe("CreateCaseDialog（DR25）", () => {
  it("表单：名称、目录、优先级、入口地址、描述、标签；没有步骤 JSON 输入框", () => {
    renderDialog();
    expect(screen.queryByText("步骤 JSON")).toBeNull();
    expect(screen.getByLabelText("用例名称")).toBeTruthy();
    expect(screen.getByLabelText("目录")).toBeTruthy();
    expect(screen.getByLabelText("优先级")).toBeTruthy();
    expect(screen.getByLabelText("入口地址")).toBeTruthy();
    expect(screen.getByLabelText("描述")).toBeTruthy();
    expect(screen.getByLabelText(/标签/)).toBeTruthy();
  });

  it("名称必填；目录缺省取 defaultFolderId；空的可选字段不传键", async () => {
    vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
    renderDialog({ defaultFolderId: 4 });
    expect(
      (screen.getByRole("button", { name: "确定" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "支付回调" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() => expect(UitestApi.caseCreate).toHaveBeenCalledTimes(1));
    expect(vi.mocked(UitestApi.caseCreate).mock.calls[0]![0]).toEqual({
      workspaceId: 7,
      name: "支付回调",
      folderId: 4,
    });
  });

  it("创建成功后跳到 /module/ai/uitest/case/9?edit=1 并失效用例列表", async () => {
    vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
    renderDialog();
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "支付回调" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith(
        "/module/ai/uitest/case/9?edit=1",
      ),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
  });

  it("创建失败：toast 原因，对话框不关", async () => {
    vi.mocked(UitestApi.caseCreate).mockRejectedValue(new Error("名称已存在"));
    renderDialog();
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "支付回调" },
    });
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("名称已存在"));
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  // —— 以下是对上面四条的补充：缺省目录的显示、三态、可选字段、提交门控 ——

  it("目录下拉显示 defaultFolderId 对应的目录名（目录列表是异步到的）；没有默认目录时是「未分组」", async () => {
    renderDialog({
      defaultFolderId: 4,
      folders: [folder(4, 0, "支付")],
    });
    await waitFor(() =>
      expect(screen.getByLabelText("目录").textContent).toContain("支付"),
    );
    cleanup();
    renderDialog({ folders: [folder(4, 0, "支付")] });
    await waitFor(() =>
      expect(screen.getByLabelText("目录").textContent).toContain("未分组"),
    );
    expect(screen.getByLabelText("优先级").textContent).toContain("未设置");
  });

  it("目录「未分组」与优先级「未设置」都不传键；改选了才传（优先级 0 是 P0）", async () => {
    vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
    renderDialog({
      defaultFolderId: 4,
      folders: [folder(4, 0, "支付"), folder(5, 0, "结算")],
    });
    await selectOption(screen.getByLabelText("目录"), "未分组");
    await selectOption(screen.getByLabelText("优先级"), "P0");
    fillName("支付回调");
    fireEvent.click(confirmButton());
    await waitFor(() => expect(UitestApi.caseCreate).toHaveBeenCalledTimes(1));
    expect(createParams()).toEqual({
      workspaceId: 7,
      name: "支付回调",
      priority: 0,
    });
  });

  it("没有默认目录时改选目录：folderId 传所选目录", async () => {
    vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
    renderDialog({ folders: [folder(4, 0, "支付"), folder(5, 0, "结算")] });
    await waitFor(() =>
      expect(screen.getByLabelText("目录").textContent).toContain("未分组"),
    );
    await selectOption(screen.getByLabelText("目录"), "结算");
    expect(screen.getByLabelText("目录").textContent).toContain("结算");
    fillName("支付回调");
    fireEvent.click(confirmButton());
    await waitFor(() => expect(UitestApi.caseCreate).toHaveBeenCalledTimes(1));
    expect(createParams()).toEqual({
      workspaceId: 7,
      name: "支付回调",
      folderId: 5,
    });
  });

  it("可选字段填了才传键：入口地址、描述、标签（逗号分隔去空）；名称与各字段去首尾空格", async () => {
    vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
    renderDialog();
    fillName("  支付回调 ");
    fireEvent.change(screen.getByLabelText("入口地址"), {
      target: { value: " https://pay.test " },
    });
    fireEvent.change(screen.getByLabelText("描述"), {
      target: { value: " 回调冒烟 " },
    });
    fireEvent.change(screen.getByLabelText(/标签/), {
      target: { value: " 冒烟, 核心,, 回归 " },
    });
    fireEvent.click(confirmButton());
    await waitFor(() => expect(UitestApi.caseCreate).toHaveBeenCalledTimes(1));
    expect(createParams()).toEqual({
      workspaceId: 7,
      name: "支付回调",
      baseUrl: "https://pay.test",
      description: "回调冒烟",
      tagsJson: '["冒烟","核心","回归"]',
    });
  });

  it("只填空白的可选字段等同于没填：不传键", async () => {
    vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
    renderDialog();
    fillName("支付回调");
    fireEvent.change(screen.getByLabelText("入口地址"), {
      target: { value: "   " },
    });
    fireEvent.change(screen.getByLabelText(/标签/), {
      target: { value: " , ," },
    });
    fireEvent.click(confirmButton());
    await waitFor(() => expect(UitestApi.caseCreate).toHaveBeenCalledTimes(1));
    expect(createParams()).toEqual({ workspaceId: 7, name: "支付回调" });
  });

  it("名称只有空白时「确定」仍禁用，不调 caseCreate", () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "   " },
    });
    expect(confirmButton().disabled).toBe(true);
    expect(UitestApi.caseCreate).not.toHaveBeenCalled();
  });

  it("创建成功：出成功提示；失效在前、跳转在后；对话框经 onOpenChange(false) 关闭", async () => {
    vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
    const onOpenChange = vi.fn();
    renderDialog({ onOpenChange });
    fillName("支付回调");
    fireEvent.click(confirmButton());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(toast.success).toHaveBeenCalledWith("用例已创建");
    expect(toast.error).not.toHaveBeenCalled();
    const invalidateOrder = invalidateSpy.mock.invocationCallOrder[0]!;
    const navigateOrder = navigateMock.mock.invocationCallOrder[0]!;
    expect(invalidateOrder).toBeLessThan(navigateOrder);
  });

  it("提交进行中「确定」禁用：连点只调一次 caseCreate；结束后恢复可用", async () => {
    const pending = deferred<UitestCaseRow>();
    vi.mocked(UitestApi.caseCreate).mockReturnValue(pending.promise);
    renderDialog();
    fillName("支付回调");
    fireEvent.click(confirmButton());
    expect(UitestApi.caseCreate).toHaveBeenCalledTimes(1);
    const busy = confirmButton();
    expect(busy.disabled).toBe(true);
    fireEvent.click(busy);
    expect(UitestApi.caseCreate).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(createdRow());
    });
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
  });

  it("失败后对话框里填的内容还在，可以改了重试", async () => {
    vi.mocked(UitestApi.caseCreate)
      .mockRejectedValueOnce(new Error("目录不存在或无权访问"))
      .mockResolvedValueOnce(createdRow());
    renderDialog({ defaultFolderId: 4 });
    fillName("支付回调");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("目录不存在或无权访问"),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
    expect((screen.getByLabelText("用例名称") as HTMLInputElement).value).toBe(
      "支付回调",
    );
    expect(confirmButton().disabled).toBe(false);
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(navigateMock).toHaveBeenCalledWith(
        "/module/ai/uitest/case/9?edit=1",
      ),
    );
  });

  it("打开 → 选目录 → 提交：标题挂上、说明不指向不存在的元素，全程无控制台告警", async () => {
    // act 告警与 Radix 的无障碍告警都走 console.warn / console.error
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
      renderDialog({ folders: [folder(4, 0, "支付")] });
      const dialog = screen.getByRole("dialog");
      expect(dialog.textContent).toContain("新建用例");
      expect(
        document.getElementById(dialog.getAttribute("aria-labelledby") ?? "")
          ?.textContent,
      ).toBe("新建用例");
      expect(dialog.getAttribute("aria-describedby")).toBeNull();
      await waitFor(() =>
        expect(screen.getByLabelText("目录").textContent).toContain("未分组"),
      );
      await selectOption(screen.getByLabelText("目录"), "支付");
      fillName("支付回调");
      fireEvent.click(confirmButton());
      await waitFor(() =>
        expect(navigateMock).toHaveBeenCalledWith(
          "/module/ai/uitest/case/9?edit=1",
        ),
      );
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      error.mockRestore();
    }
  });

  it("关掉再打开是空表单：上一次输入不带进来，目录取当时的 defaultFolderId", async () => {
    vi.mocked(UitestApi.folderList).mockResolvedValue([folder(4, 0, "支付")]);
    function Harness() {
      const [open, setOpen] = useState(true);
      const [defaultFolderId, setDefaultFolderId] = useState<number | null>(
        null,
      );
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setDefaultFolderId(4);
              setOpen(true);
            }}
          >
            reopen
          </button>
          <CreateCaseDialog
            open={open}
            onOpenChange={setOpen}
            workspaceId={7}
            defaultFolderId={defaultFolderId}
          />
        </>
      );
    }
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <Harness />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fillName("支付回调");
    await waitFor(() =>
      expect(screen.getByLabelText("目录").textContent).toBe("未分组"),
    );
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "reopen" }));
    await screen.findByRole("dialog");
    expect((screen.getByLabelText("用例名称") as HTMLInputElement).value).toBe(
      "",
    );
    expect(screen.getByLabelText("目录").textContent).toBe("支付");
  });

  // —— DR 批1 终审修复（顺手 9）：单行框里回车即「确定」 ——
  it("名称 / 入口地址 / 标签框里按回车即「确定」：调一次 caseCreate，载荷与点按钮相同", async () => {
    vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
    renderDialog();
    fillName("  支付回调 ");
    fireEvent.change(screen.getByLabelText("入口地址"), {
      target: { value: "https://pay.test" },
    });
    fireEvent.change(screen.getByLabelText(/标签/), {
      target: { value: "冒烟, 核心" },
    });
    fireEvent.keyDown(screen.getByLabelText(/标签/), { key: "Enter" });
    await waitFor(() => expect(UitestApi.caseCreate).toHaveBeenCalledTimes(1));
    expect(createParams()).toEqual({
      workspaceId: 7,
      name: "支付回调",
      baseUrl: "https://pay.test",
      tagsJson: '["冒烟","核心"]',
    });
  });

  it("名称为空时在入口地址框里按回车不提交（与「确定」同一个闸）", () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText("入口地址"), {
      target: { value: "https://pay.test" },
    });
    fireEvent.keyDown(screen.getByLabelText("入口地址"), { key: "Enter" });
    expect(UitestApi.caseCreate).not.toHaveBeenCalled();
  });

  it("描述框里的回车是换行，不提交", () => {
    renderDialog();
    fillName("支付回调");
    const description = screen.getByLabelText("描述");
    fireEvent.change(description, { target: { value: "第一行" } });
    fireEvent.keyDown(description, { key: "Enter" });
    expect(UitestApi.caseCreate).not.toHaveBeenCalled();
  });

  it("输入法组合中的回车是在选字，不提交；组合结束后再按才提交", async () => {
    vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
    renderDialog();
    fillName("支付回调");
    const name = screen.getByLabelText("用例名称");
    fireEvent.keyDown(name, { key: "Enter", isComposing: true });
    expect(UitestApi.caseCreate).not.toHaveBeenCalled();
    fireEvent.keyDown(name, { key: "Enter", isComposing: false });
    await waitFor(() => expect(UitestApi.caseCreate).toHaveBeenCalledTimes(1));
  });

  it("提交进行中在名称框里再按回车：只调一次 caseCreate", async () => {
    const pending = deferred<UitestCaseRow>();
    vi.mocked(UitestApi.caseCreate).mockReturnValue(pending.promise);
    renderDialog();
    fillName("支付回调");
    fireEvent.keyDown(screen.getByLabelText("用例名称"), { key: "Enter" });
    expect(UitestApi.caseCreate).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByLabelText("用例名称"), { key: "Enter" });
    expect(UitestApi.caseCreate).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(createdRow());
    });
    await waitFor(() => expect(navigateMock).toHaveBeenCalledTimes(1));
  });
});

// —— 两个下拉（对话框外的直接渲染：值回传给 onChange） ——

function FolderSelectHarness({
  folders,
  allowUngrouped = true,
  initial = null,
  onPick,
}: {
  folders: UitestFolderRow[];
  allowUngrouped?: boolean;
  initial?: number | null;
  onPick: (value: number | null) => void;
}) {
  const [value, setValue] = useState<number | null>(initial);
  return (
    <FolderSelect
      id="folder-select"
      value={value}
      onChange={(next) => {
        onPick(next);
        setValue(next);
      }}
      folders={folders}
      allowUngrouped={allowUngrouped}
    />
  );
}

function PrioritySelectHarness({
  onPick,
}: {
  onPick: (value: UitestPriority | null) => void;
}) {
  const [value, setValue] = useState<UitestPriority | null>(null);
  return (
    <PrioritySelect
      id="priority-select"
      value={value}
      onChange={(next) => {
        onPick(next);
        setValue(next);
      }}
    />
  );
}

/** 页面上唯一的下拉触发器。列表打开期间 Radix 给外层加了 aria-hidden，
 *  按 hidden 查才找得到——开着的、关着的都要能取 */
function trigger(): HTMLButtonElement {
  return screen.getByRole("combobox", { hidden: true }) as HTMLButtonElement;
}

/** 打开下拉并返回全部选项（层序） */
async function openOptions(): Promise<HTMLElement[]> {
  fireEvent.pointerDown(trigger(), MOUSE_POINTER_DOWN);
  return (await screen.findAllByRole("option")) as HTMLElement[];
}

describe("FolderSelect / PrioritySelect", () => {
  it("FolderSelect：值为 null 是「未分组」，在第一项；目录按层序排、子目录排在父目录后面并缩进更深", async () => {
    render(
      <FolderSelectHarness
        // 故意打乱：父目录「登录」排在子目录「扫码」后面、也不按名称序
        folders={[
          folder(2, 1, "扫码"),
          folder(3, 0, "支付"),
          folder(1, 0, "登录"),
        ]}
        onPick={() => {}}
      />,
    );
    expect(trigger().textContent).toBe("未分组");
    const options = await openOptions();
    // 列表开着时触发器上的文字不重复（文字是显式给的，不靠 Radix 从选项里注入）
    expect(trigger().textContent).toBe("未分组");
    expect(options.map((option) => option.textContent)).toEqual([
      "未分组",
      "登录",
      "扫码",
      "支付",
    ]);
    const [ungrouped, login, scan] = options;
    expect(ungrouped!.getAttribute("data-depth")).toBeNull();
    expect(login!.getAttribute("data-depth")).toBe("0");
    expect(scan!.getAttribute("data-depth")).toBe("1");
    // 缩进随深度加（左边距，不掺进选项文字——触发器与读屏拿到的都是干净的目录名）
    expect(Number.parseInt(scan!.style.paddingLeft, 10)).toBeGreaterThan(
      Number.parseInt(login!.style.paddingLeft, 10),
    );
  });

  it("FolderSelect：选「未分组」回 null、选目录回目录 id，触发器跟着显示所选", async () => {
    const onPick = vi.fn();
    render(
      <FolderSelectHarness folders={[folder(1, 0, "登录")]} onPick={onPick} />,
    );
    await selectOption(trigger(), "登录");
    expect(onPick).toHaveBeenLastCalledWith(1);
    expect(trigger().textContent).toContain("登录");
    await selectOption(trigger(), "未分组");
    expect(onPick).toHaveBeenLastCalledWith(null);
    expect(trigger().textContent).toContain("未分组");
    // 「未分组」回传的是 null，不是别的值
    expect(onPick.mock.calls).toEqual([[1], [null]]);
  });

  it("FolderSelect：allowUngrouped 为假——没有「未分组」选项，值为空时触发器显示占位", async () => {
    const onPick = vi.fn();
    render(
      <FolderSelectHarness
        folders={[folder(1, 0, "登录"), folder(2, 1, "扫码")]}
        allowUngrouped={false}
        onPick={onPick}
      />,
    );
    expect(trigger().textContent).toContain("选择目录");
    const options = await openOptions();
    expect(options.map((option) => option.textContent)).toEqual([
      "登录",
      "扫码",
    ]);
    fireEvent.click(screen.getByRole("option", { name: "扫码" }));
    expect(onPick).toHaveBeenLastCalledWith(2);
    expect(trigger().textContent).toContain("扫码");
  });

  it("FolderSelect：值指向的目录不在列表里（还没加载到 / 已删）显示占位，不当成「未分组」", () => {
    render(
      <FolderSelectHarness
        folders={[folder(1, 0, "登录")]}
        initial={4}
        onPick={() => {}}
      />,
    );
    expect(trigger().textContent).toContain("选择目录");
    expect(trigger().textContent).not.toContain("未分组");
  });

  it("FolderSelect：一个目录都没有时仍可选「未分组」", async () => {
    render(<FolderSelectHarness folders={[]} onPick={() => {}} />);
    expect(trigger().disabled).toBe(false);
    const options = await openOptions();
    expect(options.map((option) => option.textContent)).toEqual(["未分组"]);
  });

  it("FolderSelect：allowUngrouped 为假且一个目录都没有——触发器禁用、显示占位", () => {
    render(
      <FolderSelectHarness
        folders={[]}
        allowUngrouped={false}
        onPick={() => {}}
      />,
    );
    expect(trigger().disabled).toBe(true);
    expect(trigger().textContent).toBe("选择目录");
  });

  it("PrioritySelect：值为 null 是「未设置」；选项是未设置 + P0–P3；选 P2 回 2、选 P0 回 0、选「未设置」回 null", async () => {
    const onPick = vi.fn();
    render(<PrioritySelectHarness onPick={onPick} />);
    expect(trigger().textContent).toContain("未设置");
    const options = await openOptions();
    expect(options.map((option) => option.textContent)).toEqual([
      "未设置",
      "P0",
      "P1",
      "P2",
      "P3",
    ]);
    // 列表已经开着：直接点选项
    fireEvent.click(screen.getByRole("option", { name: "P2" }));
    expect(onPick).toHaveBeenLastCalledWith(2);
    expect(trigger().textContent).toContain("P2");
    await selectOption(trigger(), "P0");
    expect(onPick).toHaveBeenLastCalledWith(0);
    await selectOption(trigger(), "未设置");
    expect(onPick).toHaveBeenLastCalledWith(null);
    expect(trigger().textContent).toContain("未设置");
    expect(onPick.mock.calls).toEqual([[2], [0], [null]]);
  });
});
