/**
 * 摘要轮验收判定（会话压缩加固设计 §5 CH2）：判定次序 被停止 → 模型出错
 * → 被截断 → 没有正文 → 成功，每种结局钉住条件与产物；异常路径的判定；
 * 摘要轮回执的验收（编排器抛错 / 交回结局二选一）
 */
import { describe, expect, it } from "vitest";
import {
  exceptionVerdict,
  judgeSummaryRound,
  judgeSummaryTurn,
  type SummaryTurnOutcome,
} from "./compaction-verdict";

const text = (value: string) => ({ type: "text", text: value });

/** 一个没出错、没被停止、落了 assistant 行的回合结局（按需覆盖） */
const outcome = (
  overrides: Partial<SummaryTurnOutcome> = {},
): SummaryTurnOutcome => ({
  savedMessageId: 7,
  blocks: [text("摘要正文")],
  aborted: false,
  ...overrides,
});

describe("judgeSummaryTurn（CH2 判定表）", () => {
  it("被停止：终态落定时中止信号已触发 → aborted——有正文、带错误码都不算数", () => {
    expect(judgeSummaryTurn(outcome({ aborted: true }))).toEqual({
      kind: "aborted",
    });
    expect(
      judgeSummaryTurn(
        outcome({
          aborted: true,
          errorCode: "UPSTREAM_ERROR",
          errorMessage: "boom",
        }),
      ),
    ).toEqual({ kind: "aborted" });
  });

  it("模型出错：errorCode 在场 → failure/modelError，detail = errorMessage", () => {
    expect(
      judgeSummaryTurn(
        outcome({ errorCode: "UPSTREAM_ERROR", errorMessage: "boom" }),
      ),
    ).toStrictEqual({
      kind: "failure",
      reason: "modelError",
      detail: "boom",
    });
  });

  it("模型出错：errorMessage 为空串时 detail 键缺席", () => {
    expect(
      judgeSummaryTurn(outcome({ errorCode: "UPSTREAM_ERROR" })),
    ).toStrictEqual({ kind: "failure", reason: "modelError" });
    // 空串同样不带键（提示里不出空的详情行）
    expect(
      judgeSummaryTurn(
        outcome({ errorCode: "UPSTREAM_ERROR", errorMessage: "" }),
      ),
    ).toStrictEqual({ kind: "failure", reason: "modelError" });
  });

  it("模型出错：detail 同样截到 500 字符（上游报文原文不撑爆详情行）", () => {
    const exact = "y".repeat(500);
    const judged = judgeSummaryTurn(
      outcome({ errorCode: "UPSTREAM_ERROR", errorMessage: `${exact}z` }),
    );
    expect(judged).toStrictEqual({
      kind: "failure",
      reason: "modelError",
      detail: `${exact}…`,
    });
    expect(
      judgeSummaryTurn(
        outcome({ errorCode: "UPSTREAM_ERROR", errorMessage: exact }),
      ),
    ).toStrictEqual({ kind: "failure", reason: "modelError", detail: exact });
  });

  it("blocks 畸形（缺席 / null / 含 null 元素）按空处理，不抛——判 empty，回滚不被跳过", () => {
    const malformed = [
      undefined,
      null,
      [null],
      [text("正文"), null],
    ] as unknown as Array<SummaryTurnOutcome["blocks"]>;
    for (const blocks of malformed) {
      expect(judgeSummaryTurn(outcome({ blocks }))).toEqual({
        kind: "failure",
        reason: "empty",
      });
    }
    // 判定次序不变：畸形块不挡在前面的被停止 / 模型出错
    expect(
      judgeSummaryTurn(outcome({ blocks: null as never, aborted: true })),
    ).toEqual({ kind: "aborted" });
    expect(
      judgeSummaryTurn(
        outcome({ blocks: null as never, errorCode: "UPSTREAM_ERROR" }),
      ),
    ).toStrictEqual({ kind: "failure", reason: "modelError" });
  });

  it("被截断：任一块带 truncated → failure/truncated（半截摘要不回填）", () => {
    expect(
      judgeSummaryTurn(
        outcome({
          blocks: [
            text("半截摘要"),
            { type: "text", text: "", truncated: true },
          ],
        }),
      ),
    ).toEqual({ kind: "failure", reason: "truncated" });
    // 推理块上的截断标记同样算（推理把额度花光、正文一个字没出的情形）
    expect(
      judgeSummaryTurn(
        outcome({
          blocks: [
            { type: "thinking", text: "…", truncated: true },
            text("正文"),
          ],
        }),
      ),
    ).toEqual({ kind: "failure", reason: "truncated" });
    // truncated: false 不算截断
    expect(
      judgeSummaryTurn(
        outcome({
          blocks: [{ type: "text", text: "正文", truncated: false }],
        }),
      ),
    ).toEqual({ kind: "success", summaryText: "正文" });
  });

  it("没有正文：没有 assistant 行 → failure/empty（块里齐全也不行）", () => {
    expect(judgeSummaryTurn(outcome({ savedMessageId: undefined }))).toEqual({
      kind: "failure",
      reason: "empty",
    });
  });

  it("没有正文：text 块拼完去空白后为空 → failure/empty（非 text 块不算正文）", () => {
    expect(judgeSummaryTurn(outcome({ blocks: [] }))).toEqual({
      kind: "failure",
      reason: "empty",
    });
    expect(
      judgeSummaryTurn(outcome({ blocks: [text("  \n"), text("\t")] })),
    ).toEqual({ kind: "failure", reason: "empty" });
    expect(
      judgeSummaryTurn(
        outcome({ blocks: [{ type: "thinking", text: "只有思考" }] }),
      ),
    ).toEqual({ kind: "failure", reason: "empty" });
  });

  it("没有正文：编排器没交回结局（undefined）同样按 empty（裁定 R7）", () => {
    expect(judgeSummaryTurn(undefined)).toEqual({
      kind: "failure",
      reason: "empty",
    });
  });

  it("成功：summaryText = 全部 text 块按换行拼接，非 text 块不进摘要", () => {
    expect(
      judgeSummaryTurn(
        outcome({
          blocks: [
            { type: "thinking", text: "思考不进摘要" },
            text("第一段"),
            { type: "usage", input: 1, output: 2 },
            text("第二段"),
          ],
        }),
      ),
    ).toEqual({ kind: "success", summaryText: "第一段\n第二段" });
  });

  it("Review Focus 2：「停止」落在收尾窗口——aborted: false + 有正文 + 无错误 → success", () => {
    expect(judgeSummaryTurn(outcome())).toEqual({
      kind: "success",
      summaryText: "摘要正文",
    });
  });

  it("判定次序：出错先于截断，截断先于没有正文", () => {
    const truncatedEmpty = {
      blocks: [{ type: "text", text: "", truncated: true }],
      savedMessageId: undefined,
    };
    expect(
      judgeSummaryTurn(
        outcome({ ...truncatedEmpty, errorCode: "UPSTREAM_ERROR" }),
      ),
    ).toEqual({ kind: "failure", reason: "modelError" });
    expect(judgeSummaryTurn(outcome(truncatedEmpty))).toEqual({
      kind: "failure",
      reason: "truncated",
    });
  });
});

describe("judgeSummaryRound（摘要轮回执：抛错 / 结局二选一）", () => {
  it("编排器抛错 → failure/exception，detail = 错误文本（不看 result）", () => {
    expect(
      judgeSummaryRound({
        result: undefined,
        error: new Error("PERSIST_FAILED"),
      }),
    ).toStrictEqual({
      kind: "failure",
      reason: "exception",
      detail: "PERSIST_FAILED",
    });
    // 抛错时即便带着看似成功的结局也按 exception
    expect(
      judgeSummaryRound({ result: outcome(), error: new Error("x") }),
    ).toStrictEqual({ kind: "failure", reason: "exception", detail: "x" });
  });

  it("不抛错 → 与 judgeSummaryTurn 同结论（成功 / 各种失败逐一对照）", () => {
    const cases: Array<SummaryTurnOutcome | undefined> = [
      outcome(),
      outcome({ aborted: true }),
      outcome({ errorCode: "UPSTREAM_ERROR", errorMessage: "boom" }),
      outcome({ blocks: [{ type: "text", text: "", truncated: true }] }),
      outcome({ savedMessageId: undefined }),
      undefined,
    ];
    for (const result of cases) {
      expect(judgeSummaryRound({ result })).toEqual(judgeSummaryTurn(result));
    }
  });
});

describe("exceptionVerdict（编排器 / 回填抛错的异常路径）", () => {
  it("Error → failure/exception，detail = message", () => {
    expect(exceptionVerdict(new Error("x"))).toStrictEqual({
      kind: "failure",
      reason: "exception",
      detail: "x",
    });
  });

  it("非 Error 抛出值取 String", () => {
    expect(exceptionVerdict("boom")).toStrictEqual({
      kind: "failure",
      reason: "exception",
      detail: "boom",
    });
    expect(exceptionVerdict({ code: 1 })).toStrictEqual({
      kind: "failure",
      reason: "exception",
      detail: "[object Object]",
    });
    expect(exceptionVerdict(null)).toStrictEqual({
      kind: "failure",
      reason: "exception",
      detail: "null",
    });
  });

  it("非 Error 但带字符串 message 的对象取 message（provider 错误的常见形状）；message 不是字符串回落 String", () => {
    expect(exceptionVerdict({ message: "boom", status: 500 })).toStrictEqual({
      kind: "failure",
      reason: "exception",
      detail: "boom",
    });
    expect(exceptionVerdict({ message: 42 })).toStrictEqual({
      kind: "failure",
      reason: "exception",
      detail: "[object Object]",
    });
  });

  it("detail 截到 500 字符：超出截断并加省略号，恰好 500 不动", () => {
    const exact = "x".repeat(500);
    expect(exceptionVerdict(new Error(exact)).detail).toBe(exact);
    const clipped = exceptionVerdict(new Error(`${exact}y`)).detail;
    expect(clipped).toBe(`${exact}…`);
    expect(clipped).toHaveLength(501);
  });
});
