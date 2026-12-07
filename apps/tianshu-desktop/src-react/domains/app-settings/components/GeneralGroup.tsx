/**
 * 常规组：界面语言 + 字体大小 + UI 测试浏览器语言
 * - 语言：下拉切换，调 i18n.changeLanguage（持久化由 i18n 初始化的
 *   languageChanged 监听写 localStorage tianshu-locale）
 * - 字体：三档滑条（小/默认/大），html fontSize 14/16/18 即时生效并
 *   持久化到 localStorage tianshu-font-scale
 * - UI 测试浏览器语言（locale 功能批）：option 表 uitest.locale 下拉
 *   （自动跟随系统缺省 + 常用枚举，非封闭集合），保存即写 option——
 *   主进程每次 newContext 现读即生效（重启不要求）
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

export default function GeneralGroup() {
  const { t, i18n } = useTranslation(["settings"]);
  const [fontScale, setFontScale] = useState<FontScale>(readFontScale());
  const [uitestLocale, setUitestLocale] = useState<string>("auto");
  const saveOrRevert = useSaveOrRevert();

  const currentLanguage =
    LANGUAGES.find((lang) => lang.code === i18n.language) ?? LANGUAGES[0];

  // 初始载入：UI 测试浏览器语言 option 键值（缺失/列表外值 → auto 展示，
  // 存储不动；读失败静默保持缺省——主进程读侧同款降级口径）
  useEffect(() => {
    let active = true;
    SettingsApi.getAll()
      .then((items) => {
        if (!active) return;
        const raw = toOptionMap(items)[UITEST_LOCALE_KEY];
        setUitestLocale(
          raw !== undefined && UITEST_LOCALE_VALUES.has(raw) ? raw : "auto",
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
