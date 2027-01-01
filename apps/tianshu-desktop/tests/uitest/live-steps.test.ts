/**
 * live-steps 单测（DR 批3 Task 4，DR30/DR33 批 2 终审订正；台账 P3-99）：
 * 运行中的逐步结果——主进程内存表，每条步骤结果产生时推进一行，运行结束
 * 清掉。这里钉：没推过的 run 读回 null（uitest:runGet 据此回落库里的行）；
 * 推几条回几行且 id 从 1 连续递增，字段取自 outcome（action 缺席为 null、
 * startedAt 取 outcome 的真实开始时刻、没有就取推进那一刻）；内存行永远
 * 不带截图 Buffer、也没有 screenshotPath / diff（跑完落库才有）；清掉后回
 * null；两个 run 互不串。接线（onStep 推进 + uitest:stepFinished 广播 +
 * runGet 顶替）在 uitest-ipc.test。
 * 「同形」钉在 schema 上（2027-01-01，合并 origin/main 后补）：内存行的键集合
 * 等于 schema.prisma 里 testStepResult 的字段名——uitest AI 判定批给这张表加
 * 复核结论两列时这里只有手写的键清单，单测照绿、真库 E2E 才红（路径 V）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { StepOutcome } from "@tianshu/core";

import {
  clearLiveSteps,
  pushLiveStep,
  readLiveSteps,
} from "../../electron/domains/ai/uitest/live-steps";

/** schema.prisma 全文——键集合守卫的对照源 */
const SCHEMA_TEXT = readFileSync(
  path.resolve(__dirname, "../../prisma/schema.prisma"),
  "utf8",
);

/** schema.prisma 里一个模型的字段名（按声明次序；剥行内注释，跳过空行与
 *  `@@` 级属性，认不出的行直接报错——写法同
 *  tests/uitest/db-sql-consistency.test.ts 的 schemaFields） */
function schemaFieldNames(model: string): string[] {
  const block = SCHEMA_TEXT.match(
    new RegExp(`model ${model} \\{([\\s\\S]*?)\\n\\}`),
  );
  if (!block) throw new Error(`schema.prisma 缺 model ${model}`);
  const names: string[] = [];
  for (const rawLine of block[1]!.split(/\r?\n/)) {
    const line = rawLine.replace(/\/\/.*$/, "").trim();
    if (line.length === 0 || line.startsWith("@@")) continue;
    const m = line.match(/^(\w+)\s+\w+/);
    if (!m) {
      throw new Error(`schema.prisma model ${model} 无法解析行: ${rawLine}`);
    }
    names.push(m[1]!);
  }
  return names;
}

/** 推进那一刻（假时钟钉死）：outcome 不带 startedAt 时行的 startedAt 取它 */
const NOW = new Date("2026-12-21T10:00:00.000Z");

/** 最小 outcome（index / kind / status / durationMs 必填，其余按用例给） */
function outcome(overrides: Partial<StepOutcome> = {}): StepOutcome {
  return {
    index: 0,
    kind: "goto",
    status: "passed",
    durationMs: 0,
    ...overrides,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
  clearLiveSteps(1);
  clearLiveSteps(2);
});

describe("live-steps（DR 批3 Task 4：运行中的逐步结果内存表）", () => {
  it("没推过的 run → readLiveSteps 回 null（uitest:runGet 据此回落库里的行）", () => {
    expect(readLiveSteps(1)).toBeNull();
  });

  it("推三条 → 回三行：id 1/2/3，stepIndex/stepKind/status/detail/durationMs 取自 outcome，action 缺席为 null", () => {
    pushLiveStep(
      1,
      outcome({ index: 0, kind: "goto", status: "passed", durationMs: 12 }),
    );
    pushLiveStep(
      1,
      outcome({
        index: 1,
        kind: "act",
        action: "click",
        status: "failed",
        detail: "元素不可见",
        durationMs: 34,
      }),
    );
    pushLiveStep(
      1,
      outcome({ index: 2, kind: "expect", status: "skipped", durationMs: 0 }),
    );

    const rows = readLiveSteps(1)!;
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.id)).toEqual([1, 2, 3]);
    expect(rows.map((r) => r.runId)).toEqual([1, 1, 1]);
    expect(rows.map((r) => r.stepIndex)).toEqual([0, 1, 2]);
    expect(rows.map((r) => r.stepKind)).toEqual(["goto", "act", "expect"]);
    expect(rows.map((r) => r.status)).toEqual(["passed", "failed", "skipped"]);
    expect(rows.map((r) => r.detail)).toEqual([null, "元素不可见", null]);
    expect(rows.map((r) => r.durationMs)).toEqual([12, 34, 0]);
    // action：缺席为 null，给了照取
    expect(rows.map((r) => r.action)).toEqual([null, "click", null]);
  });

  it("startedAt 是 Date：outcome 带 startedAt 时等于它，否则是推进那一刻", () => {
    const realStart = new Date("2026-12-21T09:59:59.500Z");
    pushLiveStep(1, outcome({ startedAt: realStart.getTime() }));
    pushLiveStep(1, outcome({ index: 1 }));

    const [withStart, withoutStart] = readLiveSteps(1)!;
    expect(withStart!.startedAt).toBeInstanceOf(Date);
    expect(withStart!.startedAt.getTime()).toBe(realStart.getTime());
    expect(withoutStart!.startedAt).toBeInstanceOf(Date);
    expect(withoutStart!.startedAt.getTime()).toBe(NOW.getTime());
  });

  it("不留截图 Buffer：推一条带 screenshot 的 outcome → 行上没有 screenshot 键，screenshotPath 是 null", () => {
    pushLiveStep(
      1,
      outcome({ kind: "screenshot", screenshot: Buffer.from("png-bytes") }),
    );

    const rows = readLiveSteps(1)!;
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(Object.keys(row)).not.toContain("screenshot");
    expect("screenshot" in row).toBe(false);
    // 整行形状与 testStepResult 行同形（13 个键，无多出的键；键集合另有一条钉在
    // schema 上）
    expect(row).toEqual({
      id: 1,
      runId: 1,
      stepIndex: 0,
      stepKind: "screenshot",
      action: null,
      status: "passed",
      detail: null,
      durationMs: 0,
      screenshotPath: null,
      diffImageRelPath: null,
      reviewStatus: null,
      reviewText: null,
      startedAt: NOW,
    });
  });

  it("内存行与 testStepResult 库行同形：键集合等于 schema.prisma 里这个模型的字段名（uitest:runGet 运行中拿内存行顶替库行，消费端看到的形状不能变）", () => {
    pushLiveStep(1, outcome());
    const keys = Object.keys(readLiveSteps(1)![0]!).sort();
    expect(keys).toEqual(schemaFieldNames("testStepResult").sort());
  });

  it("复核结论两列恒 null：运行中还没有复核（uitest AI 判定批在运行结束后才写），与落库后、复核前的库行一样", () => {
    pushLiveStep(1, outcome({ status: "failed", detail: "文本不符" }));

    const row = readLiveSteps(1)![0]!;
    expect([row.reviewStatus, row.reviewText]).toEqual([null, null]);
  });

  it("clearLiveSteps 之后 → 回 null；再推重新从 1 起", () => {
    pushLiveStep(1, outcome());
    expect(readLiveSteps(1)).toHaveLength(1);

    clearLiveSteps(1);
    expect(readLiveSteps(1)).toBeNull();

    pushLiveStep(1, outcome({ index: 4 }));
    expect(readLiveSteps(1)!.map((r) => [r.id, r.stepIndex])).toEqual([[1, 4]]);
  });

  it("两个 run 互不串：分别推、分别读，清一个不影响另一个", () => {
    pushLiveStep(1, outcome({ index: 0, durationMs: 1 }));
    pushLiveStep(2, outcome({ index: 5, durationMs: 2 }));
    pushLiveStep(1, outcome({ index: 1, durationMs: 3 }));

    expect(readLiveSteps(1)!.map((r) => [r.runId, r.id, r.stepIndex])).toEqual([
      [1, 1, 0],
      [1, 2, 1],
    ]);
    expect(readLiveSteps(2)!.map((r) => [r.runId, r.id, r.stepIndex])).toEqual([
      [2, 1, 5],
    ]);

    clearLiveSteps(1);
    expect(readLiveSteps(1)).toBeNull();
    expect(readLiveSteps(2)).toHaveLength(1);
  });
});
