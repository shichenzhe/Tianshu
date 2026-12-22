// @vitest-environment jsdom
/**
 * 复制用例对话框 DuplicateCaseDialog（DR 批1 Task 12，规格 2026-12-19 DR24、
 * DR26）：
 * - 名称缺省「原名 (副本)」，目录缺省源用例的目录；确认后调
 *   caseDuplicate(id, { name, folderId }) 并出成功提示、失效
 *   ["uitest","cases"]、关闭
 * - 目录载荷按「有没有改动」分支：没改——源在某个目录就传那个目录，源在
 *   「未分组」就不传键（主进程照抄）；改选了——选「未分组」传 null、选目录
 *   传数字
 * - 源用例下拉列出全部行（含团队只读行）；团队只读行也能复制
 * - 换源用例：名称还是上一个源的默认名（或为空）就换成新源的默认名，用户
 *   手改过的不动；目录一律换成新源的目录
 * - 没有源用例（source=null）：下拉显示占位、「确定」禁用，选一个才有默认名
 * - 名称去首尾空格后为空时「确定」禁用；提交进行中「确定」禁用；主进程
 *   报错原样 toast、对话框不关
 * - DR 批1 终审修复：源目录已不在目录列表里时初值按「未分组」（提交发
 *   null）；列表没到手时不误判；用户改选过就不再重算；名称框回车即确定
 * mock：UitestApi（caseCreate / caseDuplicate / folderList）+ sonner；真实
 * QueryClient 上 spyOn invalidateQueries 断言失效的键；真实 i18n（zh-CN）
 * 据文案断言；仓库未装 jest-dom，断言直读 DOM。Radix 交互桩、selectOption、
 * deferred、folder() 夹具见 case-table-test-utils（Task 13 归并）。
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
import { toast } from "sonner";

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

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { DuplicateCaseDialog } from "../../src-react/domains/ai/uitest/components/case-table/duplicate-case-dialog";
import {
  ISO,
  MOUSE_POINTER_DOWN,
  deferred,
  folder,
  installRadixStubs,
  removeRadixStubs,
  selectOption,
} from "./case-table-test-utils";

// Radix Dialog / Select 交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);

/** 用例行夹具：缺省是一条私有、未分组、从未跑过的行 */
function caseRow(p: Partial<UitestCaseRow> = {}): UitestCaseRow {
  return {
    id: 1,
    userId: 1,
    workspaceId: 7,
    name: "登录冒烟",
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
    ...p,
  };
}

/** 复制出来的行：私有（centralId=null），id=9 */
function createdRow(): UitestCaseRow {
  return caseRow({ id: 9, name: "登录冒烟 (副本)" });
}

/** 私有行，放在「支付」目录（id=4） */
function privateRow(): UitestCaseRow {
  return caseRow({ id: 1, name: "登录冒烟", folderId: 4 });
}

/** 团队只读行，未分组 */
function teamRow(): UitestCaseRow {
  return caseRow({
    id: 2,
    name: "团队用例",
    centralId: "cc-9",
    folderId: null,
  });
}

const PAY = folder(4, 0, "支付");
const SETTLE = folder(5, 0, "结算");

let queryClient: QueryClient;
let invalidateSpy: MockInstance<QueryClient["invalidateQueries"]>;

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
  vi.mocked(UitestApi.caseCreate).mockReset();
  vi.mocked(UitestApi.caseDuplicate).mockReset();
  // 缺省没有目录；用例自己给了 folders 的在 renderDialog 里换
  vi.mocked(UitestApi.folderList).mockReset().mockResolvedValue([]);
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

afterEach(() => {
  cleanup();
  invalidateSpy.mockRestore();
});

interface DialogOptions {
  /** 不给这一项 = 用私有行当源；给 null = 没有当前行（从「新建用例 ▾」菜单进来） */
  source?: UitestCaseRow | null;
  /** 源用例下拉的候选（缺省：私有行 + 团队只读行） */
  cases?: UitestCaseRow[];
  /** 目录列表（folderList 桩的返回值） */
  folders?: UitestFolderRow[];
  /** 目录列表一直没到（folderList 桩挂在这个 Promise 上）；给了就不看 folders */
  pendingFolders?: Promise<UitestFolderRow[]>;
  onOpenChange?: (open: boolean) => void;
}

/** 渲染一个打开着的对话框：先清掉上一个，文档里同一时刻只有一个 */
function renderDialog(options: DialogOptions = {}) {
  cleanup();
  if (options.pendingFolders !== undefined) {
    vi.mocked(UitestApi.folderList).mockReturnValue(options.pendingFolders);
  } else {
    vi.mocked(UitestApi.folderList).mockResolvedValue(options.folders ?? []);
  }
  render(
    <QueryClientProvider client={queryClient}>
      <DuplicateCaseDialog
        open
        onOpenChange={options.onOpenChange ?? (() => {})}
        source={"source" in options ? (options.source ?? null) : privateRow()}
        cases={options.cases ?? [privateRow(), teamRow()]}
        workspaceId={7}
      />
    </QueryClientProvider>,
  );
}

/** 对话框里的「确定」按钮 */
function confirmButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "确定" }) as HTMLButtonElement;
}

function nameInput(): HTMLInputElement {
  return screen.getByLabelText("新用例名称") as HTMLInputElement;
}

/** 「目录」下拉的触发器 */
function folderTrigger(): HTMLElement {
  return screen.getByLabelText("目录");
}

/** 等目录列表加载完、触发器显示出目录名 */
async function folderShows(name: string) {
  await waitFor(() => expect(folderTrigger().textContent).toContain(name));
}

describe("DuplicateCaseDialog（DR24 / DR26）", () => {
  it("名称缺省「原名 (副本)」，目录缺省源用例的目录；确认后调 caseDuplicate(id, { name, folderId }) 并出成功提示", async () => {
    vi.mocked(UitestApi.caseDuplicate).mockResolvedValue(createdRow());
    renderDialog({
      source: caseRow({ id: 1, name: "登录冒烟", folderId: 4 }),
      folders: [PAY],
    });
    expect(
      ((await screen.findByDisplayValue("登录冒烟 (副本)")) as HTMLInputElement)
        .value,
    ).toBe("登录冒烟 (副本)");
    await folderShows("支付");
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    // 目录没改、源在「支付」（id=4）：载荷带源目录
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(1, {
        name: "登录冒烟 (副本)",
        folderId: 4,
      }),
    );
    expect(toast.success).toHaveBeenCalledWith("用例已复制");
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ["uitest", "cases"],
    });
  });

  it("团队只读行也能复制——源用例下拉里列得出它，产物是私有行", async () => {
    // 产物是私有行由主进程保证（uitest-repo.test 钉过 duplicateCase 不带
    // centralId）：对话框只负责把团队只读行的 id 交给通道
    vi.mocked(UitestApi.caseDuplicate).mockResolvedValue(createdRow());
    renderDialog({
      source: caseRow({
        id: 2,
        name: "团队用例",
        centralId: "cc-9",
        folderId: null,
      }),
    });
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(2, {
        name: "团队用例 (副本)",
      }),
    );
    // 源用例下拉里两行都在
    fireEvent.pointerDown(screen.getByLabelText("源用例"), MOUSE_POINTER_DOWN);
    const names = (await screen.findAllByRole("option")).map(
      (option) => option.textContent,
    );
    expect(names).toEqual(["登录冒烟", "团队用例"]);
  });

  // —— 以下是对上面两条的补充：目录三态、换源、没有源、提交门控 ——

  it("目录载荷——源在「支付」：没改传源目录；改选「结算」传目录 id；改选「未分组」传 null", async () => {
    vi.mocked(UitestApi.caseDuplicate).mockResolvedValue(createdRow());
    renderDialog({ folders: [PAY, SETTLE] });
    await folderShows("支付");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(1, {
        name: "登录冒烟 (副本)",
        folderId: 4,
      }),
    );

    renderDialog({ folders: [PAY, SETTLE] });
    await folderShows("支付");
    await selectOption(folderTrigger(), "结算");
    expect(folderTrigger().textContent).toContain("结算");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(1, {
        name: "登录冒烟 (副本)",
        folderId: 5,
      }),
    );

    renderDialog({ folders: [PAY, SETTLE] });
    await folderShows("支付");
    await selectOption(folderTrigger(), "未分组");
    expect(folderTrigger().textContent).toContain("未分组");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(1, {
        name: "登录冒烟 (副本)",
        folderId: null,
      }),
    );
  });

  it("源本来就在「未分组」：没改不传键（不是 null）；改选目录传目录 id", async () => {
    vi.mocked(UitestApi.caseDuplicate).mockResolvedValue(createdRow());
    renderDialog({ source: teamRow(), folders: [PAY] });
    await folderShows("未分组");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(2, {
        name: "团队用例 (副本)",
      }),
    );

    renderDialog({ source: teamRow(), folders: [PAY] });
    await folderShows("未分组");
    await selectOption(folderTrigger(), "支付");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(2, {
        name: "团队用例 (副本)",
        folderId: 4,
      }),
    );
  });

  it("换源用例：名称还是默认名就换成新源的默认名、目录换成新源的目录；手改过的名称不动", async () => {
    const settle = caseRow({ id: 3, name: "结算冒烟", folderId: 5 });
    renderDialog({
      cases: [privateRow(), teamRow(), settle],
      folders: [PAY, SETTLE],
    });
    await folderShows("支付");
    await selectOption(screen.getByLabelText("源用例"), "结算冒烟");
    expect(screen.getByLabelText("源用例").textContent).toContain("结算冒烟");
    expect(nameInput().value).toBe("结算冒烟 (副本)");
    await folderShows("结算");

    // 手改名称后再换源：名称保留，目录照换
    fireEvent.change(nameInput(), { target: { value: "我改的名字" } });
    await selectOption(screen.getByLabelText("源用例"), "团队用例");
    expect(nameInput().value).toBe("我改的名字");
    await folderShows("未分组");
  });

  it("换源用例时名称清空了也算默认：换成新源的默认名", async () => {
    renderDialog({ folders: [PAY] });
    fireEvent.change(nameInput(), { target: { value: "  " } });
    expect(confirmButton().disabled).toBe(true);
    await selectOption(screen.getByLabelText("源用例"), "团队用例");
    expect(nameInput().value).toBe("团队用例 (副本)");
    expect(confirmButton().disabled).toBe(false);
  });

  it("换源用例后提交：复制的是新源（id 跟着换），载荷的目录是新源的目录", async () => {
    vi.mocked(UitestApi.caseDuplicate).mockResolvedValue(createdRow());
    renderDialog({ folders: [PAY] });
    await selectOption(screen.getByLabelText("源用例"), "团队用例");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(2, {
        name: "团队用例 (副本)",
      }),
    );

    // 从在「支付」的源换到在「结算」的源：载荷带的是新源的目录 5
    const settle = caseRow({ id: 3, name: "结算冒烟", folderId: 5 });
    renderDialog({
      cases: [privateRow(), teamRow(), settle],
      folders: [PAY, SETTLE],
    });
    await folderShows("支付");
    await selectOption(screen.getByLabelText("源用例"), "结算冒烟");
    await folderShows("结算");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(3, {
        name: "结算冒烟 (副本)",
        folderId: 5,
      }),
    );
  });

  it("改选目录后又换源用例：目录回到新源的目录，载荷按新源算", async () => {
    vi.mocked(UitestApi.caseDuplicate).mockResolvedValue(createdRow());
    renderDialog({ folders: [PAY, SETTLE] });
    await folderShows("支付");
    await selectOption(folderTrigger(), "结算");
    // 换到在「未分组」的源：目录跟着回到「未分组」——等于新源的目录，不传键
    await selectOption(screen.getByLabelText("源用例"), "团队用例");
    await folderShows("未分组");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(2, {
        name: "团队用例 (副本)",
      }),
    );
  });

  it("没有源用例（source=null）：下拉显示占位、「确定」禁用；选一个源用例后名称取它的默认值", async () => {
    vi.mocked(UitestApi.caseDuplicate).mockResolvedValue(createdRow());
    renderDialog({ source: null });
    expect(screen.getByLabelText("源用例").textContent).toContain(
      "选择要复制的用例",
    );
    expect(nameInput().value).toBe("");
    expect(confirmButton().disabled).toBe(true);
    await selectOption(screen.getByLabelText("源用例"), "团队用例");
    expect(nameInput().value).toBe("团队用例 (副本)");
    expect(confirmButton().disabled).toBe(false);
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(2, {
        name: "团队用例 (副本)",
      }),
    );
  });

  it("源用例不在 cases 里（列表还没刷新到）：下拉里也列得出它，选中态不丢", async () => {
    renderDialog({
      source: caseRow({ id: 8, name: "刚建的用例", folderId: null }),
      cases: [privateRow(), teamRow()],
    });
    expect(nameInput().value).toBe("刚建的用例 (副本)");
    expect(screen.getByLabelText("源用例").textContent).toContain("刚建的用例");
    fireEvent.pointerDown(screen.getByLabelText("源用例"), MOUSE_POINTER_DOWN);
    const names = (await screen.findAllByRole("option")).map(
      (option) => option.textContent,
    );
    expect(names).toEqual(["刚建的用例", "登录冒烟", "团队用例"]);
  });

  it("名称去首尾空格后为空时「确定」禁用；提交的是去首尾空格后的名称", async () => {
    vi.mocked(UitestApi.caseDuplicate).mockResolvedValue(createdRow());
    renderDialog();
    fireEvent.change(nameInput(), { target: { value: "   " } });
    expect(confirmButton().disabled).toBe(true);
    fireEvent.change(nameInput(), { target: { value: "  支付副本  " } });
    expect(confirmButton().disabled).toBe(false);
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(1, {
        name: "支付副本",
        folderId: 4,
      }),
    );
  });

  it("复制成功：对话框经 onOpenChange(false) 关闭，不出错提示", async () => {
    vi.mocked(UitestApi.caseDuplicate).mockResolvedValue(createdRow());
    const onOpenChange = vi.fn();
    renderDialog({ onOpenChange });
    fireEvent.click(confirmButton());
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("提交进行中「确定」禁用：连点只调一次 caseDuplicate", async () => {
    const pending = deferred<UitestCaseRow>();
    vi.mocked(UitestApi.caseDuplicate).mockReturnValue(pending.promise);
    renderDialog();
    fireEvent.click(confirmButton());
    expect(UitestApi.caseDuplicate).toHaveBeenCalledTimes(1);
    const busy = confirmButton();
    expect(busy.disabled).toBe(true);
    fireEvent.click(busy);
    expect(UitestApi.caseDuplicate).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(createdRow());
    });
    await waitFor(() => expect(confirmButton().disabled).toBe(false));
  });

  it("主进程报错（如源用例已被删）：原样 toast，对话框不关，不出成功提示", async () => {
    vi.mocked(UitestApi.caseDuplicate).mockRejectedValue(
      new Error("uitest case 1 not found"),
    );
    const onOpenChange = vi.fn();
    renderDialog({ onOpenChange });
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("uitest case 1 not found"),
    );
    expect(toast.success).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(nameInput().value).toBe("登录冒烟 (副本)");
    expect(confirmButton().disabled).toBe(false);
  });

  it("关掉再打开：名称与目录以新给的源用例为准，上一次的输入不带进来", async () => {
    function Harness() {
      const [open, setOpen] = useState(true);
      const [source, setSource] = useState<UitestCaseRow | null>(privateRow());
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setSource(teamRow());
              setOpen(true);
            }}
          >
            reopen
          </button>
          <DuplicateCaseDialog
            open={open}
            onOpenChange={setOpen}
            source={source}
            cases={[privateRow(), teamRow()]}
            workspaceId={7}
          />
        </>
      );
    }
    render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>,
    );
    expect(nameInput().value).toBe("登录冒烟 (副本)");
    fireEvent.change(nameInput(), { target: { value: "我改的名字" } });
    await selectOption(folderTrigger(), "未分组");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "reopen" }));
    await screen.findByRole("dialog");
    expect(screen.getByLabelText("源用例").textContent).toBe("团队用例");
    expect(nameInput().value).toBe("团队用例 (副本)");
    expect(folderTrigger().textContent).toBe("未分组");
  });

  // DR 批1 终审修复：源目录已不存在时缺省提交必败（主进程报「目录不存在」）
  it("源用例的目录已不在目录列表里：列表到手后初值按「未分组」，不改直接提交发 folderId: null", async () => {
    vi.mocked(UitestApi.caseDuplicate).mockResolvedValue(createdRow());
    // 源在「支付」（id=4），列表里只有「结算」
    renderDialog({ folders: [SETTLE] });
    await folderShows("未分组");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(1, {
        name: "登录冒烟 (副本)",
        folderId: null,
      }),
    );
  });

  it("目录列表还没到手时不误判：触发器先显示占位（不当成「未分组」），列表到了且源目录在其中就显示源目录", async () => {
    const pending = deferred<UitestFolderRow[]>();
    renderDialog({ pendingFolders: pending.promise });
    await screen.findByRole("dialog");
    expect(folderTrigger().textContent).toContain("选择目录");
    expect(folderTrigger().textContent).not.toContain("未分组");
    await act(async () => {
      pending.resolve([PAY]);
    });
    await folderShows("支付");
  });

  it("用户在列表到手前已经改选了目录：列表到了不再按源目录重算，用户的选择留着", async () => {
    vi.mocked(UitestApi.caseDuplicate).mockResolvedValue(createdRow());
    const pending = deferred<UitestFolderRow[]>();
    renderDialog({ pendingFolders: pending.promise });
    await screen.findByRole("dialog");
    // 列表没到，用户先选了「未分组」（此刻唯一可选项）
    await selectOption(folderTrigger(), "未分组");
    await act(async () => {
      pending.resolve([PAY]);
    });
    await waitFor(() =>
      expect(queryClient.getQueryState(["uitest", "folders", 7])?.data).toEqual(
        [PAY],
      ),
    );
    expect(folderTrigger().textContent).toBe("未分组");
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledWith(1, {
        name: "登录冒烟 (副本)",
        folderId: null,
      }),
    );
  });

  it("名称框里按回车即「确定」；输入法组合中的回车是在选字，不提交", async () => {
    const pending = deferred<UitestCaseRow>();
    vi.mocked(UitestApi.caseDuplicate).mockReturnValue(pending.promise);
    renderDialog();
    fireEvent.keyDown(nameInput(), { key: "Enter", isComposing: true });
    expect(UitestApi.caseDuplicate).not.toHaveBeenCalled();
    fireEvent.keyDown(nameInput(), { key: "Enter" });
    await waitFor(() =>
      expect(UitestApi.caseDuplicate).toHaveBeenCalledTimes(1),
    );
    // 在途中再按回车：提交函数自己的在途闸拦着，不发第二个
    fireEvent.keyDown(nameInput(), { key: "Enter" });
    expect(UitestApi.caseDuplicate).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.resolve(createdRow());
    });
  });
});
