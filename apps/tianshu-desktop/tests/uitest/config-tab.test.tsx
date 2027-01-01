// @vitest-environment jsdom
/**
 * 用例详情页「配置」标签页 ConfigTab（DR 批3 Task 11；规格 DR45、DR73，裁定
 * B3-12）：Task 8 的草稿 CaseConfigDraft 之上的受控表单——所有改动经
 * onChange(下一份草稿)，组件自己不留副本。用有状态的夹具挂载（草稿存在夹具的
 * state 里，onChange 同时记进 mock），所以「填两下」「加一行再填」都走得通。
 * - 六个分组：运行（三个开关 / 下拉）、浏览器（视口预设 + 自定义宽高、语言、
 *   时区）、变量（名称 + 多个值的表格）、数据集（列由用户添加的表格）、网络模拟
 *   （规则：方法 / 地址 / 行为，第二行按行为出状态码、延时、次数、响应体或中断
 *   方式）、HAR（开关 + 已录文件）。只读（查看态、团队只读行）控件一律禁用、
 *   不出「粘贴 JSON 导入」。
 * - 校验项只管呈现：issues 给到哪一行，那一行出问题的控件 aria-invalid="true"、
 *   行下出那条文案（文案键来自 lib/case-config 的 validateConfigDraft）。
 * - 「再加一个值」把该行置成 isArray: true（Task 8：写回才落数组）；新加的行用
 *   newRowId()；数据集的空格是 undefined（控制器裁定：表单从不往格里写 ""）。
 * - 两个出口：「查看 JSON」的对话框文本等于 configDraftToJson(value)；「粘贴
 *   JSON 导入」合法才发 onChange 并关框，非法留在框里显示原因（core
 *   parseCaseConfig 的报错）。配置解析不了（brokenRaw）时不出表单，只出说明与
 *   原文——brokenRaw 只可能来自库内值，粘贴导入不往 onChange 发坏草稿。
 * - 终审修复波：变量名 / 列名格式不对的标红（C-03）、HAR 文件列表的取数状态
 *   （C-04）、查看态「查看 JSON」的库内原文（C-05）、两句旁注（C-06）、列头包裹是
 *   span（C-09）、出错行文案的 id 不带变量名（C-10）。
 * Radix Dialog / Select 交互桩与 selectOption 在 case-table-test-utils；真实
 * i18n（zh-CN）据成品文案断言；仓库未装 jest-dom，断言直读 DOM。
 */
import { useState } from "react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  ModelApi,
  type ModelRecord,
} from "../../src-react/domains/ai/api/model.api";
import type { UitestHarFile } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { ConfigTab } from "../../src-react/domains/ai/uitest/components/case-detail/config-tab";
import {
  configDraftFromJson,
  configDraftToJson,
  emptyConfigDraft,
  validateConfigDraft,
  type CaseConfigDraft,
  type ConfigIssue,
} from "../../src-react/domains/ai/uitest/lib/case-config";
import {
  installRadixStubs,
  removeRadixStubs,
  selectOption,
} from "./case-table-test-utils";
import "../../src-react/i18n";

// Radix Dialog / Select 在 jsdom 的交互桩（case-table-test-utils）
beforeAll(installRadixStubs);
afterAll(removeRadixStubs);
afterEach(cleanup);

// AI 判定批 4：AiGroup 挂 useQuery（模型下拉取数 ModelApi.listAll）——
// 全局桩到空列表（渲染不再触 IPC；模型下拉的用例按需 mockResolvedValueOnce
// 覆盖），文件收尾还原
const listAllSpy = vi.spyOn(ModelApi, "listAll").mockResolvedValue([]);
afterAll(() => {
  listAllSpy.mockRestore();
});

// —— 夹具 ——

interface HarnessProps {
  initial: CaseConfigDraft;
  readOnly?: boolean;
  harFiles?: readonly UitestHarFile[] | null;
  /** HAR 文件列表的取数状态（终审修复波 C-04）；不给 = 不出状态文案 */
  harStatus?: "loading" | "error" | "ready";
  onRetryHar?: () => void;
  onReplayHar?: (name: string) => void;
  onDeleteHar?: (name: string) => void;
  onClearHar?: () => void;
  /** 查看态「查看 JSON」显示的库内原文（终审修复波 C-05） */
  rawJson?: string | null;
  /** 页面保存被拦后带进来的校验项；缺省没有 */
  issuesOf?: (draft: CaseConfigDraft) => readonly ConfigIssue[];
}

/** 有状态挂载：草稿存在 state 里，onChange 同时记进 mock（受控组件的两个面都
 *  看得到：mock 收到什么、界面随后画成什么） */
function Harness({
  initial,
  readOnly = false,
  harFiles = null,
  harStatus,
  onRetryHar,
  onReplayHar,
  onDeleteHar,
  onClearHar,
  rawJson,
  issuesOf,
  onChange,
}: HarnessProps & { onChange: (next: CaseConfigDraft) => void }) {
  const [draft, setDraft] = useState(initial);
  const handleChange = (next: CaseConfigDraft) => {
    setDraft(next);
    onChange(next);
  };
  return (
    <ConfigTab
      value={draft}
      readOnly={readOnly}
      onChange={handleChange}
      issues={issuesOf?.(draft)}
      harFiles={harFiles}
      harStatus={harStatus}
      onRetryHar={onRetryHar}
      onReplayHar={onReplayHar}
      onDeleteHar={onDeleteHar}
      onClearHar={onClearHar}
      rawJson={rawJson}
    />
  );
}

/** 挂载一份 ConfigTab：initial 缺省是空草稿；返回 onChange 的 mock */
function renderTab(props: Partial<HarnessProps> = {}) {
  const onChange = vi.fn<(next: CaseConfigDraft) => void>();
  // AiGroup 的 useQuery（模型下拉）需要 QueryClientProvider——每个用例
  // 一个新客户端（查询缓存不跨用例，mockResolvedValueOnce 的桩按用例消费）
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <Harness
        {...props}
        initial={props.initial ?? emptyConfigDraft()}
        onChange={onChange}
      />
    </QueryClientProvider>,
  );
  return onChange;
}

/** 最近一次 onChange 收到的草稿 */
function lastDraft(onChange: ReturnType<typeof renderTab>): CaseConfigDraft {
  const calls = onChange.mock.calls;
  const last = calls[calls.length - 1];
  if (last === undefined) throw new Error("onChange 没被调过");
  return last[0];
}

function disabled(element: HTMLElement): boolean {
  return (element as HTMLInputElement).disabled;
}

/** 数据集那张表（列头的查询要圈在它里面——变量表也有列头） */
function datasetTable(): HTMLElement {
  return screen.getByTestId("config-dataset-table");
}

const AT_11_04 = new Date(2026, 11, 21, 11, 4).toISOString();
const AT_08_30 = new Date(2026, 11, 20, 8, 30).toISOString();

/** 两个已录的 HAR 文件：1.5 KB 与 500 B，时间按本地时区的整点分 */
const HAR_FILES: UitestHarFile[] = [
  { name: "a.har", size: 1536, recordedAt: AT_11_04 },
  { name: "b.har", size: 500, recordedAt: AT_08_30 },
];

describe("ConfigTab（DR 批3 Task 11，DR45 / DR73，裁定 B3-12）", () => {
  it("空草稿、只读：七个分组标题依次是运行 / 浏览器 / 变量 / 数据集 / 网络模拟 / HAR / AI 判定；控件都是 disabled；有「查看 JSON」、没有「粘贴 JSON 导入」", () => {
    renderTab({ readOnly: true });
    expect(
      screen
        .getAllByRole("heading", { level: 3 })
        .map((node) => node.textContent),
    ).toEqual([
      "运行",
      "浏览器",
      "变量",
      "数据集",
      "网络模拟",
      "HAR",
      "AI 判定",
    ]);
    // 四个开关（批 4 加「AI 视觉复核」）、AI 判定组的两个模型下拉、语言与时区都在，且都禁用
    for (const name of [
      "失败即停",
      "每步截图",
      "录制网络到 HAR",
      "AI 视觉复核",
    ]) {
      expect(disabled(screen.getByRole("switch", { name }))).toBe(true);
    }
    for (const name of ["失败重试次数", "视口"]) {
      expect(disabled(screen.getByLabelText(name))).toBe(true);
    }
    for (const name of ["复核模型", "AI 断言模型"]) {
      expect(disabled(screen.getByLabelText(name))).toBe(true);
    }
    for (const name of ["语言", "时区"]) {
      expect(disabled(screen.getByLabelText(name))).toBe(true);
    }
    // 表格类分组的「添加」按钮都在、都禁用；删除按钮也禁用
    for (const name of ["添加变量", "添加列", "添加一行", "添加规则"]) {
      expect(disabled(screen.getByRole("button", { name }))).toBe(true);
    }
    expect(
      screen
        .getAllByRole("button")
        .filter((button) => !disabled(button))
        .map((button) => button.textContent),
    ).toEqual(["查看 JSON"]);
    expect(screen.queryByRole("button", { name: "粘贴 JSON 导入" })).toBeNull();
  });

  it("开关：点「每步截图」→ onChange 收到的草稿只有 stepScreenshots 变成 true；再点「失败即停」→ 在上一份的基础上只有 stopOnFailure 变成 false", () => {
    const onChange = renderTab();
    fireEvent.click(screen.getByRole("switch", { name: "每步截图" }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toEqual({
      ...emptyConfigDraft(),
      stepScreenshots: true,
    });
    fireEvent.click(screen.getByRole("switch", { name: "失败即停" }));
    expect(onChange.mock.calls[1][0]).toEqual({
      ...emptyConfigDraft(),
      stepScreenshots: true,
      stopOnFailure: false,
    });
  });

  it('重试下拉：选「2 次」→ retryCount 是 "2"（草稿其余不变）', async () => {
    const onChange = renderTab();
    await selectOption(screen.getByLabelText("失败重试次数"), "2 次");
    expect(onChange).toHaveBeenLastCalledWith({
      ...emptyConfigDraft(),
      retryCount: "2",
    });
  });

  it('视口：选「自定义」→ 出现宽、高两个输入框（预设时没有）；填 1440、900 → viewportPreset "custom" 与两个宽高', async () => {
    const onChange = renderTab();
    expect(screen.queryByLabelText("宽")).toBeNull();
    await selectOption(screen.getByLabelText("视口"), "自定义");
    fireEvent.change(screen.getByLabelText("宽"), {
      target: { value: "1440" },
    });
    fireEvent.change(screen.getByLabelText("高"), { target: { value: "900" } });
    expect(onChange).toHaveBeenLastCalledWith({
      ...emptyConfigDraft(),
      viewportPreset: "custom",
      viewportWidth: "1440",
      viewportHeight: "900",
    });
  });

  it("视口：选预设「1920 × 1080」→ viewportPreset 是预设键、宽高跟成预设尺寸，不出宽高输入框", async () => {
    const onChange = renderTab();
    await selectOption(screen.getByLabelText("视口"), "1920 × 1080");
    expect(onChange).toHaveBeenLastCalledWith({
      ...emptyConfigDraft(),
      viewportPreset: "1920x1080",
      viewportWidth: "1920",
      viewportHeight: "1080",
    });
    expect(screen.queryByLabelText("宽")).toBeNull();
    expect(screen.getByLabelText("视口").textContent).toBe("1920 × 1080");
  });

  it("语言与时区：文本框改动 → 草稿的 locale / timezone 跟着变", () => {
    const onChange = renderTab();
    fireEvent.change(screen.getByLabelText("语言"), {
      target: { value: "en-US" },
    });
    expect(lastDraft(onChange).locale).toBe("en-US");
    fireEvent.change(screen.getByLabelText("时区"), {
      target: { value: "Asia/Shanghai" },
    });
    expect(lastDraft(onChange).timezone).toBe("Asia/Shanghai");
  });

  it("两句旁注（终审修复波 C-06）：视口组下「截图基线按视口保存…」；语言 / 时区下「留空时沿用设置里的「UI 测试浏览器语言」…」——与设置面板里那一项同一个叫法", () => {
    renderTab();
    const viewportHint = screen.getByText(
      "截图基线按视口保存。改了视口，已有的基线就对不上，需要重新捕获。",
    );
    const localeHint = screen.getByText(
      "留空时沿用设置里的「UI 测试浏览器语言」；时区留空时用浏览器的默认时区。",
    );
    // 旁注是说明文字（与「每步截图」的提示同款样式），不挂在任何控件上
    expect(viewportHint.tagName).toBe("P");
    expect(localeHint.tagName).toBe("P");
    expect(
      screen.getByLabelText("时区").getAttribute("aria-describedby"),
    ).toBeNull();
    expect(
      screen.getByLabelText("语言").getAttribute("aria-describedby"),
    ).toBeNull();
  });

  it('变量与出错行：「添加变量」两行、填上同名同值；校验给第二行一条 varNameDuplicate → 第二行名称框 aria-invalid="true"、行下出那条文案，第一行不标', () => {
    const onChange = renderTab({ issuesOf: validateConfigDraft });
    fireEvent.click(screen.getByRole("button", { name: "添加变量" }));
    fireEvent.click(screen.getByRole("button", { name: "添加变量" }));
    let rows = screen.getAllByTestId("config-var-row");
    expect(rows).toHaveLength(2);
    fireEvent.change(within(rows[0]).getByLabelText("名称"), {
      target: { value: "base" },
    });
    fireEvent.change(within(rows[0]).getByLabelText("值"), {
      target: { value: "https://a.example.com" },
    });
    rows = screen.getAllByTestId("config-var-row");
    fireEvent.change(within(rows[1]).getByLabelText("名称"), {
      target: { value: "base" },
    });
    fireEvent.change(within(rows[1]).getByLabelText("值"), {
      target: { value: "https://b.example.com" },
    });
    // 页面保存被拦后带进来的就是这一条（lib 的校验：指第二行的 id）
    expect(validateConfigDraft(lastDraft(onChange))).toEqual([
      {
        rowId: lastDraft(onChange).vars[1].id,
        messageKey: "uitest:config.issue.varNameDuplicate",
      },
    ]);
    rows = screen.getAllByTestId("config-var-row");
    const second = within(rows[1]).getByLabelText("名称");
    expect(second.getAttribute("aria-invalid")).toBe("true");
    expect(
      within(rows[0]).getByLabelText("名称").getAttribute("aria-invalid"),
    ).toBeNull();
    const message = screen.getByText("名称与另一个变量重复");
    // 文案垫在第二行下面（紧随其后的一行），第一行下面没有
    expect(rows[1].nextElementSibling?.contains(message)).toBe(true);
    expect(rows[0].nextElementSibling).toBe(rows[1]);
    expect(second.getAttribute("aria-describedby")).toBe(message.id);
  });

  it('变量的名称格式不对（终审修复波 C-03 / C-10）：库内 {"my-var":"x"} 读出的行报 nameInvalid → 名称框 aria-invalid、行下出文案；aria-describedby 的 id 不带变量名（行 id 是 var:my-var，id 另取）', () => {
    const initial = configDraftFromJson('{"vars":{"my-var":"x","ok":"y"}}');
    renderTab({ initial, issuesOf: validateConfigDraft });
    const rows = screen.getAllByTestId("config-var-row");
    expect(
      within(rows[0]!).getByLabelText("名称").getAttribute("aria-invalid"),
    ).toBe("true");
    const message = screen.getByText("名称只能用字母、数字和下划线");
    expect(rows[0]!.nextElementSibling?.contains(message)).toBe(true);
    const describedBy = within(rows[0]!)
      .getByLabelText("名称")
      .getAttribute("aria-describedby")!;
    expect(describedBy).toBe(message.id);
    expect(describedBy).not.toContain("my-var");
    expect(
      within(rows[1]!).getByLabelText("名称").getAttribute("aria-invalid"),
    ).toBeNull();
  });

  it("变量：「再加一个值」多一个值框、该行置成 isArray: true；填两个值都在草稿里；删掉一个值框后值也删", () => {
    const onChange = renderTab();
    fireEvent.click(screen.getByRole("button", { name: "添加变量" }));
    const row = () => screen.getByTestId("config-var-row");
    expect(within(row()).getAllByLabelText("值")).toHaveLength(1);
    fireEvent.change(within(row()).getByLabelText("名称"), {
      target: { value: "ids" },
    });
    fireEvent.click(within(row()).getByRole("button", { name: "再加一个值" }));
    expect(within(row()).getAllByLabelText("值")).toHaveLength(2);
    expect(lastDraft(onChange).vars[0]).toMatchObject({
      name: "ids",
      values: ["", ""],
      isArray: true,
    });
    const valueBoxes = within(row()).getAllByLabelText("值");
    fireEvent.change(valueBoxes[0], { target: { value: "a" } });
    fireEvent.change(within(row()).getAllByLabelText("值")[1], {
      target: { value: "b" },
    });
    expect(lastDraft(onChange).vars[0]).toMatchObject({
      values: ["a", "b"],
      isArray: true,
    });
    fireEvent.click(within(row()).getAllByRole("button", { name: "删除" })[0]);
    expect(lastDraft(onChange).vars[0]).toMatchObject({
      values: ["a"],
      isArray: true,
    });
  });

  it("变量：删除一行 → 草稿里没有这一行；第一行没有「删除值」按钮（只有一个值时）", () => {
    const onChange = renderTab();
    fireEvent.click(screen.getByRole("button", { name: "添加变量" }));
    fireEvent.click(screen.getByRole("button", { name: "添加变量" }));
    expect(screen.getAllByTestId("config-var-row")).toHaveLength(2);
    const second = screen.getAllByTestId("config-var-row")[1];
    // 只有一个值：行上只有「删除行」那一个按钮
    expect(
      within(second).getAllByRole("button", { name: "删除" }),
    ).toHaveLength(1);
    fireEvent.click(within(second).getByRole("button", { name: "删除" }));
    expect(screen.getAllByTestId("config-var-row")).toHaveLength(1);
    expect(lastDraft(onChange).vars).toHaveLength(1);
  });

  it("数据集：「添加列」后表头多一列；「添加一行」后多一行，新格是 undefined（这一行不带这个变量）；清空格也是 undefined", () => {
    const onChange = renderTab();
    const headers = () => within(datasetTable()).getAllByRole("columnheader");
    const headersBefore = headers().length;
    fireEvent.click(screen.getByRole("button", { name: "添加列" }));
    expect(headers()).toHaveLength(headersBefore + 1);
    fireEvent.change(screen.getByLabelText("第 1 列"), {
      target: { value: "user" },
    });
    expect(screen.queryAllByTestId("config-dataset-row")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "添加一行" }));
    expect(screen.getAllByTestId("config-dataset-row")).toHaveLength(1);
    expect(lastDraft(onChange).datasets).toEqual({
      columns: ["user"],
      rows: [[undefined]],
    });
    fireEvent.change(screen.getByLabelText("user"), {
      target: { value: "u1" },
    });
    expect(lastDraft(onChange).datasets.rows).toEqual([["u1"]]);
    fireEvent.change(screen.getByLabelText("user"), { target: { value: "" } });
    expect(lastDraft(onChange).datasets.rows).toEqual([[undefined]]);
  });

  it("数据集：加两列两行 → 列头三个（两列加操作列）、两行；删掉第一列 → 列与两行里的格一起删；删掉第一行 → 剩一行；没有列时「添加一行」禁用", () => {
    const onChange = renderTab();
    expect(disabled(screen.getByRole("button", { name: "添加一行" }))).toBe(
      true,
    );
    fireEvent.click(screen.getByRole("button", { name: "添加列" }));
    fireEvent.click(screen.getByRole("button", { name: "添加列" }));
    expect(disabled(screen.getByRole("button", { name: "添加一行" }))).toBe(
      false,
    );
    fireEvent.click(screen.getByRole("button", { name: "添加一行" }));
    fireEvent.click(screen.getByRole("button", { name: "添加一行" }));
    const headers = () => within(datasetTable()).getAllByRole("columnheader");
    expect(headers()).toHaveLength(3);
    expect(screen.getAllByTestId("config-dataset-row")).toHaveLength(2);
    expect(lastDraft(onChange).datasets).toEqual({
      columns: ["", ""],
      rows: [
        [undefined, undefined],
        [undefined, undefined],
      ],
    });
    // 列头的「删除」在各自的列头里：第一个列头删的是第一列
    fireEvent.click(within(headers()[0]).getByRole("button", { name: "删除" }));
    expect(headers()).toHaveLength(2);
    expect(lastDraft(onChange).datasets).toEqual({
      columns: [""],
      rows: [[undefined], [undefined]],
    });
    const firstRow = screen.getAllByTestId("config-dataset-row")[0];
    fireEvent.click(within(firstRow).getByRole("button", { name: "删除" }));
    expect(screen.getAllByTestId("config-dataset-row")).toHaveLength(1);
    expect(lastDraft(onChange).datasets.rows).toEqual([[undefined]]);
  });

  it("数据集的列名重复：校验给一条 datasetColumnDuplicate → 重名的两个列头输入框都 aria-invalid、表下出「列名重复」", () => {
    const initial = emptyConfigDraft();
    initial.datasets = { columns: ["user", "user"], rows: [] };
    renderTab({ initial, issuesOf: validateConfigDraft });
    const nameBoxes = screen.getAllByLabelText(/^第 \d+ 列$/);
    expect(nameBoxes).toHaveLength(2);
    expect(nameBoxes.map((box) => box.getAttribute("aria-invalid"))).toEqual([
      "true",
      "true",
    ]);
    expect(screen.getByText("列名重复")).toBeTruthy();
  });

  it("数据集的列有值没起名：校验给 datasetColumnNameRequired → 那一列的列头输入框 aria-invalid、aria-describedby 指向表下「请填写列名」；没值的空列不标；起了名就不报", () => {
    const initial = emptyConfigDraft();
    initial.datasets = {
      columns: ["", "user", ""],
      rows: [["u1", "u2", undefined]],
    };
    const onChange = renderTab({ initial, issuesOf: validateConfigDraft });
    // 列头里的输入框（最后一个列头是操作列，没有输入框）
    const headerBoxes = () =>
      within(datasetTable())
        .getAllByRole("columnheader")
        .map((header) => within(header).queryByRole("textbox"))
        .filter((box): box is HTMLElement => box !== null);
    expect(
      headerBoxes().map((box) => box.getAttribute("aria-invalid")),
    ).toEqual(["true", null, null]);
    const message = screen.getByText("请填写列名");
    expect(headerBoxes()[0].getAttribute("aria-describedby")).toBe(message.id);
    // 给第一列起名：校验回空，列头不再标
    fireEvent.change(headerBoxes()[0], { target: { value: "name" } });
    expect(validateConfigDraft(lastDraft(onChange))).toEqual([]);
    expect(
      headerBoxes().map((box) => box.getAttribute("aria-invalid")),
    ).toEqual([null, null, null]);
    expect(screen.queryByText("请填写列名")).toBeNull();
  });

  it("数据集的列名格式不对（终审修复波 C-03 / C-09）：校验给 nameInvalid（rowId 是 column:<下标>）→ 那一列的列头输入框 aria-invalid、aria-describedby 指向表下「名称只能用字母、数字和下划线」；列头里的包裹是 span 不是 div（th 里不放块级）", () => {
    const initial = configDraftFromJson(
      '{"datasets":[{"ok":"1","my-col":"2"}]}',
    );
    const onChange = renderTab({ initial, issuesOf: validateConfigDraft });
    const headerBoxes = () =>
      within(datasetTable())
        .getAllByRole("columnheader")
        .map((header) => within(header).queryByRole("textbox"))
        .filter((box): box is HTMLElement => box !== null);
    expect(
      headerBoxes().map((box) => box.getAttribute("aria-invalid")),
    ).toEqual([null, "true"]);
    const message = screen.getByText("名称只能用字母、数字和下划线");
    expect(headerBoxes()[1]!.getAttribute("aria-describedby")).toBe(message.id);
    expect(headerBoxes()[1]!.parentElement?.tagName).toBe("SPAN");
    // 改成合法的列名：不报、不标
    fireEvent.change(headerBoxes()[1]!, { target: { value: "my_col" } });
    expect(validateConfigDraft(lastDraft(onChange))).toEqual([]);
    expect(headerBoxes()[1]!.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByText("名称只能用字母、数字和下划线")).toBeNull();
  });

  it("网络规则：「添加规则」→ 行为默认「返回」、状态码默认 200、方法默认「任意方法」；切「中断」→ 出中断方式、不出状态码与响应体", async () => {
    const onChange = renderTab();
    fireEvent.click(screen.getByRole("button", { name: "添加规则" }));
    const row = screen.getByTestId("config-mock-row");
    expect(within(row).getByLabelText("行为").textContent).toBe("返回");
    expect(within(row).getByLabelText("方法").textContent).toBe("任意方法");
    expect(within(row).getByLabelText("状态码")).toHaveProperty("value", "200");
    expect(within(row).getByLabelText("地址")).toHaveProperty("value", "");
    const added = lastDraft(onChange);
    expect(added.netMocks).toHaveLength(1);
    expect(added.netMocks[0]).toMatchObject({
      urlPattern: "",
      method: "",
      mode: "respond",
      status: "200",
      body: "",
      delayMs: "",
      times: "",
      extra: {},
    });
    expect(typeof added.netMocks[0].id).toBe("string");
    await selectOption(
      within(screen.getByTestId("config-mock-row")).getByLabelText("行为"),
      "中断",
    );
    const aborted = screen.getByTestId("config-mock-row");
    expect(within(aborted).queryByLabelText("状态码")).toBeNull();
    expect(within(aborted).queryByLabelText("响应体")).toBeNull();
    expect(within(aborted).queryByLabelText("延时（毫秒）")).toBeNull();
    expect(within(aborted).getByLabelText("中断").textContent).toBe("连接被拒");
    expect(within(aborted).getByLabelText("次数")).toBeTruthy();
    expect(lastDraft(onChange).netMocks[0]).toMatchObject({ mode: "abort" });
  });

  it("网络规则：填地址、选方法 POST、状态码 201、延时、次数、响应体 → 都进草稿；删除规则 → 没有这一行", async () => {
    const onChange = renderTab();
    fireEvent.click(screen.getByRole("button", { name: "添加规则" }));
    const row = () => screen.getByTestId("config-mock-row");
    fireEvent.change(within(row()).getByLabelText("地址"), {
      target: { value: "**/api/**" },
    });
    await selectOption(within(row()).getByLabelText("方法"), "POST");
    fireEvent.change(within(row()).getByLabelText("状态码"), {
      target: { value: "201" },
    });
    fireEvent.change(within(row()).getByLabelText("延时（毫秒）"), {
      target: { value: "500" },
    });
    fireEvent.change(within(row()).getByLabelText("次数"), {
      target: { value: "3" },
    });
    fireEvent.change(within(row()).getByLabelText("响应体"), {
      target: { value: "{}" },
    });
    expect(lastDraft(onChange).netMocks[0]).toMatchObject({
      urlPattern: "**/api/**",
      method: "POST",
      status: "201",
      delayMs: "500",
      times: "3",
      body: "{}",
    });
    fireEvent.click(within(row()).getByRole("button", { name: "删除" }));
    expect(screen.queryByTestId("config-mock-row")).toBeNull();
    expect(lastDraft(onChange).netMocks).toEqual([]);
  });

  it("网络规则出错行：issues 给状态码与延时两条 → 状态码框、延时框各自 aria-invalid，规则下出两条文案", () => {
    const initial = emptyConfigDraft();
    initial.netMocks = [
      {
        id: "mock:0",
        urlPattern: "**/x",
        method: "",
        mode: "respond",
        status: "99",
        body: "",
        delayMs: "-1",
        abortMode: "connectionrefused",
        times: "",
        extra: {},
      },
    ];
    renderTab({
      initial,
      issuesOf: validateConfigDraft,
    });
    const row = screen.getByTestId("config-mock-row");
    expect(
      within(row).getByLabelText("状态码").getAttribute("aria-invalid"),
    ).toBe("true");
    expect(
      within(row).getByLabelText("延时（毫秒）").getAttribute("aria-invalid"),
    ).toBe("true");
    expect(
      within(row).getByLabelText("地址").getAttribute("aria-invalid"),
    ).toBeNull();
    expect(within(row).getByText("状态码须是 100–599 的整数")).toBeTruthy();
    expect(within(row).getByText("延时须是不小于 0 的整数")).toBeTruthy();
  });

  it("HAR 组：harFiles 是 null → 只有开关，没有文件区", () => {
    renderTab();
    expect(screen.getByRole("switch", { name: "录制网络到 HAR" })).toBeTruthy();
    expect(screen.queryByTestId("config-har-files")).toBeNull();
    expect(screen.queryByText(/还没有录制的文件/)).toBeNull();
  });

  it("HAR 组：harFiles 是空数组 → 出「还没有录制的文件…」；点开关 → harReplay 变 true", () => {
    const onChange = renderTab({ harFiles: [] });
    expect(
      screen.getByText("还没有录制的文件。打开开关后运行一次就会有了。"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "录制网络到 HAR" }));
    expect(lastDraft(onChange).harReplay).toBe(true);
  });

  it('HAR 组：给两个文件 → 两行，各带时间与大小；有 onReplayHar 时每行有「回放并运行」，点第一行回 onReplayHar("a.har")', () => {
    const onReplayHar = vi.fn<(name: string) => void>();
    renderTab({ harFiles: HAR_FILES, onReplayHar });
    const rows = screen.getAllByTestId("config-har-file");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("a.har");
    expect(rows[0].textContent).toContain("2026-12-21 11:04");
    expect(rows[0].textContent).toContain("1.5 KB");
    expect(rows[1].textContent).toContain("b.har");
    expect(rows[1].textContent).toContain("2026-12-20 08:30");
    expect(rows[1].textContent).toContain("500 B");
    expect(
      within(rows[0]).getByRole("button", { name: "回放并运行" }),
    ).toBeTruthy();
    expect(
      within(rows[1]).getByRole("button", { name: "回放并运行" }),
    ).toBeTruthy();
    fireEvent.click(
      within(rows[0]).getByRole("button", { name: "回放并运行" }),
    );
    expect(onReplayHar).toHaveBeenCalledTimes(1);
    expect(onReplayHar).toHaveBeenCalledWith("a.har");
  });

  it("HAR 组：没给 onReplayHar → 文件行照出，但没有「回放并运行」", () => {
    renderTab({ harFiles: HAR_FILES });
    expect(screen.getAllByTestId("config-har-file")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "回放并运行" })).toBeNull();
  });

  it('HAR 组删除与清空（清欠批 2026-12-28）：给 onDeleteHar / onClearHar → 每行有「删除」、列表上方有「清空全部」；点第一行的删除回 onDeleteHar("a.har")；a11y 名带文件名', () => {
    const onDeleteHar = vi.fn<(name: string) => void>();
    const onClearHar = vi.fn<() => void>();
    renderTab({ harFiles: HAR_FILES, onDeleteHar, onClearHar });
    const rows = screen.getAllByTestId("config-har-file");
    expect(
      within(rows[0]).getByRole("button", { name: "删除 a.har" }),
    ).toBeTruthy();
    expect(
      within(rows[1]).getByRole("button", { name: "删除 b.har" }),
    ).toBeTruthy();
    fireEvent.click(
      within(rows[0]).getByRole("button", { name: "删除 a.har" }),
    );
    expect(onDeleteHar).toHaveBeenCalledTimes(1);
    expect(onDeleteHar).toHaveBeenCalledWith("a.har");
    fireEvent.click(screen.getByTestId("config-har-clear"));
    expect(onClearHar).toHaveBeenCalledTimes(1);
  });

  it("HAR 组：没给 onDeleteHar / onClearHar → 不出「删除」与「清空全部」", () => {
    renderTab({ harFiles: HAR_FILES, onReplayHar: vi.fn() });
    expect(screen.queryByRole("button", { name: "删除 a.har" })).toBeNull();
    expect(screen.queryByTestId("config-har-clear")).toBeNull();
  });

  it("HAR 文件列表的取数状态（终审修复波 C-04）：loading → 「正在读取 HAR 文件…」、不出空态文案；error → 「HAR 文件列表读取失败。」+「重试」回 onRetryHar；ready 且空才出「还没有录制的文件…」", () => {
    // 页面取数在途 / 失败时 harFiles 是 []（没有数据）——不能被折成「还没有录制的文件」
    renderTab({ harFiles: [], harStatus: "loading" });
    expect(screen.getByTestId("config-har-status").textContent).toBe(
      "正在读取 HAR 文件…",
    );
    expect(screen.queryByText(/还没有录制的文件/)).toBeNull();
    cleanup();
    const onRetryHar = vi.fn<() => void>();
    renderTab({ harFiles: [], harStatus: "error", onRetryHar });
    expect(screen.getByTestId("config-har-status").textContent).toContain(
      "HAR 文件列表读取失败。",
    );
    expect(screen.queryByText(/还没有录制的文件/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(onRetryHar).toHaveBeenCalledTimes(1);
    cleanup();
    renderTab({ harFiles: [], harStatus: "ready" });
    expect(screen.getByText(/还没有录制的文件/)).toBeTruthy();
    expect(screen.queryByTestId("config-har-status")).toBeNull();
    expect(screen.queryByRole("button", { name: "重试" })).toBeNull();
  });

  it('配置解析不了（Review Focus 2）：brokenRaw 是 "{oops" → 出「配置无法解析」与原文，不出表单；可编辑时仍有「粘贴 JSON 导入」、没有「查看 JSON」', () => {
    renderTab({ initial: configDraftFromJson("{oops") });
    expect(screen.getByTestId("config-broken-message").textContent).toMatch(
      /^配置无法解析：.*非合法 JSON/,
    );
    expect(screen.getByTestId("config-broken-raw").textContent).toBe("{oops");
    expect(screen.queryAllByRole("heading")).toHaveLength(0);
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.queryAllByRole("switch")).toHaveLength(0);
    expect(screen.getByRole("button", { name: "粘贴 JSON 导入" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "查看 JSON" })).toBeNull();
  });

  it("配置解析不了且只读：只有说明与原文，没有任何按钮；说明带 core 校验失败的原因", () => {
    renderTab({
      initial: configDraftFromJson('{"retryCount":9}'),
      readOnly: true,
    });
    expect(screen.getByTestId("config-broken-raw").textContent).toBe(
      '{"retryCount":9}',
    );
    expect(screen.getByTestId("config-broken-message").textContent).toMatch(
      /^配置无法解析：.*校验失败/,
    );
    expect(screen.queryAllByRole("button")).toHaveLength(0);
  });

  it("配置解析不了时粘贴导入合法 JSON → 换成解出的草稿（brokenRaw 是 null），界面回到表单", () => {
    const onChange = renderTab({ initial: configDraftFromJson("{oops") });
    fireEvent.click(screen.getByRole("button", { name: "粘贴 JSON 导入" }));
    fireEvent.change(screen.getByTestId("config-import-text"), {
      target: { value: '{"retryCount":1}' },
    });
    fireEvent.click(screen.getByTestId("config-import-submit"));
    expect(onChange).toHaveBeenCalledWith(
      configDraftFromJson('{"retryCount":1}'),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.getByRole("heading", { level: 3, name: "运行" }),
    ).toBeTruthy();
  });

  it("粘贴导入：合法 JSON → onChange 收到由它解出的草稿（brokenRaw 是 null）、对话框关掉；空文本时「导入」禁用", () => {
    const onChange = renderTab({
      initial: { ...emptyConfigDraft(), retryCount: "1" },
    });
    fireEvent.click(screen.getByRole("button", { name: "粘贴 JSON 导入" }));
    const dialog = screen.getByRole("dialog");
    expect(
      within(dialog).getByRole("heading", { name: "粘贴 JSON 导入" }),
    ).toBeTruthy();
    expect(disabled(screen.getByTestId("config-import-submit"))).toBe(true);
    fireEvent.change(screen.getByTestId("config-import-text"), {
      target: { value: '{"retryCount":2,"vars":{"env":"staging"}}' },
    });
    expect(disabled(screen.getByTestId("config-import-submit"))).toBe(false);
    fireEvent.click(screen.getByTestId("config-import-submit"));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0][0]).toEqual(
      configDraftFromJson('{"retryCount":2,"vars":{"env":"staging"}}'),
    );
    expect(onChange.mock.calls[0][0].brokenRaw).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("粘贴导入：非法 JSON → 对话框留着并显示原因（core 的报错文案），onChange 没被调；改成合法的再导能成", () => {
    const onChange = renderTab();
    fireEvent.click(screen.getByRole("button", { name: "粘贴 JSON 导入" }));
    fireEvent.change(screen.getByTestId("config-import-text"), {
      target: { value: "{oops" },
    });
    fireEvent.click(screen.getByTestId("config-import-submit"));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByTestId("config-import-invalid").textContent).toMatch(
      /^导入失败：.*非合法 JSON/,
    );
    fireEvent.change(screen.getByTestId("config-import-text"), {
      target: { value: '{"retryCount":1}' },
    });
    fireEvent.click(screen.getByTestId("config-import-submit"));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(lastDraft(onChange).retryCount).toBe("1");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("粘贴导入：过不了 schema 的 JSON（retryCount: 9）同样留在对话框里，原因是校验失败", () => {
    const onChange = renderTab();
    fireEvent.click(screen.getByRole("button", { name: "粘贴 JSON 导入" }));
    fireEvent.change(screen.getByTestId("config-import-text"), {
      target: { value: '{"retryCount":9}' },
    });
    fireEvent.click(screen.getByTestId("config-import-submit"));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("config-import-invalid").textContent).toMatch(
      /^导入失败：.*校验失败/,
    );
  });

  it("查看 JSON：对话框里的文本等于 configDraftToJson(value)", () => {
    const value = configDraftFromJson(
      '{"retryCount":1,"vars":{"env":"staging"},"futureKey":{"a":1}}',
    );
    renderTab({ initial: value });
    fireEvent.click(screen.getByRole("button", { name: "查看 JSON" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByTestId("config-json-text")).toHaveProperty(
      "value",
      configDraftToJson(value),
    );
  });

  it("查看态给了 rawJson（终审修复波 C-05）：「查看 JSON」显示库内原文——排版与显式写的键都原样，不是草稿往返文本；编辑态不给、照旧", () => {
    const raw =
      '{\n  "stopOnFailure": true,\n  "datasets": [{ "a": "1" }, {}]\n}';
    renderTab({
      initial: configDraftFromJson(raw),
      rawJson: raw,
      readOnly: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "查看 JSON" }));
    expect(screen.getByTestId("config-json-text")).toHaveProperty("value", raw);
    cleanup();
    // 没给 rawJson（编辑态）：草稿往返文本——显式 true 的 stopOnFailure 与空行 {} 被抹平
    renderTab({ initial: configDraftFromJson(raw) });
    fireEvent.click(screen.getByRole("button", { name: "查看 JSON" }));
    expect(screen.getByTestId("config-json-text")).toHaveProperty(
      "value",
      '{"datasets":[{"a":"1"}]}',
    );
  });

  it('查看态给的 rawJson 是空串（复审补修 S-8）：库内 configJson 为 "" 与 null 等价——显示草稿文本 {}，不是空白框', () => {
    renderTab({
      initial: configDraftFromJson(""),
      rawJson: "",
      readOnly: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "查看 JSON" }));
    expect(screen.getByTestId("config-json-text")).toHaveProperty(
      "value",
      "{}",
    );
  });

  it("表单盖不住的键：extra 里有一个键 → 出「另有 1 个键…」那一句，带上键名；没有 extra 时不出", () => {
    renderTab({
      initial: { ...emptyConfigDraft(), extra: { futureKey: { a: 1 } } },
    });
    expect(screen.getByTestId("config-extra-keys").textContent).toBe(
      "另有 1 个键不由这个表单管理，保存时原样保留：futureKey",
    );
    cleanup();
    renderTab();
    expect(screen.queryByTestId("config-extra-keys")).toBeNull();
  });

  // —— AI 判定组（AI 判定批 4，spec 2026-12-31-uitest-llm-judgment §5 编辑
  // 组）：第七组「AI 判定」——reviewEnabled 开关 + reviewModelId /
  // assertModelId 两个模型 Select（空=跟随全局默认、选项是启用中的模型）；
  // 读 / 写 / 校验的纯函数面（wire、validateConfigDraft、aiReviewEnabled）在
  // case-config.test 的「ai 段」组 ——
  const modelRow = (
    id: number,
    overrides: Partial<ModelRecord> = {},
  ): ModelRecord => ({
    id,
    providerId: 21,
    modelId: `m-${id}`,
    name: `模型${id}`,
    enabled: true,
    type: "llm",
    createdAt: "2026-12-31T00:00:00.000Z",
    updatedAt: "2026-12-31T00:00:00.000Z",
    ...overrides,
  });

  it("AI 判定组：点「AI 视觉复核」→ 草稿只有 ai.reviewEnabled 变 true；再点回 false", () => {
    const onChange = renderTab();
    fireEvent.click(screen.getByRole("switch", { name: "AI 视觉复核" }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...emptyConfigDraft(),
      ai: { reviewEnabled: true, reviewModelId: null, assertModelId: null },
    });
    fireEvent.click(screen.getByRole("switch", { name: "AI 视觉复核" }));
    expect(onChange).toHaveBeenLastCalledWith({
      ...emptyConfigDraft(),
      ai: { reviewEnabled: false, reviewModelId: null, assertModelId: null },
    });
  });

  it("AI 判定组的模型下拉：选项 = 跟随全局默认 + 启用中的模型（禁用的不进）；选择写行 id、切回默认写 null", async () => {
    vi.mocked(ModelApi.listAll).mockResolvedValueOnce([
      modelRow(9, { name: "主力模型" }),
      modelRow(10, { name: "停用模型", enabled: false }),
    ]);
    const onChange = renderTab();
    // 复核模型：选启用中的「主力模型」→ 草稿 ai.reviewModelId = 9
    await selectOption(screen.getByLabelText("复核模型"), "主力模型");
    expect(onChange).toHaveBeenLastCalledWith({
      ...emptyConfigDraft(),
      ai: { reviewEnabled: false, reviewModelId: 9, assertModelId: null },
    });
    // 切回「跟随全局默认」→ null（空值写回不落键的草稿态）
    await selectOption(screen.getByLabelText("复核模型"), "跟随全局默认");
    expect(onChange).toHaveBeenLastCalledWith({
      ...emptyConfigDraft(),
      ai: { reviewEnabled: false, reviewModelId: null, assertModelId: null },
    });
    // AI 断言模型同款
    await selectOption(screen.getByLabelText("AI 断言模型"), "主力模型");
    expect(onChange).toHaveBeenLastCalledWith({
      ...emptyConfigDraft(),
      ai: { reviewEnabled: false, reviewModelId: null, assertModelId: 9 },
    });
  });

  it("AI 判定组：两个模型下拉的当前值按显示名显示（name 非空白优先）", async () => {
    vi.mocked(ModelApi.listAll).mockResolvedValueOnce([
      modelRow(9, { name: "主力模型" }),
    ]);
    renderTab({
      initial: {
        ...emptyConfigDraft(),
        ai: { reviewEnabled: true, reviewModelId: 9, assertModelId: 9 },
      },
    });
    // 当前值显示的是显示名——useQuery 的取数回来后触发器才显示它（初渲染
    // 时数据未到，显示 id；断言等取数回来再比对）
    await waitFor(() => {
      expect(screen.getByLabelText("复核模型").textContent).toBe("主力模型");
      expect(screen.getByLabelText("AI 断言模型").textContent).toBe("主力模型");
    });
    // 开关停在开（读侧映射：显式 true 才开）
    expect(
      (
        screen.getByRole("switch", { name: "AI 视觉复核" }) as HTMLButtonElement
      ).getAttribute("aria-checked"),
    ).toBe("true");
  });
});
