/**
 * HK 接线守护（源码级，HK 批）：门面未装配即 no-op（裁定 R15）——装配点、
 * 注入点与删除面的先后次序没有运行时断言面，这里以源码断言钉住。
 * 修复轮加固（R62 / Important-4）：断言先剥注释再匹配（注释里的字样不算
 * 接线）；删除面改正向钉死链式形态（`.finally(() => void …remove(` 计数，
 * 取代可被无 void 写法绕过的负向断言）；「唯一注入点」扫 electron/ 全仓。
 * 终审修复波（R71）：用户主动重启的两处入口经共用助手先结算 SessionEnd——
 * 不再直接 `app.exit`（不经 before-quit）。
 */
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = (relative: string): string =>
  readFileSync(resolve(__dirname, "../../", relative), "utf8");

/** 剥掉行注释与块注释（断言只认代码接线，不认注释里的字样） */
const stripComments = (text: string): string =>
  text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^[ \t]*\/\/.*$/gm, "")
    .trim();

describe("HK 接线守护", () => {
  it("Application.ts 装配 HookService 并注册 IPC 与退出守卫", () => {
    const app = stripComments(source("electron/Application.ts"));
    expect(app).toContain("setHookService(hookService)");
    expect(app).toContain("hookService.installQuitGuard()");
    expect(app).toContain("registerHookIpc(hookService)");
  });

  it("hooks 只由 ChatService.resolveAgentOptions 注入（扫 electron/ 全仓）；成员装配带 onMemberStart", () => {
    const electronRoot = resolve(__dirname, "../../electron");
    const files = readdirSync(electronRoot, { recursive: true })
      .map((entry) => entry.toString())
      .filter((file) => file.endsWith(".ts"));
    const offenders: string[] = [];
    for (const file of files) {
      // hook-service.ts 是端口定义与装配的实现本体，不属注入点扫描面
      if (file.endsWith("domains/ai/hooks/hook-service.ts")) {
        continue;
      }
      const hits =
        stripComments(readFileSync(resolve(electronRoot, file), "utf8")).match(
          /toolHooksFor\(/g,
        )?.length ?? 0;
      if (hits > 0) {
        offenders.push(`${file}（${hits} 处）`);
      }
    }
    expect(offenders).toEqual(["domains/ai/chat/chat.service.ts（1 处）"]);

    const assembly = stripComments(
      source("electron/domains/ai/chat/chat-context-assembly.ts"),
    );
    expect(assembly).toContain("hooks().subagentStart(");
    expect(assembly).toContain("hooks().subagentStop(");
    expect(assembly).toContain(
      "onMemberStart: (event: DispatchMemberStartEvent)",
    );
  });

  it("删除面（三处）：SessionEnd 先结算、记录文件随后删——逐会话链式形态正向钉死", () => {
    const repo = stripComments(
      source("electron/domains/ai/chat/session.repo.ts"),
    );
    expect(repo.match(/hooks\(\)\s*\.sessionDeleted\(/g)).toHaveLength(2);
    expect(
      repo.match(/\.finally\(\(\) => void sessionTranscripts\(\)\.remove\(/g),
    ).toHaveLength(2);

    const project = stripComments(
      source("electron/domains/project/project.repo.ts"),
    );
    expect(project.match(/hooks\(\)\s*\.sessionDeleted\(/g)).toHaveLength(1);
    expect(
      project.match(
        /\.finally\(\(\) => void sessionTranscripts\(\)\.remove\(/g,
      ),
    ).toHaveLength(1);
  });

  it("用户主动重启先结算 SessionEnd（R71）：两处重启入口经共用助手，不再直接 app.exit", () => {
    // app.exit 不经 before-quit：直接调用 = 重启不触发 SessionEnd
    for (const file of [
      "electron/domains/app-settings/settings.service.ts",
      "electron/domains/backup/ipc.ts",
    ]) {
      const text = stripComments(source(file));
      expect(text, `${file} 直接 app.exit`).not.toMatch(/\bapp\.exit\(/);
      expect(text, `${file} 未经共用助手`).toContain(
        "relaunchAppAfterSessionEnd()",
      );
    }
    // 共用助手：先 endAllOnQuit，后 relaunch / exit（顺序即语义）
    const helper = stripComments(source("electron/commons/app-relaunch.ts"));
    const settleAt = helper.indexOf("endAllOnQuit()");
    expect(settleAt).toBeGreaterThan(-1);
    expect(settleAt).toBeLessThan(helper.indexOf("app.relaunch()"));
    expect(settleAt).toBeLessThan(helper.indexOf("app.exit(0)"));
  });
});
