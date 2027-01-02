/**
 * 双链路 E2E 冒烟（T19，spec §9）：直连与中继两条真实链路各走一轮
 * 「provider 落位 → 建 session → 订阅事件 → send → 流式回传 → abort
 * 幂等 → 删会话」，并各走一轮团队鉴权三链路（一线团队鉴权批 T6，spec
 * §6 端到端验证面）：
 *
 * - ① AK 握手：claim-owner（一次性窗口，AK 仅此回显）→ 持 AK 调 team 面
 *   （members/info）→ memberContext 生效（owner 名册可读 + role 回显）
 * - ② 邀请码自助加入：owner team/invites 签发 → 第二成员 team/join 持码
 *   换 AK → member 调写径（invites，owner-only）→ 403（TeamStatusFilter
 *   真状态码）+ forbidden 审计行（库直查）
 * - ③ 无 AK 既有面回归：无 AK 调团队面 → 401 + authFail 审计行；形状合法
 *   的未知 AK → 401（reason=invalid）；info 无 role 提示态；其后既有
 *   send→流式→abort→删会话全链路不带第二头照常（runSmokeFlow 原样即证）
 * - ④ 中心用例库全链（uitest 四期二线批 T6）：成员 A 发布（载荷恰五字段）
 *   → 成员 B get（=pull 源，全量含 stepsJson 回读）→ 并发 update 双写
 *   （同 expectedVersion）恰一胜 409（败者 body 恰三键归因）→ rollback
 *   （旧 expectedVersion 409 / 正确 expectedVersion 成功→内容还原+版本链
 *   3,2,1）→ 软租约占用者可见（非排他不抢占）→ 删除后 get 404；复用
 *   ①② 成员装配（owner 签第二张邀请码让成员 B 入队）
 * - ⑤ 团队凭据 vault 全链（uitest 四期四线批 T5）：成员 A（②的
 *   e2e-member）vault/upload 密封上传 v1 → case-library/publish 携
 *   credentialRef（R62/R79 解禁面）→ B get（credential 元数据块在）→
 *   B vault/get 解封回读明文 → A 同名追版 v2 → B get 元数据 version
 *   前进（R83 对齐「version 变化→vaultGet 刷新」触发锚）→ A 软删（创建
 *   者本人）→ B get 凭据块仍在（软删行照常透出——跳过保留数据源）+ B
 *   vault/get HTTP 404（desktop 对齐链 alignTeamCredential 恰按此分支
 *   走「跳过保留」，R83）→ 审计行集恰 vaultUpload×2/vaultPull×2/
 *   vaultDelete 且 detail 无 plaintext + 请求日志 url/掩码体锚在而 blob
 *   明文全文不出现（R81 钉测）；/info capabilities 携 teamVault（R76）
 * - ⑥ server 执行全链（uitest 四期三线批 T6）：成员 A 建中心用例（真
 *   HTTP 目标步骤——本机 node:http 目标页，127.0.0.1 不在 SSRF 封锁清单）
 *   → scheduleCreate → scheduleRunNow → 轮询 runList 至终态 passed（dev
 *   态解析链真浏览器跑真 HTTP 目标；直连链首用下载耗时已裁接受，轮询
 *   窗沿用 harness 既有缺省 STREAM_TIMEOUT_MS；直连链产物经运行级暂存
 *   移交中继链 UITEST_BROWSER_PATH 复用——四期杂项收尾批 T4，每轮仅
 *   直连链一次下载，跨轮首轮仍下载=数据根隔离不动）→ runGet 步骤齐（快照
 *   逐字 + 步骤行全 passed）→ runArtifact 图像可读（HTTP 200 + image/png
 *   + PNG 魔数，R94 白名单）→ caseRun 单跑 → runList 新行（manual 触发）
 *   ；未持有用例 scheduleRunNow → 批 error（全缺硬停：任务 error+
 *   enabled=false+statusNote=case_missing_all + uitestHardStop 审计）；
 *   ⑥-b：带 frames 的中心用例经 server 执行（PA 批 2）
 * - ⑦ 通知关注全链（uitest 四期五线批 T4，R109 两典型路径）：成员 C 入队
 *   （第三张邀请码）→ 路径一：B 建必败中心用例+回归调度（创建者=B，步骤
 *   含必败断言——expect text 永不命中 + timeoutMs=3s 短窗收敛）→ A
 *   followToggle(schedule) → B scheduleRunNow → 批 failed → capture 帧
 *   uitestRun.finished，audienceMemberIds 恰 {创建者B ∪ 关注者A}（R101
 *   并集 + R110 调度触发者即创建者）；路径二：B followToggle(case) → C
 *   caseRun 同用例 failed → 帧 audience 恰 {触发者C ∪ 关注者B}（manual 无
 *   scheduleTaskId，schedule 粒度关注不参与 manual 受众）；正向腿：A
 *   caseRun 通过用例 passed → audienceMemberIds 恰 [触发者A]（R102 passed
 *   静默正向）；followToggle 审计行 + followList 回读在
 * - ⑧ flake 聚合全链（工程版批 6 批 EN15 Task 7）：A 建两中心用例——
 *   抖动源（请求计数换版页：首载缺锚文案 failed → 次载就绪 passed，不
 *   带 retryCount——EN5 failed 重试会把次载救回 passed 破坏混合终态）+
 *   零 run 用例（configJson retryCount=2 附带出证）→ caseRun 双跑造
 *   runs → POST flake-summary：抖动源行 {flaky:true, failed/passed 各
 *   1, total 2, flakeRate 0.5, retryCount 0} + 零 run 行 {全 0,
 *   flakeRate:null, retryCount 2} + 未知 id 剔除（不泄露存在性）；
 *   直通通道桌面侧断言：@tianshu/protocol ENDPOINTS 单源常量（批 7 散点
 *   收尾改 import 值断言——node 自本文件上溯解析 worktree 根
 *   node_modules/@tianshu/protocol 软链至本仓 packages dist，陈旧/缺场
 *   dist 即键值不等或 import 抛错 fail，等价守卫于旧 dist 文本锚）与
 *   本链路驱动的 wire 路径同一 + desktop console ipc.ts 注册面文本锚
 *   （server:uitestRun FlakeSummary → ENDPOINTS.uitestRun.flakeSummary）
 *   ——直通绑定即所测
 * - 团队链路不依赖真实模型（claim/join/名册/邀请码全离线），先于
 *   runSmokeFlow 执行——fail-fast；审计/成员行经 node:sqlite 只读直查
 *   TIANSHU_DB_URL 库（fire-and-forget 落行用轮询窗等）
 *
 * - 直连链路：spawn tianshu-server（TIANSHU_TOKEN=e2e）→ 扫 stdout 握手行
 *   → 原生 fetch + 手写 SSE 解析按协议直连（/info 协商、/event 订阅、
 *   session/provider 端点）；断言 SSE 首帧 server.connected
 * - 中继链路：起 relay（--port 0 --token）→ tianshu-server 以
 *   TIANSHU_RELAY_URL/TIANSHU_RELAY_TOKEN 起 headless relay 客户端（被控端，
 *   main.ts env 路径）→ 控制侧 ws role=client open 帧（connectionId=被控端
 *   instanceId）配对 → req/res 帧承载请求 + event 帧收流（relay 无 SSE，
 *   server.connected 语义由控制侧 GET /info 承担——RelayTransport 同款契约）；
 *   团队链路成员身份走 req 帧 memberAk 字段（R51/R56——被控端真 relay-client
 *   形状门重建 x-tianshu-member 头，端到端实证 T4 承载）
 * - 不复用 mirror electron/domains/server 的 DirectTransport/RelayTransport：
 *   其依赖 electron/commons 的 Log（顶层 import electron 取 app.isPackaged，
 *   纯 node 下即抛错），本脚本跑在 node——按协议原生实现（wire 口径与
 *   transport 实现一致：Bearer 鉴权、SSE 帧解析、relay 帧配对）
 * - 真实模型（仅 send→流式冒烟需要；T6 起团队鉴权三链路零模型依赖恒跑）：
 *   E2E_MODEL_BASE_URL / E2E_MODEL_API_KEY / E2E_MODEL_MODEL env
 *   全配才用 env；否则回退读 mirror dev 库（~/.tianshu/dev/database/
 *   local.db，只读）第一个启用 provider + 启用 llm 模型；两者皆无 →
 *   模型依赖面跳过（团队链路照常，preflight Ruling 3 收窄语义）
 * - 数据隔离：TIANSHU_DATA_ROOT 指向临时目录（chat 沙箱/回收站等不落真实
 *   数据根，完事递归删除）。注意 Prisma SQLite 库址在 schema 内写死
 *   （prisma/local.db，非 env 可重定向）——DB 落 tianshu-server 仓，脚本以
 *   「会话删除 + provider 按名 upsert」收敛不留增量行
 * - 随机端口：写 dist/config/config.e2e.yml（app.port）+ NODE_ENV=e2e
 *   触发 configuration.ts 的环境 yml 合并加载，完事删除（并发跑会互踩该
 *   文件，冒烟脚本单实例假设）
 *
 * 运行：npm run test:e2e:server（node 原生 strip-types，需 Node ≥ 23.6；
 * 文件名无 .test. 段不进 vitest 常规集）。退出码：断言组有失败，或直连 /
 * 中继任一条链路整体抛错（不进 outcomes 的链路级异常）→ 1，否则 0。
 *
 * - 本机复跑带 UITEST_BROWSER_PATH（指向已缓存的 Chrome for Testing 可
 *   执行文件）：⑥ 用例的直连链在 dev 态解析链下会首用下载浏览器（约
 *   192 MiB），下载耗时与服务端下载超时、轮询窗口（STREAM_TIMEOUT_MS）
 *   同为 120 秒量级，慢网络下必红；指向已缓存的二进制可避开下载。聊天
 *   冒烟的模型来源须 E2E_MODEL_* 全配——回退读 mirror dev 库那条路，
 *   服务端打不开库里的模型密钥（上「真实模型」段的回退档本机不可用）
 * - 两条链的浏览器只访问 127.0.0.1：无头端子进程经 --import 预载
 *   tests/lib/browser-direct-proxy.mjs 直连、不随系统代理解析——系统代理是
 *   取不回来的 PAC 时，Chromium 首个请求要等 PAC 取回超时 30 秒，⑥ 批
 *   runList 必红
 * - 脚本开头会构建 tianshu-server（TIANSHU_E2E_SKIP_BUILD=1 可跳过）——
 *   dist/src 的 mtime 晚于 openapi.json，其后要再跑服务端 jest 须先
 *   node scripts/export-openapi.mjs，否则被 pretest 新鲜度闸（按 mtime
 *   比较 openapi.json 与 dist/src）挡在测试之前
 * - worktree 软链态下 node 从本文件上溯解析 @tianshu/protocol，缺
 *   gitignored 软链 apps/tianshu-desktop/node_modules/@tianshu/protocol →
 *   ../../../../packages/tianshu-protocol 时会解析到主树旧 dist
 *
 * 基建单源：spawnScan / DirectControl / parseSseBlock / 握手解析 /
 * getFreePort / 停进程 / 包装体 call / resolveModel / 断言锚等自
 * e2e-helpers.ts 导入（2026-10-31 五副本归一，血统见其头注释）；本脚本
 * 保留 RelayControl 与 ControlSession 抽象（两链路统一面）。
 */
import { spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import { ENDPOINTS, UITEST_FRAMES_CAPABILITY } from "@tianshu/protocol";
import WebSocket from "ws";
import {
  BOOT_TIMEOUT_MS,
  E2E_CONFIG,
  MIRROR_ROOT,
  SERVER_DIR,
  SERVER_ENTRY,
  createE2eReporter,
  type Envelope,
  type ModelChoice,
  DirectControl,
  type ProtocolEvent,
  type RequestFn,
  type RequestResult,
  getFreePort,
  nextEventIn,
  parseHandshake,
  resolveModel,
  spawnScan,
  stopChild,
} from "./e2e-helpers.ts";

/** 控制端统一面：两链路对冒烟流程无感 */
interface ControlSession {
  request(
    method: "GET" | "POST",
    reqPath: string,
    body?: unknown,
    /** 团队链路成员身份（直连=x-tianshu-member 头 / 中继=req 帧 memberAk） */
    opts?: { memberAk?: string },
  ): Promise<RequestResult>;
  /** 下一协议事件（server.connected/message.chunk/session.*）；流关闭抛错 */
  nextEvent(): Promise<ProtocolEvent>;
  close(): void;
}

const RELAY_ENTRY = path.join(
  SERVER_DIR,
  "dist",
  "src",
  "relay",
  "relay-main.js",
);
/** 无头端子进程的预载参数：子进程里起的测试浏览器直连、不随系统代理解析
 *  （见 tests/lib/browser-direct-proxy.mjs）——relay 子进程与 build 不带。
 *  --import 按 ESM 解析规则取模块，给 file URL（Windows 上裸盘符路径会被
 *  当成 c: 协议拒掉） */
const SERVER_PRELOAD_ARGS = [
  "--import",
  pathToFileURL(
    path.join(
      MIRROR_ROOT,
      "apps",
      "tianshu-desktop",
      "tests",
      "lib",
      "browser-direct-proxy.mjs",
    ),
  ).href,
];
/** 垫片打上补丁时写到 stderr 的生效标记（与 browser-direct-proxy.mjs 里的
 *  MARKER 同文）：无头端握手后 stderr 里没有它 = 预载没跑到或补丁没打上——
 *  当场红，不必等到 ⑥ 的测试浏览器首步超时（与本机 PAC 不可达的症状一样，
 *  在无代理的机器上则永远不红） */
const BROWSER_DIRECT_PROXY_MARKER =
  "[browser-direct-proxy] chromium.launch += --proxy-server=direct://";

const PROVIDER_NAME = "e2e-smoke";
const SEND_PROMPT = "请只回复 pong";
const STREAM_TIMEOUT_MS = 120_000;
const EVENT_TIMEOUT_MS = 15_000;

const reporter = createE2eReporter("e2e");
const { log, pass, call, printSummary } = reporter;

/** 断言失败即抛——函数声明形态保 never 控制流分析（reporter 解构件不保） */
function fail(label: string, detail: string): never {
  return reporter.fail(label, detail);
}

/** 垫片生效信号（见 BROWSER_DIRECT_PROXY_MARKER）：无头端子进程握手后调用 */
function assertBrowserDirectProxyLoaded(
  stderrTail: string,
  label: string,
): void {
  if (!stderrTail.includes(BROWSER_DIRECT_PROXY_MARKER)) {
    fail(
      label,
      "无头端子进程的 stderr 里没有浏览器直连垫片的生效标记——--import 预载没跑到或补丁没打上（tests/lib/browser-direct-proxy.mjs）",
    );
  }
}

/** 中继控制端：ws role=client + req/res 帧配对 + event 帧外推 */
class RelayControl implements ControlSession {
  private readonly ws: WebSocket;
  private readonly pending = new Map<
    number,
    {
      resolve: (result: RequestResult) => void;
      reject: (error: Error) => void;
    }
  >();
  private readonly queue: ProtocolEvent[] = [];
  private wake: (() => void) | null = null;
  private nextId = 1;
  private closed = false;
  private readonly opened: Promise<void>;

  constructor(relayUrl: string, relayToken: string, connectionId: string) {
    // 安全批 I/J：凭证出 query（query 双轨兼容窗已闭）——首帧 auth（token+
    // role）→ open（配对），顺序即协议（RelayTransport onWsOpen 同款；
    // URL 只承载路径，role 语义在 auth 帧）
    this.ws = new WebSocket(relayUrl);
    this.ws.on("message", (raw) => this.onFrame(String(raw)));
    this.opened = new Promise<void>((resolve, reject) => {
      this.ws.once("open", () => {
        this.ws.send(
          JSON.stringify({ kind: "auth", token: relayToken, role: "client" }),
        );
        this.ws.send(JSON.stringify({ kind: "open", connectionId }));
        resolve();
      });
      this.ws.once("error", (e) => reject(e));
    });
    this.ws.on("error", () => {
      /* close 收口：pending 拒绝在 close 帧/close() 处理 */
    });
  }

  async request(
    method: "GET" | "POST",
    reqPath: string,
    body?: unknown,
    opts?: { memberAk?: string },
  ): Promise<RequestResult> {
    await this.opened;
    if (this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("relay ws 未就绪/已关闭");
    }
    const id = this.nextId;
    this.nextId += 1;
    return new Promise<RequestResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.ws.send(
          JSON.stringify({
            kind: "req",
            id,
            method,
            path: reqPath,
            body: body ?? null,
            // R51：req 帧 memberAk 字段——被控端 relay-client 经形状门
            // 重建 x-tianshu-member 头（R56），缺失/畸形不设头=未注册
            ...(opts?.memberAk ? { memberAk: opts.memberAk } : {}),
          }),
        );
      } catch (e) {
        this.pending.delete(id);
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }

  async nextEvent(): Promise<ProtocolEvent> {
    for (;;) {
      if (this.queue.length) return this.queue.shift() as ProtocolEvent;
      if (this.closed) throw new Error("relay 控制端已关闭");
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
      this.wake = null;
    }
  }

  close(): void {
    this.closed = true;
    this.wake?.();
    this.rejectPending(new Error("relay 控制端已关闭"));
    this.ws.close(1000, "e2e-done");
  }

  private rejectPending(error: Error): void {
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
  }

  private onFrame(raw: string): void {
    let frame: {
      kind?: string;
      id?: number;
      status?: number;
      body?: unknown;
      type?: string;
      payload?: Record<string, unknown>;
      reason?: string;
    };
    try {
      frame = JSON.parse(raw);
    } catch {
      return;
    }
    if (frame.kind === "res" && typeof frame.id === "number") {
      this.pending.get(frame.id)?.resolve({
        status: frame.status ?? 0,
        body: (frame.body ?? null) as Envelope | string | null,
      });
      this.pending.delete(frame.id);
      return;
    }
    if (frame.kind === "event" && typeof frame.type === "string") {
      this.queue.push({ type: frame.type, payload: frame.payload ?? {} });
      this.wake?.();
      return;
    }
    if (frame.kind === "close") {
      this.rejectPending(new Error(`relay close 帧：${frame.reason ?? "?"}`));
    }
  }
}

// —— 冒烟主流程（两链路共用断言）——

interface ProviderBundle {
  providers?: Array<{
    id: number;
    name: string;
  }>;
  models?: Array<{
    id: number;
    providerId: number;
    modelId: string;
  }>;
}

/** provider 幂等落位：按名 upsert（重复运行不留增量行），返回模型行 id */
async function ensureProviderModel(
  control: ControlSession,
  model: ModelChoice,
): Promise<number> {
  const label = "provider 幂等落位";
  const first = (await call(
    control.request.bind(control),
    label,
    "provider/query",
  )) as ProviderBundle;
  const existing = first.providers?.find((p) => p.name === PROVIDER_NAME);
  if (!existing) {
    await call(control.request.bind(control), label, "provider/save", {
      providers: [
        {
          name: PROVIDER_NAME,
          type: "openai-compatible",
          baseUrl: model.baseUrl,
          apiKey: model.apiKey,
          enabled: true,
        },
      ],
    });
  }
  const second = (await call(
    control.request.bind(control),
    label,
    "provider/query",
  )) as ProviderBundle;
  const provider = second.providers?.find((p) => p.name === PROVIDER_NAME);
  if (!provider) fail(label, "upsert 后未回读到 provider 行");
  const modelRow = second.models?.find(
    (m) => m.providerId === provider.id && m.modelId === model.modelId,
  );
  const saved = (await call(
    control.request.bind(control),
    label,
    "provider/save",
    {
      models: [
        {
          ...(modelRow ? { id: modelRow.id } : {}),
          providerId: provider.id,
          modelId: model.modelId,
          name: "e2e-smoke-model",
          type: "llm",
          enabled: true,
        },
      ],
    },
  )) as ProviderBundle;
  const finalRow = saved.models?.find(
    (m) => m.providerId === provider.id && m.modelId === model.modelId,
  );
  if (!finalRow) fail(label, "保存后未回读到模型行");
  return finalRow.id;
}

// —— 团队鉴权三链路（一线团队鉴权批 T6） ——

/** AK/邀请码明文形态（team-member.service 签发算法同形：tsm-/tsi- + 32 字节 hex） */
const MEMBER_AK_RE = /^tsm-[0-9a-f]{64}$/;
const INVITE_CODE_RE = /^tsi-[0-9a-f]{64}$/;

/** 形状合法但库中无主的 AK（R56 形状门放行、resolveByAk 落空——401
 *  reason=invalid 审计归因面用；三链路 ③） */
const UNKNOWN_AK = `tsm-${"a".repeat(64)}`;

/** fire-and-forget 审计落行轮询窗（响应先回、行后到） */
const AUDIT_POLL_MS = 5_000;

/** 审计/成员行只读直查（dataRoot/database/local.db——server 由
 *  TIANSHU_DB_URL env 派生同一落点；node:sqlite 与 resolveModel 同源依赖）。
 *  行未落/库被写锁短促占用 → 200ms 重试至超窗 fail。 */
async function waitForRow(
  label: string,
  dbPath: string,
  sql: string,
  params: (string | number)[],
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + AUDIT_POLL_MS;
  let lastError = "";
  for (;;) {
    try {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      try {
        const row = db.prepare(sql).get(...params) as
          Record<string, unknown> | undefined;
        if (row) return row;
      } finally {
        db.close();
      }
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
    if (Date.now() >= deadline) {
      fail(
        label,
        `${AUDIT_POLL_MS}ms 内未等到行（sql=${sql} params=${JSON.stringify(params)}）${lastError ? `；末次查询错：${lastError}` : ""}`,
      );
    }
    await delay(200);
  }
}

/** vault 审计行集聚合读（⑤ R81 钉测）：按 credentialId 锚全量取行，行集
 *  恰期望动作多重集才放行（服务层 upload/delete 的审计 await 落行后响应、
 *  vaultPull 由控制器 get 端点 await 补记——轮询窗只兜库写锁短促占用，
 *  waitForRow 单行版同源）。返回行集供明文泄漏断言。 */
async function waitForVaultAuditRows(
  label: string,
  dbPath: string,
  credentialId: string,
  expectedActions: string[],
): Promise<Array<{ action: string; detail: unknown }>> {
  const deadline = Date.now() + AUDIT_POLL_MS;
  let lastRows: Array<{ action: string; detail: unknown }> = [];
  for (;;) {
    try {
      const db = new DatabaseSync(dbPath, { readOnly: true });
      try {
        const rows = db
          .prepare(
            "SELECT action, detail FROM MemberActionLog WHERE detail LIKE ? ORDER BY createdAt",
          )
          .all(`%credentialId=${credentialId}%`) as Array<{
          action: string;
          detail: unknown;
        }>;
        const got = rows
          .map((r) => r.action)
          .sort()
          .join(",");
        const expected = [...expectedActions].sort().join(",");
        if (got === expected) return rows;
        lastRows = rows;
      } finally {
        db.close();
      }
    } catch {
      /* 库写锁短促占用——轮询窗重试 */
    }
    if (Date.now() >= deadline) {
      fail(
        label,
        `期望审计行集 [${[...expectedActions].sort().join(",")}] 实为 ${JSON.stringify(lastRows)}`,
      );
    }
    await delay(200);
  }
}

/** 请求日志面钉测（⑤ R81）：winston DailyRotateFile 落 SERVER_DIR/logs
 *  （config.yml log.dir 相对 cwd=SERVER_DIR；文件名 tianshu-server-info/
 *  error.log.<date>，zippedArchive 旧日 .gz 不读）。先等 vault 请求锚行落盘
 *  （GET url 携 id + 掩码体 `"plaintext":"***"`——证明本链路请求/响应日志行
 *  已 flush），再全量拼接断言 blob 明文标记全文不出现。 */
async function waitForLogPin(
  label: string,
  credentialId: string,
  marker: string,
): Promise<number> {
  const logsDir = path.join(SERVER_DIR, "logs");
  const readLogs = (): string => {
    if (!fs.existsSync(logsDir)) return "";
    return fs
      .readdirSync(logsDir)
      .filter(
        (f) =>
          /^tianshu-server-(info|error)\.log/.test(f) && !f.endsWith(".gz"),
      )
      .map((f) => fs.readFileSync(path.join(logsDir, f), "utf8"))
      .join("\n");
  };
  const deadline = Date.now() + AUDIT_POLL_MS;
  let content: string;
  for (;;) {
    content = readLogs();
    if (
      content.includes(`vault/get?id=${credentialId}`) &&
      content.includes('"plaintext":"***"')
    ) {
      break;
    }
    if (Date.now() >= deadline) {
      fail(
        label,
        `${AUDIT_POLL_MS}ms 内请求日志未出现 vault 锚（url=vault/get?id=${credentialId} + 掩码体）——flush 未达或落点漂移`,
      );
    }
    await delay(200);
  }
  if (content.includes(marker)) {
    fail(
      label,
      `请求日志出现 blob 明文标记（R81 失守）：…${content.slice(
        Math.max(0, content.indexOf(marker) - 80),
        content.indexOf(marker) + 80,
      )}…`,
    );
  }
  return content.length;
}

/** 乐观锁败者 409 断言（R63/R71 wire 契约）：TeamStatusFilter 直出真实
 *  状态码 + body 恰三键 {success:false, version, lastModifiedBy}——update
 *  败者与 rollback 竞态败者共用（version=现值、lastModifiedBy=最近修改人
 *  displayName）。中继链路经 relay-client res 帧转发，形状逐键一致。 */
function assertConflict409(
  res: RequestResult,
  label: string,
  expected: { version: number; lastModifiedBy: string },
): void {
  const body = res.body as {
    success?: boolean;
    version?: number;
    lastModifiedBy?: string;
  } | null;
  const keys = body && typeof body === "object" ? Object.keys(body) : [];
  if (
    res.status !== 409 ||
    body === null ||
    typeof body !== "object" ||
    body.success !== false ||
    body.version !== expected.version ||
    body.lastModifiedBy !== expected.lastModifiedBy ||
    keys.sort().join(",") !== "lastModifiedBy,success,version"
  ) {
    fail(
      label,
      `期望 HTTP 409 恰三键 {success:false,version:${expected.version},lastModifiedBy:${expected.lastModifiedBy}}，实为 HTTP ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`,
    );
  }
}

/** case-library/get 详情全量（含 stepsJson；lastModifiedAt/editing.since/
 *  credential.lastRefreshedAt JSON 序列化为 ISO 字符串；credential 为四期
 *  四线凭据元数据块——R83 对齐链 wire 数据源） */
interface CentralCaseDetail {
  id: string;
  name: string;
  baseUrl: string;
  description: string | null;
  tagsJson: string | null;
  version: number;
  stepsJson: string;
  createdBy: string;
  lastModifiedBy: string;
  lastModifiedAt: string;
  editing: { displayName: string; since: string } | null;
  credential: {
    ref: string;
    version: number;
    lastRefreshedAt: string;
  } | null;
}

/** uitest-run/run-list 行（RunSummary wire 面——startedAt/finishedAt JSON
 *  序列化为 ISO 字符串；automationRunId 仅 schedule 批成员有值） */
interface UitestRunWire {
  id: string;
  centralCaseId: string;
  triggerType: "schedule" | "manual";
  status: "running" | "passed" | "failed" | "error";
  stepTotal: number;
  stepPassed: number;
  stepFailed: number;
  triggeredBy: string;
  automationRunId: number | null;
  startedAt: string;
  finishedAt: string | null;
  errorText: string | null;
}

/** uitest-run/run-get 详情（摘要 + 执行时步骤快照 + 步骤结果行升序） */
interface UitestRunDetailWire extends UitestRunWire {
  stepsSnapshotJson: string;
  steps: Array<{
    stepIndex: number;
    stepTitle: string;
    status: string;
    screenshotRelPath: string | null;
    diffImageRelPath: string | null;
  }>;
}

/** uitest-run/schedule-list 行（ScheduleView wire 面——lastRunAt/nextRunAt
 *  ISO 字符串；mine=行归属自证，createdBy=displayName） */
interface UitestScheduleWire {
  taskId: number;
  name: string;
  scheduleText: string;
  centralCaseIds: string[];
  enabled: boolean;
  status: string;
  statusNote: string | null;
  createdBy: string;
  mine: boolean;
}

/** uitestRun.finished 事件帧载荷（@tianshu/protocol UitestRunFinishedPayload
 *  wire 面——四期五线 T2 契约：无日期字段，audienceMemberIds 为 server 侧
 *  按受众并集+打扰规则筛好的成员 id 集） */
interface UitestRunFinishedWire {
  runId: string;
  centralCaseId: string;
  caseName: string;
  status: "passed" | "failed" | "error";
  stepTotal: number;
  stepPassed: number;
  stepFailed: number;
  triggerType: "manual" | "schedule";
  triggeredByMemberId: string;
  /** schedule 触发时=回归调度（automationTask.id）；manual 不携带 */
  scheduleTaskId?: number;
  audienceMemberIds: string[];
}

/** 团队鉴权三链路（直连/中继两链路共用断言面——中继链路的成员身份走
 *  req 帧 memberAk 字段，被控端真 relay-client 形状门重建第二头）：
 *
 *  ① AK 握手：claim-owner → 持 AK 调 team 面 → memberContext 生效
 *  ② 邀请码自助加入：owner invites → 第二成员 join 得 AK → member 调
 *     写径（invites）→ 403 + forbidden 审计行
 *  ③ 无 AK 既有面回归：未认领/已认领 info 状态机探活 + 无 AK/未知 AK
 *     团队面 401 + authFail 审计行（reason=missing/invalid 各一行）；来源
 *     端标记分腿断言（R49：直连腿记 ip= 禁 via=relay / 中继腿记 via=relay
 *     禁 ip=——inject 恒附 x-tianshu-via，被控端视角 IP 无区分度）；
 *     既有 send→流式→abort 全链路不带第二头照常由其后 runSmokeFlow 原样即证
 *  ④ 中心用例库全链（uitest 四期二线批 T6）：成员 A（②的 e2e-member）
 *     发布（载荷恰五字段）→ 成员 B（新邀请入队）get（=pull 源）→ 并发
 *     update 双写（同 expectedVersion）恰一胜 409 → rollback（旧
 *     expectedVersion 409 / 正确 expectedVersion 成功）→ 软租约占用者
 *     可见 → 删除后 get 404
 *  ⑤ 团队凭据 vault 全链（uitest 四期四线批 T5）：A 上传 v1 → 发布携带
 *     credentialRef → B get 凭据块在 → B vault/get 解封回读 → A 追版 v2
 *     → B get version 前进 → A 软删 → B get 凭据块仍在 + B vault/get 404
 *     → 审计行集/请求日志无 plaintext（R81 钉测）；capabilities 含 teamVault
 *  ⑥ server 执行全链（uitest 四期三线批 T6）：成员 A 建中心用例（真
 *     HTTP 目标步骤）→ scheduleCreate → scheduleRunNow → 轮询 runList 至
 *     终态 passed（真浏览器跑真 HTTP 目标）→ runGet 步骤齐 → runArtifact
 *     图像可读 → caseRun 单跑 → runList 新行；未持有用例 scheduleRunNow
 *     → 批 error（全缺硬停 + uitestHardStop 审计）；⑥-b：带 frames 的
 *     中心用例经 server 执行（PA 批 2）
 *  ⑦ 通知关注全链（uitest 四期五线批 T4，R109 两典型路径）：成员 C 入队
 *     → 路径一：B 建必败用例+调度 → A followToggle(schedule) → B RunNow
 *     → 批 failed → capture 帧 audience 恰 {创建者∪A}；路径二：B
 *     followToggle(case) → C caseRun 同用例 failed → 帧 audience 恰
 *     {触发者∪关注者}；正向腿：A caseRun passed 用例 → audience 恰
 *     [触发者]（R102 passed 静默正向）
 *  ⑧ flake 聚合全链（工程版批 6 EN15 Task 7）：A 建抖动源（换版页双跑
 *     failed→passed）+ 零 run 用例（retryCount=2）→ flake-summary 聚合
 *     行（flaky/计数/flakeRate/retryCount）+ 零值行 + 未知 id 剔除；
 *     直通通道桌面侧断言（ENDPOINTS 单源常量 + console ipc 注册面文本锚）
 *  返回值：① claim-owner 得到的 owner 成员 AK（仅此回显一次）——收尾的
 *  hook 审阅端点是 owner 专属团队面（裁定 R76 / R113），后续链路要用
 */
async function runTeamChains(
  label: string,
  control: ControlSession,
  dbPath: string,
  /** R49 来源标记分腿口径：直连 false（审计记 ip=）/ 中继 true（via=relay） */
  viaRelay: boolean,
  /** ⑦ 事件帧捕获专用连接（直连=第二 SSE / 中继=第二 client ws——server
   *  侧 res/event 广播同帧至全部已配对 client，registry.forwardToClients）：
   *  其 server.connected 与无关帧随排空丢弃，不扰主控制连接队列——
   *  runSmokeFlow 直连「SSE 首帧 server.connected」断言不受影响 */
  capture: ControlSession,
): Promise<string> {
  // R49 分腿断言锚：审计 detail 的来源端记法必须与链路一致——直连腿 ip=
  // 且禁 via=relay；中继腿 via=relay 且禁 ip=（否则等于用 E2E 把 spec
  // 偏差钉成契约——T6 评审 Important 教训）
  const mark = viaRelay ? "via=relay" : "ip=";
  const notMark = viaRelay ? "ip=" : "via=relay";
  /** 携成员 AK 的请求闭包（call 包装体消费——RequestFn 同构） */
  const asMember =
    (ak: string) =>
    (
      method: "GET" | "POST",
      reqPath: string,
      body?: unknown,
    ): Promise<RequestResult> =>
      control.request(method, reqPath, body, { memberAk: ak });

  if (!fs.existsSync(dbPath)) {
    fail(`${label} 团队 DB`, `库文件不在 ${dbPath}（首启建库未落？）`);
  }

  // —— ③ 前置态：未认领 info（claimed:false 恒无 role——claim 窗口开） ——
  const info0 = await control.request("GET", "team/info");
  const info0Envelope = info0.body as Envelope;
  const info0Data = info0Envelope.data as
    { claimed?: boolean; role?: string } | undefined;
  if (
    info0.status !== 200 ||
    info0Envelope.success !== true ||
    info0Data?.claimed !== false ||
    "role" in (info0Data ?? {})
  ) {
    fail(
      `${label} ③ team/info 未认领态`,
      `期望 200 {claimed:false} 无 role，实为 HTTP ${info0.status} ${JSON.stringify(info0.body).slice(0, 200)}`,
    );
  }
  pass(
    `${label} ③ team/info 未认领态`,
    "claimed:false 无 role（claim 窗口开）",
  );

  // —— ① AK 握手：claim-owner（一次性窗口，AK 仅此回显） ——
  const owner = (await call(
    control.request.bind(control),
    `${label} ① claim-owner`,
    "team/claim-owner",
    { displayName: "e2e-owner" },
  )) as { memberId: string; ak: string };
  if (!owner.memberId || !MEMBER_AK_RE.test(owner.ak ?? "")) {
    fail(
      `${label} ① claim-owner`,
      `AK 形态异常（期望 tsm-+64hex 仅此回显）：${JSON.stringify(owner).slice(0, 200)}`,
    );
  }
  // 持 owner AK 调团队面：members 名册可读 + 字段白名单（无 akHash 透出，
  // R45 泄漏面）+ info 回显 role=owner（memberContext 生效）
  const ownerRequest = asMember(owner.ak);
  const roster = (await call(
    ownerRequest,
    `${label} ① owner 调 team/members`,
    "team/members",
    undefined,
    "GET",
  )) as Array<{ displayName: string; role: string; status: string }>;
  if (
    !Array.isArray(roster) ||
    roster.length !== 1 ||
    roster[0]?.displayName !== "e2e-owner" ||
    roster[0]?.role !== "owner" ||
    roster[0]?.status !== "active" ||
    roster.some((m) => "akHash" in m)
  ) {
    fail(
      `${label} ① owner 调 team/members`,
      `期望恰 1 行 e2e-owner/owner/active 且无 akHash 字段，实为 ${JSON.stringify(roster).slice(0, 200)}`,
    );
  }
  const ownerInfo = await ownerRequest("GET", "team/info");
  const ownerInfoEnvelope = ownerInfo.body as Envelope;
  const ownerInfoData = ownerInfoEnvelope.data as
    { claimed?: boolean; role?: string } | undefined;
  if (
    ownerInfo.status !== 200 ||
    ownerInfoData?.claimed !== true ||
    ownerInfoData?.role !== "owner"
  ) {
    fail(
      `${label} ① owner 调 team/info`,
      `期望 {claimed:true,role:'owner'}，实为 HTTP ${ownerInfo.status} ${JSON.stringify(ownerInfo.body).slice(0, 200)}`,
    );
  }
  // claimOwner 审计同事务落行（service 层承诺——行在 claim 响应前已提交）
  const claimLog = await waitForRow(
    `${label} ① claimOwner 审计行`,
    dbPath,
    "SELECT memberId, action FROM MemberActionLog WHERE action = 'claimOwner'",
    [],
  );
  pass(
    `${label} ① AK 握手（claim-owner→memberContext 生效）`,
    `memberId=${owner.memberId.slice(0, 8)}…；名册 1 行无 akHash；info role=owner；审计 action=${claimLog.action}`,
  );

  // —— ② 邀请码自助加入 ——
  const invite = (await call(
    ownerRequest,
    `${label} ② owner 签发邀请码`,
    "team/invites",
    { maxUses: 1, ttlHours: 1 },
  )) as { inviteId: string; inviteCode: string };
  if (!invite.inviteId || !INVITE_CODE_RE.test(invite.inviteCode ?? "")) {
    fail(
      `${label} ② owner 签发邀请码`,
      `邀请码形态异常：${JSON.stringify(invite).slice(0, 200)}`,
    );
  }
  const member = (await call(
    control.request.bind(control),
    `${label} ② member join`,
    "team/join",
    { inviteCode: invite.inviteCode, displayName: "e2e-member" },
  )) as { memberId: string; ak: string };
  if (!member.memberId || !MEMBER_AK_RE.test(member.ak ?? "")) {
    fail(
      `${label} ② member join`,
      `join 出 AK 形态异常：${JSON.stringify(member).slice(0, 200)}`,
    );
  }
  const memberRequest = asMember(member.ak);
  const roster2 = (await call(
    memberRequest,
    `${label} ② member 调 team/members`,
    "team/members",
    undefined,
    "GET",
  )) as Array<{ displayName: string; role: string }>;
  if (
    !Array.isArray(roster2) ||
    roster2.length !== 2 ||
    !roster2.some((m) => m.role === "owner" && m.displayName === "e2e-owner") ||
    !roster2.some((m) => m.role === "member" && m.displayName === "e2e-member")
  ) {
    fail(
      `${label} ② member 调 team/members`,
      `期望 2 行（owner+member），实为 ${JSON.stringify(roster2).slice(0, 200)}`,
    );
  }
  const memberInfo = await memberRequest("GET", "team/info");
  const memberInfoData = (memberInfo.body as Envelope).data as
    { claimed?: boolean; role?: string } | undefined;
  if (memberInfoData?.claimed !== true || memberInfoData?.role !== "member") {
    fail(
      `${label} ② member 调 team/info`,
      `期望 {claimed:true,role:'member'}，实为 ${JSON.stringify(memberInfo.body).slice(0, 200)}`,
    );
  }
  // member 调写径（owner-only 通道）→ 403 直出（TeamStatusFilter 真状态
  // 码）+ forbidden 审计行（守卫 fire-and-forget 落行——轮询窗等）
  const forbidden = await memberRequest("POST", "team/invites", {
    maxUses: 1,
  });
  const forbiddenEnvelope = forbidden.body as Envelope;
  if (
    forbidden.status !== 403 ||
    forbiddenEnvelope?.success !== false ||
    forbiddenEnvelope?.code !== "4030"
  ) {
    fail(
      `${label} ② member 调写径`,
      `期望 HTTP 403 + code 4030（TeamStatusFilter 直出），实为 HTTP ${forbidden.status} ${JSON.stringify(forbidden.body).slice(0, 200)}`,
    );
  }
  const forbiddenLog = await waitForRow(
    `${label} ② forbidden 审计行`,
    dbPath,
    "SELECT detail FROM MemberActionLog WHERE action = 'forbidden' AND memberId = ?",
    [member.memberId],
  );
  if (
    !String(forbiddenLog.detail ?? "").includes("required=owner") ||
    !String(forbiddenLog.detail ?? "").includes(mark) ||
    String(forbiddenLog.detail ?? "").includes(notMark)
  ) {
    fail(
      `${label} ② forbidden 审计行`,
      `detail 缺 required=owner 或来源标记分腿不符（期望 ${mark} 禁 ${notMark}）：${JSON.stringify(forbiddenLog)}`,
    );
  }
  // 活动流（R60 全员可读）：动态流白名单六动作在流、鉴权失败类不入流
  //（I2①——forbidden 刚产生，仍未进流即白名单排除断言的活证）
  const activity = (await call(
    memberRequest,
    `${label} ② 团队活动流`,
    "team/activity",
    undefined,
    "GET",
  )) as Array<{ action: string }>;
  const actions = Array.isArray(activity) ? activity.map((a) => a.action) : [];
  if (
    !actions.includes("claimOwner") ||
    !actions.includes("join") ||
    !actions.includes("inviteCreate") ||
    actions.includes("forbidden") ||
    actions.includes("authFail")
  ) {
    fail(
      `${label} ② 团队活动流`,
      `期望含 claimOwner/join/inviteCreate 且不含 forbidden/authFail，实为 ${JSON.stringify(actions)}`,
    );
  }
  pass(
    `${label} ② 邀请码自助加入（join→AK→写径 403+审计）`,
    `inviteId=${invite.inviteId.slice(0, 8)}…；member ${member.memberId.slice(0, 8)}… 调 invites → 403/4030；forbidden 审计锚 memberId；活动流白名单排除 forbidden/authFail`,
  );

  // —— ③ 无 AK 既有面回归 ——
  const noAk = await control.request("GET", "team/members");
  const noAkEnvelope = noAk.body as Envelope;
  if (
    noAk.status !== 401 ||
    noAkEnvelope?.success !== false ||
    noAkEnvelope?.code !== "4010"
  ) {
    fail(
      `${label} ③ 无 AK 调团队面`,
      `期望 HTTP 401 + code 4010，实为 HTTP ${noAk.status} ${JSON.stringify(noAk.body).slice(0, 200)}`,
    );
  }
  const missingLog = await waitForRow(
    `${label} ③ authFail(missing) 审计行`,
    dbPath,
    "SELECT detail FROM MemberActionLog WHERE action = 'authFail' AND detail LIKE '%reason=missing%'",
    [],
  );
  if (
    !String(missingLog.detail ?? "").includes(mark) ||
    String(missingLog.detail ?? "").includes(notMark)
  ) {
    fail(
      `${label} ③ authFail(missing) 审计行`,
      `来源标记分腿不符（期望 ${mark} 禁 ${notMark}）：${JSON.stringify(missingLog)}`,
    );
  }
  // 形状合法未知 AK（R56 形状门放行、resolveByAk 落空）→ 401 reason=invalid
  const badAk = await control.request("GET", "team/members", undefined, {
    memberAk: UNKNOWN_AK,
  });
  if (badAk.status !== 401) {
    fail(
      `${label} ③ 未知 AK 调团队面`,
      `期望 HTTP 401，实为 HTTP ${badAk.status} ${JSON.stringify(badAk.body).slice(0, 120)}`,
    );
  }
  const invalidLog = await waitForRow(
    `${label} ③ authFail(invalid) 审计行`,
    dbPath,
    "SELECT detail FROM MemberActionLog WHERE action = 'authFail' AND detail LIKE '%reason=invalid%' AND detail LIKE '%ak=%'",
    [],
  );
  // R45 取证面：detail 只落 AK 摘要前 16 位——与本请求 AK 的摘要前缀对表
  const invalidAkPrefix = createHash("sha256")
    .update(UNKNOWN_AK, "utf8")
    .digest("hex")
    .slice(0, 16);
  if (
    !String(invalidLog.detail ?? "").includes(`ak=${invalidAkPrefix}`) ||
    !String(invalidLog.detail ?? "").includes(mark) ||
    String(invalidLog.detail ?? "").includes(notMark)
  ) {
    fail(
      `${label} ③ authFail(invalid) 审计行`,
      `detail 缺本 AK 摘要锚 ak=${invalidAkPrefix} 或来源标记分腿不符（期望 ${mark} 禁 ${notMark}）：${JSON.stringify(invalidLog)}`,
    );
  }
  // 已认领 + 无 AK → join 提示态（claimed:true 无 role——状态机三态之一）
  const infoNoAk = await control.request("GET", "team/info");
  const infoNoAkData = (infoNoAk.body as Envelope).data as
    { claimed?: boolean; role?: string } | undefined;
  if (infoNoAkData?.claimed !== true || "role" in (infoNoAkData ?? {})) {
    fail(
      `${label} ③ team/info 提示态`,
      `期望 {claimed:true} 无 role（join 提示态），实为 ${JSON.stringify(infoNoAk.body).slice(0, 200)}`,
    );
  }
  pass(
    `${label} ③ 无 AK 既有面回归（团队面负面 + 审计）`,
    `无 AK → 401/4010 + authFail(reason=missing, ${mark} 锚)；未知 AK → 401 + authFail(reason=invalid, ak 摘要锚+${mark})；info 提示态 {claimed:true} 无 role；既有链路不带第二头照常（其后 runSmokeFlow 原样）`,
  );

  // —— ④ 中心用例库全链（uitest 四期二线批 T6）：复用 ①② 成员装配（owner
  //    + 成员 A=e2e-member），owner 再签一张邀请码让成员 B（e2e-member-b）
  //    入队——发布（载荷恰五字段）→ 拉取（get 全量回读）→ 并发双写恰一胜
  //    409 → 回滚（旧 expectedVersion 409 / 正确成功）→ 软租约占用者可见
  //    → 删除后 get 404；成员身份同 ①② 口径（头/req 帧 memberAk）

  // 成员 B 入队（照 ② 邀请码自助加入先例）
  const inviteB = (await call(
    ownerRequest,
    `${label} ④ owner 签第二张邀请码`,
    "team/invites",
    { maxUses: 1, ttlHours: 1 },
  )) as { inviteId: string; inviteCode: string };
  if (!inviteB.inviteId || !INVITE_CODE_RE.test(inviteB.inviteCode ?? "")) {
    fail(
      `${label} ④ owner 签第二张邀请码`,
      `邀请码形态异常：${JSON.stringify(inviteB).slice(0, 200)}`,
    );
  }
  const memberB = (await call(
    control.request.bind(control),
    `${label} ④ 成员 B join`,
    "team/join",
    { inviteCode: inviteB.inviteCode, displayName: "e2e-member-b" },
  )) as { memberId: string; ak: string };
  if (!memberB.memberId || !MEMBER_AK_RE.test(memberB.ak ?? "")) {
    fail(
      `${label} ④ 成员 B join`,
      `join 出 AK 形态异常：${JSON.stringify(memberB).slice(0, 200)}`,
    );
  }
  const memberBRequest = asMember(memberB.ak);

  // 成员 A 发布（R61/R73：载荷恰五字段——credentialId/storageStateRelPath
  // 等登录态字段永不外发，与桌面编排层收窄口径同源）
  const caseName = "e2e-中心用例";
  const stepsV1 = JSON.stringify([
    { type: "goto", url: "https://e2e.example.com/login" },
  ]);
  const published = (await call(
    memberRequest,
    `${label} ④ 成员 A 发布`,
    "case-library/publish",
    {
      name: caseName,
      baseUrl: "https://e2e.example.com",
      description: "e2e 描述",
      stepsJson: stepsV1,
      tagsJson: JSON.stringify(["e2e"]),
    },
  )) as { id: string; version: number };
  if (!published?.id || published.version !== 1) {
    fail(
      `${label} ④ 成员 A 发布`,
      `期望 {id,version:1}，实为 ${JSON.stringify(published).slice(0, 200)}`,
    );
  }
  const caseId = published.id;
  // get 全量闭包（B 拉取/回滚还原/租约可见/释放回读四用共用）
  const pullDetail = (by: RequestFn, tag: string): Promise<CentralCaseDetail> =>
    call(
      by,
      `${label} ④ ${tag}`,
      `case-library/get?id=${encodeURIComponent(caseId)}`,
      undefined,
      "GET",
    ) as Promise<CentralCaseDetail>;
  // casePublish 审计行（service await 落行，轮询窗兜库写锁竞争）
  await waitForRow(
    `${label} ④ casePublish 审计行`,
    dbPath,
    "SELECT detail FROM MemberActionLog WHERE action = 'casePublish' AND detail LIKE ?",
    [`%caseId=${caseId}%`],
  );

  // 成员 B get（=pull 源）：全量回读（含 stepsJson）+ 归属人/无租约
  const pulled = await pullDetail(memberBRequest, "成员 B 拉取");
  if (
    pulled.id !== caseId ||
    pulled.version !== 1 ||
    pulled.name !== caseName ||
    pulled.baseUrl !== "https://e2e.example.com" ||
    pulled.description !== "e2e 描述" ||
    pulled.tagsJson !== JSON.stringify(["e2e"]) ||
    pulled.stepsJson !== stepsV1 ||
    pulled.createdBy !== "e2e-member" ||
    pulled.lastModifiedBy !== "e2e-member" ||
    pulled.editing !== null
  ) {
    fail(
      `${label} ④ 成员 B 拉取`,
      `全量回读不符：${JSON.stringify(pulled).slice(0, 300)}`,
    );
  }
  // casePull 审计行（controller get 端点 await 补记，detail 携 caseId）
  await waitForRow(
    `${label} ④ casePull 审计行`,
    dbPath,
    "SELECT detail FROM MemberActionLog WHERE action = 'casePull' AND detail LIKE ?",
    [`%caseId=${caseId}%`],
  );
  pass(
    `${label} ④ 发布与拉取`,
    `A publish 载荷恰五字段 → caseId=${caseId.slice(0, 8)}… v1；B get 全量回读（含 stepsJson/createdBy=e2e-member/editing=null）+casePublish/casePull 审计行`,
  );

  // 并发双写恰一胜（乐观锁 R63/R71）：同 expectedVersion=1 竞写——胜者升
  // v2，败者 409 恰三键 {success:false,version:2,lastModifiedBy:胜者}
  const [resA, resB] = await Promise.all([
    memberRequest("POST", "case-library/update", {
      id: caseId,
      expectedVersion: 1,
      patch: {
        name: "e2e-中心用例·A改",
        stepsJson: JSON.stringify([
          { type: "goto", url: "https://a.example.com" },
        ]),
      },
    }),
    memberBRequest("POST", "case-library/update", {
      id: caseId,
      expectedVersion: 1,
      patch: {
        name: "e2e-中心用例·B改",
        stepsJson: JSON.stringify([
          { type: "goto", url: "https://b.example.com" },
        ]),
      },
    }),
  ]);
  const racers = [
    { displayName: "e2e-member", res: resA },
    { displayName: "e2e-member-b", res: resB },
  ];
  const winners = racers.filter((r) => r.res.status === 200);
  if (winners.length !== 1) {
    fail(
      `${label} ④ 并发双写`,
      `期望恰一胜（HTTP 200 恰一份），实为 A=${resA.status} B=${resB.status} bodies=${JSON.stringify([resA.body, resB.body]).slice(0, 300)}`,
    );
  }
  const winner = winners[0];
  const loser = racers.find((r) => r !== winner) as {
    displayName: string;
    res: RequestResult;
  };
  const winnerBody = winner.res.body as Envelope;
  const winnerData = winnerBody.data as { version: number } | undefined;
  if (winnerBody?.success !== true || winnerData?.version !== 2) {
    fail(
      `${label} ④ 并发双写`,
      `胜者期望 success:true+version:2，实为 ${JSON.stringify(winner.res.body).slice(0, 200)}`,
    );
  }
  assertConflict409(loser.res, `${label} ④ 并发双写 409`, {
    version: 2,
    lastModifiedBy: winner.displayName,
  });
  pass(
    `${label} ④ 并发双写恰一胜`,
    `同 expectedVersion=1 双写：胜者=${winner.displayName} 升 v2；败者 ${loser.displayName} 409 恰三键归因`,
  );

  // 回滚（R66/R71）：旧 expectedVersion 竞态败者 409 / 正确 expectedVersion
  // 成功——目标 v1 快照为新 v3 追加（历史只增，name/stepsJson 还原）
  const staleRollback = await memberRequest("POST", "case-library/rollback", {
    caseId,
    targetVersion: 1,
    expectedVersion: 1,
  });
  assertConflict409(staleRollback, `${label} ④ 回滚旧 expectedVersion`, {
    version: 2,
    lastModifiedBy: winner.displayName,
  });
  const rolledBack = (await call(
    memberRequest,
    `${label} ④ 回滚成功`,
    "case-library/rollback",
    { caseId, targetVersion: 1, expectedVersion: 2 },
  )) as { version: number };
  if (rolledBack?.version !== 3) {
    fail(
      `${label} ④ 回滚成功`,
      `期望 v3，实为 ${JSON.stringify(rolledBack).slice(0, 200)}`,
    );
  }
  const restored = await pullDetail(memberBRequest, "回滚还原回读");
  if (
    restored.version !== 3 ||
    restored.name !== caseName ||
    restored.stepsJson !== stepsV1
  ) {
    fail(
      `${label} ④ 回滚还原回读`,
      `期望 v3 且 name/stepsJson 还原 v1 快照，实为 ${JSON.stringify(restored).slice(0, 300)}`,
    );
  }
  const versions = (await call(
    memberBRequest,
    `${label} ④ 版本历史`,
    `case-library/versions?caseId=${encodeURIComponent(caseId)}`,
    undefined,
    "GET",
  )) as Array<{ version: number; name: string; modifiedBy: string }>;
  if (
    !Array.isArray(versions) ||
    versions.map((v) => v.version).join(",") !== "3,2,1" ||
    versions[0]?.name !== caseName ||
    versions[0]?.modifiedBy !== "e2e-member"
  ) {
    fail(
      `${label} ④ 版本历史`,
      `期望倒序 3,2,1 且 v3=还原内容（回滚人 e2e-member），实为 ${JSON.stringify(versions).slice(0, 300)}`,
    );
  }
  pass(
    `${label} ④ 版本回滚`,
    "旧 expectedVersion 409 → 正确 expectedVersion 建 v3；B 回读 name/stepsJson 还原 v1；版本链 3,2,1（append-only）",
  );

  // 软租约（R63 非排他）：A 租 → B get 可见 → B 再租不抢占仅回 occupant
  // → A 释 → B 不可见（乐观锁仍是一致性防线，软锁仅提示）
  const leaseTaken = (await call(
    memberRequest,
    `${label} ④ A 取软锁`,
    "case-library/lease",
    { caseId },
  )) as { occupant: { displayName: string; since: string } | null };
  if (leaseTaken?.occupant !== null) {
    fail(
      `${label} ④ A 取软锁`,
      `期望 {occupant:null}，实为 ${JSON.stringify(leaseTaken).slice(0, 200)}`,
    );
  }
  const leasedView = await pullDetail(memberBRequest, "软锁占用者可见");
  if (leasedView.editing?.displayName !== "e2e-member") {
    fail(
      `${label} ④ 软锁占用者可见`,
      `B 视角期望 editing=e2e-member，实为 ${JSON.stringify(leasedView.editing).slice(0, 200)}`,
    );
  }
  const leaseRaced = (await call(
    memberBRequest,
    `${label} ④ B 再租不抢占`,
    "case-library/lease",
    { caseId },
  )) as { occupant: { displayName: string; since: string } | null };
  if (leaseRaced?.occupant?.displayName !== "e2e-member") {
    fail(
      `${label} ④ B 再租不抢占`,
      `期望 occupant=e2e-member（非排他仅提示），实为 ${JSON.stringify(leaseRaced).slice(0, 200)}`,
    );
  }
  await call(
    memberRequest,
    `${label} ④ A 释软锁`,
    "case-library/lease/release",
    { caseId },
  );
  const releasedView = await pullDetail(memberBRequest, "软锁释放回读");
  if (releasedView.editing !== null) {
    fail(
      `${label} ④ 软锁释放回读`,
      `释放后期望 editing=null，实为 ${JSON.stringify(releasedView.editing).slice(0, 200)}`,
    );
  }

  // 删除（R65：member 仅删自建——A 删自己发布的）→ B get 404（pull/sync
  // 消费面按 HTTP 404 判「中心已删」）
  await call(memberRequest, `${label} ④ 成员 A 删除`, "case-library/delete", {
    id: caseId,
  });
  const gone = await memberBRequest(
    "GET",
    `case-library/get?id=${encodeURIComponent(caseId)}`,
  );
  if (gone.status !== 404 || (gone.body as Envelope)?.success !== false) {
    fail(
      `${label} ④ 删除后 get 404`,
      `期望 HTTP 404 + success:false，实为 HTTP ${gone.status} ${JSON.stringify(gone.body).slice(0, 200)}`,
    );
  }
  pass(
    `${label} ④ 软租约与删除`,
    "A 租→B get 可见→B 再租回 occupant（非排他不抢占）→A 释→不可见；A 删自建 → B get HTTP 404",
  );

  // —— ⑤ 团队凭据 vault 全链（uitest 四期四线批 T5）：成员 A（②的
  //    e2e-member）上传 → 发布携带 → B 元数据块 → B 解封回读 → 追版 →
  //    元数据 version 前进 → 软删 → 404 分支 → 审计/日志无 plaintext

  // capabilities 携 teamVault（R76 门控数据源——CAPABILITIES 单源三上报点
  // 自动携带；无 AK 静态 token 面即可读）
  const infoV = await control.request("GET", "info");
  const infoVData = (infoV.body as Envelope).data as
    { capabilities?: string[] } | undefined;
  if (infoV.status !== 200 || !infoVData?.capabilities?.includes("teamVault")) {
    fail(
      `${label} ⑤ /info capabilities`,
      `期望 capabilities 含 teamVault，实为 HTTP ${infoV.status} ${JSON.stringify(infoV.body).slice(0, 200)}`,
    );
  }
  // FG 批（混版本能力门控，台账 P2-9）：无头端按运行时 core 实况追加
  // uitestFrames——一致构建必报；不报即 core dist 陈旧（重建：
  // npm run sync:core）。fail-only：不新增 pass，断言组数不变
  if (!infoVData?.capabilities?.includes(UITEST_FRAMES_CAPABILITY)) {
    fail(
      `${label} ⑤ /info capabilities（uitestFrames）`,
      `期望 capabilities 含 ${UITEST_FRAMES_CAPABILITY}，实为 HTTP ${infoV.status} ${JSON.stringify(infoV.body).slice(0, 200)}`,
    );
  }
  // blob 明文钉测标记（每次链路唯一——日志/审计面全文检索锚；R81）
  const vaultMarker = `e2e-vault-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 8)}`;
  const plaintextV1 = `{"cookies":{"session":"${vaultMarker}-v1"}}`;
  const plaintextV2 = `{"cookies":{"session":"${vaultMarker}-v2"}}`;

  // A vault/upload v1（blob 面服务端点——desktop 编排 vaultUploadFromLocal
  // 的远端侧，R77/R82；明文仅内存流转，R81）
  const vaultName = "e2e-团队凭据";
  const uploaded = (await call(
    memberRequest,
    `${label} ⑤ A vault/upload v1`,
    "vault/upload",
    { name: vaultName, plaintext: plaintextV1 },
  )) as { id: string; version: number; restored: boolean };
  if (!uploaded?.id || uploaded.version !== 1 || uploaded.restored !== false) {
    fail(
      `${label} ⑤ A vault/upload v1`,
      `期望 {id,version:1,restored:false}，实为 ${JSON.stringify(uploaded).slice(0, 200)}`,
    );
  }
  const credId = uploaded.id;

  // A 发布携带凭据（R62/R79 解禁面）：载荷六字段（基础五 + credentialRef）
  // ——desktop 编排顺序 vaultUpload→publish 的 wire 实证
  const credCaseName = "e2e-凭据用例";
  const publishedWithCred = (await call(
    memberRequest,
    `${label} ⑤ A 发布携带凭据`,
    "case-library/publish",
    {
      name: credCaseName,
      baseUrl: "https://e2e.example.com",
      description: "e2e 携带凭据",
      stepsJson: JSON.stringify([
        { type: "goto", url: "https://e2e.example.com/app" },
      ]),
      tagsJson: JSON.stringify(["e2e"]),
      credentialRef: credId,
    },
  )) as { id: string; version: number };
  if (!publishedWithCred?.id || publishedWithCred.version !== 1) {
    fail(
      `${label} ⑤ A 发布携带凭据`,
      `期望 {id,version:1}，实为 ${JSON.stringify(publishedWithCred).slice(0, 200)}`,
    );
  }
  const credCaseId = publishedWithCred.id;
  // case get 详情闭包（凭据元数据块断言两用）
  const pullCredCase = (): Promise<CentralCaseDetail> =>
    call(
      memberBRequest,
      `${label} ⑤ B get 凭据块`,
      `case-library/get?id=${encodeURIComponent(credCaseId)}`,
      undefined,
      "GET",
    ) as Promise<CentralCaseDetail>;

  // B get（=pull 源）：凭据元数据块在（ref/version——R83 对齐链数据源）
  const credCaseV1 = await pullCredCase();
  if (
    credCaseV1.credential?.ref !== credId ||
    credCaseV1.credential.version !== 1
  ) {
    fail(
      `${label} ⑤ B get 凭据块`,
      `期望 credential={ref:${credId.slice(0, 8)}…,version:1}，实为 ${JSON.stringify(credCaseV1.credential).slice(0, 200)}`,
    );
  }

  // B vault/get 解封回读：明文可得（团队钥密封→解封往返；vaultPull 审计）
  const pulledV1 = (await call(
    memberBRequest,
    `${label} ⑤ B vault/get v1`,
    `vault/get?id=${encodeURIComponent(credId)}`,
    undefined,
    "GET",
  )) as { plaintext: string; version: number; lastRefreshedAt: string };
  if (pulledV1.plaintext !== plaintextV1 || pulledV1.version !== 1) {
    fail(
      `${label} ⑤ B vault/get v1`,
      `解封回读不符（期望 v1 明文往返一致），实为 ${JSON.stringify({ ...pulledV1, plaintext: `${pulledV1.plaintext.slice(0, 20)}…` }).slice(0, 200)}`,
    );
  }

  // A 同名追版 v2（按名 upsert——撞名即追版，R84）
  const bumped = (await call(
    memberRequest,
    `${label} ⑤ A upload 追版 v2`,
    "vault/upload",
    { name: vaultName, plaintext: plaintextV2 },
  )) as { id: string; version: number; restored: boolean };
  if (
    bumped?.id !== credId ||
    bumped.version !== 2 ||
    bumped.restored !== false
  ) {
    fail(
      `${label} ⑤ A upload 追版 v2`,
      `期望 {id 同行,version:2,restored:false}，实为 ${JSON.stringify(bumped).slice(0, 200)}`,
    );
  }
  // B get 元数据 version 前进（R83 对齐链「version 变化→vaultGet 刷新」
  // 触发锚）+ B 解封回读 v2 明文
  const credCaseV2 = await pullCredCase();
  if (credCaseV2.credential?.version !== 2) {
    fail(
      `${label} ⑤ B get version 前进`,
      `期望 credential.version=2，实为 ${JSON.stringify(credCaseV2.credential).slice(0, 200)}`,
    );
  }
  const pulledV2 = (await call(
    memberBRequest,
    `${label} ⑤ B vault/get v2`,
    `vault/get?id=${encodeURIComponent(credId)}`,
    undefined,
    "GET",
  )) as { plaintext: string; version: number };
  if (pulledV2.plaintext !== plaintextV2 || pulledV2.version !== 2) {
    fail(
      `${label} ⑤ B vault/get v2`,
      `解封回读不符（期望 v2 明文往返一致），实为 version=${pulledV2.version}`,
    );
  }
  pass(
    `${label} ⑤ 上传与携带发布`,
    "A upload v1→v2（同行追版）；publish 携 credentialRef；B get 凭据块 ref 在且 version 1→2 前进；B vault/get 解封两轮明文一致",
  );

  // A 软删（R75 创建者本人放行）→ B 侧双证：case get 凭据块仍在（软删行
  // 照常透出——对齐链「跳过保留」数据源，R83）+ vault/get HTTP 404
  // （desktop alignTeamCredential 恰按 status===404 分支走跳过保留，R80/R83）
  await call(memberRequest, `${label} ⑤ A 软删凭据`, "vault/delete", {
    id: credId,
  });
  const credCaseDeleted = await pullCredCase();
  if (credCaseDeleted.credential?.ref !== credId) {
    fail(
      `${label} ⑤ 软删后凭据块透出`,
      `软删行应照常透出（R83 数据源），实为 credential=${JSON.stringify(credCaseDeleted.credential).slice(0, 200)}`,
    );
  }
  const gone404 = await memberBRequest(
    "GET",
    `vault/get?id=${encodeURIComponent(credId)}`,
  );
  if (gone404.status !== 404 || (gone404.body as Envelope)?.success !== false) {
    fail(
      `${label} ⑤ 软删后 vault/get 404`,
      `期望 HTTP 404 + success:false（对齐链跳过保留分支锚点），实为 HTTP ${gone404.status} ${JSON.stringify(gone404.body).slice(0, 200)}`,
    );
  }
  pass(
    `${label} ⑤ 软删与 404 分支`,
    "A 软删 → B case get 凭据块仍在（软删行透出）+ B vault/get HTTP 404（对齐链跳过保留分支锚点，R83）",
  );

  // 审计行面钉测（R81）：行集恰 vaultUpload×2/vaultPull×2/vaultDelete 且
  // detail 无 plaintext（404 读不落 vaultPull——logAction 在成功读之后）
  const vaultAuditRows = await waitForVaultAuditRows(
    `${label} ⑤ vault 审计行集`,
    dbPath,
    credId,
    ["vaultUpload", "vaultUpload", "vaultPull", "vaultPull", "vaultDelete"],
  );
  if (
    vaultAuditRows.some((r) => String(r.detail ?? "").includes(vaultMarker))
  ) {
    fail(
      `${label} ⑤ vault 审计行集`,
      `审计 detail 出现 blob 明文标记（R81 失守）：${JSON.stringify(vaultAuditRows).slice(0, 300)}`,
    );
  }

  // 请求日志面钉测（R81）：url/掩码体锚在（本链路日志行已 flush）而
  // blob 明文全文不出现
  await waitForLogPin(`${label} ⑤ 请求日志钉测`, credId, vaultMarker);
  pass(
    `${label} ⑤ 明文不落盘（R81）`,
    "审计行集恰 5 行（upload×2/pull×2/delete）detail 仅 id+version；请求日志 url+掩码体锚在、明文标记全文不出现",
  );

  // —— ⑥ server 执行全链（uitest 四期三线批 T6）：真 HTTP 目标页由本机
  //    node:http 承载（127.0.0.1 不在 SSRF 封锁清单——executor assertUrl
  //    放行）；直连/中继两链路 server 同机，本地回环可达
  const httpTarget = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      "<html><body><h1>Tianshu E2E Target</h1>" +
        "<p>uitest server 执行链路冒烟目标页</p></body></html>",
    );
  });
  try {
    await new Promise<void>((resolve, reject) => {
      httpTarget.once("error", reject);
      httpTarget.listen(0, "127.0.0.1", resolve);
    });
    const targetPort = (httpTarget.address() as { port: number }).port;

    // 成员 A 建中心用例：步骤真浏览器可执行（goto 相对 url 以 baseUrl
    // 解析 + expect text 定位 h1 + screenshot 产物归档 runs 域）
    const stepsJson6 = JSON.stringify([
      { kind: "goto", url: "/" },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "h1" }],
        args: { text: "Tianshu E2E Target" },
      },
      { kind: "screenshot", note: "e2e 产物" },
    ]);
    const baseUrl6 = `http://127.0.0.1:${targetPort}`;
    const published6 = (await call(
      memberRequest,
      `${label} ⑥ 成员 A 建中心用例`,
      "case-library/publish",
      {
        name: "e2e-回归用例",
        baseUrl: baseUrl6,
        description: "e2e server 执行",
        stepsJson: stepsJson6,
        tagsJson: JSON.stringify(["e2e"]),
      },
    )) as { id: string; version: number };
    if (!published6?.id || published6.version !== 1) {
      fail(
        `${label} ⑥ 成员 A 建中心用例`,
        `期望 {id,version:1}，实为 ${JSON.stringify(published6).slice(0, 200)}`,
      );
    }
    const caseId6 = published6.id;

    // scheduleCreate（R89 member 可建）：daily 03:00 首点在次日——E2E
    // 窗口内调度器不会自发 tick 干扰轮询
    const schedule6 = (await call(
      memberRequest,
      `${label} ⑥ scheduleCreate`,
      "uitest-run/schedule-create",
      {
        name: "e2e-回归调度",
        scheduleJson: JSON.stringify({
          mode: "periodic",
          kind: "daily",
          time: "03:00",
        }),
        centralCaseIds: [caseId6],
      },
    )) as { taskId: number };
    if (!schedule6?.taskId) {
      fail(
        `${label} ⑥ scheduleCreate`,
        `期望 {taskId}，实为 ${JSON.stringify(schedule6).slice(0, 200)}`,
      );
    }
    // scheduleList 归属自证：A 视角 mine=true + 目标快照解析；B 视角同
    // taskId mine=false（R95 全员可读 + R96 行归属自证）
    const listA = (await call(
      memberRequest,
      `${label} ⑥ scheduleList（A 视角）`,
      "uitest-run/schedule-list",
      undefined,
      "GET",
    )) as UitestScheduleWire[];
    const rowA = Array.isArray(listA)
      ? listA.find((r) => r.taskId === schedule6.taskId)
      : undefined;
    if (
      !rowA ||
      rowA.mine !== true ||
      rowA.createdBy !== "e2e-member" ||
      rowA.enabled !== true ||
      rowA.status !== "active" ||
      rowA.scheduleText !== "每天 03:00" ||
      rowA.centralCaseIds?.join(",") !== caseId6
    ) {
      fail(
        `${label} ⑥ scheduleList（A 视角）`,
        `期望 mine=true createdBy=e2e-member active/每天 03:00 且快照含本用例，实为 ${JSON.stringify(rowA).slice(0, 200)}`,
      );
    }
    const listB = (await call(
      memberBRequest,
      `${label} ⑥ scheduleList（B 视角）`,
      "uitest-run/schedule-list",
      undefined,
      "GET",
    )) as UitestScheduleWire[];
    const rowB = Array.isArray(listB)
      ? listB.find((r) => r.taskId === schedule6.taskId)
      : undefined;
    if (!rowB || rowB.mine !== false || rowB.createdBy !== "e2e-member") {
      fail(
        `${label} ⑥ scheduleList（B 视角）`,
        `期望同 taskId mine=false createdBy=e2e-member，实为 ${JSON.stringify(rowB).slice(0, 200)}`,
      );
    }
    pass(
      `${label} ⑥ 建用例与调度`,
      `caseId=${caseId6.slice(0, 8)}…（baseUrl=${baseUrl6}，3 步）→ taskId=${schedule6.taskId}（每天 03:00）；A 视角 mine=true，B 视角 mine=false`,
    );

    // scheduleRunNow（R100 创建者可）：受理即返回，批 fire-and-forget——
    // 批成员恒 schedule 语义挂 automationRunId（spec §4）
    const runNow6 = (await call(
      memberRequest,
      `${label} ⑥ scheduleRunNow`,
      "uitest-run/schedule-run-now",
      { taskId: schedule6.taskId },
    )) as { accepted: boolean };
    if (runNow6?.accepted !== true) {
      fail(
        `${label} ⑥ scheduleRunNow`,
        `期望 {accepted:true}，实为 ${JSON.stringify(runNow6).slice(0, 200)}`,
      );
    }
    // 轮询 runList 至终态（真浏览器墙钟——直连链含首用下载、中继链 env
    // 复用免下载，批墙钟写进断言明细供两链下载耗时对比取证）
    const batchStart6 = Date.now();
    const batchRun = await waitForRunFinal(
      memberRequest,
      `${label} ⑥ 批 runList 轮询`,
      caseId6,
      "schedule",
    );
    if (
      batchRun.status !== "passed" ||
      batchRun.stepTotal !== 3 ||
      batchRun.stepPassed !== 3 ||
      batchRun.stepFailed !== 0 ||
      batchRun.automationRunId == null ||
      batchRun.triggeredBy !== "e2e-member" ||
      !batchRun.finishedAt
    ) {
      fail(
        `${label} ⑥ 批 runList 轮询`,
        `期望 schedule 行 passed 3/3（automationRunId/finishedAt 在，triggeredBy=e2e-member），实为 ${JSON.stringify(batchRun).slice(0, 300)}`,
      );
    }
    pass(
      `${label} ⑥ 批跑至终态 passed`,
      `runId=${batchRun.id.slice(0, 8)}… schedule 触发 3/3 步，automationRunId=${batchRun.automationRunId}（批关联），批墙钟 ${((Date.now() - batchStart6) / 1000).toFixed(1)}s`,
    );

    // runGet 步骤齐：执行时步骤快照逐字 + 步骤结果行 0..2 升序全 passed
    const runDetail = (await call(
      memberRequest,
      `${label} ⑥ runGet`,
      `uitest-run/run-get?runId=${encodeURIComponent(batchRun.id)}`,
      undefined,
      "GET",
    )) as UitestRunDetailWire;
    if (
      runDetail?.stepsSnapshotJson !== stepsJson6 ||
      runDetail.steps?.length !== 3 ||
      runDetail.steps.map((s) => s.stepIndex).join(",") !== "0,1,2" ||
      runDetail.steps.map((s) => s.stepTitle).join(",") !==
        "goto,expect:text,screenshot" ||
      runDetail.steps.some((s) => s.status !== "passed")
    ) {
      fail(
        `${label} ⑥ runGet 步骤齐`,
        `期望快照逐字 + 步骤行 0..2 全 passed，实为 ${JSON.stringify(runDetail?.steps).slice(0, 400)}`,
      );
    }

    // runArtifact 图像可读（R94 数据根相对路径白名单）：B 读（R95 全员
    // 可读）——HTTP 200 + image/png + PNG 魔数
    const shotRel6 = runDetail.steps[2]?.screenshotRelPath;
    if (!shotRel6 || !shotRel6.startsWith(`uitest/runs/${batchRun.id}/`)) {
      fail(
        `${label} ⑥ runArtifact`,
        `screenshot 步产物 relPath 缺或不在 runs 域：${String(shotRel6)}`,
      );
    }
    const artifact = (await call(
      memberBRequest,
      `${label} ⑥ runArtifact`,
      `uitest-run/run-artifact?relPath=${encodeURIComponent(shotRel6)}`,
      undefined,
      "GET",
    )) as { mime: string; dataBase64: string };
    const artifactBytes = artifact?.dataBase64
      ? Buffer.from(artifact.dataBase64, "base64")
      : null;
    if (
      artifact?.mime !== "image/png" ||
      !artifactBytes ||
      artifactBytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
    ) {
      fail(
        `${label} ⑥ runArtifact`,
        `期望 image/png + PNG 魔数，实为 mime=${artifact?.mime} bytes=${artifactBytes?.length ?? 0}`,
      );
    }
    pass(
      `${label} ⑥ runGet + runArtifact`,
      `步骤行 0..2 全 passed（快照逐字）；${shotRel6} → image/png ${artifactBytes.length}B 可读（R94 白名单/R95 全员可读）`,
    );

    // caseRun 单跑（R100 member 可，202 受理）→ runList 新行（manual
    // 触发——浏览器二跑走 cached 档快路径）
    const beforeIds = (
      (await call(
        memberBRequest,
        `${label} ⑥ runList 基线`,
        `uitest-run/run-list?centralCaseId=${encodeURIComponent(caseId6)}`,
        undefined,
        "GET",
      )) as UitestRunWire[]
    ).map((r) => r.id);
    const caseRun6 = (await call(
      memberRequest,
      `${label} ⑥ caseRun 单跑`,
      "uitest-run/case-run",
      { centralCaseId: caseId6 },
    )) as { accepted: boolean };
    if (caseRun6?.accepted !== true) {
      fail(
        `${label} ⑥ caseRun 单跑`,
        `期望 {accepted:true}，实为 ${JSON.stringify(caseRun6).slice(0, 200)}`,
      );
    }
    const manualRun = await waitForRunFinal(
      memberRequest,
      `${label} ⑥ 单跑 runList 轮询`,
      caseId6,
      "manual",
    );
    if (
      manualRun.status !== "passed" ||
      manualRun.automationRunId !== null ||
      beforeIds.includes(manualRun.id)
    ) {
      fail(
        `${label} ⑥ 单跑 runList 轮询`,
        `期望 manual 新行 passed（automationRunId=null，不在批前 id 集），实为 ${JSON.stringify(manualRun).slice(0, 300)}`,
      );
    }
    pass(
      `${label} ⑥ caseRun 单跑新行`,
      `202 受理 → runId=${manualRun.id.slice(0, 8)}… manual 触发 passed（automationRunId=null）`,
    );

    // 未持有用例 scheduleRunNow → 批 error（全缺硬停，R20/§5 镜像）：建
    // 指向从未创建用例 id 的调度——批成员全 case_missing → 任务
    // error+enabled=false+statusNote=case_missing_all（确定性缺陷重试无
    // 益防轰炸）+ uitestHardStop 审计（audit-only 不进活动流）
    const missingSchedule6 = (await call(
      memberRequest,
      `${label} ⑥ 全缺调度建行`,
      "uitest-run/schedule-create",
      {
        name: "e2e-全缺调度",
        scheduleJson: JSON.stringify({
          mode: "periodic",
          kind: "daily",
          time: "03:00",
        }),
        centralCaseIds: [`e2e-missing-${Date.now().toString(36)}`],
      },
    )) as { taskId: number };
    if (!missingSchedule6?.taskId) {
      fail(
        `${label} ⑥ 全缺调度建行`,
        `期望 {taskId}，实为 ${JSON.stringify(missingSchedule6).slice(0, 200)}`,
      );
    }
    await call(
      memberRequest,
      `${label} ⑥ 全缺 scheduleRunNow`,
      "uitest-run/schedule-run-now",
      { taskId: missingSchedule6.taskId },
    );
    const stopped = await waitForScheduleRow(
      memberRequest,
      `${label} ⑥ 全缺硬停轮询`,
      missingSchedule6.taskId,
      (r) => r.status === "error" && r.statusNote === "case_missing_all",
    );
    if (stopped.enabled !== false) {
      fail(
        `${label} ⑥ 全缺硬停轮询`,
        `硬停后期望 enabled=false，实为 ${JSON.stringify(stopped).slice(0, 200)}`,
      );
    }
    // uitestHardStop 审计行（批上下文无客户端——MemberActionLog 库直查）
    await waitForRow(
      `${label} ⑥ uitestHardStop 审计行`,
      dbPath,
      "SELECT detail FROM MemberActionLog WHERE action = 'uitestHardStop' AND detail LIKE ?",
      [`%taskId=${missingSchedule6.taskId}%`],
    );
    pass(
      `${label} ⑥ 未持有用例批 error（全缺硬停）`,
      `taskId=${missingSchedule6.taskId} 指向缺失用例 → 任务 error+enabled=false+statusNote=case_missing_all；uitestHardStop 审计行在`,
    );
  } finally {
    // close 在未成功 listen 的异常路径上会同步抛 ERR_SERVER_NOT_RUNNING
    // ——吞掉防掩原始失败
    await new Promise<void>((resolve) => {
      try {
        httpTarget.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  // —— ⑥-b frame 执行面（PA 批 2，spec §13 第 3 项：contentFrame 在 server
  //    执行链所用浏览器上可用）：两个随机端口 = 两个 origin 的跨源嵌套
  //    iframe（中间层走 localhost——与顶层 127.0.0.1 跨站；PA 批 3 起换，
  //    此前两个都是 127.0.0.1、仅跨源同站）；目标按钮只放
  //    最里层，顶层与中间层各放一个同 id 诱饵。core dist 陈旧时
  //    frames 被 zod 剥掉——click 落到顶层诱饵、断言失败，是红不是假绿
  //    （仅本场景的正向步骤）
  let framePortA = 0;
  let framePortB = 0;
  const frameB = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      "<html><body>" +
        "<button id=\"inner-btn\" onclick=\"document.getElementById('n').textContent='诱饵被点'\">诱饵按钮</button>" +
        '<span id="n">诱饵计数</span>' +
        `<iframe id="nested" src="http://127.0.0.1:${framePortA}/inner"></iframe>` +
        "</body></html>",
    );
  });
  const frameA = http.createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    const isInner = (req.url ?? "/").split("?")[0] === "/inner";
    res.end(
      isInner
        ? '<html><body><button id="inner-btn" onclick="document.getElementById(\'n\').textContent=\'1\'">框内按钮</button><span id="n">0</span></body></html>'
        : '<html><body><button id="inner-btn" onclick="document.getElementById(\'n\').textContent=\'诱饵被点\'">诱饵按钮</button><span id="n">诱饵计数</span>' +
            `<iframe id="outer" src="http://localhost:${framePortB}/outer"></iframe>` +
            "</body></html>",
    );
  });
  try {
    await new Promise<void>((resolve, reject) => {
      frameB.once("error", reject);
      frameB.listen(0, "127.0.0.1", resolve);
    });
    framePortB = (frameB.address() as { port: number }).port;
    await new Promise<void>((resolve, reject) => {
      frameA.once("error", reject);
      frameA.listen(0, "127.0.0.1", resolve);
    });
    framePortA = (frameA.address() as { port: number }).port;
    const frameLevels = [
      [{ by: "css", selector: "#outer" }],
      [{ by: "css", selector: "#nested" }],
    ];
    // 键序照 schema 登记序（frames 紧跟 locators）——与 parseSteps 解析再
    // 序列化的产出同形（zod 按登记序输出键）
    const framesJson = JSON.stringify([
      { kind: "goto", url: "/" },
      {
        kind: "act",
        action: "click",
        locators: [{ by: "css", selector: "#inner-btn" }],
        frames: frameLevels,
      },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "#n" }],
        frames: frameLevels,
        args: { text: "1" },
      },
    ]);
    const publishedFrames = (await call(
      memberRequest,
      `${label} ⑥-b 建中心用例`,
      "case-library/publish",
      {
        name: "e2e-frame 用例",
        baseUrl: `http://127.0.0.1:${framePortA}`,
        description: "e2e frame 执行面",
        stepsJson: framesJson,
        tagsJson: JSON.stringify(["e2e"]),
      },
    )) as { id: string; version: number };
    if (!publishedFrames?.id) {
      fail(
        `${label} ⑥-b 建中心用例`,
        `期望 {id}，实为 ${JSON.stringify(publishedFrames).slice(0, 200)}`,
      );
    }
    const caseRun = (await call(
      memberRequest,
      `${label} ⑥-b caseRun`,
      "uitest-run/case-run",
      { centralCaseId: publishedFrames.id },
    )) as { accepted: boolean };
    if (caseRun?.accepted !== true) {
      fail(
        `${label} ⑥-b caseRun`,
        `期望 {accepted:true}，实为 ${JSON.stringify(caseRun).slice(0, 200)}`,
      );
    }
    const frameRun = await waitForRunFinal(
      memberRequest,
      `${label} ⑥-b 单跑轮询`,
      publishedFrames.id,
      "manual",
    );
    if (frameRun.status !== "passed" || frameRun.stepPassed !== 3) {
      fail(
        `${label} ⑥-b frame 执行面`,
        `期望 passed 且 3/3 步，实为 ${JSON.stringify(frameRun).slice(0, 300)}`,
      );
    }
    // 步骤快照逐字：frames 必须原样留在快照里（server 发布面与 run 快照
    // 均逐字存 stepsJson、不解析再序列化——本断言钉的是快照不被改写；
    // 陈旧 dist 剥 frames 由上面的终态断言暴露）
    const frameDetail = (await call(
      memberRequest,
      `${label} ⑥-b runGet`,
      `uitest-run/run-get?runId=${encodeURIComponent(frameRun.id)}`,
      undefined,
      "GET",
    )) as UitestRunDetailWire;
    if (
      frameDetail.stepsSnapshotJson !== framesJson ||
      frameDetail.steps.some((s) => s.status !== "passed") ||
      frameDetail.steps.map((s) => s.stepTitle).join(",") !==
        "goto,act:click,expect:text"
    ) {
      fail(
        `${label} ⑥-b frame 执行面`,
        `期望步骤快照逐字保留 frames 且三步 passed，实为 ${JSON.stringify(frameDetail).slice(0, 400)}`,
      );
    }
    pass(
      `${label} ⑥-b frame 执行面`,
      `runId=${frameRun.id.slice(0, 8)}… 带 frames 的点击与断言在跨源嵌套两层 iframe（中间层走 localhost——跨站）内 passed，步骤快照逐字保留 frames`,
    );
  } finally {
    for (const server of [frameA, frameB]) {
      await new Promise<void>((resolve) => {
        try {
          server.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
  }

  // —— ⑦ 通知关注全链（uitest 四期五线批 T4，R109 两典型路径）：帧捕获
  //    走 capture 专用连接（直连=第二 SSE / 中继=第二 client ws——server
  //    侧 res/event 广播同帧至全部已配对 client，主控制连接事件队列不受
  //    扰，runSmokeFlow 直连「SSE 首帧」断言无涉）

  // 成员 C 入队（照 ④ 成员 B 先例——owner 第三张邀请码）
  const inviteC = (await call(
    ownerRequest,
    `${label} ⑦ owner 签第三张邀请码`,
    "team/invites",
    { maxUses: 1, ttlHours: 1 },
  )) as { inviteId: string; inviteCode: string };
  if (!inviteC.inviteId || !INVITE_CODE_RE.test(inviteC.inviteCode ?? "")) {
    fail(
      `${label} ⑦ owner 签第三张邀请码`,
      `邀请码形态异常：${JSON.stringify(inviteC).slice(0, 200)}`,
    );
  }
  const memberC = (await call(
    control.request.bind(control),
    `${label} ⑦ 成员 C join`,
    "team/join",
    { inviteCode: inviteC.inviteCode, displayName: "e2e-member-c" },
  )) as { memberId: string; ak: string };
  if (!memberC.memberId || !MEMBER_AK_RE.test(memberC.ak ?? "")) {
    fail(
      `${label} ⑦ 成员 C join`,
      `join 出 AK 形态异常：${JSON.stringify(memberC).slice(0, 200)}`,
    );
  }
  const memberCRequest = asMember(memberC.ak);

  // ⑦ 目标页（本机 node:http 同 ⑥ 口径——127.0.0.1 不在 SSRF 封锁清单；
  //    ⑥ 目标页已随其 finally 关闭，⑦ 自起自收）
  const httpTarget7 = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      "<html><body><h1>Tianshu E2E Target</h1>" +
        "<p>uitest 通知关注链路冒烟目标页</p></body></html>",
    );
  });
  try {
    await new Promise<void>((resolve, reject) => {
      httpTarget7.once("error", reject);
      httpTarget7.listen(0, "127.0.0.1", resolve);
    });
    const baseUrl7 = `http://127.0.0.1:${
      (httpTarget7.address() as { port: number }).port
    }`;

    // B 建两中心用例（创建者=B——路径一创建者与关注者分人才能钉并集）：
    // 必败用例（expect text 永不命中，timeoutMs=3s 短窗收敛免吃 30s 步
    // 限时）+ 通过用例（同目标页正断言——R102 passed 正向腿）
    const failSteps7 = JSON.stringify([
      { kind: "goto", url: "/" },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "h1" }],
        args: { text: "绝不存在的文本 e2e-must-fail-07" },
        timeoutMs: 3000,
      },
    ]);
    const passSteps7 = JSON.stringify([
      { kind: "goto", url: "/" },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "h1" }],
        args: { text: "Tianshu E2E Target" },
      },
    ]);
    const publishedFail7 = (await call(
      memberBRequest,
      `${label} ⑦ B 建必败用例`,
      "case-library/publish",
      {
        name: "e2e-必败用例",
        baseUrl: baseUrl7,
        description: "e2e 通知关注",
        stepsJson: failSteps7,
        tagsJson: JSON.stringify(["e2e"]),
      },
    )) as { id: string; version: number };
    if (!publishedFail7?.id || publishedFail7.version !== 1) {
      fail(
        `${label} ⑦ B 建必败用例`,
        `期望 {id,version:1}，实为 ${JSON.stringify(publishedFail7).slice(0, 200)}`,
      );
    }
    const failCaseId7 = publishedFail7.id;
    const publishedPass7 = (await call(
      memberBRequest,
      `${label} ⑦ B 建通过用例`,
      "case-library/publish",
      {
        name: "e2e-通过用例",
        baseUrl: baseUrl7,
        description: "e2e 通知关注",
        stepsJson: passSteps7,
        tagsJson: JSON.stringify(["e2e"]),
      },
    )) as { id: string; version: number };
    if (!publishedPass7?.id || publishedPass7.version !== 1) {
      fail(
        `${label} ⑦ B 建通过用例`,
        `期望 {id,version:1}，实为 ${JSON.stringify(publishedPass7).slice(0, 200)}`,
      );
    }
    const passCaseId7 = publishedPass7.id;

    // B 建回归调度（daily 03:00 首点在次日——E2E 窗口内调度器不自发
    // tick，照 ⑥ 口径）
    const schedule7 = (await call(
      memberBRequest,
      `${label} ⑦ B scheduleCreate`,
      "uitest-run/schedule-create",
      {
        name: "e2e-必败调度",
        scheduleJson: JSON.stringify({
          mode: "periodic",
          kind: "daily",
          time: "03:00",
        }),
        centralCaseIds: [failCaseId7],
      },
    )) as { taskId: number };
    if (!schedule7?.taskId) {
      fail(
        `${label} ⑦ B scheduleCreate`,
        `期望 {taskId}，实为 ${JSON.stringify(schedule7).slice(0, 200)}`,
      );
    }

    // —— 路径一：A followToggle(schedule) → B（创建者，R89）RunNow 触发
    //    failed → 帧 audienceMemberIds 恰 {创建者B ∪ 关注者A}——R101 并集
    //    + R110 调度触发者即创建者（triggeredByMemberId=B，无独立 creator
    //    字段，R110）
    const follow1 = (await call(
      memberRequest,
      `${label} ⑦ A followToggle(schedule)`,
      "uitest-run/follow-toggle",
      { targetType: "schedule", targetId: String(schedule7.taskId) },
    )) as { following: boolean };
    if (follow1?.following !== true) {
      fail(
        `${label} ⑦ A followToggle(schedule)`,
        `期望 {following:true}，实为 ${JSON.stringify(follow1).slice(0, 200)}`,
      );
    }
    // followToggle 审计行（写面 await 落行——照 uitest-run 通道先例）
    await waitForRow(
      `${label} ⑦ followToggle 审计行`,
      dbPath,
      "SELECT detail FROM MemberActionLog WHERE action = 'followToggle' AND detail LIKE ? AND detail LIKE ?",
      ["%targetType=schedule%", `%targetId=${schedule7.taskId}%`],
    );
    // followList 回读（白名单三字段：targetType/targetId/createdAt）
    const followList1 = (await call(
      memberRequest,
      `${label} ⑦ A followList`,
      "uitest-run/follow-list",
      undefined,
      "GET",
    )) as Array<{ targetType: string; targetId: string; createdAt: string }>;
    if (
      !Array.isArray(followList1) ||
      followList1.length !== 1 ||
      followList1[0]?.targetType !== "schedule" ||
      followList1[0]?.targetId !== String(schedule7.taskId) ||
      !followList1[0]?.createdAt
    ) {
      fail(
        `${label} ⑦ A followList`,
        `期望恰 1 行 schedule/${schedule7.taskId} 三字段，实为 ${JSON.stringify(followList1).slice(0, 200)}`,
      );
    }
    pass(
      `${label} ⑦ 关注落行（follow 两通道）`,
      `A 关注调度 taskId=${schedule7.taskId}（following:true）；followToggle 审计行 detail 锚 targetType/targetId；followList 白名单三字段回读`,
    );

    const runNow7 = (await call(
      memberBRequest,
      `${label} ⑦ B scheduleRunNow`,
      "uitest-run/schedule-run-now",
      { taskId: schedule7.taskId },
    )) as { accepted: boolean };
    if (runNow7?.accepted !== true) {
      fail(
        `${label} ⑦ B scheduleRunNow`,
        `期望 {accepted:true}，实为 ${JSON.stringify(runNow7).slice(0, 200)}`,
      );
    }
    const batchRun7 = await waitForRunFinal(
      memberRequest,
      `${label} ⑦ 路径一 runList 轮询`,
      failCaseId7,
      "schedule",
    );
    if (
      batchRun7.status !== "failed" ||
      batchRun7.stepTotal !== 2 ||
      batchRun7.stepPassed !== 1 ||
      batchRun7.stepFailed !== 1 ||
      batchRun7.triggeredBy !== "e2e-member-b"
    ) {
      fail(
        `${label} ⑦ 路径一 runList 轮询`,
        `期望 schedule 行 failed 1/2（triggeredBy=e2e-member-b），实为 ${JSON.stringify(batchRun7).slice(0, 300)}`,
      );
    }
    const frame1 = await waitForFinishedFrame(
      capture,
      `${label} ⑦ 路径一 finished 帧`,
      batchRun7.id,
    );
    if (
      frame1.status !== "failed" ||
      frame1.triggerType !== "schedule" ||
      frame1.triggeredByMemberId !== memberB.memberId ||
      frame1.scheduleTaskId !== schedule7.taskId ||
      frame1.audienceMemberIds.length !== 2 ||
      !frame1.audienceMemberIds.includes(memberB.memberId) ||
      !frame1.audienceMemberIds.includes(member.memberId)
    ) {
      fail(
        `${label} ⑦ 路径一 finished 帧`,
        `期望 schedule/failed/触发者=创建者B/scheduleTaskId=${schedule7.taskId}/audience 恰 {创建者B∪关注者A}，实为 ${JSON.stringify(frame1).slice(0, 300)}`,
      );
    }
    pass(
      `${label} ⑦ 路径一（schedule 关注 failed）`,
      `runId=${batchRun7.id.slice(0, 8)}… 批 failed 1/2；帧 audienceMemberIds 恰 [创建者B∪关注者A]（R101 并集+R110 触发者即创建者+R102 failed 全集保留）`,
    );

    // —— 路径二：B followToggle(case) → C caseRun 同用例 failed → 帧
    //    audienceMemberIds 恰 {触发者C ∪ 关注者B}——manual 受众只并 case
    //    粒度关注者（schedule 粒度关注 A 不参与），无 scheduleTaskId
    const follow2 = (await call(
      memberBRequest,
      `${label} ⑦ B followToggle(case)`,
      "uitest-run/follow-toggle",
      { targetType: "case", targetId: failCaseId7 },
    )) as { following: boolean };
    if (follow2?.following !== true) {
      fail(
        `${label} ⑦ B followToggle(case)`,
        `期望 {following:true}，实为 ${JSON.stringify(follow2).slice(0, 200)}`,
      );
    }
    const caseRunC = (await call(
      memberCRequest,
      `${label} ⑦ C caseRun 同用例`,
      "uitest-run/case-run",
      { centralCaseId: failCaseId7 },
    )) as { accepted: boolean };
    if (caseRunC?.accepted !== true) {
      fail(
        `${label} ⑦ C caseRun 同用例`,
        `期望 {accepted:true}，实为 ${JSON.stringify(caseRunC).slice(0, 200)}`,
      );
    }
    const manualRunC = await waitForRunFinal(
      memberRequest,
      `${label} ⑦ 路径二 runList 轮询`,
      failCaseId7,
      "manual",
    );
    if (
      manualRunC.status !== "failed" ||
      manualRunC.triggeredBy !== "e2e-member-c" ||
      manualRunC.automationRunId !== null
    ) {
      fail(
        `${label} ⑦ 路径二 runList 轮询`,
        `期望 manual 新行 failed（triggeredBy=e2e-member-c），实为 ${JSON.stringify(manualRunC).slice(0, 300)}`,
      );
    }
    const frame2 = await waitForFinishedFrame(
      capture,
      `${label} ⑦ 路径二 finished 帧`,
      manualRunC.id,
    );
    if (
      frame2.status !== "failed" ||
      frame2.triggerType !== "manual" ||
      frame2.triggeredByMemberId !== memberC.memberId ||
      "scheduleTaskId" in frame2 ||
      frame2.audienceMemberIds.length !== 2 ||
      !frame2.audienceMemberIds.includes(memberC.memberId) ||
      !frame2.audienceMemberIds.includes(memberB.memberId)
    ) {
      fail(
        `${label} ⑦ 路径二 finished 帧`,
        `期望 manual/failed/触发者=C/无 scheduleTaskId/audience 恰 {触发者C∪关注者B}，实为 ${JSON.stringify(frame2).slice(0, 300)}`,
      );
    }
    pass(
      `${label} ⑦ 路径二（case 关注 failed）`,
      `runId=${manualRunC.id.slice(0, 8)}… C 单跑 failed；帧 audienceMemberIds 恰 [触发者C∪关注者B]（manual 无 scheduleTaskId，schedule 粒度关注不参与）`,
    );

    // —— 正向腿：A caseRun 通过用例 passed → 帧 audienceMemberIds 恰
    //    [触发者A]（R102 passed 静默正向——关注者/调度创建者全静默，仅
    //    manual 触发者保留）
    const caseRunPass = (await call(
      memberRequest,
      `${label} ⑦ A caseRun 通过用例`,
      "uitest-run/case-run",
      { centralCaseId: passCaseId7 },
    )) as { accepted: boolean };
    if (caseRunPass?.accepted !== true) {
      fail(
        `${label} ⑦ A caseRun 通过用例`,
        `期望 {accepted:true}，实为 ${JSON.stringify(caseRunPass).slice(0, 200)}`,
      );
    }
    const manualRunPass = await waitForRunFinal(
      memberRequest,
      `${label} ⑦ 正向腿 runList 轮询`,
      passCaseId7,
      "manual",
    );
    if (
      manualRunPass.status !== "passed" ||
      manualRunPass.triggeredBy !== "e2e-member"
    ) {
      fail(
        `${label} ⑦ 正向腿 runList 轮询`,
        `期望 manual 新行 passed（triggeredBy=e2e-member），实为 ${JSON.stringify(manualRunPass).slice(0, 300)}`,
      );
    }
    const frame3 = await waitForFinishedFrame(
      capture,
      `${label} ⑦ 正向腿 finished 帧`,
      manualRunPass.id,
    );
    if (
      frame3.status !== "passed" ||
      frame3.triggerType !== "manual" ||
      frame3.triggeredByMemberId !== member.memberId ||
      frame3.audienceMemberIds.length !== 1 ||
      frame3.audienceMemberIds[0] !== member.memberId
    ) {
      fail(
        `${label} ⑦ 正向腿 finished 帧`,
        `期望 manual/passed/audience 恰 [触发者A]（R102 passed 静默正向），实为 ${JSON.stringify(frame3).slice(0, 300)}`,
      );
    }
    pass(
      `${label} ⑦ 正向腿（passed 静默）`,
      `runId=${manualRunPass.id.slice(0, 8)}… manual passed；帧 audienceMemberIds 恰 [触发者A]——关注者 passed 不打扰（R102 正向腿）`,
    );
  } finally {
    // close 在未成功 listen 的异常路径上会同步抛 ERR_SERVER_NOT_RUNNING
    // ——吞掉防掩原始失败（⑥ finally 同口径）
    await new Promise<void>((resolve) => {
      try {
        httpTarget7.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }

  // —— ⑧ flake 聚合全链（工程版批 6 EN15 Task 7）：换版页造 runs → 端点
  //    聚合（flaky/计数/retryCount）→ 剔除/零值 + 直通通道桌面侧断言

  // ⑧ 目标页（⑦ 同口径自起自收）：请求计数换版——首载缺锚文案（必败）、
  // 其后载就绪版（h1 命中断言）；favicon 等杂路径不计数
  let target8Loads = 0;
  const httpTarget8 = http.createServer((req, res) => {
    const isDoc = (req.url ?? "/").split("?")[0] === "/";
    if (isDoc) target8Loads += 1;
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(
      isDoc && target8Loads === 1
        ? "<html><body><h1>Flake Broken 8</h1></body></html>"
        : "<html><body><h1>Tianshu E2E Target 8</h1></body></html>",
    );
  });
  try {
    await new Promise<void>((resolve, reject) => {
      httpTarget8.once("error", reject);
      httpTarget8.listen(0, "127.0.0.1", resolve);
    });
    const baseUrl8 = `http://127.0.0.1:${
      (httpTarget8.address() as { port: number }).port
    }`;

    // A 建两中心用例：抖动源（不带 retryCount——EN5 failed 重试会把次载
    // 就绪版救回 passed，破坏近窗混合终态）+ 零 run 用例（configJson
    // retryCount=2——flake 行附带出证，跑面零依赖）
    const flakeSteps8 = JSON.stringify([
      { kind: "goto", url: "/" },
      {
        kind: "expect",
        matcher: "text",
        locators: [{ by: "css", selector: "h1" }],
        args: { text: "Tianshu E2E Target 8" },
        timeoutMs: 3000,
      },
    ]);
    const publishedFlake8 = (await call(
      memberRequest,
      `${label} ⑧ A 建抖动用例`,
      "case-library/publish",
      {
        name: "e2e-抖动用例",
        baseUrl: baseUrl8,
        description: "e2e flake 聚合",
        stepsJson: flakeSteps8,
        tagsJson: JSON.stringify(["e2e"]),
      },
    )) as { id: string; version: number };
    if (!publishedFlake8?.id || publishedFlake8.version !== 1) {
      fail(
        `${label} ⑧ A 建抖动用例`,
        `期望 {id,version:1}，实为 ${JSON.stringify(publishedFlake8).slice(0, 200)}`,
      );
    }
    const flakeCaseId8 = publishedFlake8.id;
    const publishedZero8 = (await call(
      memberRequest,
      `${label} ⑧ A 建零run用例`,
      "case-library/publish",
      {
        name: "e2e-零run用例",
        baseUrl: baseUrl8,
        description: "e2e flake 聚合",
        stepsJson: flakeSteps8,
        tagsJson: JSON.stringify(["e2e"]),
        configJson: JSON.stringify({ retryCount: 2 }),
      },
    )) as { id: string; version: number };
    if (!publishedZero8?.id || publishedZero8.version !== 1) {
      fail(
        `${label} ⑧ A 建零run用例`,
        `期望 {id,version:1}，实为 ${JSON.stringify(publishedZero8).slice(0, 200)}`,
      );
    }
    const zeroCaseId8 = publishedZero8.id;

    // 抖动源双跑（manual）：首跑 failed（首载缺锚文案）→ 次跑 passed
    // （就绪版）——fireCaseRunUntilFinal 按排除集取新行（waitForRunFinal
    // 会命中既有终态行，⑥ beforeIds 断言同思路；重发兜在途去重竞态——
    // 见该 helper 头注释）
    const baselineIds8 = (
      (await call(
        memberRequest,
        `${label} ⑧ runList 基线`,
        `uitest-run/run-list?centralCaseId=${encodeURIComponent(flakeCaseId8)}`,
        undefined,
        "GET",
      )) as UitestRunWire[]
    ).map((r) => r.id);
    if (baselineIds8.length !== 0) {
      fail(
        `${label} ⑧ runList 基线`,
        `新建用例应零 run 行实为 ${baselineIds8.length}`,
      );
    }
    const flakeRun1 = await fireCaseRunUntilFinal(
      memberRequest,
      `${label} ⑧ 抖动源首跑`,
      flakeCaseId8,
      baselineIds8,
    );
    if (
      flakeRun1.status !== "failed" ||
      flakeRun1.triggeredBy !== "e2e-member"
    ) {
      fail(
        `${label} ⑧ 抖动源首跑轮询`,
        `期望 manual failed（首载缺锚文案）实为 ${JSON.stringify(flakeRun1).slice(0, 300)}`,
      );
    }
    const flakeRun2 = await fireCaseRunUntilFinal(
      memberRequest,
      `${label} ⑧ 抖动源次跑`,
      flakeCaseId8,
      [...baselineIds8, flakeRun1.id],
    );
    if (flakeRun2.status !== "passed") {
      fail(
        `${label} ⑧ 抖动源次跑轮询`,
        `期望 manual passed（就绪版命中锚文案）实为 ${JSON.stringify(flakeRun2).slice(0, 300)}`,
      );
    }
    pass(
      `${label} ⑧ 抖动源双跑`,
      `runId=${flakeRun1.id.slice(0, 8)}… failed（首载「Flake Broken 8」缺锚）→ runId=${flakeRun2.id.slice(0, 8)}… passed（次载就绪版）——近窗混合终态就位`,
    );

    // 端点聚合：抖动行 + 零值行（retryCount 附带）+ 未知 id 剔除
    const flakeRows8 = (await call(
      memberRequest,
      `${label} ⑧ flake-summary 聚合`,
      "uitest-run/flake-summary",
      {
        centralCaseIds: [
          flakeCaseId8,
          zeroCaseId8,
          `e2e-missing-${Date.now().toString(36)}`,
        ],
      },
    )) as Array<{
      centralCaseId: string;
      flaky: boolean;
      failedCount: number;
      passedCount: number;
      total: number;
      flakeRate: number | null;
      retryCount: number;
    }>;
    if (
      !Array.isArray(flakeRows8) ||
      flakeRows8.length !== 2 ||
      flakeRows8[0]?.centralCaseId !== flakeCaseId8 ||
      flakeRows8[1]?.centralCaseId !== zeroCaseId8
    ) {
      fail(
        `${label} ⑧ flake-summary 聚合`,
        `期望未知 id 剔除、余两行按输入序实为 ${JSON.stringify(flakeRows8).slice(0, 300)}`,
      );
    }
    if (
      flakeRows8[0].flaky !== true ||
      flakeRows8[0].failedCount !== 1 ||
      flakeRows8[0].passedCount !== 1 ||
      flakeRows8[0].total !== 2 ||
      flakeRows8[0].flakeRate !== 0.5 ||
      flakeRows8[0].retryCount !== 0
    ) {
      fail(
        `${label} ⑧ flake-summary 抖动行`,
        `期望 {flaky:true, failed/passed 各 1, total 2, flakeRate 0.5, retryCount 0}实为 ${JSON.stringify(flakeRows8[0])}`,
      );
    }
    if (
      flakeRows8[1].flaky !== false ||
      flakeRows8[1].failedCount !== 0 ||
      flakeRows8[1].passedCount !== 0 ||
      flakeRows8[1].total !== 0 ||
      flakeRows8[1].flakeRate !== null ||
      flakeRows8[1].retryCount !== 2
    ) {
      fail(
        `${label} ⑧ flake-summary 零值行`,
        `期望 {全 0, flakeRate:null, retryCount 2}实为 ${JSON.stringify(flakeRows8[1])}`,
      );
    }

    // 直通通道桌面侧断言：①ENDPOINTS 单源常量（批 7 散点收尾改 import 值
    // 断言——node 自本文件上溯解析 worktree 根 node_modules/@tianshu/
    // protocol 软链至本仓 packages dist；dist 陈旧键缺失→undefined≠字面量
    // fail、dist 缺场→import 抛错即 fail，等价守卫于旧 dist 文本锚）与
    // 本链路驱动的 wire 路径同一；②desktop console ipc.ts 注册面文本锚
    // （通道名 → ENDPOINTS 键——直通绑定即所测路径，两链路驱动即直通
    // 可达性实证）
    const FLAKE_WIRE_PATH = "uitest-run/flake-summary";
    if (ENDPOINTS.uitestRun.flakeSummary !== FLAKE_WIRE_PATH) {
      fail(
        `${label} ⑧ 直通常量`,
        `ENDPOINTS.uitestRun.flakeSummary 实为 ${String(ENDPOINTS.uitestRun.flakeSummary)}，期望 "${FLAKE_WIRE_PATH}"（本链路驱动的 wire 路径）——@tianshu/protocol dist 未随源重建`,
      );
    }
    const consoleIpcPath = path.resolve(
      MIRROR_ROOT,
      "apps/tianshu-desktop/electron/domains/console/ipc.ts",
    );
    if (!fs.existsSync(consoleIpcPath)) {
      fail(
        `${label} ⑧ 直通注册面`,
        `desktop console ipc.ts 不在场：${consoleIpcPath}`,
      );
    }
    const consoleIpcText = fs.readFileSync(consoleIpcPath, "utf8");
    if (
      !consoleIpcText.includes('"server:uitestRunFlakeSummary"') ||
      !consoleIpcText.includes("ENDPOINTS.uitestRun.flakeSummary")
    ) {
      fail(
        `${label} ⑧ 直通注册面`,
        "desktop console ipc.ts 缺 server:uitestRunFlakeSummary → ENDPOINTS.uitestRun.flakeSummary 注册文本锚",
      );
    }
    pass(
      `${label} ⑧ flake-summary 全链`,
      "聚合两行：抖动 {flaky:true, 1/1, total 2, flakeRate 0.5, retryCount 0} + 零 run {total 0, flakeRate:null, retryCount 2}；未知 id 剔除；直通桌面侧——ENDPOINTS.uitestRun.flakeSummary === 本链路 wire 路径 + console ipc 注册面文本锚在",
    );
  } finally {
    await new Promise<void>((resolve) => {
      try {
        httpTarget8.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
  return owner.ak;
}

/** run 台账终态轮询（⑥）：真浏览器墙钟（chromium 下载/启动/导航——首次
 *  下载耗时已裁接受），窗口沿用 harness 既有缺省 STREAM_TIMEOUT_MS；
 *  500ms 间隔轮询 run-list（centralCaseId 过滤），命中 triggerType 行且
 *  终态（非 running）即返回，超窗 fail 带末次行集。 */
async function waitForRunFinal(
  by: RequestFn,
  label: string,
  centralCaseId: string,
  triggerType: UitestRunWire["triggerType"],
): Promise<UitestRunWire> {
  const deadline = Date.now() + STREAM_TIMEOUT_MS;
  let seen: string;
  for (;;) {
    const rows = (await call(
      by,
      label,
      `uitest-run/run-list?centralCaseId=${encodeURIComponent(centralCaseId)}`,
      undefined,
      "GET",
    )) as UitestRunWire[];
    const hit = rows.find(
      (r) => r.triggerType === triggerType && r.status !== "running",
    );
    if (hit) return hit;
    seen = Array.isArray(rows)
      ? rows.map((r) => `${r.triggerType}/${r.status}`).join(",")
      : String(rows);
    if (Date.now() >= deadline) {
      fail(
        label,
        `${STREAM_TIMEOUT_MS}ms 内未等到 ${triggerType} 终态 run（末次行集 ${seen || "空"}）`,
      );
    }
    await delay(500);
  }
}

/** ⑧ case-run 触发至新行终态：先发一次 case-run，轮询排除集外新行；
 *  未见任何新行（含 running）即重发——受理 202 不保证执行：executor 在
 *  途去重键的清位在整轮 runOnce 收尾（finishRun 落行可见后仍有通知/会话
 *  收口尾程），背靠背同用例重触发会被在途拒（⑧ 双跑场景实测竞态）。
 *  批 7 竞态显式化适配：在途拒从「静默吞」改为 HTTP 409 + 信封 code
 *  4090（ConflictException 经 TeamStatusFilter 直出）——fire 分诊该态为
 *  可恢复（等收尾后重发，重发上限仍为超窗 fail），不进 call 包装体（其
 *  对 success:false 一律 fail）；观察到 409 即补一条行为取证断言（时序
 *  不可控——机会取证，未观察到不判失败）。新行 running → 等终态；超窗
 *  fail 带末次行集。 */
async function fireCaseRunUntilFinal(
  by: RequestFn,
  label: string,
  centralCaseId: string,
  excludeIds: string[],
): Promise<UitestRunWire> {
  /** 单发受理：202 {accepted:true} 常态 → false；409/信封 4090 在途拒 →
   *  true（外层等收尾重发）；其余形态 fail。 */
  const fire = async (): Promise<boolean> => {
    const res = await by("POST", "uitest-run/case-run", { centralCaseId });
    const envelope =
      res.body && typeof res.body === "object" ? (res.body as Envelope) : null;
    const ack = envelope?.data as { accepted?: boolean } | undefined;
    if (res.status === 202 && ack?.accepted === true) {
      return false;
    }
    if (res.status === 409 || envelope?.code === "4090") {
      return true;
    }
    fail(
      `${label} 受理`,
      `期望 202 {accepted:true} 或 409 在途显式拒，实为 HTTP ${res.status} body=${JSON.stringify(res.body).slice(0, 200)}`,
    );
  };
  let sawConflict = await fire();
  const deadline = Date.now() + STREAM_TIMEOUT_MS;
  let seen: string;
  for (;;) {
    await delay(3000);
    const rows = (await call(
      by,
      label,
      `uitest-run/run-list?centralCaseId=${encodeURIComponent(centralCaseId)}`,
      undefined,
      "GET",
    )) as UitestRunWire[];
    const landed = Array.isArray(rows)
      ? rows.find((r) => !excludeIds.includes(r.id))
      : undefined;
    if (landed && landed.status !== "running") {
      if (sawConflict) {
        pass(
          `${label} 在途 409 显式拒`,
          "背靠背重触发收到 HTTP 409 + code 4090（executor 受理面显式化实证）——等待收尾后重发受理",
        );
      }
      return landed;
    }
    seen = Array.isArray(rows)
      ? rows.map((r) => `${r.id.slice(0, 8)}/${r.status}`).join(",")
      : String(rows);
    if (Date.now() >= deadline) {
      fail(
        label,
        `${STREAM_TIMEOUT_MS}ms 内未等到排除集外新 run 终态（末次行集 ${seen || "空"}）`,
      );
    }
    if (!landed) {
      sawConflict = (await fire()) || sawConflict;
    }
  }
}

/** 团队调度任务行状态轮询（⑥ 全缺硬停）：批 fire-and-forget——轮询
 *  schedule-list 至谓词命中（超窗 fail 带末次状态）。 */
async function waitForScheduleRow(
  by: RequestFn,
  label: string,
  taskId: number,
  until: (row: UitestScheduleWire) => boolean,
): Promise<UitestScheduleWire> {
  const deadline = Date.now() + STREAM_TIMEOUT_MS;
  let seen: string;
  for (;;) {
    const rows = (await call(
      by,
      label,
      "uitest-run/schedule-list",
      undefined,
      "GET",
    )) as UitestScheduleWire[];
    const hit = Array.isArray(rows)
      ? rows.find((r) => r.taskId === taskId)
      : undefined;
    if (hit && until(hit)) return hit;
    seen = hit
      ? `${hit.status}/${hit.statusNote ?? "-"}/enabled=${hit.enabled}`
      : "缺行";
    if (Date.now() >= deadline) {
      fail(
        label,
        `${STREAM_TIMEOUT_MS}ms 内任务行未达期望状态（末次 ${seen}）`,
      );
    }
    await delay(500);
  }
}

/** ⑦ 事件帧捕获（capture 专用连接）：逐帧排空至 uitestRun.finished 且
 *  runId 命中——无关帧（capture 连接自身 server.connected、⑥ 遗留帧等）
 *  一并丢弃不回灌（两控制连接队列互不相通，主连接 runSmokeFlow 首帧
 *  断言不受扰）。发布挂点在 finishRun 之后（notifyFinished await 于
 *  runOnce 内），runList 轮询见终态后帧已在途/在队——窗口沿用
 *  STREAM_TIMEOUT_MS 兜批墙钟（必败步 timeoutMs=3s 短窗收敛）。 */
async function waitForFinishedFrame(
  capture: ControlSession,
  label: string,
  runId: string,
): Promise<UitestRunFinishedWire> {
  const deadline = Date.now() + STREAM_TIMEOUT_MS;
  for (;;) {
    const event = await nextEventIn(
      capture,
      Math.max(1, deadline - Date.now()),
      label,
    );
    if (
      event.type === "uitestRun.finished" &&
      (event.payload as { runId?: string }).runId === runId
    ) {
      return event.payload as unknown as UitestRunFinishedWire;
    }
  }
}

/**
 * HK 批 3（R82 / R95）：SessionEnd(app_quit) 在真实 SIGTERM 下结算跑完。自建
 * 一个不清理的会话并跑一轮（每轮起点评估 SessionStart——它才在停机结算名单
 * 里；runSmokeFlow 的会话在其 finally 里已删，删除面结算后不在名单内），再
 * 配用户级 SessionEnd hook（慢 2 秒、落标记文件）、按该会话工作空间口径经
 * owner 端点批准（携 owner 成员 AK——裁定 R113）（指纹含 cwd——审阅口径须与
 * 评估口径一致），然后给服务端发 SIGTERM 等它自然退出——不走 stopChild 的
 * 「SIGTERM 等 3 秒、超窗 SIGKILL」（会截断结算）。两套关停监听器并存时
 * （R95 修前）Nest 的 cleanup 跑完销毁链即以同信号重发终止进程，2 秒的 hook
 * 必被截断——标记缺席即红。SIGTERM 期间 direct / capture 两条 SSE 控制连接
 * 保持在线（生产常态：桌面端挂着 /event）——服务端 app.close() 等不完活跃
 * 连接时靠统一收口的兜底时限强收连接再退出（裁定 R115）；连接被掐断后
 * DirectControl.pumpSse 自行吞掉（记 failure，不外抛）。
 */
async function runSessionEndOnQuitChain(
  label: string,
  direct: DirectControl,
  model: ModelChoice,
  child: ChildProcess,
  dataRoot: string,
  /** runTeamChains 回显的 owner 成员 AK——hooks/* 四端点全 owner 专属 */
  ownerAk: string,
): Promise<void> {
  const tag = `${label} SessionEnd(app_quit)`;
  /** 携 owner AK 的请求闭包（runTeamChains 的 asMember 同构——RequestFn 形状）：
   *  hooks/* 四端点全 owner 专属（裁定 R76 / R113），团队面身份取
   *  x-tianshu-member 头，静态 Bearer 只过 JWT 层 */
  const asOwner = (
    method: "GET" | "POST",
    reqPath: string,
    body?: unknown,
  ): Promise<RequestResult> =>
    direct.request(method, reqPath, body, { memberAk: ownerAk });
  const modelRowId = await ensureProviderModel(direct, model);
  const session = (await call(
    direct.request.bind(direct),
    `${tag} session/create`,
    "session/create",
    { title: "e2e-session-end", currentModelId: modelRowId },
  )) as { id: number };
  const accepted = (await call(
    direct.request.bind(direct),
    `${tag} session/send`,
    "session/send",
    { sessionId: session.id, content: SEND_PROMPT },
  )) as { accepted: boolean };
  if (accepted?.accepted !== true) {
    fail(`${tag} session/send`, `受理载荷异常：${JSON.stringify(accepted)}`);
  }
  const deadline = Date.now() + STREAM_TIMEOUT_MS;
  for (;;) {
    if (Date.now() >= deadline) {
      fail(`${tag} 流式事件`, `${STREAM_TIMEOUT_MS}ms 内未等到 finish`);
    }
    const event = await nextEventIn(
      direct,
      Math.max(1, deadline - Date.now()),
      `${tag} 流式事件`,
    );
    if (event.type !== "message.chunk") continue;
    const payload = event.payload as {
      sessionId?: number;
      chunk?: { type?: string; errorCode?: string; message?: string };
    };
    if (payload.sessionId !== session.id || !payload.chunk) continue;
    if (payload.chunk.type === "error") {
      fail(
        `${tag} 流式事件`,
        `chunk.error ${payload.chunk.errorCode}: ${payload.chunk.message}`,
      );
    }
    if (payload.chunk.type === "finish") break;
  }

  const marker = path.join(dataRoot, "session-end-ran.txt");
  fs.writeFileSync(
    path.join(dataRoot, "settings.json"),
    JSON.stringify({
      hooks: {
        SessionEnd: [
          {
            hooks: [
              {
                type: "command",
                command: `sleep 2; echo ran > "${marker}"`,
              },
            ],
          },
        ],
      },
    }),
  );
  const workspaceId = (
    await waitForRow(
      `${tag} 会话工作空间`,
      path.join(dataRoot, "database", "local.db"),
      "SELECT workspaceId FROM session WHERE id = ?",
      [session.id],
    )
  ).workspaceId as number;
  const view = (await call(
    asOwner,
    `${tag} hooks/list`,
    `${ENDPOINTS.hooks.list}?workspaceId=${String(workspaceId)}`,
    undefined,
    "GET",
  )) as { hooks: Array<{ event: string; fingerprint: string }> };
  const hook = view.hooks.find((item) => item.event === "SessionEnd");
  if (!hook) {
    fail(
      `${tag} hooks/list`,
      `用户级配置的 SessionEnd 未出现在清单：${JSON.stringify(view).slice(0, 300)}`,
    );
  }
  await call(asOwner, `${tag} hooks/approve`, ENDPOINTS.hooks.approve, {
    fingerprint: hook.fingerprint,
    workspaceId,
  });

  const exited = new Promise<number | null>((resolve) => {
    child.once("exit", (code) => resolve(code));
  });
  child.kill("SIGTERM");
  const code = await Promise.race([
    exited,
    delay(20_000).then(() => "timeout" as const),
  ]);
  if (code !== 0) {
    fail(
      `${tag} 真信号结算`,
      `SIGTERM 后退出码 ${String(code)}（期望 0：结算跑完 → app.close() → exit(0)）`,
    );
  }
  if (!fs.existsSync(marker)) {
    fail(
      `${tag} 真信号结算`,
      "SessionEnd hook 未跑完——标记文件缺席（结算被 Nest 自带关停钩子截断？裁定 R95）",
    );
  }
  pass(
    `${tag} 真信号结算`,
    "SIGTERM → 慢 2 秒的 SessionEnd hook 跑完落标记 → exit(0)",
  );
}

/**
 * 单链路冒烟流程。connectedFrame：直连链路多断言一条「SSE 首帧
 * server.connected」；中继链路无 SSE（身份经 /info，RelayTransport
 * 同款契约），不发该帧。
 */
async function runSmokeFlow(
  label: string,
  control: ControlSession,
  model: ModelChoice,
  connectedFrame: boolean,
): Promise<void> {
  // /info 协商：直连真实 HTTP；中继经 req 帧派发到同一端点
  const info = (await call(
    control.request.bind(control),
    `${label}/info`,
    "info",
    undefined,
    "GET",
  )) as {
    instanceId: string;
    capabilities: string[];
  };
  if (!info.capabilities?.includes("chat")) {
    fail(`${label}/info`, `capabilities 缺 chat：${JSON.stringify(info)}`);
  }
  pass(`${label}/info 协商`, `instanceId=${info.instanceId}`);

  if (connectedFrame) {
    const first = await nextEventIn(
      control,
      EVENT_TIMEOUT_MS,
      `${label} SSE 首帧`,
    );
    if (
      first.type !== "server.connected" ||
      first.payload.instanceId !== info.instanceId
    ) {
      fail(
        `${label} SSE 首帧`,
        `期望 server.connected(${info.instanceId}) 实为 ${first.type} ${JSON.stringify(first.payload).slice(0, 120)}`,
      );
    }
    pass(`${label} SSE 首帧`, "server.connected 与 /info instanceId 一致");
  }

  const modelRowId = await ensureProviderModel(control, model);
  const session = (await call(
    control.request.bind(control),
    `${label}/session/create`,
    "session/create",
    {
      title: "e2e-smoke",
      currentModelId: modelRowId,
    },
  )) as { id: number; workspaceId?: number };
  log(`${label} session#${session.id} 已建（model 行 ${modelRowId}）`);

  // —— files 面冒烟（FA-T4）：负路径（默认空间无 directoryPath）+
  // uploadImage 正路径（后续 send 带图端到端落块）——
  {
    const listResult = await control.request("POST", "files/list", {
      workspaceId: session.workspaceId ?? 0,
    });
    const listEnvelope = listResult.body as {
      success?: boolean;
      data?: unknown;
    };
    // 默认空间可能带 directoryPath（无头端建空间口径）——清单值不定，
    // 断言端点连通与形状；稳定负路径走 read 越界（FILES_PATH_ESCAPE）
    if (listEnvelope?.success !== true || !Array.isArray(listEnvelope.data)) {
      fail(
        `${label}/files/list`,
        `期望成功信封+数组实为 ${JSON.stringify(listResult.body).slice(0, 200)}`,
      );
    }
    const readEscape = await control.request("POST", "files/read", {
      workspaceId: session.workspaceId ?? 0,
      path: "../escape.txt",
    });
    const readEnvelope = readEscape.body as {
      success?: boolean;
      code?: string;
    };
    if (
      readEnvelope?.success !== false ||
      readEnvelope.code !== "FILES_PATH_ESCAPE"
    ) {
      fail(
        `${label}/files/read 越界`,
        `期望 FILES_PATH_ESCAPE 实为 ${JSON.stringify(readEscape.body).slice(0, 200)}`,
      );
    }
    pass(`${label}/files 面`, "list 连通+read 越界 FILES_PATH_ESCAPE 稳定码");
  }
  const upload = (await call(
    control.request.bind(control),
    `${label}/files/uploadImage`,
    "files/uploadImage",
    {
      name: "e2e-图.png",
      base64: Buffer.from("e2e-image-bytes").toString("base64"),
    },
  )) as { imagePath: string };
  if (!/^attachments\/[^/]+\/e2e-图\.png$/.test(upload.imagePath ?? "")) {
    fail(
      `${label}/files/uploadImage`,
      `imagePath 形态异常：${JSON.stringify(upload)}`,
    );
  }
  pass(`${label}/files/uploadImage`, `imagePath=${upload.imagePath}`);

  const sessionId: number | null = session.id;
  try {
    const accepted = (await call(
      control.request.bind(control),
      `${label}/session/send`,
      "session/send",
      // FA-T4：send 携 images（uploadImage 返回的数据根相对路径）——
      // 端到端验证 ImageBlock 落库（流收尾后 getById 断言）
      { sessionId, content: SEND_PROMPT, images: [upload.imagePath] },
    )) as { accepted: boolean };
    if (accepted?.accepted !== true) {
      fail(
        `${label}/session/send`,
        `受理载荷异常：${JSON.stringify(accepted)}`,
      );
    }

    let deltas = 0;
    let finish = false;
    let updated = false;
    let text = "";
    let streamError: string | null = null;
    const deadline = Date.now() + STREAM_TIMEOUT_MS;
    while (!finish || !updated) {
      if (streamError) break;
      const event = await nextEventIn(
        control,
        Math.max(1, deadline - Date.now()),
        `${label} 流式事件`,
      );
      if (event.type === "message.chunk") {
        const payload = event.payload as {
          sessionId?: number;
          chunk?: {
            type?: string;
            text?: string;
            errorCode?: string;
            message?: string;
          };
        };
        if (payload.sessionId !== sessionId || !payload.chunk) continue;
        if (payload.chunk.type === "text-delta") {
          deltas += 1;
          text += payload.chunk.text ?? "";
        } else if (payload.chunk.type === "reasoning-delta") {
          deltas += 1;
        } else if (payload.chunk.type === "finish") {
          finish = true;
        } else if (payload.chunk.type === "error") {
          streamError = `chunk.error ${payload.chunk.errorCode}: ${payload.chunk.message}`;
        }
      } else if (event.type === "session.updated") {
        if ((event.payload as { id?: number }).id === sessionId) updated = true;
      } else if (event.type === "session.error") {
        const payload = event.payload as {
          sessionId?: number;
          code?: string;
          message?: string;
        };
        if (payload.sessionId === sessionId) {
          streamError = `session.error ${payload.code}: ${payload.message}`;
        }
      }
    }
    if (streamError) fail(`${label} 流式`, streamError);
    if (deltas < 1)
      fail(`${label} 流式断言`, `增量 chunk ≥1 失败（delta=${deltas}）`);
    if (!finish) fail(`${label} 流式断言`, "finish 缺失");
    if (!updated) fail(`${label} 流式断言`, "session.updated 缺失");
    pass(
      label,
      `send→${deltas} 增量+finish+session.updated，回显「${text.slice(0, 60)}」`,
    );

    // FA-T4：send 带 images 的端到端落块断言（user 消息 blocks 含
    // image 块——imagePath 原样、mime 按扩展名派生）
    {
      const detail = (await call(
        control.request.bind(control),
        `${label}/session/getById`,
        "session/getById",
        { id: sessionId },
      )) as {
        messages?: Array<{ role: string; blocks: string }>;
      };
      const userMsg = (detail.messages ?? []).find((m) => m.role === "user");
      const imageBlocks = userMsg
        ? (
            JSON.parse(userMsg.blocks) as Array<{
              type: string;
              imagePath?: string;
            }>
          ).filter((b) => b.type === "image")
        : [];
      if (
        imageBlocks.length !== 1 ||
        imageBlocks[0].imagePath !== upload.imagePath
      ) {
        fail(
          `${label}/send images 落块`,
          `期望 1 个 image 块(${upload.imagePath}) 实为 ${JSON.stringify(imageBlocks)}`,
        );
      }
      pass(`${label}/send images 落块`, `imagePath=${upload.imagePath}`);
    }

    // abort 幂等：流已收尾后再 abort 应无错且 {aborted:false}
    const abortResult = (await call(
      control.request.bind(control),
      `${label}/session/abort`,
      "session/abort",
      { sessionId },
    )) as { aborted: boolean };
    if (abortResult?.aborted !== false) {
      fail(
        `${label} abort 幂等`,
        `期望 {aborted:false} 实为 ${JSON.stringify(abortResult)}`,
      );
    }
    pass(`${label} abort 幂等`, "finish 后 abort 返回 {aborted:false}");
  } finally {
    if (sessionId !== null) {
      try {
        await call(
          control.request.bind(control),
          `${label}/session/delete`,
          "session/delete",
          {
            id: sessionId,
          },
        );
        log(`${label} session#${sessionId} 已清理`);
      } catch (e) {
        log(
          `${label} session#${sessionId} 清理失败：`,
          e instanceof Error ? e.message : e,
        );
      }
    }
  }
}

// —— ⑥⑦ 浏览器产物链内复用（四期杂项收尾批 T4）：直连链 server supply
//    首用下载落在数据根 uitest/browser 子树，runDirect 清场前整体 rename
//    迁入运行级暂存目录（同卷元数据级快），扫描出可执行路径经 spawn env
//    UITEST_BROWSER_PATH（supply 既有 env 优先档——resolver/supply 链零
//    改动）移交中继链直用，每轮 E2E 从双下载收敛为单下载 ——

/** chromium 可执行文件名优先序（supply EXECUTABLE_NAMES 同构直摘） */
const CHROMIUM_EXECUTABLE_NAMES: readonly string[] = [
  "chrome.exe",
  "chrome",
  "Chromium",
  "chromium",
];

/** 暂存目录内已装 chromium 的可执行路径：递归扫描、名字精确匹配、文件
 *  名优先序 + 同级路径字典序保确定性（supply collectExecutableCandidates
 *  同构直摘）；无候选/目录不可读返回 null——中继链回落自身解析链 */
function findChromiumExecutable(browserDir: string): string | null {
  const hits: string[] = [];
  const targets = new Set<string>(CHROMIUM_EXECUTABLE_NAMES);
  const walk = (dir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // 目录缺失/不可读按无候选计（supply 同语义）
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && targets.has(entry.name)) hits.push(full);
    }
  };
  walk(browserDir);
  if (hits.length === 0) return null;
  const priority = (p: string): number =>
    CHROMIUM_EXECUTABLE_NAMES.indexOf(path.basename(p));
  hits.sort((a, b) => priority(a) - priority(b) || a.localeCompare(b));
  return hits[0];
}

/** uitest/browser 子树是否带 INSTALLATION_COMPLETE 标记（chromium-<rev>/
 *  任一子目录有标记才算已装——supply cached 判定同源：半截解压残留不
 *  外传，防坏目录被当中继链可用产物） */
function hasInstallMarker(browserDir: string): boolean {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(browserDir, { withFileTypes: true });
  } catch {
    return false;
  }
  return entries.some(
    (e) =>
      e.isDirectory() &&
      e.name.startsWith("chromium-") &&
      fs.existsSync(path.join(browserDir, e.name, "INSTALLATION_COMPLETE")),
  );
}

/** runDirect 清场前把直连链浏览器产物整体迁入运行级暂存；产物不在/
 *  半截/迁移失败均回落（中继链照旧走 supply 解析链——行为等价改动前，
 *  不冒复用失败为断言失败） */
function stageBrowserForReuse(dataRoot: string, stageRoot: string): void {
  const browserDir = path.join(dataRoot, "uitest", "browser");
  if (!fs.existsSync(browserDir) || !hasInstallMarker(browserDir)) return;
  try {
    fs.renameSync(browserDir, path.join(stageRoot, "browser"));
    log("直连链 chromium 产物已迁入暂存（待中继链 env 复用）");
  } catch (e) {
    log(
      `直连链 chromium 产物暂存失败（中继链照旧走自身解析链）：${
        e instanceof Error ? e.message : e
      }`,
    );
  }
}

// —— 链路装配 ——

async function runDirect(
  model: ModelChoice | null,
  stageRoot: string,
): Promise<void> {
  const label = "直连链路";
  const dataRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "tianshu-e2e-direct-"),
  );
  let child: ChildProcess | null = null;
  const control: { current: DirectControl | null } = { current: null };
  let capture: DirectControl | null = null;
  try {
    const port = await getFreePort();
    fs.writeFileSync(
      E2E_CONFIG,
      `# e2e-smoke 生成（运行完自动删除）\napp:\n  port: ${port}\n`,
    );
    const spawned = await spawnScan(
      process.execPath,
      [...SERVER_PRELOAD_ARGS, SERVER_ENTRY],
      /^TIANSHU_HANDSHAKE /,
      {
        NODE_ENV: "e2e",
        TIANSHU_TOKEN: "e2e-token-0123456789abcdef0123456789",
        TIANSHU_HANDSHAKE_TOKEN: "1",
        TIANSHU_DATA_ROOT: dataRoot,

        // DB 真隔离（回归修复 2026-10-27）：库落点 env 是 TIANSHU_DB_URL——

        // 此前只传 DATA_ROOT 致库落仓内 prisma/local.db（旧 schema，P1 加列

        // 后 session/create 即炸且脏写开发库）；临时库不存在 → 首启 db push

        // 全量建表（schema 单一事实源）

        TIANSHU_DB_URL: path.join(dataRoot, "database", "local.db"),
      },
    );
    child = spawned.child;
    const info = parseHandshake(spawned.matched);
    if (info.token !== "e2e-token-0123456789abcdef0123456789")
      fail(`${label} 握手`, "token 未按 env 回显");
    pass(
      `${label} spawn+握手`,
      `port=${info.port} instanceId=${info.instanceId}`,
    );
    if (info.port !== port)
      fail(`${label} 握手`, `端口回显 ${info.port} ≠ 配置 ${port}`);
    assertBrowserDirectProxyLoaded(spawned.stderrTail(), `${label} 握手`);

    const direct = new DirectControl(info.port, info.token);
    control.current = direct;
    // ⑦ 事件帧捕获专用连接（第二 SSE——与主连接同 Bearer，帧广播同源；
    //    runTeamChains 内排空丢弃，主连接 server.connected 首帧留存给
    //    runSmokeFlow 断言）
    capture = new DirectControl(info.port, info.token);
    // 团队鉴权三链路先行（零模型依赖 fail-fast；其后既有链路即「无 AK
    // 既有面回归」的照常实证——已认领部署非团队面零回归）
    // 返回 owner 的成员 AK：收尾的 hook 审阅端点是 owner 专属团队面（裁定
    // R76 / R113）——身份取 x-tianshu-member 头，静态 Bearer 只过 JWT 层
    const ownerAk = await runTeamChains(
      label,
      direct,
      path.join(dataRoot, "database", "local.db"),
      false,
      capture,
    );
    if (model) {
      await runSmokeFlow(label, direct, model, true);
      // HK 批 3（R82 / R95）：直连链收尾走真信号结算用例——它自己发 SIGTERM
      // 并等进程自然退出（finally 的 stopChild 对已退出的进程为 no-op；其
      // 「SIGTERM 等 3 秒、超窗 SIGKILL」会截断 SessionEnd 结算）
      await runSessionEndOnQuitChain(
        label,
        direct,
        model,
        child,
        dataRoot,
        ownerAk,
      );
    } else {
      log(
        `${label} 模型依赖面跳过（无真实模型——send→流式冒烟需模型，团队链路已跑）`,
      );
    }
  } finally {
    control.current?.close();
    capture?.close();
    await stopChild(child);
    // 产物链内复用：dataRoot 清场前先把 uitest/browser 子树迁入运行级
    // 暂存（⑥ 首用下载仅此一次，中继链经 env 免下载）
    stageBrowserForReuse(dataRoot, stageRoot);
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

async function runRelay(
  model: ModelChoice | null,
  browserPath: string | null,
): Promise<void> {
  const label = "中继链路";
  const relayToken = `relay-e2e-${Date.now().toString(36)}`;
  let relayChild: ChildProcess | null = null;
  let serverChild: ChildProcess | null = null;
  let control: RelayControl | null = null;
  let capture: RelayControl | null = null;
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tianshu-e2e-relay-"));
  try {
    const relay = await spawnScan(
      process.execPath,
      [RELAY_ENTRY, "--port", "0", "--token", relayToken],
      /\[relay\] listening on port \d+/,
      {},
    );
    relayChild = relay.child;
    const relayPort = Number(relay.matched.match(/port (\d+)/)?.[1] ?? 0);
    if (!relayPort) fail(`${label} relay`, "端口回显解析失败");
    const relayUrl = `ws://127.0.0.1:${relayPort}/ws`;
    pass(`${label} relay 起动`, `port=${relayPort}`);

    const port = await getFreePort();
    fs.writeFileSync(
      E2E_CONFIG,
      // 安全批 J 收敛：tianshu.relay.e2e 缺省 required（拒明文业务帧）——
      // 本链路刻意走明文控制端（e2e-secure 有专属四链路抓帧 harness
      // test:e2e:relayE2E），此处置 relay.e2e=auto 放行明文往返
      `# e2e-smoke 生成（运行完自动删除）\napp:\n  port: ${port}\ntianshu:\n  relay:\n    e2e: auto\n`,
    );
    const server = await spawnScan(
      process.execPath,
      [...SERVER_PRELOAD_ARGS, SERVER_ENTRY],
      /^TIANSHU_HANDSHAKE /,
      {
        NODE_ENV: "e2e",
        TIANSHU_TOKEN: "e2e-token-0123456789abcdef0123456789",
        TIANSHU_HANDSHAKE_TOKEN: "1",
        TIANSHU_DATA_ROOT: dataRoot,

        // DB 真隔离（回归修复 2026-10-27）：库落点 env 是 TIANSHU_DB_URL——

        // 此前只传 DATA_ROOT 致库落仓内 prisma/local.db（旧 schema，P1 加列

        // 后 session/create 即炸且脏写开发库）；临时库不存在 → 首启 db push

        // 全量建表（schema 单一事实源）

        TIANSHU_DB_URL: path.join(dataRoot, "database", "local.db"),
        TIANSHU_RELAY_URL: relayUrl,
        TIANSHU_RELAY_TOKEN: relayToken,
        // ⑥⑦ 产物链内复用：supply env 优先档直用直连链下载产物（键缺席
        // 时中继链照旧走 cached→downloaded→channel 解析链）
        ...(browserPath ? { UITEST_BROWSER_PATH: browserPath } : {}),
      },
    );
    serverChild = server.child;
    assertBrowserDirectProxyLoaded(server.stderrTail(), `${label} 被控端握手`);
    const info = parseHandshake(server.matched);
    pass(
      `${label} 被控端握手`,
      `port=${info.port} instanceId=${info.instanceId}`,
    );
    if (browserPath) {
      log(
        `${label} 注入 UITEST_BROWSER_PATH（⑥⑦ 免下载直用直连链产物）：${browserPath}`,
      );
    }

    // headless relay 客户端注册确认（connectionId = instanceId）
    const registeredLine = await Promise.race([
      server.waitForLine(/已连接并注册/),
      delay(BOOT_TIMEOUT_MS).then(() => ""),
    ]);
    if (!registeredLine) fail(`${label} relay 客户端`, "注册确认行超时未出现");
    pass(`${label} relay 注册`, registeredLine.trim().slice(0, 80));

    control = new RelayControl(relayUrl, relayToken, info.instanceId);
    // ⑦ 事件帧捕获专用连接（第二 client ws——registry clients Set 多端
    //    配对，res/event 帧广播同至全部 client；其 res 无 pending 静默，
    //    event 帧供 ⑦ 排空）
    capture = new RelayControl(relayUrl, relayToken, info.instanceId);
    // 团队鉴权三链路（中继形态）：成员身份走 req 帧 memberAk 字段——
    // 被控端真 relay-client 形状门重建 x-tianshu-member 头（R56，T4 承载
    // 端到端实证）；其后既有链路同 runDirect 口径
    await runTeamChains(
      label,
      control,
      path.join(dataRoot, "database", "local.db"),
      true,
      capture,
    );
    if (model) {
      await runSmokeFlow(label, control, model, false);
    } else {
      log(
        `${label} 模型依赖面跳过（无真实模型——send→流式冒烟需模型，团队链路已跑）`,
      );
    }
  } finally {
    control?.close();
    capture?.close();
    await stopChild(serverChild);
    await stopChild(relayChild);
    fs.rmSync(dataRoot, { recursive: true, force: true });
  }
}

// —— 入口 ——

async function main(): Promise<number> {
  log("tianshu-server 双链路 E2E 冒烟启动");
  log(`server 仓：${SERVER_DIR}`);

  // 模型可选化（T6）：团队鉴权三链路零模型依赖恒跑；真实模型仅
  // send→流式冒烟需要——env 全配或 mirror dev 库可用才走，否则该面跳过
  //（原「无模型整体 SKIP 退出 0」收窄为模型依赖面跳过）
  const model = await resolveModel(log);
  if (!model) {
    log(
      "未配置 E2E_MODEL_BASE_URL/E2E_MODEL_API_KEY/E2E_MODEL_MODEL，且 mirror dev 库无可用模型" +
        "（preflight Ruling 3）——团队鉴权三链路照跑，send→流式冒烟跳过",
    );
  } else {
    log(`模型来源 ${model.source}：${model.modelId} @ ${model.baseUrl}`);
  }

  if (!fs.existsSync(SERVER_ENTRY)) {
    console.error(
      `[e2e] FAIL：无头端产物不存在 ${SERVER_ENTRY}（先在 tianshu-server 执行 npm run build）`,
    );
    return 1;
  }
  if (!process.env.TIANSHU_E2E_SKIP_BUILD) {
    log("构建 tianshu-server（TIANSHU_E2E_SKIP_BUILD=1 可跳过）…");
    // shell:true：Windows 下 npm 是 .cmd，Node ≥18.20 无 shell spawn 报
    // ENOENT（CVE-2024-27980 收紧）——本机实测确认；POSIX 经 sh -c 等价
    const build = spawnSync("npm", ["run", "build"], {
      cwd: SERVER_DIR,
      stdio: ["ignore", "pipe", "pipe"],
      encoding: "utf8",
      shell: true,
    });
    if (build.status !== 0) {
      console.error(
        `[e2e] FAIL：构建失败\n${(build.stderr ?? "").slice(-2000)}`,
      );
      return 1;
    }
  }

  // ⑥⑦ 浏览器产物链内复用（四期杂项收尾批 T4）：运行级暂存目录收直连链
  // 下载产物，扫描出可执行路径后经 spawn env 传中继链直用——每轮 E2E
  // 从双下载收敛为单下载（跨轮首轮仍下载：数据根隔离不动）
  const stageRoot = fs.mkdtempSync(
    path.join(os.tmpdir(), "tianshu-e2e-browser-"),
  );
  try {
    // 链路级异常不进 outcomes（runDirect / runRelay 整体抛错时只有一行
    // console.error）——退出码不能只看断言失败数，否则整条链路没跑完也是 0。
    // 两个 catch 各置一次标志；第二条链路照常跑完以便取证
    let chainFailed = false;
    try {
      await runDirect(model, stageRoot);
    } catch (e) {
      chainFailed = true;
      console.error(
        `[e2e] 直连链路失败：${e instanceof Error ? e.message : e}`,
      );
    }
    const browserPath = findChromiumExecutable(path.join(stageRoot, "browser"));
    log(
      browserPath
        ? `浏览器产物链内复用：中继链 spawn env UITEST_BROWSER_PATH 直用直连链产物——${browserPath}`
        : "直连链无可移交浏览器产物（中继链照旧走 supply 解析链）",
    );
    try {
      await runRelay(model, browserPath);
    } catch (e) {
      chainFailed = true;
      console.error(
        `[e2e] 中继链路失败：${e instanceof Error ? e.message : e}`,
      );
    }

    fs.rmSync(E2E_CONFIG, { force: true });
    // 汇总照常打印（取证）——不能写成 chainFailed || printSummary() > 0：
    // 标志为真时 || 短路，汇总就不出了
    const failedAssertions = printSummary();
    return chainFailed || failedAssertions > 0 ? 1 : 0;
  } finally {
    fs.rmSync(stageRoot, { recursive: true, force: true });
  }
}

main()
  .then((code) => process.exit(code))
  .catch((e) => {
    console.error("[e2e] 未预期异常：", e);
    process.exit(1);
  });
