/**
 * uitest PA 批 4c（2026-12-15）Task 3：页面事件记录模块——对话框与下载的
 * 环形缓冲记录、act 步的对话框策略闸（含留驻窗）、expect 的 dialog /
 * download 两个 matcher 的单轮探测、「被缺省取消」的提示文案与两个
 * matcher 的缺面文案。装配细节都在这里，playwright-driver 只接线
 * （attachPageEvents 是驱动装配层的唯一入口）；runner 的通过步提示消费
 * describeDismissedDialogs。三条设计前提（计划期真页面实测，Windows 版
 * chromium-1255 / playwright-core 1.65.1）：
 * - 常驻 dialog 监听必须每弹必处置：页面注册了监听却既不接受也不取消时
 *   页面被卡住（locator.click() 一直等到超时，期间读页面文本也超时；
 *   事后 dismiss() 页面才继续）。监听因此对每个框都先记一条再处置；处置
 *   调用被拒（页面已关、框已被同一页面上的另一份监听处置）只吞不抛。
 * - beforeunload 一律接受：页面注册了 onbeforeunload 时——无监听（本批
 *   之前的形态）站内跳转、脚本跳转、goto 离开都照常、不产生 dialog 事件；
 *   常驻监听下取消它会挡跳转（停在原页，goto 抛 net::ERR_ABORTED），接受
 *   才与无监听时一致。它照常进缓冲（type: "beforeunload"、action:
 *   "accept"、decidedBy: "default"），步骤的 dialog 策略不碰它。
 * - 缓冲是运行期范围的：expect dialog / download 的语义是「本次运行内
 *   出现过匹配的」，不做到步序敏感；缓冲与策略闸随 attachPageEvents 的
 *   一次调用建、随驱动废，不跨运行。
 * 对 playwright-driver 与 schema 只有类型依赖（import type）；唯一的值导入
 * 是 netmock 的 globToRegExp（download 的 args.name 与 netMock 同方言）。
 */
import type { PlaywrightPageLike } from "./playwright-driver";
import type { ActDialog, UitestStep } from "./schema";
import { globToRegExp } from "./netmock";

/** 对话框的四种类型（playwright Dialog.type() 的已知取值） */
export type UitestDialogType = "alert" | "confirm" | "prompt" | "beforeunload";

/** 对话框记录条目：seq 是本驱动内的单调序号（入缓冲时赋值、从 1 起——环形
 *  缓冲淘汰旧条目不影响它，取用方以它为游标：缓冲满员后仍能分清「报过
 *   的」与「新来的」）；action 是对它做了什么，decidedBy 是谁决定的——step =
 *  正在执行（或留驻窗内）的 act 步的 dialog 策略，default = 没有策略时的
 *  缺省取消；beforeunload 恒为 default（见头注释） */
export interface UitestDialogEntry {
  ts: number;
  seq: number;
  type: UitestDialogType;
  message: string;
  action: "accept" | "dismiss";
  decidedBy: "step" | "default";
}

/** 下载记录条目——事件标志下载开始、不等下载完成；suggestedFilename 是
 *  浏览器给的建议文件名（Content-Disposition / download 属性 / blob 的） */
export interface UitestDownloadEntry {
  ts: number;
  url: string;
  suggestedFilename: string;
}

/** playwright Dialog 裁剪的最小消费面（真实 Dialog / 测试替身同形） */
export interface UitestDialogLike {
  type(): string;
  message(): string;
  accept(promptText?: string): Promise<void>;
  dismiss(): Promise<void>;
}

/** playwright Download 裁剪的最小消费面（两个同步读取方法） */
export interface UitestDownloadLike {
  url(): string;
  suggestedFilename(): string;
}

/** 页面事件读取面（照 network 先例的可选读取面）：缺省 undefined = 驱动
 *  无对应记录面，两个事件 matcher 的步快速失败指名（eventFaceMissing） */
export interface PageEventReaders {
  dialogs?: () => UitestDialogEntry[];
  downloads?: () => UitestDownloadEntry[];
}

/**
 * act 步的对话框策略闸：arm 记下本步的策略并返回令牌（undefined 即清掉
 * 上一步的）；release 让当前这一次在步末进入留驻窗（令牌不是当前这一次的
 * 不动——上一个 act 步超时后在后台晚到的 release 改不了这一步的策略）；
 * disarm 立即作废（goto 步一开始）；active 返回仍在有效期的策略。
 */
export interface DialogGate {
  arm(action: ActDialog | undefined): number;
  release(token: number): void;
  disarm(): void;
  active(): ActDialog | undefined;
}

/** 对话框记录环形缓冲容量（超出挤掉最旧——有界内存） */
export const DIALOG_BUFFER_MAX = 100;
/** 下载记录环形缓冲容量（同上） */
export const DOWNLOAD_BUFFER_MAX = 100;
/**
 * 对话框策略的留驻窗（ms）：act 步结束后其 dialog 再生效这么久——点击之后
 * 才异步弹出的确认框（经接口请求才回）出现在 click 返回之后，只在步骤
 * 执行期间生效的策略够不着它；下一个 act 步（不论带不带 dialog）或 goto
 * 步一开始即作废。代价：步骤结束后这段时间内出现的无关弹窗按这一步的
 * 策略处置
 */
export const DIALOG_LINGER_MS = 10_000;
/** expect dialog / download 缺记录面的文案——驱动 expectStep 的缺面预检
 *  （抛错）与 eventFaceMissing 共用一份（既有 playwright-driver 用例钉着
 *  同样的串） */
export const DIALOG_FACE_MISSING =
  "当前驱动不支持 dialog 断言（需对话框记录面）";
export const DOWNLOAD_FACE_MISSING =
  "当前驱动不支持 download 断言（需下载记录面）";

type ExpectStep = Extract<UitestStep, { kind: "expect" }>;
/** 单轮探测结果（正向匹配；diff 人类可读实际 vs 预期——与驱动 CheckResult 同形） */
type ProbeResult = { passed: boolean; diff: string };
/** 未命中文案与提示里最多列几条，超出加「等」 */
const LIST_MAX = 3;
/** 对话框消息在文案里的截断长度（字符） */
const MESSAGE_CHARS = 60;

/** 环形缓冲入队：满了先挤掉最旧的一条 */
export function pushCapped<T>(buf: T[], entry: T, max: number): void {
  if (buf.length >= max) buf.shift();
  buf.push(entry);
}

/** 闸里当前这份策略：expiresAt 是失效时刻（执行中 = Infinity，release 后 =
 *  当时墙钟 + DIALOG_LINGER_MS）；token 供 release 认主 */
interface ArmedDialog {
  action: ActDialog;
  expiresAt: number;
  token: number;
}

/** 这份策略是否仍在有效期：没被顶掉 / 作废，且留驻窗没过（执行中无期限） */
function isLive(armed: ArmedDialog | undefined): armed is ArmedDialog {
  return armed !== undefined && Date.now() < armed.expiresAt;
}

/** 一次 arm 落下的那份策略；action 为 undefined 即「没有策略」 */
function armedPolicy(
  action: ActDialog | undefined,
  token: number,
): ArmedDialog | undefined {
  return action === undefined
    ? undefined
    : { action, expiresAt: Infinity, token };
}

/**
 * 建 act 步的对话框策略闸（四个方法的语义见 DialogGate）。有效期按墙钟
 * 判、不挂定时器——留驻窗过后没有回调要跑，只是 active() 不再认它。
 */
export function createDialogGate(): DialogGate {
  let armed: ArmedDialog | undefined;
  let nextToken = 1;
  return {
    arm: (action) => {
      armed = armedPolicy(action, nextToken);
      return nextToken++;
    },
    release: (token) => {
      if (isLive(armed) && armed.token === token) {
        armed.expiresAt = Date.now() + DIALOG_LINGER_MS;
      }
    },
    disarm: () => {
      armed = undefined;
    },
    active: () => (isLive(armed) ? armed.action : undefined),
  };
}

/** dialog.type() 收窄到四种已知类型：playwright 1.65.1 的对话框只有这四种，
 *  出现别的取值（未来新增）按 alert 记——接受时不带参数，是最保守的处置 */
function dialogTypeOf(type: string): UitestDialogType {
  return type === "confirm" || type === "prompt" || type === "beforeunload"
    ? type
    : "alert";
}

/**
 * 定下一个对话框的记录条目（seq 是它在本驱动缓冲里的序号）：beforeunload
 *  恒接受、记缺省（见头注释）；其余看闸里当前有效的步骤策略——有就按它处置
 *  （decidedBy: "step"），没有按缺省取消（decidedBy: "default"——维持
 *  Playwright 无监听时的缺省）。
 */
function decideDialogEntry(
  dialog: UitestDialogLike,
  gate: DialogGate,
  seq: number,
): UitestDialogEntry {
  const type = dialogTypeOf(dialog.type());
  const base = {
    ts: Date.now(),
    seq,
    type,
    message: dialog.message(),
  };
  if (type === "beforeunload") {
    return { ...base, action: "accept", decidedBy: "default" };
  }
  const policy = gate.active();
  return {
    ...base,
    action: policy ?? "dismiss",
    decidedBy: policy === undefined ? "default" : "step",
  };
}

/** 处置一个对话框：按条目记下的 action 调 accept / dismiss；prompt 接受时
 *  带 promptText（空串——页面拿到 ""，dismiss 才是 null），alert / confirm
 *  接受不带参数 */
function settleDialog(
  dialog: UitestDialogLike,
  entry: UitestDialogEntry,
): Promise<void> {
  if (entry.action === "dismiss") return dialog.dismiss();
  return entry.type === "prompt" ? dialog.accept("") : dialog.accept();
}

/**
 * 对话框记录面：挂常驻 dialog 监听，每次出现先按策略定条目入环形缓冲
 * （容量 DIALOG_BUFFER_MAX；seq 按入缓冲次序从 1 起单调递增、每个驱动各数
 * 各的——淘汰旧条目不动它），再处置（每弹必处置——见头注释）。处置调用
 * 被拒只吞不抛。page 没有 on 面时返回空数组、不挂监听。返回活缓冲引用
 * ——读取面以快照拷贝暴露（attachPageEvents）。
 */
export function attachDialogRecording(
  page: Pick<PlaywrightPageLike, "on">,
  gate: DialogGate,
): UitestDialogEntry[] {
  if (page.on === undefined) return [];
  const buf: UitestDialogEntry[] = [];
  let nextSeq = 1;
  page.on("dialog", (arg) => {
    const dialog = arg as UitestDialogLike;
    const entry = decideDialogEntry(dialog, gate, nextSeq);
    nextSeq += 1;
    pushCapped(buf, entry, DIALOG_BUFFER_MAX);
    settleDialog(dialog, entry).catch(() => {
      // 页面已关或框已被同一页面上的另一份监听处置时会拒绝——记录已入
      // 缓冲，一次处置失败不值得未处理拒绝拖垮整个 run（照网络记录面
      // 配对失败的处理）
    });
  });
  return buf;
}

/**
 * 下载记录面：挂常驻 download 监听，每次下载开始记 { ts, url,
 * suggestedFilename } 入环形缓冲（容量 DOWNLOAD_BUFFER_MAX）。page 没有
 * on 面时返回空数组、不挂监听。返回活缓冲引用——读取面以快照拷贝暴露。
 */
export function attachDownloadRecording(
  page: Pick<PlaywrightPageLike, "on">,
): UitestDownloadEntry[] {
  if (page.on === undefined) return [];
  const buf: UitestDownloadEntry[] = [];
  page.on("download", (arg) => {
    const download = arg as UitestDownloadLike;
    pushCapped(
      buf,
      {
        ts: Date.now(),
        url: download.url(),
        suggestedFilename: download.suggestedFilename(),
      },
      DOWNLOAD_BUFFER_MAX,
    );
  });
  return buf;
}

/**
 * 驱动装配层的唯一入口：建策略闸、挂两个常驻监听；有 on 面时 readers 的
 * 两个读取面返回缓冲快照（改快照不影响缓冲），没有时 readers 是 {}——
 * 两个读取面缺席即「驱动无记录面」（eventFaceMissing 据此判定）。
 */
export function attachPageEvents(page: Pick<PlaywrightPageLike, "on">): {
  gate: DialogGate;
  readers: PageEventReaders;
} {
  const gate = createDialogGate();
  if (page.on === undefined) return { gate, readers: {} };
  const dialogsBuf = attachDialogRecording(page, gate);
  const downloadsBuf = attachDownloadRecording(page);
  return {
    gate,
    readers: {
      dialogs: () => [...dialogsBuf],
      downloads: () => [...downloadsBuf],
    },
  };
}

/** 两个事件 matcher 缺各自读取面时的文案（驱动 expectStep 进轮询前快速抛
 *  错）；面在场、或不是事件 matcher → null */
export function eventFaceMissing(
  matcher: ExpectStep["matcher"],
  readers: PageEventReaders,
): string | null {
  if (matcher === "dialog") {
    return readers.dialogs === undefined ? DIALOG_FACE_MISSING : null;
  }
  if (matcher === "download") {
    return readers.downloads === undefined ? DOWNLOAD_FACE_MISSING : null;
  }
  return null;
}

/** 对话框条目在文案里的写法：confirm「确定删除？」；消息超 MESSAGE_CHARS
 *  字符截断加省略号 */
function dialogLabel(entry: UitestDialogEntry): string {
  const message =
    entry.message.length > MESSAGE_CHARS
      ? `${entry.message.slice(0, MESSAGE_CHARS)}…`
      : entry.message;
  return `${entry.type}「${message}」`;
}

/** 最多列 LIST_MAX 条（顿号分隔），超出在末尾加「等」 */
function listCapped(items: string[]): string {
  const listed = items.slice(0, LIST_MAX).join("、");
  return items.length > LIST_MAX ? `${listed}等` : listed;
}

/** 两个事件 matcher 的未命中文案（共用）：期望 + 「本次运行内出现 N 个…」，
 *  有记录时最多列 3 条（listCapped） */
function missDiff(expected: string, noun: string, items: string[]): string {
  const head = `期望出现${expected}，本次运行内出现 ${items.length} 个${noun}`;
  return items.length === 0 ? head : `${head}：${listCapped(items)}`;
}

/** 单轮探测的结果：命中即通过（diff 为空），未命中出未命中文案 */
function probeResult(
  hit: boolean,
  expected: string,
  noun: string,
  items: string[],
): ProbeResult {
  return hit
    ? { passed: true, diff: "" }
    : { passed: false, diff: missDiff(expected, noun, items) };
}

/** expect dialog 的单轮探测：缓冲里有消息包含 args.text 的对话框即通过
 *  （缓冲是运行期范围的，不看步序）；未命中 diff 列出已出现的对话框 */
export function probeDialog(
  entries: UitestDialogEntry[],
  step: ExpectStep,
): ProbeResult {
  const expected = String(step.args.text);
  const hit = entries.some((entry) => entry.message.includes(expected));
  return probeResult(
    hit,
    `消息包含「${expected}」的对话框`,
    "对话框",
    entries.map(dialogLabel),
  );
}

/** expect download 的单轮探测：args.name 是建议文件名的 glob（与 netMock
 *  同方言——* 不跨 /、** 跨、没有 ?），缺省 / 空白串按任意；有任一命中
 *  即通过，未命中 diff 列出已出现的下载 */
export function probeDownload(
  entries: UitestDownloadEntry[],
  step: ExpectStep,
): ProbeResult {
  const name = String(step.args.name ?? "").trim();
  const re = name === "" ? undefined : globToRegExp(name);
  const names = entries.map((entry) => entry.suggestedFilename);
  const hit = names.some((file) => re === undefined || re.test(file));
  return probeResult(
    hit,
    `文件名匹配「${name === "" ? "任意" : name}」的下载`,
    "下载",
    names,
  );
}

/** 被缺省取消的提示：entries 里序号在 mark 之后的（mark 是上一次取用时的
 *  末条序号——按序号取，缓冲满员淘汰旧条目后仍成立）由缺省取消的对话框 →
 *  出现对话框并已取消（未指定 dialog）：confirm「确定删除？」；没有为
 *  undefined。lead 是文案前导（会话工具的迟到提示用它点明「上一步之后」；
 *  空串时文案与不带前导逐字相同）。步骤策略处置的（decidedBy: "step"）
 *  不算——那是用例的本意。最多列 3 条、超出加「等」 */
export function describeDismissedDialogs(
  entries: UitestDialogEntry[],
  mark: number,
  lead = "",
): string | undefined {
  const dismissed = entries.filter(
    (entry) =>
      entry.seq > mark &&
      entry.decidedBy === "default" &&
      entry.action === "dismiss",
  );
  if (dismissed.length === 0) return undefined;
  return `${lead}出现对话框并已取消（未指定 dialog）：${listCapped(
    dismissed.map(dialogLabel),
  )}`;
}
