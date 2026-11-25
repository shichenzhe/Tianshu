// C1 批（结构化工具错误协议）：tool-result 纯类型 + 三函数单测——
// toolError 带/不带 code 的形状（不带时不得有 code 键）、isToolError
// 对 string/错误对象的双臂判定、toolResultText 错误臂文案逐字
// `错误: ${message}`（对齐 run-chat-stream 现状）与成功臂原样透传。
import { describe, expect, it } from "vitest";

import { isToolError, toolError, toolResultText } from "./tool-result";

describe("toolError（工具错误结果构造）", () => {
  it("带 code → { error: true, message, code }", () => {
    expect(toolError("x", "CODE")).toEqual({
      error: true,
      message: "x",
      code: "CODE",
    });
  });

  it("不带 code → 无 code 键", () => {
    const result = toolError("x");
    expect(result).toEqual({ error: true, message: "x" });
    expect("code" in result).toBe(false);
  });
});

describe("isToolError（错误臂判定）", () => {
  it("string → false", () => {
    expect(isToolError("字符串")).toBe(false);
  });

  it("ToolErrorResult → true", () => {
    expect(isToolError(toolError("x"))).toBe(true);
  });
});

describe("toolResultText（结果转文本）", () => {
  it("错误臂 → `错误: ${message}`", () => {
    expect(toolResultText(toolError("路径越界"))).toBe("错误: 路径越界");
  });

  it("成功臂 → 原样返回", () => {
    expect(toolResultText("正常输出")).toBe("正常输出");
  });
});
