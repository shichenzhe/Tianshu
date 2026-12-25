/**
 * 节点公共字段的文案与说明文字（并行汇合批 3，设计 §7）：校验文案与开关
 * 对齐、AI 面板指令介绍两个公共字段、workflow-creator 技能文档跟上引擎
 * 行为——都对着真实语言包与技能文档原文断言。
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { localizeGraphIssue } from "@/domains/ai/orchestration/lib/graph-editor-model";
import {
  validateGraph,
  type GraphJson,
} from "@/domains/ai/orchestration/api/graph.schema";
import zhChat from "@/i18n/locales/zh-CN/chat.json";
import enChat from "@/i18n/locales/en-US/chat.json";

type Dict = Record<string, unknown>;
const g = (nodes: object[], edges: object[]): GraphJson =>
  ({ version: 1, inputSchema: {}, nodes, edges }) as GraphJson;
const llm = (id: string, extra: object = {}) => ({
  id,
  name: id,
  kind: "llm",
  modelId: 1,
  prompt: "p",
  tools: false,
  outputMode: "text",
  ...extra,
});

describe("节点公共字段的文案与说明文字", () => {
  /** 恒等 t：键与参数原样回显，便于断言透传 */
  const identityT = (key: string, params?: Record<string, unknown>) =>
    params ? `${key}|${JSON.stringify(params)}` : key;
  const validationOf = (chat: Dict): Dict =>
    ((chat.orchestration as Dict).validation as Dict) ?? {};
  const instructionOf = (chat: Dict): string =>
    ((((chat.orchestration as Dict).editor as Dict).ai as Dict)
      .instruction as string) ?? "";
  const editorOf = (chat: Dict): Dict =>
    ((chat.orchestration as Dict).editor as Dict) ?? {};
  /** 技能文档原文 */
  const skillDoc = () =>
    readFileSync(
      path.resolve(
        __dirname,
        "../../electron/resources/builtin-skills/workflow-creator/SKILL.md",
      ),
      "utf8",
    );

  it("环上勾了等齐：validateGraph 报 waitForAllOnCycle（带 nodeId），文案按 code 查", () => {
    const loop = g(
      [
        llm("a", { waitForAll: true }),
        llm("b"),
        { id: "start", name: "开始", kind: "start", variables: [] },
      ],
      [
        { from: "start", to: "a" },
        { from: "a", to: "b" },
        { from: "b", to: "a" },
      ],
    );
    const result = validateGraph(loop);
    expect(result.ok).toBe(false);
    const issue = result.issues.find(
      (item) => item.code === "waitForAllOnCycle",
    );
    expect(issue?.params).toEqual({ nodeId: "a" });
    expect(localizeGraphIssue(issue!, identityT)).toBe(
      'chat:orchestration.validation.waitForAllOnCycle|{"nodeId":"a"}',
    );
  });

  it("waitForAllOnCycle 的文案与开关对齐，并用开关的名字", () => {
    const zh = String(validationOf(zhChat as Dict).waitForAllOnCycle);
    const en = String(validationOf(enChat as Dict).waitForAllOnCycle);
    expect(zh).toContain("关掉");
    expect(zh).toContain(String(editorOf(zhChat as Dict).waitForAll));
    expect(zh).not.toContain("勾选");
    expect(en).toMatch(/turn the option off/i);
    expect(en).toContain(String(editorOf(enChat as Dict).waitForAll));
    expect(en).not.toMatch(/untick/i);
  });

  it("AI 面板指令介绍两个公共字段", () => {
    for (const text of [
      instructionOf(zhChat as Dict),
      instructionOf(enChat as Dict),
    ]) {
      expect(text).toContain("waitForAll");
      expect(text).toContain("onError");
      expect(text).toContain("errorOutput");
    }
  });

  it("AI 面板指令：只在新建并行汇合时加等齐，已有的不动", () => {
    expect(instructionOf(zhChat as Dict)).toContain("新建并行汇合时");
    expect(instructionOf(zhChat as Dict)).toContain("除非用户要求");
    expect(instructionOf(enChat as Dict)).toContain(
      "when you create a parallel join",
    );
    expect(instructionOf(enChat as Dict)).toContain("unless the user asks");
  });

  it("指令与技能文档对 start / approve 的说法和软件实况一致", () => {
    // JSON 层面每种类型都带 onError（缺省 abort）；只是属性面板对这两种类型不显示
    expect(instructionOf(zhChat as Dict)).toContain("除 start / approve 外");
    expect(instructionOf(enChat as Dict)).toContain(
      "other than start / approve",
    );
    expect(skillDoc()).not.toContain("没有 `onError`");
  });

  it("workflow-creator 技能：介绍等齐与出错策略，不再写「多入边不会等所有上游完成」", () => {
    const skillMd = skillDoc();
    expect(skillMd).toContain("waitForAll");
    expect(skillMd).toMatch(/onError/);
    expect(skillMd).not.toContain("多入边不会等所有上游完成");
  });

  it("技能文档：start / approve 只在出错策略上保持缺省，等齐与类型无关", () => {
    const skill = skillDoc();
    expect(skill).toContain("`waitForAll` 看节点是不是汇合点，与类型无关");
    expect(skill).not.toContain("start / approve 保持缺省即可");
    // 模板里的 errorOutput 是失败项死信，与节点配置里的默认值输出不是一回事
    expect(skill).toContain("与节点配置里的 `errorOutput` 不是一回事");
  });

  it("等齐开关的说明提了环的限制；zh 指令的入边数不含糊", () => {
    expect(String(editorOf(zhChat as Dict).waitForAllHint)).toContain(
      "环上的节点不能开",
    );
    expect(String(editorOf(enChat as Dict).waitForAllHint)).toContain(
      "A node on a loop cannot have it on",
    );
    expect(instructionOf(zhChat as Dict)).toContain("两条或更多入边");
  });
});
