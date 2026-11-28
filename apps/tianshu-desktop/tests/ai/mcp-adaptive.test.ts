/**
 * MCP 折叠会话级自适应——chat 装配面接线（skills-tools-mcp §6-3）：
 * collectToolDefinitions 的 MCP 前缀面替换为 manager 自适应面（按会话
 * contextWindow 动态调线）；未安装 manager 时回落 registry 静态线
 * （测试/局部装配零扰动）。与 mcp-manager.test.ts 的 adaptiveDefinitions
 * 直测互补，此处钉「装配层真的换了面 + 窗口真的透传」。
 */
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
    isPackaged: false,
  },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
}));

import { ensureTokenCounting, resetTokenCountingForTests } from "@tianshu/core";
import {
  McpManager,
  installMcpAdaptiveSource,
  mcpAdaptiveDefinitions,
  type McpClientLike,
  type McpServerConfig,
} from "../../electron/domains/ai/agent/mcp-manager";
import {
  registry,
  registerTools,
  unregisterTools,
} from "../../electron/domains/ai/agent/tool-registry";
import ChatService from "../../electron/domains/ai/chat/chat.service";
import type { ToolDefinition } from "../../electron/domains/ai/agent/file-tools";

/**
 * B4 批 Task 2：折叠计量换 countTextTokens 校准基线——自适应判定依赖
 * 计数口径，本套件钉校准态；夹具 CJK（1 字符 1 token）
 */
beforeAll(async () => {
  resetTokenCountingForTests();
  await ensureTokenCounting();
});

const server: McpServerConfig = {
  id: 1,
  name: "srv",
  transport: "stdio",
  command: "npx",
  args: ["-y", "fake-mcp"],
};

const client: McpClientLike = {
  listTools: async () => ({
    tools: [
      {
        name: "tool_a",
        description: "工".repeat(3000),
        inputSchema: { type: "object" },
      },
    ],
  }),
  callTool: async () => ({ content: [{ type: "text", text: "ok" }] }),
  close: async () => {},
};

const fakeMcpTool = (name: string): ToolDefinition => ({
  name,
  description: `伪 ${name}`,
  parameters: {},
  kind: "read",
  execute: async () => "ok",
});

/**
 * 超静态线夹具（B2 锚专用）：3 工具 × 1500 字 CJK 描述 + 显式 schema
 * ≈ 4.6K token（> 静态线 4000）——注册层 deferred=true；与
 * mcp-manager.test.ts 的 midTools 夹具同构（估值算术可辨）
 */
const overLineClient: McpClientLike = {
  listTools: async () => ({
    tools: [1, 2, 3].map((i) => ({
      name: `over_${i}`,
      description: "超".repeat(1500),
      inputSchema: { type: "object" },
    })),
  }),
  callTool: async () => ({ content: [{ type: "text", text: "ok" }] }),
  close: async () => {},
};

const overLineServer: McpServerConfig = {
  id: 2,
  name: "srv2",
  transport: "stdio",
  command: "npx",
  args: ["-y", "fake-mcp"],
};

afterEach(() => {
  installMcpAdaptiveSource(null);
  unregisterTools("mcp__");
});

/** 经 internals 直调 collectToolDefinitions（签名后两位固定：非项目/无门控） */
const collect = (svc: ChatService, modelContextWindow?: number | null) =>
  (
    svc as unknown as {
      collectToolDefinitions: (
        agent: unknown,
        skills: unknown[],
        isProjectSession: boolean,
        team: unknown,
        gate: unknown,
        expertRecommend: boolean,
        modelContextWindow?: number | null,
      ) => ToolDefinition[];
    }
  ).collectToolDefinitions(
    { workspacePath: "/tmp/ws", isToolAllowed: async () => false },
    [],
    false,
    null,
    { scenario: null, assistantBound: false, workflowCreatorEnabled: false },
    false,
    modelContextWindow,
  );

describe("collectToolDefinitions MCP 自适应面接线", () => {
  it("已安装 manager：registry 静态折叠面被替换为按窗口的自适应面", async () => {
    const manager = new McpManager({
      createClient: async () => client,
      prisma: { mcpServer: { findMany: async () => [] } },
    });
    await manager.connect(server);
    // 单工具 ≈3K token（CJK 1 字符 1 token）：静态线 4000 内直注（registry 面为直接工具）
    expect(
      registry.getDefinitions().some((d) => d.name === "mcp__srv__tool_a"),
    ).toBe(true);
    // 干扰项：registry 内另挂一个静态注册的伪 mcp 工具——必须被自适应面替换掉
    registerTools([fakeMcpTool("mcp__stale__ghost")]);

    installMcpAdaptiveSource(manager);
    const svc = new ChatService(
      {
        assertSessionOwned: async () => {},
        getSession: async () => null,
      } as never,
      undefined,
      null as never,
    );

    // 32K 窗（预算 1000 < 1.5K）：折叠为聚合两跳
    const small = collect(svc, 32 * 1024).map((d) => d.name);
    expect(small).toContain("mcp__srv__list_tools");
    expect(small).toContain("mcp__srv__call_tool");
    expect(small).not.toContain("mcp__srv__tool_a");
    // 静态注册的伪 mcp 面不再出现（registry mcp__ 前缀整体让位）
    expect(small).not.toContain("mcp__stale__ghost");

    // 标准窗（128K，预算 4000 > 1.5K）：直注
    const standard = collect(svc, 131072).map((d) => d.name);
    expect(standard).toContain("mcp__srv__tool_a");
    expect(standard).not.toContain("mcp__srv__call_tool");
  });

  it("未安装 manager：registry 静态面原样透出（测试/局部装配零扰动）", () => {
    registerTools([fakeMcpTool("mcp__plain__tool")]);
    const svc = new ChatService(
      {
        assertSessionOwned: async () => {},
        getSession: async () => null,
      } as never,
      undefined,
      null as never,
    );
    const names = collect(svc).map((d) => d.name);
    expect(names).toContain("mcp__plain__tool");
  });
});

/**
 * adaptiveDefinitions 快照隔离锚（B2 批 Task 2，特性测试钉死现有正确行为）：
 *
 * 审计结论（③审计项，读码 + grep 全量核对，2026-11-28）：
 * - adaptiveDefinitions（mcp-manager.ts :495-509）内部 `const defs` 逐调用
 *   新建、逐元素 spread 后整体 return——无任何模块级/实例级跨调用缓存数组，
 *   也从不 `return record.directDefs`（内部留存数组本体不出 manager）；
 * - record.directDefs 的全部写入均为整组赋值（connect :370 赋 map 新数组、
 *   catch :386 / unregisterByName :420 / setEnabled(false) :445 赋 `[]`），
 *   无就地突变（splice/length 清空）路径——records 突变不波及先前快照；
 * - mcpAdaptiveDefinitions 模块函数（:619-623）纯转发，adaptiveSource 为
 *   仅赋值 DI 缝（installMcpAdaptiveSource），非缓存；
 * - 元素级引用按不可变约定共享（对齐 B2 Global Constraints「浅拷贝快照、
 *   工具定义对象不做深拷贝」，与 T1 registry 快照同裁定）。
 * → 裁定 GREEN：无共享数组缺陷，仅补语义钉注释 + 本测试钉死。
 *
 * 夹具算术说明（brief「32K 折叠/128K 直注——超静态线夹具」的落地口径）：
 * 128K 窗自适应线 = 静态线 4000（surfaceBudgetFor 线性缩放 128K/128K×4000），
 * 超静态线（>4000 token）的 server 在 128K 直注在预算数学上不可达——
 * 故换窗重算锚用双 server manager：srv（单工具 ≈3K token，静态线内）
 * 承载 32K 折叠→128K 直注的字面断言对；srv2（≈4.6K token，超静态线、
 * 注册层 deferred=true）承载混合面与 1M unfold 真语义。窗口轴两端全查。
 */
describe("adaptiveDefinitions 快照隔离（B2 锚）", () => {
  /** 独立 manager（不装 ChatService——装配层接线由上方既有 describe 钉）；
   *  clientFor 按 row 分发 client（不同 server 各自的 listTools 目录） */
  const makeManager = (
    clientFor: (row: McpServerConfig) => McpClientLike,
  ): McpManager =>
    new McpManager({
      createClient: async (row) => clientFor(row),
      prisma: { mcpServer: { findMany: async () => [] } },
    });

  it("换窗重算（Review Focus 1）：同一 manager 32K/128K/1M 逐次判定正确且互不污染", async () => {
    const manager = makeManager((row) =>
      row.name === "srv2" ? overLineClient : client,
    );
    await manager.connect(server); // srv：tool_a ≈2.9K token（静态线内、超 32K 线）
    await manager.connect(overLineServer); // srv2：3 工具 ≈4.5K token（超静态线）
    // 夹具自检：注册层静态线判定——srv 直注、srv2 折叠（deferred 位不参与
    // 自适应判定，此处仅钉夹具状态）
    expect(manager.getStatuses().map((s) => s.deferred)).toEqual([false, true]);

    // 经模块函数转发面调用（钉 mcpAdaptiveDefinitions 转发无缓存）
    installMcpAdaptiveSource(manager);

    // 32K（预算 1000）：两 server 均折叠为 list_tools/call_tool 两跳形态
    const small1 = mcpAdaptiveDefinitions(32 * 1024).map((d) => d.name);
    expect(small1).toEqual([
      "mcp__srv__list_tools",
      "mcp__srv__call_tool",
      "mcp__srv2__list_tools",
      "mcp__srv2__call_tool",
    ]);

    // 128K（预算 4000 = 静态线）：srv 直注；srv2（4.6K > 4000）仍折叠——
    // 直注/折叠混合面，各 server 预算线各自正确
    const mid = mcpAdaptiveDefinitions(131072).map((d) => d.name);
    expect(mid).toEqual([
      "mcp__srv__tool_a",
      "mcp__srv2__list_tools",
      "mcp__srv2__call_tool",
    ]);

    // 1M（预算 8000 封顶）：两 server 均直注——超静态线 server unfold
    const large = mcpAdaptiveDefinitions(1024 * 1024).map((d) => d.name);
    expect(large).toEqual([
      "mcp__srv__tool_a",
      "mcp__srv2__over_1",
      "mcp__srv2__over_2",
      "mcp__srv2__over_3",
    ]);

    // 换回小窗仍折叠、回 128K 仍混合——首调用结果不粘滞（无缓存污染，
    // 正反两方向均验）
    expect(mcpAdaptiveDefinitions(32 * 1024).map((d) => d.name)).toEqual(
      small1,
    );
    expect(mcpAdaptiveDefinitions(131072).map((d) => d.name)).toEqual(mid);
  });

  it("结果隔离：records 突变（重连换目录/停用）不波及已返回数组，新调用反映新状态", async () => {
    let catalogTools = [
      {
        name: "tool_a",
        description: "工".repeat(3000),
        inputSchema: { type: "object" },
      },
    ];
    const manager = makeManager(() => ({
      listTools: async () => ({ tools: catalogTools }),
      callTool: async () => ({ content: [{ type: "text", text: "ok" }] }),
      close: async () => {},
    }));
    await manager.connect(server);
    installMcpAdaptiveSource(manager);

    const R = mcpAdaptiveDefinitions(131072);
    const rNames = R.map((d) => d.name);
    expect(rNames).toEqual(["mcp__srv__tool_a"]);

    // 审计锚（行为面）：返回数组每次新建——两次调用引用不同；向「某一
    // 份返回数组」push 哨兵不泄漏进 manager（R 本体不动、后续调用无哨兵）
    expect(mcpAdaptiveDefinitions(131072)).not.toBe(R);
    const R0 = mcpAdaptiveDefinitions(131072);
    R0.push(fakeMcpTool("mcp__sentinel__ghost"));
    expect(R.map((d) => d.name)).toEqual(rNames);
    expect(mcpAdaptiveDefinitions(131072).map((d) => d.name)).toEqual(rNames);

    // 突变一：重连——listTools 目录整组换成新工具（模拟远端工具面变化）
    catalogTools = [
      {
        name: "tool_b",
        description: "具".repeat(3000),
        inputSchema: { type: "object" },
      },
    ];
    await manager.reconnect(server);
    // 旧快照内容不变
    expect(R.map((d) => d.name)).toEqual(["mcp__srv__tool_a"]);
    // 新调用反映新状态
    expect(mcpAdaptiveDefinitions(131072).map((d) => d.name)).toEqual([
      "mcp__srv__tool_b",
    ]);
    // R 与新快照互不相干（引用与内容双隔离）
    const R2 = mcpAdaptiveDefinitions(131072);
    expect(R2).not.toBe(R);
    expect(R2.map((d) => d.name)).not.toEqual(R.map((d) => d.name));

    // 突变二：停用——connected 态记录退出自适应面
    await manager.setEnabled(server, false);
    expect(R.map((d) => d.name)).toEqual(["mcp__srv__tool_a"]);
    expect(mcpAdaptiveDefinitions(131072)).toEqual([]);
  });
});
