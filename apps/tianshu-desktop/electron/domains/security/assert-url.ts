/**
 * URL 安检（协议 + SSRF 云 metadata 内网清单）单份提取供 uitest 域消费
 * （2026-11-26 uitest spec §9：uitest_open 与执行核 goto 统一走 assertUrl
 * 同款校验）。实现自 agent/browser-tools.ts 的 assertUrl 同构复制（源头
 * 注明；亦与 agent/web-tools.ts 内嵌实现同语义）——R1 反目标裁定：
 * browser-tools/web-tools 原文件零改动，DRY 让位于双轨零改动约束
 * （sdd 台账 preflight「assert-url 第三份同构」），遗留两份不迁移。
 */
import { isSsrfHost } from "./ssrf-hosts";

/** 校验放行的 url（http/https 且非 SSRF 内网 metadata 主机）；拒绝返回
 *  原因文案，放行返回 null */
export function assertUrl(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "无效 URL";
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return "仅支持 http/https";
  }
  if (isSsrfHost(parsed.hostname)) {
    return "禁止访问云 metadata 内网地址";
  }
  return null;
}
