/**
 * hook HTTP 执行器单测（HK 批，spec §5.7）：方法 / 头 / 体、2xx 成功、
 * 4xx·5xx 阻断、其余状态非阻断错误、超时与外部中止的区分、网络错误、
 * 响应体 256 KB 截断；header 值的环境变量展开（裁定 R29）与 content-type
 * 的优先序。
 */
import { describe, expect, it, vi } from "vitest";
import { createHttpExecutor } from "./http-executor";
import type { HookExecutionInput } from "./runner";

const input = (signal?: AbortSignal): HookExecutionInput => ({
  def: {
    event: "Stop",
    matcher: null,
    type: "http",
    target: "https://example.internal/hook",
    rawTarget: "https://example.internal/hook",
    headers: { Authorization: "Bearer t" },
    timeoutMs: 200,
    async: false,
    description: null,
    scope: "user",
    configPath: "/u/settings.json",
    cwd: "/w",
    slot: "s",
    fingerprint: "fp",
  },
  payload: '{"hook_event_name":"Stop"}',
  cwd: "/w",
  env: {},
  signal,
});

describe("createHttpExecutor", () => {
  it("POST + JSON content-type + 自定义头；响应体作 stdout；exitCode 记状态码", async () => {
    const fetchSpy = vi.fn(
      async () => new Response("all good", { status: 201 }),
    );
    const result = await createHttpExecutor({ fetch: fetchSpy as never })(
      input(),
    );
    expect(result).toEqual({
      outcome: "success",
      exitCode: 201,
      stdout: "all good",
      stderr: "",
    });
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://example.internal/hook");
    expect(init).toMatchObject({
      method: "POST",
      body: '{"hook_event_name":"Stop"}',
    });
    // 不跟随重定向（裁定 R38）：已批准 URL 不得经 307/308 把载荷发往别的主机
    expect(init.redirect).toBe("error");
    expect(init.headers).toEqual({
      "content-type": "application/json",
      Authorization: "Bearer t",
    });
  });

  it("header 值里的 ${VAR} 在发送时取自环境（裁定 R29）；任一变量未设置 → error 且不发送", async () => {
    const fetchSpy = vi.fn(async () => new Response("ok", { status: 200 }));
    const executor = createHttpExecutor({ fetch: fetchSpy as never });
    const withEnv = input();
    withEnv.def = {
      ...withEnv.def,
      headers: {
        Authorization: "Bearer ${HOOK_TOKEN}",
        "X-Dir": "${TIANSHU_PROJECT_DIR}/x",
      },
    };
    withEnv.env = { HOOK_TOKEN: "s3cret", TIANSHU_PROJECT_DIR: "/w" };
    await executor(withEnv);
    const [, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.headers).toEqual({
      "content-type": "application/json",
      Authorization: "Bearer s3cret",
      "X-Dir": "/w/x",
    });
    const unset = await executor({
      ...withEnv,
      env: { TIANSHU_PROJECT_DIR: "/w" },
    });
    expect(unset).toMatchObject({ outcome: "error", exitCode: null });
    expect(unset.stderr).toContain("HOOK_TOKEN");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("配置头优先：配置自带 content-type（任意大小写）时不覆盖", async () => {
    const fetchSpy = vi.fn(async () => new Response("ok", { status: 200 }));
    const custom = input();
    custom.def = { ...custom.def, headers: { "Content-Type": "text/plain" } };
    await createHttpExecutor({ fetch: fetchSpy as never })(custom);
    const [, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).get("content-type")).toBe("text/plain");
  });

  it.each([
    [400, "blocked"],
    [404, "blocked"],
    [500, "blocked"],
    [304, "error"],
  ] as const)("%i → %s，响应体进 stderr", async (status, outcome) => {
    // Fetch 规范：空体状态拒绝带体的 Response 构造——304 行改用只含
    // status/text 的最小响应替身，保住「其余状态 → 非阻断错误」断言
    const fetchStub =
      status === 304
        ? ((async () => ({
            status,
            body: null,
            text: async () => "why",
          })) as never)
        : ((async () => new Response("why", { status })) as never);
    const result = await createHttpExecutor({ fetch: fetchStub })(input());
    expect(result).toMatchObject({ outcome, exitCode: status, stderr: "why" });
  });

  it("超时 → timeout；外部中止 → aborted；网络错误 → error 带原因", async () => {
    const hanging = (async (_url: unknown, init: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init.signal?.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        ),
      )) as never;
    const executor = createHttpExecutor({ fetch: hanging });
    expect(await executor(input())).toMatchObject({
      outcome: "timeout",
      exitCode: null,
    });
    const controller = new AbortController();
    const pending = executor(input(controller.signal));
    controller.abort();
    expect(await pending).toMatchObject({ outcome: "aborted" });
    const down = createHttpExecutor({
      fetch: (async () => {
        throw new TypeError("fetch failed");
      }) as never,
    });
    expect(await down(input())).toMatchObject({
      outcome: "error",
      stderr: "fetch failed",
    });
  });

  it("响应体超 256 KB → 截断带标记", async () => {
    const big = createHttpExecutor({
      fetch: (async () =>
        new Response("z".repeat(300 * 1024), { status: 200 })) as never,
    });
    const result = await big(input());
    expect(result.outcome).toBe("success");
    expect(result.stdout).toContain("truncated");
    expect(result.stdout.length).toBeLessThan(256 * 1024 + 40);
  });

  it("响应体流式限长（R39）：按需生产的长流不读到底，读取次数有界", async () => {
    const chunk = "z".repeat(64 * 1024);
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new TextEncoder().encode(chunk));
      },
    });
    const streaming = createHttpExecutor({
      fetch: (async () => new Response(stream, { status: 200 })) as never,
    });
    const result = await streaming(input());
    expect(result.outcome).toBe("success");
    expect(result.stdout).toContain("truncated at");
    // 文本有界（≤ 上限字节解码 + 标记），且没有把无限流读到底
    expect(result.stdout.length).toBeLessThan(256 * 1024 + 100);
    expect(pulls).toBeLessThanOrEqual((256 * 1024) / (64 * 1024) + 2);
  });
});
