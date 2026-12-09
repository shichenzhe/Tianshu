/**
 * 常规组：界面语言 + 字体大小 + UI 测试浏览器语言 + UI 测试批并发
 * - 语言：下拉切换，调 i18n.changeLanguage（持久化由 i18n 初始化的
 *   languageChanged 监听写 localStorage tianshu-locale）
 * - 字体：三档滑条（小/默认/大），html fontSize 14/16/18 即时生效并
 *   持久化到 localStorage tianshu-font-scale
 * - UI 测试浏览器语言（locale 功能批）：option 表 uitest.locale 下拉
 *   （自动跟随系统缺省 + 常用枚举，非封闭集合），保存即写 option——
 *   主进程每次 newContext 现读即生效（重启不要求）
 * - UI 测试批并发（工程版批 6 EN14）：option 表 uitestBatchConcurrency
 *   四档下拉（1-4，缺省 2），值持久化 JSON number 文本——主进程
 *   executeUitestTask 下次批现读生效
 * （Webhook 端口曾置于此，现归「对外服务」页——与本机被控面同类）
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  applyFontScale,
  FONT_SCALES,
  readFontScale,
  type FontScale,
} from "../model/font-scale";
import { SettingsApi } from "../api/settings.api";
import { toOptionMap } from "../model/app-options";
import { useSaveOrRevert } from "../model/use-save-or-revert";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** 可选语言（code 与 i18n 资源一致） */
const LANGUAGES = [
  { code: "zh-CN", labelKey: "settings:general.zhCN" },
  { code: "en-US", labelKey: "settings:general.enUS" },
];

/** 字体档位滑条刻度文案 key */
const FONT_SCALE_LABEL_KEYS: Record<FontScale, string> = {
  small: "settings:general.fontSmall",
  default: "settings:general.fontDefault",
  large: "settings:general.fontLarge",
};

/** UI 测试浏览器语言 option 键（与主进程 uitest-locale.ts 同名字面量——
 * 契约内联不跨层 import electron 文件，RunRetentionSetting 先例） */
const UITEST_LOCALE_KEY = "uitest.locale";

/** 下拉选项：自动跟随系统（缺省）+ 常用枚举（非封闭集合——手写的合法
 * BCP-47 tag 主进程照常透传，UI 只列常用） */
const UITEST_LOCALE_OPTIONS = [
  { value: "auto", labelKey: "settings:general.uitestLocaleAuto" },
  { value: "zh-CN", labelKey: "settings:general.zhCN" },
  { value: "en-US", labelKey: "settings:general.enUS" },
  { value: "ja-JP", labelKey: "settings:general.jaJP" },
] as const;

const UITEST_LOCALE_VALUES: ReadonlySet<string> = new Set(
  UITEST_LOCALE_OPTIONS.map((option) => option.value),
);

/** UI 测试批并发 option 键（与主进程 automation-runner executeUitestTask
 *  现读同名字面量——契约内联不跨层 import electron 文件，uitest.locale
 *  先例；value 为 JSON number 文本） */
const UITEST_BATCH_CONCURRENCY_KEY = "uitestBatchConcurrency";

/** 并发四档（工程版批 6 EN14，与主进程读侧 clamp 1..4 同域）；缺省 2 */
const UITEST_BATCH_CONCURRENCY_OPTIONS = [1, 2, 3, 4] as const;
const UITEST_BATCH_CONCURRENCY_DEFAULT = 2;

const UITEST_BATCH_CONCURRENCY_VALUES: ReadonlySet<number> = new Set(
  UITEST_BATCH_CONCURRENCY_OPTIONS,
);

/** option 原文（JSON number 文本）→ 档位：缺席/畸形/超域回缺省 2（主进程
 *  读侧 clamp 同口径——展示面不出现垃圾值，option 无行时显示缺省，写入
 *  才建行 settings:set upsert 语义） */
function parseBatchConcurrency(raw: string | undefined): number {
  if (raw === undefined) {
    return UITEST_BATCH_CONCURRENCY_DEFAULT;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "number" &&
      UITEST_BATCH_CONCURRENCY_VALUES.has(parsed)
      ? parsed
      : UITEST_BATCH_CONCURRENCY_DEFAULT;
  } catch {
    return UITEST_BATCH_CONCURRENCY_DEFAULT;
  }
}

export default function GeneralGroup() {
  const { t, i18n } = useTranslation(["settings"]);
  const [fontScale, setFontScale] = useState<FontScale>(readFontScale());
  const [uitestLocale, setUitestLocale] = useState<string>("auto");
  const [batchConcurrency, setBatchConcurrency] = useState<number>(
    UITEST_BATCH_CONCURRENCY_DEFAULT,
  );
  const saveOrRevert = useSaveOrRevert();

  const currentLanguage =
    LANGUAGES.find((lang) => lang.code === i18n.language) ?? LANGUAGES[0];

  // 初始载入：UI 测试浏览器语言 + 批并发 option 键值（缺失/列表外值 →
  // 缺省展示，存储不动；读失败静默保持缺省——主进程读侧同款降级口径）
  useEffect(() => {
    let active = true;
    SettingsApi.getAll()
      .then((items) => {
        if (!active) return;
        const options = toOptionMap(items);
        const raw = options[UITEST_LOCALE_KEY];
        setUitestLocale(
          raw !== undefined && UITEST_LOCALE_VALUES.has(raw) ? raw : "auto",
        );
        setBatchConcurrency(
          parseBatchConcurrency(options[UITEST_BATCH_CONCURRENCY_KEY]),
        );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const changeLanguage = (langCode: string) => {
    i18n.changeLanguage(langCode);
  };

  /** 切换即写 option（主进程下次 newContext 现读即生效）；失败回滚展示 */
  const changeUitestLocale = (next: string) => {
    if (next === uitestLocale) return;
    const previous = uitestLocale;
    setUitestLocale(next);
    saveOrRevert(SettingsApi.set(UITEST_LOCALE_KEY, next), () =>
      setUitestLocale(previous),
    );
  };

  /** 切换即写 option（值 JSON number 文本——主进程 executeUitestTask
   *  下次批现读生效）；失败回滚展示 */
  const changeBatchConcurrency = (next: number) => {
    if (next === batchConcurrency) return;
    const previous = batchConcurrency;
    setBatchConcurrency(next);
    saveOrRevert(
      SettingsApi.set(UITEST_BATCH_CONCURRENCY_KEY, JSON.stringify(next)),
      () => setBatchConcurrency(previous),
    );
  };

  const changeFontScale = (scale: FontScale) => {
    setFontScale(scale);
    applyFontScale(scale);
  };

  const changeFontScaleIndex = (index: number) => {
    changeFontScale(FONT_SCALES[index]);
  };

  const currentUitestLocaleOption =
    UITEST_LOCALE_OPTIONS.find((option) => option.value === uitestLocale) ??
    UITEST_LOCALE_OPTIONS[0];

  return (
    <>
      {/* 界面语言 */}
      <div className="flex items-center justify-between gap-4">
        <Label className="text-sm font-normal">
          {t("settings:general.language")}
        </Label>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="outline"
              className="w-40 justify-between font-normal hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
            >
              {t(currentLanguage.labelKey)}
              <ChevronDown className="h-4 w-4 opacity-60" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="w-40 border border-border/50 rounded-lg shadow-lg"
          >
            {LANGUAGES.map((lang) => (
              <DropdownMenuItem
                key={lang.code}
                onClick={() => changeLanguage(lang.code)}
                className="cursor-pointer"
              >
                {t(lang.labelKey)}
                {lang.code === currentLanguage.code && (
                  <Check className="ml-auto h-4 w-4 text-primary" />
                )}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* UI 测试浏览器语言（uitest 重放/录制浏览器 newContext locale） */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-4">
          <Label className="text-sm font-normal">
            {t("settings:general.uitestLocale")}
          </Label>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                className="w-40 justify-between font-normal hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
              >
                {t(currentUitestLocaleOption.labelKey)}
                <ChevronDown className="h-4 w-4 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-40 border border-border/50 rounded-lg shadow-lg"
            >
              {UITEST_LOCALE_OPTIONS.map((option) => (
                <DropdownMenuItem
                  key={option.value}
                  onClick={() => changeUitestLocale(option.value)}
                  className="cursor-pointer"
                >
                  {t(option.labelKey)}
                  {option.value === uitestLocale && (
                    <Check className="ml-auto h-4 w-4 text-primary" />
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("settings:general.uitestLocaleHint")}
        </p>
      </div>

      {/* UI 测试批并发（工程版批 6 EN14：定时回归批工作池并发，下次批
          现读生效；缺省 2——option 无行时显示缺省，写入才建行） */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-4">
          <Label className="text-sm font-normal">
            {t("settings:general.uitestBatchConcurrency")}
          </Label>
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                className="w-40 justify-between font-normal hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
              >
                {batchConcurrency}
                <ChevronDown className="h-4 w-4 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-40 border border-border/50 rounded-lg shadow-lg"
            >
              {UITEST_BATCH_CONCURRENCY_OPTIONS.map((value) => (
                <DropdownMenuItem
                  key={value}
                  onClick={() => changeBatchConcurrency(value)}
                  className="cursor-pointer"
                >
                  {value}
                  {value === batchConcurrency && (
                    <Check className="ml-auto h-4 w-4 text-primary" />
                  )}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("settings:general.uitestBatchConcurrencyHint")}
        </p>
      </div>

      {/* 字体大小（三档滑条） */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-4">
          <Label className="text-sm font-normal">
            {t("settings:general.fontSize")}
          </Label>
          <span className="text-sm text-muted-foreground">
            {t(FONT_SCALE_LABEL_KEYS[fontScale])}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={FONT_SCALES.length - 1}
          step={1}
          value={FONT_SCALES.indexOf(fontScale)}
          onChange={(e) => changeFontScaleIndex(Number(e.target.value))}
          aria-label={t("settings:general.fontSize")}
          className="w-56 accent-primary cursor-pointer"
        />
        <div className="flex w-56 justify-between">
          {FONT_SCALES.map((scale) => (
            <button
              key={scale}
              type="button"
              onClick={() => changeFontScale(scale)}
              className={cn(
                "text-xs cursor-pointer hover:text-primary",
                scale === fontScale
                  ? "text-primary font-medium"
                  : "text-muted-foreground",
              )}
            >
              {t(FONT_SCALE_LABEL_KEYS[scale])}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
