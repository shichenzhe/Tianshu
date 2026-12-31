// 会话压缩加固（设计 §7 CH14 / CH15）：溢出识别与首步溢出判据单测。
// ① 上游溢出文案 → true（覆盖 pi 模式表各厂商样例；其余各条另有一张表
//    逐条钉住，防誊写时漏条）② 限流类与非溢出文案 → false（先排除限流类）
// ③ 可见块判定：text / thinking / tool_call 算，usage 不算 ④ 首步溢出
//    判据：未中止 + 溢出码 + 零可见块 ⑤ pi 表之后本仓追加的溢出模式（input
//    length and max_tokens exceed context limit）的正反样例
import { describe, expect, it } from "vitest";
import { classifyError } from "./error-classify";
import {
  hasVisibleBlocks,
  isContextOverflowMessage,
  isFirstStepOverflow,
} from "./context-overflow";

describe("isContextOverflowMessage 溢出文案识别（模式表取自 pi）", () => {
  it.each([
    ["Anthropic", "prompt is too long: 215001 tokens > 200000 maximum"],
    ["智谱 CN 端点", "Prompt exceeds max length"],
    ["Anthropic 字节超限", "request_too_large"],
    ["Bedrock", "input is too long for requested model"],
    ["OpenAI", "exceeds the context window"],
    [
      "LiteLLM",
      "requested 130000 tokens, exceeds the model's maximum context length of 128000 tokens",
    ],
    ["LiteLLM 预检", "ContextWindowExceededError: context window exceeded"],
    [
      "Google",
      "The input token count (1234567) exceeds the maximum number of tokens allowed (1048576)",
    ],
    ["Groq", "Please reduce the length of the messages or completion"],
    ["OpenRouter", "This model's maximum context length is 200000 tokens"],
    ["Ollama", "prompt too long; exceeded max context length"],
    ["通义", "Range of input length should be [1, 129024]"],
    ["泛化兜底", "too many tokens"],
  ])("%s 的溢出文案 → true", (_name, message) => {
    expect(isContextOverflowMessage(message)).toBe(true);
  });

  // 上面那张表没碰到的模式各一条（样例取自 pi 头注释里的厂商报文），
  // 外加 HTTP 413 的文本模式与 request_too_large 的两侧边界
  it.each([
    ["OpenCode Go", "decoded body exceeds 50331648 bytes"],
    [
      "xAI",
      "This model's maximum prompt length is 131072 but the request contains 537812 tokens",
    ],
    [
      "OpenRouter/Poolside",
      "Input length 265330 exceeds the maximum allowed input length of 262144 tokens.",
    ],
    [
      "Together AI",
      "The input (265330 tokens) is longer than the model's context length (262144 tokens).",
    ],
    [
      "GitHub Copilot",
      "prompt token count of 265330 exceeds the limit of 262144",
    ],
    [
      "GitHub Copilot 413",
      'github-copilot API error (413): {"message":"failed to parse request","code":""}',
    ],
    ["裸 413", "413 Payload Too Large"],
    [
      "llama.cpp",
      "the request exceeds the available context size, try increasing it",
    ],
    [
      "LM Studio",
      "tokens to keep from the initial prompt is greater than the context length",
    ],
    ["MiniMax", "invalid params, context window exceeds limit"],
    [
      "Kimi For Coding",
      "Your request exceeded model token limit: 131072 (requested: 537812)",
    ],
    [
      "Mistral",
      "Prompt contains 537812 tokens, too large for model with 131072 maximum context length",
    ],
    [
      "DS4",
      "Prompt has 537812 tokens, but the configured context size is 131072 tokens",
    ],
    ["智谱非标准结束原因", "model_context_window_exceeded"],
    ["泛化兜底", "context_length_exceeded"],
    ["泛化兜底", "token limit exceeded"],
    [
      "Anthropic 字节超限（JSON 包裹）",
      '413 {"error":{"type":"request_too_large","message":"Request exceeds the maximum size"}}',
    ],
  ])("%s 的溢出文案 → true", (_name, message) => {
    expect(isContextOverflowMessage(message)).toBe(true);
  });

  it.each([
    "Throttling error: Too many tokens. Try again with a smaller prompt.",
    "Service unavailable: please retry",
    "Rate limit reached for requests",
    "Too Many Requests",
    // 下面两条同时命中两张表（限流类文案里带溢出表的泛化兜底 too many
    // tokens）：钉住「先排除限流类」的次序——去掉排除表就被溢出表误吃成 true
    "Rate limit reached: too many tokens",
    "Too Many Requests: too many tokens",
    // 输出上限类（max_tokens 相关）：是参数错、不是输入溢出，不被任何溢出模式误吃
    '400 {"type":"error","error":{"type":"invalid_request_error","message":"max_tokens: 200000 > 64000, which is the maximum allowed number of output tokens for claude-sonnet-4-5"}}',
    "400 Invalid 'max_tokens': integer must be less than or equal to 16384.",
    "Invalid `max_tokens`: 129024 + 129024 > 131072, max output tokens supported is 131072",
    // 其余限流类：带 token 字样但不是溢出
    "429 Rate limit reached for gpt-4o in organization org-x on requests per min (RPM): Limit 3, Used 3, Requested 1. Please try again in 20s.",
    "Requests to the ChatCompletions_Create Operation under Azure OpenAI API version 2024-02-01 have exceeded token rate limit of your current OpenAI S0 pricing tier. Please retry after 86400 seconds.",
    "429: Your request could not be completed because you've exceeded your token rate limit. Please try again later.",
    "Request timed out",
    "whatever",
  ])("非溢出文案 → false：%s", (message) => {
    expect(isContextOverflowMessage(message)).toBe(false);
  });

  it("request_too_large 只认独立标识符（更长标识符的一部分不算）", () => {
    expect(isContextOverflowMessage("my_request_too_large_flag")).toBe(false);
  });
});

describe("本仓追加的溢出模式（pi 两张表之后）：input length and max_tokens exceed context limit", () => {
  // pi 的表没有收录这一形态：Anthropic 与 DashScope / 通义在「输入 + max_tokens
  // 超过窗口」时都这样报，原先落 UNKNOWN
  it.each([
    [
      "Anthropic",
      '400 {"type":"error","error":{"type":"invalid_request_error","message":"input length and `max_tokens` exceed context limit: 215001 + 8192 > 200000"}}',
    ],
    [
      "DashScope / 通义",
      '{"error":{"message":"input length and `max_tokens` exceed context limit: 129008 + 1024 > 131072, decrease `max_tokens` to reach a solution","type":"invalid_request_error","code":"invalid_parameter_error"}}',
    ],
  ])(
    "%s 的报文 → 溢出（classifyError 落 CONTEXT_OVERFLOW，有无状态码都一样）",
    (_name, message) => {
      expect(isContextOverflowMessage(message)).toBe(true);
      expect(
        classifyError(Object.assign(new Error(message), { status: 400 })),
      ).toBe("CONTEXT_OVERFLOW");
      expect(classifyError(new Error(message))).toBe("CONTEXT_OVERFLOW");
    },
  );

  it("输出上限类报错（max_tokens 相关）与限流类不被它吃掉", () => {
    const outputLimits = [
      '400 {"type":"error","error":{"type":"invalid_request_error","message":"max_tokens: 200000 > 64000, which is the maximum allowed number of output tokens for claude-sonnet-4-5"}}',
      "400 Invalid 'max_tokens': integer must be less than or equal to 16384.",
      "Invalid `max_tokens`: 129024 + 129024 > 131072, max output tokens supported is 131072",
    ];
    for (const message of outputLimits) {
      expect(isContextOverflowMessage(message)).toBe(false);
      expect(
        classifyError(Object.assign(new Error(message), { status: 400 })),
      ).toBe("UNKNOWN");
    }
    const rateLimits = [
      "429 Rate limit reached for gpt-4o in organization org-x on requests per min (RPM): Limit 3, Used 3, Requested 1. Please try again in 20s.",
      "Throttling error: Too many tokens. Try again with a smaller prompt.",
    ];
    for (const message of rateLimits) {
      expect(isContextOverflowMessage(message)).toBe(false);
      expect(classifyError(new Error(message))).not.toBe("CONTEXT_OVERFLOW");
    }
  });
});

describe("hasVisibleBlocks 可见块判定", () => {
  it("可见块：text / thinking / tool_call 算，usage 不算", () => {
    expect(hasVisibleBlocks([])).toBe(false);
    expect(hasVisibleBlocks([{ type: "usage", input: 1, output: 0 }])).toBe(
      false,
    );
    expect(hasVisibleBlocks([{ type: "text", text: "hi" }])).toBe(true);
    expect(hasVisibleBlocks([{ type: "thinking", text: "…" }])).toBe(true);
    expect(
      hasVisibleBlocks([
        {
          type: "tool_call",
          toolCallId: "c1",
          toolName: "read",
          args: {},
          state: "done",
        },
      ]),
    ).toBe(true);
  });

  it("其余块型（image / memberReport）不算可见块；usage 压在可见块前面不改变结论", () => {
    expect(
      hasVisibleBlocks([
        { type: "image", imagePath: "attachments/a.png", mime: "image/png" },
      ]),
    ).toBe(false);
    expect(
      hasVisibleBlocks([
        {
          type: "memberReport",
          memberName: "m",
          task: "t",
          content: "c",
          round: 1,
        },
      ]),
    ).toBe(false);
    expect(
      hasVisibleBlocks([
        { type: "usage", input: 1, output: 0 },
        { type: "text", text: "hi" },
      ]),
    ).toBe(true);
  });
});

describe("isFirstStepOverflow 首步溢出判据", () => {
  it("首步溢出：未中止 + 溢出码 + 零可见块", () => {
    expect(
      isFirstStepOverflow({ errorCode: "CONTEXT_OVERFLOW", blocks: [] }, false),
    ).toBe(true);
    expect(
      isFirstStepOverflow(
        {
          errorCode: "CONTEXT_OVERFLOW",
          blocks: [{ type: "usage", input: 1, output: 0 }],
        },
        false,
      ),
    ).toBe(true);
    expect(
      isFirstStepOverflow(
        {
          errorCode: "CONTEXT_OVERFLOW",
          blocks: [{ type: "text", text: "半" }],
        },
        false,
      ),
    ).toBe(false);
    expect(
      isFirstStepOverflow({ errorCode: "CONTEXT_OVERFLOW", blocks: [] }, true),
    ).toBe(false);
    expect(
      isFirstStepOverflow({ errorCode: "RATE_LIMITED", blocks: [] }, false),
    ).toBe(false);
    expect(isFirstStepOverflow({ blocks: [] }, false)).toBe(false);
  });

  it("调过工具（tool_call 块在场）就不算首步溢出——已经动过手的回合不自动重试", () => {
    expect(
      isFirstStepOverflow(
        {
          errorCode: "CONTEXT_OVERFLOW",
          blocks: [
            {
              type: "tool_call",
              toolCallId: "c1",
              toolName: "read",
              args: {},
              state: "done",
              output: "ok",
            },
          ],
        },
        false,
      ),
    ).toBe(false);
    expect(
      isFirstStepOverflow(
        {
          errorCode: "CONTEXT_OVERFLOW",
          blocks: [{ type: "thinking", text: "…" }],
        },
        false,
      ),
    ).toBe(false);
  });
});
