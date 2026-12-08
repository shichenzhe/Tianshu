/**
 * uitest 工具组无人值守剔除（T9，R8）：installUitestTools 注册后
 * registry 含 uitest_ 前缀工具（会话门禁面），automation collectTools
 * （graph-executor 复用同一函数——单点剔除即覆盖 automation+graph）
 * 结果不含。automation-runner 模块图三件套 mock 照
 * tests/security/disabled-tools.test.ts 先例（断言不涉及，零行为介入）。
 */
import { describe, expect, it, vi } from "vitest";

// tool-registry 传递依赖 network-gate → Log（→ electron），经 vi.mock 替换
vi.mock("../../electron/commons/Log", () => ({
  default: { error: vi.fn() },
}));
// automation collectTools 直测需拉起 automation-runner 模块图：
// prisma-client（加载即建库目录）/electron/chat.service 三件套照
// tests/ai/automation-runner.test.ts 先例 mock
vi.mock("electron", () => ({
  app: { getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`) },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {},
}));
vi.mock("../../electron/domains/ai/chat/chat.service", () => ({
  runChatStream: vi.fn(),
}));

import { registry } from "../../electron/domains/ai/agent/tool-registry";
import { collectTools } from "../../electron/domains/ai/automation/automation-runner";
import { installUitestTools } from "../../electron/domains/ai/uitest/uitest-ipc";

describe("uitest 工具组无人值守剔除（R8）", () => {
  it("installUitestTools 注册 9 个 uitest_ 工具进 registry", () => {
    installUitestTools();
    const names = registry.getDefinitions().map((def) => def.name);
    const uitestNames = names.filter((n) => n.startsWith("uitest_"));
    expect(uitestNames).toHaveLength(9);
    expect(uitestNames).toContain("uitest_open");
    expect(uitestNames).toContain("uitest_har");
    expect(uitestNames).toContain("uitest_save_case");
    expect(uitestNames).toContain("uitest_close");
  });

  it("collectTools 结果不含 uitest_*（会话门禁工具，无人值守语境无消费方）", async () => {
    installUitestTools();
    expect(
      registry.getDefinitions().some((def) => def.name.startsWith("uitest_")),
    ).toBe(true);
    const tools = await collectTools("/tmp/ws", []);
    expect(tools.some((t) => t.name.startsWith("uitest_"))).toBe(false);
  });

  it("无目录路径分支（mcp-only 过滤）同样不含 uitest_*", async () => {
    installUitestTools();
    const tools = await collectTools(undefined, []);
    expect(tools.some((t) => t.name.startsWith("uitest_"))).toBe(false);
  });
});
