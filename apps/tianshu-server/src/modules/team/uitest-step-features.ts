/**
 * FG 批（混版本能力门控，台账 P2-9）：无头端对「步骤的 frames（frame
 * 定位）」的运行时实况判定——能力上报与执行器守卫共用同一套探测。
 *
 * 为什么不引 core 的 `stepsUseFrames`：陈旧 core dist 下那个导出不存在
 * （读成 undefined）——而「新服务端代码 + 陈旧 core dist」正是本批要防的
 * 形态。所以判据在这里留一份同形副本，探测只用早就存在的 `parseSteps`
 * （带 frames 的最小步骤过一遍本机 schema，frames 保住才算认得）。
 *
 * - 无状态：每次探一遍、不缓存（一次微型 zod 解析，换掉一个模块级变量）；
 * - 探测不成功（探针被 schema 拒收 / frames 被剥 / 解析抛错）一律按
 *   「不认得」——宁可不报（拒发可见），不误报（假绿：旧 core 把 frames
 *   静默剥掉、步骤落到主 frame）；
 * - 「不认得」只在执行器 onModuleInit 的启动自检告警一次，上报与拒绝
 *   执行都不逐次告警。
 */
import { parseSteps } from '@tianshu/core';

/** 启动自检的 warn 文案（运行时 core 不认得 frames）。sync:core 脚本只在
 *  apps/tianshu-server/package.json 上（仓库根没有）——文案点名目录（整批终审 M-6） */
export const UITEST_FRAMES_STALE_CORE_MESSAGE =
  '服务端运行时的 @tianshu/core 不认得步骤的 frames（frame 定位）——不上报 uitestFrames，带 frames 的用例将被拒绝执行；请在 apps/tianshu-server 内跑 npm run sync:core 重建 core，或升级服务端';

/** 拒绝执行的 Error 文案（同上：点名 sync:core 所在目录） */
export const UITEST_FRAMES_UNSUPPORTED_MESSAGE =
  'uitest 用例步骤带 frames（frame 定位），但服务端运行时的 @tianshu/core 不认得它（构建产物陈旧）——已拒绝执行；请在 apps/tianshu-server 内跑 npm run sync:core 重建 core，或升级服务端';

/** 探针步骤：一条带 frames 的最小 act 步（frames 一层 css 选择器） */
const FRAMES_PROBE_STEPS_JSON = JSON.stringify([
  {
    kind: 'act',
    action: 'click',
    locators: [{ by: 'css', selector: '#a' }],
    frames: [[{ by: 'css', selector: 'iframe' }]],
  },
]);

/** 是否 plain 对象（非 null、非数组） */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * core `uitest/schema.ts` 的 `stepsUseFrames` 同形副本（陈旧 dist 下不能
 * 依赖那个导出——见文件头）：步骤数组里是否**有一步带非空 frames**。
 * 口径与 core 四条一致——任一步带非空 frames 数组即真（空数组 = 主
 * frame，不算）；块子步经 steps（loop 体）/ then / else（branch 两臂）三键
 * 下钻；迭代（显式工作栈）不递归——入参可以是 JSON.parse 的原始对象，
 * 嵌套深度不受 schema 守卫约束；不按 kind 区分——goto 上手写的多余 frames
 * 也算（只在运行时 core 不认得时才会因此被拦，方向保守）。改语义时两处
 * 同改——两份由 test/team/uitest-step-features.spec.ts 的一致性测试钉在
 * 同一张输入表上（真 dist 形态），走样先在那里红。入参约定是数组（类型已
 * 约束）：非可迭代值在展开处抛 TypeError，守卫调用前先判 Array.isArray。
 */
export function stepsUseFrames(steps: readonly unknown[]): boolean {
  const pending: unknown[] = [...steps];
  while (pending.length > 0) {
    const node = pending.pop();
    if (!isRecord(node)) continue;
    if (Array.isArray(node.frames) && node.frames.length > 0) return true;
    for (const key of ['steps', 'then', 'else'] as const) {
      const children = node[key];
      if (!Array.isArray(children)) continue;
      // 逐个压栈而不 push(...children)：原始 JSON 的子步数不受 MAX_STEPS
      // 约束，展开实参过万会 RangeError
      for (const child of children) pending.push(child);
    }
  }
  return false;
}

/**
 * 运行时 core 认不认得 frames：探针步骤过一遍本机 parseSteps，产物仍带
 * frames 才算认得。无状态（每次探一遍，不缓存）；探针被 schema 拒收、
 * frames 被剥、解析抛错一律回 false。
 */
export function runtimeCoreKeepsFrames(): boolean {
  try {
    return stepsUseFrames(parseSteps(FRAMES_PROBE_STEPS_JSON));
  } catch {
    return false;
  }
}

/** 启动自检：运行时 core 不认得 frames 时告警一次（「不认得」只在这里告警） */
export function warnIfRuntimeCoreStale(logger: {
  warn(message: string): void;
}): void {
  if (!runtimeCoreKeepsFrames()) {
    logger.warn(UITEST_FRAMES_STALE_CORE_MESSAGE);
  }
}

/**
 * 执行器守卫：运行时 core 不认得 frames，而用例原始 stepsJson 里有非空
 * frames → 上抛（与「步骤快照坏」同一上抛面：不落 run 行，调度批落
 * error 项、手动运行记 warn）。认得即短路——一致构建永不触发，goto 多带
 * frames 的手写 JSON 也不会被拦。坏 JSON 不在这里报（解析已由 parseSteps
 * 把关，守卫自兜不抛）；非数组入参同样放行。
 */
export function assertRunnableOnThisRuntime(stepsJson: string): void {
  if (runtimeCoreKeepsFrames()) return;
  let raw: unknown;
  try {
    raw = JSON.parse(stepsJson);
  } catch {
    return;
  }
  if (!Array.isArray(raw)) return;
  if (stepsUseFrames(raw)) throw new Error(UITEST_FRAMES_UNSUPPORTED_MESSAGE);
}
