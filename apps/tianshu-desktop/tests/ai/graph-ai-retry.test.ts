// 图 AI 重做定位（纯函数）单测：一条 assistant 回复能不能让模型重做、
// 属于哪个回合
import { describe, expect, it } from "vitest";

import type { MessageRecord } from "@/domains/ai/api/session.api";
import { locateRetryTarget } from "@/domains/ai/orchestration/lib/graph-ai-retry";
import {
  isReadOnlyTurn,
  turnPromptOf,
} from "@/domains/ai/orchestration/lib/graph-ai-retry";

function message(id: number, role: MessageRecord["role"]): MessageRecord {
  return {
    id,
    sessionId: 1,
    role,
    blocks: JSON.stringify([{ type: "text", text: `消息 ${id}` }]),
    createdAt: `2026-12-23T10:0${id}:00.000Z`,
  };
}

/** 两轮问答；第二轮的回复没应用 */
function twoTurns(): MessageRecord[] {
  return [
    message(1, "user"),
    message(2, "assistant"),
    message(3, "user"),
    message(4, "assistant"),
  ];
}

describe("locateRetryTarget", () => {
  it("最后一条 assistant 回复：回合键是它之前最后一条 user 消息的 id", () => {
    expect(locateRetryTarget(twoTurns(), 4)).toEqual({
      ok: true,
      turnKey: 3,
    });
  });

  it("回复之后还有别的消息：不让重做（重做会连带删掉后面的消息）", () => {
    const later = [...twoTurns(), message(5, "user")];
    expect(locateRetryTarget(later, 4)).toEqual({
      ok: false,
      reason: "stale",
    });
  });

  it("回复不在缓存里：missing", () => {
    expect(locateRetryTarget(twoTurns(), 99)).toEqual({
      ok: false,
      reason: "missing",
    });
    expect(locateRetryTarget([], 4)).toEqual({ ok: false, reason: "missing" });
  });

  it("回复之前没有 user 消息：missing（没有可重做的回合）", () => {
    expect(locateRetryTarget([message(4, "assistant")], 4)).toEqual({
      ok: false,
      reason: "missing",
    });
  });

  it("中间夹着 system 行：仍取到之前最近的 user 消息", () => {
    const withSystem = [
      message(1, "user"),
      message(2, "assistant"),
      message(3, "system"),
      message(4, "assistant"),
    ];
    expect(locateRetryTarget(withSystem, 4)).toEqual({
      ok: true,
      turnKey: 1,
    });
  });
});

/** 指定提问原文的一轮问答（user 的 id 由调用方给，回复紧随其后） */
function askedTurn(
  userMessage: MessageRecord,
  prompt: string,
): MessageRecord[] {
  return [
    {
      ...userMessage,
      blocks: JSON.stringify([{ type: "text", text: prompt }]),
    },
    message(userMessage.id + 1, "assistant"),
  ];
}

describe("turnPromptOf", () => {
  it("回复所属回合的提问原文：它之前最近一条 user 消息的 text 块", () => {
    const prompt = "把首节点改成代码节点";
    expect(turnPromptOf(askedTurn(message(3, "user"), prompt), 4)).toBe(prompt);
  });

  it("回复不在列表里、或它之前没有 user 消息：null", () => {
    expect(turnPromptOf(askedTurn(message(3, "user"), "问"), 99)).toBeNull();
    expect(turnPromptOf([message(2, "assistant")], 2)).toBeNull();
  });
});

describe("isReadOnlyTurn", () => {
  const READ_ONLY = [
    "请解释当前工作流的结构与执行流程。",
    "请检查当前工作流并给出改进建议（不要修改图）。",
  ];

  it("内置只读指令原样发出的回合：是（回复里的变更单一律不应用）", () => {
    expect(
      isReadOnlyTurn(askedTurn(message(3, "user"), READ_ONLY[0]), 4, READ_ONLY),
    ).toBe(true);
    expect(
      isReadOnlyTurn(
        askedTurn(message(3, "user"), `  ${READ_ONLY[1]} \n`),
        4,
        READ_ONLY,
      ),
    ).toBe(true);
  });

  it("用户自己写的提问、改过的指令、或没有只读指令清单：不是", () => {
    expect(
      isReadOnlyTurn(
        askedTurn(message(3, "user"), "把首节点改成代码节点"),
        4,
        READ_ONLY,
      ),
    ).toBe(false);
    expect(
      isReadOnlyTurn(
        askedTurn(message(3, "user"), `${READ_ONLY[0]} 顺便加一个节点`),
        4,
        READ_ONLY,
      ),
    ).toBe(false);
    expect(
      isReadOnlyTurn(askedTurn(message(3, "user"), READ_ONLY[0]), 4, []),
    ).toBe(false);
  });
});
