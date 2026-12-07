/**
 * UI 测试浏览器 locale 解析（locale 功能批，单源）：Playwright newContext
 * 缺省固定 en-US（不跟随系统），被测页按 accept-language 分流英文版——
 * 本文件提供「option 键 uitest.locale → newContext locale」的解析层：
 * - 纯函数 resolveUitestLocale：auto/非法/缺失 → 跟随 appLocale（装配层
 *   注入的 Electron app.getLocale()，本文件零 electron 依赖）；具体合法
 *   值原样返回。校验宽松（BCP-47 形：2-3 字母主标 + 任意个「-」字母/数字
 *   子标）——非封闭集合，UI 只列常用枚举；
 * - readUitestLocale 读库包装（option-store getAppOptionMap 注入 db）：
 *   读库异常降级 appLocale——locale 缺失不应阻断开测试浏览器；
 * - host（uitest-browser/recorder-host）不读 option：locale 照
 *   storageStatePath 先例经 opts 由调用方现读现传（option 改动后无需
 *   重启 host）。
 */
import {
  getAppOptionMap,
  type OptionPrismaLike,
} from "../../app-settings/option-store";

/** option 表设置名（type="app"，设置面板「UI 测试浏览器语言」写入口） */
export const UITEST_LOCALE_OPTION = "uitest.locale";

/** 「自动跟随系统」取值（缺省） */
export const UITEST_LOCALE_AUTO = "auto";

/** BCP-47 宽松形：2-3 字母语言主标 + 任意个「-」字母/数字子标（"auto"
 *  四字母主标天然不匹配——显式判 auto 兜底双保险） */
const LOCALE_TAG_PATTERN = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]+)*$/;

/** 合法 BCP-47 宽松校验（导出供设置面板回显过滤同口径） */
export function isUitestLocaleTag(value: string): boolean {
  return LOCALE_TAG_PATTERN.test(value);
}

/** 解析纯函数：auto/非法/缺失 → appLocale；具体合法值原样返回 */
export function resolveUitestLocale(
  raw: string | undefined,
  appLocale: string,
): string {
  if (
    raw !== undefined &&
    raw !== UITEST_LOCALE_AUTO &&
    isUitestLocaleTag(raw)
  ) {
    return raw;
  }
  return appLocale;
}

/** 装配侧读库包装：option 行解析；读库异常降级 appLocale（不阻断开浏览器） */
export async function readUitestLocale(
  db: OptionPrismaLike,
  appLocale: string,
): Promise<string> {
  try {
    const map = await getAppOptionMap(db, [UITEST_LOCALE_OPTION]);
    return resolveUitestLocale(map.get(UITEST_LOCALE_OPTION), appLocale);
  } catch {
    return appLocale;
  }
}
