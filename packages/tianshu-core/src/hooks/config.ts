/**
 * 生命周期 hook 配置：解析 / 校验 / 合并 / 指纹 / matcher / 变量展开（HK 批，
 * spec 2026-12-19 §5.2）。纯函数（禁 import electron / fs）——宿主负责读文件
 * 与缓存（桌面 hook-config-loader），这里只认文本。逐文件收集错误：有错的
 * 文件整体不生效，其余文件照常。
 */
import { createHash } from "node:crypto";
import type { HookOutcome, HookScope } from "../session-transcript/records";
import {
  hookEventMeta,
  type HookEventMeta,
  type HookEventName,
} from "./events";

export type { HookOutcome, HookScope };

export type HookType = "command" | "http";

/** 作用域优先序：同指纹先见者胜，决议合并按此序 */
export const HOOK_SCOPE_ORDER: readonly HookScope[] = [
  "user",
  "workspace",
  "workspaceLocal",
];

export const HOOK_TIMEOUT_DEFAULT_SEC = 60;
export const HOOK_TIMEOUT_MIN_SEC = 1;
export const HOOK_TIMEOUT_MAX_SEC = 600;
/** 命令 / URL / header 值里可展开的变量（其余 `${…}` 原样留给 shell） */
export const HOOK_VARIABLE = "TIANSHU_PROJECT_DIR";
/** 描述缺省时命令 / URL 预览的截断长度 */
export const HOOK_LABEL_MAX_CHARS = 60;

/** 错误码：渲染层经 `settings:hooks.errors.<code>` 映射文案 */
export type HookConfigErrorCode =
  | "invalidJson"
  | "rootNotObject"
  | "hooksNotObject"
  | "unknownEvent"
  | "eventNotArray"
  | "groupNotObject"
  | "groupHooksMissing"
  | "hookNotObject"
  | "unknownType"
  | "commandMissing"
  | "urlInvalid"
  | "headersInvalid"
  | "matcherInvalid"
  | "timeoutOutOfRange"
  | "asyncInvalid"
  // 以下两条只由宿主产出：读文件失败（loader）/ matcher 写在了非 matcher 事件上（警告）
  | "readFailed"
  | "matcherIgnored";

export interface HookConfigIssue {
  /** 配置内定位：`hooks.Stop[0].hooks[1].timeout`；文件级为空串 */
  path: string;
  code: HookConfigErrorCode;
  detail?: string;
}

export interface HookDefinition {
  event: HookEventName;
  /** 归一后的 matcher：非 matcher 事件恒 null */
  matcher: string | null;
  type: HookType;
  /** 变量展开后的命令 / URL——执行与指纹用 */
  target: string;
  /** 配置原文（未展开）——展示与审阅对照用 */
  rawTarget: string;
  /** http 专用（值已展开）；command 恒 null */
  headers: Record<string, string> | null;
  timeoutMs: number;
  async: boolean;
  description: string | null;
  scope: HookScope;
  configPath: string;
  /** 解析时的工作目录（变量展开与指纹的基准；执行时的 cwd） */
  cwd: string;
  /** 审阅对照锚：事件 + matcher + 组序 + 条目序（与内容无关） */
  slot: string;
  fingerprint: string;
}

export interface ParsedHookFile {
  scope: HookScope;
  path: string;
  /** missing = 文件不存在；error = 解析 / 校验失败（整体不生效） */
  state: "missing" | "ok" | "error";
  hooks: HookDefinition[];
  errors: HookConfigIssue[];
  warnings: HookConfigIssue[];
}

export interface ParseHookFileInput {
  scope: HookScope;
  path: string;
  /** null = 文件不存在 */
  text: string | null;
  /** 工作空间绑定目录（未绑定为数据根分组目录）——变量展开与指纹用 */
  cwd: string;
}

type PlainObject = Record<string, unknown>;

interface ParseContext {
  cwd: string;
  scope: HookScope;
  filePath: string;
  errors: HookConfigIssue[];
  warnings: HookConfigIssue[];
}

interface GroupContext {
  meta: HookEventMeta;
  path: string;
  index: number;
}

interface EntryContext extends GroupContext {
  matcher: string | null;
  hookIndex: number;
  /** 组级 description（spec §5.2：审阅列表的人读名）——条目未自带时兜底 */
  groupDescription: string | null;
}

function isPlainObject(value: unknown): value is PlainObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseHookConfigFile(input: ParseHookFileInput): ParsedHookFile {
  const base: ParsedHookFile = {
    scope: input.scope,
    path: input.path,
    state: "missing",
    hooks: [],
    errors: [],
    warnings: [],
  };
  if (input.text === null) {
    return base;
  }
  const ctx: ParseContext = {
    cwd: input.cwd,
    scope: input.scope,
    filePath: input.path,
    errors: [],
    warnings: [],
  };
  const hooks = parseRoot(input.text, ctx);
  if (ctx.errors.length > 0) {
    return {
      ...base,
      state: "error",
      errors: ctx.errors,
      warnings: ctx.warnings,
    };
  }
  return { ...base, state: "ok", hooks, warnings: ctx.warnings };
}

function parseRoot(text: string, ctx: ParseContext): HookDefinition[] {
  let root: unknown;
  try {
    root = JSON.parse(text);
  } catch (error) {
    ctx.errors.push({
      path: "",
      code: "invalidJson",
      detail: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
  if (!isPlainObject(root)) {
    ctx.errors.push({ path: "", code: "rootNotObject" });
    return [];
  }
  const hooks = root.hooks;
  if (hooks === undefined) {
    return [];
  }
  if (!isPlainObject(hooks)) {
    ctx.errors.push({ path: "hooks", code: "hooksNotObject" });
    return [];
  }
  return Object.entries(hooks).flatMap(([key, groups]) =>
    parseEvent(key, groups, ctx),
  );
}

function parseEvent(
  key: string,
  groups: unknown,
  ctx: ParseContext,
): HookDefinition[] {
  const meta = hookEventMeta(key);
  if (!meta) {
    ctx.errors.push({
      path: `hooks.${key}`,
      code: "unknownEvent",
      detail: key,
    });
    return [];
  }
  if (!Array.isArray(groups)) {
    ctx.errors.push({ path: `hooks.${key}`, code: "eventNotArray" });
    return [];
  }
  return groups.flatMap((group, index) =>
    parseGroup(group, { meta, path: `hooks.${key}[${index}]`, index }, ctx),
  );
}

function parseGroup(
  group: unknown,
  groupCtx: GroupContext,
  ctx: ParseContext,
): HookDefinition[] {
  if (!isPlainObject(group)) {
    ctx.errors.push({ path: groupCtx.path, code: "groupNotObject" });
    return [];
  }
  const matcher = resolveMatcher(group.matcher, groupCtx, ctx);
  const groupDescription = isNonBlankString(group.description)
    ? group.description.trim()
    : null;
  const entries = group.hooks;
  if (!Array.isArray(entries) || entries.length === 0) {
    ctx.errors.push({
      path: `${groupCtx.path}.hooks`,
      code: "groupHooksMissing",
    });
    return [];
  }
  return entries
    .map((entry, hookIndex) =>
      parseHookEntry(
        entry,
        { ...groupCtx, matcher, hookIndex, groupDescription },
        ctx,
      ),
    )
    .filter((def): def is HookDefinition => def !== null);
}

function resolveMatcher(
  raw: unknown,
  groupCtx: GroupContext,
  ctx: ParseContext,
): string | null {
  const path = `${groupCtx.path}.matcher`;
  if (raw === undefined || raw === null) {
    return null;
  }
  if (typeof raw !== "string") {
    ctx.errors.push({ path, code: "matcherInvalid", detail: "not a string" });
    return null;
  }
  if (!groupCtx.meta.matcher) {
    ctx.warnings.push({
      path,
      code: "matcherIgnored",
      detail: groupCtx.meta.name,
    });
    return null;
  }
  if (!isRegExp(raw)) {
    ctx.errors.push({ path, code: "matcherInvalid", detail: raw });
    return null;
  }
  return raw;
}

function isRegExp(pattern: string): boolean {
  try {
    void new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

function parseHookEntry(
  entry: unknown,
  entryCtx: EntryContext,
  ctx: ParseContext,
): HookDefinition | null {
  const path = `${entryCtx.path}.hooks[${entryCtx.hookIndex}]`;
  if (!isPlainObject(entry)) {
    ctx.errors.push({ path, code: "hookNotObject" });
    return null;
  }
  const issue = validateEntry(entry, path);
  if (issue) {
    ctx.errors.push(issue);
    return null;
  }
  return toDefinition(entry, entryCtx, ctx);
}

function validateEntry(
  entry: PlainObject,
  path: string,
): HookConfigIssue | null {
  if (entry.type !== "command" && entry.type !== "http") {
    return {
      path: `${path}.type`,
      code: "unknownType",
      detail: String(entry.type),
    };
  }
  if (entry.type === "command" && !isNonBlankString(entry.command)) {
    return { path: `${path}.command`, code: "commandMissing" };
  }
  if (entry.type === "http" && !isHttpUrl(entry.url)) {
    return {
      path: `${path}.url`,
      code: "urlInvalid",
      detail: String(entry.url),
    };
  }
  if (
    entry.type === "http" &&
    entry.headers !== undefined &&
    !isStringRecord(entry.headers)
  ) {
    return { path: `${path}.headers`, code: "headersInvalid" };
  }
  if (entry.timeout !== undefined && !isTimeoutSec(entry.timeout)) {
    return {
      path: `${path}.timeout`,
      code: "timeoutOutOfRange",
      detail: String(entry.timeout),
    };
  }
  if (entry.async !== undefined && typeof entry.async !== "boolean") {
    return {
      path: `${path}.async`,
      code: "asyncInvalid",
      detail: String(entry.async),
    };
  }
  return null;
}

function isNonBlankString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    isPlainObject(value) &&
    Object.values(value).every((item) => typeof item === "string")
  );
}

function isHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") {
    return false;
  }
  try {
    const { protocol } = new URL(value);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

function isTimeoutSec(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= HOOK_TIMEOUT_MIN_SEC &&
    value <= HOOK_TIMEOUT_MAX_SEC
  );
}

function toDefinition(
  entry: PlainObject,
  entryCtx: EntryContext,
  ctx: ParseContext,
): HookDefinition {
  const type = entry.type as HookType;
  const rawTarget = (type === "command" ? entry.command : entry.url) as string;
  const timeoutMs =
    (typeof entry.timeout === "number"
      ? entry.timeout
      : HOOK_TIMEOUT_DEFAULT_SEC) * 1000;
  const async = entry.async === true;
  const headers =
    type === "http" && entry.headers !== undefined
      ? expandHeaders(entry.headers as Record<string, string>, ctx.cwd)
      : null;
  const slot = [
    entryCtx.meta.name,
    entryCtx.matcher ?? "",
    entryCtx.index,
    entryCtx.hookIndex,
  ].join("\u0000");
  return {
    event: entryCtx.meta.name,
    matcher: entryCtx.matcher,
    type,
    target: expandHookVariables(rawTarget, ctx.cwd),
    rawTarget,
    headers,
    timeoutMs,
    async,
    description: isNonBlankString(entry.description)
      ? entry.description.trim()
      : entryCtx.groupDescription,
    scope: ctx.scope,
    configPath: ctx.filePath,
    cwd: ctx.cwd,
    slot,
    fingerprint: hookFingerprint({
      event: entryCtx.meta.name,
      matcher: entryCtx.matcher,
      type,
      target: expandHookVariables(rawTarget, ctx.cwd),
      timeoutMs,
      async,
      cwd: ctx.cwd,
    }),
  };
}

function expandHeaders(
  headers: Record<string, string>,
  cwd: string,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [
      key,
      expandHookVariables(value, cwd),
    ]),
  );
}

// ---------- 指纹 / 变量 / matcher ----------

export interface HookFingerprintInput {
  event: HookEventName;
  matcher: string | null;
  type: HookType;
  /** 变量展开后的命令 / URL */
  target: string;
  timeoutMs: number;
  async: boolean;
  /** 运行目录：同一命令换目录 = 另一份代码（裁定 R1） */
  cwd: string;
}

/** 审阅去重键（裁定 R1）：只含执行相关字段——改 description 不触发重新审阅；
 *  含展开后的 target 与 cwd——克隆仓库携带同名配置借不到别处的批准 */
export function hookFingerprint(input: HookFingerprintInput): string {
  const key = JSON.stringify([
    input.event,
    input.matcher,
    input.type,
    input.target,
    input.timeoutMs / 1000,
    input.async,
    input.cwd,
  ]);
  return createHash("sha256").update(key).digest("hex");
}

export function expandHookVariables(text: string, cwd: string): string {
  return text.split(`\${${HOOK_VARIABLE}}`).join(cwd);
}

/** matcher 整串匹配、大小写不敏感（规范工具名迁移友好）；空 / `*` 全匹配 */
export function matchesTool(matcher: string, toolName: string): boolean {
  const pattern = matcher.trim();
  return pattern === "" || pattern === "*"
    ? true
    : new RegExp(`^(?:${pattern})$`, "i").test(toolName);
}

// ---------- 合并 / 挑选 / 标签 ----------

/** 多文件并集：按传入序（HOOK_SCOPE_ORDER），同指纹先见者胜；非 ok 文件跳过 */
export function mergeHookConfigs(
  files: readonly ParsedHookFile[],
): HookDefinition[] {
  const seen = new Set<string>();
  const merged: HookDefinition[] = [];
  for (const file of files) {
    if (file.state !== "ok") {
      continue;
    }
    for (const def of file.hooks) {
      if (seen.has(def.fingerprint)) {
        continue;
      }
      seen.add(def.fingerprint);
      merged.push(def);
    }
  }
  return merged;
}

/** 按事件挑选；matcher 事件再按工具名过滤（缺工具名则不命中） */
export function selectHooksForEvent(
  defs: readonly HookDefinition[],
  event: HookEventName,
  toolName?: string,
): HookDefinition[] {
  return defs.filter((def) => {
    if (def.event !== event || def.matcher === null) {
      return def.event === event;
    }
    return toolName !== undefined && matchesTool(def.matcher, toolName);
  });
}

/** 人读标签：描述优先，否则命令 / URL 压成单行截 HOOK_LABEL_MAX_CHARS */
export function hookLabel(
  def: Pick<HookDefinition, "description" | "rawTarget">,
): string {
  if (def.description) {
    return def.description;
  }
  const flat = def.rawTarget.replace(/\s+/g, " ").trim();
  return flat.length > HOOK_LABEL_MAX_CHARS
    ? `${flat.slice(0, HOOK_LABEL_MAX_CHARS)}…`
    : flat;
}
