// src-react/domains/ai/uitest/lib/json-highlight.ts
/**
 * JSON 着色分段（纯函数 tokenizer，StepsEditor JSON 模式查看态专用；
 * 零依赖照 orchestration/lib/prompt-highlight 先例）：
 * - kind 六类：key（字符串后随冒号，容忍中间空白——pretty-print 形态）
 *   /string/number/boolean/null/punct（标点与空白；JSON 固定语法无注释）；
 * - 非法文本不抛——尽力分段：未知词（truex/True 等）原样归 punct，
 *   未闭合字符串宽匹配吞到行尾（matchStringEnd 同 prompt-highlight
 *   语义）；
 * - 字符串按转义规则扫描（\" 不切断，\\ 跳双字符）；
 * - 词元拼接与原文严格相等（渲染保真：查看态 pre 按 span 串联还原，
 *   任何丢字即丢内容）。
 */

/** JSON 词元种类：key 之外五类与 JSON 语法字面一一对应 */
export type JsonTokenKind =
  "key" | "string" | "number" | "boolean" | "null" | "punct";

export interface JsonToken {
  text: string;
  kind: JsonTokenKind;
}

/** 数字（负号/小数/指数）——sticky 自 cursor 逐位匹配 */
const NUMBER_RE = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/** 词面精确匹配的布尔字面量（JSON 大小写敏感，true/false 小写） */
const BOOLEAN_WORDS = new Set(["true", "false"]);

export function tokenizeJson(text: string): JsonToken[] {
  const tokens: JsonToken[] = [];
  const push = (piece: string, kind: JsonTokenKind) => {
    if (piece !== "") tokens.push({ text: piece, kind });
  };
  let cursor = 0;

  while (cursor < text.length) {
    const ch = text[cursor];
    // 字符串（或 key 候选）：按转义扫描到闭合引号
    if (ch === '"') {
      const end = matchStringEnd(text, cursor);
      push(
        text.slice(cursor, end),
        followedByColon(text, end) ? "key" : "string",
      );
      cursor = end;
      continue;
    }
    // 数字：首字符数字，或负号后随数字（裸负号走 punct）
    if (
      /[0-9]/.test(ch) ||
      (ch === "-" && /[0-9]/.test(text[cursor + 1] ?? ""))
    ) {
      NUMBER_RE.lastIndex = cursor;
      const matched = NUMBER_RE.exec(text);
      // 数字判定在先，sticky 必命中；null 仅理论可达，兜底吞单字符
      const end = matched !== null ? cursor + matched[0].length : cursor + 1;
      push(text.slice(cursor, end), "number");
      cursor = end;
      continue;
    }
    // 字母词：true/false → boolean，null → null，其余（非法词）归 punct
    if (/[A-Za-z]/.test(ch)) {
      let end = cursor + 1;
      while (end < text.length && /[A-Za-z]/.test(text[end])) {
        end += 1;
      }
      const word = text.slice(cursor, end);
      push(
        word,
        word === "null"
          ? "null"
          : BOOLEAN_WORDS.has(word)
            ? "boolean"
            : "punct",
      );
      cursor = end;
      continue;
    }
    // 标点/空白（及一切其余字符——非法文本原样归 punct）贪心合并到下一停顿
    let end = cursor + 1;
    while (end < text.length && !isTokenStart(text, end)) {
      end += 1;
    }
    push(text.slice(cursor, end), "punct");
    cursor = end;
  }
  return tokens;
}

/** index 处是否起始一个特殊词元（字符串/数字/字母词——punct 贪心的停顿位） */
function isTokenStart(text: string, index: number): boolean {
  const ch = text[index];
  return (
    ch === '"' ||
    /[0-9]/.test(ch) ||
    /[A-Za-z]/.test(ch) ||
    (ch === "-" && /[0-9]/.test(text[index + 1] ?? ""))
  );
}

/** 自 from（字符串结尾后一位）向后跳过空白，判定下一字符是否冒号（key 判定） */
function followedByColon(text: string, from: number): boolean {
  for (let i = from; i < text.length; i += 1) {
    if (/\s/.test(text[i])) continue;
    return text[i] === ":";
  }
  return false;
}

/** 从 start（引号位置）找闭合引号；跳过反斜杠转义；未闭合吞到行尾
 *  （宽匹配不抛，prompt-highlight matchStringEnd 同语义） */
function matchStringEnd(text: string, start: number): number {
  for (let i = start + 1; i < text.length; i += 1) {
    if (text[i] === "\\") {
      i += 1;
      continue;
    }
    if (text[i] === '"') {
      return i + 1;
    }
    if (text[i] === "\n") {
      return i;
    }
  }
  return text.length;
}
