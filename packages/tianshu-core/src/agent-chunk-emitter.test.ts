/**
 * consumeAgentStream 首步 usage 快照单测（校准持久化批 Task 1，F-2 首步
 * 配对锚①②）。合成 StreamEvent 纯对象驱动（desktop tests/ai/
 * agent-chunk-emitter.test.ts 同款夹具形态——emitter 全量行为基线在彼
 * 处，本文件只钉首步快照新面）：
 * - ①工具循环两轮：finish 载荷 firstRun = 第一轮三值（input/cacheRead/
 *   cacheCreation，非回合累计——baseline 配对面取首步才与「同 payload
 *   请求」口径一致）；
 * - ②单轮：firstRun = 总账三值（等价锚——首步=总量，消费方回退口径零
 *   变化）。
 */
import { describe, expect, it } from "vitest";
import {
  consumeAgentStream,
  type EmitterCallbacks,
  type EmitterUsage,
} from "./agent-chunk-emitter";

const asyncOf = <T>(xs: T[]) =>
  (async function* () {
    for (const x of xs) yield x;
  })();

/** 合成事件（只读子集，run-time 形状对齐 StreamEvent 结构） */
interface SyntheticEvent {
  event: string;
  name: string;
  run_id: string;
  tags?: string[];
  metadata?: Record<string, unknown>;
  data?: Record<string, unknown>;
}

const streamChunk = (runId: string, chunk: unknown): SyntheticEvent => ({
  event: "on_chat_model_stream",
  name: "model",
  run_id: runId,
  tags: [],
  metadata: {},
  data: { chunk },
});

const modelEnd = (runId: string, output: unknown): SyntheticEvent => ({
  event: "on_chat_model_end",
  name: "model",
  run_id: runId,
  tags: [],
  metadata: {},
  data: { output },
});

/** anthropic 形态模型轮：末流式 chunk + end 聚合双报同值（D2 去重口径），
 *  usage 含 additional_kwargs.usage 缓存字段 */
const anthropicRound = (
  runId: string,
  usage: {
    input: number;
    output: number;
    cacheRead?: number;
    cacheCreation?: number;
  },
): SyntheticEvent[] => {
  const metadata = { input_tokens: usage.input, output_tokens: usage.output };
  const kwargs = {
    usage: {
      ...metadata,
      cache_read_input_tokens: usage.cacheRead ?? 0,
      cache_creation_input_tokens: usage.cacheCreation ?? 0,
    },
  };
  const chunk = {
    content: "答",
    usage_metadata: metadata,
    additional_kwargs: kwargs,
  };
  return [streamChunk(runId, chunk), modelEnd(runId, chunk)];
};

/** 开放系形态模型轮（无缓存字段） */
const plainRound = (
  runId: string,
  usage: { input: number; output: number },
): SyntheticEvent[] => {
  const chunk = {
    content: "答",
    usage_metadata: {
      input_tokens: usage.input,
      output_tokens: usage.output,
    },
  };
  return [streamChunk(runId, chunk), modelEnd(runId, chunk)];
};

async function collectFinish(events: SyntheticEvent[]): Promise<{
  finish: EmitterUsage | undefined;
}> {
  let finish: EmitterUsage | undefined;
  const cb: EmitterCallbacks = {
    onTextDelta: () => {},
    onReasoningDelta: () => {},
    onToolCall: () => {},
    onToolResult: () => {},
    onToolError: () => {},
    onFinish: (u) => {
      finish = u;
    },
    onError: () => {},
  };
  await consumeAgentStream(asyncOf(events) as never, cb, () => false);
  return { finish };
}

describe("makeUsageAccumulator 首步快照（校准持久化批 Task 1，F-2）", () => {
  it("① 工具循环两轮：finish 载荷首步=第一轮三值（非回合累计）", async () => {
    const { finish } = await collectFinish([
      // 第一轮（首步 LLM 调用）：input 100 / cacheRead 300 / cacheCreation 50
      ...anthropicRound("m1", {
        input: 100,
        output: 5,
        cacheRead: 300,
        cacheCreation: 50,
      }),
      // 第二轮：input 50，无缓存字段
      ...plainRound("m2", { input: 50, output: 9 }),
    ]);
    expect(finish).toBeDefined();
    // 总账仍是回合累计（既有口径不变）
    expect(finish!.input).toBe(150);
    expect(finish!.output).toBe(14);
    expect(finish!.cacheRead).toBe(300);
    expect(finish!.cacheCreation).toBe(50);
    // 首步=第一轮三值：input 100 ≠ 累计 150（F-2 配对面取值口径）
    expect(finish!.firstRun).toEqual({
      input: 100,
      cacheRead: 300,
      cacheCreation: 50,
    });
  });

  it("② 单轮：首步=总账三值（等价锚，消费方回退口径零变化）", async () => {
    const { finish } = await collectFinish([
      ...anthropicRound("m1", {
        input: 100,
        output: 7,
        cacheRead: 300,
        cacheCreation: 50,
      }),
    ]);
    expect(finish).toBeDefined();
    expect(finish!.input).toBe(100);
    expect(finish!.firstRun).toEqual({
      input: 100,
      cacheRead: 300,
      cacheCreation: 50,
    });
  });

  it("①b 全流缺 end 事件（退化流）时 finish 余额兜底结算的首步同样=第一轮", async () => {
    // 只有流式 chunk 上报、无 on_chat_model_end：两轮余额在 finish 一并
    // 兜底 absorb——firstRun 仍按结算序取第一轮（Map 插入序）
    const chunk1 = {
      content: "答",
      usage_metadata: { input_tokens: 100, output_tokens: 5 },
    };
    const chunk2 = {
      content: "续",
      usage_metadata: { input_tokens: 50, output_tokens: 9 },
    };
    const { finish } = await collectFinish([
      streamChunk("m1", chunk1),
      streamChunk("m2", chunk2),
    ]);
    expect(finish!.input).toBe(150);
    expect(finish!.firstRun).toEqual({
      input: 100,
      cacheRead: 0,
      cacheCreation: 0,
    });
  });

  it("①c 首轮无 usage（仅第二轮上报）：首步=首个 settled run（第二轮）即总账", async () => {
    const { finish } = await collectFinish([
      // 第一轮只发文本，无 usage_metadata（弱上报形态 provider）
      streamChunk("m1", { content: "答" }),
      modelEnd("m1", { content: "答" }),
      ...plainRound("m2", { input: 50, output: 9 }),
    ]);
    expect(finish!.input).toBe(50);
    expect(finish!.firstRun).toEqual({
      input: 50,
      cacheRead: 0,
      cacheCreation: 0,
    });
  });

  it("②b 无任何 usage：onFinish(undefined)，无首步（无 usage 不产块口径不变）", async () => {
    const { finish } = await collectFinish([
      streamChunk("m1", { content: "答" }),
    ]);
    expect(finish).toBeUndefined();
  });
});
