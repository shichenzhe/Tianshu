# AR-T2 迁移器收敛实施计划（S1→S3）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `script/v1..v7 + 21 个 ensure* 散点`收敛为单一迁移注册表与单点 runner，打包态快照不匹配从「记日志继续跑」升级为「阻断+对话框」（Ruling 2）。

**Architecture:** 新建 `electron/infrastructure/migrations/`（registry + runner）；v1..v7 保持为 SQL 文件步骤（SqlFileExecutor 原样复用，v1 快照零改动——指纹不变）；prisma-client.ts 里 10 个 schema 类 ensure 原样迁为 v8..v17 代码步骤（幂等 SQL 天然兼容已应用效果：存量库 db_version=7 从 v8 起补跑、全新库全量重放）；Application.initDatabase 换用 runner，ensure 阶梯拆除（保留运行时维护项：事件裁剪、校准回灌按原时序挂回）。

**Tech Stack:** TypeScript、Prisma raw SQL（better-sqlite3 adapter）、vitest（真库重放形态：临时 TIANSHU_DATA_ROOT + electron mock，先例 `tests/commons/ensure-mcp-columns.test.ts`）。

**Spec:** `docs/superpowers/specs/2026-12-05-audit-remediation-design.md` §2（AR-T2）

## Global Constraints

- 打包态永不重置、不动用户数据（既有裁定不变；开发态 drop-rebuild 语义不变）。
- v1 快照文件**零字节改动**（指纹 sha256 不变，不触发守卫任何分支）。
- 迁移失败 = 启动期清晰失败（throw），绝不带伤进入业务面。
- **事务语义修正（spec §2 勘误）**：「每步单事务」改为「**步骤幂等 + 每步落账 + 失败中止**」——ensure 步骤含 findMany 业务逻辑且消费模块级 prisma 单例，无法干净包进 $transaction；幂等性本身保证崩溃后重放安全（这正是 ensure 惯例存在的理由）。runner 语义：每步 up() 成功后立即追加 db_version 行；失败则该步不落账，下次启动重放（幂等无害）。
- DATABASE_VERSION 从 7 升到 17（= registry 末步版本号）。

---

### Task 1: 迁移类型与注册表（S1 骨架，v1..v7 行为等价）

**Files:**
- Create: `apps/tianshu-desktop/electron/infrastructure/migrations/registry.ts`
- Test: `apps/tianshu-desktop/tests/infrastructure/migration-registry.test.ts`

**Interfaces:**
- Produces: `interface Migration { version: number; id: string; up: () => Promise<void> }`；`MIGRATIONS: readonly Migration[]`（本任务只含 v1..v7）；`runScriptDir(dir: string): () => Promise<void>`（SqlFileExecutor 包装）。

- [ ] **Step 1: 写失败测试**（注册表结构不变量）

```ts
// tests/infrastructure/migration-registry.test.ts
import { describe, expect, it } from "vitest";
// 副作用导入 prisma-client 须压数据根（真库重放形态见 ensure-mcp-columns.test.ts
// 的 TIANSHU_DATA_ROOT/electron mock 前置——本测试只读结构不落库，但 import
// 链会连库，照抄该形态头部）
import { MIGRATIONS } from "electron/infrastructure/migrations/registry";

describe("AR-T2 迁移注册表结构不变量", () => {
  it("版本号从 1 起严格连续递增、无空洞无重复", () => {
    expect(MIGRATIONS.map((m) => m.version)).toEqual(
      MIGRATIONS.map((_, i) => i + 1),
    );
  });
  it("v1..v7 为脚本步骤、id 唯一且非空", () => {
    const ids = MIGRATIONS.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of MIGRATIONS) expect(m.id).toBeTruthy();
  });
});
```

- [ ] **Step 2: 跑测试确认失败**（模块不存在 → import 报错）
- [ ] **Step 3: 实现 registry.ts**

```ts
// electron/infrastructure/migrations/registry.ts
import path from "node:path";
import SqlFileExecutor from "../../commons/sql-file-executor";

export interface Migration {
  version: number;
  id: string;
  /** 幂等 up：失败不落账（下次启动重放——幂等性保证重放安全） */
  up: () => Promise<void>;
}

/** script/vN 目录执行（upgrade-table.sql 必跑；upgrade-data.sql 缺席容忍——
 *  SqlFileExecutor 对不存在文件静默返回，data 错误沿既有语义记日志不中止） */
function runScriptDir(dir: string): () => Promise<void> {
  return async () => {
    const executor = new SqlFileExecutor();
    const base = path.join(__dirname, "script");
    await executor.executeFile(path.join(base, dir, "upgrade-table.sql"));
    try {
      await executor.executeFile(path.join(base, dir, "upgrade-data.sql"));
    } catch (e) {
      console.error(`upgrade data error (${dir})`, e);
    }
  };
}

/** 迁移注册表（AR-T2 S1）：v1..v7 原样收编为脚本步骤——v1 快照文件零改动
 *  （指纹不变），执行语义与 Application.initDatabase 既有 for-loop 等价。
 *  v8+ 由 S2 追加（ensure* 收编），DATABASE_VERSION 随终版同步抬升。 */
export const MIGRATIONS: readonly Migration[] = [
  { version: 1, id: "v1-snapshot", up: runScriptDir("v1") },
  { version: 2, id: "v2-uitest-tables", up: runScriptDir("v2") },
  { version: 3, id: "v3-uitest-columns", up: runScriptDir("v3") },
  { version: 4, id: "v4-uitest-credential", up: runScriptDir("v4") },
  { version: 5, id: "v5-uitest-central-id", up: runScriptDir("v5") },
  { version: 6, id: "v6-uitest-team-credential", up: runScriptDir("v6") },
  { version: 7, id: "v7-llm-calibration", up: runScriptDir("v7") },
];
```

注：script 目录双形态——打包态随 bundle 复制到 `dist-electron/script`（vite.config.ts syncElectronAssets；Application 的 `path.join(__dirname, "script")` 之所以可用是它**恒**跑在 bundle 内），源码态（vitest）在 `electron/infrastructure/script`。注册表以**双候选探测**一次解析：`path.join(__dirname, "script")`（打包态命中）→ `path.join(__dirname, "..", "script")`（源码态命中）→ 双缺则首步执行时清晰抛错。

- [ ] **Step 4: 跑测试通过**
- [ ] **Step 5: Commit** `feat(migrations): AR-T2 S1 注册表与 v1..v7 脚本步骤——行为等价收编`

### Task 2: runner（单点执行：补跑未应用步骤 + 每步落账）

**Files:**
- Create: `apps/tianshu-desktop/electron/infrastructure/migrations/runner.ts`
- Test: `apps/tianshu-desktop/tests/infrastructure/migration-runner.test.ts`

**Interfaces:**
- Consumes: `MIGRATIONS`（Task 1）、`VersionRepository`（既有）。
- Produces: `runMigrations(targetVersion: number): Promise<{ from: number; to: number; applied: string[] }>`——`to` 为实际到达版本（无待跑步骤时 `from===to && applied==[]`）。

- [ ] **Step 1: 写失败测试**（真库重放三场景）

```ts
// tests/infrastructure/migration-runner.test.ts
// 头部照抄 ensure-mcp-columns.test.ts：临时 TIANSHU_DATA_ROOT + electron mock
// （isPackaged: true——禁 drop 重建面）+ 副作用导入 prisma-client 与 registry。
import { runMigrations } from "electron/infrastructure/migrations/runner";
import { MIGRATIONS } from "electron/infrastructure/migrations/registry";

describe("AR-T2 迁移 runner（真库重放）", () => {
  it("全新库：从 0 全量重放到终版，db_version=终版且快照指纹落 option", async () => {
    const result = await runMigrations(MIGRATIONS[MIGRATIONS.length - 1].version);
    expect(result.from).toBe(0);
    expect(result.to).toBe(MIGRATIONS[MIGRATIONS.length - 1].version);
    expect(result.applied).toEqual(MIGRATIONS.map((m) => m.id));
    // spot-check：v1 建的业务表在场（session/option/db_version）
    const tables = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('session','option','db_version')",
    );
    expect(tables.map((t) => t.name).sort()).toEqual(["db_version", "option", "session"]);
  });

  it("幂等重跑：已达终版再跑零步骤零副作用", async () => {
    const again = await runMigrations(MIGRATIONS[MIGRATIONS.length - 1].version);
    expect(again.applied).toEqual([]);
    expect(again.from).toBe(again.to);
  });

  it("失败中止与续跑：注入抛错步骤 → throw 且 db_version 停在失败前一步；移除坏步后续跑到达", async () => {
    // 用测试专用 registry（runner 支持注入——参数二可选 migrations 覆写，
    // 缺省用 MIGRATIONS）：坏步 version=N+1 抛错 → 断言 db_version===N；
    // 再以干净 registry 跑 → 到达终版
  });
});
```

（第三例的坏步注入要求 runner 签名带可选第二参 `migrations: readonly Migration[] = MIGRATIONS`——生产面不传。）

- [ ] **Step 2: 确认失败**（runner 不存在）
- [ ] **Step 3: 实现 runner.ts**

```ts
// electron/infrastructure/migrations/runner.ts
import prisma from "../../commons/prisma-client";
import VersionRepository from "../version/version.repo";
import { MIGRATIONS, type Migration } from "./registry";

/** 单点迁移执行（AR-T2）：读 db_version → 依序补跑 version>current 的步骤。
 *  每步 up() 成功后**立即**追加 db_version 行（逐步落账）；失败不落账并
 *  throw 中止启动——步骤幂等保证崩溃/失败后重放安全（spec §2 事务语义
 *  勘误：幂等+逐步落账替代单步事务，理由见 spec）。 */
export async function runMigrations(
  targetVersion: number,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<{ from: number; to: number; applied: string[] }> {
  const current = await VersionRepository.getCurrent();
  const pending = migrations
    .filter((m) => m.version > current && m.version <= targetVersion)
    .sort((a, b) => a.version - b.version);
  const applied: string[] = [];
  if (pending.length === 0) return { from: current, to: current, applied };
  if (current === 0) {
    await VersionRepository.initTable();
  }
  for (const m of pending) {
    await m.up();
    await prisma.db_version.create({ data: { version: m.version } });
    applied.push(m.id);
  }
  return { from: current, to: targetVersion, applied };
}
```

- [ ] **Step 4: 跑通过**（三场景全绿）
- [ ] **Step 5: Commit** `feat(migrations): AR-T2 S1 runner——逐步落账/失败中止/幂等重放`

### Task 3: Application.initDatabase 换用 runner（S1 接线，等价切换）

**Files:**
- Modify: `apps/tianshu-desktop/electron/Application.ts:250-325`（initDatabase）
- Test: 既有 `tests/infrastructure/snapshot-guard.test.ts` 应保持绿；手动冒烟=Task 5 全量。

**Interfaces:**
- Consumes: `runMigrations`（Task 2）。
- Produces: initDatabase 行为等价（快照守卫分支原样保留；升级循环替换为单调用）。

- [ ] **Step 1: 改写 initDatabase 升级段**——for-loop（296-317）替换为：

```ts
      if (currentVersion < this.databaseVerson) {
        const result = await runMigrations(this.databaseVerson);
        Log.info(`迁移执行完成: v${result.from} → v${result.to}`, result.applied);
        await recordSnapshotHash(prisma.option, snapshotHash);
      }
```

（SqlFileExecutor import 与 path.join 脚本循环删除；snapshotPath/readSnapshotHash/resolveResetDecision 段原样保留。）

- [ ] **Step 2: 跑 snapshot-guard 测试 + typecheck 绿**
- [ ] **Step 3: Commit** `refactor(app): AR-T2 S1 接线——initDatabase 升级循环收敛 runMigrations 单调用`

### Task 4: S2 收编 ensure*（v8..v16 + 事件表索引步 + 维护项拆分）

**Files:**
- Create: `apps/tianshu-desktop/electron/infrastructure/migrations/steps.ts`（10 个 ensure 函数原样迁入 + ensureEventStatMaintenance 的索引段拆为 `ensureEventStatIndexes`）
- Modify: `apps/tianshu-desktop/electron/commons/prisma-client.ts`（删除迁移性 ensure，保留 prisma 单例/ensureTianshuData/PRAGMA；`ensureEventStatMaintenance` 改名 `pruneExpiredEventStats` 只留裁剪）
- Modify: `apps/tianshu-desktop/electron/Application.ts`（execute() 阶梯拆除；保留：ensureTokenCounting、loadCalibrationStateFromDb 回灌、pruneExpiredEventStats——后两者时序随迁移完成自然满足）
- Modify: `apps/tianshu-desktop/electron/infrastructure/migrations/registry.ts`（追加 v8..v17）
- Modify: `apps/tianshu-desktop/electron/Constants.ts`（DATABASE_VERSION 7→17）
- Modify: 既有测试 import 路径（`tests/commons/ensure-mcp-columns.test.ts`、`ensure-run-session-columns.test.ts`、uitest migration-replay 等——指向 steps.ts / prisma-client 新名）

**Interfaces:**
- Produces: `steps.ts` 导出 `ensureArtifactTable/ensureProviderColumns/ensureMcpColumns/ensureMonitorTables/ensureGraphRunNodeTable/ensureApprovalPendingTable/ensureLlmCalibrationTable/ensureRunSessionColumns/cleanupGraphRunSessions/ensureEventStatIndexes`（签名不变：`() => Promise<void>`，内部用模块级 prisma）；`prisma-client.ts` 导出 `pruneExpiredEventStats`。
- registry 追加：

```ts
  // —— S2 收编（AR-T2）：ensure* 语义原样迁移为版本步骤。存量库 db_version=7
  //  → 从 v8 起补跑（幂等 SQL 对已应用效果 no-op）；全新库 v1..v17 全量重放。
  //  顺序钉死既有阶梯约束：runSessionColumns(15) 先于 legacy 清理(16)——
  //  cleanup 的 where 引用新列；monitor(11) 先于事件索引(17)——索引依赖表。
  { version: 8, id: "artifact-table", up: steps.ensureArtifactTable },
  { version: 9, id: "provider-context-window", up: steps.ensureProviderColumns },
  { version: 10, id: "mcp-oauth-column", up: steps.ensureMcpColumns },
  { version: 11, id: "monitor-tables", up: steps.ensureMonitorTables },
  { version: 12, id: "graph-run-node", up: steps.ensureGraphRunNodeTable },
  { version: 13, id: "approval-pending", up: steps.ensureApprovalPendingTable },
  { version: 14, id: "llm-calibration", up: steps.ensureLlmCalibrationTable },
  { version: 15, id: "run-session-columns", up: steps.ensureRunSessionColumns },
  { version: 16, id: "legacy-graph-run-sessions", up: steps.cleanupGraphRunSessions },
  { version: 17, id: "event-stat-indexes", up: steps.ensureEventStatIndexes },
```

- Application.execute() 阶梯改写为：

```ts
    await this.initDatabase();
    // 运行时维护项（非迁移——AR-T2 S2 从 ensure 阶梯拆出）：裁剪 fire-and-forget
    void pruneExpiredEventStats().catch((e) =>
      console.error("事件表保留期裁剪失败:", e),
    );
    void ensureTokenCounting().catch((e) =>
      console.error("token counting init failed:", e),
    );
    void loadCalibrationStateFromDb().catch((e) =>
      console.error("校准状态回灌失败:", e),
    );
    // traces 清扫原样保留 …
```

（迁移性建表/补列/回填全部已由 runner 在 initDatabase 内完成——阻塞语义从「阶梯」变为「initDatabase 单点」，对 registerServices 的先序约束天然满足。）

- [ ] **Step 1: 迁移函数到 steps.ts（原样搬移，doc 注释保留并加 AR-T2 收编头注）**
- [ ] **Step 2: registry 追加 v8..v17 + Constants 17**
- [ ] **Step 3: 改既有测试 import 路径并全绿**（ensure-mcp-columns / ensure-run-session-columns / snapshot-guard / migration-runner 扩一例：7→17 升级路径——先注入 db_version=7 的库再跑 runMigrations(17) 到达 17）
- [ ] **Step 4: 桌面全量测试绿**（worktree 注意 react 叶链已修）
- [ ] **Step 5: Commit** `refactor(migrations): AR-T2 S2 收编——10 ensure 迁为 v8..v17 步骤，阶梯拆除，维护项拆分`

### Task 5: S3 打包态阻断+对话框（Ruling 2）

**Files:**
- Create: `apps/tianshu-desktop/electron/infrastructure/version/schema-mismatch.ts`（纯格式化 + 阻断决策）
- Modify: `apps/tianshu-desktop/electron/Application.ts`（resetDecision.reason 分支）
- Test: `apps/tianshu-desktop/tests/infrastructure/schema-mismatch.test.ts`

**Interfaces:**
- Produces: `describeSchemaMismatch(reason: ResetReason, packaged: boolean): { block: boolean; title: string; message: string } | null`——packaged&&reason → block=true + 用户向文案；dev 或无 reason → null。

- [ ] **Step 1: 失败测试**（四形态：packaged×三 reason 全阻断带文案；dev 态 null；无 reason null）
- [ ] **Step 2: 实现**（文案：标题「数据库结构异常，无法继续」；message 按 reason：inversion=「检测到版本倒挂（可能安装了旧版应用）…」/snapshotMismatch=「应用与数据库结构不一致…」/unreadableOption=「数据库元数据不可读…」；统一指引：重装应用 / 备份数据目录后联系支持）
- [ ] **Step 3: Application 分支接线**：

```ts
      } else if (resetDecision.reason) {
        const mismatch = describeSchemaMismatch(
          resetDecision.reason,
          app.isPackaged,
        );
        if (mismatch?.block) {
          dialog.showMessageBoxSync({
            type: "error",
            title: mismatch.title,
            message: mismatch.message,
            buttons: ["退出"],
          });
          app.quit();
          throw new Error(`schema mismatch: ${resetDecision.reason}`);
        }
        Log.error(/* 既有 dev 态日志文案保留 */);
      }
```

- [ ] **Step 4: 测试 + typecheck + 全量绿**
- [ ] **Step 5: Commit** `feat(app): AR-T2 S3 打包态快照不匹配阻断+对话框——Ruling 2 落地（开发态行为不变）`

### Task 6: 收官核对

- [ ] `npm run check:drift`（prisma-client/Application 改动若涉 drift 对侧 server——预期不涉：这两文件不在 manifest）全绿
- [ ] 执行文档 T2 三项打勾 + spec §2 事务语义勘误补记 + 台账 P0-4 划线移除
- [ ] Commit `docs(specs): AR-T2 收官——S1/S2/S3 全落地记录`

## Self-Review 结论

- 覆盖：spec §2 的 S1（Task 1-3）/S2（Task 4）/S3（Task 5）+ 兼容路径（Task 4 Step 3 的 7→17 测试）✓；「不用 prisma migrate 论证」为 spec 内容非任务 ✓。
- 占位扫描：Task 2 测试第三例骨架已给出注入机制与断言目标，实现时补具体代码（registry 覆写参数已在 runner 签名落实）✓。
- 类型一致：`Migration`/`runMigrations`/`describeSchemaMismatch` 签名跨任务一致 ✓。
