import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { ChatOpenAI } from "@langchain/openai";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOllama } from "@langchain/ollama";
import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import {
  ADAPTIVE_ONLY_CLAUDE_PREFIXES,
  setAnthropicSamplingDropSink,
  splitAnthropicSampling,
  type AnthropicSamplingDropSink,
} from "@tianshu/core";

// 传递依赖 prisma-client（provider-runtime→secret-field→master-key 链在
// 模块作用域读 app.isPackaged，无 electron mock 时 import 期即炸）——
// 本 suite 不触库，最小替身拦截（command-gate-integration.test 同款）
vi.mock("../../electron/commons/prisma-client", () => ({ default: {} }));
// 本文件有意不替身 electron / Log：真加载工厂（connectivity.test 同款环境）。
// 工厂一旦引入 import 期依赖 Electron 的模块（如 commons/Log），这里整个文件
// 在 import 期就红——工厂只经 @tianshu/core 的提示口报事，不持日志器（F-9）

import {
  anthropicCacheControl,
  createChatModel,
} from "../../electron/domains/ai/orchestration/langchain-model-factory";
import { parseExtraHeaders } from "../../electron/domains/ai/provider/provider-runtime";

describe("parseExtraHeaders（归属 provider-runtime，工厂与 graph-executor 共用）", () => {
  it("null/畸形 JSON 容错为空对象，合法 JSON 原样解析", () => {
    expect(parseExtraHeaders(null)).toEqual({});
    expect(parseExtraHeaders("{bad")).toEqual({});
    expect(parseExtraHeaders('{"X-A":"1"}')).toEqual({ "X-A": "1" });
  });
});

describe("createChatModel", () => {
  it("openai-compatible → ChatOpenAI（baseUrl/apiKey/extraHeaders 透传）", () => {
    const m = createChatModel(
      {
        type: "openai-compatible",
        baseUrl: "http://x",
        apiKey: "k",
        extraHeaders: JSON.stringify({ a: "b" }),
      },
      "gpt-x",
    );
    expect(m).toBeInstanceOf(ChatOpenAI);
    const openai = m as ChatOpenAI;
    expect(openai.model).toBe("gpt-x");
    expect(openai.apiKey).toBe("k");
    expect(openai.clientConfig.baseURL).toBe("http://x");
    expect(openai.clientConfig.defaultHeaders).toMatchObject({ a: "b" });
  });

  it("anthropic → ChatAnthropic（anthropicApiUrl/apiKey/headers 经 clientOptions 透传）", () => {
    const m = createChatModel(
      {
        type: "anthropic",
        baseUrl: "http://y",
        apiKey: "k",
        extraHeaders: JSON.stringify({ a: "b" }),
      },
      "claude-x",
    );
    expect(m).toBeInstanceOf(ChatAnthropic);
    const anthropic = m as ChatAnthropic;
    expect(anthropic.model).toBe("claude-x");
    expect(anthropic.apiKey).toBe("k");
    expect(anthropic.apiUrl).toBe("http://y");
    expect(anthropic.clientOptions.defaultHeaders).toMatchObject({ a: "b" });
  });

  it("gemini → ChatGoogleGenerativeAI（apiKey 透传，空 baseUrl 不覆盖默认端点）", () => {
    const m = createChatModel(
      { type: "gemini", baseUrl: "", apiKey: "k" },
      "gem-x",
    );
    expect(m).toBeInstanceOf(ChatGoogleGenerativeAI);
    const gemini = m as ChatGoogleGenerativeAI;
    expect(gemini.model).toBe("gem-x");
    expect(gemini.apiKey).toBe("k");
    expect(gemini.baseUrl).toBeUndefined();
  });

  it("gemini 自定义 baseUrl 时透传", () => {
    const m = createChatModel(
      { type: "gemini", baseUrl: "http://g", apiKey: "k2" },
      "gem-y",
    );
    expect(m).toBeInstanceOf(ChatGoogleGenerativeAI);
    expect((m as ChatGoogleGenerativeAI).baseUrl).toBe("http://g");
    expect((m as ChatGoogleGenerativeAI).apiKey).toBe("k2");
  });

  it("ollama → ChatOllama（baseUrl/modelId 透传，headers 进 client）", () => {
    const m = createChatModel(
      {
        type: "ollama",
        baseUrl: "http://z",
        extraHeaders: JSON.stringify({ a: "b" }),
      },
      "qwen-x",
    );
    expect(m).toBeInstanceOf(ChatOllama);
    const ollama = m as ChatOllama;
    expect(ollama.model).toBe("qwen-x");
    expect(ollama.baseUrl).toBe("http://z");
    expect(
      (ollama.client as unknown as { config: { headers: unknown } }).config
        .headers,
    ).toMatchObject({ a: "b" });
  });

  it("未知 type 兜底为 ChatOpenAI（对齐 provider-factory 分流）", () => {
    const m = createChatModel(
      { type: "mystery", baseUrl: "http://x", apiKey: "k" },
      "m",
    );
    expect(m).toBeInstanceOf(ChatOpenAI);
    expect((m as ChatOpenAI).clientConfig.baseURL).toBe("http://x");
  });

  it("comfyui 显式拒绝（批5 §6 项 6）：无对话能力不落 openai default 分支", () => {
    // 现状曾落 openai default——类型系统与运行时行为不一致；显式分支后
    // 误用即刻抛错（comfyui 消费面在 graph imageGen 直取 provider，不构
    // ChatModel；连通测试/测速在 connectivity 层已先行分流）
    const attempt = () =>
      createChatModel(
        { type: "comfyui", baseUrl: "http://127.0.0.1:8188" },
        "m",
      );
    expect(attempt).toThrow("ComfyUI");
    expect(attempt).toThrow(
      expect.objectContaining({ code: "COMFYUI_NOT_CHAT" }),
    );
  });

  it("第三参 options 透传四协议构造字段；省略字段保持各 SDK 默认（T3-3 R1）", () => {
    const opts = { temperature: 0.7, topP: 0.8, maxTokens: 4096 };

    // openai/anthropic：topP / maxTokens（base.d.ts L173/L186、chat_models L120/L122）
    const openai = createChatModel(
      { type: "openai-compatible", baseUrl: "http://x", apiKey: "k" },
      "gpt-x",
      opts,
    ) as ChatOpenAI;
    expect(openai.temperature).toBe(0.7);
    expect(openai.topP).toBe(0.8);
    expect(openai.maxTokens).toBe(4096);

    const anthropic = createChatModel(
      { type: "anthropic", baseUrl: "http://y", apiKey: "k" },
      "claude-x",
      opts,
    ) as ChatAnthropic;
    expect(anthropic.temperature).toBe(0.7);
    expect(anthropic.topP).toBe(0.8);
    expect(anthropic.maxTokens).toBe(4096);

    // gemini：topP / maxOutputTokens（chat_models.d.ts L73/L60）
    const gemini = createChatModel(
      { type: "gemini", baseUrl: "", apiKey: "k" },
      "gem-x",
      opts,
    ) as ChatGoogleGenerativeAI;
    expect(gemini.temperature).toBe(0.7);
    expect(gemini.topP).toBe(0.8);
    expect(gemini.maxOutputTokens).toBe(4096);

    // ollama：topP / numPredict（chat_models.d.ts L393/L391）
    const ollama = createChatModel(
      { type: "ollama", baseUrl: "http://z" },
      "qwen-x",
      opts,
    ) as ChatOllama;
    expect(ollama.temperature).toBe(0.7);
    expect(ollama.topP).toBe(0.8);
    expect(ollama.numPredict).toBe(4096);

    // 部分提供：仅 temperature 时其余保持各家默认（不落 undefined 覆盖）
    const partial = createChatModel(
      { type: "openai-compatible", baseUrl: "http://x", apiKey: "k" },
      "gpt-x",
      { temperature: 0.3 },
    ) as ChatOpenAI;
    expect(partial.temperature).toBe(0.3);
    expect(partial.topP).toBeUndefined();
    expect(partial.maxTokens).toBeUndefined();

    // 全省略：字段缺席（沿用旧省略模式）
    const omitted = createChatModel(
      { type: "openai-compatible", baseUrl: "http://x", apiKey: "k" },
      "gpt-x",
    ) as ChatOpenAI;
    expect(omitted.temperature).toBeUndefined();
    expect(omitted.topP).toBeUndefined();
    expect(omitted.maxTokens).toBeUndefined();
  });

  it("畸形 extraHeaders 容错为无额外 header", () => {
    const m = createChatModel(
      {
        type: "openai-compatible",
        baseUrl: "http://x",
        apiKey: "k",
        extraHeaders: "{bad",
      },
      "gpt-x",
    );
    expect(m).toBeInstanceOf(ChatOpenAI);
    expect((m as ChatOpenAI).clientConfig.defaultHeaders ?? {}).toEqual({});
  });
});

// —— B4 批 Task 4：anthropicCacheControl 装配辅助 + 请求体快照（brief
//    测试清单 ①②：anthropic system 尾块断点落 API payload；openai/
//    gemini/ollama 族零 cache_control 污染）——
describe("anthropicCacheControl（factory 装配辅助）", () => {
  const SYS = "稳定 system 字节";

  it("ChatAnthropic → SystemMessage 单文本块携 ephemeral cache_control，文本保真", () => {
    const anthropic = createChatModel(
      { type: "anthropic", baseUrl: "http://y", apiKey: "k" },
      "claude-x",
    );
    const marked = anthropicCacheControl(anthropic, SYS);
    expect(marked).toBeInstanceOf(SystemMessage);
    expect((marked as SystemMessage).content).toEqual([
      {
        type: "text",
        text: SYS,
        cache_control: { type: "ephemeral" },
      },
    ]);
  });

  it("openai/gemini/ollama 族 → 字符串原样透传（结构上零污染源）", () => {
    const sys = anthropicCacheControl(
      createChatModel(
        { type: "openai-compatible", baseUrl: "http://x", apiKey: "k" },
        "gpt-x",
      ),
      SYS,
    );
    expect(sys).toBe(SYS);
    expect(sys).not.toBeInstanceOf(SystemMessage);
    expect(
      anthropicCacheControl(
        createChatModel({ type: "gemini", baseUrl: "", apiKey: "k" }, "gem-x"),
        SYS,
      ),
    ).toBe(SYS);
    expect(
      anthropicCacheControl(
        createChatModel({ type: "ollama", baseUrl: "http://z" }, "qwen-x"),
        SYS,
      ),
    ).toBe(SYS);
  });

  it("system 缺席/空串：原样返回（undefined→undefined、''→''）", () => {
    const anthropic = createChatModel(
      { type: "anthropic", baseUrl: "http://y", apiKey: "k" },
      "claude-x",
    );
    expect(anthropicCacheControl(anthropic, undefined)).toBeUndefined();
    expect(anthropicCacheControl(anthropic, "")).toBe("");
  });

  it("请求体快照（stub Anthropic client 实证 @langchain/anthropic 1.5.12 透传面）：system 块数组携 cache_control 落 payload；bindTools 在场合并断点覆盖 tools+system", async () => {
    const anthropic = createChatModel(
      { type: "anthropic", baseUrl: "http://y", apiKey: "k" },
      "claude-x",
    );
    const captured: Array<Record<string, unknown>> = [];
    const stub = {
      messages: {
        create: async (payload: Record<string, unknown>) => {
          captured.push(payload);
          return {
            id: "x",
            type: "message",
            role: "assistant",
            model: "claude-x",
            content: [{ type: "text", text: "ok" }],
            stop_reason: "end_turn",
            usage: { input_tokens: 10, output_tokens: 5 },
          };
        },
      },
    };
    for (const key of ["client", "_client", "batchClient", "streamingClient"]) {
      try {
        (anthropic as unknown as Record<string, unknown>)[key] = stub;
      } catch {
        // 实例字段不可写时跳过（版本形态漂移即测试显式失败）
      }
    }
    const sys = anthropicCacheControl(anthropic, SYS) as SystemMessage;
    await anthropic._generate([sys, new HumanMessage("问")], {});
    expect(captured).toHaveLength(1);
    expect(captured[0].system).toEqual([
      {
        type: "text",
        text: SYS,
        cache_control: { type: "ephemeral" },
      },
    ]);

    // tools 在场：工具级 cache_control 不透传（bindTools 转换剥除）——
    // 合并断点 = system 尾块标记覆盖 tools+system（spec 权威口径）
    const bound = anthropic.bindTools([
      {
        name: "t1",
        description: "d1",
        schema: { type: "object", properties: {} },
        cache_control: { type: "ephemeral" },
      },
    ]);
    captured.length = 0;
    await bound.invoke([sys, new HumanMessage("问")]);
    expect(captured[0].tools).toEqual([
      {
        name: "t1",
        description: "d1",
        input_schema: { type: "object", properties: {} },
      },
    ]);
    expect(captured[0].system).toEqual([
      {
        type: "text",
        text: SYS,
        cache_control: { type: "ephemeral" },
      },
    ]);
    expect(JSON.stringify(captured[0])).toContain("cache_control");
  });
});

// —— 清欠批 4 补充修复（设计 2027-01-01-chat-single-terminal-followup §2 SP）：
//    仅自适应思考的 Claude 不传采样参数——@langchain/anthropic 1.5.12 对
//    ADAPTIVE_ONLY_MODEL_PREFIXES 里的模型，带了 temperature ≠ 1 / topP ≠ 1 /
//    topK 就在组装请求体时抛错、请求发不出去；工厂的 anthropic 分支构造前
//    经 @tianshu/core splitAnthropicSampling 把采样参数摘掉，并把被丢的键
//    经 noteAnthropicSamplingDrop 报给宿主注册的提示口（工厂不持日志器）——
const ANTHROPIC_PROVIDER = {
  type: "anthropic",
  baseUrl: "http://x",
  apiKey: "k",
} as const;
const SAMPLED = { temperature: 0.7, topP: 0.9, maxTokens: 64 };
/** 本测试文件所在目录（tests/ai）：源码文本守卫都从这里出发解析路径 */
const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const CORE_SRC = path.resolve(
  TEST_DIR,
  "..",
  "..",
  "..",
  "..",
  "packages",
  "tianshu-core",
  "src",
);
/** 桌面端应用的源码文本（相对 apps/tianshu-desktop 的路径，如 electron/Application.ts） */
const desktopSource = (relative: string) =>
  fs.readFileSync(path.resolve(TEST_DIR, "..", "..", relative), "utf8");

/** 内置模型目录源文件里全部 `claude-` 开头的 id（CATALOG 与 ALIASES 两张表
 *  的键——表本身没有导出，按源码文本取，与 vitest alias 的目录假设同一条） */
function builtinCatalogClaudeIds(): string[] {
  const source = fs.readFileSync(
    path.join(CORE_SRC, "model-catalog.ts"),
    "utf8",
  );
  const ids = new Set<string>();
  for (const m of source.matchAll(/^[ \t]*"(claude-[^"]+)"[ \t]*:/gm)) {
    ids.add(m[1]);
  }
  return [...ids].sort();
}

/**
 * 适配器包里 ADAPTIVE_ONLY_MODEL_PREFIXES 的字面量，按源码文本读
 * （builtinCatalogClaudeIds 同款做法）。从本测试文件解析包：与上面
 * `import { ChatAnthropic }` 是同一份。包的 exports 只放出 `.` 与
 * `./package.json`，子路径 resolve 不到 utils/params——经 package.json 取包
 * 目录再拼 dist/utils/params.js（import 条件解析到 dist/index.js，它经
 * chat_models.js 引的就是 params.js 这一份，不是 params.cjs）。读不到或正则
 * 不中直接抛：fail-loud，不 skip（SP5 守卫对「适配器新增前缀」也要红）
 */
function adapterAdaptiveOnlyPrefixes(): string[] {
  const resolveFromTest = createRequire(import.meta.url);
  const pkgDir = path.dirname(
    resolveFromTest.resolve("@langchain/anthropic/package.json"),
  );
  const source = fs.readFileSync(
    path.join(pkgDir, "dist", "utils", "params.js"),
    "utf8",
  );
  const table = source.match(
    /\bADAPTIVE_ONLY_MODEL_PREFIXES\s*=\s*\[([\s\S]*?)\]/,
  );
  if (!table) {
    throw new Error(
      "@langchain/anthropic dist/utils/params.js 里找不到 ADAPTIVE_ONLY_MODEL_PREFIXES 的数组字面量——适配器改了形态：按新形态改这里，并核对 core 的前缀表",
    );
  }
  return [...table[1].matchAll(/["']([^"']+)["']/g)].map((m) => m[1]);
}

/** 适配器对这个 id 带非默认温度时会不会抛（只构造 + 组装请求体，不发请求） */
function adapterThrowsOn(model: string): boolean {
  try {
    new ChatAnthropic({
      model,
      apiKey: "x",
      temperature: 0.7,
    }).invocationParams();
    return false;
  } catch {
    return true;
  }
}

describe("createChatModel × 仅自适应思考的 Claude（SP2 / SP3 / SP5）", () => {
  it("① claude-opus-5-5：invocationParams() 不抛，temperature / top_p 不进请求体，max_tokens 照传", () => {
    const m = createChatModel(
      ANTHROPIC_PROVIDER,
      "claude-opus-5-5",
      SAMPLED,
    ) as ChatAnthropic;
    const params = m.invocationParams();
    expect(params.temperature).toBeUndefined();
    expect(params.top_p).toBeUndefined();
    expect(params.max_tokens).toBe(64);
    // 构造时就没收到采样参数（不是收到后再被抹掉）
    expect(m.temperature).toBeUndefined();
    expect(m.topP).toBeUndefined();
    expect(m.maxTokens).toBe(64);
  });

  it("② 表外的 claude-haiku-5-5：temperature / top_p 照传", () => {
    const m = createChatModel(
      ANTHROPIC_PROVIDER,
      "claude-haiku-5-5",
      SAMPLED,
    ) as ChatAnthropic;
    const params = m.invocationParams();
    expect(params.temperature).toBe(0.7);
    expect(params.top_p).toBe(0.9);
    expect(params.max_tokens).toBe(64);
  });

  it("③ openai-compatible 服务商上的 Claude id 不受影响（走 ChatOpenAI，由网关处理）", () => {
    const m = createChatModel(
      { type: "openai-compatible", baseUrl: "http://x", apiKey: "k" },
      "claude-opus-5-5",
      { temperature: 0.7 },
    ) as ChatOpenAI;
    expect(m.temperature).toBe(0.7);
  });

  it("④ 工厂把被丢的参数报给提示口：同一模型构造两次只报一次 (id, 键名)；表外模型与「命中但没带采样参数」都不报", () => {
    const sink = vi.fn<AnthropicSamplingDropSink>();
    setAnthropicSamplingDropSink(sink);
    try {
      // 「每模型 id 每进程一次」是模块级状态——用一个本文件别的用例不经工厂构造的 id
      createChatModel(ANTHROPIC_PROVIDER, "claude-opus-4-8", SAMPLED);
      createChatModel(ANTHROPIC_PROVIDER, "claude-opus-4-8", SAMPLED);
      expect(sink).toHaveBeenCalledTimes(1);
      expect(sink).toHaveBeenCalledWith("claude-opus-4-8", [
        "temperature",
        "topP",
      ]);

      // 表外模型照传、不报
      createChatModel(ANTHROPIC_PROVIDER, "claude-haiku-5-5", SAMPLED);
      expect(sink).toHaveBeenCalledTimes(1);

      // 命中但没带采样参数：不报。要用没进过去重集合的命中 id——拿上面已
      // 报过的 id 来断言「不报」是必然成立的，验不出行为
      createChatModel(ANTHROPIC_PROVIDER, "claude-sonnet-5-5", {
        maxTokens: 64,
      });
      expect(sink).toHaveBeenCalledTimes(1);
    } finally {
      setAnthropicSamplingDropSink(undefined);
    }
  });

  it("⑤ 与适配器逐 id 一致（SP5 守卫）：我们丢 ⇔ 适配器抛", () => {
    const catalogClaudeIds = builtinCatalogClaudeIds();
    // 源码文本取键的防呆：取空或取偏了在这里红，不让下面的 ⇔ 空真
    expect(catalogClaudeIds).toContain("claude-opus-5-5");
    expect(catalogClaudeIds).toContain("claude-haiku-5-5");
    expect(catalogClaudeIds.length).toBeGreaterThan(10);

    const ids = [
      ...ADAPTIVE_ONLY_CLAUDE_PREFIXES,
      // 前缀后随意接版本段也命中：适配器是裸 startsWith，不认版本边界
      ...ADAPTIVE_ONLY_CLAUDE_PREFIXES.map((prefix) => `${prefix}-9`),
      "claude-opus-5-5-20261101",
      ...catalogClaudeIds,
      "claude-opus-4-6",
      "claude-haiku-5-5",
      "claude-sonnet-4-6",
      "claude-opus-4",
      // 大小写敏感：两边同为裸 startsWith，都不认大写开头的 id
      "Claude-Opus-5-5",
      "gpt-4o",
    ];
    const results = ids.map((id) => ({
      id,
      ours: splitAnthropicSampling(id, { temperature: 0.7 }).dropped.length > 0,
      adapter: adapterThrowsOn(id),
    }));
    // 两种结局都得有样本
    expect(results.some((r) => r.ours)).toBe(true);
    expect(results.some((r) => !r.ours)).toBe(true);
    for (const { id, ours, adapter } of results) {
      expect(ours, id).toBe(adapter);
    }
  });

  it("⑥ 适配器的前缀表 ↔ core 的前缀表逐项相等（字面与顺序）：⑤ 的样本都出自我们自己的表，适配器新增前缀时只有这条会红", () => {
    const adapterPrefixes = adapterAdaptiveOnlyPrefixes();
    // 源码文本取表的防呆：取空或取偏了在这里红，不让下面的相等空真
    expect(adapterPrefixes.length).toBeGreaterThan(0);
    expect(adapterPrefixes).toContain("claude-opus-5");
    expect([...ADAPTIVE_ONLY_CLAUDE_PREFIXES]).toEqual(adapterPrefixes);
    // 读到的那份与 import 进来的 ChatAnthropic 是同一个包：表里每条前缀，
    // 导入的那份都认（裸 startsWith——前缀后随意接版本段）
    for (const prefix of adapterPrefixes) {
      expect(adapterThrowsOn(`${prefix}-9`), prefix).toBe(true);
    }
  });
});

// —— 终审修复波 B（M-B3）：宿主的 glue 内联在 Electron 入口里，没有任何运行时
//    测试会引入 Application.ts——按源码文本守（先例：memory-file.test.ts 的 RM17
//    守卫）；glue 被误删或挪到 registerServices() 之后时，SP3 的唯一出口（主进程
//    日志里那条 warn）会静默消失
describe("Application 装配绑定（采样参数丢弃的提示口，SP3 的唯一出口）", () => {
  it("Application.ts 恰好在 registerServices() 之前把 Log.warn 接到 setAnthropicSamplingDropSink", () => {
    const source = desktopSource(path.join("electron", "Application.ts"));
    const registerAt = source.indexOf("setAnthropicSamplingDropSink(");
    const servicesAt = source.search(/^\s*await this\.registerServices\(\);/m);
    // 两处都得在场（否则 -1 参与比较会空真），且 glue 只有一处
    expect(source.split("setAnthropicSamplingDropSink(").length - 1).toBe(1);
    expect(servicesAt).toBeGreaterThan(-1);
    expect(registerAt).toBeLessThan(servicesAt);
    // glue 接的是 Log.warn（不是空函数）：取这一处调用到收尾的片段
    const glue = source.slice(registerAt, source.indexOf("});", registerAt));
    expect(glue).toContain("Log.warn(");
  });
});
