/**
 * EN2（工程版批 1 2026-12-07）：`${name}` 插值纯函数——runner 逐步插值
 * 与宿主 vars 合并共用。变量名限定 \w+（字母数字下划线）；数组值 join
 * 逗号（loop.over 消费数组，不经字符串插值）；未定义变量抛 UitestVarError
 * （不静默空串——引用错误当步 failed 且指名）。
 * PA 批 2（2026-12-10）：frames（frame 路径）各层定位链与 locators 同口径
 * 插值——interpolateChain 四臂共用，无 frames 不落 frames 键、空数组原样。
 * P2-8（2026-12-11）：expect.maskLocators 各涂色区域同口径插值。
 */
import type { FramePath, LocatorChain, UitestStep } from "./schema";

export type InterpVars = Record<string, string | string[]>;

export class UitestVarError extends Error {
  readonly variable: string;

  constructor(variable: string) {
    super(`引用了未定义变量「${variable}」`);
    this.variable = variable;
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

/** 定位链逐 hint 插值（act/extract/expect/wait 的 locators 与 frames 共用） */
function interpolateChain(chain: LocatorChain, vars: InterpVars): LocatorChain {
  return chain.map((h) => interpolateHint(h, vars) as LocatorChain[number]);
}

/**
 * 定位链数组逐链插值——frame 路径的各层与 expect.maskLocators 的各涂色
 * 区域同形（LocatorChain[]），共用一份。
 */
function interpolateChains(chains: LocatorChain[], vars: InterpVars) {
  return chains.map((chain) => interpolateChain(chain, vars));
}

/** PA2：frames 字段的插值形态——步骤带 frames 才落键（无 frames 不落键） */
function framesField(
  step: { frames?: FramePath },
  vars: InterpVars,
): { frames?: FramePath } {
  return step.frames === undefined
    ? {}
    : { frames: interpolateChains(step.frames, vars) };
}

/**
 * P2-8（2026-12-11）：expect.maskLocators 的插值形态——步骤带遮罩才落键
 * （与 framesField 同形；此前不在插值面，mask hint 里的 ${var} 原样到驱动）。
 */
function maskField(
  step: { maskLocators?: LocatorChain[] },
  vars: InterpVars,
): { maskLocators?: LocatorChain[] } {
  return step.maskLocators === undefined
    ? {}
    : { maskLocators: interpolateChains(step.maskLocators, vars) };
}

/**
 * 全插值面：goto.url、act.value、hint 各字符串字段、expect.args、
 * wait.url/branch right。loop.over 是变量名（引用）非表达式，不插值。
 * PA2（2026-12-10）：act/extract/expect/wait 四臂的 frames（frame 路径）
 * 各层定位链与 locators 同口径插值——步骤带 frames 才落键，无 frames
 * 不落键、空数组原样。P2-8（2026-12-11）：expect.maskLocators 各涂色
 * 区域同口径插值——步骤带遮罩才落键，引用未定义变量同样抛 UitestVarError。
 * PA 批 4a：act.to（drag 的目标定位链）与 locators 同口径插值——步骤
 * 带 to 才落键。
 */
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
        locators: interpolateChain(step.locators, vars),
        ...(step.to !== undefined
          ? { to: interpolateChain(step.to, vars) }
          : {}),
        ...(step.value !== undefined
          ? { value: interpolateString(step.value, vars) }
          : {}),
        ...framesField(step, vars),
      };
    case "extract":
      return {
        ...step,
        name: interpolateString(step.name, vars),
        ...(step.schemaHint !== undefined
          ? { schemaHint: interpolateString(step.schemaHint, vars) }
          : {}),
        ...(step.locators !== undefined
          ? { locators: interpolateChain(step.locators, vars) }
          : {}),
        ...framesField(step, vars),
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
          ? { locators: interpolateChain(step.locators, vars) }
          : {}),
        ...framesField(step, vars),
        ...maskField(step, vars),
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
          ? { locators: interpolateChain(step.locators, vars) }
          : {}),
        ...framesField(step, vars),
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
