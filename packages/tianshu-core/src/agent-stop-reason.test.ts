/**
 * StopReasonTracker（设计 §8.2）：generations[0] 两种形状都读得到；带嵌套
 * 标签的事件不计（本轮自己是嵌套循环时不过滤）；新一轮 handleLLMStart 清掉
 * 上一轮的标记，最后一次 handleLLMEnd 说了算
 */
import type { LLMResult } from "@langchain/core/outputs";
import { describe, expect, it } from "vitest";
import { StopReasonTracker } from "./agent-stop-reason";
import type { StopReasonSource } from "./llm-stop-reason";
import { NESTED_AGENT_EVENT_TAG } from "./run-chat-stream";

const NESTED = [NESTED_AGENT_EVENT_TAG, "seq:step:2"];
const LENGTH = { responseMetadata: { finish_reason: "length" } };
const STOP = { responseMetadata: { finish_reason: "stop" } };
const end = (source: StopReasonSource): LLMResult =>
  ({
    generations: [
      [
        {
          generationInfo: source.generationInfo,
          message: {
            response_metadata: source.responseMetadata,
            additional_kwargs: source.additionalKwargs,
          },
        },
      ],
    ],
  }) as unknown as LLMResult;

describe("StopReasonTracker（设计 §8.2）", () => {
  it("① generations[0] 是数组与不是数组两种形状都读得到", () => {
    const nested = new StopReasonTracker({ nestedTag: NESTED_AGENT_EVENT_TAG });
    nested.handleLLMEnd(end(LENGTH), "run-1");
    expect(nested.truncated).toBe(true);
    const flat = new StopReasonTracker({ nestedTag: NESTED_AGENT_EVENT_TAG });
    flat.handleLLMEnd(
      {
        generations: [{ generationInfo: { finish_reason: "length" } }],
      } as unknown as LLMResult,
      "run-1",
    );
    expect(flat.truncated).toBe(true);
  });

  it("② 带嵌套标签的事件不计；本轮自己是嵌套循环时不过滤", () => {
    const outer = new StopReasonTracker({ nestedTag: NESTED_AGENT_EVENT_TAG });
    outer.handleLLMEnd(end(LENGTH), "run-1", undefined, NESTED);
    expect(outer.truncated).toBe(false);
    const inner = new StopReasonTracker({
      ownTags: NESTED,
      nestedTag: NESTED_AGENT_EVENT_TAG,
    });
    inner.handleLLMEnd(end(LENGTH), "run-1", undefined, NESTED);
    expect(inner.truncated).toBe(true);
  });

  it("③ 新一轮 handleLLMStart 清掉上一轮的标记；最后一次 handleLLMEnd 说了算", () => {
    const tracker = new StopReasonTracker({
      nestedTag: NESTED_AGENT_EVENT_TAG,
    });
    tracker.handleLLMEnd(end(LENGTH), "run-1");
    expect(tracker.truncated).toBe(true);
    tracker.handleLLMStart({}, [], "run-2");
    expect(tracker.truncated).toBe(false);
    tracker.handleLLMEnd(end(LENGTH), "run-2");
    tracker.handleLLMEnd(end(STOP), "run-3");
    expect(tracker.truncated).toBe(false);
    tracker.handleLLMEnd(end(STOP), "run-4");
    tracker.handleLLMEnd(end(LENGTH), "run-5");
    expect(tracker.truncated).toBe(true);
  });

  it("带嵌套标签的 handleLLMStart 不清零", () => {
    const outer = new StopReasonTracker({ nestedTag: NESTED_AGENT_EVENT_TAG });
    outer.handleLLMEnd(end(LENGTH), "run-1");
    expect(outer.truncated).toBe(true);
    // 嵌套循环的开始不归本轮：不能把这一轮已标上的截断清掉
    outer.handleLLMStart({}, [], "run-2", undefined, undefined, NESTED);
    expect(outer.truncated).toBe(true);
    // 本轮自己的新一轮开始照常清零
    outer.handleLLMStart({}, [], "run-3");
    expect(outer.truncated).toBe(false);
  });

  it("④ name 是固定字符串（BaseCallbackHandler 的抽象成员）", () => {
    expect(
      new StopReasonTracker({ nestedTag: NESTED_AGENT_EVENT_TAG }).name,
    ).toBe("tianshu-stop-reason-tracker");
  });
});
