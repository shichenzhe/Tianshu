// @vitest-environment jsdom
// tests/uitest/case-detail-export.test.tsx
/**
 * CaseDetailView「导出 spec」按钮（三期 Task 8，R39 逃生舱）：
 * - 点击 → buildSpecSource 生成模板并调 UitestApi.exportSpec（主进程
 *   保存对话框 + 写盘通道），成功 toast；
 * - 步骤 JSON 非法 → 生成器 error 面 toast，不调 exportSpec；
 * - 用户取消保存对话框（resolve null）→ 无成功 toast（静默返回）。
 * api mock：UitestApi（case-detail-view.test 先例）；MemoryRouter +
 * Routes 注 useParams caseId；真实 i18n（zh-CN）；视图内 ipc 订阅经
 * window.ipcRenderer 可选链天然安全（jsdom 未桩不挂）。
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";
import { SPEC_HEADER_NOTE } from "../../src-react/domains/ai/uitest/lib/spec-export";
import type { UitestCaseRow } from "../../src-react/domains/ai/uitest/api/uitest.api";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => ({
  UitestApi: {
    caseList: vi.fn(),
    caseCreate: vi.fn(),
    caseUpdate: vi.fn(),
    caseDelete: vi.fn(),
    caseGet: vi.fn(),
    runCase: vi.fn(),
    runList: vi.fn(),
    runGet: vi.fn(),
    readScreenshot: vi.fn(),
    exportSpec: vi.fn(),
  },
}));

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { useUitestStore } from "../../src-react/domains/ai/uitest/store/uitest.store";
import { usePageHeaderStore } from "../../src-react/components/layout/page-header.store";
import CaseDetailView from "../../src-react/domains/ai/uitest/views/CaseDetailView";

const CASE_ROW: UitestCaseRow = {
  id: 12,
  userId: 1,
  workspaceId: 7,
  name: "登录冒烟",
  description: null,
  baseUrl: "https://a.test",
  stepsJson:
    '[{"kind":"goto","url":"/login"},{"kind":"act","action":"click","locators":[{"by":"role","role":"button","name":"登录"}]}]',
  tagsJson: null,
  enabled: true,
  storageStateRelPath: null,
  createdBySessionId: null,
  createdAt: "2026-11-26T00:00:00.000Z",
  updatedAt: "2026-11-26T00:00:00.000Z",
  lastRunAt: null,
};

const INVALID_CASE: UitestCaseRow = {
  ...CASE_ROW,
  id: 13,
  stepsJson: '{"kind":"goto"}',
};

/** 页头宿主替身：渲染 usePageHeaderStore 槽位（导出/重放按钮注册在
 *  顶栏，不在 CaseDetailView 自身 DOM——真实由 TopBar PageHeaderHost 渲染） */
function HeaderHost() {
  const slot = usePageHeaderStore((s) => s.slot);
  return <>{slot?.trailing}</>;
}

function renderCaseView(id: number) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={[`/module/ai/uitest/case/${id}`]}>
        <Routes>
          <Route
            path="/module/ai/uitest/case/:id"
            element={<CaseDetailView />}
          />
        </Routes>
        <HeaderHost />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useUitestStore.getState().reset();
  toast.dismiss();
  vi.mocked(UitestApi.caseGet).mockReset().mockResolvedValue(CASE_ROW);
  vi.mocked(UitestApi.runList).mockReset().mockResolvedValue([]);
  vi.mocked(UitestApi.runGet).mockReset().mockResolvedValue(null);
  vi.mocked(UitestApi.caseUpdate).mockReset();
  vi.mocked(UitestApi.runCase).mockReset();
  vi.mocked(UitestApi.exportSpec)
    .mockReset()
    .mockResolvedValue("D:/out/x.spec.ts");
});

afterEach(cleanup);

describe("CaseDetailView 导出 spec 按钮", () => {
  it("点击导出 → exportSpec(用例名, 模板内容)，成功 toast", async () => {
    renderCaseView(12);
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "导出 spec" }));
    // toast 断言走 getToasts()（无 Toaster 挂载，toast.test 同口径）
    await waitFor(() =>
      expect(toast.getToasts().some((t) => t.title === "spec 文件已保存")).toBe(
        true,
      ),
    );
    expect(vi.mocked(UitestApi.exportSpec)).toHaveBeenCalledTimes(1);
    const [defaultName, content] = vi.mocked(UitestApi.exportSpec).mock
      .calls[0] as [string, string];
    expect(defaultName).toBe("登录冒烟");
    // 内容为模板：头注释 + goto 已按 baseUrl 解析 + act click 行
    expect(content).toContain(SPEC_HEADER_NOTE.escapeHatch);
    expect(content).toContain('await page.goto("https://a.test/login");');
    expect(content).toContain('getByRole("button", { name: "登录" }).click()');
  });

  it("步骤 JSON 非法 → 错误 toast，不调 exportSpec", async () => {
    vi.mocked(UitestApi.caseGet).mockReset().mockResolvedValue(INVALID_CASE);
    renderCaseView(13);
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "导出 spec" }));
    await waitFor(() =>
      expect(
        toast
          .getToasts()
          .some(
            (t) =>
              typeof t.title === "string" &&
              t.title.startsWith("spec 导出失败"),
          ),
      ).toBe(true),
    );
    expect(vi.mocked(UitestApi.exportSpec)).not.toHaveBeenCalled();
  });

  it("用户取消保存对话框（resolve null）→ 无成功 toast", async () => {
    vi.mocked(UitestApi.exportSpec).mockReset().mockResolvedValue(null);
    renderCaseView(12);
    await screen.findByText("登录冒烟");
    fireEvent.click(screen.getByRole("button", { name: "导出 spec" }));
    // 等微任务队列清空（exportSpec promise 已结算）
    await new Promise((r) => setTimeout(r, 0));
    expect(
      toast.getToasts().filter((t) => t.title === "spec 文件已保存"),
    ).toEqual([]);
    expect(vi.mocked(UitestApi.exportSpec)).toHaveBeenCalledTimes(1);
  });
});
