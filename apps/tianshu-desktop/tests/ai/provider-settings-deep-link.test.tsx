// @vitest-environment jsdom
/**
 * 服务商设置页的 ?model= 直达（输出长度上限设计 §5.9 / §8 第 10 条）：带参数
 * 进页面 → 等模型列表就绪 → 选中该模型所属的服务商并打开编辑弹窗，然后把这个
 * 参数从地址里去掉（replace）；指向不存在的模型不打开弹窗、参数照样清掉；
 * 远程只读主机按 guardWrite 口径 toast（真实 i18n，恒 zh-CN）
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const providerList = vi.fn(async () => [
  {
    id: 1,
    name: "P1",
    type: "openai-compatible",
    baseUrl: "https://x/1",
    enabled: true,
    createdAt: "",
    updatedAt: "",
  },
  {
    id: 2,
    name: "P2",
    type: "ollama",
    baseUrl: "https://x/2",
    enabled: true,
    createdAt: "",
    updatedAt: "",
  },
]);
const modelListAll = vi.fn(async () => [
  {
    id: 11,
    providerId: 1,
    modelId: "m-a",
    enabled: true,
    type: "llm",
    createdAt: "",
    updatedAt: "",
  },
  {
    id: 12,
    providerId: 2,
    modelId: "m-b",
    enabled: false,
    type: "llm",
    createdAt: "",
    updatedAt: "",
  },
]);
const modelUpdate = vi.fn();
const toastInfo = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: toastInfo },
}));
vi.mock("../../src-react/domains/ai/api/provider.api", () => ({
  default: { list: (...a: unknown[]) => providerList(...a) },
  PROVIDER_TYPES: ["openai-compatible", "anthropic", "gemini", "ollama"],
}));
vi.mock("../../src-react/domains/ai/api/model.api", () => ({
  default: {
    listAll: (...a: unknown[]) => modelListAll(...a),
    update: (...a: unknown[]) => modelUpdate(...a),
  },
  MODEL_TYPES: ["llm", "embedding", "tts", "reranker", "asr"],
  modelDisplayName: (m: { name?: string; modelId: string }) =>
    m.name?.trim() || m.modelId,
}));
vi.mock("../../src-react/domains/security/api/security.api", () => ({
  SecurityApi: { masterKeyStatus: async () => ({ degraded: false }) },
}));

import ProviderSettingsView from "../../src-react/domains/ai/provider/views/ProviderSettingsView";
import { useHostStore } from "../../src-react/domains/ai/host-routing/host.store";

function LocationProbe() {
  const location = useLocation();
  return (
    <output data-testid="location">
      {location.pathname + location.search}
    </output>
  );
}

function renderView(entry: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <ProviderSettingsView />
        <LocationProbe />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const address = () => screen.getByTestId("location").textContent;

describe("ProviderSettingsView ?model= 直达（设计 §5.9）", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    modelUpdate.mockResolvedValue({});
    useHostStore.setState({ activeHost: { kind: "local" } });
  });
  afterEach(cleanup);

  it("① 带 ?model=<编号> 进页面：打开该模型的编辑弹窗、选中其服务商、参数被清掉", async () => {
    renderView("/module/ai/providers?model=12");
    expect(await screen.findByDisplayValue("m-b")).toBeTruthy();
    await waitFor(() => expect(address()).toBe("/module/ai/providers"));
    expect(screen.getByText("https://x/2")).toBeTruthy();
  });

  it("② 参数指向不存在的模型：不打开弹窗，参数照样清掉（Review Focus 5）", async () => {
    renderView("/module/ai/providers?model=999");
    await waitFor(() => expect(address()).toBe("/module/ai/providers"));
    expect(screen.queryByDisplayValue("m-a")).toBeNull();
    expect(screen.queryByDisplayValue("m-b")).toBeNull();
  });

  it("③ 远程只读主机：按现有口径 toast、不打开弹窗，参数照样清掉（Review Focus 5）", async () => {
    useHostStore.setState({
      activeHost: { kind: "remote", connId: "conn-1" },
      caps: { graph: false } as never,
    });
    renderView("/module/ai/providers?model=12");
    await waitFor(() => expect(address()).toBe("/module/ai/providers"));
    expect(toastInfo).toHaveBeenCalledTimes(1);
    expect(screen.queryByDisplayValue("m-b")).toBeNull();
  });
});
