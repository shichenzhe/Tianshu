/**
 * hook 审阅登记单测（HK 批，spec §5.3）：option 表 type=hookApproval 的读
 * （坏行跳过）与 upsert（先 updateMany 命中 0 行则 create——SQLite 下 NULL
 * userId 互异）；进程内写尾串行（并发批准不乱序）。
 * HK 批 3 Task 2（裁定 R73）：随实现自桌面 tests/ai/hooks 上收。
 */
import { describe, expect, it, vi } from "vitest";
import {
  HOOK_APPROVAL_TYPE,
  listHookApprovals,
  setHookApproval,
  type HookApprovalDb,
  type HookApprovalValue,
} from "./approvals";

const value = (target: string): HookApprovalValue => ({
  decision: "approved",
  event: "Stop",
  matcher: undefined,
  type: "command",
  target,
  headers: null,
  scopes: ["user"],
  decidedAt: "2026-12-20T00:00:00.000Z",
  cwd: "/w",
  slot: "Stop\u0000\u00000\u00000",
});

function makeDb(seed: Array<{ name: string; value: string }> = []) {
  const rows = [...seed];
  const db: HookApprovalDb = {
    findMany: vi.fn(async () => rows),
    updateMany: vi.fn(async ({ where, data }) => {
      const hit = rows.find((row) => row.name === where.name);
      if (!hit) return { count: 0 };
      hit.value = data.value;
      return { count: 1 };
    }),
    create: vi.fn(async ({ data }) => {
      rows.push({ name: data.name, value: data.value });
    }),
  };
  return { db, rows };
}

describe("hook 审阅登记", () => {
  it("类型常量；list 解析合法行、跳过坏 JSON", async () => {
    expect(HOOK_APPROVAL_TYPE).toBe("hookApproval");
    const { db } = makeDb([
      { name: "fp1", value: JSON.stringify(value("a.sh")) },
      { name: "fp2", value: "{bad" },
    ]);
    const map = await listHookApprovals(db);
    expect([...map.keys()]).toEqual(["fp1"]);
    expect(map.get("fp1")?.target).toBe("a.sh");
  });

  it("set：首次 create，再次 update；写入带类型常量", async () => {
    const { db, rows } = makeDb();
    await setHookApproval(db, "fp1", value("a.sh"));
    expect(db.create).toHaveBeenCalledWith({
      data: {
        type: "hookApproval",
        name: "fp1",
        value: JSON.stringify(value("a.sh")),
      },
    });
    await setHookApproval(db, "fp1", {
      ...value("a.sh"),
      decision: "rejected",
    });
    expect(db.updateMany).toHaveBeenCalledWith({
      where: { type: "hookApproval", name: "fp1" },
      data: {
        value: JSON.stringify({ ...value("a.sh"), decision: "rejected" }),
      },
    });
    expect(rows).toHaveLength(1);
  });

  it("并发写按调用序串行：后到的写等前一个结算", async () => {
    const { db, rows } = makeDb();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const create = vi.fn(
      async ({ data }: { data: { name: string; value: string } }) => {
        await gate;
        rows.push({ name: data.name, value: data.value });
      },
    );
    const slow: HookApprovalDb = { ...db, create };
    const first = setHookApproval(slow, "fp1", value("a.sh"));
    const second = setHookApproval(slow, "fp2", value("b.sh"));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(create).toHaveBeenCalledTimes(1);
    release();
    await Promise.all([first, second]);
    expect(rows.map((row) => row.name)).toEqual(["fp1", "fp2"]);
  });
});
