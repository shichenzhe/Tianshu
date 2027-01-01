/**
 * uitest AI 判定模型面单测（AJ2/AJ3/AJ8）：prismaLike 与 chatModel 全注入
 * 替身，不真调网络（裁定 16）。钉：候选序三级、显式指定不可用不回退（裁定 2）、
 * 调用封装的图片 part 形态与超时透传、宽解析四路。
 */
import { describe, expect, it, vi } from "vitest";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";

// 传递依赖 prisma-client（provider-runtime→secret-field→master-key 链在
// 模块作用域读 app.isPackaged，无 electron mock 时 import 期即炸）——
// 本 suite 不触库，最小替身拦截（handover-summary.test 同款先例）
vi.mock("../../electron/commons/prisma-client", () => ({ default: {} }));

import {
  makeUitestVisionInvoke,
  parseAssertVerdict,
  parseVisionVerdict,
  resolveUitestAiModel,
  type UitestAiPrismaLike,
} from "../../electron/domains/ai/uitest/uitest-ai-model";

function prismaLike(over?: Partial<UitestAiPrismaLike>): UitestAiPrismaLike {
  return {
    workspace: { findMany: vi.fn(async () => [{ defaultModelId: 2 }]) },
    model: {
      findMany: vi.fn(async () => [
        { id: 1, providerId: 11, modelId: "m-1", enabled: true },
        { id: 2, providerId: 11, modelId: "m-2", enabled: true },
      ]),
    },
    provider: {
      findUnique: vi.fn(async () => ({
        type: "openai-compatible",
        baseUrl: "https://api.example.com",
        apiKey: "sk-test",
        extraHeaders: null,
        enabled: true,
      })),
    },
    ...over,
  };
}

describe("resolveUitestAiModel（AJ2）", () => {
  it("缺省：用户空间默认（id 2）优先于首个启用（id 1）", async () => {
    const resolution = await resolveUitestAiModel(prismaLike());
    expect(resolution).toMatchObject({ kind: "ok", modelRowId: 2 });
  });

  it("缺省回退：workspace 默认不在启用集时落首个启用", async () => {
    const db = prismaLike({
      model: {
        findMany: vi.fn(async () => [
          { id: 1, providerId: 11, modelId: "m-1", enabled: true },
        ]),
      },
      workspace: { findMany: vi.fn(async () => [{ defaultModelId: 99 }]) },
    });
    const resolution = await resolveUitestAiModel(db);
    expect(resolution).toMatchObject({ kind: "ok", modelRowId: 1 });
  });

  it("显式指定存在且可用 → 用它（优先于默认）", async () => {
    const resolution = await resolveUitestAiModel(prismaLike(), 1);
    expect(resolution).toMatchObject({ kind: "ok", modelRowId: 1 });
  });

  it("显式指定禁用/缺失 → unavailable 带原因，不回退（裁定 2）", async () => {
    const resolution = await resolveUitestAiModel(prismaLike(), 99);
    expect(resolution.kind).toBe("unavailable");
    if (resolution.kind === "unavailable") {
      expect(resolution.reason).toContain("指定");
    }
  });

  it("显式指定的服务商禁用 → unavailable，不回退", async () => {
    const db = prismaLike({
      provider: {
        findUnique: vi.fn(async () => ({
          type: "openai-compatible",
          baseUrl: "",
          apiKey: null,
          extraHeaders: null,
          enabled: false,
        })),
      },
    });
    const resolution = await resolveUitestAiModel(db, 1);
    expect(resolution.kind).toBe("unavailable");
  });

  it("全部候选耗尽（comfyui 无对话能力）→ unavailable「未配置可用模型」", async () => {
    const db = prismaLike({
      workspace: { findMany: vi.fn(async () => [{ defaultModelId: null }]) },
      provider: {
        findUnique: vi.fn(async () => ({
          type: "comfyui",
          baseUrl: "",
          apiKey: null,
          extraHeaders: null,
          enabled: true,
        })),
      },
    });
    const resolution = await resolveUitestAiModel(db);
    expect(resolution.kind).toBe("unavailable");
  });
});

describe("makeUitestVisionInvoke（AJ3；批 2 usage 扩形）", () => {
  it("图片转 image_url part + 文本 part，超时 signal 透传；usage 缺席 null", async () => {
    const invoke = vi.fn(
      async (
        _messages: unknown[],
        _opts: { signal: AbortSignal },
      ): Promise<{ content: unknown }> => ({ content: "ok" }),
    );
    const chatModel = { invoke } as unknown as BaseChatModel;
    const visionInvoke = makeUitestVisionInvoke(chatModel);
    const result = await visionInvoke({
      images: [Buffer.from("png-bytes")],
      prompt: "判断",
      timeoutMs: 1234,
    });
    expect(result.text).toBe("ok");
    expect(result.usage).toBeNull(); // fake invoke 未提供 usage 元数据
    const [messages, opts] = invoke.mock.calls[0]!;
    expect(opts.signal).toBeInstanceOf(AbortSignal);
    const message = messages[0] as { content: Array<Record<string, unknown>> };
    expect(message.content).toEqual([
      {
        type: "image_url",
        image_url: {
          url: expect.stringContaining("data:image/png;base64,"),
        },
      },
      { type: "text", text: "判断" },
    ]);
  });

  it("usage_metadata 在场 → { inputTokens, outputTokens } 映射（批 2）", async () => {
    const invoke = vi.fn(
      async (): Promise<{
        content: unknown;
        usage_metadata: { input_tokens: number; output_tokens: number };
      }> => ({
        content: "ok",
        usage_metadata: { input_tokens: 3, output_tokens: 5 },
      }),
    );
    const chatModel = { invoke } as unknown as BaseChatModel;
    const visionInvoke = makeUitestVisionInvoke(chatModel);
    const result = await visionInvoke({
      images: [Buffer.from("png-bytes")],
      prompt: "判断",
    });
    expect(result.text).toBe("ok");
    expect(result.usage).toEqual({ inputTokens: 3, outputTokens: 5 });
  });

  it("usage 提取回退：无 usage_metadata 时读 response_metadata.usage.prompt_tokens/completion_tokens（批 2 triage ②）", async () => {
    const invoke = vi.fn(
      async (): Promise<{
        content: unknown;
        response_metadata: {
          usage: { prompt_tokens: number; completion_tokens: number };
        };
      }> => ({
        content: "ok",
        response_metadata: {
          usage: { prompt_tokens: 7, completion_tokens: 3 },
        },
      }),
    );
    const chatModel = { invoke } as unknown as BaseChatModel;
    const visionInvoke = makeUitestVisionInvoke(chatModel);
    const result = await visionInvoke({
      images: [Buffer.from("png-bytes")],
      prompt: "判断",
    });
    expect(result.text).toBe("ok");
    expect(result.usage).toEqual({ inputTokens: 7, outputTokens: 3 });
  });

  it("usage_metadata 优先于 response_metadata.usage（两源同时在取前者）", async () => {
    const invoke = vi.fn(
      async (): Promise<{
        content: unknown;
        usage_metadata: { input_tokens: number; output_tokens: number };
        response_metadata: {
          usage: { prompt_tokens: number; completion_tokens: number };
        };
      }> => ({
        content: "ok",
        usage_metadata: { input_tokens: 11, output_tokens: 13 },
        response_metadata: {
          usage: { prompt_tokens: 7, completion_tokens: 3 },
        },
      }),
    );
    const chatModel = { invoke } as unknown as BaseChatModel;
    const visionInvoke = makeUitestVisionInvoke(chatModel);
    const result = await visionInvoke({
      images: [Buffer.from("png-bytes")],
      prompt: "判断",
    });
    expect(result.usage).toEqual({ inputTokens: 11, outputTokens: 13 });
  });

  it("images 空数组 → 产出纯文本 HumanMessage（content 为字符串，无空 image part）", async () => {
    // 批 3 无图诊断路径：content 直接用 prompt 字符串（不再拼空 image
    // parts 的数组形态）
    const invoke = vi.fn(
      async (_messages: unknown[]): Promise<{ content: unknown }> => ({
        content: "ok",
      }),
    );
    const chatModel = { invoke } as unknown as BaseChatModel;
    const visionInvoke = makeUitestVisionInvoke(chatModel);
    await visionInvoke({ images: [], prompt: "诊断" });
    const [messages] = invoke.mock.calls[0]!;
    const message = messages[0] as { content: unknown };
    expect(message.content).toBe("诊断");
  });
});

describe("parseVisionVerdict（AJ3）", () => {
  it("合法 JSON 三态 + reason；undetermined 也是合法 verdict", () => {
    expect(
      parseVisionVerdict('{"verdict":"agrees","reason":"按钮文案变了"}'),
    ).toEqual({ verdict: "agrees", reason: "按钮文案变了" });
    expect(
      parseVisionVerdict('{"verdict":"undetermined","reason":"图像模糊"}'),
    ).toMatchObject({ verdict: "undetermined", reason: "图像模糊" });
  });

  it("代码围栏包裹的 JSON 可解析", () => {
    expect(
      parseVisionVerdict('```\n{"verdict":"disagrees","reason":"时间戳"}\n```'),
    ).toMatchObject({ verdict: "disagrees" });
  });

  it("verdict 非法值 → null；非 JSON 文本含 verdict 词 → 兜底采纳", () => {
    expect(parseVisionVerdict('{"verdict":"ok"}')).toBeNull();
    expect(parseVisionVerdict("我认为这属于 disagrees 类误报")).toMatchObject({
      verdict: "disagrees",
    });
  });

  it("合法 JSON 但 verdict 非三态：reason 散文含 verdict 词也不兜底（词兜底只服务全文非 JSON——final review fix 波）", () => {
    // 词兜底曾会扫这段 reason 散文里的 agrees 误判（verdict:"ok" 被当成 agrees）
    expect(
      parseVisionVerdict('{"verdict":"ok","reason":"与 agrees 一致"}'),
    ).toBeNull();
  });

  it("完全垃圾与空串 → null", () => {
    expect(parseVisionVerdict("页面加载失败")).toBeNull();
    expect(parseVisionVerdict("")).toBeNull();
  });
});

/** 批 4（AJ27，T2 审查顺手项 ②）：断言两态宽解析 parseAssertVerdict 表驱动
 *  直测——照 parseVisionVerdict 的单测块形态（合法 JSON / 围栏 / 非法
 *  verdict 不兜底 / 非 JSON 全文的词兜底 / jsonParsed 早退纪律） */
describe("parseAssertVerdict（批 4，AJ27）", () => {
  it("合法 pass/fail JSON + reason", () => {
    expect(
      parseAssertVerdict('{"verdict":"pass","reason":"页面符合预期"}'),
    ).toEqual({ verdict: "pass", reason: "页面符合预期" });
    expect(
      parseAssertVerdict('{"verdict":"fail","reason":"页面缺少登录按钮"}'),
    ).toEqual({ verdict: "fail", reason: "页面缺少登录按钮" });
  });

  it("代码围栏包裹的 JSON 可解析", () => {
    expect(
      parseAssertVerdict('```\n{"verdict":"fail","reason":"按钮缺失"}\n```'),
    ).toMatchObject({ verdict: "fail", reason: "按钮缺失" });
  });

  it("非法 verdict → null（jsonParsed 早退——不走词兜底）", () => {
    expect(parseAssertVerdict('{"verdict":"maybe"}')).toBeNull();
    // 合法 JSON 但 verdict 非两态：reason 散文含两态词也不兜底（词兜底只
    // 服务「全文非 JSON」形态——final review fix 波同款纪律）
    expect(
      parseAssertVerdict('{"verdict":"ok","reason":"与 pass 一致"}'),
    ).toBeNull();
  });

  it("非 JSON 全文含两态词 → 兜底采纳（模型没按 JSON 回时的最低保障）", () => {
    expect(parseAssertVerdict("我认为页面符合预期，判定 pass")).toMatchObject({
      verdict: "pass",
      reason: "",
    });
    expect(parseAssertVerdict("整体来看是 fail 的")).toMatchObject({
      verdict: "fail",
    });
  });

  it("完全垃圾与空串 → null（中文失败词不触发词兜底——只认英文两态词）", () => {
    expect(parseAssertVerdict("页面加载失败")).toBeNull();
    expect(parseAssertVerdict("")).toBeNull();
    expect(parseAssertVerdict("无结论")).toBeNull();
  });
});
