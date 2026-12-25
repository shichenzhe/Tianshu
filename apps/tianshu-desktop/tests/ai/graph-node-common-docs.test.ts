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
    expect(zh).toContain("等所有上游分支完成");
    expect(zh).not.toContain("勾选");
    expect(en).toMatch(/turn the option off/i);
    expect(en).toContain("Wait for all incoming branches");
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

  it("workflow-creator 技能：介绍等齐与出错策略，不再写「多入边不会等所有上游完成」", () => {
    const skillMd = readFileSync(
      path.resolve(
        __dirname,
        "../../electron/resources/builtin-skills/workflow-creator/SKILL.md",
      ),
      "utf8",
    );
    expect(skillMd).toContain("waitForAll");
    expect(skillMd).toMatch(/onError/);
    expect(skillMd).not.toContain("多入边不会等所有上游完成");
  });
});
