/**
 * 画像写入口接线钉（源码级，RM 清偿批任务 3，spec 2026-12-22 §5 / RM14）：
 * RM-T5 把 memory.service 与 memory-scheduler 的画像写入收敛到
 * persistPersonalizationOption（先写记忆文件真源、成功后落 option 影子行），
 * 不再经 setAppOption 直写 option 表。装配点在 MemoryService 生产依赖组装
 * 内部，没有运行时断言面，这里以源码断言钉住（先例：hooks-wiring.test.ts）。
 * 两文件仍可用 setAppOption 写其余非画像键（memoryLastError 等），不断言缺席。
 */
import { readFileSync } from "node:fs";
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

/** setAppOption 直写画像键的形态：键位（首个右括号前的实参区）出现
 *  memoryProfileKeyFor( —— 键是第二实参且首实参 prisma.option 无括号，
 *  该窗口恰覆盖键表达式 */
const SET_OPTION_PROFILE_RE = /setAppOption\([^)]*memoryProfileKeyFor\(/;

describe("画像写入口接线钉（MF / RM14）", () => {
  it("memory.service：注入给 MemoryService 的 save 是 persistPersonalizationOption；无 setAppOption 直写画像键", () => {
    const service = stripComments(
      source("electron/domains/ai/personalization/memory.service.ts"),
    );
    expect(service).toMatch(/save:\s*persistPersonalizationOption\b/);
    expect(service).not.toMatch(SET_OPTION_PROFILE_RE);
  });

  it("memory-scheduler：整理产物经 persistPersonalizationOption 落画像键；无 setAppOption 直写画像键", () => {
    const scheduler = stripComments(
      source("electron/domains/ai/personalization/memory-scheduler.ts"),
    );
    expect(scheduler).toMatch(
      /persistPersonalizationOption\(\s*memoryProfileKeyFor\(userId\),\s*memory\s*\)/,
    );
    expect(scheduler).not.toMatch(SET_OPTION_PROFILE_RE);
  });
});
