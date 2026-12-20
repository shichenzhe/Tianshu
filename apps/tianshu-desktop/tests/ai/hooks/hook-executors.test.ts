/**
 * hook 执行器装配单测（HK 批，spec §5.7）：子进程 env = bash 工具同款 +
 * TIANSHU_PROJECT_DIR；两种执行器齐备。
 */
import { describe, expect, it, vi } from "vitest";

const childEnv = vi.hoisted(() => ({
  build: vi.fn((): NodeJS.ProcessEnv | undefined => undefined),
}));
vi.mock("../../../electron/domains/ai/agent/child-env", () => ({
  buildChildEnv: childEnv.build,
}));

import {
  createHookExecutors,
  hookChildEnv,
} from "../../../electron/domains/ai/hooks/hook-executors";

describe("hook 执行器装配", () => {
  it("hookChildEnv：继承 bash 工具子进程 env 并注入 TIANSHU_PROJECT_DIR", () => {
    childEnv.build.mockReturnValueOnce(undefined);
    expect(hookChildEnv("/w")).toEqual({
      ...process.env,
      TIANSHU_PROJECT_DIR: "/w",
    });
    childEnv.build.mockReturnValueOnce({
      ...process.env,
      HTTPS_PROXY: "http://p:1",
    });
    expect(hookChildEnv("/w")).toEqual({
      ...process.env,
      HTTPS_PROXY: "http://p:1",
      TIANSHU_PROJECT_DIR: "/w",
    });
  });

  it("createHookExecutors：命令与 HTTP 两类齐备", () => {
    const executors = createHookExecutors();
    expect(typeof executors.command).toBe("function");
    expect(typeof executors.http).toBe("function");
  });
});
