// electron/domains/ai/uitest/spec-save.ts
/**
 * spec 导出保存辅助（三期 Task 8，R39 逃生舱）：默认文件名清洗纯函数
 * （不信任渲染层文件名，防目录注入与名实不符——chat media-export
 * sanitizeSaveName 先例）；调用方负责 showSaveDialog 与写盘（本模块
 * 不碰 electron API，vitest 可直测）。
 */
import path from "node:path";

/**
 * 默认文件名清洗：只保留 basename，剔除跨平台非法字符，一律改写为
 * `.spec.ts` 后缀（导出物为 Playwright 测试文件，后缀口径统一）；
 * 空名兜底 case.spec.ts。用户在保存对话框自选的路径不走本清洗
 * （尊重原值，调用方仅在无扩展时补齐后缀）。
 */
export function sanitizeSpecSaveName(defaultName: string): string {
  const raw = path
    .basename((defaultName ?? "").trim())
    // eslint-disable-next-line no-control-regex -- \x00 有意：文件名清 NUL（工具写盘 NUL 泄漏防线）
    .replace(/[\\/:*?"<>|\x00]/g, "");
  // 已带 .spec.ts 后缀先剥（幂等，防重复叠加）
  const stem = raw.replace(/\.spec\.ts$/i, "").replace(/\.[^.]*$/, "");
  return `${stem || "case"}.spec.ts`;
}
