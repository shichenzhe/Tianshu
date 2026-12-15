// PA 批 4c Task 3（2026-12-15）：core 页面事件记录模块单测——page 用带 on 面的
// 替身（vi.fn 注入，事件登记进表、emit 触发，不起真浏览器）：
// - 对话框策略闸 createDialogGate：arm 后执行期间一直有效、release 后的留驻窗
//   （DIALOG_LINGER_MS 内仍是、窗过后 undefined）、arm(undefined) 清掉、disarm
//   立即作废、迟到的 release（令牌不是当前这一次）不动当前策略；
// - 对话框记录面 attachDialogRecording：没有策略缺省取消、步骤策略 accept /
//   dismiss、prompt 接受输入空串而 alert / confirm 不带参数、beforeunload 一律
//   接受、一次连弹两个按序各记一条、处置调用被拒不产生未处理拒绝、环形缓冲
//   DIALOG_BUFFER_MAX 挤出最旧、page 没有 on 面不挂监听；
// - 下载记录面 attachDownloadRecording：{ ts, url, suggestedFilename } 与环形
//   缓冲 DOWNLOAD_BUFFER_MAX 挤出最旧；
// - 两个 matcher 的单轮探测 probeDialog / probeDownload：消息包含匹配、name
//   按 glob 匹配建议文件名、不给 name / 空白串按任意、未命中 diff 逐字；
// - 被缺省取消的提示 describeDismissedDialogs：只看序号在 mark 之后的（mark 是
//   上一次取用时的末条序号）、步骤策略处置的不算、超过 3 个列 3 个加「等」、
//   lead 是文案前导；
// - 缺面判定 eventFaceMissing 与装配入口 attachPageEvents（读取面返回缓冲快照）。
// 全文件 fake timers——留驻窗按 Date.now 判，用例用 advanceTimersByTimeAsync 走
// 墙钟；处置调用的拒绝经 advanceTimersByTimeAsync(0) 落地，未被捕获的拒绝会让
// vitest 整轮红。
// PA 批 4c 终审修复波（2026-12-16）：条目带单调序号 seq（同一驱动内从 1 起，
// 缓冲淘汰不影响）、提示按 seq 取（mark 是上一次末条的序号——缓冲满员后位置与
// 序号脱钩）、lead 文案前导；下载记录面的无 on 面对称用例。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DIALOG_BUFFER_MAX,
  DIALOG_FACE_MISSING,
  DIALOG_LINGER_MS,
  DOWNLOAD_BUFFER_MAX,
  DOWNLOAD_FACE_MISSING,
  attachDialogRecording,
  attachDownloadRecording,
  attachPageEvents,
  createDialogGate,
  describeDismissedDialogs,
  eventFaceMissing,
  probeDialog,
  probeDownload,
} from "./page-events";
import type { UitestDialogEntry, UitestDownloadEntry } from "./page-events";
import type { PlaywrightPageLike } from "./playwright-driver";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function fakeDialog(type = "confirm", message = "消息") {
  return {
    type: vi.fn((): string => type),
    message: vi.fn((): string => message),
    accept: vi.fn(async (_promptText?: string) => {}),
    dismiss: vi.fn(async () => {}),
  };
}
/** 带 on 面的替身页（playwright-driver.test 的 pageWithNetworkEvents 同形） */
function pageWithEvents() {
  const listeners = new Map<string, Array<(arg: unknown) => void>>();
  const page = {
    on: vi.fn((event: string, handler: (arg: unknown) => void) => {
      const list = listeners.get(event) ?? [];
      list.push(handler);
      listeners.set(event, list);
    }),
  };
  return {
    page,
    emit: (event: string, arg: unknown) => {
      for (const h of listeners.get(event) ?? []) h(arg);
    },
  };
}
const dlg = (
  type: string,
  message: string,
  decidedBy: "step" | "default",
  action: "accept" | "dismiss" = "accept",
  seq = 1,
): UitestDialogEntry =>
  ({ ts: 0, seq, type, message, action, decidedBy }) as UitestDialogEntry;
const dl = (suggestedFilename: string): UitestDownloadEntry => ({
  ts: 0,
  url: `blob:http://a/${suggestedFilename}`,
  suggestedFilename,
});
const expectStep = (
  matcher: "dialog" | "download",
  args: Record<string, string | number>,
) => ({ kind: "expect" as const, matcher, args });
const fakeDownload = (name: string, url = `blob:http://a/${name}`) => ({
  url: () => url,
  suggestedFilename: () => name,
});

describe("createDialogGate", () => {
  it("没有策略时 active 是 undefined", () => {
    expect(createDialogGate().active()).toBeUndefined();
  });

  it('arm("accept") 后执行期间一直是 accept；release 后留驻窗内仍是、窗过后 undefined', async () => {
    const gate = createDialogGate();
    const token = gate.arm("accept");
    // 执行期间没有期限——走多久都有效
    await vi.advanceTimersByTimeAsync(DIALOG_LINGER_MS * 6);
    expect(gate.active()).toBe("accept");
    gate.release(token);
    await vi.advanceTimersByTimeAsync(DIALOG_LINGER_MS - 1);
    expect(gate.active()).toBe("accept");
    await vi.advanceTimersByTimeAsync(2);
    expect(gate.active()).toBeUndefined();
  });

  it("arm(undefined) 清掉上一个策略", () => {
    const gate = createDialogGate();
    gate.arm("accept");
    gate.arm(undefined);
    expect(gate.active()).toBeUndefined();
  });

  it("disarm 立即作废（执行中与留驻窗内都作废，之后的 release 不复活）", async () => {
    const gate = createDialogGate();
    const armed = gate.arm("accept");
    gate.disarm();
    expect(gate.active()).toBeUndefined();
    gate.release(armed);
    expect(gate.active()).toBeUndefined();
    const released = gate.arm("dismiss");
    gate.release(released);
    await vi.advanceTimersByTimeAsync(1_000);
    gate.disarm();
    expect(gate.active()).toBeUndefined();
  });

  it("迟到的 release（令牌不是当前这一次）不动当前策略", async () => {
    const gate = createDialogGate();
    const t1 = gate.arm("accept");
    gate.release(t1);
    gate.arm("dismiss");
    gate.release(t1);
    await vi.advanceTimersByTimeAsync(DIALOG_LINGER_MS);
    expect(gate.active()).toBe("dismiss");
  });
});

describe("attachDialogRecording", () => {
  it('没有策略 → 调 dismiss，记录 { type, message, action: "dismiss", decidedBy: "default" }', async () => {
    const { page, emit } = pageWithEvents();
    const buf = attachDialogRecording(page, createDialogGate());
    const dialog = fakeDialog("confirm", "确定删除？");
    emit("dialog", dialog);
    await vi.advanceTimersByTimeAsync(0);
    expect(dialog.dismiss).toHaveBeenCalledTimes(1);
    expect(dialog.accept).not.toHaveBeenCalled();
    // seq 是本驱动内的第一条（从 1 起）
    expect(buf).toEqual([
      {
        ts: Date.now(),
        seq: 1,
        type: "confirm",
        message: "确定删除？",
        action: "dismiss",
        decidedBy: "default",
      },
    ]);
  });

  it('策略 accept → 调 accept 且 decidedBy: "step"；策略 dismiss → 调 dismiss 且 decidedBy: "step"', async () => {
    const { page, emit } = pageWithEvents();
    const gate = createDialogGate();
    const buf = attachDialogRecording(page, gate);
    gate.arm("accept");
    const accepted = fakeDialog("confirm", "确定删除？");
    emit("dialog", accepted);
    gate.arm("dismiss");
    const dismissed = fakeDialog("confirm", "再删一次？");
    emit("dialog", dismissed);
    await vi.advanceTimersByTimeAsync(0);
    expect(accepted.accept).toHaveBeenCalledTimes(1);
    expect(accepted.dismiss).not.toHaveBeenCalled();
    expect(dismissed.dismiss).toHaveBeenCalledTimes(1);
    expect(dismissed.accept).not.toHaveBeenCalled();
    expect(
      buf.map((entry) => [entry.type, entry.action, entry.decidedBy]),
    ).toEqual([
      ["confirm", "accept", "step"],
      ["confirm", "dismiss", "step"],
    ]);
  });

  it("prompt 接受时输入空串；alert / confirm 接受时不带参数", async () => {
    const { page, emit } = pageWithEvents();
    const gate = createDialogGate();
    const buf = attachDialogRecording(page, gate);
    gate.arm("accept");
    const prompt = fakeDialog("prompt", "请输入姓名");
    const alert = fakeDialog("alert", "只是提示");
    const confirm = fakeDialog("confirm", "确定删除？");
    // 四种已知类型之外的取值按 alert 记、按 alert 的形态接受（不带参数）
    const unknown = fakeDialog("something-new", "未来的新框");
    for (const dialog of [prompt, alert, confirm, unknown]) {
      emit("dialog", dialog);
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(prompt.accept).toHaveBeenCalledWith("");
    expect(alert.accept).toHaveBeenCalledWith();
    expect(confirm.accept).toHaveBeenCalledWith();
    expect(unknown.accept).toHaveBeenCalledWith();
    expect(buf.map((entry) => entry.type)).toEqual([
      "prompt",
      "alert",
      "confirm",
      "alert",
    ]);
  });

  it('beforeunload 一律接受——没有策略与策略为 dismiss 都不调 dismiss，记录 type: "beforeunload"、action: "accept"、decidedBy: "default"', async () => {
    const { page, emit } = pageWithEvents();
    const gate = createDialogGate();
    const buf = attachDialogRecording(page, gate);
    const noPolicy = fakeDialog("beforeunload", "");
    emit("dialog", noPolicy);
    gate.arm("dismiss");
    const underDismiss = fakeDialog("beforeunload", "");
    emit("dialog", underDismiss);
    // 策略为 accept 时处置相同，但决定者仍是缺省而非步骤
    gate.arm("accept");
    const underAccept = fakeDialog("beforeunload", "");
    emit("dialog", underAccept);
    await vi.advanceTimersByTimeAsync(0);
    for (const dialog of [noPolicy, underDismiss, underAccept]) {
      expect(dialog.accept).toHaveBeenCalledTimes(1);
      expect(dialog.dismiss).not.toHaveBeenCalled();
    }
    // 三种策略下记录相同：恒接受、决定者恒为缺省；seq 是入缓冲的次序、逐条递增
    expect(buf).toEqual(
      [1, 2, 3].map((seq) => ({
        ts: Date.now(),
        seq,
        type: "beforeunload",
        message: "",
        action: "accept",
        decidedBy: "default",
      })),
    );
  });

  it("一次连弹两个 → 按序各记一条（type / message 逐条对应）", async () => {
    const { page, emit } = pageWithEvents();
    const gate = createDialogGate();
    const buf = attachDialogRecording(page, gate);
    gate.arm("accept");
    const first = fakeDialog("alert", "先提示");
    const second = fakeDialog("confirm", "再确认");
    emit("dialog", first);
    emit("dialog", second);
    await vi.advanceTimersByTimeAsync(0);
    expect(buf.map((entry) => [entry.type, entry.message])).toEqual([
      ["alert", "先提示"],
      ["confirm", "再确认"],
    ]);
    expect(first.accept).toHaveBeenCalledTimes(1);
    expect(second.accept).toHaveBeenCalledTimes(1);
  });

  it("处置调用被拒绝 → 记录仍在、不产生未处理拒绝", async () => {
    const { page, emit } = pageWithEvents();
    const gate = createDialogGate();
    const buf = attachDialogRecording(page, gate);
    // 处置方法给真的拒绝 promise、不经 vi.fn：vi.fn 返回的拒绝 promise 不会被
    // vitest 算作未处理拒绝（实测——mockRejectedValue 的写法下，去掉实现里的
    // .catch 这条用例照样绿），钉不住「不产生未处理拒绝」
    const rejectedAccept = {
      ...fakeDialog("confirm", "确定删除？"),
      accept: () => Promise.reject(new Error("already handled")),
    };
    gate.arm("accept");
    emit("dialog", rejectedAccept);
    gate.disarm();
    const rejectedDismiss = {
      ...fakeDialog("alert", "只是提示"),
      dismiss: () => Promise.reject(new Error("Target closed")),
    };
    emit("dialog", rejectedDismiss);
    await vi.advanceTimersByTimeAsync(0);
    expect(buf.map((entry) => entry.message)).toEqual([
      "确定删除？",
      "只是提示",
    ]);
  });

  it("环形缓冲：超过 DIALOG_BUFFER_MAX 挤掉最旧", async () => {
    const { page, emit } = pageWithEvents();
    const buf = attachDialogRecording(page, createDialogGate());
    for (let i = 1; i <= DIALOG_BUFFER_MAX + 1; i++) {
      emit("dialog", fakeDialog("alert", `第 ${i} 条`));
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(buf).toHaveLength(DIALOG_BUFFER_MAX);
    expect(buf[0]!.message).toBe("第 2 条");
    expect(buf[DIALOG_BUFFER_MAX - 1]!.message).toBe(
      `第 ${DIALOG_BUFFER_MAX + 1} 条`,
    );
  });

  it("条目带单调序号 seq：同一驱动内从 1 起递增，缓冲淘汰旧条目不影响它；另一个驱动重新从 1 起", async () => {
    const first = pageWithEvents();
    const buf = attachDialogRecording(first.page, createDialogGate());
    for (let i = 1; i <= 3; i += 1) {
      first.emit("dialog", fakeDialog("alert", `第 ${i} 条`));
    }
    expect(buf.map((entry) => entry.seq)).toEqual([1, 2, 3]);
    // 压满：第 4–103 条进缓冲后最旧的被淘汰，缓冲里留着第 4–103 条——序号
    // 是入缓冲的次序，不随缓冲条数封顶
    for (let i = 4; i <= DIALOG_BUFFER_MAX + 3; i += 1) {
      first.emit("dialog", fakeDialog("alert", `第 ${i} 条`));
    }
    await vi.advanceTimersByTimeAsync(0);
    expect(buf).toHaveLength(DIALOG_BUFFER_MAX);
    expect(buf.map((entry) => entry.seq)).toEqual(
      Array.from({ length: DIALOG_BUFFER_MAX }, (_, i) => i + 4),
    );
    // 序号按驱动各数各的
    const second = pageWithEvents();
    const secondBuf = attachDialogRecording(second.page, createDialogGate());
    second.emit("dialog", fakeDialog("alert", "另一个驱动"));
    expect(secondBuf.map((entry) => entry.seq)).toEqual([1]);
  });

  it("page 没有 on 面 → 不挂监听、返回空缓冲", () => {
    const page: Pick<PlaywrightPageLike, "on"> = {};
    expect(attachDialogRecording(page, createDialogGate())).toEqual([]);
  });
});

describe("attachDownloadRecording", () => {
  it("download 事件记 { ts, url, suggestedFilename }", async () => {
    const { page, emit } = pageWithEvents();
    const buf = attachDownloadRecording(page);
    const before = Date.now();
    await vi.advanceTimersByTimeAsync(1_500);
    emit("download", fakeDownload("报表.csv", "blob:http://a/b"));
    expect(buf).toEqual([
      { ts: Date.now(), url: "blob:http://a/b", suggestedFilename: "报表.csv" },
    ]);
    expect(buf[0]!.ts).not.toBe(before);
    expect(page.on).toHaveBeenCalledWith("download", expect.any(Function));
  });

  it("环形缓冲：超过 DOWNLOAD_BUFFER_MAX 挤掉最旧", () => {
    const { page, emit } = pageWithEvents();
    const buf = attachDownloadRecording(page);
    for (let i = 1; i <= DOWNLOAD_BUFFER_MAX + 1; i++) {
      emit("download", fakeDownload(`第 ${i} 个.csv`));
    }
    expect(buf).toHaveLength(DOWNLOAD_BUFFER_MAX);
    expect(buf[0]!.suggestedFilename).toBe("第 2 个.csv");
    expect(buf[DOWNLOAD_BUFFER_MAX - 1]!.suggestedFilename).toBe(
      `第 ${DOWNLOAD_BUFFER_MAX + 1} 个.csv`,
    );
  });

  it("page 没有 on 面 → 不挂监听、返回空缓冲、不抛（与对话框记录面对称）", () => {
    const page: Pick<PlaywrightPageLike, "on"> = {};
    expect(attachDownloadRecording(page)).toEqual([]);
  });
});

describe("probeDialog / probeDownload", () => {
  it("dialog：缓冲里有消息包含期望文本的 → passed: true", () => {
    const entries = [
      dlg("confirm", "确定删除？", "default", "dismiss"),
      dlg("alert", "保存成功", "step"),
    ];
    expect(
      probeDialog(entries, expectStep("dialog", { text: "保存" })).passed,
    ).toBe(true);
  });

  it("dialog：没有匹配 → passed: false，diff 列出已出现的对话框", () => {
    const entries = [
      dlg("confirm", "确定删除？", "default"),
      dlg("alert", "只是提示", "default"),
    ];
    expect(
      probeDialog(entries, expectStep("dialog", { text: "保存" })),
    ).toEqual({
      passed: false,
      diff: "期望出现消息包含「保存」的对话框，本次运行内出现 2 个对话框：confirm「确定删除？」、alert「只是提示」",
    });
    // 消息超 60 字符截断加省略号；超过 3 个只列前 3 个、第 4 个起换成「等」
    const long = "长".repeat(61);
    const many = ["a", "b", "c"].map((message) =>
      dlg("alert", message, "default"),
    );
    expect(
      probeDialog(
        [dlg("confirm", long, "default"), ...many],
        expectStep("dialog", { text: "保存" }),
      ),
    ).toEqual({
      passed: false,
      diff: `期望出现消息包含「保存」的对话框，本次运行内出现 4 个对话框：confirm「${"长".repeat(60)}…」、alert「a」、alert「b」等`,
    });
  });

  it("download：不给 name → 任意下载都算；缓冲为空 → failed", () => {
    expect(probeDownload([], expectStep("download", {}))).toEqual({
      passed: false,
      diff: "期望出现文件名匹配「任意」的下载，本次运行内出现 0 个下载",
    });
    const entries = [dl("report.csv"), dl("明细.xlsx")];
    expect(probeDownload(entries, expectStep("download", {})).passed).toBe(
      true,
    );
  });

  it("download：name 按 glob 匹配建议文件名", () => {
    const entries = [dl("report-2026.csv"), dl("明细.xlsx")];
    expect(
      probeDownload(entries, expectStep("download", { name: "report-*.csv" }))
        .passed,
    ).toBe(true);
    expect(
      probeDownload(entries, expectStep("download", { name: "明细.*" })).passed,
    ).toBe(true);
    expect(
      probeDownload(entries, expectStep("download", { name: "*.pdf" })),
    ).toEqual({
      passed: false,
      diff: "期望出现文件名匹配「*.pdf」的下载，本次运行内出现 2 个下载：report-2026.csv、明细.xlsx",
    });
  });

  it("download：name 是空白串 → 按任意", () => {
    expect(
      probeDownload([dl("report.csv")], expectStep("download", { name: "  " }))
        .passed,
    ).toBe(true);
    expect(probeDownload([], expectStep("download", { name: "  " }))).toEqual({
      passed: false,
      diff: "期望出现文件名匹配「任意」的下载，本次运行内出现 0 个下载",
    });
  });
});

describe("describeDismissedDialogs", () => {
  it("没有缺省取消的 → undefined；有 → 文案", () => {
    expect(describeDismissedDialogs([], 0)).toBeUndefined();
    expect(
      describeDismissedDialogs(
        [dlg("confirm", "确定删除？", "default", "accept")],
        0,
      ),
    ).toBeUndefined();
    expect(
      describeDismissedDialogs(
        [dlg("confirm", "确定删除？", "default", "dismiss")],
        0,
      ),
    ).toBe("出现对话框并已取消（未指定 dialog）：confirm「确定删除？」");
  });

  it("步骤策略处置的 dismiss 不算", () => {
    expect(
      describeDismissedDialogs(
        [dlg("confirm", "确定删除？", "step", "dismiss")],
        0,
      ),
    ).toBeUndefined();
  });

  it("只看序号在 mark 之后的", () => {
    const entries = [
      dlg("confirm", "上一步的", "default", "dismiss", 1),
      dlg("alert", "这一步的", "default", "dismiss", 2),
    ];
    expect(describeDismissedDialogs(entries, 1)).toBe(
      "出现对话框并已取消（未指定 dialog）：alert「这一步的」",
    );
    expect(describeDismissedDialogs(entries, 2)).toBeUndefined();
  });

  it("按 seq 取：mark 是上一次末条的序号——缓冲淘汰后条目的位置与序号脱钩，序号在 mark 之后的照常报出", () => {
    // 缓冲满员淘汰后缓冲里是第 99–101 条（位置 0–2），mark 是上一次取用时的
    // 末条序号 100——按位置取（slice(100)）落空，按序号取报出第 101 条
    const entries = [
      dlg("confirm", "第 99 条", "default", "dismiss", 99),
      dlg("confirm", "第 100 条", "default", "dismiss", 100),
      dlg("confirm", "第 101 条", "default", "dismiss", 101),
    ];
    expect(describeDismissedDialogs(entries, 100)).toBe(
      "出现对话框并已取消（未指定 dialog）：confirm「第 101 条」",
    );
    // mark 就是末条的序号 → 没有更新的了
    expect(describeDismissedDialogs(entries, 101)).toBeUndefined();
  });

  it("lead 是文案前导；空串时与不带逐字相同", () => {
    const entries = [dlg("confirm", "迟到的确认", "default", "dismiss", 7)];
    expect(describeDismissedDialogs(entries, 0, "上一步之后")).toBe(
      "上一步之后出现对话框并已取消（未指定 dialog）：confirm「迟到的确认」",
    );
    expect(describeDismissedDialogs(entries, 6, "")).toBe(
      "出现对话框并已取消（未指定 dialog）：confirm「迟到的确认」",
    );
    expect(describeDismissedDialogs(entries, 6)).toBe(
      describeDismissedDialogs(entries, 6, ""),
    );
  });

  it("超过 3 个 → 列 3 个加「等」", () => {
    const entries = ["a", "b", "c", "d", "e"].map((message) =>
      dlg("confirm", message, "default", "dismiss"),
    );
    expect(describeDismissedDialogs(entries, 0)).toBe(
      "出现对话框并已取消（未指定 dialog）：confirm「a」、confirm「b」、confirm「c」等",
    );
    // 恰好 3 个全列、不加「等」
    expect(describeDismissedDialogs(entries.slice(0, 3), 0)).toBe(
      "出现对话框并已取消（未指定 dialog）：confirm「a」、confirm「b」、confirm「c」",
    );
  });
});

describe("eventFaceMissing 与 attachPageEvents", () => {
  it("两个事件 matcher 缺各自的读取面 → 对应文案；面在场或不是事件 matcher → null", () => {
    // 两个缺面文案逐字（既有 playwright-driver 用例钉着同样的串）
    expect(DIALOG_FACE_MISSING).toBe(
      "当前驱动不支持 dialog 断言（需对话框记录面）",
    );
    expect(DOWNLOAD_FACE_MISSING).toBe(
      "当前驱动不支持 download 断言（需下载记录面）",
    );
    expect(eventFaceMissing("dialog", {})).toBe(DIALOG_FACE_MISSING);
    expect(eventFaceMissing("download", {})).toBe(DOWNLOAD_FACE_MISSING);
    // 各看各的面：另一面在场不算
    expect(eventFaceMissing("dialog", { downloads: () => [] })).toBe(
      DIALOG_FACE_MISSING,
    );
    expect(eventFaceMissing("download", { dialogs: () => [] })).toBe(
      DOWNLOAD_FACE_MISSING,
    );
    expect(eventFaceMissing("dialog", { dialogs: () => [] })).toBeNull();
    expect(eventFaceMissing("download", { downloads: () => [] })).toBeNull();
    expect(eventFaceMissing("text", {})).toBeNull();
    expect(eventFaceMissing("screenshot", {})).toBeNull();
  });

  it("attachPageEvents：有 on 面时读取面返回缓冲快照（改快照不影响缓冲）；没有 on 面时 readers 是 {}", async () => {
    const { page, emit } = pageWithEvents();
    const { gate, readers } = attachPageEvents(page);
    expect(page.on).toHaveBeenCalledWith("dialog", expect.any(Function));
    expect(page.on).toHaveBeenCalledWith("download", expect.any(Function));
    gate.arm("accept");
    emit("dialog", fakeDialog("confirm", "确定删除？"));
    emit("download", fakeDownload("报表.csv"));
    await vi.advanceTimersByTimeAsync(0);
    const dialogSnap = readers.dialogs!();
    const downloadSnap = readers.downloads!();
    expect(dialogSnap).toHaveLength(1);
    expect(downloadSnap).toEqual([
      {
        ts: Date.now(),
        url: "blob:http://a/报表.csv",
        suggestedFilename: "报表.csv",
      },
    ]);
    // 改快照不影响缓冲；每次读取是新快照
    dialogSnap.length = 0;
    downloadSnap.pop();
    expect(readers.dialogs!()).toHaveLength(1);
    expect(readers.downloads!()).toHaveLength(1);
    expect(readers.dialogs!()).not.toBe(dialogSnap);

    // 缓冲与策略闸随每次 attachPageEvents 新建——不跨驱动（运行期范围）
    const second = attachPageEvents(page);
    expect(second.gate.active()).toBeUndefined();
    expect(second.readers.dialogs!()).toEqual([]);
    expect(second.readers.downloads!()).toEqual([]);

    const bare = attachPageEvents({});
    expect(bare.readers).toEqual({});
  });
});
