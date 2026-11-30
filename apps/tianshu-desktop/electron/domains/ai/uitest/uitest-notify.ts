// 主进程 run 终态通知消费（uitest 四期五线 T3，spec 2026-11-30 §3，R105）：
// server 侧已按受众并集+打扰规则筛好随载荷下发（audienceMemberIds，R103），
// 桌面主进程只做三件事——
// 1. 命中过滤：自身 memberId ∈ audienceMemberIds（memberId 经 R104
//    teamInfo 身份自识别，按 connId 缓存，失效挂点在 server/ipc.ts）；
// 2. runId FIFO 去重（同连接重复终态帧不重复弹——relay 重连重放等防御）；
// 3. Electron 系统通知（标题=用例名，正文=状态+步骤统计+触发方式，
//    triggerType 显示级区分 manual/schedule R110——照 automation-runner
//    defaultUitestNotify 注入先例：notify 函数可测 + 构造/show 抛错吞掉，
//    通知尽力而为绝不炸事件流；文案固定中文——主进程无 i18n 基建，
//    automation uitest-batch buildNotifyBody 同款先例）。
import { Notification } from "electron";
import { ENDPOINTS, type UitestRunFinishedPayload } from "@tianshu/protocol";

/** 通知出口注入面（automation-runner setUitestNotify 同款先例：测试 mock
 *  不真弹；生产缺省 Electron Notification） */
export type UitestRunNotifyFn = (title: string, body: string) => void;

function defaultUitestRunNotify(title: string, body: string): void {
  try {
    new Notification({ title, body }).show();
  } catch {
    // 无窗口环境/构造失败：静默（通知尽力而为）
  }
}

let notify: UitestRunNotifyFn = defaultUitestRunNotify;

export function setUitestRunNotify(fn: UitestRunNotifyFn): void {
  notify = fn;
}

/** 测试复位（模块级注入跨用例泄漏防护；automation-runner
 *  resetUitestNotifyForTest 先例） */
export function resetUitestRunNotifyForTest(): void {
  notify = defaultUitestRunNotify;
}

/** runId 去重 FIFO 容量（uuid 空间远超此界——只防短窗重放风暴） */
const NOTIFIED_RUN_FIFO_LIMIT = 200;

/** 已通知 runId 集（key=<connId>:<runId>——R105「同连接去重」口径；Map 保
 *  插入序超限逐最旧淘汰） */
const notifiedRunKeys = new Map<string, true>();

function seenRunKey(key: string): boolean {
  if (notifiedRunKeys.has(key)) return true;
  notifiedRunKeys.set(key, true);
  if (notifiedRunKeys.size > NOTIFIED_RUN_FIFO_LIMIT) {
    const oldest = notifiedRunKeys.keys().next().value;
    if (oldest !== undefined) notifiedRunKeys.delete(oldest);
  }
  return false;
}

/** 测试复位：清 runId 去重集（跨用例泄漏防护） */
export function resetNotifiedRunIdsForTest(): void {
  notifiedRunKeys.clear();
}

/** 通知文案组装（纯函数可测）：标题=用例名（R105），正文=状态+步骤统计+
 *  触发方式三段（R110——triggerType 显示级区分，不加 creatorMemberId） */
export function buildRunFinishedNotice(payload: UitestRunFinishedPayload): {
  title: string;
  body: string;
} {
  const statusText =
    payload.status === "passed"
      ? "运行通过"
      : payload.status === "failed"
        ? "运行失败"
        : "运行异常";
  const triggerText =
    payload.triggerType === "schedule" ? "调度触发" : "手动触发";
  return {
    title: payload.caseName,
    body: `${statusText} · ${payload.stepPassed}/${payload.stepTotal} 步通过 · ${triggerText}`,
  };
}

/** 终态通知消费（server/ipc.ts 事件分支调用）：受众命中 → runId 去重 →
 *  通知；返回是否弹了通知（未命中/重复/无效身份均 false——日志与测试观测
 *  口）。connId 仅用于去重键隔离（同连接口径），不参与命中判定。 */
export function handleUitestRunFinished(
  connId: string,
  payload: UitestRunFinishedPayload,
  selfMemberId: string | null,
): boolean {
  if (
    selfMemberId === null ||
    !payload.audienceMemberIds.includes(selfMemberId)
  ) {
    return false;
  }
  if (seenRunKey(`${connId}:${payload.runId}`)) return false;
  const { title, body } = buildRunFinishedNotice(payload);
  notify(title, body);
  return true;
}

/** 主进程直发被控端请求面（ipc.ts 以 registry.request 适配注入——本模块
 *  不背注册表依赖） */
export type ServerRequestFn = (
  connId: string,
  method: "GET" | "POST",
  wirePath: string,
) => Promise<{ status: number; body: unknown }>;

/** 本机 memberId 缓存（R104 身份自识别；Review Focus 4）：connId →
 *  memberId。失效挂点在 server/ipc.ts（连接删除/配置保存/server.connected
 *  重连三处） */
const selfMemberIdCache = new Map<string, string>();

/** 本机 memberId（按 connId 缓存）：无缓存 → GET team/info 取 memberId
 *  （AK 有效才回 memberId——join 提示态/请求失败不缓存，下次消费重探）；
 *  命中零请求。通知消费低频（run 终态），探活失败静默归 null。 */
export async function getSelfMemberId(
  connId: string,
  request: ServerRequestFn,
): Promise<string | null> {
  const cached = selfMemberIdCache.get(connId);
  if (cached !== undefined) return cached;
  try {
    const envelope = await request(connId, "GET", ENDPOINTS.team.info);
    const wire = envelope?.body as
      { success?: unknown; data?: { memberId?: unknown } } | undefined;
    const memberId =
      wire?.success === true && typeof wire.data?.memberId === "string"
        ? wire.data.memberId
        : null;
    if (memberId !== null) selfMemberIdCache.set(connId, memberId);
    return memberId;
  } catch {
    return null;
  }
}

/** 缓存失效（ipc.ts 挂点调用）：单连接清除；缺省全清（测试复位） */
export function invalidateSelfMemberId(connId?: string): void {
  if (connId === undefined) {
    selfMemberIdCache.clear();
  } else {
    selfMemberIdCache.delete(connId);
  }
}
