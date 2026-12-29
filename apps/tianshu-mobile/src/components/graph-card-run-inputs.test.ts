/**
 * GraphCard 试运行输入面接线守卫（node 环境无渲染器，源码文本口径）：
 * 输入面用到的纯函数与记忆存储的导入在位、运行携 payload、记忆读写
 * 都接上；输入面文案键 zh/en 双语齐备。
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(new URL(import.meta.url)));

const card = readFileSync(join(here, "GraphCard.tsx"), "utf8");
const zh = JSON.parse(
  readFileSync(join(here, "../i18n/locales/zh-CN/orchestration.json"), "utf8"),
) as Record<string, unknown>;
const en = JSON.parse(
  readFileSync(join(here, "../i18n/locales/en-US/orchestration.json"), "utf8"),
) as Record<string, unknown>;

const KEYS = [
  "runInputsTitle",
  "runInputsRequiredMark",
  "runInputsJsonHint",
  "runInputsEnumHint",
  "runInputsMissing",
  "runInputsInvalidJson",
];

describe("GraphCard 试运行输入面接线守卫", () => {
  it("输入面纯函数与记忆存储导入在位", () => {
    expect(card).toContain("fieldsOfGraphJson");
    expect(card).toContain("initialValueOf");
    expect(card).toContain("runPayloadOf");
    expect(card).toContain("firstIssueOf");
    expect(card).toContain("getLastRunInputs");
    expect(card).toContain("saveLastRunInputs");
  });

  it("运行携输入载荷与写入记忆（发起成功后写，桌面同语义）", () => {
    expect(card).toContain("runGraph(graph.id, payload)");
    expect(card).toContain(
      "saveLastRunInputs(activeConnId, graph.id, payload)",
    );
  });

  it("输入面文案键 zh/en 双语包都登记", () => {
    for (const key of KEYS) {
      expect(typeof zh[key]).toBe("string");
      expect(typeof en[key]).toBe("string");
    }
  });
});
