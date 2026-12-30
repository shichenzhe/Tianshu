/**
 * direct-transport 成员 AK 头钉测（2026-12-30 移动端接入批：团队面第二
 * 凭证出站面——桌面 R45 双头并存在场同语义）。expo/fetch mock：request
 * 的 res.json() 与 SSE 建流的 res.body 缺席自愈（SSE 拿不到 body → 抛 →
 * 退避；close() 的 closed 旗标兜住迟到重连）。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.hoisted(() => vi.fn());

vi.mock("expo/fetch", () => ({ fetch: fetchMock }));

import { createDirectTransport } from "./direct-transport";

function okResponse(): unknown {
  return {
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: {} }),
  };
}

describe("direct-transport 成员 AK 头（团队面第二凭证）", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("配置带 memberAk：Authorization 之外补 x-tianshu-member 头（双头并存在场，R45）", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const t = createDirectTransport({
      baseUrl: "http://127.0.0.1:8787",
      token: "tk",
      memberAk: "ak-direct",
    });
    const res = await t.request("GET", "info");
    expect(res.status).toBe(200);
    const headers = fetchMock.mock.calls.find(
      ([, init]) =>
        (init as { headers?: Record<string, string> }).headers?.Authorization,
    )?.[1] as { headers: Record<string, string> };
    expect(headers.headers.Authorization).toBe("Bearer tk");
    expect(headers.headers["x-tianshu-member"]).toBe("ak-direct");
    t.close();
  });

  it("配置缺省：请求头不带 x-tianshu-member 键（未注册连接两向降级零噪音）", async () => {
    fetchMock.mockResolvedValue(okResponse());
    const t = createDirectTransport({
      baseUrl: "http://127.0.0.1:8787",
      token: "tk",
    });
    await t.request("GET", "info");
    const headers = fetchMock.mock.calls.find(
      ([, init]) =>
        (init as { headers?: Record<string, string> }).headers?.Authorization,
    )?.[1] as { headers: Record<string, string> };
    expect(headers.headers).not.toHaveProperty("x-tianshu-member");
    t.close();
  });
});
