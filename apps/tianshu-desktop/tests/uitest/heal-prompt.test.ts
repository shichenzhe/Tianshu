// PA 批 4b Task 6：修复 prompt 省略超长上传内容——先省略再判长、带回填说明、块内同样省略。
import { describe, expect, it } from "vitest";
import {
  parseSteps,
  serializeSteps,
  type UitestStep,
} from "@tianshu/core/uitest/schema";
import {
  HEAL_UPLOAD_CONTENT_LIMIT,
  UPLOAD_CONTENT_OMITTED,
  type UitestUploadFile,
} from "@tianshu/core/uitest/upload";
import {
  buildHealPrompt,
  HEAL_PROMPT_SOFT_LIMIT,
} from "../../src-react/domains/ai/uitest/lib/heal-prompt";

type Base = Parameters<typeof buildHealPrompt>[1];
const t = ((key: string, opts?: Record<string, unknown>) => {
  if (key === "uitest:heal.prompt")
    return [
      `[omittedNote]${opts?.omittedNote ?? ""}`,
      `[steps]${opts?.stepsJson ?? ""}`,
      `[uploadNote]${opts?.uploadOmittedNote ?? ""}`,
    ].join("\n");
  if (key === "uitest:heal.stepsOmitted") return "【已收窗口】";
  if (key === "uitest:heal.uploadOmitted")
    return `【已省略:${String(opts?.limit)}:${String(opts?.sentinel)}】`;
  return "";
}) as unknown as Parameters<typeof buildHealPrompt>[0];

const LONG = "L".repeat(HEAL_UPLOAD_CONTENT_LIMIT + 1);
/** 恰在阈值上的内容：不超过阈值，不省略 */
const SHORT = "s".repeat(HEAL_UPLOAD_CONTENT_LIMIT);
/** 判长用的长内容：省略前把 prompt 顶过 1900，省略后远低于 1900 */
const BIG = "B".repeat(1500);
const goto: UitestStep = { kind: "goto", url: "/" };
const gotos = (count: number): UitestStep[] =>
  Array.from({ length: count }, () => ({ kind: "goto", url: "/" }));
const css = (selector: string) => [{ by: "css" as const, selector }];
const upload = (files: UitestUploadFile[]): UitestStep => ({
  kind: "act",
  action: "upload",
  locators: css("#files"),
  files,
});

/** 取 upload 步的文件列表（取值断言用；不是带文件的 upload 步就让用例红在这里） */
function filesOf(step: UitestStep | undefined): UitestUploadFile[] {
  if (
    step?.kind !== "act" ||
    step.action !== "upload" ||
    step.files === undefined
  ) {
    throw new Error("不是带文件的 upload 步");
  }
  return step.files;
}

/** prompt 里交给模型的步骤 JSON（桩模板把它夹在 [steps] 与 [uploadNote] 之间） */
function stepsJsonOf(prompt: string): string {
  const start = prompt.indexOf("[steps]") + "[steps]".length;
  return prompt.slice(start, prompt.indexOf("\n[uploadNote]", start));
}

/** 步骤 JSON 里换成哨兵的文件个数 */
const omittedFileCount = (stepsJson: string): number =>
  stepsJson.split(`"content":"${UPLOAD_CONTENT_OMITTED}"`).length - 1;

/** 失败 run：快照给步骤，失败步是第 2 步 */
function base(steps: UitestStep[]): Base {
  return {
    caseRow: { name: "上传冒烟", id: 12, baseUrl: "https://a.test" } as never,
    run: { stepsSnapshotJson: serializeSteps(steps), error: null } as never,
    steps: [
      {
        stepIndex: 1,
        status: "failed",
        stepKind: "act",
        action: "upload",
        detail: "元素未找到",
        screenshotPath: null,
      },
    ] as never,
  };
}

describe("buildHealPrompt：先省略超长上传内容再判长（PA 批 4b Task 6）", () => {
  it("上传内容超过 200 字符 → prompt 里是哨兵，原文不出现；短内容原样保留", () => {
    const prompt = buildHealPrompt(
      t,
      base([
        goto,
        upload([
          { name: "big.csv", content: LONG },
          { name: "small.csv", content: SHORT },
        ]),
      ]),
    );
    expect(prompt).not.toContain(LONG);
    expect(filesOf(parseSteps(stepsJsonOf(prompt))[1])).toStrictEqual([
      { name: "big.csv", content: UPLOAD_CONTENT_OMITTED },
      { name: "small.csv", content: SHORT },
    ]);
  });

  it("有被省略的内容 → prompt 带回填说明（uitest:heal.uploadOmitted，带 limit 与 sentinel）", () => {
    const prompt = buildHealPrompt(
      t,
      base([goto, upload([{ name: "big.csv", content: LONG }])]),
    );
    expect(prompt).toContain("【已省略:200:<<content-omitted>>】");
  });

  it("省略后不再超长：原先因上传内容超长的 prompt 不收窗口", () => {
    const steps = [
      goto,
      upload([{ name: "big.csv", content: BIG }]),
      ...gotos(28),
    ];
    const prompt = buildHealPrompt(t, base(steps));
    expect(prompt).not.toContain("【已收窗口】");
    expect(prompt).toContain("【已省略:200:<<content-omitted>>】");
    expect(prompt).not.toContain(BIG);
    expect(prompt.match(/"kind":"goto"/g)).toHaveLength(29);
  });

  it("省略后仍超长 → 照常收窗口，窗口内与说明都在", () => {
    const steps = [
      goto,
      upload([{ name: "big.csv", content: BIG }]),
      ...gotos(78),
    ];
    const prompt = buildHealPrompt(t, base(steps));
    expect(prompt).toContain("【已收窗口】");
    expect(prompt).toContain("【已省略:200:<<content-omitted>>】");
    expect(prompt).toContain(UPLOAD_CONTENT_OMITTED);
    expect(prompt).not.toContain(BIG);
    expect(prompt.length).toBeLessThanOrEqual(HEAL_PROMPT_SOFT_LIMIT);
    // 窗口切片（失败步 ±2）取的是省略后的步骤：窗口里的上传步同样是哨兵
    const windowSteps = parseSteps(stepsJsonOf(prompt));
    expect(windowSteps).toHaveLength(4);
    expect(windowSteps[1]).toStrictEqual(
      upload([{ name: "big.csv", content: UPLOAD_CONTENT_OMITTED }]),
    );
  });

  // PA 批 4b 终审修复波：被省略的上传步落在窗口之外的钉子
  it("被省略的上传步落在窗口之外 → 回填说明照常追加，窗口切片里没有上传步", () => {
    // 上传步在下标 0、失败步在下标 40、共 80 步：省略后仍超长 → 收窗口
    // （失败步 ±2 = 下标 38..42）。切片里一个上传步都没有，但省略确实发生过
    const detail = base([
      upload([{ name: "big.csv", content: BIG }]),
      ...gotos(79),
    ]);
    detail.steps = [
      {
        stepIndex: 40,
        status: "failed",
        stepKind: "goto",
        action: null,
        detail: "元素未找到",
        screenshotPath: null,
      },
    ] as never;
    const prompt = buildHealPrompt(t, detail);
    expect(prompt).toContain("【已收窗口】");
    expect(prompt).toContain("【已省略:200:<<content-omitted>>】");
    expect(prompt).not.toContain(BIG);
    const windowSteps = parseSteps(stepsJsonOf(prompt));
    expect(windowSteps).toHaveLength(5);
    expect(windowSteps.every((step) => step.kind === "goto")).toBe(true);
    expect(omittedFileCount(stepsJsonOf(prompt))).toBe(0);
  });

  it("没有上传步 → prompt 与此前逐字一致（[steps] 后就是快照原串）", () => {
    // 快照原串的键序刻意不同于步骤 schema 的登记序：没省略就沿用原串，不重排
    const snapshot = JSON.stringify([{ url: "/", kind: "goto" }]);
    const detail = base([goto]);
    detail.run.stepsSnapshotJson = snapshot;
    const prompt = buildHealPrompt(t, detail);
    // 回填说明为空（[uploadNote] 后什么都没有）
    expect(prompt).toContain(`[steps]${snapshot}\n[uploadNote]`);
    expect(prompt).not.toContain("【已省略");
  });

  it("loop / branch 块内的上传步同样省略", () => {
    const steps: UitestStep[] = [
      {
        kind: "loop",
        count: 2,
        steps: [upload([{ name: "a.csv", content: LONG }])],
      },
      {
        kind: "branch",
        condition: { left: "x", op: "eq", right: "1" },
        then: [],
        else: [upload([{ name: "b.csv", content: LONG }])],
      },
    ];
    const prompt = buildHealPrompt(t, base(steps));
    expect(prompt).not.toContain(LONG);
    expect(omittedFileCount(stepsJsonOf(prompt))).toBe(2);
  });

  it("快照含超过 200 字符的 base64 文件 → prompt 里的步骤 JSON 是不带 contentBase64 的哨兵，且过得了 parseSteps", () => {
    // 合法 base64（240 字符）：contentBase64 为 true 时步骤校验才放行原内容
    const base64 = "QUJD".repeat(60);
    const prompt = buildHealPrompt(
      t,
      base([
        goto,
        upload([
          {
            name: "p.png",
            mimeType: "image/png",
            content: base64,
            contentBase64: true,
          },
        ]),
      ]),
    );
    // 模型照抄的步骤 JSON 先过得了步骤校验，才到得了保存时的回填
    expect(() => parseSteps(stepsJsonOf(prompt))).not.toThrow();
    const steps = parseSteps(stepsJsonOf(prompt));
    expect(filesOf(steps[1])).toStrictEqual([
      { name: "p.png", mimeType: "image/png", content: UPLOAD_CONTENT_OMITTED },
    ]);
    expect(prompt).toContain("【已省略:200:<<content-omitted>>】");
    expect(prompt).not.toContain(base64);
  });
});
