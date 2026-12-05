/**
 * AR-T2 S3（spec 2026-12-05-audit-remediation §2 / Ruling 2）：打包态快照
 * 不匹配阻断决策——纯格式化函数直测（Electron dialog 接线在 Application
 * 薄层，不进本面）。四形态：打包×三 reason 全阻断带用户向文案；开发态
 * 与无 reason 返回 null（原行为不变）。
 */
import { describe, expect, it } from "vitest";
import { describeSchemaMismatch } from "../../electron/infrastructure/version/schema-mismatch";

describe("describeSchemaMismatch（AR-T2 S3 打包态阻断）", () => {
  it("打包态 × 三 reason：全阻断，标题一致、message 含 reason 解释与指引", () => {
    for (const reason of [
      "inversion",
      "snapshotMismatch",
      "unreadableOption",
    ] as const) {
      const result = describeSchemaMismatch(reason, true);
      expect(result).not.toBeNull();
      expect(result!.block).toBe(true);
      expect(result!.title).toBe("数据库结构异常，无法继续");
      // message = reason 专属解释 + 统一指引（备份/重装/联系支持）
      expect(result!.message).toContain("。");
      expect(result!.message).toContain("~/.tianshu");
    }
  });

  it("三 reason 的 message 互不相同（解释面可区分）", () => {
    const messages = (
      ["inversion", "snapshotMismatch", "unreadableOption"] as const
    ).map((r) => describeSchemaMismatch(r, true)!.message.split("。")[0]);
    expect(new Set(messages).size).toBe(3);
  });

  it("开发态（packaged=false）：null——drop 重建路径不受影响", () => {
    for (const reason of [
      "inversion",
      "snapshotMismatch",
      "unreadableOption",
    ] as const) {
      expect(describeSchemaMismatch(reason, false)).toBeNull();
    }
  });

  it("无 reason：null（正常启动路径零打扰）", () => {
    expect(describeSchemaMismatch(null, true)).toBeNull();
    expect(describeSchemaMismatch(null, false)).toBeNull();
  });
});
