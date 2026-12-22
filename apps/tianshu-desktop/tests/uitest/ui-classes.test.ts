/**
 * uitest 域类名串的守护测试（DR 批4 Task 15，裁定 B4-39）：悬停效果 / 弹出层边框 /
 * 表格粘性表头 / 行列表外框 / 表格骨架 / 卡片外框 / 下拉触发器这几串类名在域内只留
 * 一份定义——components/ui-classes.ts 的常量。读的是源码文本（node 环境，不起 DOM）：
 * 1. 每个常量的值逐字钉死；
 * 2. 每个串在 src-react/domains/ai/uitest 下的 .ts / .tsx 里只出现 1 次（定义本身）
 *    ——别处要带修饰照 ui-classes.ts 头注释的写法拼接（修饰在前、常量在后），不再
 *    写一遍字面量。
 * 数的是下面钉死的串，不数常量本身——两者逐字相等由第 1 条守着；这样常量还不存在
 * 时，红阶段的失败信息里也是真实的出现次数。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  BARE_TABLE_CLASS,
  CARD_FRAME_CLASS,
  HOVER_CLASS,
  LIST_FRAME_CLASS,
  POPOVER_CLASS,
  SELECT_TRIGGER_CLASS,
  STICKY_HEADER_CLASS,
  TABLE_BODY_ROW_BORDER_CLASS,
  TABLE_FRAME_CLASS,
  TABLE_HEAD_ROW_CLASS,
} from "../../src-react/domains/ai/uitest/components/ui-classes";

const DOMAIN_ROOT = path.resolve(
  import.meta.dirname,
  "../../src-react/domains/ai/uitest",
);

/** 唯一允许出现这些字面量的文件（相对 uitest 域根，正斜杠） */
const DEFINITION_FILE = "components/ui-classes.ts";

// —— 钉死的值 ————————————————————————————————————————————————

const HOVER_VALUE =
  "hover:bg-primary-subtle hover:text-primary hover:border-primary/30";
const POPOVER_VALUE = "border border-border/50 rounded-lg shadow-lg";
const STICKY_HEADER_VALUE =
  "sticky top-0 z-10 bg-background [&_tr]:border-b-0 [&_th]:border-b [&_th]:border-primary/10";
const LIST_FRAME_VALUE =
  "rounded-lg border border-border/50 divide-y divide-border/50 overflow-hidden";
const TABLE_FRAME_VALUE =
  "min-h-0 flex-1 overflow-auto rounded-lg border border-border/50";
const BARE_TABLE_VALUE =
  "w-full caption-bottom text-sm border-separate border-spacing-0";
const TABLE_HEAD_ROW_VALUE = "border-b-0 hover:bg-transparent";
const TABLE_BODY_ROW_BORDER_VALUE =
  "border-b-0 [&_td]:border-b [&_td]:border-primary/8 [&:last-child_td]:border-b-0";
const CARD_FRAME_VALUE =
  "flex flex-col gap-3 rounded-lg border border-border/50 p-4";
const SELECT_TRIGGER_VALUE = "h-7 w-auto min-w-[104px] gap-1 border-border/50";

type Pinned = readonly [name: string, actual: string, value: string];

/** DR 批2 与 DR 批4 Task 10 / 11 留下的四个常量 */
const EXISTING: ReadonlyArray<Pinned> = [
  ["HOVER_CLASS", HOVER_CLASS, HOVER_VALUE],
  ["POPOVER_CLASS", POPOVER_CLASS, POPOVER_VALUE],
  ["STICKY_HEADER_CLASS", STICKY_HEADER_CLASS, STICKY_HEADER_VALUE],
  ["LIST_FRAME_CLASS", LIST_FRAME_CLASS, LIST_FRAME_VALUE],
];

/** Task 15 收编的六个：表格骨架四串、卡片外框、下拉触发器基串 */
const COLLECTED: ReadonlyArray<Pinned> = [
  ["TABLE_FRAME_CLASS", TABLE_FRAME_CLASS, TABLE_FRAME_VALUE],
  ["BARE_TABLE_CLASS", BARE_TABLE_CLASS, BARE_TABLE_VALUE],
  ["TABLE_HEAD_ROW_CLASS", TABLE_HEAD_ROW_CLASS, TABLE_HEAD_ROW_VALUE],
  [
    "TABLE_BODY_ROW_BORDER_CLASS",
    TABLE_BODY_ROW_BORDER_CLASS,
    TABLE_BODY_ROW_BORDER_VALUE,
  ],
  ["CARD_FRAME_CLASS", CARD_FRAME_CLASS, CARD_FRAME_VALUE],
  ["SELECT_TRIGGER_CLASS", SELECT_TRIGGER_CLASS, SELECT_TRIGGER_VALUE],
];

// —— 读源码 ————————————————————————————————————————————————

function collectSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const fullPath = path.join(dir, name);
    if (statSync(fullPath).isDirectory()) {
      collectSourceFiles(fullPath, acc);
    } else if (/\.tsx?$/.test(name)) {
      acc.push(fullPath);
    }
  }
  return acc;
}

interface Occurrences {
  /** 域内出现次数合计（非重叠子串） */
  total: number;
  /** 出现它的文件，相对 uitest 域根、正斜杠 */
  files: string[];
}

function findOccurrences(needle: string): Occurrences {
  let total = 0;
  const files: string[] = [];
  for (const file of collectSourceFiles(DOMAIN_ROOT)) {
    const count = readFileSync(file, "utf8").split(needle).length - 1;
    if (count > 0) {
      total += count;
      files.push(path.relative(DOMAIN_ROOT, file).split(path.sep).join("/"));
    }
  }
  return { total, files };
}

/** 「只留一份定义」：出现 1 次，就在 ui-classes.ts */
const ONLY_DEFINITION: Occurrences = { total: 1, files: [DEFINITION_FILE] };

describe("uitest ui-classes 守护", () => {
  it("四个常量的值逐字钉死", () => {
    for (const [name, actual, value] of EXISTING) {
      expect(actual, name).toBe(value);
    }
  });

  it("表格骨架、卡片外框、下拉触发器六个常量的值逐字钉死", () => {
    for (const [name, actual, value] of COLLECTED) {
      expect(actual, name).toBe(value);
    }
  });

  it("悬停串全域只留一份定义", () => {
    expect(findOccurrences(HOVER_VALUE)).toEqual(ONLY_DEFINITION);
  });

  it("弹出层串全域只留一份定义", () => {
    expect(findOccurrences(POPOVER_VALUE)).toEqual(ONLY_DEFINITION);
  });

  it("粘性表头串全域只留一份定义", () => {
    expect(findOccurrences(STICKY_HEADER_VALUE)).toEqual(ONLY_DEFINITION);
  });

  it("行列表外框串全域只留一份定义", () => {
    expect(findOccurrences(LIST_FRAME_VALUE)).toEqual(ONLY_DEFINITION);
  });

  describe("表格骨架四串、卡片外框、下拉触发器基串全域只留一份定义", () => {
    it.each(COLLECTED)("%s", (_name, _actual, value) => {
      expect(findOccurrences(value)).toEqual(ONLY_DEFINITION);
    });
  });
});
