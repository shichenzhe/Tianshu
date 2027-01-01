/**
 * 运行结果页纯函数库（DR 批2 Task 4，lib/run-viewer.ts；规格 DR30–DR32，裁定
 * R-10、R-11、R-13）：
 * - groupRunSteps：按顶层步序号归组——块（loop / branch）以汇总行为父行状态，
 *   没有汇总行取子行里最坏的、耗时求和、原因取第一条失败或异常行；快照不可用
 *   时是不是块退回看该组最后一行的 stepKind；
 * - 筛选 / 默认选中 / 计数 / 进度只看父行状态（子行不单独参与，R-11）；
 * - 焦点行 / 截图行 / 首个失败步（R-13）；
 * - isBlockStepKind：结果行上的 stepKind 是不是块类型——归组的回退分支与运行
 *   结果页步骤清单共用的单份判定（DR 批2 Task 6）；
 * - 视觉步判定与 diff 率解析、状态色点 / 文字色四件从 RunDetail.tsx 原样搬出
 *   的定义在这里直测钉值（渲染面的回归在 run-viewer-screenshot /
 *   run-viewer-tabs / step-list-pane 三个测试）；
 * - parseStepParam 的安全整数上界 / 前导零 / 空白（终审修复波 R-17）与
 *   snapshotMatchesSteps（详情页步骤叠加的对位判据，终审修复波 R-03）。
 * 夹具字段对着 api/uitest.api.ts 的 UitestStepRow 与 core schema 补全。
 */
import { describe, expect, it } from "vitest";
import {
  parseSteps,
  type LocatorChain,
  type UitestStep,
} from "@tianshu/core/uitest/schema";
import type {
  NetworkEntry,
  UitestTraceStep,
} from "@tianshu/core/uitest/runner";
import type { UitestStepRow } from "../../src-react/domains/ai/uitest/api/uitest.api";
import {
  STEP_DOT_CLASS,
  STEP_STATUS_CLASS,
  defaultStepIndex,
  effectiveStepSelection,
  filterStepGroups,
  firstFailedStep,
  focusRowOf,
  groupRunSteps,
  isAiAssertStep,
  isBlockStepKind,
  isVisualStepRow,
  networkRequestsOf,
  parseDiffRatio,
  parseStepParam,
  screenshotRowOf,
  snapshotMatchesSteps,
  stepCounts,
  stepProgress,
  stepRowPosition,
} from "../../src-react/domains/ai/uitest/lib/run-viewer";

let nextId = 1;

/** 步骤结果行夹具：缺省通过、耗时 10ms、无 detail / 截图 / 动作；id 自增 */
function row(
  stepIndex: number,
  overrides: Partial<UitestStepRow> = {},
): UitestStepRow {
  return {
    id: nextId++,
    runId: 1,
    stepIndex,
    stepKind: "act",
    action: null,
    status: "passed",
    detail: null,
    durationMs: 10,
    screenshotPath: null,
    diffImageRelPath: null,
    startedAt: "2026-12-20T00:00:00.000Z",
    ...overrides,
  };
}

const byRole = (name: string): LocatorChain => [
  { by: "role", role: "button", name },
];

const actStep = {
  kind: "act",
  action: "click",
  locators: byRole("登录"),
} satisfies UitestStep;
const gotoStep = { kind: "goto", url: "/home" } satisfies UitestStep;
const loopStep = {
  kind: "loop",
  over: "items",
  steps: [],
} satisfies UitestStep;
const branchStep = {
  kind: "branch",
  condition: { left: "${mode}", op: "eq", right: "edit" },
  then: [],
} satisfies UitestStep;
const screenshotStep = {
  kind: "expect",
  matcher: "screenshot",
  args: {},
} satisfies UitestStep;

const indices = (groups: readonly { index: number }[]) =>
  groups.map((g) => g.index);

describe("groupRunSteps（DR 批2 Task 4，DR30；Review Focus 1）", () => {
  it("非块步：一步一组，状态与耗时就是那一行的；step 是快照里同序号的那一步", () => {
    const groups = groupRunSteps(
      [row(0), row(1, { status: "failed", detail: "超时", durationMs: 30 })],
      [actStep, actStep],
    );
    expect(
      groups.map((g) => [
        g.index,
        g.isBlock,
        g.status,
        g.durationMs,
        g.summary,
        g.rows.length,
      ]),
    ).toEqual([
      [0, false, "passed", 10, null, 1],
      [1, false, "failed", 30, null, 1],
    ]);
    expect(groups[1].reason).toBe("超时");
    expect(groups[0].step).toBe(actStep);
    expect(groups[1].step).toBe(actStep);
    expect(groups[1].rows).toHaveLength(1);
  });

  it("通过的循环块：子行归到父步下，最后一行是汇总行——父行取汇总行的状态与耗时，没有原因", () => {
    const rows = [
      row(1, { stepKind: "act", action: "fill" }),
      row(1, { stepKind: "act", action: "click" }),
      row(1, {
        stepKind: "loop",
        status: "passed",
        detail: "共 2 轮",
        durationMs: 99,
      }),
    ];
    const [group] = groupRunSteps(rows, [loopStep]);
    expect(group.isBlock).toBe(true);
    expect(group.summary).toBe(rows[2]);
    expect(group.rows).toEqual(rows);
    expect(group.status).toBe("passed");
    expect(group.durationMs).toBe(99);
    expect(group.reason).toBeNull();
  });

  it("失败的分支块：没有汇总行——父行取最坏状态、耗时是子行之和、原因取第一条失败行", () => {
    const rows = [
      row(1, { stepKind: "goto", status: "passed", durationMs: 5 }),
      // 跳过的子行没有耗时（落表为 0，与真实运行同形）
      row(1, { stepKind: "expect", status: "skipped", durationMs: 0 }),
      row(1, {
        stepKind: "expect",
        status: "failed",
        detail: "文本不包含「退出」",
        durationMs: 20,
      }),
    ];
    const [group] = groupRunSteps(rows, [branchStep]);
    expect(group.summary).toBeNull();
    expect(group.status).toBe("failed");
    expect(group.durationMs).toBe(25);
    expect(group.reason).toBe("文本不包含「退出」");
  });

  it("嵌套块：里层块的汇总行与子行都归在最外层的序号下，里层的汇总行不被当成父行的；父行耗时不重复计里层块", () => {
    // 外层循环（序号 2）里有一个通过的内层循环、其后一步异常——外层失败、没有汇总行。
    // 执行核（runner.ts runBlockSteps → runLoop）先落内层的子行、再落内层汇总行
    // （耗时以块首起算，已覆盖它自己的子行），都带着外层的序号
    const rows = [
      row(2, { stepKind: "act", action: "fill", durationMs: 4 }), // 里层循环第 1 轮
      row(2, {
        stepKind: "loop",
        status: "passed",
        detail: "共 1 轮",
        durationMs: 4,
      }), // 里层汇总
      row(2, {
        stepKind: "act",
        status: "error",
        detail: "节点已分离",
        durationMs: 6,
      }),
    ];
    const [group] = groupRunSteps(rows, [actStep, actStep, loopStep]);
    expect(group.summary).toBeNull();
    expect(group.status).toBe("error");
    // 叶子行 4 + 6；里层汇总行（4，已覆盖它前面那片叶子）不再加——否则多算一个里层块的时长
    expect(group.durationMs).toBe(10);
    expect(group.reason).toBe("节点已分离");
  });

  it("多层嵌套每片叶子只计一次：外层失败时，已通过的内层块的汇总行跳过、它们的子行各计一次；全部通过时仍取外层汇总行", () => {
    // 夹具照执行核的落表顺序造（runBlockSteps：子步逐个落表，嵌套块递归——
    // 先落它自己的子行、再落它的汇总行；外层块失败就不落外层汇总行）。
    // 外层分支（序号 3，失败）：act A → 内层循环 count 2（体：act B、act C）→
    // 内层分支（then：act D）→ act E 失败
    const act = (action: string, durationMs: number) =>
      row(3, { stepKind: "act", action, durationMs });
    const rows = [
      act("fill", 4),
      act("click", 1), // 内层循环第 1 轮
      act("check", 1),
      act("click", 1), // 内层循环第 2 轮
      act("check", 1),
      row(3, {
        stepKind: "loop",
        status: "passed",
        detail: "共 2 轮",
        durationMs: 9,
      }), // 内层循环汇总（覆盖上面四片叶子）
      act("press", 3),
      row(3, {
        stepKind: "branch",
        status: "passed",
        detail: "命中 then 分支",
        durationMs: 5,
      }), // 内层分支汇总（覆盖 act D）
      row(3, {
        stepKind: "act",
        action: "click",
        status: "failed",
        detail: "[branch:eq] 元素未找到",
        durationMs: 6,
      }),
    ];
    const [group] = groupRunSteps(rows, [
      actStep,
      actStep,
      actStep,
      branchStep,
    ]);
    expect(group.summary).toBeNull();
    expect(group.status).toBe("failed");
    // 叶子：4 + 1 + 1 + 1 + 1 + 3 + 6；两条内层汇总行（9、5）不计——整组直接求和会得 31
    expect(group.durationMs).toBe(17);
    expect(group.reason).toBe("[branch:eq] 元素未找到");

    // 三层嵌套（外层分支 → 内层循环 → 再内层分支）超出 schema 的深度上限
    // （schemaDepth：块体算一层、最深 2），真实数据里不会有——这里只钉「跳过
    // 内层汇总行」的规则与层数无关：两层的汇总都跳过，叶子各计一次
    const deep = [
      act("click", 3), // 再内层分支的 then
      row(3, {
        stepKind: "branch",
        status: "passed",
        detail: "命中 then 分支",
        durationMs: 5,
      }),
      act("fill", 2), // 内层循环里、再内层分支之后的叶子
      row(3, {
        stepKind: "loop",
        status: "passed",
        detail: "共 1 轮",
        durationMs: 12,
      }),
      row(3, {
        stepKind: "act",
        action: "click",
        status: "error",
        detail: "节点已分离",
        durationMs: 6,
      }),
    ];
    const [deepGroup] = groupRunSteps(deep, [
      actStep,
      actStep,
      actStep,
      branchStep,
    ]);
    expect(deepGroup.status).toBe("error");
    // 叶子：3 + 2 + 6；汇总 5、12 不计
    expect(deepGroup.durationMs).toBe(11);

    // 外层整组通过：末尾是外层汇总行，父行直接取它的耗时（不求和、不看内层）
    const passed = [
      act("click", 1),
      row(3, {
        stepKind: "loop",
        status: "passed",
        detail: "共 1 轮",
        durationMs: 7,
      }),
      row(3, {
        stepKind: "branch",
        status: "passed",
        detail: "命中 then 分支",
        durationMs: 20,
      }),
    ];
    const [passedGroup] = groupRunSteps(passed, [
      actStep,
      actStep,
      actStep,
      branchStep,
    ]);
    expect(passedGroup.summary).toBe(passed[2]);
    expect(passedGroup.durationMs).toBe(20);
  });

  it("快照越界或为空：step 为 undefined；是不是块退回看最后一行的 stepKind", () => {
    const [noSnapshot] = groupRunSteps(
      [row(0, { stepKind: "loop", detail: "共 1 轮" })],
      [],
    );
    expect(noSnapshot.step).toBeUndefined();
    expect(noSnapshot.isBlock).toBe(true);
    expect(noSnapshot.summary).not.toBeNull();
    // 越界同理：快照比序号短
    const [outOfRange] = groupRunSteps(
      [row(5, { stepKind: "branch", detail: "走 then" })],
      [actStep],
    );
    expect(outOfRange.step).toBeUndefined();
    expect(outOfRange.isBlock).toBe(true);
    expect(outOfRange.summary?.status).toBe("passed");
    // 快照里有这一步就以快照为准：快照说不是块，行上的 stepKind 不参与
    const [snapshotWins] = groupRunSteps(
      [row(0, { stepKind: "loop", detail: "共 1 轮" })],
      [actStep],
    );
    expect(snapshotWins.isBlock).toBe(false);
    expect(snapshotWins.summary).toBeNull();
  });

  it("最坏状态的次序：异常 > 失败 > 跳过 > 通过；原因取第一条失败或异常行；保持首次出现的顺序", () => {
    const errorOverFailed = groupRunSteps(
      [
        row(0, { status: "failed", detail: "先失败", durationMs: 1 }),
        row(0, { status: "error", detail: "后异常", durationMs: 2 }),
      ],
      [loopStep],
    )[0];
    expect(errorOverFailed.status).toBe("error");
    expect(errorOverFailed.durationMs).toBe(3);
    // 原因是第一条失败或异常行（失败在前），不是最坏的那一条
    expect(errorOverFailed.reason).toBe("先失败");

    const failedOverSkipped = groupRunSteps(
      [
        row(0, { status: "skipped", durationMs: 0 }),
        row(0, { status: "failed", detail: null, durationMs: 2 }),
      ],
      [branchStep],
    )[0];
    expect(failedOverSkipped.status).toBe("failed");
    // 失败行自己没有 detail 时原因就是 null（透传，不编造）
    expect(failedOverSkipped.reason).toBeNull();

    const skippedOverPassed = groupRunSteps(
      [
        row(0, { status: "passed" }),
        row(0, { status: "skipped", durationMs: 0 }),
      ],
      [branchStep],
    )[0];
    expect(skippedOverPassed.status).toBe("skipped");
    expect(skippedOverPassed.reason).toBeNull();

    const allSkipped = groupRunSteps(
      [row(0, { stepKind: "loop", status: "skipped", durationMs: 0 })],
      [loopStep],
    )[0];
    expect(allSkipped.isBlock).toBe(true);
    expect(allSkipped.summary).toBeNull();
    expect(allSkipped.status).toBe("skipped");

    // 顺序按首次出现，不按序号大小重排
    const order = groupRunSteps(
      [row(2), row(0), row(1), row(2, { status: "failed", detail: "x" })],
      [actStep, actStep, actStep],
    );
    expect(indices(order)).toEqual([2, 0, 1]);
    expect(order[0].rows).toHaveLength(2);
    expect(order[0].status).toBe("failed");
    expect(order[1].index).toBe(0);
    expect(order[2].index).toBe(1);

    expect(groupRunSteps([], [actStep])).toEqual([]);
  });
});

describe("筛选 / 默认选中 / 计数 / 进度（DR30）", () => {
  // 四组：通过的 goto、失败的分支块（子行里有一条 skipped）、异常的 act、跳过的 act
  const goto = row(0, { stepKind: "goto" });
  const blockChildren = [
    row(1, { stepKind: "act", action: "click" }),
    row(1, { stepKind: "expect", status: "skipped", durationMs: 0 }),
    row(1, {
      stepKind: "expect",
      status: "failed",
      detail: "文本不包含「退出」",
      durationMs: 20,
    }),
  ];
  const errorAct = row(2, { status: "error", detail: "浏览器崩溃" });
  const skippedAct = row(3, { status: "skipped", durationMs: 0 });
  const groups = groupRunSteps(
    [goto, ...blockChildren, errorAct, skippedAct],
    [gotoStep, branchStep, actStep, actStep],
  );

  it("筛选「失败和异常」「跳过」按父行状态留整块；子行不单独参与", () => {
    expect(indices(groups)).toEqual([0, 1, 2, 3]);
    // all：全留，返回新数组（不改入参）
    const all = filterStepGroups(groups, "all");
    expect(all).not.toBe(groups);
    expect(indices(all)).toEqual([0, 1, 2, 3]);
    // problems：失败的块与异常的 act；块里通过 / 跳过的子行跟着整块留下
    const problems = filterStepGroups(groups, "problems");
    expect(indices(problems)).toEqual([1, 2]);
    expect(problems[0].rows).toEqual(blockChildren);
    expect(problems[0].rows).toHaveLength(3);
    // skipped：只有父行是跳过的组——块里那条跳过的子行不算
    const skipped = filterStepGroups(groups, "skipped");
    expect(indices(skipped)).toEqual([3]);
    // 入参没被动过
    expect(groups).toHaveLength(4);
    expect(filterStepGroups([], "problems")).toEqual([]);
  });

  it("默认选中第一条失败或异常的步；全过选第一步；空结果没有选中", () => {
    // 第一个失败或异常的组是失败的块（序号 1），不是后面那个异常的 act
    expect(defaultStepIndex(groups)).toBe(1);
    expect(
      defaultStepIndex(filterStepGroups(groups, "problems").slice(1)),
    ).toBe(2);
    const allPassed = groupRunSteps(
      [row(0), row(1), row(2)],
      [actStep, actStep, actStep],
    );
    expect(defaultStepIndex(allPassed)).toBe(0);
    // 全过或全跳过（没有失败和异常）时也是第一步
    expect(defaultStepIndex(filterStepGroups(groups, "skipped"))).toBe(3);
    // 异常在失败之前时选异常那一步（按出现顺序取第一条，不比谁更坏）
    expect(
      defaultStepIndex(
        groupRunSteps(
          [
            row(0, { status: "error", detail: "浏览器崩溃" }),
            row(1, { status: "failed", detail: "x" }),
          ],
          [actStep, actStep],
        ),
      ),
    ).toBe(0);
    expect(defaultStepIndex([])).toBeNull();
  });

  it("计数按父行状态；进度 = 已出结果的步数 / totalSteps，封顶 100", () => {
    // 块只按父行计一次（失败）；它那条跳过的子行不进 skipped
    expect(stepCounts(groups)).toEqual({
      passed: 1,
      failed: 1,
      error: 1,
      skipped: 1,
    });
    expect(stepCounts([])).toEqual({
      passed: 0,
      failed: 0,
      error: 0,
      skipped: 0,
    });
    // 四步都出结果：totalSteps=4 → 100；只跑到一半：8 步里 4 步 → 50
    expect(stepProgress(groups, 4)).toBe(100);
    expect(stepProgress(groups, 8)).toBe(50);
    // 快照步数比已出结果的少（封顶，不出 133）
    expect(stepProgress(groups, 3)).toBe(100);
    // 取整：1/3 → 33、2/3 → 67
    expect(stepProgress(groups.slice(0, 1), 3)).toBe(33);
    expect(stepProgress(groups.slice(0, 2), 3)).toBe(67);
    expect(stepProgress([], 5)).toBe(0);
    expect(stepProgress(groups, 0)).toBe(0);
    expect(stepProgress(groups, -1)).toBe(0);
  });

  it("effectiveStepSelection：选中的步被筛选藏掉时落到第一行", () => {
    const problems = filterStepGroups(groups, "problems");
    // 选中的是通过的 goto（序号 0）——被「失败和异常」藏掉了 → 落到第一行（序号 1）
    expect(effectiveStepSelection(problems, 0)).toBe(1);
    // 选中的仍在可见集合里：原样保留（不是第一行也保留）
    expect(effectiveStepSelection(problems, 2)).toBe(2);
    expect(effectiveStepSelection(groups, 3)).toBe(3);
    // 没有选中（URL 里没给 step）时是第一行
    expect(effectiveStepSelection(problems, null)).toBe(1);
    expect(effectiveStepSelection(groups, null)).toBe(0);
    // 空结果：没有可落的行
    expect(effectiveStepSelection([], 0)).toBeNull();
    expect(effectiveStepSelection([], null)).toBeNull();
  });
});

describe("焦点行 / 截图行 / 首个失败步（DR31、DR32）", () => {
  // 失败的分支块：通过的子行有图、跳过的子行、失败的子行（焦点）
  const shotChild = row(1, {
    stepKind: "act",
    action: "click",
    screenshotPath: "uitest/runs/1/step-1.png",
  });
  const skippedChild = row(1, {
    stepKind: "expect",
    status: "skipped",
    durationMs: 0,
  });
  const failedChild = row(1, {
    stepKind: "expect",
    status: "failed",
    detail: "文本不包含「退出」",
    screenshotPath: "uitest/runs/1/step-3.png",
  });
  const errorChild = row(1, {
    stepKind: "act",
    status: "error",
    detail: "节点已分离",
  });
  const branch = (children: UitestStepRow[]) =>
    groupRunSteps(children, [branchStep])[0];

  it("块的焦点行是第一条失败或异常的子行；全过是汇总行", () => {
    expect(focusRowOf(branch([shotChild, skippedChild, failedChild]))).toBe(
      failedChild,
    );
    // 失败或异常的行里取第一条（出现在前的），不是最坏的
    expect(focusRowOf(branch([failedChild, errorChild]))).toBe(failedChild);
    expect(focusRowOf(branch([errorChild, failedChild]))).toBe(errorChild);
    // 全过的块：汇总行
    const summary = row(1, {
      stepKind: "branch",
      status: "passed",
      detail: "走 then",
      durationMs: 30,
    });
    expect(focusRowOf(branch([shotChild, summary]))).toBe(summary);
    // 没有失败行也没有汇总行（整块被跳过）：最后一行
    const skippedBlock = row(0, {
      stepKind: "branch",
      status: "skipped",
      durationMs: 0,
    });
    expect(focusRowOf(groupRunSteps([skippedBlock], [branchStep])[0])).toBe(
      skippedBlock,
    );
    // 非块步：就是那一行（通过 / 失败都一样）
    const plain = row(0, { status: "failed", detail: "超时" });
    expect(focusRowOf(groupRunSteps([plain], [actStep])[0])).toBe(plain);
    const passed = row(0);
    expect(focusRowOf(groupRunSteps([passed], [actStep])[0])).toBe(passed);
  });

  it("截图行：焦点行有图取焦点行；焦点行没图取组内第一张有图的；都没有为 null", () => {
    // 焦点行（失败的子行）自己有图：取它，不取更早那张通过的子行
    expect(
      screenshotRowOf(branch([shotChild, skippedChild, failedChild])),
    ).toBe(failedChild);
    // 焦点行没图：组内第一张有图的行（按落表顺序）
    const bareFailed = { ...failedChild, screenshotPath: null };
    expect(screenshotRowOf(branch([shotChild, skippedChild, bareFailed]))).toBe(
      shotChild,
    );
    // 焦点行在前的失败行有图，后面的通过行也有图：仍取焦点行
    const laterShot = {
      ...skippedChild,
      screenshotPath: "uitest/runs/1/x.png",
    };
    expect(screenshotRowOf(branch([failedChild, laterShot]))).toBe(failedChild);
    // 都没有图：null
    expect(screenshotRowOf(branch([skippedChild, bareFailed]))).toBeNull();
    // 全过的块：汇总行没图，取子行里第一张
    const summary = row(1, {
      stepKind: "branch",
      status: "passed",
      detail: "走 then",
      durationMs: 30,
    });
    expect(screenshotRowOf(branch([shotChild, summary]))).toBe(shotChild);
    expect(screenshotRowOf(branch([skippedChild, summary]))).toBeNull();
    // diff 图不算「有图」（看的是 screenshotPath）
    expect(
      screenshotRowOf(
        branch([{ ...bareFailed, diffImageRelPath: "uitest/runs/1/d.png" }]),
      ),
    ).toBeNull();
  });

  it("networkRequestsOf：「网络」标签对一个组列的请求——组内每一行各配一个 trace 步，取 network 的并集，行序即执行序（V-I1）", () => {
    const entry = (url: string): NetworkEntry => ({
      ts: 1,
      url,
      method: "GET",
      status: 200,
    });
    const traceStep = (network: NetworkEntry[]): UitestTraceStep => ({
      index: 0,
      kind: "act",
      status: "passed",
      durationMs: 1,
      network,
    });
    // 通过的循环块：两条子行 + 汇总行。汇总行的 trace 步按构造恒无请求（执行核
    // 对块摘要给 network: []），焦点行正是它——按焦点行取会是空
    const rows = [
      row(0, { id: 201, action: "click", durationMs: 100 }),
      row(0, { id: 202, action: "click", durationMs: 80 }),
      row(0, {
        id: 203,
        stepKind: "loop",
        detail: "共 2 轮",
        durationMs: 180,
      }),
    ];
    const group = groupRunSteps(rows, [loopStep])[0]!;
    expect(focusRowOf(group)).toBe(rows[2]);
    const byRow = new Map<number, UitestTraceStep | undefined>([
      [201, traceStep([entry("/a1"), entry("/a2")])],
      [202, traceStep([entry("/b1")])],
      [203, traceStep([])],
    ]);
    const pair = (r: UitestStepRow) => byRow.get(r.id);
    expect(networkRequestsOf(group, pair).map((e) => e.url)).toEqual([
      "/a1",
      "/a2",
      "/b1",
    ]);
    // 失败的块：全部行都在（焦点行只是第一条失败的子行，之后的行也有请求）
    const failed = groupRunSteps(
      [
        row(0, { id: 211, action: "click", status: "failed" }),
        row(0, { id: 212, action: "click", status: "skipped", durationMs: 0 }),
      ],
      [loopStep],
    )[0]!;
    const byRowFailed = new Map<number, UitestTraceStep | undefined>([
      [211, traceStep([entry("/f1")])],
      [212, traceStep([])],
    ]);
    expect(
      networkRequestsOf(failed, (r) => byRowFailed.get(r.id)).map((e) => e.url),
    ).toEqual(["/f1"]);
    // 非块的组只有一行：就是那一行的请求
    const plain = groupRunSteps([row(3, { id: 221 })], [actStep])[0]!;
    expect(
      networkRequestsOf(plain, (r) =>
        r.id === 221 ? traceStep([entry("/p")]) : undefined,
      ).map((e) => e.url),
    ).toEqual(["/p"]);
    // 配不上 trace 步的行（trace 侧没有对应步）不贡献请求
    expect(networkRequestsOf(plain, () => undefined)).toEqual([]);
    expect(networkRequestsOf(plain, (r) => byRow.get(r.id))).toEqual([]);
  });

  it("firstFailedStep：取第一个失败或异常的组里第一条失败或异常的行；全过为 null", () => {
    const goto = row(0, { stepKind: "goto" });
    const block = [shotChild, skippedChild, failedChild];
    const laterError = row(2, { status: "error", detail: "浏览器崩溃" });
    const groups = groupRunSteps(
      [goto, ...block, laterError],
      [gotoStep, branchStep, actStep],
    );
    // 第一个失败或异常的组是块（序号 1），行是块里第一条失败或异常的子行
    expect(firstFailedStep(groups)).toEqual({ index: 1, row: failedChild });
    // 块通过了时轮到后面那个异常的 act
    const passedSummary = row(1, {
      stepKind: "branch",
      status: "passed",
      detail: "走 then",
      durationMs: 30,
    });
    expect(
      firstFailedStep(
        groupRunSteps(
          [goto, shotChild, passedSummary, laterError],
          [gotoStep, branchStep, actStep],
        ),
      ),
    ).toEqual({ index: 2, row: laterError });
    // 非块的失败步
    const plain = row(0, { status: "failed", detail: "超时" });
    expect(firstFailedStep(groupRunSteps([plain], [actStep]))).toEqual({
      index: 0,
      row: plain,
    });
    // 全过 / 空：null
    expect(
      firstFailedStep(groupRunSteps([row(0), row(1)], [actStep, actStep])),
    ).toBeNull();
    expect(firstFailedStep([])).toBeNull();
  });

  it("stepRowPosition：行在全序结果里的下标（trace 配对的入参）", () => {
    const steps = [
      row(0, { stepKind: "goto" }),
      shotChild,
      skippedChild,
      failedChild,
    ];
    expect(stepRowPosition(steps, failedChild)).toBe(3);
    expect(stepRowPosition(steps, skippedChild)).toBe(2);
    expect(stepRowPosition(steps, steps[0])).toBe(0);
    // 同序号的多行各是各的下标（配对按「该序号第几次出现」数）
    expect(new Set(steps.map((r) => stepRowPosition(steps, r)))).toEqual(
      new Set([0, 1, 2, 3]),
    );
    // 不在结果里：-1
    expect(stepRowPosition(steps, row(9))).toBe(-1);
    expect(stepRowPosition([], failedChild)).toBe(-1);
  });

  it("stepRowPosition：行是拷贝出来的也能配对（按行 id，不靠对象引用）", () => {
    const steps = [
      row(0, { id: 101, stepKind: "goto" }),
      row(1, { id: 102 }),
      row(1, { id: 103 }),
    ];
    // 页面若传了拷贝过的行（不是 steps 里的同一批对象），照样找得到下标
    const copied = (id: number): UitestStepRow => ({
      ...steps.find((candidate) => candidate.id === id)!,
    });
    expect(stepRowPosition(steps, copied(103))).toBe(2);
    expect(stepRowPosition(steps, copied(101))).toBe(0);
    // id 对不上（别的运行的行）：-1
    expect(stepRowPosition(steps, row(1, { id: 999 }))).toBe(-1);
  });

  it("parseStepParam：'3' → 3；'abc'、'-1'、''、null → null", () => {
    expect(parseStepParam("3")).toBe(3);
    expect(parseStepParam("0")).toBe(0);
    expect(parseStepParam("abc")).toBeNull();
    expect(parseStepParam("-1")).toBeNull();
    expect(parseStepParam("")).toBeNull();
    expect(parseStepParam(null)).toBeNull();
    expect(parseStepParam(undefined)).toBeNull();
    // 带空格、小数、带其它字符的都不算整数字符串
    expect(parseStepParam(" 3")).toBeNull();
    expect(parseStepParam("3 ")).toBeNull();
    expect(parseStepParam("3.0")).toBeNull();
    expect(parseStepParam("3x")).toBeNull();
  });

  // 终审修复波 R-17（B Minor 4）：安全整数上界与前导零两臂此前没有用例
  it("parseStepParam 边界（R-17）：超出安全整数范围 → null；前导零照常解析；带空白 → null", () => {
    expect(parseStepParam("99999999999999999999")).toBeNull();
    expect(parseStepParam("9007199254740991")).toBe(9007199254740991);
    expect(parseStepParam("9007199254740992")).toBeNull();
    expect(parseStepParam("007")).toBe(7);
    expect(parseStepParam(" 2")).toBeNull();
    expect(parseStepParam("2 ")).toBeNull();
  });

  // 终审修复波 R-03：详情页步骤叠加的对位判据
  it("snapshotMatchesSteps：两边经 parseSteps 再比——文本不等但结构等算对得上；步骤不同或快照解析不了算对不上", () => {
    const steps = parseSteps(
      '[{"kind":"goto","url":"/login"},{"kind":"act","action":"click","locators":[{"by":"css","selector":"#go"}]}]',
    );
    // compact 与带排版的原文：结构等
    expect(snapshotMatchesSteps(JSON.stringify(steps, null, 2), steps)).toBe(
      true,
    );
    // 键序不同、可选项缺席：parseSteps 归一后仍等
    expect(
      snapshotMatchesSteps(
        '[{"url":"/login","kind":"goto"},{"action":"click","kind":"act","locators":[{"selector":"#go","by":"css"}]}]',
        steps,
      ),
    ).toBe(true);
    // 那次运行之后少了一步 / 换了地址
    expect(
      snapshotMatchesSteps('[{"kind":"goto","url":"/login"}]', steps),
    ).toBe(false);
    expect(
      snapshotMatchesSteps(
        '[{"kind":"goto","url":"/other"},{"kind":"act","action":"click","locators":[{"by":"css","selector":"#go"}]}]',
        steps,
      ),
    ).toBe(false);
    // 快照解析不了（旧端 schema 不认识的步骤、非 JSON）
    expect(snapshotMatchesSteps('[{"kind":"warp"}]', steps)).toBe(false);
    expect(snapshotMatchesSteps("not json", steps)).toBe(false);
  });

  it("从 RunDetail.tsx 搬出的四件：视觉步判定、diff 率解析、状态色点 / 文字色", () => {
    // 视觉步：快照 matcher=screenshot 首选
    expect(
      isVisualStepRow(row(0, { stepKind: "expect" }), screenshotStep),
    ).toBe(true);
    // 快照缺失 / 解析失败时 detail 文案前缀兜底（三种视觉步产物）
    const visualDetail = (detail: string) =>
      row(0, { stepKind: "expect", status: "failed", detail });
    expect(
      isVisualStepRow(
        visualDetail("视觉基线不一致：diff 25% > 阈 2%"),
        undefined,
      ),
    ).toBe(true);
    expect(isVisualStepRow(visualDetail("基线尺寸过期：…"), undefined)).toBe(
      true,
    );
    expect(isVisualStepRow(visualDetail("已捕获基线"), undefined)).toBe(true);
    // 非视觉：别的 detail、或 detail 相同但不是 expect 行
    expect(isVisualStepRow(visualDetail("元素未找到"), undefined)).toBe(false);
    expect(
      isVisualStepRow(
        row(0, { stepKind: "act", detail: "已捕获基线" }),
        undefined,
      ),
    ).toBe(false);
    expect(isVisualStepRow(row(0, { stepKind: "expect" }), actStep)).toBe(
      false,
    );
    expect(isVisualStepRow(row(0, { stepKind: "expect" }), undefined)).toBe(
      false,
    );

    // diff 率：取 diff 值百分数；非视觉失败步与 null 不命中
    expect(parseDiffRatio("视觉基线不一致：diff 25% > 阈 2%")).toBe("25%");
    expect(parseDiffRatio("视觉基线不一致：diff 12.5% > 阈 2%")).toBe("12.5%");
    expect(parseDiffRatio("元素未找到：登录按钮")).toBeNull();
    expect(parseDiffRatio(null)).toBeNull();

    expect(STEP_DOT_CLASS).toEqual({
      passed: "bg-emerald-500",
      failed: "bg-destructive",
      error: "bg-destructive",
      skipped: "bg-muted-foreground/40",
    });
    expect(STEP_STATUS_CLASS).toEqual({
      passed: "text-emerald-600 dark:text-emerald-400",
      failed: "text-destructive",
      error: "text-destructive",
      skipped: "text-muted-foreground",
    });
  });
});

describe("isBlockStepKind（DR 批2 Task 6：块类型判定单份）", () => {
  it("loop / branch 为真；其余六种 kind 为假", () => {
    expect(isBlockStepKind("loop")).toBe(true);
    expect(isBlockStepKind("branch")).toBe(true);
    for (const kind of [
      "goto",
      "act",
      "extract",
      "expect",
      "wait",
      "screenshot",
    ]) {
      expect(isBlockStepKind(kind)).toBe(false);
    }
  });

  it("空串、未知的 kind、大小写不同的写法为假", () => {
    expect(isBlockStepKind("")).toBe(false);
    expect(isBlockStepKind("legacy")).toBe(false);
    expect(isBlockStepKind("Loop")).toBe(false);
  });
});

/** AI 判定批 4（AJ28，spec 2026-12-31-uitest-llm-judgment）：ai 断言行判定
 *  ——双信源同构（快照 matcher=ai 首选 + detail 的 [AI 断言] 前缀兜底，
 *  isVisualStepRow 同款），两清单的「AI 断言」徽标与真浏览器冒烟路径 X 都
 *  消费这份判据。兜底信源覆盖快照解析失败 / 越界（capture undefined）——
 *  行的 detail 前缀就是判据（core runner 的 detail 文案锚） */
describe("isAiAssertStep（AI 判定批 4，AJ28 双信源）", () => {
  const aiStep = {
    kind: "expect",
    matcher: "ai",
    args: { prompt: "页面显示登录成功" },
  } satisfies UitestStep;

  it("快照信源（首选）：快照 matcher=ai → 真——不看 detail", () => {
    expect(isAiAssertStep(row(0, { stepKind: "expect" }), aiStep)).toBe(true);
    // capture 在且是 ai 步：行 detail 为 null / 别的行形态都算（快照说了算）
    expect(
      isAiAssertStep(row(0, { stepKind: "expect", detail: null }), aiStep),
    ).toBe(true);
  });

  it("detail 兜底：快照缺失（解析失败 / 越界）时行 detail 的前缀生效", () => {
    expect(
      isAiAssertStep(
        row(0, {
          stepKind: "expect",
          detail: "[AI 断言] 页面符合预期",
        }),
        undefined,
      ),
    ).toBe(true);
    // 快照在但不是 ai 步、行 detail 带前缀（运行快照与中心库不同步的防御
    // 面）——兜底信源生效
    expect(
      isAiAssertStep(
        row(0, { stepKind: "expect", detail: "[AI 断言] 页面符合预期" }),
        actStep,
      ),
    ).toBe(true);
  });

  it("假形态：无前缀 detail / 非 expect 行带前缀 / 快照与 detail 都不指名", () => {
    expect(
      isAiAssertStep(
        row(0, { stepKind: "expect", detail: "文本不包含「退出」" }),
        actStep,
      ),
    ).toBe(false);
    // [AI 断言] 前缀只可能出现在 expect 行的 detail（core runner 文案锚）——
    // 其它 stepKind 的同前缀 detail 不认（防御）
    expect(
      isAiAssertStep(
        row(0, { stepKind: "act", detail: "[AI 断言] x" }),
        undefined,
      ),
    ).toBe(false);
    expect(
      isAiAssertStep(row(0, { stepKind: "expect", detail: null }), actStep),
    ).toBe(false);
    expect(
      isAiAssertStep(row(0, { stepKind: "expect", detail: null }), undefined),
    ).toBe(false);
  });
});
