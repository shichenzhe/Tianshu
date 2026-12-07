/**
 * EN2（工程版批 1 2026-12-07）：`${name}` 插值纯函数——runner 逐步插值
 * 与宿主 vars 合并共用。变量名限定 \w+（字母数字下划线）；数组值 join
 * 逗号（loop.over 消费数组，不经字符串插值）；未定义变量抛 UitestVarError
 * （不静默空串——引用错误当步 failed 且指名）。
 */
import type { UitestStep } from "./schema";

export type InterpVars = Record<string, string | string[]>;

export class UitestVarError extends Error {
  constructor(public readonly variable: string) {
    super(`引用了未定义变量「${variable}」`);
    this.name = "UitestVarError";
  }
}

const VAR_RE = /\$\{(\w+)\}/g;

export function interpolateString(input: string, vars: InterpVars): string {
  return input.replace(VAR_RE, (raw, name: string) => {
    const value = vars[name];
    // own-property 判定（Task 4 评审遗留）：vars 为 {} 时 ${toString}
    // 等原型链键会经原型链误命中，须一并按未定义变量拒绝
    if (!Object.hasOwn(vars, name) || value === undefined) {
      throw new UitestVarError(name);
    }
    return Array.isArray(value) ? value.join(",") : value;
  });
}

type Hint = { by: string } & Record<string, unknown>;

function interpolateHint(hint: Hint, vars: InterpVars): Hint {
  const out: Hint = { by: hint.by };
  for (const [key, value] of Object.entries(hint)) {
    if (key === "by") continue;
    out[key] =
      typeof value === "string" ? interpolateString(value, vars) : value;
  }
  return out;
}

/** 全插值面：goto.url、act.value、hint 各字符串字段、expect.args、
 * wait.url/branch right。loop.over 是变量名（引用）非表达式，不插值。 */
export function interpolateStep(
  step: UitestStep,
  vars: InterpVars,
): UitestStep {
  switch (step.kind) {
    case "goto":
      return { ...step, url: interpolateString(step.url, vars) };
    case "act":
      return {
        ...step,
        locators: step.locators.map(
          (h) => interpolateHint(h, vars) as (typeof step.locators)[number],
        ),
        ...(step.value !== undefined
          ? { value: interpolateString(step.value, vars) }
          : {}),
      };
    case "extract":
      return {
        ...step,
        name: interpolateString(step.name, vars),
        ...(step.schemaHint !== undefined
          ? { schemaHint: interpolateString(step.schemaHint, vars) }
          : {}),
        ...(step.locators !== undefined
          ? {
              locators: step.locators.map(
                (h) =>
                  interpolateHint(h, vars) as (typeof step.locators)[number],
              ),
            }
          : {}),
      };
    case "expect": {
      const args: Record<string, string | number> = {};
      for (const [key, value] of Object.entries(step.args)) {
        args[key] =
          typeof value === "string" ? interpolateString(value, vars) : value;
      }
      return {
        ...step,
        args,
        ...(step.locators !== undefined
          ? {
              locators: step.locators.map(
                (h) =>
                  interpolateHint(h, vars) as (typeof step.locators)[number],
              ),
            }
          : {}),
      };
    }
    case "wait":
      return {
        ...step,
        ...(step.url !== undefined
          ? { url: interpolateString(step.url, vars) }
          : {}),
        ...(step.urlPattern !== undefined
          ? { urlPattern: interpolateString(step.urlPattern, vars) }
          : {}),
        ...(step.locators !== undefined
          ? {
              locators: step.locators.map(
                (h) =>
                  interpolateHint(h, vars) as (typeof step.locators)[number],
              ),
            }
          : {}),
      };
    case "branch":
      return {
        ...step,
        condition: {
          ...step.condition,
          left:
            step.condition.op === "exists"
              ? step.condition.left
              : interpolateString(step.condition.left, vars),
          ...(step.condition.right !== undefined
            ? { right: interpolateString(step.condition.right, vars) }
            : {}),
        },
      };
    default:
      return step; // loop（over 不插值）/screenshot 无插值面
  }
}

export function mergeVars(
  ...layers: (Record<string, string | string[]> | undefined)[]
): InterpVars {
  const out: InterpVars = {};
  for (const layer of layers) {
    if (layer === undefined) continue;
    Object.assign(out, layer);
  }
  return out;
}
