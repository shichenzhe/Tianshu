import { WebSocket, WebSocketServer } from 'ws';
import { PrismaService } from 'src/commons/database/prisma.service';
import { instanceId } from 'src/modules/info/info.controller';
import {
  startHeadlessRelay,
  stopHeadlessRelay,
  type HeadlessRelayApp,
} from 'src/relay/relay-client';
import {
  E2E_SECURE_KIND,
  createE2ESession,
  deriveSessionKeys,
  generateEphemeralPair,
  type E2ESecureEnvelope,
  type E2ESession,
} from '@tianshu/core';

/**
 * relay 链路成员身份（团队批 2026-11-28 Task 4，R51/R56）：
 * - req 帧 `memberAk` 字段 → 被控端 `fastify.inject` headers 重建
 *   `x-tianshu-member` 头（R56 唯一重建点——Nest guard 链对来源无感知），
 *   静态 Bearer 双凭证并存在场不受影响
 * - 帧无 memberAk 字段（旧控制端/未注册连接）→ 不设头，解析与派发不炸
 *   （isReqFrame 最小形状校验不扩——未知字段宽容）
 * - 越契约非字符串 memberAk → 同样不设头（wire 帧无 zod，健壮性收口）
 * - e2e 密封信道：memberAk 随内层帧解封后照常重建（信封加密既有面承载
 *   AK 明文字段——R51，不新增通道加密面）
 *
 * 网络面：裸 WebSocketServer 记帧桩（relay-client-renew.spec 同款）——
 * 桩即被控端连接的对端，可向被控端直发帧（模拟 relay 转发控制端帧）、
 * 记录被控端回发帧；密封用例由桩直发 hello/收 ack 走完整握手。
 * inject 侧用 HeadlessRelayApp 桩记录 headers（不触真 Nest app——
 * 业务派发面已由 relay-client.spec 真 app 覆盖）。
 */
const RELAY_TOKEN = 'relay-token';
const GUARD_TOKEN = 'guard-token';

jest.setTimeout(20_000);

interface TestFrame {
  kind: string;
  [key: string]: unknown;
}

interface TrackedServerConn {
  ws: WebSocket;
  frames: TestFrame[];
  closed: boolean;
  /** 桩下发帧到被控端（模拟 relay 转发控制端帧） */
  send(frame: Record<string, unknown>): void;
  waitForFrame(
    predicate: (frame: TestFrame) => boolean,
    timeoutMs?: number,
  ): Promise<TestFrame>;
}

interface FakeRelay {
  port: number;
  connections: TrackedServerConn[];
  close(): Promise<void>;
}

/** 裸 relay 观测桩：收一切连接、记全部入站帧、可向被控端下发帧 */
async function startFakeRelay(): Promise<FakeRelay> {
  const wss = new WebSocketServer({ port: 0 });
  const connections: TrackedServerConn[] = [];
  wss.on('connection', (ws) => {
    const conn: TrackedServerConn = {
      ws,
      frames: [],
      closed: false,
      send(frame) {
        ws.send(JSON.stringify(frame));
      },
      waitForFrame(predicate, timeoutMs = 10_000) {
        const hit = conn.frames.find(predicate);
        if (hit) return Promise.resolve(hit);
        return new Promise((resolve, reject) => {
          const poll = setInterval(() => {
            const hit = conn.frames.find(predicate);
            if (!hit) return;
            clearInterval(poll);
            clearTimeout(timer);
            resolve(hit);
          }, 10);
          const timer = setTimeout(() => {
            clearInterval(poll);
            reject(
              new Error(
                `waitForFrame 超时，已收帧: ${JSON.stringify(conn.frames)}`,
              ),
            );
          }, timeoutMs);
        });
      },
    };
    connections.push(conn);
    ws.on('message', (raw: unknown) => {
      try {
        conn.frames.push(
          JSON.parse(
            typeof raw === 'string' ? raw : (raw as Buffer).toString('utf8'),
          ) as TestFrame,
        );
      } catch {
        /* 坏帧不记 */
      }
    });
    ws.on('close', () => {
      conn.closed = true;
    });
  });
  await new Promise<void>((resolve) => wss.on('listening', () => resolve()));
  return {
    port: (wss.address() as { port: number }).port,
    connections,
    close() {
      return new Promise<void>((resolve) => {
        for (const conn of connections) {
          try {
            conn.ws.terminate();
          } catch {
            /* 已关 */
          }
        }
        wss.close(() => resolve());
      });
    },
  };
}

interface RecordedInject {
  method: string;
  url: string;
  headers: Record<string, string> | undefined;
}

/** inject 记录桩：只记不派发（返回固定 starter 包装体）。get 按 token 分流：
 * PrismaService 给 option 桩（e2e 静态对惰性生成落库面）、其余给 EventBus
 * 订阅桩——与 HeadlessRelayOptions.app 的两个消费面同构 */
function fakeAppRecordingInject(recorded: RecordedInject[]): HeadlessRelayApp {
  return {
    inject: (options) => {
      recorded.push({
        method: options.method,
        url: options.url,
        headers: options.headers,
      });
      return Promise.resolve({
        statusCode: 200,
        json: () => ({
          code: '2000',
          success: true,
          data: { instanceId: 'inst-stub' },
          message: '成功',
        }),
        body: null,
      });
    },
    get: (token: unknown) => {
      if (token === PrismaService) {
        return {
          option: {
            findFirst: () => Promise.resolve(null),
            upsert: () => Promise.resolve(undefined),
          },
        };
      }
      return { subscribe: () => () => undefined };
    },
  };
}

interface RelayRetryOptions {
  /** 最多尝试次数（含首次） */
  attempts?: number;
  /** 两次尝试之间的退避 */
  backoffMs?: number;
}

/** 首连瞬态有界重试（probe-e1 定因）：满负载下本机 loopback 首连的
 * TCP/HTTP 升级偶发传输层瞬断（探针实证 ECONNRESET 即致「relay 首连
 * 失败」），生产语义是「重连自愈 + main.ts catch 记日志」，测试侧把
 * setup 前置对齐为有界重试。退避须 < 重连基数 1000ms：失败那次排下的
 * 重连定时器总被下一次 start 内的 stopHeadlessRelay 清掉，不会先触发
 * 产生僵尸连接；未完成升级的失败尝试不进 connections（桩的 connection
 * 事件只在升级完成后发），relay.connections[0] 仍是成功那次连接。
 * 任何启动失败都重试——static token 模式下 startHeadlessRelay 的
 * reject 只有首连失败一种来源；确定性错误到上限仍以原错误抛出，不掩盖 */
async function startRelayWithRetry(
  connect: () => Promise<void>,
  { attempts = 3, backoffMs = 200 }: RelayRetryOptions = {},
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await connect();
      return;
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
  }
}

describe('relay 链路成员身份（req 帧 memberAk → inject x-tianshu-member）', () => {
  let relay: FakeRelay;
  let injects: RecordedInject[];

  beforeEach(async () => {
    relay = await startFakeRelay();
    injects = [];
    const relayOptions = {
      app: fakeAppRecordingInject(injects),
      relayUrl: `ws://127.0.0.1:${relay.port}/ws`,
      relayToken: RELAY_TOKEN,
      bearerToken: GUARD_TOKEN,
      pingIntervalMs: 60_000,
      deadAfterMs: 60_000,
    };
    await startRelayWithRetry(() => startHeadlessRelay(relayOptions));
    await relay.connections[0].waitForFrame((f) => f.kind === 'register');
  });

  afterEach(async () => {
    stopHeadlessRelay();
    await relay.close();
  });

  it('帧带 memberAk → inject headers 重建 x-tianshu-member（R56 唯一重建点）', async () => {
    const conn = relay.connections[0];
    conn.send({
      kind: 'req',
      id: 1,
      method: 'GET',
      path: 'info',
      memberAk: 'tsm-abc123',
    });
    const res = await conn.waitForFrame((f) => f.kind === 'res' && f.id === 1);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ code: '2000', success: true });

    expect(injects).toHaveLength(1);
    expect(injects[0].method).toBe('GET');
    expect(injects[0].url).toBe('/info');
    // 双凭证并存在场：静态 Bearer 不动 + 成员第二头重建
    expect(injects[0].headers).toMatchObject({
      'x-tianshu-member': 'tsm-abc123',
      authorization: `Bearer ${GUARD_TOKEN}`,
      'content-type': 'application/json',
    });
  });

  it('帧无 memberAk 字段（旧控制端/未注册连接）→ 不设头，解析派发不炸', async () => {
    const conn = relay.connections[0];
    // 旧帧形状：req 帧仅四字段，零附加键
    conn.send({ kind: 'req', id: 2, method: 'GET', path: 'info' });
    const res = await conn.waitForFrame((f) => f.kind === 'res' && f.id === 2);
    expect(res.status).toBe(200);

    expect(injects).toHaveLength(1);
    expect(injects[0].headers).toMatchObject({
      authorization: `Bearer ${GUARD_TOKEN}`,
    });
    expect(
      Object.keys(injects[0].headers as Record<string, string>),
    ).not.toContain('x-tianshu-member');
  });

  it('inject 恒附 x-tianshu-via: relay（R49 来源标记——member 头有无不影响）', async () => {
    const conn = relay.connections[0];
    // 无 memberAk 的旧形状帧：via 标记照附（authFail(missing) 行同样能归因
    // relay 面——标记语义是「请求经 relay 到达」，与成员凭据在场无关）
    conn.send({ kind: 'req', id: 7, method: 'GET', path: 'info' });
    const res = await conn.waitForFrame((f) => f.kind === 'res' && f.id === 7);
    expect(res.status).toBe(200);
    expect(injects).toHaveLength(1);
    expect(injects[0].headers).toMatchObject({
      authorization: `Bearer ${GUARD_TOKEN}`,
      'x-tianshu-via': 'relay',
    });
    expect(
      Object.keys(injects[0].headers as Record<string, string>),
    ).not.toContain('x-tianshu-member');
  });

  it('越契约非字符串 memberAk → 不设头（wire 帧无校验面，健壮性收口）', async () => {
    const conn = relay.connections[0];
    conn.send({
      kind: 'req',
      id: 3,
      method: 'GET',
      path: 'info',
      memberAk: 12345,
    });
    const res = await conn.waitForFrame((f) => f.kind === 'res' && f.id === 3);
    expect(res.status).toBe(200);

    expect(injects).toHaveLength(1);
    expect(
      Object.keys(injects[0].headers as Record<string, string>),
    ).not.toContain('x-tianshu-member');
  });

  it('CRLF 头走私值 → 不设头（伪造第二 authorization 失败，Bearer 不被覆盖）', async () => {
    const conn = relay.connections[0];
    // 恶意帧把头终止符与第二 authorization 藏进 memberAk 值——该头本不可
    // 经帧面伪造（由进程配置注入），走私分支必须被封死
    conn.send({
      kind: 'req',
      id: 5,
      method: 'GET',
      path: 'info',
      memberAk: 'tsm-aa\r\nauthorization: Bearer evil',
    });
    const res = await conn.waitForFrame((f) => f.kind === 'res' && f.id === 5);
    // 请求照常派发（形状门拒绝是值级降级，非请求失败）
    expect(res.status).toBe(200);

    expect(injects).toHaveLength(1);
    const headers = injects[0].headers as Record<string, string>;
    expect(Object.keys(headers)).not.toContain('x-tianshu-member');
    // 唯一 authorization 仍是进程配置的 Bearer（未被走私值顶替/叠加）
    expect(headers.authorization).toBe(`Bearer ${GUARD_TOKEN}`);
  });

  it('垃圾超长 memberAk（非 hex 超 128 上限）→ 不设头不 500（同降级语义）', async () => {
    const conn = relay.connections[0];
    conn.send({
      kind: 'req',
      id: 6,
      method: 'GET',
      path: 'info',
      memberAk: `tsm-${'z'.repeat(500)}`,
    });
    const res = await conn.waitForFrame((f) => f.kind === 'res' && f.id === 6);
    expect(res.status).toBe(200);

    expect(injects).toHaveLength(1);
    expect(
      Object.keys(injects[0].headers as Record<string, string>),
    ).not.toContain('x-tianshu-member');
  });

  it('e2e 密封信道同重建：memberAk 随内层帧解封后照常建头（envelope 既有面承载）', async () => {
    // 独立装配（新连接新协商）：密文门禁下明文 req 会被拒——本用例重启
    // 被控端走完整握手，与前三用例的明文装配解耦
    stopHeadlessRelay();
    injects = [];
    await startRelayWithRetry(() =>
      startHeadlessRelay({
        app: fakeAppRecordingInject(injects),
        relayUrl: `ws://127.0.0.1:${relay.port}/ws`,
        relayToken: RELAY_TOKEN,
        bearerToken: GUARD_TOKEN,
        pingIntervalMs: 60_000,
        deadAfterMs: 60_000,
      }),
    );
    const conn = relay.connections[relay.connections.length - 1];
    await conn.waitForFrame((f) => f.kind === 'register');

    // 桩侧握手：hello 临时公钥 → 收 ack 静态公钥（connectionId 绑定同进程
    // instanceId——密钥派生两端同参）
    const ephemeral = generateEphemeralPair();
    conn.send({
      kind: 'e2e-hello',
      ephemeralKey: ephemeral.publicKey.toString('base64'),
    });
    const ack = await conn.waitForFrame((f) => f.kind === 'e2e-ack');
    const session: E2ESession = createE2ESession(
      deriveSessionKeys({
        ephemeralPrivateKey: ephemeral.privateKey,
        staticPublicKey: Buffer.from(ack.staticKey as string, 'base64'),
        connectionId: instanceId,
      }),
      'client',
    );

    // 密文 req 带 memberAk → 解封派发 → 密文 res（wire 无明文）
    conn.send(
      session.seal(
        JSON.stringify({
          kind: 'req',
          id: 4,
          method: 'POST',
          path: 'session/query',
          memberAk: 'tsm-def456',
          body: { page: 1 },
        }),
      ),
    );
    const rawRes = await conn.waitForFrame((f) => f.kind === E2E_SECURE_KIND);
    // wire 零明文断言：信封帧不含 AK 明文
    expect(JSON.stringify(rawRes)).not.toContain('tsm-def456');
    const res = JSON.parse(
      session.open(rawRes as unknown as E2ESecureEnvelope).toString('utf8'),
    ) as { kind: string; id: number; status: number };
    expect(res).toMatchObject({ kind: 'res', id: 4, status: 200 });

    expect(injects).toHaveLength(1);
    expect(injects[0].method).toBe('POST');
    expect(injects[0].url).toBe('/session/query');
    expect(injects[0].headers).toMatchObject({
      'x-tianshu-member': 'tsm-def456',
    });
  });
});

describe('startRelayWithRetry（首连瞬态有界重试）', () => {
  it('首次失败、第二次成功 → 成功，共调用 2 次', async () => {
    let calls = 0;
    const connect = (): Promise<void> => {
      calls += 1;
      return calls === 1
        ? Promise.reject(new Error('relay 首连失败'))
        : Promise.resolve();
    };
    await startRelayWithRetry(connect, { backoffMs: 0 });
    expect(calls).toBe(2);
  });

  it('连续失败到上限 → 以最后一次的原错误抛出，恰调用 3 次', async () => {
    const failure = new Error('relay 首连失败');
    let calls = 0;
    const connect = (): Promise<void> => {
      calls += 1;
      return Promise.reject(failure);
    };
    await expect(startRelayWithRetry(connect, { backoffMs: 0 })).rejects.toBe(
      failure,
    );
    expect(calls).toBe(3);
  });

  it('首次成功不重试', async () => {
    let calls = 0;
    const connect = (): Promise<void> => {
      calls += 1;
      return Promise.resolve();
    };
    await startRelayWithRetry(connect, { backoffMs: 0 });
    expect(calls).toBe(1);
  });
});
