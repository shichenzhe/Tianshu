/**
 * hook 审阅登记（HK 批，spec 2026-12-19 §5.3）：option 表 type="hookApproval"、
 * name=指纹、value=审阅值（应用级，userId 为 NULL）。任何 hook 指纹未经用户
 * 显式批准一律不执行——写入只经 hooks:approve / hooks:reject 两个 handleUser
 * 通道（hook-ipc.ts），模型没有工具能触达。写为 upsert：先 updateMany 命中 0
 * 行则 create（SQLite 下 NULL userId 互异，不能用唯一键 upsert）；进程内写尾
 * 串行，并发批准不乱序。
 */
import { HOOK_APPROVAL_TYPE } from "../../app-settings/option-store";
import type { HookEventName, HookScope, HookType } from "@tianshu/core/hooks";

// 常量单源在 option-store（HK 修复轮 R49：option.repo 拒写保留类型同用一处；
// 避免 option 域反向依赖 ai/hooks）——此处 re-export 保既有导入方
export { HOOK_APPROVAL_TYPE };

export interface HookApprovalValue {
  decision: "approved" | "rejected";
  event: HookEventName;
  matcher?: string;
  type: HookType;
  /** 变量展开后的命令 / URL（裁定 R1） */
  target: string;
  /** http 的请求头（解析期展开后的原样文本，含 `${VAR}` 模板；command 恒 null）——
   *  用户批准的是「URL + 头」整体（裁定 R31） */
  headers: Record<string, string> | null;
  scopes: HookScope[];
  decidedAt: string;
  /** 运行目录（裁定 R1 / R19） */
  cwd: string;
  /** 审阅对照锚（裁定 R19）：与内容无关的事件 + matcher + 组序 + 条目序 */
  slot: string;
}

/** prisma option delegate 结构子集（真实客户端 / 测试 stub 均可注入） */
export interface HookApprovalDb {
  findMany(args: {
    where: { type: string };
    select: { name: true; value: true };
  }): Promise<Array<{ name: string; value: string }>>;
  updateMany(args: {
    where: { type: string; name: string };
    data: { value: string };
  }): Promise<{ count: number }>;
  create(args: {
    data: { type: string; name: string; value: string };
  }): Promise<unknown>;
}

function isApprovalValue(value: unknown): value is HookApprovalValue {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    (record.decision === "approved" || record.decision === "rejected") &&
    typeof record.event === "string" &&
    typeof record.target === "string" &&
    typeof record.cwd === "string" &&
    typeof record.slot === "string"
  );
}

/** 全量审阅表（指纹 → 值）；坏行跳过不外抛 */
export async function listHookApprovals(
  db: HookApprovalDb,
): Promise<Map<string, HookApprovalValue>> {
  const rows = await db.findMany({
    where: { type: HOOK_APPROVAL_TYPE },
    select: { name: true, value: true },
  });
  const map = new Map<string, HookApprovalValue>();
  for (const row of rows) {
    const parsed = parseApproval(row.value);
    if (parsed) {
      map.set(row.name, parsed);
    }
  }
  return map;
}

function parseApproval(text: string): HookApprovalValue | null {
  try {
    const value: unknown = JSON.parse(text);
    return isApprovalValue(value) ? value : null;
  } catch {
    return null;
  }
}

let writeTail: Promise<void> = Promise.resolve();

/** 写审阅（upsert + 进程内串行）：拒绝向调用方传播，写尾不受污染 */
export function setHookApproval(
  db: HookApprovalDb,
  fingerprint: string,
  value: HookApprovalValue,
): Promise<void> {
  const run = writeTail.then(() => upsertApproval(db, fingerprint, value));
  writeTail = run.catch(() => {});
  return run;
}

async function upsertApproval(
  db: HookApprovalDb,
  fingerprint: string,
  value: HookApprovalValue,
): Promise<void> {
  const serialized = JSON.stringify(value);
  const result = await db.updateMany({
    where: { type: HOOK_APPROVAL_TYPE, name: fingerprint },
    data: { value: serialized },
  });
  if (result.count === 0) {
    await db.create({
      data: { type: HOOK_APPROVAL_TYPE, name: fingerprint, value: serialized },
    });
  }
}
