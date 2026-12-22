// @vitest-environment jsdom
/**
 * 登录时清空查询缓存（RM 清偿批，spec §13.1 / RM28）：用户 store 的登录 id 变为
 * 非 0 即 clear；登出（id → 0）与同用户续期不清。回归钉用真 store + 真缓存走
 * 「A 取过数据 → 登出 → B 登录重新挂载」的时序。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getAllMock = vi.hoisted(() => vi.fn());
vi.mock("@/domains/app-settings/api/settings.api", () => ({
  SettingsApi: { getAll: getAllMock },
}));

// localStorage stub：user store 的 persist 中间件创建即读写，Node 原生全局
// localStorage 未配 --localstorage-file 时不可用（ExperimentalWarning、
// setItem 炸）；内存 stub 顶替（同 tests/ai/assistant-dialog.test.tsx 先例）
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

import { registerQueryCacheSession } from "@/lib/query-cache-session";
import { usePersonalizationUi } from "@/domains/ai/chat/hooks/use-personalization-ui";
import { useUserStore } from "@/domains/user/store/user.store";

const login = (id: number): void => {
  useUserStore.getState().setUserInfo({
    id,
    username: `u${id}`,
    nickname: `u${id}`,
    email: `u${id}@example.com`,
    token: `t${id}`,
  });
};

const seededClient = (): QueryClient => {
  const client = new QueryClient();
  client.setQueryData(["sessions", "all"], [{ id: 1 }]);
  return client;
};
const cachedCount = (client: QueryClient): number =>
  client.getQueryCache().getAll().length;

// 文件级收尾重置登录态，保证用例之间登录态不串
afterEach(() => {
  useUserStore.getState().reset();
});

describe("registerQueryCacheSession：规则", () => {
  beforeEach(() => {
    useUserStore.getState().reset();
  });

  it("登录（id 0 → 非 0）清空缓存", () => {
    const client = seededClient();
    registerQueryCacheSession(client);
    expect(cachedCount(client)).toBe(1);
    login(7);
    expect(cachedCount(client)).toBe(0);
  });

  it("登出（id → 0）不清空；同用户只改过期时间也不清空", () => {
    const client = seededClient();
    registerQueryCacheSession(client);
    login(7);
    client.setQueryData(["sessions", "all"], [{ id: 7 }]);
    useUserStore.getState().reset();
    expect(cachedCount(client)).toBe(1);
    login(7);
    // 重新登录照清（上一步登出后 id 已归 0）
    expect(cachedCount(client)).toBe(0);
    client.setQueryData(["sessions", "all"], [{ id: 7 }]);
    useUserStore.getState().setExpiration(Date.now() + 1000);
    expect(cachedCount(client)).toBe(1);
  });

  it("换号登录各清一次：7 → 登出 → 8（按 clear 计数）", () => {
    const client = seededClient();
    const clearSpy = vi.spyOn(client, "clear");
    registerQueryCacheSession(client);
    login(7);
    expect(clearSpy).toHaveBeenCalledTimes(1);
    client.setQueryData(["personalization"], {});
    useUserStore.getState().reset();
    // 登出（id → 0）不清：计数停在 1
    expect(clearSpy).toHaveBeenCalledTimes(1);
    login(8);
    expect(clearSpy).toHaveBeenCalledTimes(2);
    expect(cachedCount(client)).toBe(0);
  });

  it("直接换号（7 → 8，不经 0）也清空", () => {
    const client = seededClient();
    registerQueryCacheSession(client);
    login(7);
    client.setQueryData(["personalization"], {});
    login(8);
    expect(cachedCount(client)).toBe(0);
  });

  it("绑定前的登录态不触发清空（启动恢复登录态）", () => {
    login(7);
    const client = seededClient();
    registerQueryCacheSession(client);
    // 绑定后同 id 的更新（保存资料 / 续期）同样不清——lastId 初值必须取
    // 注册时的 id：一旦误取 0，这次更新就会被当成 0 → 非 0 的登录而清空
    useUserStore.getState().setExpiration(Date.now() + 1000);
    expect(cachedCount(client)).toBe(1);
  });
});

describe("registerQueryCacheSession：回归钉（staleTime Infinity 的画像缓存）", () => {
  beforeEach(() => {
    useUserStore.getState().reset();
    getAllMock.mockReset();
  });

  it("A 取过画像 → 登出 → B 登录后重新挂载，取的是 B 的数据而不是缓存", async () => {
    const client = new QueryClient();
    registerQueryCacheSession(client);
    const wrapper = ({ children }: PropsWithChildren) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    getAllMock.mockResolvedValue([]);
    login(7);
    const first = renderHook(() => usePersonalizationUi(), { wrapper });
    await vi.waitFor(() => expect(getAllMock).toHaveBeenCalledTimes(1));
    first.unmount();

    useUserStore.getState().reset();
    login(8);
    getAllMock.mockResolvedValue([
      { name: "personalization.welcomeLoading", value: "false" },
    ]);
    const second = renderHook(() => usePersonalizationUi(), { wrapper });
    await vi.waitFor(() => expect(getAllMock).toHaveBeenCalledTimes(2));
    // B 的数据：A 的缓存里是缺省值 true，不重取就永远不会变成 false
    //（取数回调过 → 组件拿到新数据隔一次渲染，末读同样走 waitFor 收尾）
    await vi.waitFor(() =>
      expect(second.result.current.welcomeLoading).toBe(false),
    );
  });
});

describe("registerQueryCacheSession：main.tsx 接线", () => {
  it("在 registerQueryInvalidation 之后调用一次", () => {
    const source = readFileSync(
      path.resolve(import.meta.dirname, "../../src-react/main.tsx"),
      "utf8",
    );
    const calls = source.match(/registerQueryCacheSession\(queryClient\);/g);
    expect(calls).toHaveLength(1);
    expect(
      source.indexOf("registerQueryInvalidation(queryClient);"),
    ).toBeLessThan(source.indexOf("registerQueryCacheSession(queryClient);"));
  });
});
