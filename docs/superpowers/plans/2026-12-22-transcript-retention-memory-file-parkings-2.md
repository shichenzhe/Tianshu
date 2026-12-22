# RM 挂账清偿批 2——AI 整理通读记忆文件全文 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI 整理（夜间整理 / 指令整理 / 手动整理）喂给模型的当前记忆改为记忆文件全文（带 2 倍上限的安全帽），超限时由提示词要求模型把结果压回 8000 字符以内——超限文件不再被机械截短；另收两处测试侧小项，并把复杂度台账过账。

**Architecture:** 记忆文件层加一个整理输入读入口 `readMemoryCompileText`（与生效值读入口共用同一段「读文件或回落」的逻辑，只是投影不同）；`MemoryService` 的生产装配与定时整理的 `compileOnce` 改从它取当前记忆；`memory-compiler` 在当前记忆超过上限时往 user prompt 里加一段说明。输出校验不变（仍只保留 8000 字符），文件不超过上限时提示词与改动前逐字一致。

**Tech Stack:** TypeScript、Vitest（桌面端单测；真库集成测试经 vitest 内联的 Prisma SQLite 适配器）、Jest（服务端）。

**Spec:** `docs/superpowers/specs/2026-12-22-transcript-retention-memory-file-design.md` §14（清偿批 2 设计要点）；裁定 RM34–RM38 在 §12 末尾。

## Global Constraints

以下是 spec 与本仓库对每个任务都生效的约束（任务正文不重复）：

- 代码注释与文档用中文；标识符、通道名、错误码保持原文。所有文件名 `kebab-case`；函数只做一件事、不超过 20 行（按 prettier 之后、签名到收尾括号整段计）；同一逻辑重复两次及以上即抽取。
- **i18n**：用户可见文案一律 `t()`，`zh-CN` 与 `en-US` 的 `settings.json` 同批改；同一命名空间里禁止顶层 key 与嵌套对象 key 重名。
- **不新增依赖**（packages / 桌面 / 服务端都不加）；**不改数据库 schema**（不新增迁移步骤）；不改 `packages/`。
- `electron/domains/ai/personalization/memory-file.ts` **不得静态 import** `commons/paths.ts`；目录解析只经 `installMemoryFile` 注册注入。
- **系统提示词 `MEMORY_COMPILER_SYSTEM_PROMPT` 一个字节都不改**（前缀缓存）；超限说明只进 user prompt。
- **未超限（不超过 8000 字符）时的行为不变**：整理与指令两种 user prompt 与改动前逐字一致，`readMemoryProfile`（生效值读入口）的对外行为不变。
- **测试不依赖真实时间等待**：异步收尾用 `waitFor` / 轮询，不写固定 `sleep`；不起新的监听桩。模型调用一律用注入的 `modelText` 或模块替身，不走网络。
- **直连真库的测试只限 `tests/ai/rm-acceptance.test.ts` 这一个文件**；真库测试不得读写 `~/.tianshu` 下的真实数据（数据根已由 `tests/setup.ts` 指到临时目录）。
- 改了哪一端的文件就跑哪一端的 lint（服务端 lint type-aware）。lint 的判据是日志里没有 `warning` / `problem` 行，不只是退出码 0。
- worktree 软链态**禁止** `npx` / `npm exec` / `npm install`；跑工具用 `npm run …`。
- git 一律用 `/usr/bin/git`；绝不用裸 `git stash` / `git stash pop`。提交只 `git add` 本任务明示改动的文件；不推送、不动 `.github/`。
- 测试与构建命令的输出重定向到文件、单独打印退出码（`cmd > /tmp/x.log 2>&1; echo "exit=$?"`），不要用管道尾部的 `tail` 判断成败。

## 任务总览

| 任务 | 内容 | 主要文件 |
|---|---|---|
| 任务 1 | 整理输入读入口 `readMemoryCompileText`（RM34） | `memory-file.ts`、`memory-file.test.ts` |
| 任务 2 | 整理链路改用全文输入 + 超限说明 + 执行级接线钉（RM34、RM37） | `memory-compiler.ts`、`memory.service.ts`、`memory-scheduler.ts` 与三份单测 |
| 任务 3 | 界面超限提示文案、验收条目 §11.10、两处测试侧小项（RM38） | 两份 `settings.json`、`rm-acceptance.test.ts`、服务端 `transcript-options.spec.ts` |
| 任务 4 | 文档过账（控制器在收官时做，不派实现者） | spec、spec 索引、复杂度台账、`CLAUDE.md`、本计划 |

任务 1 → 任务 2 → 任务 3 必须顺序执行（任务 2 消费任务 1 的导出；任务 3 的验收用例依赖任务 2 的接线）。

---

### Task 1: 整理输入读入口 `readMemoryCompileText`

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/personalization/memory-file.ts`
- Test: `apps/tianshu-desktop/tests/ai/memory-file.test.ts`

**Interfaces:**
- Consumes: 本文件既有的 `filePathOf`、`readMemoryFile`、`warn`、`normalizeMemoryText`、`effectiveMemoryText`、`MEMORY_PROFILE_LIMIT`。
- Produces: `export const MEMORY_COMPILE_INPUT_LIMIT = MEMORY_PROFILE_LIMIT * 2`（16000）；`export async function readMemoryCompileText(userId: number, fallback: string): Promise<string>`——文件在场取全文（形态归一、截前 16000 字符），文件缺席 / 读失败 / 文件面未装配回落 `fallback`，不外抛。

- [ ] **Step 1: 写失败的测试**

`tests/ai/memory-file.test.ts`：从 `memory-file` 的 import 列表里补 `MEMORY_COMPILE_INPUT_LIMIT`（放在 `MEMORY_PROFILE_LIMIT` 之前）与 `readMemoryCompileText`（放在 `readMemoryProfile` 之前）；在 `describe("读叠加（RM15）"` 之前插入：

```ts
describe("readMemoryCompileText（整理输入取全文，RM34）", () => {
  it("超过画像上限的文件：整理输入是不截限的全文（生效副本仍截到上限）", async () => {
    const full = "x".repeat(9000);
    putFile(7, full);
    expect(await readMemoryCompileText(7, "不该用到")).toBe(full);
    expect(await readMemoryProfile(7, "不该用到")).toHaveLength(
      MEMORY_PROFILE_LIMIT,
    );
  });

  it("超过整理输入安全帽：只取前 MEMORY_COMPILE_INPUT_LIMIT 字符", async () => {
    putFile(7, "y".repeat(MEMORY_COMPILE_INPUT_LIMIT + 500));
    expect(MEMORY_COMPILE_INPUT_LIMIT).toBe(MEMORY_PROFILE_LIMIT * 2);
    expect(await readMemoryCompileText(7, "不该用到")).toBe(
      "y".repeat(MEMORY_COMPILE_INPUT_LIMIT),
    );
  });

  it("形态归一：去 BOM、换行归一为 LF、去首尾空白", async () => {
    putFile(7, "\uFEFF  甲\r\n乙  \n");
    expect(await readMemoryCompileText(7, "不该用到")).toBe("甲\n乙");
  });

  it("文件缺席：回落 fallback 且不告警", async () => {
    expect(await readMemoryCompileText(7, "生效副本")).toBe("生效副本");
    expect(Log.warn).not.toHaveBeenCalled();
  });

  it("读失败（路径被目录占用）：回落 fallback 并告警", async () => {
    mkdirSync(fileOf(7), { recursive: true });
    expect(await readMemoryCompileText(7, "生效副本")).toBe("生效副本");
    expect(Log.warn).toHaveBeenCalledTimes(1);
  });

  it("未装配（文件面关闭）：回落 fallback，不读盘", async () => {
    uninstallMemoryFile();
    putFile(7, "x".repeat(9000));
    expect(await readMemoryCompileText(7, "生效副本")).toBe("生效副本");
  });
});
```

文件头注释的要点列表里补一行 `- 整理输入取全文、带安全帽、缺席回落（RM34）`。

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npm run test -- tests/ai/memory-file.test.ts > /tmp/rmp2-t1-red.log 2>&1; echo "exit=$?"`
Expected: FAIL——新 describe 的 6 条全红（`readMemoryCompileText is not a function`），其余用例照常绿。

- [ ] **Step 3: 实现**

`memory-file.ts` 三处改动。

(a) 头注释里「生效值 = …」那一条之后补一条：

```ts
 * - 整理输入（RM34）：AI 整理喂给模型的当前记忆取文件全文——形态归一、不按画像上限截限，
 *   只受整理输入安全帽（2 倍上限）约束；超限时由提示词要求模型压回上限内
```

(b) `MEMORY_PROFILE_LIMIT` 的定义之后补常量：

```ts
/** 整理输入的安全帽（RM34）：进整理提示词的当前记忆最多取 2 倍画像上限 */
export const MEMORY_COMPILE_INPUT_LIMIT = MEMORY_PROFILE_LIMIT * 2;
```

(c) 把 `readMemoryProfile` 整段（连同它的头注释）替换成下面四段，位置不变：

```ts
/** 读某用户的记忆文件并投影成文本：文件缺席或读取失败回落 fallback（读失败告警），
 *  不外抛。生效值与整理输入共用这一段读逻辑，只是投影不同 */
async function readMemoryTextThrough(
  userId: number,
  fallback: string,
  project: (raw: string) => string,
): Promise<string> {
  const filePath = filePathOf(userId);
  if (filePath === null) {
    return fallback;
  }
  try {
    const raw = await readMemoryFile(filePath);
    return raw === null ? fallback : project(raw);
  } catch (error) {
    warn(
      `[memory-file] 用户 ${userId} 的记忆文件读取失败，回落库内影子行`,
      error,
    );
    return fallback;
  }
}

/** 读某用户的画像生效值：文件在场取文件；缺席或读取失败回落 fallback（option
 *  影子行）——不外抛 */
export async function readMemoryProfile(
  userId: number,
  fallback: string,
): Promise<string> {
  return readMemoryTextThrough(userId, fallback, effectiveMemoryText);
}

/** 整理输入文本（RM34）：形态归一后截前 MEMORY_COMPILE_INPUT_LIMIT 字符 */
function compileInputText(raw: string): string {
  return normalizeMemoryText(raw).slice(0, MEMORY_COMPILE_INPUT_LIMIT);
}

/** 读某用户的整理输入（RM34）：记忆文件全文——形态归一、不按画像上限截限，只受整理
 *  输入安全帽约束；文件缺席或读取失败回落 fallback（生效副本，与改动前的整理输入
 *  一致）——不外抛 */
export async function readMemoryCompileText(
  userId: number,
  fallback: string,
): Promise<string> {
  return readMemoryTextThrough(userId, fallback, compileInputText);
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npm run test -- tests/ai/memory-file.test.ts > /tmp/rmp2-t1-green.log 2>&1; echo "exit=$?"`
Expected: PASS（新增 6 条 + 既有用例全绿）。

可红性确认：把 `compileInputText` 里的 `.slice(0, MEMORY_COMPILE_INPUT_LIMIT)` 临时换成 `effectiveMemoryText(raw)` 再跑，应当红在「超过画像上限的文件」（返回 8000 而不是 9000）；确认完恢复。

- [ ] **Step 5: lint 与 typecheck**

Run: `cd apps/tianshu-desktop && npm run lint > /tmp/rmp2-t1-lint.log 2>&1; echo "exit=$?"`
Run: `npm run typecheck > /tmp/rmp2-t1-tsc.log 2>&1; echo "exit=$?"`
Expected: 两个 `exit=0`；`/tmp/rmp2-t1-lint.log` 里没有 `warning` / `problem` 行。

- [ ] **Step 6: 提交**

```bash
/usr/bin/git add apps/tianshu-desktop/electron/domains/ai/personalization/memory-file.ts apps/tianshu-desktop/tests/ai/memory-file.test.ts
/usr/bin/git commit -m "feat(rm): 记忆文件层新增整理输入读入口——读全文、带 2 倍上限的安全帽（RM 清偿批 2 任务 1，RM34）"
```

---

### Task 2: 整理链路改用全文输入 + 超限说明

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/personalization/memory-compiler.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/personalization/memory.service.ts`
- Modify: `apps/tianshu-desktop/electron/domains/ai/personalization/memory-scheduler.ts`
- Test: `apps/tianshu-desktop/tests/ai/memory-compiler.test.ts`、`tests/ai/memory-service.test.ts`、`tests/ai/memory-scheduler.test.ts`

**Interfaces:**
- Consumes: 任务 1 的 `readMemoryCompileText(userId, fallback)`。
- Produces: `MemoryService` 生产装配的 `loadConfig` 改为模块级 `loadCompileConfig(userId): Promise<PersonalizationConfig>`（`memoryProfile` 字段是整理输入用的全文）；`MemoryScheduler` 新增私有方法 `currentMemoryOf(userId): Promise<string>`；`buildCompileUserPrompt` / `buildInstructionUserPrompt` 签名不变。

- [ ] **Step 1: 写超限说明的失败测试**

`tests/ai/memory-compiler.test.ts`：从 `memory-compiler` 的 import 列表里补 `MEMORY_PROFILE_LIMIT`（放在 `MEMORY_COMPILER_SYSTEM_PROMPT` 之前）。在 `describe("prompt 构建")` 的最后一条（「当前记忆为空时以（空）占位」）之后补两条：

```ts
  it("未超限的 prompt 与改动前逐字一致（超限说明不出现）", () => {
    expect(buildCompileUserPrompt("当前记忆", "对话材料")).toBe(
      "当前记忆：\n当前记忆\n\n近期对话材料：\n对话材料",
    );
    expect(buildInstructionUserPrompt("当前记忆", "删掉天气")).toBe(
      "当前记忆：\n当前记忆\n\n用户指令（应用增删改后输出完整新记忆）：\n删掉天气",
    );
    const edge = "x".repeat(MEMORY_PROFILE_LIMIT);
    expect(buildCompileUserPrompt(edge, "材料")).not.toContain("注意：");
    expect(buildInstructionUserPrompt(edge, "指令")).not.toContain("注意：");
  });
  it("超限说明（RM34）：当前记忆超过画像上限时，两种 prompt 都要求压回上限内", () => {
    const over = "x".repeat(MEMORY_PROFILE_LIMIT + 1);
    const compile = buildCompileUserPrompt(over, "材料");
    const instruction = buildInstructionUserPrompt(over, "指令");
    for (const p of [compile, instruction]) {
      expect(p).toContain(
        `注意：本次提供的当前记忆有 ${MEMORY_PROFILE_LIMIT + 1} 字符`,
      );
      expect(p).toContain(`超过上限 ${MEMORY_PROFILE_LIMIT} 字符`);
      expect(p).toContain(`压缩到 ${MEMORY_PROFILE_LIMIT} 字符以内`);
      expect(p).toContain("通读以上全部内容");
    }
    // 说明紧随当前记忆之后、在材料 / 指令之前
    expect(compile).toContain(`${over}\n\n注意：`);
    expect(compile.indexOf("注意：")).toBeLessThan(
      compile.indexOf("近期对话材料："),
    );
    expect(instruction.indexOf("注意：")).toBeLessThan(
      instruction.indexOf("用户指令（"),
    );
  });
```

在 `describe("compileMemory")` 的「指令模式：走用户指令 prompt」之后补一条：

```ts
  it("当前记忆超限（RM34）：全文原样进入 prompt，并带超限说明", async () => {
    const modelText = vi.fn(async () => FULL_MD);
    const over = "x".repeat(MEMORY_PROFILE_LIMIT + 1000);
    await compileMemory({
      currentMemory: over,
      material: "对话材料",
      instructionMode: false,
      model,
      modelText,
    });
    const prompt = modelText.mock.calls[0][1];
    expect(prompt).toContain(over);
    expect(prompt).toContain(`超过上限 ${MEMORY_PROFILE_LIMIT} 字符`);
  });
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npm run test -- tests/ai/memory-compiler.test.ts > /tmp/rmp2-t2a-red.log 2>&1; echo "exit=$?"`
Expected: FAIL——「超限说明」与「当前记忆超限」两条红（prompt 里没有「注意：」），「未超限的 prompt 与改动前逐字一致」绿。

- [ ] **Step 3: 实现超限说明**

`memory-compiler.ts`：把 `buildCompileUserPrompt` 与 `buildInstructionUserPrompt` 两个函数替换成下面三段（`MEMORY_PROFILE_LIMIT` 已在 import 列表里）：

```ts
/**
 * 当前记忆超过画像上限时的说明（RM34）：整理输入是记忆文件全文，而输出校验只保留
 * 尾部 8000 字符——不说明的话超出部分被机械丢弃；要求模型通读后把新记忆压回上限内
 */
function overLimitNotice(currentMemory: string): string {
  if (currentMemory.length <= MEMORY_PROFILE_LIMIT) {
    return "";
  }
  return (
    `注意：本次提供的当前记忆有 ${currentMemory.length} 字符，超过上限 ` +
    `${MEMORY_PROFILE_LIMIT} 字符。请在维护记忆时通读以上全部内容，并把输出的` +
    `新记忆压缩到 ${MEMORY_PROFILE_LIMIT} 字符以内：合并同主题的条目，删去已过时` +
    `或参考价值低的条目，优先保留仍然有效、对后续对话最有用的内容。\n\n`
  );
}

export function buildCompileUserPrompt(
  currentMemory: string,
  material: string,
): string {
  return `当前记忆：\n${currentMemory || "（空）"}\n\n${overLimitNotice(currentMemory)}近期对话材料：\n${material}`;
}

export function buildInstructionUserPrompt(
  currentMemory: string,
  instruction: string,
): string {
  return `当前记忆：\n${currentMemory || "（空）"}\n\n${overLimitNotice(currentMemory)}用户指令（应用增删改后输出完整新记忆）：\n${instruction}`;
}
```

注意：提示词字符串里的换行是模板字面量里的 `\n` 转义序列（源码里是反斜杠加 n 两个字符），不要写成真的换行。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npm run test -- tests/ai/memory-compiler.test.ts > /tmp/rmp2-t2a-green.log 2>&1; echo "exit=$?"`
Expected: PASS。

- [ ] **Step 5: 写两处生产装配的失败测试（执行级）**

(a) `tests/ai/memory-service.test.ts`：

import 段——在 `import { describe, expect, it, vi } from "vitest";` 之前补 `node:fs`、`node:os`、`node:path` 三个内建模块（prettier 之后的形态）：

```ts
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
```

把 `import { createMemoryHandlers } from "../../electron/domains/ai/personalization/memory.service";` 与下一行 `import { resolveMemorySources } from "…memory.service";` 两行合并成：

```ts
import MemoryService, {
  createMemoryHandlers,
  resolveMemorySources,
} from "../../electron/domains/ai/personalization/memory.service";
```

并补：

```ts
import {
  installMemoryFile,
  uninstallMemoryFile,
} from "../../electron/domains/ai/personalization/memory-file";
```

文件末尾追加：

```ts
describe("生产装配（执行级，RM34）", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), "memory-service-"));
    installMemoryFile({
      userDir: (userId) => path.join(root, String(userId)),
    });
    compileMemoryMock.mockReset();
    compileMemoryMock.mockResolvedValue(fourSectionMemory());
  });
  afterEach(() => {
    uninstallMemoryFile();
    rmSync(root, { recursive: true, force: true });
  });

  it("指令整理与手动整理喂给模型的当前记忆是记忆文件全文（超限不截到 8000）", async () => {
    const full = "z".repeat(9000);
    const file = path.join(root, "7", "memory.md");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, full);
    const service = new MemoryService({
      providerRepo: {
        getRuntimeInfo: async () => ({
          type: "openai-compatible",
          baseUrl: "http://x",
        }),
      },
      modelRepo: {
        getById: async (id: number) => ({
          id,
          providerId: 1,
          modelId: "m1",
          enabled: true,
        }),
        listAllEnabledAnyUser: async () => [
          { id: 1, providerId: 1, modelId: "m1", enabled: true },
        ],
      },
    });
    expect(await service.applyInstruction("记住", 7)).toEqual({
      ok: true,
      memory: fourSectionMemory(),
    });
    // 整理产物经记忆文件真源落盘：整写回之后文件不再超限
    expect(readFileSync(file, "utf8")).toBe(fourSectionMemory());
    writeFileSync(file, full);
    expect(await service.compileNow(7)).toEqual({
      ok: true,
      memory: fourSectionMemory(),
    });
    const fed = compileMemoryMock.mock.calls.map(
      (call) => (call[0] as { currentMemory: string }).currentMemory,
    );
    expect(fed).toEqual([full, full]);
  });
});
```

(b) `tests/ai/memory-scheduler.test.ts`：import 段补

```ts
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
```

（prettier 之后同 (a) 的多行形态）、`import os from "node:os";`、`import path from "node:path";`，以及

```ts
import {
  installMemoryFile,
  uninstallMemoryFile,
} from "../../electron/domains/ai/personalization/memory-file";
```

文件末尾追加：

```ts
describe("整理输入取记忆文件全文（RM34，生产装配）", () => {
  it("超限文件：夜间整理喂给模型的当前记忆是不截限的全文，产物整写回文件", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "memory-scheduler-"));
    const file = path.join(root, "1", "memory.md");
    const full = "z".repeat(9000);
    installMemoryFile({
      userDir: (userId) => path.join(root, String(userId)),
    });
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, full);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(atSeconds(1, 0, 0));
      resetRuntimeStubs();
      prismaStubs.optionRows.push({
        name: "personalization.memoryEnabled",
        value: "true",
      });
      compileMemoryMock.mockReset();
      compileMemoryMock.mockResolvedValue(COMPILED_MD);
      const scheduler = mkScheduler();
      scheduler.start();
      // 01:01:30 补跑评估：从未整理过 → 补跑整理一次
      await vi.advanceTimersByTimeAsync(90_000);
      expect(compileMemoryMock).toHaveBeenCalledTimes(1);
      expect(
        (compileMemoryMock.mock.calls[0][0] as { currentMemory: string })
          .currentMemory,
      ).toBe(full);
      expect(readFileSync(file, "utf8")).toBe(COMPILED_MD);
      scheduler.stop();
    } finally {
      vi.useRealTimers();
      uninstallMemoryFile();
      rmSync(root, { recursive: true, force: true });
    }
  });
});
```

- [ ] **Step 6: 跑两份测试确认失败**

Run: `cd apps/tianshu-desktop && npm run test -- tests/ai/memory-service.test.ts tests/ai/memory-scheduler.test.ts > /tmp/rmp2-t2b-red.log 2>&1; echo "exit=$?"`
Expected: FAIL——两条新用例红在 `currentMemory`：断言期望 9000 字符的全文，实际是截到 8000 的生效副本；其余用例绿。

- [ ] **Step 7: 改两处生产装配**

(a) `memory.service.ts`：

import 段把 `import { persistPersonalizationOption } from "./memory-file";` 改成

```ts
import {
  persistPersonalizationOption,
  readMemoryCompileText,
} from "./memory-file";
```

把 `import {\n  memoryLastCompiledAtKeyFor,\n  memoryProfileKeyFor,\n} from "./personalization.config";` 改成

```ts
import {
  memoryLastCompiledAtKeyFor,
  memoryProfileKeyFor,
  type PersonalizationConfig,
} from "./personalization.config";
```

`MemoryHandlerDeps` 里 `loadConfig` 的注释改成：

```ts
  /** 读配置/取素材/落库均按当次 userId（画像 per-user 命名空间）；memoryProfile 是
   *  整理输入用的当前记忆——生产装配取记忆文件全文（RM34） */
```

在 `/** MemoryService 依赖注入面（repo 为 Application 已建实例） */` 之前补模块级函数：

```ts
/** 整理用的配置读取（RM34）：画像换成记忆文件全文（带整理输入安全帽）——超限文件
 *  的整理不丢尾部；其余字段与 loadPersonalization 一致 */
async function loadCompileConfig(
  userId: number,
): Promise<PersonalizationConfig> {
  const config = await loadPersonalization(userId);
  return {
    ...config,
    memoryProfile: await readMemoryCompileText(userId, config.memoryProfile),
  };
}
```

`ensureHandlers` 里把 `loadConfig: (userId) => loadPersonalization(userId),` 一行换成 `loadConfig: loadCompileConfig,`（不增行——该函数本就超过 20 行，不再加长）。

(b) `memory-scheduler.ts`：

import 段把 `import { persistPersonalizationOption } from "./memory-file";` 改成 (a) 同款的多行导入。在 `resolveModel()` 之前补一个私有方法，并把 `compileOnce` 整段替换：

```ts
  /** 整理输入用的当前记忆（RM34）：记忆文件全文（带整理输入安全帽）；文件缺席
   *  回落生效副本 */
  private async currentMemoryOf(userId: number): Promise<string> {
    const config = await loadPersonalization(userId);
    return readMemoryCompileText(userId, config.memoryProfile);
  }
```

```ts
  private async compileOnce(
    userId: number,
    signal: AbortSignal,
  ): Promise<void> {
    const currentMemory = await this.currentMemoryOf(userId);
    const material = await fetchRecentConversation(prisma, 7, 30000, userId);
    const model = material === "" ? null : await this.resolveModel();
    if (model === null) {
      // 无对话材料 / 无可用模型：静默跳过（spec §5.3，不更新 LastCompiledAt）
      return;
    }
    const memory = await compileMemory({
      currentMemory,
      material,
      instructionMode: false,
      model,
      signal,
    });
    await this.persist(userId, memory);
  }
```

两个早退合成一个（无对话材料时不再白跑一次模型解析，可观察行为不变），`compileOnce` 由 22 行回到 20 行。

- [ ] **Step 8: 跑受影响的测试确认通过**

Run: `cd apps/tianshu-desktop && npm run test -- tests/ai/memory-service.test.ts tests/ai/memory-scheduler.test.ts tests/ai/memory-compiler.test.ts tests/ai/memory-file.test.ts tests/ai/memory-write-path-binding.test.ts > /tmp/rmp2-t2b-green.log 2>&1; echo "exit=$?"`
Expected: PASS（含源码接线钉：`memory.service` / `memory-scheduler` 仍无 `setAppOption` 直写画像键）。

可红性确认：把 `memory.service.ts` 里 `loadConfig: loadCompileConfig,` 临时改回 `loadConfig: (userId) => loadPersonalization(userId),` 再跑 `memory-service.test.ts`，应当只有「生产装配」那条红；把 `memory-scheduler.ts` 的 `currentMemoryOf` 里 `readMemoryCompileText(userId, config.memoryProfile)` 临时换成 `config.memoryProfile` 再跑 `memory-scheduler.test.ts`，应当只有「整理输入取记忆文件全文」那条红；确认完恢复。

- [ ] **Step 9: lint 与 typecheck**

Run: `cd apps/tianshu-desktop && npm run lint > /tmp/rmp2-t2-lint.log 2>&1; echo "exit=$?"`
Run: `npm run typecheck > /tmp/rmp2-t2-tsc.log 2>&1; echo "exit=$?"`
Expected: 两个 `exit=0`；lint 日志里没有 `warning` / `problem` 行。

- [ ] **Step 10: 提交**

```bash
/usr/bin/git add apps/tianshu-desktop/electron/domains/ai/personalization/memory-compiler.ts apps/tianshu-desktop/electron/domains/ai/personalization/memory.service.ts apps/tianshu-desktop/electron/domains/ai/personalization/memory-scheduler.ts apps/tianshu-desktop/tests/ai/memory-compiler.test.ts apps/tianshu-desktop/tests/ai/memory-service.test.ts apps/tianshu-desktop/tests/ai/memory-scheduler.test.ts
/usr/bin/git commit -m "feat(rm): AI 整理改读记忆文件全文，超限时提示词要求把结果压回上限内（RM 清偿批 2 任务 2，RM34 / RM37）"
```

---

### Task 3: 超限提示文案、验收条目 §11.10、两处测试侧小项

**Files:**
- Modify: `apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json`、`apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json`（键 `memory.file.overLimit`）
- Modify: `apps/tianshu-desktop/tests/ai/rm-acceptance.test.ts`
- Modify: `apps/tianshu-server/test/core/transcript-options.spec.ts`

**Interfaces:**
- Consumes: 任务 2 的生产装配（`MemoryService.compileNow` 喂给 `compileMemory` 的 `currentMemory` 是全文）。
- Produces: 无新导出。`rm-acceptance.test.ts` 的 `seedSession` 多一个可选参 `userId`（缺省 4201）。

- [ ] **Step 1: 写验收条目的失败测试**

`tests/ai/rm-acceptance.test.ts` 六处改动。

(a) `vi.mock("../../electron/commons/Log", …)` 之后补模型替身：

```ts
// §11.10 走真实的 MemoryService 装配（整理输入取全文，RM34）：模型调用不落地——
// 其余导出（素材提取 / 模型解析 / 输出校验）保留真实实现
const compileMemoryMock = vi.hoisted(() => vi.fn());
vi.mock(
  "../../electron/domains/ai/personalization/memory-compiler",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../electron/domains/ai/personalization/memory-compiler")
      >();
    return { ...actual, compileMemory: compileMemoryMock };
  },
);
```

(b) import 段补：

```ts
import MemoryService from "../../electron/domains/ai/personalization/memory.service";
```

(c) `seedSession` 的签名改成 `const seedSession = async (sessionId: number, userId: number = 4201): Promise<string> => {`，`prisma.session.create` 的 `data` 里 `userId: 4201,` 改成 `userId,`，头注释补「`userId` 缺省 4201」。

(d) `beforeAll` 之前补两个助手，`beforeAll` 里的 `const result = await runMigrations(Constants.DATABASE_VERSION);` 与 `expect(result.from).toBe(0);` 两行换成 `await runMigrationsQuietly();`：

```ts
/** 收起控制台四路输出并收集成行；返回收集到的行与恢复函数 */
function captureConsole(): { lines: string[]; restore: () => void } {
  const lines: string[] = [];
  const spies = (["info", "log", "warn", "error"] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(`${method} ${args.join(" ")}`);
    }),
  );
  return {
    lines,
    restore: () => spies.forEach((spy) => spy.mockRestore()),
  };
}

/** 迁移期间收起控制台输出（SQL 执行器逐文件打印），只在迁移抛错时回放——红跑时
 *  失败信息不被淹没，迁移本身坏了时轨迹还在 */
async function runMigrationsQuietly(): Promise<void> {
  const { lines, restore } = captureConsole();
  try {
    const result = await runMigrations(Constants.DATABASE_VERSION);
    expect(result.from).toBe(0);
  } catch (error) {
    lines.forEach((line) => {
      process.stderr.write(`${line}\n`);
    });
    throw error;
  } finally {
    restore();
  }
}
```

(e) `afterEach` 里三处 `rmSync(memoryUserDir(420x), …)` 之后补 `rmSync(memoryUserDir(4203), { recursive: true, force: true });` 与 `compileMemoryMock.mockReset();`。

(f) `describe("RM spec §11 验收条目（真库集成）")` 的最后（§11.9 之后）补：

```ts
  it("§11.10 超限文件被整理：模型收到文件全文，产物整写回后不再超限", async () => {
    await seedSession(910_020, 4203);
    mkdirSync(memoryUserDir(4203), { recursive: true });
    const full = "z".repeat(9000);
    writeFileSync(memoryFileOf(4203), full);
    const compiled =
      "## 工作背景\n压缩后的画像\n\n## 个人背景\nb\n\n## 当前关注\nc\n\n## 近期动态\nd";
    compileMemoryMock.mockResolvedValue(compiled);
    const service = new MemoryService({
      providerRepo: {
        getRuntimeInfo: async () => ({
          type: "openai-compatible",
          baseUrl: "http://x",
        }),
      },
      modelRepo: {
        getById: async (id: number) => ({
          id,
          providerId: 1,
          modelId: "m1",
          enabled: true,
        }),
        listAllEnabledAnyUser: async () => [
          { id: 1, providerId: 1, modelId: "m1", enabled: true },
        ],
      },
    });
    expect(await service.compileNow(4203)).toEqual({
      ok: true,
      memory: compiled,
    });
    const fed = (compileMemoryMock.mock.calls[0][0] as {
      currentMemory: string;
    }).currentMemory;
    expect(fed).toBe(full);
    expect(readFileSync(memoryFileOf(4203), "utf8")).toBe(compiled);
    expect((await new MemoryFileService().fileInfo(4203))?.overLimit).toBe(
      false,
    );
    await prisma.option.deleteMany({
      where: { name: { startsWith: "personalization.4203." } },
    });
  });
```

文件头注释的「§11.5 … §11.8 …」一句之后补「§11.10 的模型调用是替身」。

- [ ] **Step 2: 跑验收测试确认失败**

Run: `cd apps/tianshu-desktop && npm run test -- tests/ai/rm-acceptance.test.ts > /tmp/rmp2-t3-red.log 2>&1; echo "exit=$?"`
Expected: FAIL——§11.10 红在 `expect(fed).toBe(full)`（拿到 8000 字符的生效副本），§11.1–§11.9 照常绿。

- [ ] **Step 3: 改超限提示文案**

两份 `settings.json` 的 `memory.file.overLimit` 只改值、不改键：

`zh-CN/settings.json`：

```json
      "overLimit": "记忆文件超过 {{limit}} 字符：对话只取前 {{limit}} 字符；下一次 AI 整理会把它压缩到 {{limit}} 字符以内，细节会丢失"
```

`en-US/settings.json`：

```json
      "overLimit": "The memory file exceeds {{limit}} characters. Conversations use only the first {{limit}} characters, and the next AI compile condenses it to {{limit}} characters or fewer, so some detail is lost"
```

界面测试断言的是键名与插值（`settings:memory.file.overLimit:{"limit":8000}`），不需要改。

- [ ] **Step 4: 收两处测试侧小项**

(a) `apps/tianshu-server/test/core/transcript-options.spec.ts`：`describe` 之前补助手，两条数据根用例改成（各自原来的注释并入助手头注释）：

```ts
/** 以给定的 TIANSHU_DATA_ROOT 跑一段断言并还原（缺席传 undefined）。resolveDataRoot('')
 *  未设环境变量时是空串（expandHome('') = ''），jest 环境不设该变量——环境变量分支
 *  都要显式设置（与 skills-tail.spec 同款） */
function withDataRootEnv<T>(value: string | undefined, body: () => T): T {
  const prev = process.env.TIANSHU_DATA_ROOT;
  if (value === undefined) {
    delete process.env.TIANSHU_DATA_ROOT;
  } else {
    process.env.TIANSHU_DATA_ROOT = value;
  }
  try {
    return body();
  } finally {
    if (prev === undefined) {
      delete process.env.TIANSHU_DATA_ROOT;
    } else {
      process.env.TIANSHU_DATA_ROOT = prev;
    }
  }
}
```

```ts
  it('数据根经 resolveDataRoot 解析：TIANSHU_DATA_ROOT 环境变量优先于配置值', () => {
    const options = withDataRootEnv('/tmp/rmp-root-env', () =>
      transcriptOptionsOf(getOf({ dataRoot: '' })),
    );
    expect(options.dataRoot).toBe('/tmp/rmp-root-env');
  });

  it('数据根：环境变量缺席时用配置值', () => {
    const options = withDataRootEnv(undefined, () =>
      transcriptOptionsOf(getOf({ dataRoot: '/tmp/rmp-root' })),
    );
    expect(options.dataRoot).toBe('/tmp/rmp-root');
  });
```

(b) 验收集成测试的迁移输出：已在本任务 Step 1 (d) 完成（`runMigrationsQuietly`）。

- [ ] **Step 5: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npm run test -- tests/ai/rm-acceptance.test.ts > /tmp/rmp2-t3-dsk.log 2>&1; echo "exit=$?"`
Run: `cd apps/tianshu-desktop && npm run test -- tests/app-settings tests/ai/memory-file.test.ts tests/ai/memory-file-ipc.test.ts > /tmp/rmp2-t3-reg.log 2>&1; echo "exit=$?"`
Run: `npm run test -w apps/tianshu-server -- test/core/transcript-options.spec.ts test/core/session-transcript.spec.ts > /tmp/rmp2-t3-srv.log 2>&1; echo "exit=$?"`
Expected: 三个 `exit=0`；`/tmp/rmp2-t3-dsk.log` 的输出里没有 `execute sql file` 行。

可红性确认（服务端）：把 `withDataRootEnv` 里的赋值 `process.env.TIANSHU_DATA_ROOT = value;` 临时删掉再跑，第一条用例应当红在 `dataRoot` 为空串（环境变量没设上）——证明断言经由助手成立、不是碰巧绿；确认完恢复。

- [ ] **Step 6: lint 与 typecheck**

Run: `cd apps/tianshu-desktop && npm run lint > /tmp/rmp2-t3-lint-dsk.log 2>&1; echo "exit=$?"`
Run: `cd apps/tianshu-desktop && npm run lint -w apps/tianshu-server > /tmp/rmp2-t3-lint-srv.log 2>&1; echo "exit=$?"`
Run: `npm run typecheck > /tmp/rmp2-t3-tsc.log 2>&1; echo "exit=$?"`
Expected: 三个 `exit=0`；两份 lint 日志里没有 `warning` / `problem` 行。

- [ ] **Step 7: 提交**

```bash
/usr/bin/git add apps/tianshu-desktop/src-react/i18n/locales/zh-CN/settings.json apps/tianshu-desktop/src-react/i18n/locales/en-US/settings.json apps/tianshu-desktop/tests/ai/rm-acceptance.test.ts apps/tianshu-server/test/core/transcript-options.spec.ts
/usr/bin/git commit -m "test(rm): 超限提示文案改写、验收条目 §11.10 落真库测试、两处测试侧小项（RM 清偿批 2 任务 3，RM38）"
```

---

### Task 4: 文档过账（控制器在收官时做）

整分支终审与定稿矩阵之后由控制器完成，不派实现者；每一步都先 `--check` 再落笔。

**Files:**
- Modify: `docs/superpowers/specs/2026-12-22-transcript-retention-memory-file-design.md`
- Modify: `docs/superpowers/specs/README.md`
- Modify: `docs/architecture/complexity-budget.md`
- Modify: `CLAUDE.md`
- Modify: 本计划（勾选步骤 + 文末「## 执行记录」）

- [ ] **Step 1: spec 补记**

§12 末尾按实际执行补裁定的代价列；RM26 行末加「（RM34 修订）」；§14 按落地代码核对一遍，偏离设计的地方以代码为准改写 §14。

- [ ] **Step 2: 复杂度台账过账**

P3-41 划掉本批收掉的条目（超限文件被整理截短、两处装配钉非执行级、服务端 spec 的重复块、红跑迁移输出），余下的重列；不新增条目，除非执行期审阅登记了新的观察项。

- [ ] **Step 3: CLAUDE.md 与索引**

个性化域条目里「生效值 = 形态归一后截前 8000 字符而盘上文件不动」之后补一句整理输入的口径（带上裁定编号与安全帽数值）；`docs/superpowers/specs/README.md` 的 RM 行补「RM34–RM38（清偿批 2，§14）」。

- [ ] **Step 4: 计划收尾**

勾选全部步骤、追加「## 执行记录」（提交链、偏离计划之处、执行期裁定、终审结论、验证数字、执行期教训），提交：

```bash
/usr/bin/git add docs/superpowers/specs/2026-12-22-transcript-retention-memory-file-design.md docs/superpowers/specs/README.md docs/architecture/complexity-budget.md CLAUDE.md docs/superpowers/plans/2026-12-22-transcript-retention-memory-file-parkings-2.md
/usr/bin/git commit -m "docs(rm): 清偿批 2 收官——spec §14 与裁定 RM34–RM38 的代价补记、复杂度台账 P3-41 过账、CLAUDE.md 个性化域补整理输入口径、计划执行记录"
```
