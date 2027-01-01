/**
 * 仅自适应思考的 Claude 不接受采样参数（清欠批 4 补充修复，设计
 * docs/superpowers/specs/2027-01-01-chat-single-terminal-followup-design.md
 * §2 SP，台账 P3-260）。@langchain/anthropic 1.5.12 对 id 以下列前缀开头的
 * 模型，在组装请求体时只要带了 temperature ≠ 1 / topP ≠ 1 / topK 就抛错
 * （「temperature is not supported for <model> when set to non-default
 * values」），请求根本发不出去。两端模型工厂的 anthropic 分支在构造前先经
 * splitAnthropicSampling 把采样参数摘掉；openai-compatible 服务商上的 Claude
 * id 走 ChatOpenAI，不经这里。零运行时依赖。
 *
 * 判定口径与适配器完全一致：**裸 startsWith**——不做小写归一、不剥日期
 * 后缀、不认版本边界（适配器同样是裸 startsWith，两边必须同判，否则又回到
 * 「我们传了它抛」）。前缀表逐字取自适配器的 ADAPTIVE_ONLY_MODEL_PREFIXES
 * （dist/utils/params.js）；适配器不是本包的声明依赖，表若被适配器升级改掉，
 * 由桌面工厂测试的「逐 id 一致」用例报红（设计 §2 SP5）。
 *
 * 「采样参数被忽略」的提示（设计 §2 SP3）：共享包与两端模型工厂都不持日志器
 * （工厂要保持 import 期不依赖宿主侧效模块），只经 noteAnthropicSamplingDrop
 * 报「哪个模型 id 丢了哪些键」；去重（每个模型 id 每进程一次）在这里，日志器
 * 由宿主启动时经 setAnthropicSamplingDropSink 接入（缺省不提示）。
 */

/** 逐字取自 @langchain/anthropic 1.5.12 的 ADAPTIVE_ONLY_MODEL_PREFIXES */
export const ADAPTIVE_ONLY_CLAUDE_PREFIXES: readonly string[] = [
  "claude-opus-4-7",
  "claude-opus-4-8",
  "claude-opus-5",
  "claude-sonnet-5",
  "claude-fable-5",
  "claude-mythos-5",
  "claude-mythos-preview",
];

/** 模型 id 是否「仅自适应思考」（与适配器同一个判据：裸 startsWith，空值判否） */
export function isAdaptiveOnlyClaude(modelId: string | undefined): boolean {
  if (!modelId) {
    return false;
  }
  return ADAPTIVE_ONLY_CLAUDE_PREFIXES.some((prefix) =>
    modelId.startsWith(prefix),
  );
}

/**
 * 把采样参数按模型分成「照传的」与「被丢的」：命中时全部丢弃（kept 为空、
 * dropped 按入参顺序列出键名——适配器对这类模型本就不发采样参数，传 1 也
 * 一样）；不命中原样保留。kept 总是新对象，调用方可直接展开。
 */
export function splitAnthropicSampling(
  modelId: string | undefined,
  sampled: Record<string, number>,
): { kept: Record<string, number>; dropped: string[] } {
  const adaptiveOnly = isAdaptiveOnlyClaude(modelId);
  const kept: Record<string, number> = {};
  const dropped: string[] = [];
  for (const key of Object.keys(sampled)) {
    if (adaptiveOnly) {
      dropped.push(key);
    } else {
      kept[key] = sampled[key];
    }
  }
  return { kept, dropped };
}

/** 采样参数被丢弃时的提示口：宿主启动时注册，接各自的日志器 */
export type AnthropicSamplingDropSink = (
  modelId: string,
  dropped: readonly string[],
) => void;

let dropSink: AnthropicSamplingDropSink | undefined;
/** 已提示过的模型 id（每个模型 id 每进程一次） */
const notedModels = new Set<string>();

/** 注册 / 摘掉提示口（传 undefined 即摘掉）；缺省不提示 */
export function setAnthropicSamplingDropSink(
  sink: AnthropicSamplingDropSink | undefined,
): void {
  dropSink = sink;
}

/**
 * 模型工厂摘掉采样参数后调用：`dropped` 非空、提示口在场、且该模型 id 本进程
 * 还没提示过时，先登记再调一次提示口。空 dropped 不提示、也不占登记位；提示口
 * 缺席同样不登记——之后再注册提示口，这个模型 id 的第一条提示不会被吞掉
 * （「提示能出来」不依赖「宿主注册早于第一次模型构造」这个时序）。提示口抛错
 * 不外抛——一条提示不该拖垮模型构造。
 */
export function noteAnthropicSamplingDrop(
  modelId: string,
  dropped: readonly string[],
): void {
  if (dropped.length === 0 || !dropSink || notedModels.has(modelId)) {
    return;
  }
  notedModels.add(modelId);
  try {
    dropSink(modelId, dropped);
  } catch {
    // 提示口是旁路（日志）：失败无处可报，也不打断主流程
  }
}
