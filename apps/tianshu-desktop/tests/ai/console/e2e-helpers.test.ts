/**
 * e2e-helpers 的 spawnScan：等待握手行超时时的报错（2026-12-13）。
 *
 * 背景：server E2E 偶发「直连链路 等待握手超时（60000ms）」——服务端进程
 * 活着，却没在 60 秒内打出握手行。报错此前只带 stderr 尾部，看不到 stdout
 * 上已经出了哪些启动日志，卡在哪一阶段无从判断。这里钉住两点：报错同时
 * 带 stdout 尾部与 stderr 尾部（Nest 日志里的 ANSI 颜色码去掉）；stdout
 * 尾部有长度上限（只留最后一段）。
 *
 * 用替身子进程（EventEmitter + 两条 PassThrough）与假计时器——不真的起
 * 进程，也不真等满超时时长。
 */
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOOT_TIMEOUT_MS, spawnScan } from "./e2e-helpers";

const spawnMock = vi.hoisted(() => vi.fn());
vi.mock("node:child_process", () => ({ spawn: spawnMock }));

type FakeChild = EventEmitter & {
  stdout: PassThrough;
  stderr: PassThrough;
  kill: ReturnType<typeof vi.fn>;
  exitCode: null;
};

function fakeChild(): FakeChild {
  const child = new EventEmitter() as unknown as FakeChild;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = vi.fn();
  child.exitCode = null;
  return child;
}

/** 起 spawnScan、写完子进程输出、把计时器推到超时，返回被拒的错误；顺带
 *  核对计时器确实按 BOOT_TIMEOUT_MS 走——差 1ms 时还没放弃 */
async function timeOutWaiting(
  child: FakeChild,
  write: () => void,
): Promise<Error> {
  spawnMock.mockReturnValue(child);
  const pending = spawnScan("node", ["x"], /^TIANSHU_HANDSHAKE /, {});
  const settled = pending.then(
    () => null,
    (error: Error) => error,
  );
  write();
  await vi.advanceTimersByTimeAsync(BOOT_TIMEOUT_MS - 1);
  expect(child.kill).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  const error = await settled;
  if (!(error instanceof Error)) throw new Error("spawnScan 应以超时拒绝");
  return error;
}

describe("spawnScan 等待超时的报错", () => {
  afterEach(() => {
    vi.useRealTimers();
    spawnMock.mockReset();
  });

  it("同时带子进程 stdout 与 stderr 的尾部，stdout 上的 ANSI 颜色码去掉", async () => {
    vi.useFakeTimers();
    const child = fakeChild();
    const error = await timeOutWaiting(child, () => {
      child.stdout.write("[Nest] Starting Nest application...\n");
      child.stdout.write(
        "\u001B[32m[Nest]\u001B[39m PrismaModule dependencies initialized\n",
      );
      child.stderr.write("fastify deprecation warning\n");
    });
    expect(error.message).toContain(
      `等待 /^TIANSHU_HANDSHAKE / 超时（${BOOT_TIMEOUT_MS}ms）`,
    );
    expect(error.message).toContain(
      "stdout 尾部：[Nest] Starting Nest application...\n[Nest] PrismaModule dependencies initialized\n",
    );
    expect(error.message).not.toContain("\u001B[");
    expect(error.message).toContain("stderr 尾部：fastify deprecation warning");
    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("stdout 尾部只留最后一段——更早的输出被截掉", async () => {
    vi.useFakeTimers();
    const child = fakeChild();
    // 早期行总长约 3000 字符：在 spawnScan 自留的 4000 字符窗口之内（否则
    // 被窗口先截掉，这一条就不是在钉报错里的尾部上限），在报错带的 1200 之外
    const error = await timeOutWaiting(child, () => {
      child.stdout.write(`早期日志 ${"x".repeat(3000)}\n`);
      child.stdout.write("最后一行启动日志\n");
    });
    expect(error.message).toContain("最后一行启动日志");
    expect(error.message).not.toContain("早期日志");
  });
});
