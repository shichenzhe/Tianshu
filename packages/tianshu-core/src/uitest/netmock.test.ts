import { describe, expect, it } from "vitest";
import { globToRegExp, harToNetMocks } from "./netmock";

describe("globToRegExp（批内裁定 4）", () => {
  it("无通配符 = 完整 url 精确全等", () => {
    const re = globToRegExp("https://api.x.com/users");
    expect(re.test("https://api.x.com/users")).toBe(true);
    expect(re.test("https://api.x.com/users/1")).toBe(false);
    expect(re.test("https://api.x.com/users?a=1")).toBe(false);
  });
  it("* = 非 / 任意（单段）", () => {
    const re = globToRegExp("https://api.x.com/*/detail");
    expect(re.test("https://api.x.com/users/detail")).toBe(true);
    expect(re.test("https://api.x.com/a/b/detail")).toBe(false);
  });
  it("** = 任意含 /", () => {
    const re = globToRegExp("**/api/users");
    expect(re.test("https://h.com/api/users")).toBe(true);
    expect(re.test("https://h.com/v2/api/users")).toBe(true);
    expect(re.test("https://h.com/api/users/1")).toBe(false);
  });
  it("正则元字符转义（${...}. 等）", () => {
    const re = globToRegExp("https://x.com/p$(id).json");
    expect(re.test("https://x.com/p$(id).json")).toBe(true);
    expect(re.test("https://x.com/pX(id).json")).toBe(false);
  });
  it(". 转义负向（a.b 不匹配 aXb）", () => {
    const re = globToRegExp("a.b");
    expect(re.test("a.b")).toBe(true);
    expect(re.test("aXb")).toBe(false);
  });
});

describe("harToNetMocks（裁定 5）", () => {
  const entry = (over: Record<string, unknown> = {}) =>
    JSON.stringify({
      log: {
        entries: [
          {
            request: { method: "GET", url: "https://api.x.com/a" },
            response: {
              status: 200,
              headers: [{ name: "content-type", value: "application/json" }],
              content: { text: '{"v":1}', size: 7 },
              ...((over as { response?: unknown }).response ?? {}),
            },
            ...over,
          },
        ],
      },
    });
  it("常规条目转精确 mock（method/status/headers/body）", () => {
    const r = harToNetMocks(entry());
    expect(r.skipped).toBe(0);
    expect(r.mocks).toHaveLength(1);
    expect(r.mocks[0]).toMatchObject({
      urlPattern: "https://api.x.com/a",
      method: "GET",
      respond: { status: 200, body: '{"v":1}' },
    });
  });
  it("base64 content 透传（body 原样 + bodyBase64:true）", () => {
    const r = harToNetMocks(
      JSON.stringify({
        log: {
          entries: [
            {
              request: { method: "GET", url: "https://api.x.com/b" },
              response: {
                status: 200,
                headers: [],
                content: {
                  text: Buffer.from("hi").toString("base64"),
                  encoding: "base64",
                },
              },
            },
          ],
        },
      }),
    );
    expect(r.mocks[0]?.respond?.bodyBase64).toBe(true);
    expect(r.mocks[0]?.respond?.body).toBe(
      Buffer.from("hi").toString("base64"),
    );
  });
  it("body 边界闸（EN8/P3-1 对齐 1e6）：恰 1_000_000 放行、1_000_001 跳过", () => {
    const edge = "x".repeat(1_000_000);
    const over = "x".repeat(1_000_001);
    const r = harToNetMocks(
      JSON.stringify({
        log: {
          entries: [
            {
              request: { method: "GET", url: "https://api.x.com/over" },
              response: { status: 200, headers: [], content: { text: over } },
            },
            {
              request: { method: "GET", url: "https://api.x.com/edge" },
              response: { status: 200, headers: [], content: { text: edge } },
            },
          ],
        },
      }),
    );
    expect(r.skipped).toBe(1);
    expect(r.mocks).toHaveLength(1);
    expect(r.mocks[0]?.urlPattern).toBe("https://api.x.com/edge");
  });
  it("无响应条目（status 缺失）跳过", () => {
    const r = harToNetMocks(
      JSON.stringify({
        log: {
          entries: [
            {
              request: { method: "GET", url: "https://api.x.com/nr" },
              response: {},
            },
          ],
        },
      }),
    );
    expect(r.skipped).toBe(1);
    expect(r.mocks).toHaveLength(0);
  });
  it("非法 JSON 抛可读错误", () => {
    expect(() => harToNetMocks("not-json")).toThrow();
  });
});
