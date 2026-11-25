/**
 * B1 批 Task 2：一次性 loopback 换码 server——随机端口仅绑 127.0.0.1、
 * 回调 state 校验（防 CSRF 换码）、code 缺失 400 仍等待、10 分钟超时、
 * 完成/超时即关、close 幂等。用真实 http server + fetch 触发回调验证。
 */
import { describe, expect, it, vi } from "vitest";
import {
  MCP_LOOPBACK_TIMEOUT_MS,
  startMcpLoopbackServer,
} from "../../electron/domains/ai/agent/mcp-loopback";

const STATE = "st-abc123";

describe("startMcpLoopbackServer", () => {
  it("随机端口仅绑 127.0.0.1，redirectUrl 为 /callback 形态", async () => {
    const server = await startMcpLoopbackServer({ expectedState: STATE });
    expect(server.redirectUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    await server.close();
  });

  it("正确 state 回调：waitForCode 收 code+state，响应 200，一次性关停", async () => {
    const server = await startMcpLoopbackServer({ expectedState: STATE });
    const waiting = server.waitForCode();
    const res = await fetch(
      `${server.redirectUrl}?code=authcode-1&state=${STATE}`,
    );
    expect(res.status).toBe(200);
    expect(await waiting).toEqual({ code: "authcode-1", state: STATE });
    // 一次性：完成后 server 已关，再 fetch 连接被拒
    await expect(
      fetch(`${server.redirectUrl}?code=x&state=${STATE}`),
    ).rejects.toThrow();
    await expect(server.close()).resolves.toBeUndefined();
  });

  it("state 不符：响应 400 不换码，waitForCode 继续等待正确回调", async () => {
    const server = await startMcpLoopbackServer({ expectedState: STATE });
    const waiting = server.waitForCode();
    const bad = await fetch(
      `${server.redirectUrl}?code=evil&state=csrf-forged`,
    );
    expect(bad.status).toBe(400);
    const missing = await fetch(`${server.redirectUrl}?state=${STATE}`);
    expect(missing.status).toBe(400);
    // 仍挂起（微任务呼吸后未决）
    const pending = Promise.race([
      waiting.then(() => "settled"),
      new Promise((r) => setTimeout(() => r("pending"), 50)),
    ]);
    await new Promise((r) => setTimeout(r, 80));
    expect(await pending).toBe("pending");
    const res = await fetch(
      `${server.redirectUrl}?code=authcode-2&state=${STATE}`,
    );
    expect(res.status).toBe(200);
    expect(await waiting).toEqual({ code: "authcode-2", state: STATE });
    await server.close();
  });

  it("超时：waitForCode 拒绝并自动关停", async () => {
    vi.useFakeTimers();
    try {
      const server = await startMcpLoopbackServer({
        expectedState: STATE,
        timeoutMs: 5_000,
      });
      const waiting = server.waitForCode();
      const assertion = expect(waiting).rejects.toThrow(
        /授权超时|MCP_OAUTH_TIMEOUT/,
      );
      await vi.advanceTimersByTimeAsync(5_100);
      await assertion;
      await expect(
        fetch(`${server.redirectUrl}?code=x&state=${STATE}`),
      ).rejects.toThrow();
    } finally {
      vi.useRealTimers();
    }
  });

  it("close 幂等且使挂起的 waitForCode 拒绝（主动中止语义）", async () => {
    const server = await startMcpLoopbackServer({ expectedState: STATE });
    const waiting = server.waitForCode();
    await server.close();
    await server.close();
    await expect(waiting).rejects.toThrow();
  });

  it("默认超时为 10 分钟", () => {
    expect(MCP_LOOPBACK_TIMEOUT_MS).toBe(10 * 60 * 1000);
  });
});
