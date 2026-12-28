// T16 连接注册表 + 控制端 IPC 面：CRUD 持久化（option 表 prisma 替身——
// type="app" name="serverConnections" JSON）/配置校验/testConnection（真
// DirectTransport 打假被控端：capabilities 协商与 401→invalid-token）/
// session 透传（starter 包装体原样返回 + 401/4010 → 连接态 invalid-token
// 粘滞）/事件桥（message.chunk→server:chunk:<connId>:<sessionId>、
// session.*→server:event:<connId> 合并通道）/本地无头端（临时产物脚本
// spawn dist/src/main.js 实测路径 + upsert local 连接 + 启停状态）。
import http from "node:http";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  // app.isPackaged=false：本地无头端仅 dev 态（spawn 链路见 supervisor-local.test）
  app: { isPackaged: false },
  ipcMain: { handle: vi.fn() },
  BrowserWindow: { getAllWindows: vi.fn(() => []) },
  // 安全批 D1：persistence 密封链引 safeStorage（测试环境不可用→
  // master-key 走 hex 降级，密封语义仍真实执行）
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: () => {
      throw new Error("safeStorage unavailable in test");
    },
    decryptString: () => {
      throw new Error("safeStorage unavailable in test");
    },
  },
}));
vi.mock("../../../electron/commons/Log", () => ({
  default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

// prisma 替身：option 表三操作内存实现（findFirst/update/create）
const optionRows: Array<{
  id: number;
  type: string;
  name: string;
  value: string;
}> = [];
const prismaStub = vi.hoisted(() => ({
  option: {
    findFirst: vi.fn(),
    update: vi.fn(),
    create: vi.fn(),
  },
}));
vi.mock("../../../electron/commons/prisma-client", () => ({
  default: prismaStub,
}));

import { ipcMain, BrowserWindow } from "electron";
import {
  ConnectionRegistry,
  LOCAL_CONNECTION_ID,
  localServerStatus,
  restoreActiveConnection,
  startLocalServer,
  stopLocalServer,
  type ConnectionConfig,
  type PersistedShape,
  type ServerEvent,
} from "../../../electron/domains/console/connections";
import { registerServerIpc } from "../../../electron/domains/console/ipc";
import { HANDSHAKE_PREFIX } from "../../../electron/domains/console/supervisor";
import {
  TransportBase,
  type TransportRequestResult,
} from "../../../electron/domains/console/transport";

/** option 表内存实现装配（每用例重置行与调用记录） */
function resetOptionTable(): void {
  optionRows.length = 0;
  prismaStub.option.findFirst.mockImplementation(
    async (args: {
      where: { type: string; name: string };
      select?: unknown;
    }) => {
      const row = optionRows.find(
        (r) => r.type === args.where.type && r.name === args.where.name,
      );
      if (!row) return null;
      return args.select ? { id: row.id } : row;
    },
  );
  prismaStub.option.update.mockImplementation(
    async (args: { where: { id: number }; data: { value: string } }) => {
      const row = optionRows.find((r) => r.id === args.where.id)!;
      row.value = args.data.value;
      return row;
    },
  );
  prismaStub.option.create.mockImplementation(
    async (args: { data: { type: string; name: string; value: string } }) => {
      const row = { id: optionRows.length + 1, ...args.data };
      optionRows.push(row);
      return row;
    },
  );
}

function readPersistedShape(): PersistedShape {
  // 安全批 D1：security.masterKey 行与连接行并存——按 name 定位连接行
  const row = optionRows.find((r) => r.name === "serverConnections");
  expect(row).toBeDefined();
  return JSON.parse(row!.value) as PersistedShape;
}

const DIRECT_CONFIG: ConnectionConfig = {
  id: "conn-1",
  name: "测试直连",
  mode: "direct",
  baseUrl: "http://127.0.0.1:1",
  token: "face-token",
};

/** 假被控端：Bearer 鉴权（token=null 关鉴权）+ /info + /event（SSE 首帧
 * server.connected）+ POST session/query（direct-transport.test 同构子集） */
class FakeFace {
  private readonly sseStreams = new Set<http.ServerResponse>();
  /** POST /session/approve 收到的请求体（T17 透传断言用） */
  public readonly approveRequests: unknown[] = [];
  /** 运行会话三端点收到的路径与请求体（Task 9 透传断言用） */
  public readonly runSessionRequests: Array<{ path: string; body: unknown }> =
    [];
  /** 团队通道收到的第二头与 query 串（团队批 T5 透传断言用） */
  public readonly teamRequests: Array<{
    path: string;
    member: string | string[] | undefined;
  }> = [];
  /** 全量请求线记录（method/path/raw body——中心用例库通道接线断言用） */
  public readonly wireRequests: Array<{
    method: string;
    path: string;
    body: string;
  }> = [];
  private constructor(
    private readonly server: http.Server,
    public token: string | null,
  ) {}

  static async start(port: number, token: string | null): Promise<FakeFace> {
    const holder: { face: FakeFace | null } = { face: null };
    const server = http.createServer((req, res) => handle(req, res));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", reject);
        resolve();
      });
    });
    const face = new FakeFace(server, token);
    holder.face = face;
    return face;

    function handle(req: http.IncomingMessage, res: http.ServerResponse): void {
      const face = holder.face!;
      if (
        face.token !== null &&
        req.headers.authorization !== `Bearer ${face.token}`
      ) {
        reply(res, 401, null, "4010", "未认证");
        return;
      }
      if (req.method === "GET" && req.url?.startsWith("/event")) {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
        });
        face.sseStreams.add(res);
        res.on("close", () => face.sseStreams.delete(res));
        res.write(
          sseFrame("server.connected", {
            instanceId: "fake-instance",
            capabilities: ["chat", "provider"],
            // 批3B：协议版本上报（注册表 ConnectionView 透传）
            protocolVersion: 1,
          }),
        );
        return;
      }
      let raw = "";
      req.on("data", (chunk: Buffer) => {
        raw += chunk.toString("utf8");
      });
      req.on("end", () => {
        face.wireRequests.push({
          method: req.method ?? "",
          path: req.url!,
          body: raw,
        });
        if (req.method === "GET" && req.url?.startsWith("/info")) {
          reply(res, 200, {
            name: "fake-face",
            version: "0.0.0",
            instanceId: "fake-instance",
            capabilities: ["chat", "provider"],
            // 批3B：协议版本上报（testConnection 结果透传）
            protocolVersion: 1,
          });
          return;
        }
        // 团队面（团队批 T5）：记第二头与 query 串，供成员 AK 透传断言
        if (
          req.method === "GET" &&
          (req.url?.startsWith("/team/info") ||
            req.url?.startsWith("/team/activity"))
        ) {
          face.teamRequests.push({
            path: req.url!,
            member: req.headers["x-tianshu-member"],
          });
          if (req.url.startsWith("/team/info")) {
            reply(res, 200, { claimed: true, role: "owner" });
          } else {
            reply(res, 200, [
              {
                id: "log-1",
                memberId: "m-owner",
                action: "claimOwner",
                detail: null,
                createdAt: "2026-11-28T00:00:00.000Z",
              },
            ]);
          }
          return;
        }
        if (req.method === "POST" && req.url?.startsWith("/session/query")) {
          const body = raw ? (JSON.parse(raw) as { page?: number }) : {};
          reply(res, 200, {
            page: body.page ?? 1,
            pageSize: 100,
            records: [],
            total: 0,
          });
          return;
        }
        if (req.method === "POST" && req.url?.startsWith("/session/approve")) {
          face.approveRequests.push(raw ? JSON.parse(raw) : {});
          reply(res, 200, { responded: true });
          return;
        }
        if (
          req.method === "POST" &&
          [
            "/automation/runGroups",
            "/automation/runById",
            "/automation/ensureRunSession",
          ].includes(req.url ?? "")
        ) {
          const body = raw ? JSON.parse(raw) : {};
          face.runSessionRequests.push({ path: req.url!, body });
          if (req.url === "/automation/runGroups") {
            reply(res, 200, [
              {
                kind: "graph",
                ownerId: 3,
                name: "remote-flow",
                workspaceId: 8,
                hasRuns: true,
              },
            ]);
          } else if (req.url === "/automation/runById") {
            reply(res, 200, {
              id: 9,
              taskId: null,
              graphId: 3,
              taskName: "remote-flow",
              workspaceId: 8,
              graphTrace: '[{"id":"node-1"}]',
              graphJsonSnapshot: '{"nodes":[{"id":"node-1"}],"edges":[]}',
              attempt: 1,
              triggerType: "manual",
              status: "success",
              startedAt: "2026-11-20T09:00:00.000Z",
            });
          } else {
            reply(res, 200, { runId: 9, sessionId: 90, created: true });
          }
          return;
        }
        reply(res, 404, null, "4040", "接口不存在");
      });
    }
  }

  sendEvent(type: string, payload: unknown): void {
    for (const res of this.sseStreams) {
      if (!res.destroyed) res.write(sseFrame(type, payload));
    }
  }

  kill(): Promise<void> {
    this.server.closeAllConnections?.();
    return new Promise((resolve) => this.server.close(() => resolve()));
  }
}

function sseFrame(type: string, payload: unknown): string {
  return `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
}

function reply(
  res: http.ServerResponse,
  status: number,
  data: unknown,
  code = "2000",
  message = "success",
): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify({ code, success: code === "2000", data, message }));
}

function reservePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

const registries: ConnectionRegistry[] = [];

function newRegistry(
  options: { testTimeoutMs?: number } = {},
): ConnectionRegistry {
  const registry = new ConnectionRegistry(options);
  registries.push(registry);
  return registry;
}

beforeEach(() => {
  resetOptionTable();
  vi.mocked(BrowserWindow.getAllWindows).mockReturnValue([
    { webContents: { send: vi.fn() } } as never,
  ]);
});

afterEach(() => {
  for (const registry of registries) registry.closeAll();
  registries.length = 0;
});

describe("连接注册表 CRUD（option 表持久化）", () => {
  it("save 持久化到 option 行；list 合并运行态；delete 移除并清活动", async () => {
    const registry = newRegistry();
    const afterSave = await registry.saveConnection(DIRECT_CONFIG);
    expect(afterSave.connections).toHaveLength(1);
    expect(afterSave.connections[0]).toMatchObject({
      id: "conn-1",
      mode: "direct",
    });
    // 保存即建链（2026-11-09 修复）：返回值不再是死锁态 idle——entry 已建
    // （openSecretFields 走 crypto 线程池宏任务，不可达端口的
    // ECONNREFUSED 可能抢在 list() 映射前落地，connecting/reconnecting
    // 两端皆合法；唯一不合法的是无 entry 的 idle）
    expect(
      ["connecting", "reconnecting"].includes(
        afterSave.connections[0].state ?? "",
      ),
    ).toBe(true);
    // 安全批 D1：token 密封落表（enc:v1: 前缀 + base64；其余字段原样）
    const persisted = readPersistedShape()
      .connections[0] as typeof DIRECT_CONFIG & { token: string };
    expect(persisted.id).toBe(DIRECT_CONFIG.id);
    expect(persisted.token).toMatch(/^enc:v1:/);
    expect(persisted.token).not.toContain(DIRECT_CONFIG.token);

    await registry.activate("conn-1");
    expect(readPersistedShape().activeConnId).toBe("conn-1");

    const afterDelete = await registry.deleteConnection("conn-1");
    expect(afterDelete).toEqual({ activeConnId: null, connections: [] });
    expect(readPersistedShape().connections).toEqual([]);
  });

  it("安全批 B7：公网/域名明文 ws:// 拒绝；内网字面 IP 与 localhost 放行", async () => {
    const registry = newRegistry();
    const relayBase = {
      name: "中继",
      mode: "relay" as const,
      relayToken: "t",
      connectionId: "inst-1",
    };
    // 域名与公网 IP 的 ws:// 拒（凭证走 URL query 可被嗅探）
    await expect(
      registry.saveConnection({
        ...relayBase,
        id: "c-x1",
        relayUrl: "ws://relay.example.com/ws",
      }),
    ).rejects.toThrow(/wss/);
    await expect(
      registry.saveConnection({
        ...relayBase,
        id: "c-x2",
        relayUrl: "ws://8.8.8.8/ws",
      }),
    ).rejects.toThrow(/wss/);
    // 十六进制编码 IP（0x7f000001）被 Node URL 归一为 127.0.0.1
    // （loopback）——按 loopback 语义放行（非绕过：归一后判定）
    await expect(
      registry.saveConnection({
        ...relayBase,
        id: "c-x3",
        relayUrl: "ws://0x7f000001/ws",
      }),
    ).resolves.toBeDefined();
    // 内网字面 IP 与 localhost 放行
    for (const relayUrl of [
      "ws://127.0.0.1:8080/ws",
      "ws://localhost:8080/ws",
      "ws://192.168.1.5:8080/ws",
      "ws://10.0.0.2:8080/ws",
    ]) {
      await expect(
        registry.saveConnection({ ...relayBase, id: "c-ok", relayUrl }),
      ).resolves.toBeDefined();
    }
    // wss:// 任意形态放行
    await expect(
      registry.saveConnection({
        ...relayBase,
        id: "c-wss",
        relayUrl: "wss://relay.example.com/ws",
      }),
    ).resolves.toBeDefined();
  });

  it("安全批 S2：relay 新建缺省 required；存量更新不动原值；显式 auto 尊重", async () => {
    const registry = newRegistry();
    const relayBase = {
      name: "中继",
      mode: "relay" as const,
      relayUrl: "ws://127.0.0.1:1/ws",
      relayToken: "t",
      connectionId: "inst-1",
    };
    // 新建不带 e2eMode：缺省 required（direct 连接无 e2e 面，不注入）
    await registry.saveConnection({ ...relayBase, id: "c-new" });
    expect(
      readPersistedShape().connections.find((c) => c.id === "c-new"),
    ).toMatchObject({ e2eMode: "required" });

    // 显式 auto 的新建：尊重用户选择
    await registry.saveConnection({
      ...relayBase,
      id: "c-auto",
      e2eMode: "auto",
    });
    expect(
      readPersistedShape().connections.find((c) => c.id === "c-auto"),
    ).toMatchObject({ e2eMode: "auto" });

    // 存量更新（同 id 重存、不带 e2eMode）：全量替换语义下字段丢失
    // （回落运行时 auto），但不会被缺省强置 required——存量连接不会
    // 因本批改动而「升级加密要求」破坏既有可用性
    await registry.saveConnection({ ...relayBase, id: "c-auto", name: "改名" });
    expect(
      readPersistedShape().connections.find((c) => c.id === "c-auto"),
    ).toMatchObject({ name: "改名" });
    expect(
      readPersistedShape().connections.find((c) => c.id === "c-auto")?.e2eMode,
    ).toBeUndefined();
  });

  it("配置校验：缺 id/名称、非法 mode、direct 缺 baseUrl、relay 缺三元组拒绝", async () => {
    const registry = newRegistry();
    await expect(
      registry.saveConnection({ ...DIRECT_CONFIG, id: "" }),
    ).rejects.toThrow(/id/);
    await expect(
      registry.saveConnection({ ...DIRECT_CONFIG, name: " " }),
    ).rejects.toThrow(/名称/);
    await expect(
      registry.saveConnection({ ...DIRECT_CONFIG, mode: "p2p" as never }),
    ).rejects.toThrow(/direct 或 relay/);
    await expect(
      registry.saveConnection({
        id: "c2",
        name: "n",
        mode: "direct",
        baseUrl: "notaurl",
      }),
    ).rejects.toThrow(/baseUrl/);
    await expect(
      registry.saveConnection({
        id: "c3",
        name: "n",
        mode: "relay",
        relayUrl: "ws://127.0.0.1:1/ws",
      }),
    ).rejects.toThrow(/relayToken/);
    await expect(
      registry.saveConnection({
        id: "c4",
        name: "n",
        mode: "relay",
        relayUrl: "ws://127.0.0.1:1/ws",
        relayToken: "t",
        connectionId: "i",
        e2eMode: "off" as never,
      }),
    ).rejects.toThrow(/auto 或 required/);
  });
});

describe("TOFU 指纹确认仪式（P0-1，design/security §6）", () => {
  /** 直插一行既有连接（模拟旧版自动回填落库的存量数据） */
  function seedLegacyRelayConnection(
    over: Partial<ConnectionConfig> = {},
  ): void {
    const config: ConnectionConfig = {
      id: "c-legacy",
      name: "存量中继",
      mode: "relay",
      relayUrl: "ws://127.0.0.1:18412/ws",
      relayToken: "rt",
      connectionId: "inst-legacy",
      ...over,
    };
    optionRows.push({
      id: optionRows.length + 1,
      type: "app",
      name: "serverConnections",
      value: JSON.stringify({
        connections: [config],
        activeConnId: null,
      }),
    });
  }

  it("迁移：存量已回填指纹连接视为已确认（load 补 confirmedAt）——升级后不进待确认弹窗", async () => {
    seedLegacyRelayConnection({ fingerprint: "0123456789abcdef" });
    const registry = newRegistry();
    const list = await registry.list();
    // option 表 JSON 无行级 createdAt 可取——迁移以升级首见时刻代替（显示口径）
    expect(list.connections[0].fingerprint).toBe("0123456789abcdef");
    expect(list.connections[0].confirmedAt).toMatch(
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/,
    );
    // 无指纹（TOFU 未确认）不补
    resetOptionTable();
    seedLegacyRelayConnection();
    const registry2 = newRegistry();
    const list2 = await registry2.list();
    expect(list2.connections[0].confirmedAt).toBeUndefined();
    // 幂等：已带 confirmedAt 的行不覆盖
    resetOptionTable();
    seedLegacyRelayConnection({
      fingerprint: "0123456789abcdef",
      confirmedAt: "2020-01-01T00:00:00.000Z",
    });
    const registry3 = newRegistry();
    const list3 = await registry3.list();
    expect(list3.connections[0].confirmedAt).toBe("2020-01-01T00:00:00.000Z");
  });

  it("saveConnection confirmedAt 语义：手工录入/更换指纹 = 显式核对（记 now）；指纹未动保留；清空指纹回到待确认", async () => {
    const registry = newRegistry();
    const relayBase = {
      name: "中继",
      mode: "relay" as const,
      relayUrl: "ws://127.0.0.1:1/ws",
      relayToken: "t",
      connectionId: "inst-1",
      fingerprint: "0123456789abcdef",
    };
    // 手工录入指纹（新连接）= 用户带外核对行为 → confirmedAt 落档
    await registry.saveConnection({ ...relayBase, id: "c-fp" });
    const saved = readPersistedShape().connections.find((c) => c.id === "c-fp");
    expect(saved?.confirmedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);

    // 指纹未动改其它字段：confirmedAt 保留（不重置）
    await new Promise((resolve) => setTimeout(resolve, 10));
    await registry.saveConnection({
      ...relayBase,
      id: "c-fp",
      name: "改名",
    });
    const renamed = readPersistedShape().connections.find(
      (c) => c.id === "c-fp",
    );
    expect(renamed?.confirmedAt).toBe(saved?.confirmedAt);

    // 更换指纹 = 新一轮核对：confirmedAt 刷新
    await registry.saveConnection({
      ...relayBase,
      id: "c-fp",
      fingerprint: "fedcba9876543210",
    });
    const changed = readPersistedShape().connections.find(
      (c) => c.id === "c-fp",
    );
    expect(changed?.fingerprint).toBe("fedcba9876543210");
    expect(changed?.confirmedAt).not.toBe(saved?.confirmedAt);

    // 清空指纹（TOFU 重来）：confirmedAt 一并清除
    const { fingerprint: _fp, ...noFp } = relayBase;
    await registry.saveConnection({ ...noFp, id: "c-fp" });
    const cleared = readPersistedShape().connections.find(
      (c) => c.id === "c-fp",
    );
    expect(cleared?.fingerprint).toBeUndefined();
    expect(cleared?.confirmedAt).toBeUndefined();
  });

  it("confirmFingerprint 守卫：不存在/direct/未协商指纹拒绝；已钉扎幂等返回", async () => {
    const registry = newRegistry();
    await expect(registry.confirmFingerprint("ghost")).rejects.toThrow(
      /不存在/,
    );
    await registry.saveConnection(DIRECT_CONFIG);
    await expect(registry.confirmFingerprint("conn-1")).rejects.toThrow(/中继/);
    // relay 连接从未建链（无协商指纹）：拒绝（UI 确认卡只在协商后出现）
    await registry.saveConnection({
      id: "c-relay",
      name: "中继",
      mode: "relay",
      relayUrl: "ws://127.0.0.1:1/ws",
      relayToken: "t",
      connectionId: "inst-1",
    });
    await expect(registry.confirmFingerprint("c-relay")).rejects.toThrow(
      /协商/,
    );
    // 已钉扎指纹（直插存量行——confirmFingerprint 的幂等面）：不覆盖返回。
    // 重置表后再插：findFirst 按 name 命中首行，须独占一行
    resetOptionTable();
    optionRows.push({
      id: optionRows.length + 1,
      type: "app",
      name: "serverConnections",
      value: JSON.stringify({
        connections: [
          {
            id: "c-pinned",
            name: "已钉扎",
            mode: "relay",
            relayUrl: "ws://127.0.0.1:1/ws",
            relayToken: "t",
            connectionId: "inst-2",
            fingerprint: "0123456789abcdef",
            confirmedAt: "2020-01-01T00:00:00.000Z",
          },
        ],
        activeConnId: null,
      }),
    });
    const list = await registry.confirmFingerprint("c-pinned");
    expect(list.connections.find((c) => c.id === "c-pinned")?.confirmedAt).toBe(
      "2020-01-01T00:00:00.000Z",
    );
    expect(
      readPersistedShape().connections.find((c) => c.id === "c-pinned")
        ?.fingerprint,
    ).toBe("0123456789abcdef");
  });
});

describe("testConnection", () => {
  it("假被控端：capabilities 协商成功", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    try {
      const registry = newRegistry();
      const result = await registry.test({
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
      });
      expect(result).toEqual({
        ok: true,
        instanceId: "fake-instance",
        capabilities: ["chat", "provider"],
        // 批3B：/info protocolVersion 透传（老被控端缺省→无此字段）
        protocolVersion: 1,
      });
    } finally {
      await face.kill();
    }
  }, 10_000);

  it("token 错误：401/4010 → reason=invalid-token（区别 lost/超时）", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    try {
      const registry = newRegistry();
      const result = await registry.test({
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
        token: "wrong-token",
      });
      expect(result).toMatchObject({ ok: false, reason: "invalid-token" });
    } finally {
      await face.kill();
    }
  }, 10_000);

  it("端口不通：reason=unreachable；relay 等不到建链：reason=timeout", async () => {
    const deadPort = await reservePort();
    const registry = newRegistry({ testTimeoutMs: 1_500 });
    const unreachable = await registry.test({
      ...DIRECT_CONFIG,
      baseUrl: `http://127.0.0.1:${deadPort}`,
    });
    expect(unreachable.ok).toBe(false);
    expect(["unreachable", "timeout"]).toContain(unreachable.reason);

    const timeout = await registry.test({
      id: "r",
      name: "r",
      mode: "relay",
      relayUrl: `ws://127.0.0.1:${deadPort}/ws`,
      relayToken: "rt",
      connectionId: "target",
    });
    expect(timeout).toMatchObject({ ok: false, reason: "timeout" });
  }, 10_000);
});

describe("session 透传与 invalid-token 连接态", () => {
  it("活动连接请求：包装体原样返回；事件 sink 分发；401/4010 → invalid-token 粘滞", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    const registry = newRegistry();
    const events: Array<{ connId: string; event: ServerEvent }> = [];
    registry.setEventSink((connId, event) => events.push({ connId, event }));
    try {
      await registry.saveConnection({
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
      });
      await registry.activate("conn-1");

      const query = await registry.request(null, "POST", "session/query", {
        page: 2,
      });
      expect(query.status).toBe(200);
      expect(query.body).toEqual({
        code: "2000",
        success: true,
        data: { page: 2, pageSize: 100, records: [], total: 0 },
        message: "success",
      });

      // SSE 建流后 server.connected 就地消化为连接态 + 下发 sink（§13 项 2
      // 重连全量刷新——渲染层订阅 server:event:<connId> 后 refetch）
      await vi.waitFor(async () => {
        const list = await registry.list();
        expect(list.connections[0].state).toBe("connected");
        expect(list.connections[0].capabilities).toEqual(["chat", "provider"]);
        // 批3B：server.connected 上报的协议版本进 ConnectionView
        expect(list.connections[0].protocolVersion).toBe(1);
      });
      await vi.waitFor(() =>
        expect(events.map((e) => e.event.type)).toEqual(["server.connected"]),
      );
      face.sendEvent("message.chunk", {
        sessionId: 9,
        chunk: { type: "text", text: "hi" },
      });
      face.sendEvent("session.updated", {
        id: 9,
        title: null,
        updatedAt: "2026-10-17T00:00:00.000Z",
      });
      await vi.waitFor(() =>
        expect(events.map((e) => e.event.type)).toEqual([
          "server.connected",
          "message.chunk",
          "session.updated",
        ]),
      );
      expect(events[0].connId).toBe("conn-1");
      expect(events[0].event).toEqual({
        type: "server.connected",
        payload: {
          instanceId: "fake-instance",
          capabilities: ["chat", "provider"],
          protocolVersion: 1,
        },
      });

      // 撤 token：请求 401+4010 → 连接态 invalid-token（与 lost 区分）
      face.token = "rotated";
      const denied = await registry.request(null, "POST", "session/query", {});
      expect(denied.status).toBe(401);
      const list = await registry.list();
      expect(list.connections[0].state).toBe("invalid-token");
    } finally {
      await face.kill();
    }
  }, 12_000);

  it("无活动连接时请求拒绝；显式 connId 透传并切换活动连接", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    const registry = newRegistry();
    try {
      await expect(
        registry.request(null, "POST", "session/query", {}),
      ).rejects.toThrow(/活动连接/);
      await registry.saveConnection({
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
      });
      await registry.saveConnection({
        ...DIRECT_CONFIG,
        id: "conn-2",
        name: "第二连接",
        baseUrl: `http://127.0.0.1:${port}`,
      });
      // 显式 conn-2：透传 + 活动连接粘性切换
      const query = await registry.request(
        "conn-2",
        "POST",
        "session/query",
        {},
      );
      expect(query.body).toMatchObject({ code: "2000", success: true });
      expect(readPersistedShape().activeConnId).toBe("conn-2");
      // 缺省走新活动连接
      const again = await registry.request(null, "POST", "session/query", {});
      expect(again.body).toMatchObject({ code: "2000", success: true });
      // ghost connId（T15/T16 minor F1）：只报错不粘死 activeConnId——
      // 粘性持久化必须晚于存在性校验，否则首个 ghost 请求把缺省路径一并卡死
      await expect(
        registry.request("ghost", "POST", "session/query", {}),
      ).rejects.toThrow(/连接不存在/);
      expect(readPersistedShape().activeConnId).toBe("conn-2");
      const afterGhost = await registry.request(
        null,
        "POST",
        "session/query",
        {},
      );
      expect(afterGhost.body).toMatchObject({ code: "2000", success: true });
    } finally {
      await face.kill();
    }
  }, 12_000);

  it("非粘性请求（options.sticky=false，P-63）：显式 connId 只用来路由、不持久化 activeConnId；缺省（粘性）照旧切换；ghost connId 照旧只报错", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    const registry = newRegistry();
    try {
      await registry.saveConnection({
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
      });
      await registry.saveConnection({
        ...DIRECT_CONFIG,
        id: "conn-2",
        name: "第二连接",
        baseUrl: `http://127.0.0.1:${port}`,
      });
      await registry.activate("conn-1");
      expect(readPersistedShape().activeConnId).toBe("conn-1");

      // 非粘性：打到 conn-2，活动连接仍是 conn-1
      const browse = await registry.request(
        "conn-2",
        "GET",
        "graph-library/list",
        undefined,
        { sticky: false },
      );
      const last = face.wireRequests[face.wireRequests.length - 1];
      expect(last).toMatchObject({
        method: "GET",
        path: "/graph-library/list",
      });
      expect(browse.status).toBe(404); // 假被控端没有这个端点——只看路由，不看回包
      expect(readPersistedShape().activeConnId).toBe("conn-1");
      // 非粘性的 ghost connId：同样只报错、不粘死
      await expect(
        registry.request("ghost", "GET", "graph-library/list", undefined, {
          sticky: false,
        }),
      ).rejects.toThrow(/连接不存在/);
      expect(readPersistedShape().activeConnId).toBe("conn-1");
      // 缺省（粘性）照旧：显式 connId 切活动连接
      await registry.request("conn-2", "GET", "graph-library/list");
      expect(readPersistedShape().activeConnId).toBe("conn-2");
      // sticky: true 显式给出与缺省等价
      await registry.activate("conn-1");
      await registry.request("conn-2", "GET", "graph-library/list", undefined, {
        sticky: true,
      });
      expect(readPersistedShape().activeConnId).toBe("conn-2");
    } finally {
      await face.kill();
    }
  }, 12_000);
});

describe("IPC 装配（registerServerIpc）", () => {
  it("135 通道注册（run-session 批 +automationRunGroups/runById/ensureRunSession；orchestration 批 +graphToggle/graphRuns/graphRunNodes、切换即连批 +connectionActivate；automation/library 批 +automationRuns+library 十七端点、挂账收口批 +automationStats/libraryAddFiles/libraryImportFolder；P1 尾 +sessionRead；T17 +sessionApprove；审批消费批 T4 +sessionStatus；resumeTurn 远程化批 Task 3 +sessionResumeTurn；GA-T8 +graph/automation 九端点、P2-4 +automationToggle；UD-T2 +ui 三端点；TB-T2 +bridgeDecision；模型面 +provider 查存/删/测/拉取五端点；会话 +sessionDelete/update/regenerate；专家 +assistantQuery；CU 批 +editAndResend/accessMode；AL 批 +usage/skills 三端点；PM 批 +skillsSetEnabled；FA-T3 +files 三端点；WH 消费端批 +webhook 配置三端点；A9 会话内工具批 +compact/polish；P0-1 +monitorStats；TOFU 仪式批 +connectionConfirmFingerprint；团队批 T5 +team 九端点；中心用例库批 T4 +caseLibrary 十端点；团队凭据 vault 批 T3 +vault 元数据五直通——upload/get blob 面不注册；server 执行批 +uitestRun 九直通、通知关注批 +follow 两直通；uitest 批5 EN13 +runTraceRead 直通；HK 批 3 +hooks 审阅四直通；工作流团队共享批 +graphLibrary 六直通）；sessionList 走活动连接；事件桥推 server:chunk:*/server:event:*", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    const registry = newRegistry();
    registerServerIpc(registry);
    const send = vi.mocked(
      BrowserWindow.getAllWindows()[0].webContents.send,
    ) as ReturnType<typeof vi.fn>;
    try {
      const handlers = new Map(
        vi
          .mocked(ipcMain.handle)
          .mock.calls.map(([channel, handler]) => [channel as string, handler]),
      );
      expect([...handlers.keys()].sort()).toEqual([
        "server:assistantQuery",
        "server:automationDelete",
        "server:automationEnsureRunSession",
        "server:automationQuery",
        "server:automationRunById",
        "server:automationRunGroups",
        "server:automationRunNow",
        "server:automationRuns",
        "server:automationSave",
        "server:automationStats",
        "server:automationToggle",
        "server:bridgeDecision",
        "server:caseLibraryCreate",
        "server:caseLibraryDelete",
        "server:caseLibraryGet",
        "server:caseLibraryLease",
        "server:caseLibraryLeaseHeartbeat",
        "server:caseLibraryLeaseRelease",
        "server:caseLibraryList",
        "server:caseLibraryRollback",
        "server:caseLibraryUpdate",
        "server:caseLibraryVersions",
        "server:connectionActivate",
        "server:connectionConfirmFingerprint",
        "server:connectionDelete",
        "server:connectionList",
        "server:connectionSave",
        "server:filesList",
        "server:filesRead",
        "server:filesUploadImage",
        "server:graphDelete",
        "server:graphLibraryDelete",
        "server:graphLibraryGet",
        "server:graphLibraryList",
        "server:graphLibraryRollback",
        "server:graphLibraryVersionGet",
        "server:graphLibraryVersions",
        "server:graphQuery",
        "server:graphRun",
        "server:graphRunAbort",
        "server:graphRunNodes",
        "server:graphRunResume",
        "server:graphRuns",
        "server:graphSave",
        "server:graphToggle",
        "server:hooksApprove",
        "server:hooksList",
        "server:hooksRecentRuns",
        "server:hooksReject",
        "server:libraryAddFiles",
        "server:libraryAddLink",
        "server:libraryCreateFile",
        "server:libraryCreateFolder",
        "server:libraryDelete",
        "server:libraryImportFolder",
        "server:libraryList",
        "server:libraryListFavorites",
        "server:libraryListRecent",
        "server:libraryMarkViewed",
        "server:libraryMove",
        "server:libraryRead",
        "server:libraryReadImage",
        "server:libraryRename",
        "server:librarySearch",
        "server:librarySubtreeCount",
        "server:libraryToggleFavorite",
        "server:libraryTree",
        "server:libraryWriteContent",
        "server:localStart",
        "server:localStatus",
        "server:localStop",
        "server:monitorStats",
        "server:providerDelete",
        "server:providerFetchModels",
        "server:providerQuery",
        "server:providerSave",
        "server:providerTest",
        "server:sessionAbort",
        "server:sessionAccessMode",
        "server:sessionApprove",
        "server:sessionCompact",
        "server:sessionCreate",
        "server:sessionDelete",
        "server:sessionEditResend",
        "server:sessionGet",
        "server:sessionList",
        "server:sessionPolish",
        "server:sessionRead",
        "server:sessionRegenerate",
        "server:sessionResumeTurn",
        "server:sessionSend",
        "server:sessionStatus",
        "server:sessionUpdate",
        "server:sessionUsage",
        "server:skillsQuery",
        "server:skillsRead",
        "server:skillsSetEnabled",
        "server:teamActivity",
        "server:teamClaimOwner",
        "server:teamInfo",
        "server:teamInviteCreate",
        "server:teamInviteRevoke",
        "server:teamJoin",
        "server:teamMemberList",
        "server:teamMemberRename",
        "server:teamMemberRevoke",
        "server:testConnection",
        "server:uiNotify",
        "server:uiOpenRoute",
        "server:uiOpenSession",
        // uitest 四期三线 server 执行批 + 五线通知关注批：uitestRun 九直通
        // + follow 两直通（followToggle/followList——blob 明文面无直通，
        // 与 vault upload/get 同口径）；批 6 EN15 +flakeSummary 直通
        "server:uitestRunCaseRun",
        "server:uitestRunFlakeSummary",
        "server:uitestRunFollowList",
        "server:uitestRunFollowToggle",
        "server:uitestRunRunArtifact",
        "server:uitestRunRunGet",
        "server:uitestRunRunList",
        "server:uitestRunRunTraceRead",
        "server:uitestRunScheduleCreate",
        "server:uitestRunScheduleDelete",
        "server:uitestRunScheduleList",
        "server:uitestRunScheduleRunNow",
        "server:uitestRunScheduleToggle",
        "server:vaultDelete",
        "server:vaultList",
        "server:vaultRename",
        "server:vaultRestore",
        "server:vaultRollback",
        "server:webhookDisable",
        "server:webhookEnable",
        "server:webhookStatus",
        "server:workspaceCreate",
        "server:workspaceDelete",
        "server:workspaceList",
        "server:workspaceUpdate",
      ]);

      await handlers.get("server:connectionSave")!({} as never, {
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
      });
      // 激活（建链）→ connectionList 运行态合并出 connected + capabilities
      await registry.activate("conn-1");
      await vi.waitFor(async () => {
        const list = (await handlers.get("server:connectionList")!(
          {} as never,
        )) as {
          activeConnId: string | null;
          connections: Array<{ state: string }>;
        };
        expect(list.activeConnId).toBe("conn-1");
        expect(list.connections[0].state).toBe("connected");
      });
      const query = (await handlers.get("server:sessionList")!(
        {} as never,
        { page: 3 },
        undefined,
      )) as { status: number; body: { data: { page: number } } };
      expect(query.body.data.page).toBe(3);

      // T17 审批应答透传：活动连接 POST session/approve（路径与参数原样）
      const approve = (await handlers.get("server:sessionApprove")!(
        {} as never,
        { sessionId: 9, toolCallId: "w-1", approved: true },
        undefined,
      )) as {
        status: number;
        body: { success: boolean; data: { responded: boolean } };
      };
      expect(approve.body.success).toBe(true);
      expect(approve.body.data.responded).toBe(true);
      expect(face.approveRequests).toEqual([
        { sessionId: 9, toolCallId: "w-1", approved: true },
      ]);

      const groups = (await handlers.get("server:automationRunGroups")!(
        {} as never,
        {},
        undefined,
      )) as { body: { data: Array<{ workspaceId: number }> } };
      const detail = (await handlers.get("server:automationRunById")!(
        {} as never,
        { runId: 9 },
        undefined,
      )) as {
        body: {
          data: {
            workspaceId: number;
            graphTrace: string;
            graphJsonSnapshot?: string;
          };
        };
      };
      const ensured = (await handlers.get("server:automationEnsureRunSession")!(
        {} as never,
        { runId: 9, workspaceId: 8 },
        undefined,
      )) as { body: { data: { sessionId: number } } };
      expect(groups.body.data[0].workspaceId).toBe(8);
      expect(detail.body.data).toMatchObject({
        workspaceId: 8,
        graphTrace: '[{"id":"node-1"}]',
      });
      // 图结构快照原样透传（run-detail-experience Task 1：详情面新增字段）
      expect(detail.body.data.graphJsonSnapshot).toBe(
        '{"nodes":[{"id":"node-1"}],"edges":[]}',
      );
      expect(ensured.body.data.sessionId).toBe(90);
      expect(face.runSessionRequests).toEqual([
        { path: "/automation/runGroups", body: {} },
        { path: "/automation/runById", body: { runId: 9 } },
        {
          path: "/automation/ensureRunSession",
          body: { runId: 9, workspaceId: 8 },
        },
      ]);

      // 事件桥：server.connected（建流首帧，§13 项 2）+ chunk → server:chunk:
      // <connId>:<sessionId>；session.* → server:event:<connId>
      await vi.waitFor(() =>
        expect(send.mock.calls.length).toBeGreaterThanOrEqual(1),
      );
      expect(send.mock.calls[0][0]).toBe("server:event:conn-1");
      expect(send.mock.calls[0][1]).toMatchObject({ type: "server.connected" });
      face.sendEvent("message.chunk", {
        sessionId: 9,
        chunk: { type: "text", text: "x" },
      });
      face.sendEvent("session.error", {
        sessionId: 9,
        code: "NO_MODEL",
        message: "未选择模型",
      });
      await vi.waitFor(() => expect(send.mock.calls.length).toBe(3));
      expect(send.mock.calls[1]).toEqual([
        "server:chunk:conn-1:9",
        { type: "text", text: "x" },
      ]);
      expect(send.mock.calls[2][0]).toBe("server:event:conn-1");
      expect(send.mock.calls[2][1]).toMatchObject({ type: "session.error" });
      // GA-T8 编排事件（graph.run.updated / automation.changed）同走合并通道
      face.sendEvent("graph.run.updated", {
        runId: 7,
        graphId: 3,
        state: "running",
      });
      face.sendEvent("automation.changed", { taskId: 5, enabled: false });
      await vi.waitFor(() => expect(send.mock.calls.length).toBe(5));
      expect(send.mock.calls[3]).toEqual([
        "server:event:conn-1",
        {
          type: "graph.run.updated",
          payload: { runId: 7, graphId: 3, state: "running" },
        },
      ]);
      expect(send.mock.calls[4][0]).toBe("server:event:conn-1");
      expect(send.mock.calls[4][1]).toMatchObject({
        type: "automation.changed",
        payload: { taskId: 5 },
      });
    } finally {
      await face.kill();
    }
  }, 12_000);

  it("团队工作流库四条 GET 直通非粘性（P-63）：浏览中心库不切走活动连接；Rollback / Delete（POST）与其它 GET 直通保持粘性", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    const registry = newRegistry();
    registerServerIpc(registry);
    try {
      const handlers = new Map(
        vi
          .mocked(ipcMain.handle)
          .mock.calls.map(([channel, handler]) => [channel as string, handler]),
      );
      await handlers.get("server:connectionSave")!({} as never, {
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
      });
      await handlers.get("server:connectionSave")!({} as never, {
        ...DIRECT_CONFIG,
        id: "conn-2",
        name: "第二连接",
        baseUrl: `http://127.0.0.1:${port}`,
      });
      await registry.activate("conn-1");
      expect(readPersistedShape().activeConnId).toBe("conn-1");

      // 四条只读 GET：显式打到 conn-2，活动连接不被切走
      for (const channel of [
        "server:graphLibraryList",
        "server:graphLibraryGet",
        "server:graphLibraryVersions",
        "server:graphLibraryVersionGet",
      ]) {
        await handlers.get(channel)!({} as never, { id: "c-1" }, "conn-2");
        expect(readPersistedShape().activeConnId, channel).toBe("conn-1");
      }
      expect(face.wireRequests.slice(-4).map((r) => r.method)).toEqual([
        "GET",
        "GET",
        "GET",
        "GET",
      ]);
      // 其它 GET 直通（团队面）照旧粘性——只有团队工作流库四条改了口径
      await handlers.get("server:teamInfo")!({} as never, {}, "conn-2");
      expect(readPersistedShape().activeConnId).toBe("conn-2");
      // 写面 POST（用户动作）照旧粘性
      await registry.activate("conn-1");
      await handlers.get("server:graphLibraryRollback")!(
        {} as never,
        { centralId: "c-1", version: 1 },
        "conn-2",
      );
      expect(readPersistedShape().activeConnId).toBe("conn-2");
      await registry.activate("conn-1");
      await handlers.get("server:graphLibraryDelete")!(
        {} as never,
        { centralId: "c-1" },
        "conn-2",
      );
      expect(readPersistedShape().activeConnId).toBe("conn-2");
    } finally {
      await face.kill();
    }
  }, 12_000);
});

describe("本地无头端（Supervisor 装配）", () => {
  it("startLocalServer：spawn <dir>/dist/src/main.js → 握手 → upsert+激活 local 连接；localStop 停止", async () => {
    // 临时产物目录：dist/src/main.js 打握手行保活（SIGTERM 处理器先注册）
    const projectDir = fs.mkdtempSync(path.join(os.tmpdir(), "ts-local-"));
    fs.mkdirSync(path.join(projectDir, "dist", "src"), { recursive: true });
    fs.writeFileSync(
      path.join(projectDir, "dist", "src", "main.js"),
      [
        "process.on('SIGTERM', () => process.exit(0));",
        `console.log('${HANDSHAKE_PREFIX}${JSON.stringify({
          port: 3999,
          token: "spawned",
          instanceId: "local-inst",
        })}');`,
        "setInterval(() => {}, 1000);",
        "",
      ].join("\n"),
    );
    const registry = newRegistry();
    try {
      const info = await startLocalServer(registry, projectDir);
      expect(info).toEqual({
        port: 3999,
        token: "spawned",
        instanceId: "local-inst",
      });
      expect(info.token).not.toBe(""); // supervisor 注入的 TIANSHU_TOKEN 回显

      const list = await registry.list();
      expect(list.activeConnId).toBe(LOCAL_CONNECTION_ID);
      expect(list.connections[0]).toMatchObject({
        id: LOCAL_CONNECTION_ID,
        mode: "direct",
        baseUrl: "http://127.0.0.1:3999",
        local: true,
      });
      expect(localServerStatus()).toMatchObject({
        running: true,
        state: "running",
        port: 3999,
        instanceId: "local-inst",
      });

      await stopLocalServer(registry);
      expect(localServerStatus()).toMatchObject({
        running: false,
        state: "stopped",
      });
      // local 连接行保留（状态 closed），可重启复用
      const afterStop = await registry.list();
      expect(afterStop.connections[0].id).toBe(LOCAL_CONNECTION_ID);
    } finally {
      await stopLocalServer(registry);
      fs.rmSync(projectDir, { recursive: true, force: true });
    }
  }, 15_000);

  it("产物缺失时给出有用错误（提示 npm run build）", async () => {
    const registry = newRegistry();
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "ts-empty-"));
    try {
      await expect(startLocalServer(registry, emptyDir)).rejects.toThrow(
        /dist[\\/]src[\\/]main\.js.*npm run build|npm run build.*dist[\\/]src[\\/]main\.js/s,
      );
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
    }
  });
});

describe("保存即建链 + 启动恢复（2026-11-09 激活死锁修复）", () => {
  /** 轮询连接视图状态（SSE 建连是真实异步——50ms 步进至 deadline） */
  async function untilConnState(
    registry: ConnectionRegistry,
    id: string,
    state: string,
    timeoutMs = 3_000,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const view = (await registry.list()).connections.find((c) => c.id === id);
      if (view?.state === state) return true;
      if (Date.now() > deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  it("save 后自动建链：直连连接不再困死 idle——state 转 connected + caps 就位", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    const registry = newRegistry();
    try {
      const afterSave = await registry.saveConnection({
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
      });
      // 保存即建链（fire-and-forget）：entry 已建不再 idle；建链是真实
      // 异步（fetch 宏任务），save 返回时 connecting/connected 皆可能
      expect(
        ["connecting", "connected"].includes(
          afterSave.connections[0].state ?? "",
        ),
      ).toBe(true);
      // SSE 首帧 server.connected → connected + 运行时 caps 上报
      expect(await untilConnState(registry, "conn-1", "connected")).toBe(true);
      const view = (await registry.list()).connections.find(
        (c) => c.id === "conn-1",
      );
      expect(view?.capabilities).toEqual(["chat", "provider"]);
    } finally {
      await face.kill();
    }
  });

  it("restoreActiveConnection：重启（新注册表实例）后恢复活动连接建链", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    const first = newRegistry();
    try {
      await first.saveConnection({
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
      });
      await first.activate("conn-1");
      first.closeAll(); // 模拟旧实例退出（内存 entries 全空，option 表留存）

      const restarted = newRegistry(); // 重启后的新注册表（同持久层）
      expect((await restarted.list()).connections[0].state).toBe("idle");
      await restoreActiveConnection(restarted);
      expect(readPersistedShape().activeConnId).toBe("conn-1");
      expect(await untilConnState(restarted, "conn-1", "connected")).toBe(true);
    } finally {
      await face.kill();
    }
  });

  it("restoreActiveConnection：无活动连接时 no-op 不抛错", async () => {
    const registry = newRegistry();
    await registry.saveConnection(DIRECT_CONFIG); // 只存不激活
    await expect(restoreActiveConnection(registry)).resolves.toBeUndefined();
  });
});

describe("连接成员 AK（memberAk，团队批 T5 R58）", () => {
  /** 零副作用 transport 替身：捕获 transportFactory 收到的 options */
  class StubTransport extends TransportBase {
    public readonly options: ConnectionConfig;
    constructor(options: ConnectionConfig) {
      super();
      this.options = options;
      this.setState("closed");
    }
    async request(): Promise<TransportRequestResult> {
      throw new Error("stub transport 不发请求");
    }
    close(): void {
      /* 无资源 */
    }
  }

  function newCapturingRegistry(): {
    registry: ConnectionRegistry;
    created: StubTransport[];
  } {
    const created: StubTransport[] = [];
    const registry = new ConnectionRegistry({
      transportFactory: (options) => {
        const stub = new StubTransport(options);
        created.push(stub);
        return stub;
      },
    });
    registries.push(registry);
    return { registry, created };
  }

  it("direct/relay 连接行均收 memberAk；CRUD 透传（save 白名单、list 回读）", async () => {
    const registry = newRegistry();
    const direct = await registry.saveConnection({
      ...DIRECT_CONFIG,
      memberAk: "tsm-direct-ak",
    });
    expect(direct.connections[0].memberAk).toBe("tsm-direct-ak");
    // R58 与 token 同层持久化：安全批 D1 密封链同列——落表 enc:v1 信封
    const persistedDirect = readPersistedShape()
      .connections[0] as ConnectionConfig;
    expect(persistedDirect.memberAk).toMatch(/^enc:v1:/);
    expect(persistedDirect.memberAk).not.toContain("tsm-direct-ak");
    // list 回读透明解封
    const reread = (await registry.list()).connections[0];
    expect(reread.memberAk).toBe("tsm-direct-ak");

    // relay 连接同面（AK 换发链不受影响——spread 透传）
    const relay = await registry.saveConnection({
      id: "conn-r",
      name: "中继",
      mode: "relay",
      relayUrl: "ws://127.0.0.1:1/ws",
      relayToken: "rt",
      connectionId: "inst-r",
      memberAk: "tsm-relay-ak",
    });
    expect(relay.connections.find((c) => c.id === "conn-r")?.memberAk).toBe(
      "tsm-relay-ak",
    );
    const persistedRelay = readPersistedShape().connections.find(
      (c) => c.id === "conn-r",
    ) as ConnectionConfig;
    expect(persistedRelay.memberAk).toMatch(/^enc:v1:/);

    // 空串不落行（validateConfig 收口——与 token 家族同口径）
    await registry.saveConnection({ ...DIRECT_CONFIG, memberAk: "" });
    expect(
      readPersistedShape().connections.find((c) => c.id === DIRECT_CONFIG.id)
        ?.memberAk,
    ).toBeUndefined();
  });

  it("transport options 穿透：direct/relay 建链 options 均携 memberAk", async () => {
    const { registry, created } = newCapturingRegistry();
    await registry.saveConnection({ ...DIRECT_CONFIG, memberAk: "tsm-ak-1" });
    expect(created.at(-1)?.options.memberAk).toBe("tsm-ak-1");
    await registry.saveConnection({
      id: "conn-r2",
      name: "中继",
      mode: "relay",
      relayUrl: "ws://127.0.0.1:1/ws",
      relayToken: "rt",
      connectionId: "inst-r2",
      memberAk: "tsm-ak-2",
    });
    expect(created.at(-1)?.options.memberAk).toBe("tsm-ak-2");
    // 不带 memberAk 的连接：options 无该键（未注册连接语义不变）
    await registry.saveConnection({ ...DIRECT_CONFIG, id: "conn-plain" });
    expect(
      "memberAk" in (created.at(-1)!.options as Record<string, unknown>),
    ).toBe(false);
  });

  it("server:team* 通道接线：GET 读面携第二头直达被控端（remoteGetHandler）", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    const registry = newRegistry();
    try {
      await registry.saveConnection({
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
        memberAk: "tsm-ak-header",
      });
      await untilConnState(registry, "conn-1", "connected");
      registerServerIpc(registry);
      const handlers = vi.mocked(ipcMain.handle).mock.calls;
      const invokeChannel = async (channel: string, ...rest: unknown[]) => {
        const handler = handlers.find((c) => c[0] === channel)?.[1] as (
          ...args: unknown[]
        ) => Promise<unknown>;
        expect(handler).toBeTruthy();
        return handler({}, ...rest);
      };
      // GET /team/info：双头并存在场（Bearer + x-tianshu-member）
      const info = (await invokeChannel("server:teamInfo", null, "conn-1")) as {
        body: { data: { claimed: boolean; role: string } };
      };
      expect(info.body.data).toEqual({ claimed: true, role: "owner" });
      expect(face.teamRequests[0]?.member).toBe("tsm-ak-header");
      // GET /team/activity?limit=50：query 对象 → URL query 串
      await invokeChannel("server:teamActivity", { limit: 50 }, "conn-1");
      expect(
        face.teamRequests.find((r) => r.path.startsWith("/team/activity"))
          ?.path,
      ).toBe("/team/activity?limit=50");
    } finally {
      await face.kill();
    }
  });

  it("server:caseLibrary* 十通道接线：GET 三读面 query 串 + POST 七写面，路径=ENDPOINTS.caseLibrary 逐字（publish 无直通）", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    const registry = newRegistry();
    try {
      await registry.saveConnection({
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
        memberAk: "tsm-ak-header",
      });
      await untilConnState(registry, "conn-1", "connected");
      // 只取本轮注册的 handler：ipcMain.handle mock 的 calls 跨用例累积，
      // 全量 find 会捞到早前用例注册的同名通道（闭包持旧注册表实例——
      // 请求被路由到已 kill 的旧 face 端口），必须按下界切片
      const callsBefore = vi.mocked(ipcMain.handle).mock.calls.length;
      registerServerIpc(registry);
      const handlers = vi.mocked(ipcMain.handle).mock.calls.slice(callsBefore);
      const invokeChannel = async (channel: string, ...rest: unknown[]) => {
        const handler = handlers.find((c) => c[0] === channel)?.[1] as (
          ...args: unknown[]
        ) => Promise<unknown>;
        expect(handler).toBeTruthy();
        return handler({}, ...rest);
      };
      // GET 读面三通道：query 对象 → URL query 串（缺省 query 直通裸路径）
      await invokeChannel("server:caseLibraryList", {}, "conn-1");
      await invokeChannel("server:caseLibraryGet", { id: "ct-1" }, "conn-1");
      await invokeChannel(
        "server:caseLibraryVersions",
        { caseId: "ct-1" },
        "conn-1",
      );
      // POST 写面七通道：载荷原样透传（乐观锁 expectedVersion 在载荷内）
      const updateBody = {
        id: "ct-1",
        expectedVersion: 2,
        patch: { name: "改名" },
      };
      await invokeChannel("server:caseLibraryCreate", {}, "conn-1");
      await invokeChannel("server:caseLibraryUpdate", updateBody, "conn-1");
      await invokeChannel("server:caseLibraryDelete", { id: "ct-1" }, "conn-1");
      await invokeChannel(
        "server:caseLibraryRollback",
        { caseId: "ct-1", targetVersion: 1, expectedVersion: 3 },
        "conn-1",
      );
      await invokeChannel(
        "server:caseLibraryLease",
        { caseId: "ct-1" },
        "conn-1",
      );
      await invokeChannel(
        "server:caseLibraryLeaseHeartbeat",
        { caseId: "ct-1" },
        "conn-1",
      );
      await invokeChannel(
        "server:caseLibraryLeaseRelease",
        { caseId: "ct-1" },
        "conn-1",
      );
      const paths = face.wireRequests.map((r) => r.path);
      expect(paths).toEqual([
        "/case-library/list",
        "/case-library/get?id=ct-1",
        "/case-library/versions?caseId=ct-1",
        "/case-library/create",
        "/case-library/update",
        "/case-library/delete",
        "/case-library/rollback",
        "/case-library/lease",
        "/case-library/lease/heartbeat",
        "/case-library/lease/release",
      ]);
      // 404 信封经 remoteHandler 原样返回（ FakeFace 无 case-library 路由
      // ——透传面不解释响应，状态码语义在被控端）
      // update 载荷逐字（乐观锁三键 wire 形状——R63/R71）
      const updateWire = face.wireRequests.find(
        (r) => r.path === "/case-library/update",
      );
      expect(JSON.parse(updateWire!.body)).toEqual(updateBody);
    } finally {
      await face.kill();
    }
  });

  it("server:vault* 五通道接线：GET 一读面 + POST 四写面，路径=ENDPOINTS.vault 逐字（upload/get 不注册——blob 面仅主进程编排直调，R77/R82）", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    const registry = newRegistry();
    try {
      await registry.saveConnection({
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
        memberAk: "tsm-ak-header",
      });
      await untilConnState(registry, "conn-1", "connected");
      // 只取本轮注册的 handler（跨用例累积防串——caseLibrary 接线同款切片）
      const callsBefore = vi.mocked(ipcMain.handle).mock.calls.length;
      registerServerIpc(registry);
      const handlers = vi.mocked(ipcMain.handle).mock.calls.slice(callsBefore);
      const invokeChannel = async (channel: string, ...rest: unknown[]) => {
        const handler = handlers.find((c) => c[0] === channel)?.[1] as (
          ...args: unknown[]
        ) => Promise<unknown>;
        expect(handler).toBeTruthy();
        return handler({}, ...rest);
      };
      await invokeChannel("server:vaultList", {}, "conn-1");
      await invokeChannel(
        "server:vaultRollback",
        { id: "tv-1", targetVersion: 1 },
        "conn-1",
      );
      await invokeChannel("server:vaultRestore", { id: "tv-1" }, "conn-1");
      await invokeChannel("server:vaultDelete", { id: "tv-1" }, "conn-1");
      await invokeChannel(
        "server:vaultRename",
        { id: "tv-1", name: "改名" },
        "conn-1",
      );
      expect(face.wireRequests.map((r) => r.path)).toEqual([
        "/vault/list",
        "/vault/rollback",
        "/vault/restore",
        "/vault/delete",
        "/vault/rename",
      ]);
      // upload/get 反断言：blob 面服务端点不在 ipcMain 注册面
      expect(
        handlers.find(
          ([channel]) =>
            channel === "server:vaultUpload" || channel === "server:vaultGet",
        ),
      ).toBeUndefined();
    } finally {
      await face.kill();
    }
  });

  it("server:hooks* 四通道接线：GET 读面 list（query 串化）/recent-runs + POST 写面 approve/reject，路径=ENDPOINTS.hooks 逐字（openConfig 无直通）", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    const registry = newRegistry();
    try {
      await registry.saveConnection({
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
        memberAk: "tsm-ak-header",
      });
      await untilConnState(registry, "conn-1", "connected");
      // 只取本轮注册的 handler（跨用例累积防串——caseLibrary 接线同款切片）
      const callsBefore = vi.mocked(ipcMain.handle).mock.calls.length;
      registerServerIpc(registry);
      const handlers = vi.mocked(ipcMain.handle).mock.calls.slice(callsBefore);
      const invokeChannel = async (channel: string, ...rest: unknown[]) => {
        const handler = handlers.find((c) => c[0] === channel)?.[1] as (
          ...args: unknown[]
        ) => Promise<unknown>;
        expect(handler).toBeTruthy();
        return handler({}, ...rest);
      };
      await invokeChannel("server:hooksList", { workspaceId: 3 }, "conn-1");
      await invokeChannel("server:hooksRecentRuns", {}, "conn-1");
      await invokeChannel(
        "server:hooksApprove",
        { fingerprint: "fp1", workspaceId: 3 },
        "conn-1",
      );
      await invokeChannel(
        "server:hooksReject",
        { fingerprint: "fp1" },
        "conn-1",
      );
      expect(face.wireRequests.map((r) => r.path)).toEqual([
        "/hooks/list?workspaceId=3",
        "/hooks/recent-runs",
        "/hooks/approve",
        "/hooks/reject",
      ]);
      // openConfig 反断言：无头端不暴露，注册面不设渲染层通道
      expect(
        handlers.find(([channel]) => channel === "server:hooksOpenConfig"),
      ).toBeUndefined();
    } finally {
      await face.kill();
    }
  });

  it("server:graphLibrary* 六通道接线：GET 四读面 list/get/versions/version-get（query 串化、多键按对象键序）+ POST 写面 rollback/delete，路径=ENDPOINTS.graphLibrary 逐字（publish/sync/pull 无直通）", async () => {
    const port = await reservePort();
    const face = await FakeFace.start(port, "face-token");
    const registry = newRegistry();
    try {
      await registry.saveConnection({
        ...DIRECT_CONFIG,
        baseUrl: `http://127.0.0.1:${port}`,
        memberAk: "tsm-ak-header",
      });
      await untilConnState(registry, "conn-1", "connected");
      // 只取本轮注册的 handler（跨用例累积防串——hooks 接线同款切片）
      const callsBefore = vi.mocked(ipcMain.handle).mock.calls.length;
      registerServerIpc(registry);
      const handlers = vi.mocked(ipcMain.handle).mock.calls.slice(callsBefore);
      const invokeChannel = async (channel: string, ...rest: unknown[]) => {
        const handler = handlers.find((c) => c[0] === channel)?.[1] as (
          ...args: unknown[]
        ) => Promise<unknown>;
        expect(handler).toBeTruthy();
        return handler({}, ...rest);
      };
      // GET 读面四通道：query 对象 → URL query 串（缺省 query 直通裸路径）
      await invokeChannel("server:graphLibraryList", {}, "conn-1");
      await invokeChannel("server:graphLibraryGet", { id: "gl-1" }, "conn-1");
      await invokeChannel(
        "server:graphLibraryVersions",
        { graphId: "gl-1" },
        "conn-1",
      );
      await invokeChannel(
        "server:graphLibraryVersionGet",
        { graphId: "gl-1", version: 2 },
        "conn-1",
      );
      // POST 写面两通道：载荷原样透传（回滚的乐观锁 expectedVersion 在载荷内）
      await invokeChannel(
        "server:graphLibraryRollback",
        { graphId: "gl-1", targetVersion: 1, expectedVersion: 3 },
        "conn-1",
      );
      await invokeChannel(
        "server:graphLibraryDelete",
        { id: "gl-1" },
        "conn-1",
      );
      expect(face.wireRequests.map((r) => r.path)).toEqual([
        "/graph-library/list",
        "/graph-library/get?id=gl-1",
        "/graph-library/versions?graphId=gl-1",
        "/graph-library/version-get?graphId=gl-1&version=2",
        "/graph-library/rollback",
        "/graph-library/delete",
      ]);
      // publish / sync / pull 反断言：必经主进程编排口，注册面不设直通
      for (const channel of [
        "server:graphLibraryPublish",
        "server:graphLibrarySync",
        "server:graphLibraryPull",
      ]) {
        expect(handlers.find(([c]) => c === channel)).toBeUndefined();
      }
    } finally {
      await face.kill();
    }
  });

  /** 轮询连接视图状态（SSE 建连是真实异步——50ms 步进至 deadline） */
  async function untilConnState(
    registry: ConnectionRegistry,
    id: string,
    state: string,
    timeoutMs = 3_000,
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const view = (await registry.list()).connections.find((c) => c.id === id);
      if (view?.state === state) return true;
      if (Date.now() > deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
});
