// @vitest-environment jsdom
/**
 * CreateCaseDialog 放宽回归（编辑器一批 Task 8，spec R10）：空壳用例
 * 合法——stepsJson 可留空（创建后进详情页编辑器补步骤）。
 * - stepsJson 留空：canSubmit 放行（仅 name 非空门控），caseCreate 收
 *   到不含 stepsJson 键（undefined 键不出现）且透传 description/tagsJson
 *   （tags 逗号分隔 trim 去空 → 数组 JSON；全空不传该键）
 * - stepsJson 填非法 JSON：仍不放行（stepsError 空文本不校验语义保留，
 *   「可留空」与「填了必须合法」并存）
 * - stepsJson 填合法 JSON：原样文本透传（保留用户排版既有行为）
 * mock：UitestApi 单方法桩；真实 i18n（zh-CN）据文案断言；
 * Radix Dialog 交互桩照 team-vault-panel.test 先例。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import "../../src-react/i18n";
import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import type { UitestCaseRow } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { CreateCaseDialog } from "../../src-react/domains/ai/uitest/components/CreateCaseDialog";

// Radix Dialog 交互桩（team-vault-panel.test 先例）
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

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    caseCreate: vi.fn(),
  },
}));

function createdRow(): UitestCaseRow {
  return {
    id: 9,
    userId: 1,
    workspaceId: 7,
    name: "空壳用例",
    description: null,
    baseUrl: null,
    stepsJson: "[]",
    configJson: null,
    credentialId: null,
    centralId: null,
    tagsJson: null,
    enabled: true,
    storageStateRelPath: null,
    createdBySessionId: null,
    createdAt: "2026-12-06T00:00:00.000Z",
    updatedAt: "2026-12-06T00:00:00.000Z",
    lastRunAt: null,
    folderId: null,
    priority: null,
    lastRunId: null,
    lastRunStatus: null,
    version: 1,
  };
}

function renderDialog() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CreateCaseDialog open onOpenChange={() => {}} workspaceId={7} />
    </QueryClientProvider>,
  );
}

function fillName(text: string) {
  fireEvent.change(screen.getByPlaceholderText("如：登录冒烟"), {
    target: { value: text },
  });
}

function fillSteps(text: string) {
  fireEvent.change(screen.getByPlaceholderText(/可留空/), {
    target: { value: text },
  });
}

afterEach(() => {
  cleanup();
  vi.mocked(UitestApi.caseCreate).mockReset();
});

describe("CreateCaseDialog 放宽（spec R10）", () => {
  it("stepsJson 留空：可提交，caseCreate 不含 stepsJson 键且透传 description/tagsJson", async () => {
    vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
    renderDialog();
    fillName("空壳用例");
    fireEvent.change(
      screen.getByPlaceholderText(
        "如：https://example.com（goto 相对地址的基准）",
      ),
      {
        target: { value: "https://a.test" },
      },
    );
    fireEvent.change(screen.getByPlaceholderText("描述"), {
      target: { value: "冒烟覆盖" },
    });
    fireEvent.change(screen.getByPlaceholderText("标签（逗号分隔）"), {
      target: { value: "冒烟, 核心,, 回归 " },
    });
    // stepsJson 空串不再阻断
    const confirm = screen.getByRole("button", {
      name: "确定",
    }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await vi.waitFor(() =>
      expect(vi.mocked(UitestApi.caseCreate)).toHaveBeenCalledTimes(1),
    );
    const arg = vi.mocked(UitestApi.caseCreate).mock.calls[0][0];
    expect(arg.workspaceId).toBe(7);
    expect(arg.name).toBe("空壳用例");
    expect(arg.baseUrl).toBe("https://a.test");
    expect(arg.description).toBe("冒烟覆盖");
    expect(arg.tagsJson).toBe('["冒烟","核心","回归"]');
    // 不含 stepsJson 键（undefined 键不出现）
    expect("stepsJson" in arg).toBe(false);
  });

  it("description/tags 全空：两键均不出现（undefined 键不传）", async () => {
    vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
    renderDialog();
    fillName("仅名称");
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await vi.waitFor(() =>
      expect(vi.mocked(UitestApi.caseCreate)).toHaveBeenCalledTimes(1),
    );
    const arg = vi.mocked(UitestApi.caseCreate).mock.calls[0][0];
    expect("description" in arg).toBe(false);
    expect("tagsJson" in arg).toBe(false);
    expect("baseUrl" in arg).toBe(false);
    expect("stepsJson" in arg).toBe(false);
  });

  it("stepsJson 填非法 JSON：不可提交（填了必须合法语义保留）", () => {
    renderDialog();
    fillName("坏步骤");
    fillSteps("{ bad json");
    expect(
      (screen.getByRole("button", { name: "确定" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(screen.getByText(/步骤 JSON 校验未通过/)).toBeTruthy();
  });

  it("stepsJson 填合法 JSON：原样文本透传（保留用户排版既有行为）", async () => {
    vi.mocked(UitestApi.caseCreate).mockResolvedValue(createdRow());
    renderDialog();
    fillName("带步骤");
    fillSteps('[\n  { "kind": "goto", "url": "/login" }\n]');
    fireEvent.click(screen.getByRole("button", { name: "确定" }));
    await vi.waitFor(() =>
      expect(vi.mocked(UitestApi.caseCreate)).toHaveBeenCalledTimes(1),
    );
    const arg = vi.mocked(UitestApi.caseCreate).mock.calls[0][0];
    expect(arg.stepsJson).toBe('[\n  { "kind": "goto", "url": "/login" }\n]');
  });
});
