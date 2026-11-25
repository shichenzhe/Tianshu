/**
 * B1 批 Task 3：密文行进连接路径缺口修复钉住——repo 各联动点
 * （create/update/delete/setEnabled/reconnect）与 Application findMany 共用
 * toMcpConfig：env/headers/oauthToken 密文列先 openSecret 解密再 parseMcpRow
 * （现状：JSON.parse("enc:v1:...") 失败 → headers/env 静默丢失进 connect）。
 * secret-field 替身（信封前缀模拟）+ prisma 内存表 + manager 替身捕获
 * connect/setEnabled 实收配置。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn() },
  shell: { openExternal: vi.fn() },
}));
vi.mock("../../electron/commons/ipc-user", () => ({ handleUser: vi.fn() }));
vi.mock("../../electron/commons/Log", () => ({
  default: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

const mocks = vi.hoisted(() => ({
  sealSecret: vi.fn(async (field: string, value: string | null) =>
    value === null || value === "" ? value : `sealed:${field}:${value}`,
  ),
  openSecret: vi.fn(async (field: string, stored: string | null) => {
    if (stored === null) return null;
    const marker = `sealed:${field}:`;
    return stored.startsWith(marker) ? stored.slice(marker.length) : stored;
  }),
}));

vi.mock("../../electron/domains/security/secret-field", () => ({
  sealSecret: mocks.sealSecret,
  openSecret: mocks.openSecret,
}));

type Row = {
  id: number;
  userId: number | null;
  name: string;
  transport: string;
  command?: string | null;
  args?: string | null;
  env?: string | null;
  url?: string | null;
  headers?: string | null;
  oauthToken?: string | null;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
};

const table: Row[] = [];
let nextId = 1;

vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    mcpServer: {
      findMany: vi.fn(async ({ where }: { where: { userId: number } }) =>
        table.filter((r) => r.userId === where.userId),
      ),
      findFirst: vi.fn(
        async ({ where }: { where: { id: number; userId: number } }) =>
          table.find((r) => r.id === where.id && r.userId === where.userId),
      ),
      findUnique: vi.fn(async ({ where }: { where: { id: number } }) =>
        table.find((r) => r.id === where.id),
      ),
      create: vi.fn(async ({ data }: { data: Partial<Row> }) => {
        const row: Row = {
          id: nextId++,
          userId: 1,
          name: "",
          transport: "stdio",
          enabled: true,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        } as Row;
        table.push(row);
        return row;
      }),
      update: vi.fn(
        async ({
          where,
          data,
        }: {
          where: { id: number };
          data: Partial<Row>;
        }) => {
          // 真 prisma 返回新对象：update 以克隆替换（防 before/row 同引用
          // 致 repo 的 enabled 变化钩子误判未变）
          const idx = table.findIndex((r) => r.id === where.id);
          const next = {
            ...table[idx],
            ...data,
            updatedAt: new Date(),
          } as Row;
          table[idx] = next;
          return next;
        },
      ),
      delete: vi.fn(async ({ where }: { where: { id: number } }) => {
        const idx = table.findIndex((r) => r.id === where.id);
        return table.splice(idx, 1)[0];
      }),
    },
  },
}));

import { McpRepository } from "../../electron/domains/ai/mcp/mcp.repo";
import { toMcpConfig } from "../../electron/domains/ai/mcp/mcp.repo";
import type { McpManager } from "../../electron/domains/ai/agent/mcp-manager";

function managerDouble() {
  return {
    connect: vi.fn(async () => undefined),
    setEnabled: vi.fn(async () => undefined),
    reconnect: vi.fn(async () => undefined),
    unregisterByName: vi.fn(),
  };
}

beforeEach(() => {
  table.length = 0;
  nextId = 1;
  vi.clearAllMocks();
});

describe("toMcpConfig 密文行解密（缺口修复本体）", () => {
  it("env/headers/oauthToken 密文列解密后可达 parseMcpRow（oauthState 可解析）", async () => {
    const config = await toMcpConfig({
      id: 5,
      name: "saas",
      transport: "http",
      env: `sealed:mcp.env:${JSON.stringify({ KEY: "v" })}`,
      url: "https://mcp.example.com/mcp",
      headers: `sealed:mcp.headers:${JSON.stringify({ Authorization: "Bearer x" })}`,
      oauthToken: `sealed:mcp.oauth:${JSON.stringify({
        tokens: { access_token: "at", token_type: "Bearer" },
      })}`,
      enabled: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(config).toMatchObject({
      id: 5,
      transport: "http",
      url: "https://mcp.example.com/mcp",
      env: { KEY: "v" },
      headers: { Authorization: "Bearer x" },
      oauthState: { tokens: { access_token: "at", token_type: "Bearer" } },
    });
    expect(mocks.openSecret).toHaveBeenCalledWith(
      "mcp.env",
      expect.any(String),
    );
    expect(mocks.openSecret).toHaveBeenCalledWith(
      "mcp.headers",
      expect.any(String),
    );
    expect(mocks.openSecret).toHaveBeenCalledWith(
      "mcp.oauth",
      expect.any(String),
    );
  });

  it("明文旧值/缺省列零变化透传", async () => {
    const config = await toMcpConfig({
      id: 6,
      name: "legacy",
      transport: "http",
      headers: JSON.stringify({ "X-Old": "plain" }),
      url: "https://old.example.com",
      enabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    expect(config.headers).toEqual({ "X-Old": "plain" });
    expect(config.env).toBeUndefined();
    expect(config.oauthState).toBeUndefined();
  });
});

describe("repo 联动点解密直达 manager（Application findMany 同款）", () => {
  it("create(enabled)：manager.connect 收到解密后的 headers", async () => {
    const manager = managerDouble();
    const repo = new McpRepository(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      undefined as any,
      manager as unknown as McpManager,
    );
    await repo.create(
      {
        name: "saas",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: JSON.stringify({ Authorization: "Bearer secret" }),
        enabled: true,
      },
      1,
    );
    expect(manager.connect).toHaveBeenCalledTimes(1);
    const config = manager.connect.mock.calls[0][0];
    expect(config.headers).toEqual({ Authorization: "Bearer secret" });
  });

  it("reconnect：manager.reconnect 收到解密后的 headers", async () => {
    const manager = managerDouble();
    const repo = new McpRepository(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      undefined as any,
      manager as unknown as McpManager,
    );
    const created = await repo.create(
      {
        name: "saas2",
        transport: "http",
        url: "https://mcp.example.com/mcp",
        headers: JSON.stringify({ "X-Key": "k" }),
        enabled: true,
      },
      1,
    );
    manager.connect.mockClear();
    await repo.reconnect(created.id, 1);
    expect(manager.reconnect).toHaveBeenCalledTimes(1);
    expect(manager.reconnect.mock.calls[0][0].headers).toEqual({
      "X-Key": "k",
    });
  });

  it("update：enabled 变化时 setEnabled 收到解密后的 env", async () => {
    const manager = managerDouble();
    const repo = new McpRepository(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      undefined as any,
      manager as unknown as McpManager,
    );
    const created = await repo.create(
      {
        name: "stdio-one",
        transport: "stdio",
        command: "npx",
        env: JSON.stringify({ TOKEN: "t" }),
        enabled: true,
      },
      1,
    );
    await repo.update(
      {
        id: created.id,
        name: "stdio-one",
        transport: "stdio",
        command: "npx",
        env: JSON.stringify({ TOKEN: "t2" }),
        enabled: false,
      },
      1,
    );
    expect(manager.setEnabled).toHaveBeenCalledWith(
      expect.objectContaining({ env: { TOKEN: "t2" } }),
      false,
    );
  });
});

describe("list 记录 oauth 摘要（detail 面数据源，token 不出）", () => {
  it("授权态行列 → record.oauth 摘要枚举；无授权态 → none", async () => {
    const repo = new McpRepository(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      undefined as any,
    );
    await repo.create(
      {
        name: "saas-ok",
        transport: "http",
        url: "https://mcp.example.com/a",
        enabled: false,
      },
      1,
    );
    await repo.create(
      {
        name: "saas-authed",
        transport: "http",
        url: "https://mcp.example.com/b",
        enabled: false,
        headers: JSON.stringify({ "X-K": "v" }),
      },
      1,
    );
    // 手工植入授权态（生产经 OAuth 流落库）
    table[1].oauthToken = `sealed:mcp.oauth:${JSON.stringify({
      tokens: { access_token: "at-secret", token_type: "Bearer" },
      tokensSavedAt: Date.now(),
    })}`;
    const records = await repo.list(1);
    expect(records.find((r) => r.name === "saas-ok")?.oauth).toBe("none");
    expect(records.find((r) => r.name === "saas-authed")?.oauth).toBe(
      "authorized",
    );
    expect(JSON.stringify(records)).not.toContain("at-secret");
  });
});
