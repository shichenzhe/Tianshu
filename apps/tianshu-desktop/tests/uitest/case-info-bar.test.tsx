// @vitest-environment jsdom
/**
 * 用例详情页的信息条 InfoBar、信息表单 InfoForm（DR 批3 Task 10；规格 DR40、
 * DR41、DR43，裁定 B3-17）与相对时间纯函数 relativeTimeKey（DR40 的
 * 「x 由 <来源> 修改」）：
 * - InfoBar：一行「目录、优先级、入口地址、登录态凭据、标签、已启用 / 已停用、
 *   {{相对时间}}由{{来源}}修改」，末尾「编辑信息」（canEdit=false 时不出）；各格的
 *   空值各有去处（未分组 / — / 无（匿名重放）/ 没有来源就不出「修改」那一句）；
 * - 描述（DR41）默认一行，超过一行才出「展开 / 收起」。「超过一行」按实际量测判
 *   （单行截断后 scrollHeight > clientHeight；控制器裁定）：jsdom 的量测值恒为 0，
 *   测试给描述元素的布局量测打桩；元素尺寸变了重量一次走 ResizeObserver——jsdom
 *   没有这个构造器，组件要守得住缺失（本文件的 InfoBar 用例都不装它），有的那条
 *   用例自己装一个假的；
 * - InfoForm：七个字段（名称 / 目录 / 优先级 / 入口地址 / 描述 / 标签 / 登录态
 *   凭据），改动经 onChange 回调补丁；两个下拉的可见标签是「目录」「优先级」
 *   （B3-17：复用 create.folder / create.priority，不再是「编辑目录」「编辑优先级」）；
 * - relativeTimeKey：五档各一条，外加档位边界。
 * 真实 i18n（zh-CN）据成品文案断言；仓库未装 jest-dom，断言直读 DOM。
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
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
import type {
  UitestCredentialRow,
  UitestFolderRow,
} from "../../src-react/domains/ai/uitest/api/uitest.api";
import {
  InfoBar,
  InfoForm,
  type InfoBarProps,
  type InfoFormValue,
} from "../../src-react/domains/ai/uitest/components/case-detail/info-bar";
import { relativeTimeKey } from "../../src-react/domains/ai/uitest/lib/relative-time";
import {
  folder,
  installRadixStubs,
  removeRadixStubs,
  selectOption,
} from "./case-table-test-utils";
import "../../src-react/i18n";
import i18n from "i18next";

const NOW = new Date("2026-12-21T12:00:00.000Z").getTime();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// —— 描述元素的布局量测桩 ——

/** 描述元素的 scrollHeight / clientHeight：jsdom 里恒为 0，由用例按需改写 */
const metrics = { scrollHeight: 0, clientHeight: 0 };

type ProtoWithMetrics = { scrollHeight?: number; clientHeight?: number };

beforeAll(() => {
  const proto = window.HTMLElement.prototype as ProtoWithMetrics;
  Object.defineProperty(proto, "scrollHeight", {
    configurable: true,
    get: () => metrics.scrollHeight,
  });
  Object.defineProperty(proto, "clientHeight", {
    configurable: true,
    get: () => metrics.clientHeight,
  });
});

afterAll(() => {
  const proto = window.HTMLElement.prototype as ProtoWithMetrics;
  delete proto.scrollHeight;
  delete proto.clientHeight;
});

afterEach(() => {
  cleanup();
  metrics.scrollHeight = 0;
  metrics.clientHeight = 0;
});

// —— InfoBar ——

type InfoRow = InfoBarProps["row"];

const TWO_MINUTES_AGO = new Date(Date.now() - 2 * MINUTE - 5_000).toISOString();

function infoRow(overrides: Partial<InfoRow> = {}): InfoRow {
  return {
    description: null,
    baseUrl: null,
    credentialId: null,
    tagsJson: null,
    enabled: true,
    folderId: null,
    priority: null,
    updatedAt: TWO_MINUTES_AGO,
    ...overrides,
  };
}

function renderBar(overrides: Partial<InfoBarProps> = {}) {
  const props: InfoBarProps = {
    row: infoRow(),
    folderName: null,
    credentialName: null,
    source: null,
    canEdit: true,
    onEdit: () => {},
    ...overrides,
  };
  return render(<InfoBar {...props} />);
}

const LONG = "这是一段很长的说明，".repeat(30);

describe("InfoBar（DR 批3 Task 10，DR40 / DR41）", () => {
  it("信息条各项：目录名、P1、入口地址、凭据名、标签、已启用都在；两分钟前由 AI 修改；有「编辑信息」", () => {
    const onEdit = vi.fn();
    renderBar({
      row: infoRow({
        description: "登录冒烟",
        baseUrl: "/admin",
        credentialId: 7,
        tagsJson: JSON.stringify(["冒烟", "P1"]),
        enabled: true,
        folderId: 3,
        priority: 1,
        updatedAt: TWO_MINUTES_AGO,
      }),
      folderName: "登录流程",
      credentialName: "管理员账号",
      source: "ai",
      onEdit,
    });
    const bar = screen.getByTestId("case-info-bar");
    expect(within(bar).getByTestId("info-folder").textContent).toBe(
      "目录登录流程",
    );
    expect(within(bar).getByTestId("info-priority").textContent).toBe(
      "优先级P1",
    );
    expect(within(bar).getByTestId("info-base-url").textContent).toBe(
      "入口地址/admin",
    );
    expect(within(bar).getByTestId("info-credential").textContent).toBe(
      "登录态凭据管理员账号",
    );
    expect(within(bar).getByTestId("info-tags").textContent).toBe(
      "标签冒烟, P1",
    );
    expect(within(bar).getByTestId("info-enabled").textContent).toBe("已启用");
    expect(within(bar).getByTestId("info-modified").textContent).toBe(
      "2 分钟前由AI修改",
    );
    const edit = within(bar).getByTestId("info-edit");
    expect(edit.textContent).toBe("编辑信息");
    fireEvent.click(edit);
    expect(onEdit).toHaveBeenCalledTimes(1);
    // 说明一行也在
    expect(screen.getByTestId("info-description").textContent).toBe("登录冒烟");
  });

  it("停用的用例显示「已停用」", () => {
    renderBar({ row: infoRow({ enabled: false }) });
    expect(screen.getByTestId("info-enabled").textContent).toBe("已停用");
  });

  // 终审修复波 R-12：时间取 row.updatedAt（启停会刷新它）、来源取最新一版的
  // source——停用一次之后显示「刚刚由 AI 修改」。页面传最新一版的 createdAt
  // 作 modifiedAt，两者同源
  it("modifiedAt 与 row.updatedAt 不同时显示前者（R-12：「x 由 … 修改」的时间与来源同源）", () => {
    const twoHoursAgo = new Date(Date.now() - 2 * HOUR - 5_000).toISOString();
    renderBar({
      row: infoRow({ updatedAt: TWO_MINUTES_AGO }),
      source: "human",
      modifiedAt: twoHoursAgo,
    });
    expect(screen.getByTestId("info-modified").textContent).toBe(
      "2 小时前由你修改",
    );
    // 没给 modifiedAt（版本列表还没取到——不过那时 source 也是 null、整句不出）
    // 或给了 null 时退回 row.updatedAt
    cleanup();
    renderBar({
      row: infoRow({ updatedAt: TWO_MINUTES_AGO }),
      source: "human",
      modifiedAt: null,
    });
    expect(screen.getByTestId("info-modified").textContent).toBe(
      "2 分钟前由你修改",
    );
  });

  // 终审修复波 R-22：versionSource.human 的英文是独立的 "You"（版本历史表里
  // 独立成列、capitalize 会带偏别的来源），进到 "Modified … by {{source}}" 里
  // 成了 "by You"——human 走句内专用的 detail.info.sourceHuman（小写）
  it("来源 human 走句内专用键（R-22）：英文句里是小写的 you；其余来源照 versionSource.*", async () => {
    await i18n.changeLanguage("en-US");
    try {
      renderBar({ row: infoRow(), source: "human" });
      expect(screen.getByTestId("info-modified").textContent).toBe(
        "Modified 2 min ago by you",
      );
      cleanup();
      renderBar({ row: infoRow(), source: "team" });
      expect(screen.getByTestId("info-modified").textContent).toBe(
        "Modified 2 min ago by Team sync",
      );
    } finally {
      cleanup();
      await i18n.changeLanguage("zh-CN");
    }
  });

  // 终审修复波 R-15：值被截断时靠 title 看全文
  it("每格的值带 title（R-15）：被截断时悬停能看全文", () => {
    renderBar({
      row: infoRow({
        baseUrl: "/admin/very/long/path",
        tagsJson: '["冒烟"]',
        folderId: 3,
      }),
      folderName: "登录流程",
    });
    const bar = screen.getByTestId("case-info-bar");
    expect(within(bar).getByTestId("info-folder").title).toBe("登录流程");
    expect(within(bar).getByTestId("info-base-url").title).toBe(
      "/admin/very/long/path",
    );
    expect(within(bar).getByTestId("info-tags").title).toBe("冒烟");
  });

  it("canEdit: false 时没有「编辑信息」", () => {
    renderBar({ canEdit: false });
    expect(screen.queryByTestId("info-edit")).toBeNull();
  });

  it("空值：目录 null →「未分组」；目录有 id 但名字没取到 →「—」（不看 folderName）；凭据 null →「无（匿名重放）」；source null → 没有「修改」那一句", () => {
    const { unmount } = renderBar({
      row: infoRow({ folderId: null }),
      folderName: "登录流程",
      source: null,
    });
    const bar = screen.getByTestId("case-info-bar");
    expect(within(bar).getByTestId("info-folder").textContent).toBe(
      "目录未分组",
    );
    expect(within(bar).getByTestId("info-priority").textContent).toBe(
      "优先级未设置",
    );
    expect(within(bar).getByTestId("info-base-url").textContent).toBe(
      "入口地址—",
    );
    expect(within(bar).getByTestId("info-credential").textContent).toBe(
      "登录态凭据无（匿名重放）",
    );
    expect(within(bar).getByTestId("info-tags").textContent).toBe("标签—");
    expect(screen.queryByTestId("info-modified")).toBeNull();
    // 没有说明就不出那一行
    expect(screen.queryByTestId("info-description")).toBeNull();
    unmount();
    renderBar({ row: infoRow({ folderId: 3 }), folderName: null });
    expect(
      within(screen.getByTestId("case-info-bar")).getByTestId("info-folder")
        .textContent,
    ).toBe("目录—");
  });

  it("描述折叠：一长串描述只显示一行，点「展开」后不再截断、按钮变「收起」；短描述不出按钮", () => {
    metrics.scrollHeight = 300;
    metrics.clientHeight = 20;
    renderBar({ row: infoRow({ description: LONG }) });
    const paragraph = screen.getByTestId("info-description");
    // 收起态：单行截断（全文仍在 DOM 里，只是裁掉）
    expect(paragraph.textContent).toBe(LONG);
    expect(paragraph.className).toContain("line-clamp-1");
    const toggle = screen.getByTestId("info-description-toggle");
    expect(toggle.textContent).toBe("展开");
    fireEvent.click(toggle);
    expect(paragraph.className).not.toContain("line-clamp-1");
    expect(screen.getByTestId("info-description-toggle").textContent).toBe(
      "收起",
    );
    fireEvent.click(screen.getByTestId("info-description-toggle"));
    expect(paragraph.className).toContain("line-clamp-1");
    expect(screen.getByTestId("info-description-toggle").textContent).toBe(
      "展开",
    );
    // 短描述：量测不溢出，不出按钮，照常单行
    cleanup();
    metrics.scrollHeight = 20;
    metrics.clientHeight = 20;
    renderBar({ row: infoRow({ description: "短描述" }) });
    expect(screen.queryByTestId("info-description-toggle")).toBeNull();
    expect(screen.getByTestId("info-description").className).toContain(
      "line-clamp-1",
    );
  });

  it("元素尺寸变了重量一次：窗口变窄后描述超过一行就出「展开」；卸载时断开观察", () => {
    // jsdom 没有 ResizeObserver（上面的用例都走缺失分支）；这里装一个假的
    let fire: (() => void) | null = null;
    const disconnect = vi.fn();
    class FakeResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        fire = () => callback([], this as unknown as ResizeObserver);
      }
      observe(): void {}
      unobserve(): void {}
      disconnect = disconnect;
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    try {
      metrics.scrollHeight = 20;
      metrics.clientHeight = 20;
      const { unmount } = renderBar({ row: infoRow({ description: LONG }) });
      expect(screen.queryByTestId("info-description-toggle")).toBeNull();
      // 变窄后量到溢出：观察回调一响就重量
      metrics.scrollHeight = 300;
      act(() => {
        fire?.();
      });
      expect(screen.getByTestId("info-description-toggle").textContent).toBe(
        "展开",
      );
      unmount();
      expect(disconnect).toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

// —— InfoForm ——

const FOLDERS: UitestFolderRow[] = [
  folder(1, 0, "登录流程"),
  folder(2, 1, "后台"),
];

const CREDENTIALS: UitestCredentialRow[] = [
  {
    id: 7,
    name: "管理员账号",
    kind: "storageState",
    encrypted: true,
    byteSize: 2048,
    updatedAt: "2026-12-19T00:00:00.000Z",
    lastUsedAt: null,
    refCount: 1,
    usedBy: [],
  },
  {
    id: 8,
    name: "访客账号",
    kind: "storageState",
    encrypted: true,
    byteSize: 1024,
    updatedAt: "2026-12-19T00:00:00.000Z",
    lastUsedAt: null,
    refCount: 0,
    usedBy: [],
  },
];

function formValue(overrides: Partial<InfoFormValue> = {}): InfoFormValue {
  return {
    name: "登录冒烟",
    baseUrl: "/admin",
    description: "登录后进后台",
    tags: "冒烟, P1",
    credentialId: 7,
    folderId: 2,
    priority: 1,
    ...overrides,
  };
}

function renderForm(overrides: Partial<InfoFormValue> = {}) {
  const onChange = vi.fn();
  render(
    <InfoForm
      value={formValue(overrides)}
      folders={FOLDERS}
      credentials={CREDENTIALS}
      onChange={onChange}
    />,
  );
  return onChange;
}

describe("InfoForm（DR 批3 Task 10，DR43，裁定 B3-17）", () => {
  // Radix Select 交互桩（case-table-test-utils）
  beforeAll(installRadixStubs);
  afterAll(removeRadixStubs);

  it("七个字段的标签依次是：用例名称、目录、优先级、入口地址、描述、标签（逗号分隔）、登录态凭据；控件显示当前值", () => {
    renderForm();
    const form = screen.getByTestId("case-info-form");
    const labels = Array.from(form.querySelectorAll("label")).map(
      (label) => label.textContent,
    );
    expect(labels).toEqual([
      "用例名称",
      "目录",
      "优先级",
      "入口地址",
      "描述",
      "标签（逗号分隔）",
      "登录态凭据",
    ]);
    // 标签与控件经 id / htmlFor 关联，控件显示的是表单值
    expect(screen.getByLabelText("用例名称")).toHaveProperty(
      "value",
      "登录冒烟",
    );
    expect(screen.getByLabelText("入口地址")).toHaveProperty("value", "/admin");
    expect(screen.getByLabelText("描述")).toHaveProperty(
      "value",
      "登录后进后台",
    );
    expect(screen.getByLabelText("标签（逗号分隔）")).toHaveProperty(
      "value",
      "冒烟, P1",
    );
    expect(screen.getByLabelText("目录").textContent).toBe("后台");
    expect(screen.getByLabelText("优先级").textContent).toBe("P1");
    // 关着的下拉触发器也显示选中的凭据名（显式给，不靠 Radix 从未挂载的选项里注入）
    expect(screen.getByLabelText("登录态凭据").textContent).toBe("管理员账号");
  });

  it("文本框改动 → onChange({ 字段 })", () => {
    const onChange = renderForm();
    fireEvent.change(screen.getByLabelText("用例名称"), {
      target: { value: "新名字" },
    });
    expect(onChange).toHaveBeenLastCalledWith({ name: "新名字" });
    fireEvent.change(screen.getByLabelText("入口地址"), {
      target: { value: "/portal" },
    });
    expect(onChange).toHaveBeenLastCalledWith({ baseUrl: "/portal" });
    fireEvent.change(screen.getByLabelText("描述"), {
      target: { value: "改了说明" },
    });
    expect(onChange).toHaveBeenLastCalledWith({ description: "改了说明" });
    fireEvent.change(screen.getByLabelText("标签（逗号分隔）"), {
      target: { value: "a, b" },
    });
    expect(onChange).toHaveBeenLastCalledWith({ tags: "a, b" });
    expect(onChange).toHaveBeenCalledTimes(4);
  });

  it("选「未分组」→ onChange({ folderId: null })；选优先级 → onChange({ priority })；选凭据 → onChange({ credentialId })", async () => {
    const onChange = renderForm();
    await selectOption(screen.getByLabelText("目录"), "未分组");
    expect(onChange).toHaveBeenLastCalledWith({ folderId: null });
    await selectOption(screen.getByLabelText("目录"), "登录流程");
    expect(onChange).toHaveBeenLastCalledWith({ folderId: 1 });
    await selectOption(screen.getByLabelText("优先级"), "未设置");
    expect(onChange).toHaveBeenLastCalledWith({ priority: null });
    await selectOption(screen.getByLabelText("优先级"), "P3");
    expect(onChange).toHaveBeenLastCalledWith({ priority: 3 });
    await selectOption(screen.getByLabelText("登录态凭据"), "无（匿名重放）");
    expect(onChange).toHaveBeenLastCalledWith({ credentialId: null });
    await selectOption(screen.getByLabelText("登录态凭据"), "访客账号");
    expect(onChange).toHaveBeenLastCalledWith({ credentialId: 8 });
  });

  it("没挂凭据、未分组、优先级未设置：触发器显示各自的空值文案", () => {
    renderForm({ credentialId: null, folderId: null, priority: null });
    expect(screen.getByLabelText("登录态凭据").textContent).toBe(
      "无（匿名重放）",
    );
    expect(screen.getByLabelText("目录").textContent).toBe("未分组");
    expect(screen.getByLabelText("优先级").textContent).toBe("未设置");
  });
});

// —— relativeTimeKey ——

describe("relativeTimeKey（DR40 的「x 由 <来源> 修改」）", () => {
  const key = (iso: string) => relativeTimeKey(iso, NOW);

  it("五档：刚刚 / N 分钟前 / N 小时前 / N 天前 / 日期", () => {
    expect(key(new Date(NOW - 30_000).toISOString())).toEqual({
      key: "uitest:relativeTime.justNow",
    });
    expect(key(new Date(NOW - 2 * MINUTE).toISOString())).toEqual({
      key: "uitest:relativeTime.minutesAgo",
      params: { n: "2" },
    });
    expect(key(new Date(NOW - 3 * HOUR).toISOString())).toEqual({
      key: "uitest:relativeTime.hoursAgo",
      params: { n: "3" },
    });
    expect(key(new Date(NOW - 5 * DAY).toISOString())).toEqual({
      key: "uitest:relativeTime.daysAgo",
      params: { n: "5" },
    });
    // 三十天之前给日期（本地时区的 YYYY-MM-DD）
    const old = new Date(NOW - 40 * DAY);
    const pad = (n: number) => String(n).padStart(2, "0");
    expect(key(old.toISOString())).toEqual({
      key: "uitest:relativeTime.date",
      params: {
        date: `${old.getFullYear()}-${pad(old.getMonth() + 1)}-${pad(old.getDate())}`,
      },
    });
  });

  it("档位边界：满一分钟才算分钟、满一小时才算小时、满一天才算天、满三十天给日期；N 向下取整", () => {
    const keyAt = (ago: number) => key(new Date(NOW - ago).toISOString());
    expect(keyAt(MINUTE - 1).key).toBe("uitest:relativeTime.justNow");
    expect(keyAt(MINUTE)).toEqual({
      key: "uitest:relativeTime.minutesAgo",
      params: { n: "1" },
    });
    expect(keyAt(59 * MINUTE + 59_000)).toEqual({
      key: "uitest:relativeTime.minutesAgo",
      params: { n: "59" },
    });
    expect(keyAt(HOUR).key).toBe("uitest:relativeTime.hoursAgo");
    expect(keyAt(23 * HOUR + 59 * MINUTE + 59_000)).toEqual({
      key: "uitest:relativeTime.hoursAgo",
      params: { n: "23" },
    });
    expect(keyAt(DAY)).toEqual({
      key: "uitest:relativeTime.daysAgo",
      params: { n: "1" },
    });
    expect(keyAt(29 * DAY + 23 * HOUR)).toEqual({
      key: "uitest:relativeTime.daysAgo",
      params: { n: "29" },
    });
    expect(keyAt(30 * DAY).key).toBe("uitest:relativeTime.date");
  });

  it("now 缺省取当前时间：两分钟多之前是 2 分钟前；解析不了的日期原样放进 date", () => {
    const twoMinutesAgo = new Date(
      Date.now() - 2 * MINUTE - 5_000,
    ).toISOString();
    expect(relativeTimeKey(twoMinutesAgo)).toEqual({
      key: "uitest:relativeTime.minutesAgo",
      params: { n: "2" },
    });
    expect(relativeTimeKey("不是一个日期", NOW)).toEqual({
      key: "uitest:relativeTime.date",
      params: { date: "不是一个日期" },
    });
  });

  // 终审修复波 R-17：头注承诺「比 now 还晚的（时钟略偏）也按刚刚」——此前没有用例
  it("比 now 还晚的（时钟略偏）也按「刚刚」（R-17）", () => {
    expect(key(new Date(NOW + 30_000).toISOString())).toEqual({
      key: "uitest:relativeTime.justNow",
    });
    expect(key(new Date(NOW + 3 * DAY).toISOString())).toEqual({
      key: "uitest:relativeTime.justNow",
    });
  });
});
