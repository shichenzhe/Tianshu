/**
 * uitest 批 Task 3（2026-11-26）：Playwright ariaSnapshot 文本解析与
 * 语义定位链折算（spec R4）——快照元素（ref/role/name）折算为可持久化
 * 定位链，供 T8 save_case 轨迹折算消费；持久化禁存快照 ref/idx（跨快照
 * 不稳），本模块仅把 ref 用作元素身份，折算产物零 ref/idx。
 * - 解析按逐行正则（非全量 YAML parser）：ariaSnapshot 行格式
 *   `[缩进]- role ["name"] [attr=value]…[ref=eN]…[:]`——缩进子级同为元素
 *   行；name 为引号包裹的 JSON 风格转义文本（\" \\ \n）；ref 之外的
 *   属性（level/checked/href 等）可任意混布；行尾冒号（有子级）不参与匹配；
 * - 无 ref 行（`- text:` / `- /url:` 等非元素行、无 refs 模式快照）跳过：
 *   AriaElement.ref 必填，ref 即快照元素身份；
 * - iframe 子树标注（PA 批 1 修复轮 1）：role 为 iframe/frame 的元素行
 *   开启子树，其后缩进更深的元素行标 `inFrame: true`——判据是快照缩进
 *   结构，不是 ref 前缀（主 frame 整页导航后 ref 同样带 f 前缀）；iframe
 *   行自身不标（它属于父文档），嵌套 iframe 一并标注；不在 iframe 内的
 *   元素不带该键（既有严格形状用例依赖）；
 * - 折算三分支：role+name → role hint 带 name；仅 name（role 空串）→
 *   text hint；仅 role → 仅交互控件角色折裸 role hint，其余无名非交互
 *   元素返回空链（PA 批1：引导 locators 直供；裸 role 可能多匹配，重放
 *   locator strict 失败走自愈）。
 */
import type { LocatorChain } from "./schema";

/** ariaSnapshot 快照元素（ref 即元素身份，定位链折算输入面） */
export interface AriaElement {
  ref: string;
  role: string;
  name?: string;
  /** PA 批 1 修复轮 1：位于 iframe 子树内——判据是快照缩进结构（role
   *  为 iframe/frame 的行之后、缩进更深的行），不是 ref 前缀（主 frame
   *  整页导航后 ref 同样带 f 前缀）；不在 iframe 内的元素不带该键（既有
   *  toStrictEqual 严格形状用例依赖） */
  inFrame?: true;
}

// 逐行元素行：role 为引号名前第一个非空白 token；name 为引号包裹文本
// （转义序列 \" \\ 均可跨越）；其余属性段整体留给 ref 正则检索
const ARIA_LINE_RE = /^\s*-\s+(\S+)(?:\s+"((?:\\.|[^"\\])*)")?(.*)$/;
// ref 属性（属性段内任意位置：`[level=1] [ref=e12]` / `[ref=e5] [href=…]`）
const REF_ATTR_RE = /\[ref=([^\]]+)\]/;

// iframe/frame 行角色（PA 批 1 修复轮 1）：快照里开启 iframe 子树的行
const FRAME_ROLES: ReadonlySet<string> = new Set(["iframe", "frame"]);

/** name 文本还原：playwright 以 JSON.stringify 风格转义，JSON.parse 逆解；非法转义回退原文 */
function unescapeName(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string;
  } catch {
    return raw;
  }
}

/**
 * 元素行进出 iframe 子树的栈更新：弹出缩进不小于当前行的未闭合 iframe，
 * 此时栈非空即当前行位于 iframe 之内（iframe 行自身不算——它属于父文档）；
 * 随后 frame 角色的行把自己的缩进压栈。角色比对前剥掉行尾冒号：
 * `- iframe:`（无 name、无属性、有子级）的 role token 是 `iframe:`，不剥
 * 则匹配不上、子树漏标——剥冒号只用于 FRAME_ROLES 判定，元素自身的 role
 * 字段保持原样。
 */
function enterFrameScope(
  frameIndents: number[],
  indent: number,
  role: string,
): boolean {
  while (
    frameIndents.length > 0 &&
    frameIndents[frameIndents.length - 1] >= indent
  ) {
    frameIndents.pop();
  }
  const inFrame = frameIndents.length > 0;
  if (FRAME_ROLES.has(role.replace(/:$/, ""))) frameIndents.push(indent);
  return inFrame;
}

/** 元素构造：name 仅在行带引号名时成键；不在 iframe 内的元素不带
 *  inFrame 键（形状不变——toStrictEqual 用例依赖） */
function toAriaElement(
  ref: string,
  match: RegExpExecArray,
  inFrame: boolean,
): AriaElement {
  const el: AriaElement = { ref, role: match[1] };
  const nameRaw: string | undefined = match[2];
  if (nameRaw !== undefined) el.name = unescapeName(nameRaw);
  if (inFrame) el.inFrame = true;
  return el;
}

/**
 * ariaSnapshot 文本 → 快照元素数组：逐行正则抽取 ref/role/name，
 * 无 ref 行跳过（ref 是快照元素身份，无 ref 即无从折算）；iframe 子树
 * 内的元素标 `inFrame: true`（缩进栈判定，见 enterFrameScope）。
 */
export function parseAriaSnapshot(text: string): AriaElement[] {
  const elements: AriaElement[] = [];
  /** 未闭合 iframe 行的缩进栈（PA 批 1 修复轮 1）：栈非空即当前行位于
   *  iframe 子树内 */
  const frameIndents: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = ARIA_LINE_RE.exec(line);
    if (!match) continue;
    // 进出栈先于 ref 判定：- /url: 等无 ref 行也参与 iframe 子树闭合
    const inFrame = enterFrameScope(
      frameIndents,
      line.length - line.trimStart().length,
      match[1],
    );
    const attrSegment: string | undefined = match[3];
    const ref = attrSegment ? REF_ATTR_RE.exec(attrSegment)?.[1] : undefined;
    if (!ref) continue;
    elements.push(toAriaElement(ref, match, inFrame));
  }
  return elements;
}

// 交互控件角色（PA 批1）：仅这些角色的无名元素仍折裸 role hint——无名
// 容器/结构元素折出 getByRole("generic") 类定位不可用，返回空链由工具层
// 引导 locators 直供
const INTERACTIVE_ROLES: ReadonlySet<string> = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "checkbox",
  "radio",
  "switch",
  "slider",
  "spinbutton",
  "combobox",
  "listbox",
  "option",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "tab",
  "treeitem",
]);

/**
 * 快照元素 → 持久化语义定位链（spec R4，产物零 ref/idx）：
 * - role+name → role hint 带 name（语义最稳）；
 * - 仅 name（role 空串，上游折算可对无法按 role 定位的元素置空 role）→
 *   text hint；
 * - 仅 role 且属交互控件角色（INTERACTIVE_ROLES）→ 裸 role hint：无 name
 *   消歧可能多匹配，重放 locator strict 失败走自愈（save_case heal 更新
 *   模式），此处不做计数校验；
 * - 其余（无名非交互元素：容器/结构/iframe 等；含 role/name 全空的防御
 *   面——parse 产物 role 恒非空，仅直调可达）→ 空链（PA 批1：不再折出
 *   getByRole("generic") 类无效定位，工具层引导 locators 直供）。
 */
export function ariaToLocatorChain(el: AriaElement): LocatorChain {
  if (el.role && el.name) return [{ by: "role", role: el.role, name: el.name }];
  if (el.name) return [{ by: "text", text: el.name }];
  if (INTERACTIVE_ROLES.has(el.role)) return [{ by: "role", role: el.role }];
  return [];
}
