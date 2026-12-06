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
 *   缺失/他人 → **抛受控错误拒绝匿名照跑**（四期裁定对齐 server 评审
 *   I1，撤销三期 Review Focus 4 匿名降级——凭据不可用属基建故障，匿名
 *   降级会把登录墙步骤跑成 failed，污染回归台账并误触发 heal 链；调用
 *   方 replayCase catch 收口 run=error，save_case 验证重放同语义）；
 * - relPath（一期通道回落）：数据根 join 直读，无临时文件（cleanup
 *   no-op）；文件缺失由 openEphemeral 预检抛受控错误、重放收口 error
 *   ——不静默匿名（口径同 uitest_open，宁可显式失败不吞登录态缺口）；
 * - 两源皆无 → null；
 * - 启动清扫（评审 Important 2）：sweepStaleTempStorageStates 清空
 *   uitest/tmp/*——finally/catch 只覆盖进程内失败窗口，进程崩溃/断电
 *   可致解封明文滞留磁盘（vault at-rest 加密被残留面击穿），应用启动链
 *   在孤儿 run 清扫（R12 markOrphanRunsError）同点调用兜底。
 */
import { randomUUID } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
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

/**
 * sealSecret/openSecret 字段命名单点真相（option-secrets 的
 * namespace.field 先例）。field 参与 crypto-envelope AES-GCM 的 AAD
 * 附加数据——写侧（uitest-tools sealSecret）与读侧（本模块 openSecret）
 * 必须同源常量：两处漂移即 decryptField 因 AAD 不匹配返回 null → 全部
 * vault 用例重放收口 error「密钥不匹配，凭据需重录」（显式失败非静默
 * 匿名——四期 I1 对齐后的暴露形态）。两调用侧的测试各自钉住实参等于
 * 本常量（uitest-tools.test 首存新铸例 / uitest-ipc.test credentialId 命中例）。
 */
export const CREDENTIAL_FIELD = "uitest.credential";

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
    // 凭据缺失/他人：数据异常态（用例声称绑定但取不到行）——与解封失败
    // 同面拒绝匿名照跑（server I1 三类分诊中的「凭据不存在或已删除」）
    if (!cred) {
      throw new Error(
        `uitest 凭据不可用（凭据不存在或已删除，credentialId=${row.credentialId}）`,
      );
    }
    const opened = await openSecret(CREDENTIAL_FIELD, cred.sealedBlob);
    // 解封失败：换钥/密文损坏（AAD 漂移同此面）——server I1「密钥不匹配，
    // 凭据需重录」同款文案，不落原因原文（不回显密文片段）
    if (opened === null) {
      throw new Error("uitest 凭据不可用（密钥不匹配，凭据需重录）");
    }
    const dir = tempDirOf(deps.dataRoot);
    await mkdir(dir, { recursive: true });
    const p = path.join(dir, `${randomUUID()}.json`);
    await writeFile(p, opened, "utf8");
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

/** 登录态临时文件目录（数据分组根下 uitest/tmp，写入与清扫共用单点） */
function tempDirOf(dataRoot: string): string {
  return path.join(dataRoot, "uitest", "tmp");
}

/**
 * 启动清扫（评审 Important 2）：全量清空 uitest/tmp/*。进程崩溃/断电
 * 残留的解封明文（finally/catch 只覆盖进程内窗口）由应用启动链回收
 * （Application.ts 孤儿 run 清扫 R12 同点 fire-and-forget）。目录不存在
 * （从未写过临时文件）静默 0；单个条目删除失败不中断（rm force 幂等，
 * 下轮启动再清）；返回删除条目数。
 */
export async function sweepStaleTempStorageStates(
  dataRoot: string,
): Promise<number> {
  const dir = tempDirOf(dataRoot);
  let entries: string[];
  try {
    entries = await readdir(dir);
  } catch {
    return 0;
  }
  // 整目录移除（含子目录残留与空目录本身）：临时文件只该在此处存在，
  // 目录不留残余；移除失败记 0（下轮启动再清）
  const ok = await rm(dir, { force: true, recursive: true }).then(
    () => true,
    () => false,
  );
  return ok ? entries.length : 0;
}
