/**
 * @tianshu/core/hooks 子路径在桌面 vitest 的解析守护（HK 批）：alias 只写裸
 * `@tianshu/core`（前缀匹配覆盖子路径）——此处钉住子路径可导入、十二事件在册。
 */
import { describe, expect, it } from "vitest";
import { HOOK_EVENT_NAMES, createCommandExecutor } from "@tianshu/core/hooks";

describe("@tianshu/core/hooks 子路径", () => {
  it("桌面侧可从子路径导入", () => {
    expect(HOOK_EVENT_NAMES).toHaveLength(12);
    expect(typeof createCommandExecutor()).toBe("function");
  });
});
