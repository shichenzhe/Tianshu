/**
 * 重放读侧登录态解析（三期 R40，一期欠账补建）：用例行 credentialId ??
 * storageStateRelPath 两源回落（R33 读侧顺序）。uitest-ipc（replayCase，
 * automation schedule 触发经 replayCase 自动继承）与 uitest-tools
 * （save_case 同步验证重放）两读侧入口共用本单份——语义/临时文件形态
 * 逐字一致。行为契约：
 * - vault（credentialId 优先）：repo 取密封 blob → security 域 openSecret
 *   解封 → 写数据根下临时文件 uitest/tmp/<uuid>.json（凭据内容不驻盘
 *   长存，调用方 finally 必调 cleanup 删）→ 命中即 touchCredentialUsed
 *   （best-effort，lastUsedAt 仅面板展示语义）；解封失败（null）或凭据
 *   缺失/他人 → 返回 null = 跳过登录态匿名照跑（不阻断重放，Review
 *   Focus 4）；
 * - relPath（一期通道回落）：数据根 join 直读，无临时文件（cleanup
 *   no-op）；文件缺失由 openEphemeral 预检抛受控错误、重放收口 error
 *   ——不静默匿名（口径同 uitest_open，宁可显式失败不吞登录态缺口）；
 * - 两源皆无 → null。
 */
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { openSecret } from "../../security/secret-field";
import type UitestRepo from "./uitest.repo";

/** 读侧解析入参行形状（TestCaseRow 的登录态两列裁剪） */
export interface StorageStateSourceRow {
  credentialId: number | null;
  storageStateRelPath: string | null;
}

/** 解析产物：path 喂 openEphemeral({ storageStatePath })；cleanup 调用方
 *  finally 必调（vault 临时文件删除，rm force 幂等且不抛；relPath 直读
 *  为 no-op）——openEphemeral 失败窗口也须触达（中断路径同样回收） */
export interface ResolvedStorageState {
  path: string;
  cleanup(): Promise<void>;
}

/** sealSecret/openSecret 字段命名（option-secrets 的 namespace.field 先例） */
const CREDENTIAL_FIELD = "uitest.credential";

export async function resolveStorageState(
  userId: number,
  row: StorageStateSourceRow,
  deps: {
    /** 数据分组根（appDataHome）：relPath join 基准 + 临时文件落点 */
    dataRoot: string;
    repo: typeof UitestRepo;
  },
): Promise<ResolvedStorageState | null> {
  if (row.credentialId !== null) {
    const cred = await deps.repo.getCredential(userId, row.credentialId);
    if (!cred) return null;
    const opened = await openSecret(CREDENTIAL_FIELD, cred.sealedBlob);
    if (opened === null) return null;
    const dir = path.join(deps.dataRoot, "uitest", "tmp");
    mkdirSync(dir, { recursive: true });
    const p = path.join(dir, `${randomUUID()}.json`);
    writeFileSync(p, opened, "utf8");
    // best-effort：touch 失败不影响重放（面板 lastUsedAt 展示语义）
    await deps.repo
      .touchCredentialUsed(userId, row.credentialId)
      .catch(() => {});
    return {
      path: p,
      cleanup: () =>
        rm(p, { force: true }).then(
          () => {},
          () => {},
        ),
    };
  }
  if (row.storageStateRelPath) {
    return {
      path: path.join(deps.dataRoot, row.storageStateRelPath),
      cleanup: async () => {},
    };
  }
  return null;
}
