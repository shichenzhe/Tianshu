# uitest 编辑器第一批 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把用例编辑从「JSON 文本框」升级为结构化卡片编辑器（六 kind 表单 + 增删移/拖拽/撤销重做/双模式），补齐元数据/凭据编辑、草稿与乐观锁、新建放宽。

**Architecture:** 渲染层新增 `components/editor/` 五件套 + `lib/editor-history.ts`/`lib/array-move.ts` 纯函数；主进程 `caseUpdate` 扩 credentialId/tagsJson 与 expectedUpdatedAt 乐观锁、`caseCreate` stepsJson 可选化；消费既有 zod schema（@tianshu/core/uitest/schema），零新 npm 依赖。

**Tech Stack:** React 19 + TypeScript + shadcn/ui + Tailwind 4 + zustand 不扩（组件局部态） + React Router 7 useBlocker（data router 已确认 `createHashRouter`）+ vitest + @testing-library/react。

**Spec:** `docs/superpowers/specs/2026-12-06-uitest-editor-batch1-design.md`（Rulings R1-R10）

## Global Constraints

- 零新 npm 依赖（拖拽=原生 HTML5 DnD 手写）
- i18n：所有用户可见文案走 `t()`，zh-CN/en-US 双 locale 同任务加键（`src-react/i18n/locales/{zh-CN,en-US}/uitest.json`）
- 主题纪律：颜色只用主题变量（`border-primary/30`、`hover:bg-primary-subtle` 等），禁硬编码色
- 文件名 kebab-case；路径别名 `@/*` → `src-react/*`
- 执行环境：Bash 被 rtk hook 重写，grep 结论用 `command grep` 复核；git 用 `/usr/bin/git`（worktree 内）
- 工作分支：worktree `uitest-p1-fixes`（含 P1 修复与 spec 两个先行 commit）
- 桌面端测试跑法：`cd apps/tianshu-desktop && npx vitest run tests/uitest/<file>`；typecheck `npm run typecheck`；lint `rtk proxy npx eslint <files>`
- 期望模块按 `@tianshu/core/uitest/schema` 导入：`import { parseSteps, type UitestStep, ... } from "@tianshu/core/uitest/schema"`
- expect args 键约定（表单完整度校验对齐 driver 运行时）：text→`args.text`、url→`args.contains`、value→`args.value`、count→`args.expected`、visible/screenshot 无必须键

---

### Task 1: editor-history 撤销/重做纯函数

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/editor-history.ts`
- Test: `apps/tianshu-desktop/tests/uitest/editor-history.test.ts`

**Interfaces:**
- Produces: `HistoryState<T> { past: T[]; present: T; future: T[] }`；`createHistory<T>(initial: T, limit?: number): HistoryState<T>`（limit 缺省 50）；`pushToHistory<T>(state, next): HistoryState<T>`；`undoHistory<T>(state): HistoryState<T>`；`redoHistory<T>(state): HistoryState<T>`。全部纯函数不可变（返回新对象）。

- [ ] **Step 1: 写失败测试**

```ts
// tests/uitest/editor-history.test.ts
import { describe, expect, it } from "vitest";
import {
  createHistory,
  pushToHistory,
  redoHistory,
  undoHistory,
} from "@domains/ai/uitest/lib/editor-history";

describe("editor-history 撤销/重做栈（spec R5）", () => {
  it("初态：past/future 空，present=初始值，无撤销无重做", () => {
    const h = createHistory("a");
    expect(h).toEqual({ past: [], present: "a", future: [] });
  });

  it("push 入栈：可撤销不可重做；undo 回退并解锁 redo", () => {
    let h = createHistory("a");
    h = pushToHistory(h, "b");
    h = pushToHistory(h, "c");
    expect(h.present).toBe("c");
    h = undoHistory(h);
    expect(h.present).toBe("b");
    h = undoHistory(h);
    expect(h.present).toBe("a");
    h = redoHistory(h);
    expect(h.present).toBe("b");
  });

  it("undo 后 push 新值清空 future（redo 分支失效）", () => {
    let h = pushToHistory(pushToHistory(createHistory("a"), "b"), "c");
    h = undoHistory(h);
    h = pushToHistory(h, "x");
    expect(h.future).toEqual([]);
    expect(h.present).toBe("x");
  });

  it("栈深上限：超限丢最旧（默认 50）", () => {
    let h = createHistory(0);
    for (let i = 1; i <= 60; i++) h = pushToHistory(h, i);
    expect(h.past.length).toBe(50);
    expect(h.present).toBe(60);
    // 最旧可撤销到 10（1-9 被挤出）
    for (let i = 0; i < 50; i++) h = undoHistory(h);
    expect(h.present).toBe(10);
  });

  it("边界：无历史 undo / 无 future redo 原样返回", () => {
    const h = createHistory("a");
    expect(undoHistory(h)).toBe(h);
    expect(redoHistory(h)).toBe(h);
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/editor-history.test.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

```ts
// src-react/domains/ai/uitest/lib/editor-history.ts
/**
 * 编辑器撤销/重做栈（编辑器第一批 spec R5）：不可变快照式——past 越旧
 * 越靠前，present 当前态，future 被撤销的态（新 push 清空）。默认上限
 * 50 步（超限丢最旧）。纯函数无副作用，StepsEditor 经 useReducer 或
 * setState 消费。
 */
export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
}

const DEFAULT_LIMIT = 50;

export function createHistory<T>(initial: T, limit = DEFAULT_LIMIT): HistoryState<T> {
  return { past: [], present: initial, future: [], ...(limit !== DEFAULT_LIMIT ? {} : {}) } as HistoryState<T> & { limit?: number };
}
```

注意：limit 需随状态携带（栈深裁剪依据）——实现为 WeakMap 或第四字段均可，推荐显式字段 `limit`（接口加 `limit: number`，createHistory 落入）。修正实现：

```ts
export interface HistoryState<T> {
  past: T[];
  present: T;
  future: T[];
  limit: number;
}

export function createHistory<T>(initial: T, limit = DEFAULT_LIMIT): HistoryState<T> {
  return { past: [], present: initial, future: [], limit };
}

export function pushToHistory<T>(state: HistoryState<T>, next: T): HistoryState<T> {
  const past = [...state.past, state.present];
  if (past.length > state.limit) past.splice(0, past.length - state.limit);
  return { ...state, past, present: next, future: [] };
}

export function undoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    ...state,
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future],
  };
}

export function redoHistory<T>(state: HistoryState<T>): HistoryState<T> {
  if (state.future.length === 0) return state;
  const [next, ...rest] = state.future;
  return {
    ...state,
    past: [...state.past, state.present],
    present: next,
    future: rest,
  };
}
```

（最终文件只保留修正版实现；测试断言 `toEqual({past,present,future})` 会因多出 `limit` 字段失败——把测试首例改为 `expect(h.past).toEqual([])` 等分字段断言，或 `toEqual({ past: [], present: "a", future: [], limit: 50 })`。采用后者。）

- [ ] **Step 4: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/editor-history.test.ts`
Expected: PASS 5/5

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add apps/tianshu-desktop/src-react/domains/ai/uitest/lib/editor-history.ts apps/tianshu-desktop/tests/uitest/editor-history.test.ts
/usr/bin/git commit -m "feat(uitest): 编辑器撤销/重做纯函数栈（spec R5）——不可变快照/上限 50/redo 随新编辑清空"
```

---

### Task 2: display 断言参数可见 + 空用例合法性验证

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts:142-145`（expect 分支）
- Test: `apps/tianshu-desktop/tests/uitest/display.test.ts`（若不存在则创建；存在则追加）

**Interfaces:**
- Consumes: expect args 键约定（text/contains/value/expected）
- Produces: `stepSummaryText` expect 分支输出含 args 关键值（`matcher locators 参数=值` 风格）；`parseStepsError("[]") === null` 验证结论（空用例合法——若实际非 null，本任务内放开 core schema `stepsSchema.min(0)` 并同步 packages 测试）

- [ ] **Step 1: 写失败测试**

```ts
// tests/uitest/display.test.ts（追加到既有文件，或新建含此 describe）
import { describe, expect, it } from "vitest";
import { parseStepsError, stepSummaryText } from "@domains/ai/uitest/lib/display";

describe("expect 摘要含断言参数（spec R7）", () => {
  it("text matcher 显示期望文本（超 40 字符截断加省略号）", () => {
    const summary = stepSummaryText({
      kind: "expect", matcher: "text", locators: [{ by: "css", selector: ".list" }],
      args: { text: "订单已提交" },
    });
    expect(summary).toContain('text css:.list "订单已提交"');
  });

  it("count 显示 expected；url 显示 contains；value 显示期望值", () => {
    expect(stepSummaryText({
      kind: "expect", matcher: "count", locators: [{ by: "role", role: "listitem" }],
      args: { expected: 3 },
    })).toContain("expected=3");
    expect(stepSummaryText({
      kind: "expect", matcher: "url", args: { contains: "/orders" },
    })).toContain("contains=/orders");
    expect(stepSummaryText({
      kind: "expect", matcher: "value", locators: [{ by: "label", label: "备注" }],
      args: { value: "abc" },
    })).toContain("value=abc");
  });

  it("screenshot 显示 maxDiffRatio 阈值", () => {
    expect(stepSummaryText({
      kind: "expect", matcher: "screenshot", args: { maxDiffRatio: 0.05 },
    })).toContain("maxDiffRatio=0.05");
  });
});

describe("空步骤数组合法（spec R10 空壳用例）", () => {
  it("parseStepsError('[]') 为 null", () => {
    expect(parseStepsError("[]")).toBeNull();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/display.test.ts`
Expected: R7 三例 FAIL（摘要不含参数）；空数组例若 FAIL 则 core schema 需放开（见 Step 3b）

- [ ] **Step 3: 实现**

`display.ts` expect 分支替换为：

```ts
    case "expect": {
      const argText = expectArgSummary(step.matcher, step.args);
      return [step.matcher, step.locators ? locatorsSummary(step.locators) : "", argText]
        .filter(Boolean)
        .join(" ");
    }
```

文件内新增（locatorsSummary 之后）：

```ts
/** expect 参数摘要（spec R7）：matcher 对应的期望值进摘要——text 带引号
 * （文本语义），其余 k=v；text 超 40 字符截断；无参数 matcher（visible/
 * screenshot 无必须键）不输出；screenshot 的 maxDiffRatio 特例透出 */
function expectArgSummary(
  matcher: Extract<UitestStep, { kind: "expect" }>["matcher"],
  args: Record<string, string | number>,
): string {
  if (matcher === "screenshot") {
    return args.maxDiffRatio !== undefined
      ? `maxDiffRatio=${args.maxDiffRatio}`
      : "";
  }
  const key =
    matcher === "text" ? "text"
    : matcher === "url" ? "contains"
    : matcher === "value" ? "value"
    : matcher === "count" ? "expected"
    : null;
  if (key === null || args[key] === undefined) return "";
  if (matcher === "text") {
    const text = String(args[key]);
    return `"${text.length > 40 ? `${text.slice(0, 40)}…` : text}"`;
  }
  return `${key}=${args[key]}`;
}
```

- [ ] **Step 3b:（仅当空数组例 FAIL）** `packages/tianshu-core/src/uitest/schema.ts` 的 steps 数组 schema 如有 `.min(1)` 改为无下限（MAX_STEPS 上限保留），并在 `packages/tianshu-core` 补一条空数组测试 + `npm --prefix packages/tianshu-core run build` 重建 dist（server 侧消费 dist）。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/display.test.ts tests/uitest/step-timeline.test.tsx`
Expected: PASS（step-timeline 若有摘要快照断言同步更新）

- [ ] **Step 5: Commit**

```bash
/usr/bin/git add apps/tianshu-desktop/src-react/domains/ai/uitest/lib/display.ts apps/tianshu-desktop/tests/uitest/display.test.ts
# 若动了 core：另加 packages/tianshu-core/src/uitest/schema.ts 与其测试
/usr/bin/git commit -m "feat(uitest): expect 摘要显示断言参数（spec R7）——text/contains/value/expected/maxDiffRatio 进只读时间线与卡片折叠态"
```

---

### Task 3: IPC/repo 扩展——credentialId patch + expectedUpdatedAt 乐观锁 + stepsJson 可选化

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts:111-139`（updateCase）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts:593-670`（caseCreate/caseUpdate）
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts:59-77`（类型）+ class UitestApi caseUpdate
- Test: `apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts`、`tests/uitest/uitest-repo.test.ts`（追加）

**Interfaces:**
- Consumes: `UitestRepo.getCredential(userId, id)`（存在性判定，:356）
- Produces:
  - repo：`updateCase(id, userId, patch, opts?: { expectedUpdatedAt?: string })`；patch 增 `credentialId?: number | null`
  - ipc：`uitest:caseUpdate` patch 增 `credentialId?: unknown`（number|null）、`expectedUpdatedAt?: unknown`（string）；`uitest:caseCreate` 的 `stepsJson` 可选（缺省 `"[]"`）
  - api：`UitestCasePatch` 增 `credentialId?: number | null; expectedUpdatedAt?: string`；`UitestCaseCreateParams.stepsJson` 可选；`export class CaseStaleConflictError extends Error`；`UitestApi.caseUpdate` 识别 stale（message 前缀 `UITEST_CASE_STALE`）转抛

- [ ] **Step 1: 写失败测试（uitest-ipc.test.ts 追加 describe）**

```ts
describe("caseUpdate 扩展（编辑器第一批 spec R8/R9）", () => {
  beforeEach(() => {
    prismaStub.testCase.findFirst.mockReset();
    prismaStub.testCase.update.mockReset();
    prismaStub.credentialRecord.findFirst.mockReset();
  });

  it("credentialId patch：透传 repo（null=解绑）", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5, stepsJson: "[]", centralId: null });
    prismaStub.credentialRecord.findFirst.mockResolvedValue({ name: "x", sealedBlob: "enc:v1:S" });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow({ credentialId: 9 }));

    await handler("uitest:caseUpdate")(undefined, UID, 5, { credentialId: 9 });

    expect(prismaStub.testCase.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 5 },
        data: expect.objectContaining({ credentialId: 9 }),
      }),
    );
  });

  it("credentialId 指向不存在/他人凭据 → 拒绝且不落库", async () => {
    prismaStub.testCase.findFirst.mockResolvedValue({ id: 5, stepsJson: "[]", centralId: null });
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);

    await expect(
      handler("uitest:caseUpdate")(undefined, UID, 5, { credentialId: 42 }),
    ).rejects.toThrow("凭据不存在或无权访问");
    expect(prismaStub.testCase.update).not.toHaveBeenCalled();
  });

  it("expectedUpdatedAt 命中 → 正常更新；未命中 → UITEST_CASE_STALE 前缀拒绝", async () => {
    const savedAt = new Date("2026-12-06T00:00:00.000Z");
    prismaStub.credentialRecord.findFirst.mockResolvedValue(null);
    // 命中：findFirst（updateCase 归属查询）匹配到行
    prismaStub.testCase.findFirst.mockResolvedValueOnce({
      id: 5, stepsJson: "[]", centralId: null, updatedAt: savedAt,
    });
    prismaStub.testCase.update.mockResolvedValue(makeCaseRow());

    await handler("uitest:caseUpdate")(undefined, UID, 5, {
      name: "新名",
      expectedUpdatedAt: savedAt.toISOString(),
    });
    expect(prismaStub.testCase.update).toHaveBeenCalled();

    // 未命中：归属查询行 updatedAt 与期望不符 → stale
    prismaStub.testCase.findFirst.mockResolvedValueOnce({
      id: 5, stepsJson: "[]", centralId: null, updatedAt: new Date("2026-12-06T12:00:00.000Z"),
    });
    await expect(
      handler("uitest:caseUpdate")(undefined, UID, 5, {
        name: "又改",
        expectedUpdatedAt: savedAt.toISOString(),
      }),
    ).rejects.toThrow("UITEST_CASE_STALE");
  });

  it("caseCreate stepsJson 缺省 → 落库 \"[]\"（空壳用例 R10）", async () => {
    prismaStub.testCase.create.mockResolvedValue(makeCaseRow());
    await handler("uitest:caseCreate")(undefined, UID, {
      workspaceId: 1, name: "空壳",
    });
    expect(prismaStub.testCase.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ stepsJson: "[]" }) }),
    );
  });
});
```

（`makeCaseRow`/`handler`/`prismaStub`/`UID` 为该测试文件既有工具，直接复用；`makeCaseRow` 若不含 `updatedAt` 参数支持则就地加透传字段。）

- [ ] **Step 2: 跑测试确认失败**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/uitest-ipc.test.ts -t "caseUpdate 扩展"`
Expected: FAIL

- [ ] **Step 3: 实现 repo.updateCase**

`uitest.repo.ts` updateCase（:111-139）签名与守卫扩展：

```ts
  static async updateCase(
    id: number,
    userId: number,
    patch: {
      name?: string;
      description?: string;
      baseUrl?: string;
      stepsJson?: string;
      tagsJson?: string;
      enabled?: boolean;
      credentialId?: number | null;
      storageStateRelPath?: null;
    },
    opts: { expectedUpdatedAt?: string } = {},
  ): Promise<TestCaseRow> {
    const owned = await prisma.testCase.findFirst({
      where: {
        id,
        userId,
        ...(opts.expectedUpdatedAt !== undefined
          ? { updatedAt: new Date(opts.expectedUpdatedAt) }
          : {}),
      },
      select: { id: true, stepsJson: true, centralId: true },
    });
    if (!owned) {
      // 乐观锁未命中与不存在区分：先无锁复查存在性（同口径不泄露）
      if (opts.expectedUpdatedAt !== undefined) {
        const exists = await prisma.testCase.findFirst({
          where: { id, userId },
          select: { id: true },
        });
        if (exists) {
          throw new Error(
            "UITEST_CASE_STALE: 用例已被其他窗口或 AI 更新，请刷新后重试",
          );
        }
      }
      throw new Error(`uitest case ${id} not found`);
    }
    if (owned.centralId) {
      throw new Error("已发布用例请在团队区编辑");
    }
    if (patch.credentialId !== undefined && patch.credentialId !== null) {
      const cred = await prisma.credentialRecord.findFirst({
        where: { id: patch.credentialId, userId },
        select: { id: true },
      });
      if (!cred) throw new Error("凭据不存在或无权访问");
    }
    if (patch.stepsJson !== undefined && owned.stepsJson !== patch.stepsJson) {
      await UitestRepo.clearBaselines(id);
    }
    return prisma.testCase.update({ where: { id }, data: patch });
  }
```

头注释同步补两行：credentialId（R9：值校验防悬空，引用变更只经本面+save_case）；expectedUpdatedAt（R8：乐观锁仅人工编辑写径携带，AI save_case 不传）。

- [ ] **Step 4: 实现 ipc 通道**

`uitest-ipc.ts` caseCreate（:593-623）：`stepsJson` 校验改为可选缺省：

```ts
      const stepsJson =
        typeof input?.stepsJson === "string" ? input.stepsJson : "[]";
```
（`typeof input?.stepsJson !== "string"` 抛错分支删除，非字符串且非 undefined 仍抛：`if (input?.stepsJson !== undefined && typeof input.stepsJson !== "string") throw new Error("stepsJson 必须为字符串");`）

caseUpdate（:625-670）：白名单循环后追加：

```ts
      if (patch?.credentialId !== undefined) {
        if (
          patch.credentialId !== null &&
          !Number.isInteger(patch.credentialId)
        ) {
          throw new Error("credentialId 必须为整数或 null");
        }
        clean.credentialId = patch.credentialId as number | null;
      }
      const expectedUpdatedAt =
        typeof patch?.expectedUpdatedAt === "string"
          ? patch.expectedUpdatedAt
          : undefined;
      if (patch?.expectedUpdatedAt !== undefined && expectedUpdatedAt === undefined) {
        throw new Error("expectedUpdatedAt 必须为 ISO 字符串");
      }
      return UitestRepo.updateCase(caseId, userId, clean, {
        ...(expectedUpdatedAt !== undefined ? { expectedUpdatedAt } : {}),
      });
```

clean 类型声明补 `credentialId?: number | null;`。

- [ ] **Step 5: 实现 api 层**

`uitest.api.ts`：`UitestCasePatch` 增 `credentialId?: number | null; expectedUpdatedAt?: string;`；`UitestCaseCreateParams.stepsJson` 改 `stepsJson?: string;`。文件内新增：

```ts
/** 本地乐观锁冲突（编辑器第一批 R8）：caseUpdate 携带 expectedUpdatedAt
 *  未命中（行已被其他窗口/AI 改写）——UI 据此提示刷新，不自动合并 */
export class CaseStaleConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CaseStaleConflictError";
  }
}
```

`UitestApi.caseUpdate` 包装识别：

```ts
  static async caseUpdate(
    id: number,
    patch: UitestCasePatch,
  ): Promise<UitestCaseRow> {
    try {
      return toCaseRow(await invoke<CaseWireRow>("uitest:caseUpdate", id, patch));
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("UITEST_CASE_STALE")) {
        throw new CaseStaleConflictError(e.message.slice("UITEST_CASE_STALE: ".length));
      }
      throw e;
    }
  }
```

- [ ] **Step 6: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/uitest-ipc.test.ts tests/uitest/uitest-repo.test.ts`
Expected: PASS（既有全绿 + 新增 4 例）

- [ ] **Step 7: Commit**

```bash
/usr/bin/git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest.repo.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/src-react/domains/ai/uitest/api/uitest.api.ts apps/tianshu-desktop/tests/uitest/uitest-ipc.test.ts
/usr/bin/git commit -m "feat(uitest): caseUpdate 扩 credentialId/expectedUpdatedAt 乐观锁 + caseCreate stepsJson 可选（spec R8/R9/R10）——核销 P1-2 覆盖面与 P1-3 元数据/凭据 IPC 面"
```

---

### Task 4: useCaseDraft 草稿 hook

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/use-case-draft.ts`
- Test: `apps/tianshu-desktop/tests/uitest/use-case-draft.test.ts`

**Interfaces:**
- Produces:
```ts
export interface CaseEditDraft {
  name: string;
  baseUrl: string;
  description: string;
  tags: string;          // 逗号分隔原始输入，保存时转 tagsJson
  credentialId: number | null;
  steps: UitestStep[];   // 结构化编辑态（非 JSON 文本）
}
export function useCaseDraft(
  caseId: number,
  saved: CaseEditDraft | null,   // null=未进入编辑
): {
  draft: CaseEditDraft | null;
  dirty: boolean;                // deepEqual(saved, draft) 取反
  persisted: boolean;            // localStorage 有未恢复草稿
  beginEdit(): void;             // 以 saved 初始化 draft
  update(patch: Partial<CaseEditDraft>): void;
  cancelEdit(): void;            // 丢弃 draft（不清 localStorage——拦截由 blocker 承担；显式丢弃入口 clearPersisted）
  clearPersisted(): void;        // 保存成功/显式放弃后清 localStorage
  restorePersisted(): void;      // 草稿恢复进 draft
};
```
localStorage key：`uitest-case-draft-<caseId>`；防抖 800ms 落盘；draft 为 null 或 !dirty 不落盘。

- [ ] **Step 1: 写失败测试**

```ts
// tests/uitest/use-case-draft.test.ts
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useCaseDraft, type CaseEditDraft } from "@domains/ai/uitest/components/editor/use-case-draft";

const SAVED: CaseEditDraft = {
  name: "登录冒烟", baseUrl: "https://a.com", description: "",
  tags: "smoke", credentialId: null,
  steps: [{ kind: "goto", url: "/login" }],
};

describe("useCaseDraft 草稿（spec R6）", () => {
  beforeEach(() => localStorage.clear());

  it("beginEdit 初始化；未变 dirty=false；update 后 dirty=true", () => {
    const { result } = renderHook(() => useCaseDraft(5, SAVED));
    expect(result.current.draft).toBeNull();
    act(() => result.current.beginEdit());
    expect(result.current.draft).toEqual(SAVED);
    expect(result.current.dirty).toBe(false);
    act(() => result.current.update({ name: "改名" }));
    expect(result.current.dirty).toBe(true);
  });

  it("update 回到与 saved 深相等 → dirty 复位 false", () => {
    const { result } = renderHook(() => useCaseDraft(5, SAVED));
    act(() => result.current.beginEdit());
    act(() => result.current.update({ name: "改名" }));
    act(() => result.current.update({ name: "登录冒烟" }));
    expect(result.current.dirty).toBe(false);
  });

  it("cancelEdit 丢弃；clearPersisted 清残留", () => {
    const { result } = renderHook(() => useCaseDraft(5, SAVED));
    act(() => result.current.beginEdit());
    act(() => result.current.update({ name: "x" }));
    act(() => result.current.cancelEdit());
    expect(result.current.draft).toBeNull();
    act(() => result.current.clearPersisted());
    expect(localStorage.getItem("uitest-case-draft-5")).toBeNull();
  });
});
```

（防抖落盘用 vi.useFakeTimers + advanceTimersByTime(800) 断言 localStorage 写入与 persisted 标记，追加一例。）

- [ ] **Step 2: 跑测试确认失败** → FAIL（模块不存在）

- [ ] **Step 3: 实现**

```ts
// components/editor/use-case-draft.ts
/**
 * 用例编辑草稿（编辑器第一批 spec R6）：dirty=deepEqual 取反；变更防抖
 * 800ms 落 localStorage（key uitest-case-draft-<id>，draft 空态/干净态
 * 不落盘）；persisted=盘上有未恢复草稿（详情页提示条消费）；路由离开
 * 拦截不在本 hook（CaseDetailView useBlocker 消费 dirty）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { UitestStep } from "@tianshu/core/uitest/schema";

export interface CaseEditDraft { /* 见 Interfaces 节 */ }

const DEBOUNCE_MS = 800;
const keyOf = (caseId: number) => `uitest-case-draft-${caseId}`;

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function useCaseDraft(caseId: number, saved: CaseEditDraft | null) {
  const [draft, setDraft] = useState<CaseEditDraft | null>(null);
  const [persistedTick, setPersistedTick] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const persisted = useMemo(() => {
    void persistedTick;
    return localStorage.getItem(keyOf(caseId)) !== null;
  }, [caseId, persistedTick]);

  const dirty = draft !== null && saved !== null && !deepEqual(draft, saved);

  const update = useCallback((patch: Partial<CaseEditDraft>) => {
    setDraft((prev) => (prev === null ? prev : { ...prev, ...patch }));
  }, []);

  // 防抖落盘（dirty 才写；干净态清残留）
  useEffect(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    if (draft === null) return;
    timer.current = setTimeout(() => {
      if (dirty) {
        localStorage.setItem(keyOf(caseId), JSON.stringify(draft));
      } else {
        localStorage.removeItem(keyOf(caseId));
      }
      setPersistedTick((n) => n + 1);
    }, DEBOUNCE_MS);
    return () => {
      if (timer.current !== null) clearTimeout(timer.current);
    };
  }, [draft, dirty, caseId]);

  const beginEdit = useCallback(() => setDraft(saved), [saved]);
  const cancelEdit = useCallback(() => setDraft(null), []);
  const clearPersisted = useCallback(() => {
    localStorage.removeItem(keyOf(caseId));
    setPersistedTick((n) => n + 1);
  }, [caseId]);
  const restorePersisted = useCallback(() => {
    const raw = localStorage.getItem(keyOf(caseId));
    if (raw === null) return;
    try {
      const parsed = JSON.parse(raw) as CaseEditDraft;
      setDraft(parsed);
    } catch {
      localStorage.removeItem(keyOf(caseId));
      setPersistedTick((n) => n + 1);
    }
  }, [caseId]);

  return { draft, dirty, persisted, beginEdit, update, cancelEdit, clearPersisted, restorePersisted };
}
```

- [ ] **Step 4: 跑测试确认通过** → PASS
- [ ] **Step 5: Commit**

```bash
/usr/bin/git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/use-case-draft.ts apps/tianshu-desktop/tests/uitest/use-case-draft.test.ts
/usr/bin/git commit -m "feat(uitest): 用例编辑草稿 hook（spec R6）——dirty 判定/防抖 localStorage 落盘/恢复与清残留"
```

---

### Task 5: 六 kind 表单分派 + 定位链编辑器

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/step-forms.tsx`
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/locator-chain-editor.tsx`
- Test: `apps/tianshu-desktop/tests/uitest/step-forms.test.tsx`
- i18n: 两个 locale 的 `uitest.json` 同步加键（见 Step 1 清单）

**Interfaces:**
- Consumes: `UitestStep`/`LocatorChain`/`LocatorHint` 类型；KIND_ICON 从 `StepTimeline.tsx:43-50`（导出化：把 StepTimeline 的 KIND_ICON 加 export，本文件 import）
- Produces:
  - `makeDefaultStep(kind: UitestStep["kind"]): UitestStep`
  - `stepIncompleteReason(step: UitestStep): string | null`（完整度单源：goto.url 空；act.locators 空/hint 值字段空；extract.name/schemaHint 空；expect 按 matcher 键约定缺 args（visible 需 locators）；wait.url/ms 按分支；screenshot 恒通过）
  - `<LocatorChainEditor chain={LocatorChain} onChange={(next) => void} />`（hint 行：by Select + 条件 Input + 删行；底部「+ 添加定位」）
  - `<StepForm step={UitestStep} onChange={(next) => void} />`（kind 分派表单）

- [ ] **Step 1: i18n 加键（zh-CN 先，en-US 同步）**

zh-CN `uitest.json` 追加（en-US 对应英文）：

```json
"editor": {
  "byRole": "角色（role）", "byText": "文本", "byLabel": "标签（label）",
  "byPlaceholder": "占位符", "byTestId": "测试 id", "byCss": "CSS 选择器",
  "addLocator": "添加定位", "removeLocator": "移除",
  "fallbackTip": "多条定位构成回退链：按序尝试，首个命中者生效（>> 分隔）",
  "fieldRole": "角色名", "fieldName": "可访问名（可选）", "fieldText": "文本",
  "fieldLabel": "标签文本", "fieldPlaceholder": "占位符文本",
  "fieldTestId": "data-testid 值", "fieldSelector": "CSS 选择器",
  "fieldUrl": "目标地址", "fieldAction": "动作", "fieldValue": "输入值",
  "fieldTimeout": "超时（毫秒，可选）", "fieldMatcher": "断言类型",
  "fieldNot": "反转（断言不匹配）", "fieldArgText": "期望文本",
  "fieldArgContains": "URL 包含", "fieldArgValue": "期望值",
  "fieldArgExpected": "期望数量", "fieldArgMaxDiffRatio": "像素差异阈值（0-1）",
  "fieldExtractName": "抽取名", "fieldSchemaHint": "结构提示",
  "fieldWaitFor": "等待类型", "fieldWaitMs": "等待时长（毫秒）",
  "fieldNote": "备注（可选）",
  "incomplete": "第 {{index}} 步不完整：{{reason}}",
  "reasonUrl": "缺少目标地址", "reasonLocators": "缺少元素定位",
  "reasonLocatorValue": "定位 {{index}} 缺少取值",
  "reasonName": "缺少抽取名", "reasonSchemaHint": "缺少结构提示",
  "reasonArg": "缺少断言参数", "reasonWait": "缺少等待条件"
}
```

- [ ] **Step 2: 写失败测试**

```tsx
// tests/uitest/step-forms.test.tsx
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  makeDefaultStep,
  stepIncompleteReason,
} from "@domains/ai/uitest/components/editor/step-forms";

describe("makeDefaultStep 默认模板（spec R3）", () => {
  it("六 kind 各产出对应模板", () => {
    expect(makeDefaultStep("goto")).toEqual({ kind: "goto", url: "/" });
    expect(makeDefaultStep("expect")).toMatchObject({ kind: "expect", matcher: "visible", args: {} });
    expect(makeDefaultStep("screenshot")).toEqual({ kind: "screenshot" });
  });
});

describe("stepIncompleteReason 完整度单源（spec §5）", () => {
  it("goto 空 url / act 空链 / act hint 值空 → 有原因", () => {
    expect(stepIncompleteReason({ kind: "goto", url: "" })).toContain("url");
    expect(stepIncompleteReason({ kind: "act", action: "click", locators: [] })).not.toBeNull();
    expect(stepIncompleteReason({ kind: "act", action: "click", locators: [{ by: "css", selector: "" }] })).not.toBeNull();
  });
  it("expect text 无 args.text → 有原因；visible 无 locators → 有原因", () => {
    expect(stepIncompleteReason({ kind: "expect", matcher: "text", args: {} })).not.toBeNull();
    expect(stepIncompleteReason({ kind: "expect", matcher: "visible", locators: [], args: {} })).not.toBeNull();
  });
  it("合法步 → null", () => {
    expect(stepIncompleteReason({ kind: "goto", url: "/x" })).toBeNull();
    expect(stepIncompleteReason({ kind: "screenshot" })).toBeNull();
  });
});
```

（组件渲染测试：`<StepForm step={makeDefaultStep("goto")} onChange={fn}/>` 后 `userEvent.type(screen.getByLabelText(...), "/login")` 断言 onChange 收到 `{kind:"goto",url:"/login"}`；LocatorChainEditor 增删 hint 行同法——按既有组件测试文件头部 i18n 初始化先例（case-detail-view.test.tsx）装配。）

- [ ] **Step 3: 跑测试确认失败** → FAIL

- [ ] **Step 4: 实现**

`step-forms.tsx` 关键结构（表单控件用 shadcn Input/Label/Select/Switch，受控 onChange 产出新 step 对象；六分支 switch——act 的 action 与 expect 的 matcher、wait 的 for 用 Select 枚举，值字段条件渲染；timeoutMs/not 等可选字段折叠在「高级」行）：

```tsx
export function makeDefaultStep(kind: UitestStep["kind"]): UitestStep {
  switch (kind) {
    case "goto": return { kind: "goto", url: "/" };
    case "act": return { kind: "act", action: "click", locators: [{ by: "css", selector: "" }] };
    case "extract": return { kind: "extract", name: "", schemaHint: "" };
    case "expect": return { kind: "expect", matcher: "visible", locators: [], args: {} };
    case "wait": return { kind: "wait", for: "timeout", ms: 1000 };
    case "screenshot": return { kind: "screenshot" };
  }
}

const EXPECT_ARG_KEY = { text: "text", url: "contains", value: "value", count: "expected" } as const;

export function stepIncompleteReason(step: UitestStep): string | null {
  switch (step.kind) {
    case "goto":
      return step.url.trim().length === 0 ? "reasonUrl" : null;
    case "act":
      if (step.locators.length === 0) return "reasonLocators";
      if (step.locators.some((h) => hintValueOf(h).trim().length === 0)) return "reasonLocatorValue";
      return null;
    case "extract":
      return step.name.trim().length === 0 ? "reasonName"
        : step.schemaHint.trim().length === 0 ? "reasonSchemaHint" : null;
    case "expect": {
      if (step.matcher !== "screenshot" && step.locators !== undefined && step.locators.length === 0
          && step.matcher !== "url") return "reasonLocators";
      const key = EXPECT_ARG_KEY[step.matcher as keyof typeof EXPECT_ARG_KEY];
      if (key !== undefined && (step.args[key] === undefined || String(step.args[key]).trim().length === 0)) return "reasonArg";
      return null;
    }
    case "wait":
      if (step.for === "url") return step.url !== undefined && step.url.trim().length > 0 ? null : "reasonWait";
      if (step.for === "timeout") return step.ms !== undefined && step.ms > 0 ? null : "reasonWait";
      return step.locators !== undefined && step.locators.length > 0 ? null : "reasonLocators";
    case "screenshot":
      return null;
  }
}

/** hint 的值字段名（by 分派）——校验与表单渲染共用 */
function hintValueOf(hint: LocatorHint): string {
  switch (hint.by) {
    case "role": return hint.role;
    case "text": case "placeholder": return hint.text;
    case "label": return hint.label;
    case "testId": return hint.id;
    case "css": return hint.selector;
  }
}
```

`StepForm` 与 `LocatorChainEditor` 为受控组件（细节照上文 Interfaces 契约；输入变更即 onChange 整步新对象——不可变更新）。返回 reason 为 i18n key，卡片层 `t(\`uitest:editor.${reason}\`)` 渲染。

- [ ] **Step 5: 跑测试确认通过** → PASS
- [ ] **Step 6: Commit**

```bash
/usr/bin/git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/ apps/tianshu-desktop/tests/uitest/step-forms.test.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json apps/tianshu-desktop/src-react/domains/ai/uitest/components/StepTimeline.tsx
/usr/bin/git commit -m "feat(uitest): 六 kind 结构化表单与定位链编辑器（spec R1/R3）——默认模板/完整度单源校验/hint 回退链编辑"
```

---

### Task 6: StepsEditor 主体——卡片列表 + 拖拽 + 撤销重做 + JSON 双模式

**Files:**
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/lib/array-move.ts`
- Create: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/steps-editor.tsx`
- Test: `apps/tianshu-desktop/tests/uitest/steps-editor.test.tsx`
- i18n: 追加键（Step 1）

**Interfaces:**
- Consumes: Task 1 history、Task 5 makeDefaultStep/stepIncompleteReason/StepForm/LocatorChainEditor、Task 2 stepSummaryText
- Produces:
  - `arrayMove<T>(items: T[], from: number, to: number): T[]`（越界 clamp）
  - `<StepsEditor steps={UitestStep[]} onChange={(next) => void} />`：内部自持 history（onChange 上抛最新 steps）；工具条（+ 添加步骤下拉/撤销/重做/表单⇄JSON 切换）；卡片（折叠摘要 + 展开表单 + 上移/下移/复制/删除 + 拖拽手柄）；不完整步标红；`mode: "form" | "json"`（JSON 模式=Textarea + parseStepsError 实时校验，切换回表单时解析失败则阻止并 toast）

- [ ] **Step 1: i18n 追加键**

```json
"editor": {
  "addStep": "添加步骤", "undo": "撤销", "redo": "重做",
  "formMode": "表单模式", "jsonMode": "JSON 模式",
  "duplicate": "复制此步", "deleteStep": "删除此步",
  "moveUp": "上移", "moveDown": "下移", "dragHandle": "拖拽排序",
  "jsonBlocked": "JSON 有误，修正后再切回表单模式",
  "stepsInvalid": "步骤校验失败：{{message}}"
}
```

- [ ] **Step 2: 写失败测试**（arrayMove 纯函数：常规移/同位/越界 clamp；StepsEditor 组件：渲染 N 卡片、+添加插入默认步、删除/复制/上移下移 onChange 断言、JSON 模式切换与解析失败阻断、undo 恢复删除前的 steps——按钮路径，DnD 不入组件测试）

```ts
// arrayMove 用例（steps-editor.test.tsx 顶部 describe）
expect(arrayMove(["a", "b", "c"], 0, 2)).toEqual(["b", "c", "a"]);
expect(arrayMove(["a", "b"], 1, 1)).toEqual(["a", "b"]);
expect(arrayMove(["a", "b"], -5, 9)).toEqual(["a", "b"]);
```

组件用例（userEvent + getByRole/LabelText）：
```tsx
it("添加/删除/复制/上移：onChange 收到不可变新数组", async () => {
  const onChange = vi.fn();
  render(<StepsEditor steps={[{ kind: "goto", url: "/a" }]} onChange={onChange} />);
  await userEvent.click(screen.getByRole("button", { name: "uitest:editor.addStep" })); // mock t 直透 key
  expect(onChange).toHaveBeenLastCalledWith([
    { kind: "goto", url: "/a" },
    makeDefaultStep("goto"),
  ]);
});
it("undo 撤销上一次编辑", async () => { /* 删除一步后点撤销 → onChange 收回原数组 */ });
it("JSON 模式：非法 JSON 时切回表单被阻断", async () => { /* 切 JSON → 填坏文本 → 点表单模式 → 仍在 JSON 模式 */ });
```

（测试文件 i18n 处理照 case-detail-view.test.tsx 先例——若其 mock t 直透 key，则 name 断言用 key 原文。）

- [ ] **Step 3: 跑测试确认失败** → FAIL

- [ ] **Step 4: 实现**

`array-move.ts`：

```ts
/** 数组元素移动（DnD 排序/上下移共用）：from/to 越界 clamp，不可变 */
export function arrayMove<T>(items: T[], from: number, to: number): T[] {
  const n = items.length;
  const f = Math.max(0, Math.min(n - 1, Math.floor(from)));
  const t = Math.max(0, Math.min(n - 1, Math.floor(to)));
  if (f === t) return items;
  const next = [...items];
  const [moved] = next.splice(f, 1);
  next.splice(t, 0, moved);
  return next;
}
```

`steps-editor.tsx` 关键逻辑（JSX 结构照 CaseDetailView 既有卡片风格；省略纯样式属性）：

```tsx
export default function StepsEditor({ steps, onChange }: Props) {
  const { t } = useTranslation(["uitest"]);
  const [history, setHistory] = useState(() => createHistory(steps));
  const [selected, setSelected] = useState<number | null>(null);
  const [mode, setMode] = useState<"form" | "json">("form");
  const [jsonText, setJsonText] = useState("");
  // 外部 steps 引用变化（保存后父层刷新）重置栈
  useEffect(() => { setHistory(createHistory(steps)); }, [steps]);

  const commit = useCallback((next: UitestStep[]) => {
    setHistory((h) => pushToHistory(h, next));
    onChange(next);
  }, [onChange]);

  const jsonError = mode === "json" ? parseStepsError(jsonText) : null;

  function switchToForm() {
    if (parseStepsError(jsonText) !== null) { toast.error(t("uitest:editor.jsonBlocked")); return; }
    const parsed = parseStepsOrError(jsonText);
    if (parsed.steps !== null) commit(parsed.steps);
    setMode("form");
  }

  // 卡片拖拽（原生 DnD）：手柄 draggable，dragStart 记 index（dataTransfer 不依赖——state 持有）
  const dragIndexRef = useRef<number | null>(null);
  function onDrop(target: number) {
    const from = dragIndexRef.current;
    dragIndexRef.current = null;
    if (from === null || from === target) return;
    commit(arrayMove(history.present, from, target));
  }
  // ...渲染：工具条 + history.present.map((step, i) => <卡片>)
}
```

卡片内：`stepIncompleteReason(step)` 非空 → 卡片 `border-destructive/50` + 折叠态尾缀原因文案；「+ 添加步骤」= DropdownMenu 六 kind（图标+说明）→ `commit([...steps.slice(0, at), makeDefaultStep(kind), ...steps.slice(at)])`（at = selected!==null ? selected+1 : length）并 setSelected(at)。

- [ ] **Step 5: 跑测试确认通过** → PASS
- [ ] **Step 6: Commit**

```bash
/usr/bin/git add apps/tianshu-desktop/src-react/domains/ai/uitest/lib/array-move.ts apps/tianshu-desktop/src-react/domains/ai/uitest/components/editor/steps-editor.tsx apps/tianshu-desktop/tests/uitest/steps-editor.test.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json
/usr/bin/git commit -m "feat(uitest): StepsEditor 卡片式结构化编辑主体（spec R1-R5）——拖拽/上下移/复制/撤销重做/表单与 JSON 双模式"
```

---

### Task 7: CaseDetailView 集成——编辑表单/元数据/凭据/删除/乐观锁/草稿恢复

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseDetailView.tsx`（信息卡 :443-463 改表单；编辑区 :487-519 换 StepsEditor；handleSaveSteps :316-329 扩展）
- Test: `apps/tianshu-desktop/tests/uitest/case-detail-view.test.tsx`（追加）
- i18n: 追加键（Step 1）

**Interfaces:**
- Consumes: Task 3 全部（api patch 扩展 + CaseStaleConflictError）、Task 4 useCaseDraft、Task 6 StepsEditor、Task 2 摘要
- Produces: 详情页完整编辑面（无新导出）

- [ ] **Step 1: i18n 追加键**

```json
"detail": {
  "editCase": "编辑信息", "deleteCase": "删除用例",
  "deleteConfirmTitle": "删除用例",
  "deleteConfirmBody": "将删除用例及其全部运行记录与截图，不可恢复。确定删除「{{name}}」？",
  "staleConflict": "用例已被其他窗口或 AI 更新，请刷新后重试",
  "credential": "登录态凭据", "credentialNone": "无（匿名重放）",
  "tags": "标签（逗号分隔）", "description": "描述",
  "draftFound": "检测到未保存的草稿", "restoreDraft": "恢复草稿", "discardDraft": "丢弃",
  "leaveDirtyTitle": "有未保存的修改", "leaveDirtyBody": "离开将保留草稿，可稍后恢复。确定离开？",
  "leaveConfirm": "离开", "caseDeleted": "用例已删除"
}
```

- [ ] **Step 2: 写失败测试**（追加到 case-detail-view.test.tsx）

```tsx
it("编辑信息：改名称/baseUrl/标签/描述/凭据 → 保存走 caseUpdate 全量 patch + expectedUpdatedAt", async () => {
  // mock UitestApi.caseGet 返回行（updatedAt 固定 ISO）+ credentialList 两行
  // 进入编辑 → 改名称输入 → 选择凭据 → 保存
  await userEvent.type(screen.getByLabelText(/编辑模式.*名称/), "2");
  await userEvent.click(screen.getByRole("button", { name: /保存/ }));
  expect(caseUpdateSpy).toHaveBeenCalledWith(5, expect.objectContaining({
    name: "原名2", credentialId: 9, expectedUpdatedAt: "2026-12-06T00:00:00.000Z",
  }));
});

it("保存冲突（CaseStaleConflictError）→ toast staleConflict 且保持编辑态", async () => {
  caseUpdateSpy.mockRejectedValue(new CaseStaleConflictError("已被更新"));
  // ...保存 → expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("已被其他窗口"))
});

it("草稿恢复提示：localStorage 有草稿 → 提示条出现，点恢复进编辑态", async () => {
  localStorage.setItem("uitest-case-draft-5", JSON.stringify({...savedDraft, name: "草稿名"}));
  // 渲染 → expect(screen.getByText(/未保存的草稿/)) → 点恢复 → 编辑态显示草稿名
});
```

- [ ] **Step 3: 跑测试确认失败** → FAIL

- [ ] **Step 4: 实现 CaseDetailView 改造**

要点（结构照既有，替换块如下）：

```tsx
// 1) saved 草稿基准（caseRow → CaseEditDraft）
const savedDraft: CaseEditDraft | null = caseRow === null ? null ? {
  name: caseRow.name,
  baseUrl: caseRow.baseUrl ?? "",
  description: caseRow.description ?? "",
  tags: parseCaseTags(caseRow.tagsJson).join(", "),
  credentialId: caseRow.credentialId,
  steps: parseStepsOrEmpty(caseRow.stepsJson),
};
const draftState = useCaseDraft(caseId, savedDraft);

// 2) 路由脏守卫（data router useBlocker）
const blocker = useBlocker(draftState.dirty);
useEffect(() => {
  if (blocker.state === "blocked") {
    const leave = window.confirm(t("uitest:detail.leaveDirtyBody"));
    if (leave) blocker.proceed(); else blocker.reset();
  }
}, [blocker, t]);

// 3) 保存（乐观锁 + 全量 patch）
async function handleSaveEdit() {
  if (draftState.draft === null || caseRow === null) return;
  const incomplete = draftState.draft.steps
    .map((s, i) => ({ i, reason: stepIncompleteReason(s) }))
    .find((x) => x.reason !== null);
  if (incomplete !== undefined) {
    toast.error(t("uitest:editor.incomplete", { index: incomplete.i + 1, reason: t(`uitest:editor.${incomplete.reason}`) }));
    return;
  }
  setSaving(true);
  try {
    await UitestApi.caseUpdate(caseId, {
      name: draftState.draft.name.trim(),
      ...(draftState.draft.baseUrl.trim() ? { baseUrl: draftState.draft.baseUrl.trim() } : {}),
      ...(draftState.draft.description.trim() ? { description: draftState.draft.description } : {}),
      tagsJson: JSON.stringify(tagsToArray(draftState.draft.tags)),
      credentialId: draftState.draft.credentialId,
      stepsJson: serializeSteps(draftState.draft.steps),
      expectedUpdatedAt: caseRow.updatedAt,
    });
    draftState.clearPersisted();
    draftState.cancelEdit();
    await invalidateCase();
    toast.success(t("uitest:detail.stepsSaved"));
  } catch (e) {
    if (e instanceof CaseStaleConflictError) {
      toast.error(t("uitest:detail.staleConflict"));
      await invalidateCase(); // 拉最新行，用户重开编辑
    } else {
      toast.error(t("uitest:list.actionFailed", { message: mapIpcError(e) }));
    }
  } finally { setSaving(false); }
}

// 4) JSX：savedDraft 非空且 draftState.persisted → 顶部草稿提示条（恢复/丢弃）
//    信息卡编辑态：name/baseUrl/description/tags/credentialId 表单（凭据 Select
//    数据源 useQuery ["uitest","credentials"] → UitestApi.credentialList()，
//    选项 = 无（null）+ 各凭据 {id,name}；centralId 非空行不渲染编辑入口）
//    步骤区编辑态：<StepsEditor steps={draft.steps} onChange={(next) => draftState.update({ steps: next })} />
//    头部 trailing 增「删除」按钮 → window.confirm(deleteConfirmBody) → caseDelete → navigate 回列表
```

`tagsToArray`：`tags.split(",").map((s) => s.trim()).filter(Boolean)`。`serializeSteps` 从 `@tianshu/core/uitest/schema` 导入（stepsJson 落库走结构化序列化——排版不再保留用户 JSON 缩进，属预期变更）。

- [ ] **Step 5: 跑测试确认通过**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/case-detail-view.test.tsx`
Expected: PASS（既有例可能需随编辑 UI 调整——原「编辑步骤」JSON 直改路径的用例改走新编辑器断言）

- [ ] **Step 6: Commit**

```bash
/usr/bin/git add apps/tianshu-desktop/src-react/domains/ai/uitest/views/CaseDetailView.tsx apps/tianshu-desktop/tests/uitest/case-detail-view.test.tsx apps/tianshu-desktop/src-react/i18n/locales/zh-CN/uitest.json apps/tianshu-desktop/src-react/i18n/locales/en-US/uitest.json
/usr/bin/git commit -m "feat(uitest): 详情页编辑面集成（spec R6/R8/R9）——元数据与凭据表单/StepsEditor 挂载/乐观锁冲突处理/草稿恢复/useBlocker 脏守卫/删除入口"
```

---

### Task 8: CreateCaseDialog 放宽

**Files:**
- Modify: `apps/tianshu-desktop/src-react/domains/ai/uitest/components/CreateCaseDialog.tsx`
- Test: `apps/tianshu-desktop/tests/uitest/case-list.test.tsx`（若建用例用例在此文件则追加；否则新建）
- i18n: `create.stepsPlaceholder` 文案改为提示可留空

**Interfaces:**
- Consumes: Task 3 `UitestCaseCreateParams.stepsJson` 可选

- [ ] **Step 1: i18n 调整**（zh/en 同步）：`"stepsPlaceholder"` 值改为 `步骤 JSON（可留空，创建后进详情页编辑）`；新增 `"description": "描述"`、`"tags": "标签（逗号分隔）"`。

- [ ] **Step 2: 写失败测试**：名称填 + stepsJson 留空 → canSubmit 为真 → caseCreate 收 `stepsJson: undefined`（或不含键）且含 description/tags。

- [ ] **Step 3: 实现**：`canSubmit` 去掉 `stepsJson.trim().length > 0` 条件；handleSubmit 的 `stepsJson` 改 `...(stepsJson.trim().length > 0 ? { stepsJson } : {})`；表单增 description（Textarea）与 tags（Input）两字段，提交透传（tags 转 tagsJson 数组 JSON，空则不传）。

- [ ] **Step 4: 跑测试确认通过** → PASS
- [ ] **Step 5: Commit**

```bash
/usr/bin/git add apps/tianshu-desktop/src-react/domains/ai/uitest/components/CreateCaseDialog.tsx apps/tianshu-desktop/tests/uitest/ apps/tianshu-desktop/src-react/i18n/locales/
/usr/bin/git commit -m "feat(uitest): 新建弹窗放宽（spec R10）——stepsJson 可选空壳建后再补 + 描述/标签字段"
```

---

### Task 9: 全量回归收口

**Files:** 无新文件

- [ ] **Step 1: 全量测试**

Run: `cd apps/tianshu-desktop && npx vitest run tests/uitest/`
Expected: 既有基线 454 绿 + 本批新增全绿；binary-resolver 2 例既有环境红不算（对照主树同红）

- [ ] **Step 2: typecheck + lint**

Run: `npm run typecheck`（两段 tsc 均 0 错）；`rtk proxy npx eslint src-react/domains/ai/uitest/ electron/domains/ai/uitest/ tests/uitest/ --ext .ts,.tsx`
Expected: 0 error

- [ ] **Step 3: zh/en 键对齐核验**

Run: `node -e "const a=require('./src-react/i18n/locales/zh-CN/uitest.json'),b=require('./src-react/i18n/locales/en-US/uitest.json');const f=(o,p='')=>Object.entries(o).flatMap(([k,v])=>typeof v==='object'?f(v,p+k+'.'):[p+k]);const ka=f(a),kb=f(b);console.log('zh',ka.length,'en',kb.length,'diff',ka.filter(k=>!kb.includes(k)).concat(kb.filter(k=>!ka.includes(k))))"`
Expected: `diff []`（键数相等无差）

- [ ] **Step 4: 收口 commit（如有零星修复）+ 汇报**

```bash
/usr/bin/git add -A apps/tianshu-desktop/src-react apps/tianshu-desktop/electron apps/tianshu-desktop/tests
/usr/bin/git commit -m "chore(uitest): 编辑器第一批回归收口——lint/i18n 对齐/测试补漏"
```

---

## Self-Review 记录

- **Spec 覆盖**：R1（Task 5/6 卡片）、R2（Task 6 DnD+arrayMove）、R3（Task 5 makeDefaultStep+插入位）、R4（Task 6 双模式）、R5（Task 1）、R6（Task 4+7 blocker）、R7（Task 2）、R8（Task 3+7）、R9（Task 3+7 凭据表单）、R10（Task 3+8）——全覆盖；§3 删除入口（Task 7）、§5 完整度（Task 5+7）覆盖。
- **占位符**：无 TBD；Task 5/6/7 的 JSX 以关键结构+契约描述给出（样式细节指向既有先例文件行号），核心逻辑均为完整代码。
- **类型一致性**：`HistoryState`（Task 1 定义/Task 6 消费）、`CaseEditDraft`（Task 4 定义/Task 7 消费）、`makeDefaultStep`/`stepIncompleteReason`（Task 5 定义/Task 6/7 消费）、`arrayMove`（Task 6 内定义消费）已逐一核对签名一致。
