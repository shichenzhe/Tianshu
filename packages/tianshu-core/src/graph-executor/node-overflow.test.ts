// A3 批 Task 4 / C3-a（2026-11-25）：graphRunNode 超长 IO 外置决策单测——
// clipWithOverflow 纯决策面（落盘动作经 writeRunAsset 注入，本模块不触
// fs）。四主径：≤64KB 透传 / 超限外置（行内前缀 + 外置标注）/ port 返回
// null 降级裸截断 / port 缺席降级裸截断；边界恰 64KB 与 64KB+1，另覆盖
// port 抛错与 runId=null（即席试跑无外置归属）两降级面。
// A3 批 Task 5 / C3-b：外置文件名加轮次段 r{round}——首轮 r1、重入逐轮
// 递增，同节点多轮外置文件不互覆。
import { describe, expect, it, vi } from "vitest";
import {
  clipNodeIo,
  clipWithOverflow,
  NODE_IO_LIMIT,
  overflowRelPath,
} from "./node-overflow";

const ctx = (
  overrides: Partial<Parameters<typeof clipWithOverflow>[1]> = {},
) => ({
  runId: 42,
  nodeId: "llm",
  field: "output",
  round: 1,
  ...overrides,
});

describe("clipWithOverflow ≤64KB 快路径", () => {
  it("恰等于上限：原样透传，不调 writeRunAsset", async () => {
    const writeRunAsset = vi.fn(async () => "/tmp/x.txt");
    const value = "x".repeat(NODE_IO_LIMIT);
    const out = await clipWithOverflow(value, ctx({ writeRunAsset }));
    expect(out.text).toBe(value);
    expect(writeRunAsset).not.toHaveBeenCalled();
  });

  it("远小于上限：原样透传（与旧 slice 截断逐字节一致）", async () => {
    const out = await clipWithOverflow("你好，世界", ctx());
    expect(out.text).toBe("你好，世界");
  });
});

describe("clipWithOverflow 超限外置", () => {
  it("上限+1 触发外置：行内保留 inlinePrefix 前缀 + 外置标注（含返回路径），落盘收全量", async () => {
    const writeRunAsset = vi.fn(
      async () =>
        "/data/root/workflow-assets/run-assets/42/node-llm-output-r1.txt",
    );
    const value = "abcdefghi"; // limit 8 → 9 字符恰越界 1
    const out = await clipWithOverflow(value, ctx({ limit: 8, writeRunAsset }));
    expect(out.text).toBe(
      "abcdefghi\n…[已外置 9 字符，完整内容: /data/root/workflow-assets/run-assets/42/node-llm-output-r1.txt]",
    );
    // 落盘载荷：run-assets/{runId}/node-{nodeId}-{field}-r{round}.txt + 全量内容
    expect(writeRunAsset).toHaveBeenCalledTimes(1);
    expect(writeRunAsset).toHaveBeenCalledWith(
      "run-assets/42/node-llm-output-r1.txt",
      value,
    );
  });

  it("真实量级（>64KB）：默认 2048 前缀 + 标注，N 为全量字符数", async () => {
    const writeRunAsset = vi.fn(async () => "/abs/path.txt");
    const value = "长".repeat(70 * 1024);
    const out = await clipWithOverflow(value, ctx({ writeRunAsset }));
    expect(out.text).toBe(
      `${value.slice(0, 2048)}\n…[已外置 ${70 * 1024} 字符，完整内容: /abs/path.txt]`,
    );
    expect(writeRunAsset).toHaveBeenCalledWith(
      "run-assets/42/node-llm-output-r1.txt",
      value,
    );
  });

  it("环图重入轮次（C3-b）：文件名带轮次段 r{round}，同节点多轮外置不互覆", async () => {
    const writeRunAsset = vi.fn(async () => "/abs/r2.txt");
    const value = "z".repeat(9);
    // round=2（第二轮重入）：文件名 r2——首轮 r1 文件不受覆写
    await clipWithOverflow(value, ctx({ round: 2, limit: 8, writeRunAsset }));
    expect(writeRunAsset).toHaveBeenCalledWith(
      "run-assets/42/node-llm-output-r2.txt",
      value,
    );
  });

  it("overflowRelPath 轮次段：r1/r2 逐轮成文件名（首轮亦带 r1——命名统一）", () => {
    const base = { runId: 42, nodeId: "loop", field: "output" } as const;
    expect(overflowRelPath({ ...base, round: 1 })).toBe(
      "run-assets/42/node-loop-output-r1.txt",
    );
    expect(overflowRelPath({ ...base, round: 12 })).toBe(
      "run-assets/42/node-loop-output-r12.txt",
    );
  });

  it("inlinePrefix 可调（测试缝），标注路径取 port 返回值", async () => {
    const out = await clipWithOverflow(
      "abcdef",
      ctx({
        limit: 3,
        inlinePrefix: 2,
        writeRunAsset: async () => "P",
      }),
    );
    expect(out.text).toBe("ab\n…[已外置 6 字符，完整内容: P]");
  });
});

describe("clipWithOverflow 降级（现状 64KB 裸截断）", () => {
  const big = (n: number) => "y".repeat(n);

  it("port 返回 null（不可写）：降级 slice(0, limit)", async () => {
    const out = await clipWithOverflow(
      big(9),
      ctx({
        limit: 8,
        writeRunAsset: async () => null,
      }),
    );
    expect(out.text).toBe("y".repeat(8));
  });

  it("port 缺席：降级 slice(0, limit)", async () => {
    const out = await clipWithOverflow(big(9), ctx({ limit: 8 }));
    expect(out.text).toBe("y".repeat(8));
  });

  it("port 抛错：吞错降级 slice(0, limit)（外置绝不炸 run）", async () => {
    const out = await clipWithOverflow(
      big(9),
      ctx({
        limit: 8,
        writeRunAsset: async () => {
          throw new Error("disk full");
        },
      }),
    );
    expect(out.text).toBe("y".repeat(8));
  });

  it("runId=null（即席试跑无外置归属）：降级截断且不调 port", async () => {
    const writeRunAsset = vi.fn(async () => "/x.txt");
    const out = await clipWithOverflow(
      big(9),
      ctx({
        runId: null,
        limit: 8,
        writeRunAsset,
      }),
    );
    expect(out.text).toBe("y".repeat(8));
    expect(writeRunAsset).not.toHaveBeenCalled();
  });

  it("默认 limit 恰为 64KB，与 clipNodeIo 同一常量同口径", async () => {
    const out = await clipWithOverflow(big(NODE_IO_LIMIT + 1), ctx());
    expect(out.text).toBe(clipNodeIo(big(NODE_IO_LIMIT + 1)));
    expect(out.text.length).toBe(NODE_IO_LIMIT);
  });
});
