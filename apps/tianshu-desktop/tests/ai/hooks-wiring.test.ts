/**
 * HK 接线守护（源码级，HK 批）：门面未装配即 no-op（裁定 R15）——装配点、
 * 注入点与删除面的先后次序没有运行时断言面，这里以源码断言钉住。
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (relative: string): string =>
  readFileSync(resolve(__dirname, "../../", relative), "utf8");

describe("HK 接线守护", () => {
  it("Application.ts 装配 HookService 并注册 IPC 与退出守卫", () => {
    const app = source("electron/Application.ts");
    expect(app).toContain("setHookService(hookService)");
    expect(app).toContain("hookService.installQuitGuard()");
    expect(app).toContain("registerHookIpc(hookService)");
  });

  it("hooks 只由 ChatService.resolveAgentOptions 注入；成员装配带 onMemberStart", () => {
    const chat = source("electron/domains/ai/chat/chat.service.ts");
    expect(chat.match(/hooks\(\)\.toolHooksFor\(/g)).toHaveLength(1);
    const assembly = source(
      "electron/domains/ai/chat/chat-context-assembly.ts",
    );
    expect(assembly).toContain("hooks().subagentStart(");
    expect(assembly).toContain("hooks().subagentStop(");
    expect(assembly).toContain(
      "onMemberStart: (event: DispatchMemberStartEvent)",
    );
  });

  it("删除面：SessionEnd 先结算，记录文件随后删（两处）", () => {
    const repo = source("electron/domains/ai/chat/session.repo.ts");
    expect(repo.match(/hooks\(\)\s*\.sessionDeleted\(/g)).toHaveLength(2);
    expect(repo.match(/sessionTranscripts\(\)\.remove\(/g)).toHaveLength(2);
    // 裸先行 fire-and-forget 回归守卫：remove 只允许出现在 sessionDeleted
    // 链内（statement 级锚定——链内箭头体中的 void 不算裸语句）
    expect(repo).not.toMatch(/^\s*void sessionTranscripts\(\)\.remove\(/m);
  });
});
