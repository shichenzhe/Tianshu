import { WebSocket } from 'ws';
import { EventBusService } from 'src/commons/event-bus/event-bus.service';
import { instanceId } from 'src/modules/info/info.controller';
import { reportedCapabilities } from 'src/modules/info/reported-capabilities';
import type { ServerEvent } from '@tianshu/protocol';
import { createWsLiveness, type WsLiveness } from './ws-liveness';
import { PrismaService } from 'src/commons/database/prisma.service';
import {
  E2E_HANDSHAKE_HELLO,
  E2E_SECURE_KIND,
  createE2ESession,
  deriveSessionKeys,
  fingerprintOf,
  generateStaticPair,
  parseStaticPair,
  serializeStaticPair,
  shouldRenew,
  type E2EKeyPair,
  type E2ESecureEnvelope,
  type E2ESession,
} from '@tianshu/core';

/**
 * 无头端 relay 客户端（计划缺口补件，T15/T16 批）：本进程作为被控端
 * （role=server）出站连 relay，register 后经 fastify.inject 把 req 帧
 * 派发到全部既有 Nest 端点（零新路由——直连 HTTP 与 relay 隧道同构，
 * envelope 契约见 mirror relay-protocol.ts：res={id,status,body}，body
 * 含 starter 包装 {code,success,data,message}），EventBus 事件以 event
 * 帧外推（payload JSON 序列化——updatedAt 已在 publish 边界归一为 ISO
 * 字符串（协议包口径），此处原样透传，与 SSE wire 同口径）。
 *
 * - 活性：应用层 ping/pong（mirror ws-liveness 同款语义——控制端 25s
 *   ping 依赖本端回 pong；本端对称发 ping、60s 无入站帧判死重连）
 * - 断线重连：指数退避 1s×2ⁿ 封顶 30s（mirror relay-transport 同曲线）；
 *   重连成功重新 register（同 instanceId 顶掉 relay 侧旧连接）
 * - 鉴权：inject 统一注入 `Authorization: Bearer <TIANSHU_TOKEN>`（未设
 *   则不带——StaticTokenGuard 本地放行）；relay 层接入由 relayToken 把关
 * - 启动入口：main.ts 检测 TIANSHU_RELAY_URL/TIANSHU_RELAY_TOKEN 或 CLI
 *   --relay-url/--relay-token（resolveRelayLaunch）
 * - AK 凭证通道（Task 14，spec §5.4）：TIANSHU_RELAY_TOKEN 缺席而
 *   TIANSHU_RELAY_ADMIN_URL/AK_ID/AK_SECRET 三要素齐备（CLI 同名参优先）
 *   时走 AK 模式——启动先 Basic 换 access（401 按 data.reason 分支：
 *   disabled/expired/bad-secret = AK 失效——干净启动失败/续期粘滞断连
 *   不重连；not-found/无 body = 代理质询、库重建窗口——瞬态退避；网络
 *   失败 30s 起退避封顶 10min），内存
 *   {token,expiresAt,maxAgeSec} + 每 10min 巡检 shouldRenew（core 单源）
 *   低频换新；auth 首帧发帧时读当前 access（续期后重连即用新 token）。
 *   static token 显式在场则 AK 机制整体旁路（零漂移）
 * - E2E（spec 2026-10-18-relay-e2e §2.2/§3.2，E2E-T2；mirror server-face
 *   relay-client 同构对偶）：收 e2e-hello（明文）→ 派生会话密钥（静态
 *   私钥+对向临时公钥，connectionId=instanceId 绑定）→ 回 e2e-ack（静态
 *   公钥+指纹）；其后业务帧（req/res/event）一律 e2e-secure 信封承载。
 *   恒明文帧面：register（relay 消费）/ ping/pong（活性不依赖加密态，
 *   pong 按来帧通道回）/ open-close（relay 配对生命周期）。模式三值：
 *   auto 缺省（未握手明文兼容）/ required（拒明文业务帧，断开）/ off
 *   （忽略 hello 完全旧版）；静态身份对持久化 option 表 tianshu.relay/e2eKey
 *   （惰性生成；损坏自愈重生成——指纹随更属轮换语义）。
 */
const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
/** 续期巡检间隔（spec §5.4：低频巡检，shouldRenew 真值才换） */
const RENEW_CHECK_INTERVAL_MS = 10 * 60 * 1000;
/** 换 access 退避：30s 起、指数翻倍封顶 10min（网络/服务异常用） */
const AK_RETRY_BASE_MS = 30_000;
const AK_RETRY_MAX_MS = 10 * 60 * 1000;
/** 单次 token 请求超时（挂死请求按瞬态失败进退避，不卡死巡检循环） */
const AK_REQUEST_TIMEOUT_MS = 30_000;

/** inject 派发 + EventBus 取用所需最小 app 面（NestFastifyApplication 结构
 * 满足；testing module 出来的 INestApplication（FastifyAdapter 实例）运行
 * 时同构——结构化收窄，避免与容器类型的名义摩擦） */
export interface HeadlessRelayApp {
  inject(options: {
    method: 'GET' | 'POST';
    url: string;
    payload?: string;
    headers?: Record<string, string>;
  }): Promise<{ statusCode: number; json(): unknown; body: unknown }>;

  get(token: any): any;
}

/** relay E2E 模式（mirror server-face FaceE2eMode 同构三值） */
export type RelayE2eMode = 'auto' | 'required' | 'off';

/** 静态密钥 option 行（starter option 表；webhook option 持久化先例） */
const E2E_OPTION_TYPE = 'tianshu.relay';
const E2E_OPTION_NAME = 'e2eKey';

/** option 表访问所需最小 prisma 面（PrismaService 结构满足） */
interface OptionStore {
  option: {
    findFirst(args: {
      where: { type: string; name: string };
    }): Promise<{ value: string } | null>;
    upsert(args: {
      where: { type_name: { type: string; name: string } };
      create: { type: string; name: string; value: string };
      update: { value: string };
    }): Promise<unknown>;
  };
}

/** AK 凭证三要素（Task 14：relay-admin token 端点消费面） */
export interface RelayAkCredentials {
  /** relay-admin 基址（token 端点 = {adminUrl}/relay-admin/token） */
  adminUrl: string;
  akId: string;
  akSecret: string;
}

export interface HeadlessRelayOptions {
  app: HeadlessRelayApp;
  relayUrl: string;
  /** static relay 凭证（与 ak 二选一——同传时 static 优先零漂移） */
  relayToken?: string;
  /** AK 凭证（无 relayToken 时启用 AK 模式：Basic 换 access + 低频续期） */
  ak?: RelayAkCredentials;
  /** inject 派发注入的 Bearer（缺省 env TIANSHU_TOKEN；未设不带） */
  bearerToken?: string;
  /** E2E 模式（缺省 auto；main.ts 读 config tianshu.relay.e2e） */
  e2eMode?: RelayE2eMode;
  pingIntervalMs?: number;
  deadAfterMs?: number;
  /** 续期巡检间隔（缺省 10min；测试注入） */
  renewCheckIntervalMs?: number;
  /** 换 access 退避基数（缺省 30s 封顶 10min；测试注入） */
  akRetryBaseMs?: number;
}

/** req 帧最少合法形状判别（畸形帧静默丢弃，防打断其他帧处理；wire 契约
 * 单源 @tianshu/protocol relay-frames——此处仅本地最小面，未知字段宽容） */
interface ReqFrame {
  kind: 'req';
  id: number;
  method: string;
  path: string;
  body?: unknown;
  /** 成员身份 AK（R51 可选字段）：inject 时重建 X-Tianshu-Member 头
   * （R56）；缺失/旧端无字段 → 不设头=未注册连接 */
  memberAk?: string;
}

function isReqFrame(frame: unknown): frame is ReqFrame {
  const candidate = frame as ReqFrame | null;
  return (
    candidate !== null &&
    candidate.kind === 'req' &&
    typeof candidate.id === 'number' &&
    typeof candidate.method === 'string' &&
    typeof candidate.path === 'string'
  );
}

// ---- 成员头重建形状门（R45/R56）----
// wire 帧对 memberAk 无校验面（isReqFrame 最小形状校验不扩），值原样进
// inject header 有头走私/请求破坏双风险：值内 CRLF 可被解析器截断为头
// 终止符——最坏可伪造第二个 authorization（帧面唯一摸不到的头——由进程
// 配置注入）；垃圾值/超 16KB 头限则 inject 失败 500。形状按签发格式钉死
// （team-member.service：`tsm-` + randomBytes hex，总长 ≤128），不合法
// 一律不设头=既有「未注册连接」降级语义（MemberGuard 查无此人 401），
// 零新增兼容负担。
const MEMBER_AK_PATTERN = /^tsm-[0-9a-f]{1,124}$/;

/** 形状门（信任建立前的唯一闸口）：合法返回原值（重建头用），否则
 * undefined（不设头） */
function memberAkHeaderValue(ak: unknown): string | undefined {
  return typeof ak === 'string' && MEMBER_AK_PATTERN.test(ak) ? ak : undefined;
}

let app: HeadlessRelayApp | null = null;
let bearerToken: string | undefined;
let relayUrl = '';
let relayToken = '';
let pingIntervalMs: number | undefined;
let deadAfterMs: number | undefined;
let socket: WebSocket | null = null;
let liveness: WsLiveness | null = null;
let offBus: (() => void) | null = null;
let stopped = true;
let attempts = 0;
let wsEpoch = 0;
let reconnectTimer: NodeJS.Timeout | null = null;
// E2E 会话态：属当前连接（重连/判死即弃——新连接新协商）；模式启动装载
// （headless 无运行时设置面，config 即终态）
let e2eSession: E2ESession | null = null;
let e2eMode: RelayE2eMode = 'auto';
// 重放 hello 防护（EE 终审 F1）：本连接 epoch 内最近一次受理 hello 的临时
// 公钥。重放字节相同的 hello 会以相同临时钥重派生同密钥+新会话对象（重放
// 窗/前缀钉归零）→ 既往密文 req 可重执行——故相同临时公钥的 hello 直接
// 忽略；合法重协商/新控制端恒新临时钥不受影响。与 e2eSession 同点清
// （重连/判死/停启即弃，属当前连接的协商记忆）。
let lastHelloEphemeral: Buffer | null = null;
// AK 凭证通道态（Task 14）：static token 缺席且 AK 三要素在场时启用。
// access 只存内存（进程重启重换）；akAccess 由 ensureAccess/续期循环
// 单点写入，auth 首帧经 currentRelayToken() 发帧时取值
let akConfig: RelayAkCredentials | null = null;
let akAccess: AkAccess | null = null;
let renewTimer: NodeJS.Timeout | null = null;
let renewCheckIntervalMs: number | undefined;
let akRetryBaseMs: number | undefined;
let akRetryAttempts = 0;

/** option 表访问（app 容器解析 PrismaService；缺容器原语时 null 降级） */
function optionStore(): OptionStore | null {
  if (!app) return null;
  try {
    return app.get(PrismaService) as OptionStore;
  } catch {
    return null;
  }
}

/** E2E 静态身份对：缺失/损坏（parseStaticPair 抛错面）即生成并 upsert
 * 持久化（惰性——首个握手方触发）；option 表不可用时每次现生成（无持久
 * 化，指纹逐次变——降级语义，正常装配不会走到） */
async function ensureE2eStaticPair(): Promise<E2EKeyPair> {
  const store = optionStore();
  if (!store) return generateStaticPair();
  const row = await store.option.findFirst({
    where: { type: E2E_OPTION_TYPE, name: E2E_OPTION_NAME },
  });
  if (row) {
    try {
      return parseStaticPair(row.value);
    } catch (error) {
      console.warn(
        '[relay-client] e2eKey 存储损坏，重生成（指纹随更）:',
        error,
      );
    }
  }
  const pair = generateStaticPair();
  await store.option.upsert({
    where: {
      type_name: { type: E2E_OPTION_TYPE, name: E2E_OPTION_NAME },
    },
    create: {
      type: E2E_OPTION_TYPE,
      name: E2E_OPTION_NAME,
      value: serializeStaticPair(pair),
    },
    update: { value: serializeStaticPair(pair) },
  });
  console.log('[relay-client] e2e 静态密钥已生成并持久化');
  return pair;
}

export function isHeadlessRelayConnected(): boolean {
  return socket !== null && socket.readyState === WebSocket.OPEN;
}

/** 当前鉴权凭证（发帧时取值）：AK 模式读内存 access（续期换新后即新值
 * ——非启动时快照），static 模式读启动配置 relayToken */
function currentRelayToken(): string {
  return akAccess?.token ?? relayToken;
}

/** 鉴权首帧（升级后第一条消息：token/role/connectionId 全量承载） */
function authFrame(): Record<string, unknown> {
  return {
    kind: 'auth',
    token: currentRelayToken(),
    role: 'server',
    connectionId: instanceId,
  };
}

function send(target: WebSocket, frame: Record<string, unknown>): void {
  try {
    target.send(JSON.stringify(frame));
  } catch (error) {
    // 对端已死等发送态异常：交给 close 事件走重连
    console.warn('[relay-client] 发送帧失败:', error);
  }
}

/**
 * 业务帧出口（req 应答 res / EventBus event）：会话已建立即密文信封承载；
 * 未建立时 required 模式丢弃（出站同款不降级——密钥未协商，明文发出即
 * 违反 required 语义；事件本有断线窗口丢弃+重连全量刷新兜底），其余模式
 * 明文（auto 降级兼容面）。密封失败（理论态）按协议错断开换新协商；
 * stale 连接（应答跨过重连）直接丢弃。
 */
function sendBusiness(target: WebSocket, frame: Record<string, unknown>): void {
  if (!e2eSession) {
    if (e2eMode === 'required') {
      console.warn(
        '[relay-client] e2e=required 且未握手，丢弃出站业务帧（不降级）',
      );
      return;
    }
    send(target, frame);
    return;
  }
  if (target !== socket) return; // stale epoch 应答：新会话密钥解不了旧连接帧
  try {
    send(target, e2eSession.seal(JSON.stringify(frame)));
  } catch (error) {
    console.error('[relay-client] e2e 密封失败，断开重连:', error);
    forceReconnect('e2e-seal-failed');
  }
}

/** req 帧 → inject 内部派发 → res 帧（既有端点全量复用，零新路由） */
async function answerReq(target: WebSocket, frame: ReqFrame): Promise<void> {
  if (!app) return;
  const method = frame.method === 'GET' ? 'GET' : 'POST';
  const memberHeader = memberAkHeaderValue(frame.memberAk);
  try {
    const response = await app.inject({
      method,
      url: `/${frame.path.replace(/^\//, '')}`,
      payload:
        method === 'POST' ? JSON.stringify(frame.body ?? null) : undefined,
      headers: {
        'content-type': 'application/json',
        ...(bearerToken ? { authorization: `Bearer ${bearerToken}` } : {}),
        // R49 来源标记：inject 恒附（成员凭据在场与否不影响——missing 无
        // AK 的 authFail 行同样要能归因 relay 面）；guard 按白名单值记
        // via=relay，直连无此头记 ip=
        'x-tianshu-via': 'relay',
        // R56 唯一重建点：req 帧 memberAk（R51 协议字段）经形状门重建为
        // 成员第二头——Nest guard 链对来源无感知；字段缺失/旧端无字段/
        // 越契约非字符串/形状非法（CRLF 走私、非 hex、超长）一律不设头=
        // 未注册连接（无害降级）
        ...(memberHeader ? { 'x-tianshu-member': memberHeader } : {}),
      },
    });
    sendBusiness(target, {
      kind: 'res',
      id: frame.id,
      status: response.statusCode,
      body: parseResponseBody(response),
    });
  } catch (error) {
    console.error('[relay-client] req 派发异常:', error);
    sendBusiness(target, {
      kind: 'res',
      id: frame.id,
      status: 500,
      body: { code: '5000', success: false, data: null, message: '内部错误' },
    });
  }
}

/** inject 响应体 JSON 化（统一包装拦截器保证 JSON；异常回落原文透传） */
function parseResponseBody(
  response: Awaited<ReturnType<HeadlessRelayApp['inject']>>,
): unknown {
  try {
    return response.json();
  } catch {
    return response.body;
  }
}

/**
 * e2e-hello 处理（spec §2.2 被控端半区）：off 忽略（旧版语义）；否则确保
 * 静态对（惰性生成持久化）→ 派生会话密钥 → 建会话回 ack。新临时公钥的
 * hello（新控制端连接/重协商）直接顶掉旧会话；相同临时公钥的 hello（重放
 * 字节相同——合法重协商恒新临时钥）忽略以保住既有会话重放窗（EE 终审 F1）。
 * 形状非法/派生失败（core 对无效对端公钥抛错）只记日志不拆连接——不污染
 * 既有会话与注册态。
 */
async function handleE2eHello(target: WebSocket, raw: unknown): Promise<void> {
  if (e2eMode === 'off') {
    console.log('[relay-client] e2e 已关闭，忽略 e2e-hello（旧版语义）');
    return;
  }
  const hello = raw as { ephemeralKey?: unknown };
  if (typeof hello.ephemeralKey !== 'string') {
    console.warn('[relay-client] e2e-hello 形状非法（缺 ephemeralKey），忽略');
    return;
  }
  const ephemeralPublicKey = Buffer.from(hello.ephemeralKey, 'base64');
  if (ephemeralPublicKey.length !== 32) {
    console.warn('[relay-client] e2e-hello 临时公钥长度非法，忽略');
    return;
  }
  // 重放 hello 拒绝（EE 终审 F1）：相同临时公钥=重放字节相同的 hello（合法
  // 重协商恒新临时钥）——忽略以保住既有会话的重放窗/前缀钉，既往密文 req
  // 在原会话内必被重放拒
  if (lastHelloEphemeral?.equals(ephemeralPublicKey)) {
    console.warn(
      '[relay-client] e2e-hello 临时公钥与本连接既有会话重复（疑似重放），忽略',
    );
    return;
  }
  let staticPair: E2EKeyPair;
  try {
    staticPair = await ensureE2eStaticPair();
  } catch (error) {
    console.error('[relay-client] e2e 静态密钥装载失败，本次握手放弃:', error);
    return;
  }
  try {
    e2eSession = createE2ESession(
      deriveSessionKeys({
        ephemeralPublicKey,
        staticPrivateKey: staticPair.privateKey,
        connectionId: instanceId,
      }),
      'server',
    );
  } catch (error) {
    console.warn(
      '[relay-client] e2e 会话派生失败（无效对端公钥），忽略:',
      error,
    );
    return;
  }
  lastHelloEphemeral = ephemeralPublicKey;
  const fingerprint = fingerprintOf(staticPair.publicKey);
  send(target, {
    kind: 'e2e-ack',
    staticKey: staticPair.publicKey.toString('base64'),
    fingerprint,
  });
  console.log(`[relay-client] e2e 会话已建立 ${fingerprint}`);
}

/** 解封后内层业务帧分发（sealed=true 时 ping 以密文回密文 pong） */
function dispatchInnerFrame(inner: unknown, sealed: boolean): void {
  const frame = inner as { kind?: unknown };
  if (frame.kind === 'req' && isReqFrame(inner)) {
    if (!socket) return;
    void answerReq(socket, inner);
    return;
  }
  if (frame.kind === 'ping') {
    if (!socket) return;
    if (sealed) sendBusiness(socket, { kind: 'pong' });
    else send(socket, { kind: 'pong' });
    return;
  }
  // open/close=控制端配对生命周期（relay 已处理）；pong=对自身 ping 的应答
}

/** e2e-secure 信封入站：未握手即收/解封失败（认证失败/重放拒/nonce 异常）
 * 均为协议错——断开重连换新协商（T1 报告消费提示口径） */
function handleSecureEnvelope(envelope: E2ESecureEnvelope): void {
  if (!e2eSession) {
    console.warn('[relay-client] 未握手即收 e2e-secure 帧，断开重连');
    forceReconnect('e2e-secure-without-session');
    return;
  }
  let inner: unknown;
  try {
    inner = JSON.parse(e2eSession.open(envelope).toString('utf8'));
  } catch (error) {
    console.warn('[relay-client] e2e 信封解封失败，断开重连:', error);
    forceReconnect('e2e-open-failed');
    return;
  }
  dispatchInnerFrame(inner, true);
}

function onFrame(target: WebSocket, raw: unknown): void {
  liveness?.noteInbound();
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeRaw(raw));
  } catch {
    return; // 坏帧静默丢弃（relay parseFrame 同口径）
  }
  const frame = parsed as { kind?: unknown };
  if (frame.kind === E2E_HANDSHAKE_HELLO) {
    void handleE2eHello(target, parsed).catch((error) => {
      // 异步兜底：hello 路径任何漏网异常不得变成未处理 rejection
      // （防御性对齐 mirror 92be12b——当前内部全 try 实际不可达）
      console.error('[relay-client] e2e hello 处理异常:', error);
    });
    return;
  }
  if (frame.kind === E2E_SECURE_KIND) {
    handleSecureEnvelope(parsed as E2ESecureEnvelope);
    return;
  }
  if (frame.kind === 'req' && isReqFrame(parsed)) {
    // 明文业务帧门禁：会话已建立（混合通道注入）或 required 模式（拒降级）
    // 一律断开；auto 未握手放行（旧控制端兼容面，spec §2.4）
    if (e2eSession) {
      console.warn(
        '[relay-client] e2e 会话已建立仍收明文 req 帧（疑似注入/降级），断开重连',
      );
      forceReconnect('e2e-plaintext-after-session');
      return;
    }
    if (e2eMode === 'required') {
      console.warn(
        '[relay-client] e2e=required，拒明文业务帧（不降级），断开重连',
      );
      forceReconnect('e2e-required');
      return;
    }
    dispatchInnerFrame(parsed, false);
    return;
  }
  dispatchInnerFrame(parsed, false);
}

/** RawData 三形态归一 utf8 文本（relay-main decodeRaw 同口径） */
function decodeRaw(raw: unknown): string {
  if (Array.isArray(raw))
    return Buffer.concat(raw as Buffer[]).toString('utf8');
  if (Buffer.isBuffer(raw)) return raw.toString('utf8');
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString('utf8');
  return String(raw);
}

function scheduleReconnect(): void {
  if (stopped || reconnectTimer) return;
  const delay = Math.min(RECONNECT_BASE_MS * 2 ** attempts, RECONNECT_MAX_MS);
  attempts = Math.min(attempts + 1, 6);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectOnce().catch(() => {
      /* 失败路径由 close 事件再排下一轮重连 */
    });
  }, delay);
  console.log(`[relay-client] 将在 ${delay}ms 后重连`);
}

/** 单次连接：resolve=已 open（含 register 已发）；reject=本次失败
 * （重连由 close 事件统一调度，避免双重排程） */
function connectOnce(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const epoch = ++wsEpoch;
    let settled = false;
    let opened = false;
    let connectError: string | null = null;
    // 握手 URL 只承载路径——鉴权走首帧 auth（安全批 I 起凭证出 query）
    const ws = new WebSocket(relayUrl);
    ws.on('open', () => {
      if (stopped) {
        ws.close(1000, 'client-stop');
        if (!settled) {
          settled = true;
          resolve();
        }
        return;
      }
      opened = true;
      socket = ws;
      attempts = 0;
      e2eSession = null; // 新连接新协商（旧会话密钥不跨连接）
      lastHelloEphemeral = null;
      // 首帧 auth（凭证承载）→ register（元数据）——顺序即协议
      send(ws, authFrame());
      send(ws, {
        kind: 'register',
        instanceId,
        // FG 批（混版本能力门控，台账 P2-9）：静态清单 + 运行时 core 自报项
        capabilities: reportedCapabilities(),
        name: 'tianshu-server',
      });
      startLiveness(ws);
      console.log(`[relay-client] 已连接并注册 ${relayUrl}`);
      if (!settled) {
        settled = true;
        resolve();
      }
    });
    ws.on('message', (raw) => onFrame(ws, raw));
    ws.on('close', () => {
      // 旧 epoch 的 close（判死已处置/被新连接顶掉）：不再排程
      if (epoch !== wsEpoch) return;
      if (socket === ws) socket = null;
      e2eSession = null; // 连接终结即弃会话（重连后重新握手）
      lastHelloEphemeral = null;
      liveness?.stop();
      liveness = null;
      if (opened) {
        console.warn('[relay-client] 连接断开，进入重连退避');
        scheduleReconnect();
      } else if (!settled) {
        settled = true;
        // 首连失败也进重连循环（relay 未起/网络未通，后续恢复自愈）
        scheduleReconnect();
        reject(new Error(connectError ?? 'relay 首连失败'));
      }
    });
    ws.on('error', (error: Error) => {
      // ws 语义：error 后必发 close，收口在 close 分支；这里只留下传输层原因
      // （ECONNREFUSED / ECONNRESET / Unexpected server response: 404 …）——
      // 吞掉它，「首连失败」的日志里就只剩签名、看不到真因
      if (epoch !== wsEpoch) return;
      connectError = `relay 首连失败：${error.message}`;
      console.warn(`[relay-client] 连接错误 ${relayUrl}: ${error.message}`);
    });
  });
}

function startLiveness(target: WebSocket): void {
  liveness?.stop();
  liveness = createWsLiveness({
    sendPing: () => {
      if (socket === target && socket.readyState === WebSocket.OPEN) {
        send(target, { kind: 'ping' });
      }
    },
    onDead: () => forceReconnect('无入站帧超窗'),
    pingIntervalMs,
    deadAfterMs,
  });
  liveness.start();
}

/** 活性判死处置：拆当前连接立即进重连退避（epoch 前移使旧 socket 的
 * close 事件失效——close 在死链上可能迟到数秒） */
function forceReconnect(reason: string): void {
  if (stopped) return;
  console.warn('[relay-client] 判死重连:', reason);
  const dead = socket;
  wsEpoch += 1;
  socket = null;
  e2eSession = null;
  lastHelloEphemeral = null;
  liveness?.stop();
  liveness = null;
  try {
    dead?.close();
  } catch {
    /* 已在关闭流程 */
  }
  scheduleReconnect();
}

// ---------------------------------------------------------------------------
// AK 凭证通道（Task 14，spec §5.4 消费侧）
// ---------------------------------------------------------------------------

/** access 三元组（内存态——T12 RaTokenIssuedResult 的客户端对偶） */
interface AkAccess {
  token: string;
  expiresAt: number;
  maxAgeSec: number;
}

/** token 端点统一信封（管理面 ResponseInterceptor 包装 {code,message,data}；
 * 四端只消费 data 三元组） */
interface TokenEnvelope {
  data?: {
    accessToken?: unknown;
    expiresAt?: unknown;
    maxAgeSec?: unknown;
  };
}

/** 401 粘滞凭证失效 reason 集（四端同构分类）：T12 data.reason 命中才是
 * AK 凭证失效粘滞终局；not-found（库重建窗口/akId 配置漂移中间态——
 * 恢复后可自愈）与 body 缺失/不可解析（代理质询、中间盒 401）按瞬态
 * 退避——粘滞会误报"凭证失效"并拆断健康连接 */
const AK_INVALID_401_REASONS = new Set(['disabled', 'expired', 'bad-secret']);

/** 401 信封 → 粘滞凭证失效判定（data.reason ∈ 粘滞集；无 body/未知
 * reason → false 按瞬态） */
function isAkInvalid401(payload: unknown): boolean {
  const reason = (payload as { data?: { reason?: unknown } } | null)?.data
    ?.reason;
  return typeof reason === 'string' && AK_INVALID_401_REASONS.has(reason);
}

/** 401（AK 失效——disabled/expired/bad-secret）专属错误类：粘滞终局，
 * 不进退避重试（启动侧干净失败、续期侧断连不重连） */
class AkCredentialInvalidError extends Error {
  constructor() {
    super(
      'AK 凭证失效（disabled/expired/bad-secret），relay 客户端未启动或已断开',
    );
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 换 access 退避延迟：base 起指数翻倍封顶 10min（attempt 从 1 起） */
function akRetryDelayMs(attempt: number): number {
  const base = akRetryBaseMs ?? AK_RETRY_BASE_MS;
  return Math.min(base * 2 ** (attempt - 1), AK_RETRY_MAX_MS);
}

/** AK → access 换发（T12 端点）：POST {adminUrl}/relay-admin/token +
 * Basic base64(akId:akSecret)；成功读统一信封 data 三元组。401 按
 * data.reason 分支（四端同构）：disabled/expired/bad-secret = AK 失效
 * 粘滞终局（告警日志单点在此发出）；not-found（库重建窗口/akId 漂移
 * 中间态）与 body 缺失/不可解析（代理质询、中间盒 401）按瞬态抛 Error
 * 退避；网络/超时/非 401 异常状态/信封畸形同样瞬态 */
async function requestAccess(config: RelayAkCredentials): Promise<AkAccess> {
  const authorization = `Basic ${Buffer.from(
    `${config.akId}:${config.akSecret}`,
  ).toString('base64')}`;
  let response: Response;
  try {
    response = await fetch(
      `${config.adminUrl.replace(/\/+$/, '')}/relay-admin/token`,
      {
        method: 'POST',
        headers: { authorization },
        signal: AbortSignal.timeout(AK_REQUEST_TIMEOUT_MS),
      },
    );
  } catch (error) {
    throw new Error(`token 端点不可达（${config.adminUrl}）: ${String(error)}`);
  }
  if (response.status === 401) {
    const payload: unknown = await response.json().catch(() => null);
    if (isAkInvalid401(payload)) {
      console.error(
        '[relay-client] AK 凭证失效（disabled/expired/bad-secret），需运营方恢复或换发',
      );
      throw new AkCredentialInvalidError();
    }
    throw new Error(
      'token 端点 401（not-found 或无 body——代理质询/中间盒），按瞬态退避',
    );
  }
  if (!response.ok) {
    throw new Error(`token 端点异常状态 ${response.status}`);
  }
  const payload = (await response
    .json()
    .catch(() => null)) as TokenEnvelope | null;
  const data = payload?.data;
  if (
    !data ||
    typeof data.accessToken !== 'string' ||
    !data.accessToken ||
    typeof data.expiresAt !== 'number' ||
    typeof data.maxAgeSec !== 'number'
  ) {
    throw new Error('token 端点响应形状非法（缺 data 三元组）');
  }
  return {
    token: data.accessToken,
    expiresAt: data.expiresAt,
    maxAgeSec: data.maxAgeSec,
  };
}

/** 启动期换 access：循环退避直至成功（粘滞集 401 直接抛——干净启动失败）。
 * 停止/重启接手（akConfig 换人或置空）即放弃——迟到的成功不落地 */
async function ensureAccess(): Promise<void> {
  const config = akConfig;
  if (!config) throw new Error('AK 凭证未配置');
  let attempt = 0;
  for (;;) {
    if (stopped || akConfig !== config) {
      throw new Error('relay 客户端已停止或重启，放弃换取 access');
    }
    try {
      akAccess = await requestAccess(config);
      console.log('[relay-client] 已换取 relay access token');
      return;
    } catch (error) {
      if (error instanceof AkCredentialInvalidError) throw error;
      attempt += 1;
      const delay = akRetryDelayMs(attempt);
      console.warn(
        `[relay-client] 换取 access 失败，${delay}ms 后重试:`,
        error,
      );
      await sleep(delay);
    }
  }
}

function stopRenewLoop(): void {
  if (renewTimer) {
    clearTimeout(renewTimer);
    renewTimer = null;
  }
}

/** 排下一轮巡检（unref——10min 节奏不持活进程） */
function scheduleRenewTick(): void {
  if (!akConfig) return;
  const interval = renewCheckIntervalMs ?? RENEW_CHECK_INTERVAL_MS;
  renewTimer = setTimeout(() => {
    renewTimer = null;
    void renewTick();
  }, interval);
  renewTimer.unref?.();
}

/** 巡检换新失败（瞬态）退避重排（连接不受影响） */
function scheduleRenewRetry(cause: unknown): void {
  akRetryAttempts += 1;
  const delay = akRetryDelayMs(akRetryAttempts);
  console.warn(`[relay-client] access 续期失败，${delay}ms 后重试:`, cause);
  renewTimer = setTimeout(() => {
    renewTimer = null;
    void renewTick();
  }, delay);
  renewTimer.unref?.();
}

/** 续期巡检：shouldRenew（core 单源）真值才换新。换新成功只更新内存
 * （存量连接不拆——D5 语义：access 到期只拦新连接）；401 粘滞集
 * （disabled/expired/bad-secret）→ AK 失效粘滞终局：断开 relay 且不再
 * 重连（重连只会复现同一终局——移动端 invalid-token 粘滞同构）；瞬态
 * 401（not-found/代理质询）与网络失败同走退避重试且不动连接 */
async function renewTick(): Promise<void> {
  const config = akConfig;
  if (!config || !akAccess) return;
  if (!shouldRenew(akAccess.expiresAt, akAccess.maxAgeSec, Date.now())) {
    scheduleRenewTick();
    return;
  }
  try {
    const access = await requestAccess(config);
    // 停止/重启竞态：迟到的换新不落地（新启动自带自己的首轮换发）
    if (stopped || akConfig !== config) return;
    akAccess = access;
    akRetryAttempts = 0;
    console.log('[relay-client] access token 已续期');
    scheduleRenewTick();
  } catch (error) {
    if (stopped || akConfig !== config) return;
    if (error instanceof AkCredentialInvalidError) {
      stopHeadlessRelay();
      return;
    }
    scheduleRenewRetry(error);
  }
}

/** 启动 relay 客户端（幂等：重启先拆旧连接与订阅）。鉴权双模：static
 * token（relayToken）或 AK 凭证（ak——先换 access 再连）；两者同传
 * static 优先（零漂移：AK 机制整体不跑） */
export async function startHeadlessRelay(
  options: HeadlessRelayOptions,
): Promise<void> {
  stopHeadlessRelay();
  if (!options.relayUrl || (!options.relayToken && !options.ak)) {
    throw new Error('relay 客户端启动需 relayUrl 与 relayToken（或 AK 凭证）');
  }
  stopped = false;
  attempts = 0;
  renewCheckIntervalMs = options.renewCheckIntervalMs;
  akRetryBaseMs = options.akRetryBaseMs;
  // static 优先零漂移：relayToken 显式在场时 AK 整体旁路（即使 ak 同传）
  const ak = options.relayToken ? undefined : options.ak;
  if (ak) {
    akConfig = ak;
    akAccess = null;
    akRetryAttempts = 0;
    try {
      // 换到 access 才连（401 = AK 失效 → 干净启动失败，不进连接/重连
      // 循环；网络失败在 ensureAccess 内退避重试）
      await ensureAccess();
    } catch (error) {
      // 本轮启动已被停止/重启接手（akConfig 换人）时不动新状态
      if (akConfig === ak) stopHeadlessRelay();
      throw error;
    }
    scheduleRenewTick();
  } else {
    akConfig = null;
    akAccess = null;
  }
  app = options.app;
  relayUrl = options.relayUrl;
  relayToken = options.relayToken ?? '';
  bearerToken = options.bearerToken ?? process.env.TIANSHU_TOKEN ?? undefined;
  e2eMode = options.e2eMode ?? 'auto';
  pingIntervalMs = options.pingIntervalMs;
  deadAfterMs = options.deadAfterMs;
  e2eSession = null;
  lastHelloEphemeral = null;
  // 事件外推：仅当前已连接时发（断线窗口丢弃，控制端重连后全量刷新兜底）
  const bus = options.app.get(EventBusService) as EventBusService;
  offBus = bus.subscribe((event: ServerEvent) => {
    if (socket && socket.readyState === WebSocket.OPEN) {
      sendBusiness(socket, {
        kind: 'event',
        type: event.type,
        payload: event.payload,
      });
    }
  });
  await connectOnce();
}

export function stopHeadlessRelay(): void {
  stopped = true;
  stopRenewLoop();
  akConfig = null;
  akAccess = null;
  akRetryAttempts = 0;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  e2eSession = null;
  lastHelloEphemeral = null;
  liveness?.stop();
  liveness = null;
  offBus?.();
  offBus = null;
  if (socket) {
    const current = socket;
    socket = null;
    try {
      current.close(1000, 'client-stop');
    } catch {
      /* 已在关闭流程 */
    }
  }
}

/** CLI/环境驱动解析（main.ts 调用）：CLI 优先于环境变量；鉴权双模——
 * static token（TIANSHU_RELAY_TOKEN）或 AK 三要素
 * （TIANSHU_RELAY_ADMIN_URL/AK_ID/AK_SECRET），齐备才启动（缺任一
 * 返回 null——relay 接入必须鉴权，不半启动）；两者同传 static 优先 */
export interface RelayLaunchConfig {
  relayUrl: string;
  /** static 凭证（AK 模式缺省——鉴权走换发的 access） */
  relayToken?: string;
  /** AK 凭证（无 static token 且三要素齐备时在场） */
  ak?: RelayAkCredentials;
}

export function resolveRelayLaunch(
  argv: string[],
  env: NodeJS.ProcessEnv = process.env,
): RelayLaunchConfig | null {
  const cli = parseRelayCliArgs(argv);
  const relayUrl = cli.relayUrl ?? env.TIANSHU_RELAY_URL ?? '';
  const relayToken = cli.relayToken ?? env.TIANSHU_RELAY_TOKEN ?? '';
  if (!relayUrl) return null;
  // static 优先（零漂移）：token 显式在场即纯 static 模式，AK 链不解析
  if (relayToken) return { relayUrl, relayToken };
  const ak = resolveAkCredentials(cli, env);
  if (!ak) return null;
  return { relayUrl, ak };
}

/** AK 三要素解析（与 relayUrl/relayToken 同款 CLI > env 逐参链；三要素
 * 须齐备——部分配置不构成 AK 模式） */
function resolveAkCredentials(
  cli: ReturnType<typeof parseRelayCliArgs>,
  env: NodeJS.ProcessEnv,
): RelayAkCredentials | null {
  const adminUrl = cli.relayAdminUrl ?? env.TIANSHU_RELAY_ADMIN_URL ?? '';
  const akId = cli.relayAkId ?? env.TIANSHU_RELAY_AK_ID ?? '';
  const akSecret = cli.relayAkSecret ?? env.TIANSHU_RELAY_AK_SECRET ?? '';
  if (!adminUrl || !akId || !akSecret) return null;
  return { adminUrl, akId, akSecret };
}

/** `--k v` 与 `--k=v` 双形式（relay-main parseCliArgs 同口径） */
function parseRelayCliArgs(argv: string[]): {
  relayUrl?: string;
  relayToken?: string;
  relayAdminUrl?: string;
  relayAkId?: string;
  relayAkSecret?: string;
} {
  const parsed: {
    relayUrl?: string;
    relayToken?: string;
    relayAdminUrl?: string;
    relayAkId?: string;
    relayAkSecret?: string;
  } = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const equalIndex = arg.indexOf('=');
    const name = equalIndex === -1 ? arg : arg.slice(0, equalIndex);
    const next = i + 1 < argv.length ? argv[i + 1] : undefined;
    const value = equalIndex === -1 ? next : arg.slice(equalIndex + 1);
    if (value === undefined) continue;
    if (equalIndex === -1) i += 1;
    if (name === '--relay-url') parsed.relayUrl = value;
    else if (name === '--relay-token') parsed.relayToken = value;
    else if (name === '--relay-admin-url') parsed.relayAdminUrl = value;
    else if (name === '--relay-ak-id') parsed.relayAkId = value;
    else if (name === '--relay-ak-secret') parsed.relayAkSecret = value;
  }
  return parsed;
}
