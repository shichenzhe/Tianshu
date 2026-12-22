/**
 * v20 回填三的纯函数单测（DR 批1 评审修复轮 1）：按类别分组 / id 归一 /
 * 分批 / 被跳过 id 的告警不依赖数据库——单测直引，不为测它 mock prisma；
 * 取数 SQL 与写回的真库行为由 migration-runner.test.ts 的 v20 用例覆盖。
 * `error ?? detail ?? ""` 的 `??` 是裁定口径（与 Task 2 的 failureCategoryOf
 * 同源——空串 error 不回落 detail），此处一并钉住。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RUN_FAILURE_CATEGORY_BATCH_SIZE,
  chunkRunIds,
  groupRunsByFailureCategory,
  warnSkippedRunIds,
} from "../../electron/infrastructure/migrations/run-failure-category";

const TIMEOUT_TEXT = "Timeout 30000ms exceeded waiting for locator";
const NETWORK_TEXT = "net::ERR_CONNECTION_REFUSED at http://localhost";
const SELECTOR_TEXT = 'waiting for locator "#submit" to be visible';

const row = (
  id: unknown,
  error: string | null = null,
  detail: string | null = null,
) => ({ id, error, detail });

const range = (count: number): number[] =>
  Array.from({ length: count }, (_, i) => i + 1);

afterEach(() => {
  vi.restoreAllMocks();
});

describe("groupRunsByFailureCategory（v20 回填三：归类与分组）", () => {
  it("运行级 error 优先于步 detail：网络 error + 选择器步 detail → network", () => {
    const { idsByCategory } = groupRunsByFailureCategory([
      row(1, NETWORK_TEXT, SELECTOR_TEXT),
    ]);
    expect([...idsByCategory]).toEqual([["network", [1]]]);
  });

  it("error 为 null 时取步 detail：超时文本 → timeout", () => {
    const { idsByCategory } = groupRunsByFailureCategory([
      row(2, null, TIMEOUT_TEXT),
    ]);
    expect([...idsByCategory]).toEqual([["timeout", [2]]]);
  });

  it("两者皆空归 unknown；error 为空串不回落 detail（?? 口径，与 Task 2 同源）", () => {
    const { idsByCategory } = groupRunsByFailureCategory([
      row(3, null, null),
      row(4, "", SELECTOR_TEXT),
    ]);
    expect([...idsByCategory]).toEqual([["unknown", [3, 4]]]);
  });

  it("bigint id 归一为 number（真 Prisma 裸查询对部分整数返回 bigint）；number 原样；类别内保持取数顺序", () => {
    const { idsByCategory, skippedIds } = groupRunsByFailureCategory([
      row(2n, null, TIMEOUT_TEXT),
      row(1, null, TIMEOUT_TEXT),
    ]);
    expect([...idsByCategory]).toEqual([["timeout", [2, 1]]]);
    const ids = idsByCategory.get("timeout")!;
    expect(ids.every((id) => typeof id === "number")).toBe(true);
    expect(skippedIds).toEqual([]);
  });

  it("非法 id（字符串/浮点/NaN/null/超安全范围的 number 与 bigint）被跳过：不进任何类别，原值进 skippedIds 供调用方打日志；合法行照常分组", () => {
    const beyondSafe = 2 ** 53;
    const { idsByCategory, skippedIds } = groupRunsByFailureCategory([
      row(1, null, TIMEOUT_TEXT),
      row("2", null, TIMEOUT_TEXT),
      row(2.5, null, TIMEOUT_TEXT),
      row(Number.NaN, null, TIMEOUT_TEXT),
      row(null, null, TIMEOUT_TEXT),
      row(beyondSafe, null, TIMEOUT_TEXT),
      row(BigInt(beyondSafe), null, TIMEOUT_TEXT),
      row(2, NETWORK_TEXT, null),
    ]);
    expect([...idsByCategory]).toEqual([
      ["timeout", [1]],
      ["network", [2]],
    ]);
    expect(skippedIds).toEqual([
      "2",
      2.5,
      Number.NaN,
      null,
      beyondSafe,
      BigInt(beyondSafe),
    ]);
  });
});

describe("chunkRunIds（v20 回填三：分批）", () => {
  it(`501 个同类别的 id 分成两批（500 + 1）：每批不超过 ${RUN_FAILURE_CATEGORY_BATCH_SIZE}，第二批恰为最后一个 id，拼回即原序`, () => {
    const { idsByCategory } = groupRunsByFailureCategory(
      range(501).map((id) => row(id, null, TIMEOUT_TEXT)),
    );
    const batches = chunkRunIds(idsByCategory.get("timeout")!);
    expect(batches.map((batch) => batch.length)).toEqual([500, 1]);
    expect(batches[1]).toEqual([501]);
    expect(batches.flat()).toEqual(range(501));
  });

  it("恰 500 个 → 一批；空列表 → 零批（不会拼出空的 IN ()）", () => {
    expect(chunkRunIds(range(500))).toHaveLength(1);
    expect(chunkRunIds([])).toEqual([]);
  });

  it("批大小不是正整数（0 / 负数 / NaN / 小数）→ 抛错，不进循环：0 与负数会让非空列表死循环（DR 批1 终审修复的前置守卫）", () => {
    for (const size of [0, -1, Number.NaN, 1.5]) {
      expect(() => chunkRunIds([1, 2], size)).toThrow("批大小须为正整数");
    }
    // 空列表同样先过守卫（不是「空列表就放过」）
    expect(() => chunkRunIds([], 0)).toThrow("批大小须为正整数");
    // 自定义批大小为正整数时照常切分
    expect(chunkRunIds(range(5), 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe("warnSkippedRunIds（v20 回填三：不留无痕丢行）", () => {
  it("有被跳过的 id → console.warn 恰一次：消息带个数，原始值随参交给日志", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    warnSkippedRunIds(["2", 2.5, null]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toEqual(expect.stringContaining("3 个"));
    expect(warn.mock.calls[0]![1]).toEqual(["2", 2.5, null]);
  });

  it("没有被跳过的 id → 不打日志（正常路径零输出）", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    warnSkippedRunIds([]);
    expect(warn).not.toHaveBeenCalled();
  });
});
