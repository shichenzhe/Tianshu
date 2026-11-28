/**
 * B4 批 Task 5：runChatStream 校准截断消费面 + usage 块缓存计量（I-2
 * 路由收口 + emitter 补读落块）。chat-stream-golden 同款替身驱动：
 * - calibrationModel 在座时截断计数乘 EMA 比率（比率 < 1 → 同窗保留
 *   更多消息，模型可见输入变化可观察）；缺席 = 现状（种子前后同截断）
 * - 脚本模型 usage 携带 anthropic additional_kwargs.usage 缓存字段 →
 *   usage 块透传 cacheReadTokens/cacheCreationTokens（旧形状无字段）
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  app: {
    getPath: vi.fn(() => `/tmp/tianshu-test-user-data-${process.pid}`),
    getAppPath: vi.fn(() => `/tmp/tianshu-test-app-${process.pid}`),
    isPackaged: false,
  },
}));

vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    message: { findMany: async () => [] },
  },
}));

import {
  calibrationRatio,
  ensureTokenCounting,
  modelFamilyKey,
  recordUsageSample,
  resetTokenCountingForTests,
} from "@tianshu/core";
import { scriptedChatModel } from "./helpers/scripted-chat-model";
import { runChatStream } from "../../electron/domains/ai/chat/chat.service";

const FAMILY = modelFamilyKey("openai-compatible", "cal-model");
const CALIBRATION = {
  providerType: "openai-compatible",
  modelName: "cal-model",
};

/** 10 条各 20 token 的 CJK 历史（截断算术见 history-truncate.test 同款） */
const bigHistory = () =>
  Array.from({ length: 10 }, (_, i) => ({
    role: "user" as const,
    blocks: JSON.stringify([
      { type: "text", text: "字".repeat(20) + (i > 0 ? String(i) : "") },
    ]),
  }));

describe("runChatStream 校准截断 + usage 缓存计量（B4 T5）", () => {
  beforeAll(async () => {
    resetTokenCountingForTests();
    await ensureTokenCounting();
  });

  beforeEach(() => {
    resetTokenCountingForTests();
  });

  it("calibrationModel 在座：比率 < 1 时截断放宽（模型收到更多历史）", async () => {
    resetTokenCountingForTests();
    await ensureTokenCounting();
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY, 100, 50);
    }
    expect(calibrationRatio(FAMILY)).toBeCloseTo(0.5, 10);
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "答" }],
        usage: { input: 5, output: 1 },
      },
    ]);
    // maxTokens 10 + "[]" 预留 → budget ~79、目标 63.2：raw 留 3 条；
    // 校准 0.5 后每条计 10 → 留 6 条。数字尾缀破同构（首条 20 token
    // 与 history-truncate 用例同算术——尾缀消息 21 token 校准 10.5 取整 11，
    // 从尾留 5 条 55 + 第 6 条 11 ≤ 8.2 否 → 实际 5 条；raw 从尾留 3 条）。
    // 断言只锚「校准后 > 现状」与两条数差
    const result = await runChatStream({
      model,
      history: bigHistory(),
      params: { maxTokens: 10 },
      contextWindow: 90,
      calibrationModel: CALIBRATION,
    });
    expect(model.seenInputs[0]).toHaveLength(5);
    expect(result.blocks.at(-1)).toMatchObject({ type: "usage" });
  });

  it("calibrationModel 缺席 = 现状：种子 EMA 后截断条数不变（3 条）", async () => {
    resetTokenCountingForTests();
    await ensureTokenCounting();
    for (let i = 0; i < 3; i++) {
      recordUsageSample(FAMILY, 100, 50);
    }
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "答" }],
        usage: { input: 5, output: 1 },
      },
    ]);
    await runChatStream({
      model,
      history: bigHistory(),
      params: { maxTokens: 10 },
      contextWindow: 90,
    });
    expect(model.seenInputs[0]).toHaveLength(3);
  });

  it("usage 缓存字段透传：脚本模型 additional_kwargs.usage 缓存字段 → usage 块 cacheReadTokens/cacheCreationTokens", async () => {
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "答" }],
        usage: { input: 100, output: 5, cacheRead: 300, cacheCreation: 50 },
      },
    ]);
    const result = await runChatStream({
      model,
      history: [
        {
          role: "user" as const,
          blocks: JSON.stringify([{ type: "text", text: "hi" }]),
        },
      ],
      params: {},
    });
    expect(result.blocks.at(-1)).toEqual({
      type: "usage",
      input: 100,
      output: 5,
      cacheReadTokens: 300,
      cacheCreationTokens: 50,
    });
  });

  it("无缓存字段：usage 块保持旧形状（协议向后兼容）", async () => {
    const { model } = scriptedChatModel([
      {
        steps: [{ kind: "text", delta: "答" }],
        usage: { input: 3, output: 2 },
      },
    ]);
    const result = await runChatStream({
      model,
      history: [
        {
          role: "user" as const,
          blocks: JSON.stringify([{ type: "text", text: "hi" }]),
        },
      ],
      params: {},
    });
    expect(result.blocks.at(-1)).toEqual({
      type: "usage",
      input: 3,
      output: 2,
    });
  });
});
