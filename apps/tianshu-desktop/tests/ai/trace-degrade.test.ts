/**
 * 降级判定与清单（并行汇合批 4，设计 §8）：trace 条目 success + fallback
 * 即降级；清单按节点聚合——运行拓扑画布、轨迹视图、运行记录列表三处共用
 * 这一份判定。
 */
import { describe, expect, it } from "vitest";

import {
  degradedNodes,
  degradedTooltip,
  isDegradedEntry,
  rowTone,
} from "@/domains/ai/orchestration/lib/trace-degrade";
import type { TraceEntry } from "@/domains/ai/orchestration/components/GraphRunTraceView";

const entry = (id: string, name: string, extra: object = {}) =>
  ({
    id,
    name,
    status: "success",
    startedAt: "2026-12-25T00:00:00.000Z",
    durationMs: 5,
    ...extra,
  }) as TraceEntry;

describe("isDegradedEntry", () => {
  it("success 且带 fallback 才算降级", () => {
    expect(
      isDegradedEntry(
        entry("a", "甲", { fallback: { code: "x", message: "m" } }),
      ),
    ).toBe(true);
    expect(isDegradedEntry(entry("a", "甲"))).toBe(false);
    expect(isDegradedEntry(entry("a", "甲", { status: "failed" }))).toBe(false);
    expect(isDegradedEntry(entry("a", "甲", { status: "skipped" }))).toBe(
      false,
    );
    // status === "success" 这半边也要钉住：failed + fallback 不算降级
    expect(
      isDegradedEntry(
        entry("a", "甲", {
          status: "failed",
          fallback: { code: "x", message: "m" },
        }),
      ),
    ).toBe(false);
  });
});

describe("degradedNodes", () => {
  it("按节点聚合：保留首次出现的先后，原因取末次，count 是降级的轮数", () => {
    expect(
      degradedNodes([
        entry("b", "乙", { fallback: { code: "x", message: "m1" } }),
        entry("a", "甲", { fallback: { code: "y", message: "m2" } }),
        entry("b", "乙", { status: "failed" }),
        entry("c", "丙"),
        entry("b", "乙", { fallback: { code: "z", message: "m3" } }),
      ]),
    ).toEqual([
      { id: "b", name: "乙", reason: "z: m3", count: 2 },
      { id: "a", name: "甲", reason: "y: m2", count: 1 },
    ]);
  });

  it("没有降级条目 → 空数组（升级前存的运行记录）", () => {
    expect(degradedNodes([])).toEqual([]);
    expect(
      degradedNodes([entry("a", "甲"), entry("b", "乙", { status: "failed" })]),
    ).toEqual([]);
  });
});

describe("rowTone", () => {
  it("降级条目取 degraded，其余按状态", () => {
    expect(
      rowTone(entry("a", "甲", { fallback: { code: "x", message: "m" } })),
    ).toBe("degraded");
    expect(rowTone(entry("a", "甲"))).toBe("success");
    expect(rowTone(entry("a", "甲", { status: "failed" }))).toBe("failed");
  });
});

describe("degradedTooltip", () => {
  it("一行一个节点：名称、多轮降级标出次数、原因；分隔符走文案键", () => {
    const keys: string[] = [];
    const t = (key: string, options?: Record<string, unknown>) => {
      keys.push(key);
      return `${options?.name}${options?.times}: ${options?.reason}`;
    };
    const text = degradedTooltip(
      [
        { id: "a", name: "抓取", reason: "http_500: 服务端错误", count: 2 },
        { id: "b", name: "通知", reason: "llm_timeout: 超时", count: 1 },
      ],
      t,
    );
    expect(text).toBe("抓取 ×2: http_500: 服务端错误\n通知: llm_timeout: 超时");
    expect(keys).toEqual([
      "chat:orchestration.runs.degradedLine",
      "chat:orchestration.runs.degradedLine",
    ]);
  });
});
