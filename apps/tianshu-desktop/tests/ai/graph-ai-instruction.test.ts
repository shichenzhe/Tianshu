// AI 编排面板的指令与回执文案（真实语言包）：指令是这次修复的核心之一——
// 面板会话面前原本同时摆着「调工作流工具」和「回复里给变更单」两条互相
// 矛盾的路，指令必须把路收成一条；回执 / 重做用到的键中英文都要齐
import { describe, expect, it } from "vitest";

import zhChat from "@/i18n/locales/zh-CN/chat.json";
import enChat from "@/i18n/locales/en-US/chat.json";

type Dict = Record<string, unknown>;

function aiDict(chat: Dict): Dict {
  const node = (chat.orchestration as Dict).editor;
  return (node as Dict).ai as Dict;
}

const zh = aiDict(zhChat as Dict);
const en = aiDict(enChat as Dict);

/** 深拍平取全部叶子 key 路径 */
function flatKeys(obj: Dict, prefix = ""): string[] {
  return Object.entries(obj).flatMap(([key, value]) =>
    value && typeof value === "object"
      ? flatKeys(value as Dict, `${prefix}${key}.`)
      : [`${prefix}${key}`],
  );
}

const RETRY_REASONS = [
  "truncated",
  "format",
  "invalid",
  "applyError",
  "conflict",
];

describe("AI 编排面板文案（真实语言包）", () => {
  it("zh 与 en 叶子 key 集合一致", () => {
    expect(new Set(flatKeys(en))).toEqual(new Set(flatKeys(zh)));
  });

  it("指令明令不调用工具，并说明改动由程序直接应用并保存", () => {
    const zhText = zh.instruction as string;
    expect(zhText).toContain("不要调用任何工具");
    expect(zhText).toContain("应用并保存");
    // 不再把模型往工具那条路上引
    expect(zhText).not.toContain("workflow_write");
    expect(zhText).not.toContain("read_skill");
    // 用户要求改图时直接给改动，不停在「将要修改」的描述上
    expect(zhText).toContain("不要只描述");

    const enText = en.instruction as string;
    expect(enText).toMatch(/do not call any tools/i);
    expect(enText).toContain("applied and saved");
    expect(enText).not.toContain("workflow_write");
    expect(enText).not.toContain("read_skill");
  });

  it("指令：只做解释或建议时不给改动——给了就会被直接应用并保存", () => {
    expect(zh.instruction).toContain("不要给出变更单");
    expect(en.instruction).toMatch(/do not give a change set/i);
  });

  it("指令：已有图上优先用变更单；完整图定义是整图替换，可能要用户确认", () => {
    for (const dict of [zh, en]) {
      const text = dict.instruction as string;
      expect(text).toContain(
        dict === zh ? "优先用变更单" : "prefer a change set",
      );
      expect(text).toContain(dict === zh ? "需要用户确认" : "must confirm");
    }
    // 旧的「改动超过半数节点就给完整图」与确认门相抵，不再出现
    expect(zh.instruction).not.toContain("改动超过半数节点");
    expect(en.instruction).not.toMatch(/changing more than half of the nodes/i);
  });

  it("指令仍保留两种输出形态与模型目录插值", () => {
    for (const dict of [zh, en]) {
      const text = dict.instruction as string;
      expect(text).toContain("```json");
      expect(text).toContain("{{models}}");
      expect(text).toContain("addNode");
      expect(text).toContain("position");
    }
  });

  it("重做提示：五种原因齐备，都要求恰好一个完整的 json 代码块", () => {
    const zhRetry = zh.retry as Dict;
    const enRetry = en.retry as Dict;
    for (const reason of RETRY_REASONS) {
      for (const text of [zhRetry[reason], enRetry[reason]]) {
        expect(typeof text).toBe("string");
        expect(text as string).toContain("```json");
      }
    }
    // 带明细的两类留了插值位；其余三类不留
    expect(zhRetry.invalid).toContain("{{detail}}");
    expect(zhRetry.applyError).toContain("{{detail}}");
    for (const key of ["truncated", "format", "conflict"]) {
      expect(zhRetry[key]).not.toContain("{{detail}}");
    }
    // 撞上版本冲突的重做以最新的图为基准
    expect(zhRetry.conflict).toContain("最新");
    expect(String(enRetry.conflict)).toContain("latest");
  });

  it("回执区分「已保存」「只到画布」「保存失败」三种结果", () => {
    for (const dict of [zh, en]) {
      expect(dict.receiptSaved).not.toBe(dict.receiptApplied);
      expect(dict.receiptSaveFailed).toContain("{{message}}");
      expect(dict.receiptUndoSaveFailed).toContain("{{message}}");
      expect(dict.receiptUndoneSaved).not.toBe(dict.receiptUndone);
      for (const key of [
        "retrying",
        "retryExhausted",
        "retryBusy",
        "retryManualHint",
        "retryButton",
        "notRecognized",
        "unparsedTruncated",
        "unparsedFormat",
        "receiptDraftHint",
        "applySaved",
        // 举例用的 JSON（中性说明）、整图替换确认、冲突、画布本身没配置完、
        // 缺名称、撤销没能落库
        "notChangeSet",
        "confirmTitle",
        "confirmBody",
        "applyButton",
        "conflictTitle",
        "conflictBody",
        "conflictRetryHint",
        "undoConflictTitle",
        "undoConflictHint",
        "canvasInvalidTitle",
        "canvasInvalidHint",
        "applyFailedToast",
        "unnamedHint",
        "undoDraftHint",
      ]) {
        expect(typeof dict[key]).toBe("string");
        expect((dict[key] as string).length).toBeGreaterThan(0);
      }
      for (const placeholder of ["{{current}}", "{{kept}}"]) {
        expect(dict.confirmBody).toContain(placeholder);
      }
    }
  });
});
