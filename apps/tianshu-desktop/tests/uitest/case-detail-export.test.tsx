// @vitest-environment jsdom
// tests/uitest/case-detail-export.test.tsx
/**
 * CaseDetailView「导出 spec」按钮（三期 Task 8，R39 逃生舱）：
 * - 点击 → buildSpecSource 生成模板并调 UitestApi.exportSpec（主进程
 *   保存对话框 + 写盘通道），成功 toast；
 * - 步骤 JSON 非法 → 生成器 error 面 toast，不调 exportSpec；
 * - 用户取消保存对话框（resolve null）→ 无成功 toast（静默返回）。
 * api mock：UitestApi（case-detail-view.test 先例，含 credentialList 与
 * CaseStaleConflictError——编辑面集成后视图导入）；路由壳
 * createMemoryRouter + RouterProvider（data router——useBlocker 要求，
 * 编辑器一批 Task 7 迁移）；真实 i18n（zh-CN）；视图内 ipc 订阅经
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
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { toast, type ToastT } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../../src-react/i18n";
import { SPEC_HEADER_NOTE } from "../../src-react/domains/ai/uitest/lib/spec-export";
import type { UitestCaseRow } from "../../src-react/domains/ai/uitest/api/uitest.api";

vi.mock("../../src-react/domains/ai/uitest/api/uitest.api", () => {
  class CaseStaleConflictError extends Error {}
  return {
    CaseStaleConflictError,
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
      credentialList: vi.fn(),
      exportSpec: vi.fn(),
    },
  };
});

import { UitestApi } from "../../src-react/domains/ai/uitest/api/uitest.api";
import { useUitestStore } from "../../src-react/domains/ai/uitest/store/uitest.store";
import { usePageHeaderStore } from "../../src-react/components/layout/page-header.store";
import CaseDetailView from "../../src-react/domains/ai/uitest/views/CaseDetailView";

// localStorage stub（case-detail-view.test 同款）：useCaseDraft 挂载即读
// 裸 localStorage 全局（本仓 vitest jsdom 下为 undefined）
vi.hoisted(() => {
  const memory = new Map<string, string>();
  const stub = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
    clear: () => memory.clear(),
  };
  Object.defineProperty(globalThis, "localStorage", {
    value: stub,
    configurable: true,
    writable: true,
  });
});

const CASE_ROW: UitestCaseRow = {
  id: 12,
  userId: 1,
  workspaceId: 7,
  name: "登录冒烟",
  description: null,
  baseUrl: "https://a.test",
  stepsJson:
    '[{"kind":"goto","url":"/login"},{"kind":"act","action":"click","locators":[{"by":"role","role":"button","name":"登录"}]}]',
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
  const router = createMemoryRouter(
    [
      {
        path: "/module/ai/uitest/case/:id",
        element: <CaseDetailView />,
      },
      {
        path: "/module/ai/uitest",
        element: <div data-testid="uitest-list-stub" />,
      },
    ],
    { initialEntries: [`/module/ai/uitest/case/${id}`] },
  );
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <RouterProvider router={router} />
      <HeaderHost />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  useUitestStore.getState().reset();
  toast.dismiss();
  localStorage.clear();
  vi.mocked(UitestApi.caseGet).mockReset().mockResolvedValue(CASE_ROW);
  vi.mocked(UitestApi.runList).mockReset().mockResolvedValue([]);
  vi.mocked(UitestApi.runGet).mockReset().mockResolvedValue(null);
  vi.mocked(UitestApi.caseUpdate).mockReset();
  vi.mocked(UitestApi.runCase).mockReset();
  vi.mocked(UitestApi.credentialList).mockReset().mockResolvedValue([]);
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
      expect(
        toast
          .getToasts()
          .some((t) => (t as ToastT).title === "spec 文件已保存"),
      ).toBe(true),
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
        toast.getToasts().some((t) => {
          const title = (t as ToastT).title;
          return typeof title === "string" && title.startsWith("spec 导出失败");
        }),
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
      toast
        .getToasts()
        .filter((t) => (t as ToastT).title === "spec 文件已保存"),
    ).toEqual([]);
    expect(vi.mocked(UitestApi.exportSpec)).toHaveBeenCalledTimes(1);
  });
});
