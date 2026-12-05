// 打包态快照不匹配阻断决策（AR-T2 S3，spec 2026-12-05-audit-remediation
// §2 / Ruling 2）：snapshot-guard 识别出「版本倒挂 / 同版本快照已变 /
// option 不可读」后，打包态从「记日志带伤启动」升级为阻断——启动期一次
// 说清，优于运行期随机 no such column 散落（v0.1.1 事故形态）。开发态
// （allowReset=true）由调用侧先行 drop 重建，不进本模块；纯格式化与决策
// 无副作用，dialog 弹窗由 Application 薄接线（Electron 依赖不进本模块，
// 保障 vitest 直测）。
import type { ResetReason } from "./snapshot-guard";

export interface SchemaMismatchDialog {
  block: boolean;
  title: string;
  message: string;
}

/** reason → 用户向解释（zh——主进程弹窗不经 i18n 渲染层，桌面端主进程
 *  既有先例为中文直书日志/错误面） */
const REASON_TEXT: Record<ResetReason, string> = {
  inversion:
    "检测到数据库版本高于当前应用（可能安装了旧版本应用后启动了新版本数据目录）。",
  snapshotMismatch:
    "应用与数据库结构不一致（数据库由不同版本的应用创建，且缺少本版本所需的结构）。",
  unreadableOption: "数据库元数据不可读（配置表结构过旧或损坏）。",
};

const GUIDANCE =
  "继续运行可能出现数据读写异常。建议：先备份 ~/.tianshu 数据目录，再重装与本数据匹配的应用版本；或联系支持协助恢复。";

/** 打包态且 reason 在场 → 阻断弹窗文案；开发态 / 无 reason → null（原行为） */
export function describeSchemaMismatch(
  reason: ResetReason | null,
  packaged: boolean,
): SchemaMismatchDialog | null {
  if (!packaged || !reason) return null;
  return {
    block: true,
    title: "数据库结构异常，无法继续",
    message: `${REASON_TEXT[reason]}${GUIDANCE}`,
  };
}
