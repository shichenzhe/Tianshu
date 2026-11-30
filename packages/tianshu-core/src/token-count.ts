/**
 * 校准 token 计数模块（B4 批 Task 1，spec 2026-11-27「prompt caching +
 * 精确 token 计数」设计决定 3/4）：js-tiktoken 基线计数 + per-model-family
 * usage 回读 EMA 校准，替换 len/2 估算（history-truncate.ts estimateTokens，
 * 中文场景误差可达 ±40%）。校准计数 = countTextTokens(text, model) ×
 * calibrationRatio(familyKey)——两函数正交组合，比率应用面在消费方
 * （Task 2 换用四消费面：截断/compact/surface-budget/tool-output-trim）。
 *
 * 数据源裁定（spec 设计决定 3）：校准样本 = 发送前基线计数 vs 响应后
 * usage 的现场配对，进程内存 EMA（Map）；校准持久化批（2026-11-30）起
 * EMA 状态经 calibrationStateSnapshot/loadCalibrationState 出入装配面
 * 落专门表（重启回灌存续），llmCallEvent 落库只是旁证，非数据源。
 *
 * 同步契约（spec 设计决定 4）：ensureTokenCounting() 异步 init 一次
 * （desktop 主进程启动 / server chat-core module init / vitest setup），
 * 之后 countTextTokens 恒同步读；未 init/degraded/未知族回退
 * estimateTokens（len/2）口径，永不抛。
 *
 * 依赖面：js-tiktoken 为本包常规依赖（纯 JS 无 WASM，动态 import 懒
 * 加载，CJS/ESM 双格式）；除 estimateTokens 复用外零包内依赖，不拖
 * @langchain/*。
 *
 * T2 性能护栏（实测驱动）：js-tiktoken 纯 JS BPE 为**片内二次复杂度**
 * （正则切出的单个 piece 长度 n 的合并循环 O(n²)——本机实测单片 10K
 * 纯汉字 217s、10K 重复 ASCII 141s），中文历史/工具输出（无标点长串、
 * base64 块）直接喂全量 encode 会冻结主进程。故 countTextTokens 内部
 * 分块计数（块内线性）+ 超长采样外推（>1024 字符只精数头 512 字符）
 * + content 寻址计数缓存（同一文本单次 send 内被探测/拆解/组装重复
 * 计数多次），单次调用最坏 ~70ms、典型亚毫秒；采样偏差由 per-family
 * EMA 校准吸收。
 */
import { estimateTokens } from "./token-estimate";

/** js-tiktoken 编码名（本模块映射面只收两代主流 base 编码） */
export type TokenEncodingName = "o200k_base" | "cl100k_base";

/** 编码 → 模型族路由的目标编码实例最小结构面（不泄库类型进导出签名） */
interface TiktokenLike {
  encode(text: string): number[];
}

/**
 * 编码装载器注入缝：返回 js-tiktoken 形状的模块（getEncoding）。
 * 生产链路不传（内部动态 import("js-tiktoken")）；单测注入假装载器
 * 模拟加载失败/伪编码器。类型面与 js-tiktoken 的 getEncoding 结构兼容。
 */
export type TokenCountingLoader = () => Promise<{
  getEncoding(encodingName: string): TiktokenLike;
}>;

/** 编码路由入参：provider 协议类型 + 模型名（ProviderType 四值字面量族） */
export interface TokenModelRef {
  providerType: string;
  modelName: string;
}

/** init 时预装载的编码全集（单编码失败仅该编码族退化，见 ensure） */
const TOKEN_ENCODING_NAMES: TokenEncodingName[] = ["o200k_base", "cl100k_base"];

/** model 缺省时的单编码基线（spec「单编码」口径；EMA 校准吸收族间残差） */
const DEFAULT_ENCODING: TokenEncodingName = "o200k_base";

// ---------------------------------------------------------------------------
// 编码缓存 + degraded 态（模块级单例；renderer 本批无消费者不接）
// ---------------------------------------------------------------------------

const encodings = new Map<TokenEncodingName, TiktokenLike>();
let initPromise: Promise<void> | null = null;
let degraded = false;

/**
 * 懒加载 js-tiktoken 编码（幂等；并发共享同一 init promise）。整体加载
 * 失败 → degraded 置位，全部计数回退 estimateTokens 口径；单个编码
 * getEncoding 失败仅该编码族退化，其余族不受影响。永不抛。
 * 字符级失败隔离（encode 抛错）另在 countTextTokens 兜底。
 */
export async function ensureTokenCounting(
  loader?: TokenCountingLoader,
): Promise<void> {
  if (initPromise) {
    return initPromise;
  }
  initPromise = (async () => {
    let loaded: { getEncoding(encodingName: string): TiktokenLike };
    try {
      // 注入缝优先（单测假装载器）；生产链路动态 import js-tiktoken，
      // CJS 互操作加固：打包器对 CJS 依赖的动态 import 命名空间形状
      // 不可依赖（vite-plugin-electron 构建历史结论——moment 被转成
      // 命名空间对象致运行时 not a function），default 侧兜底解包；
      // 两处皆缺 → TypeError 被 catch → degraded，不抛
      if (loader) {
        loaded = await loader();
      } else {
        const mod = (await import("js-tiktoken")) as unknown as {
          getEncoding?: (encodingName: string) => TiktokenLike;
          default?: { getEncoding: (encodingName: string) => TiktokenLike };
        };
        loaded =
          typeof mod.getEncoding === "function"
            ? { getEncoding: mod.getEncoding }
            : { getEncoding: mod.default!.getEncoding };
      }
    } catch {
      // 库整体加载失败：全局退化（回退 len/2），不抛
      degraded = true;
      return;
    }
    for (const name of TOKEN_ENCODING_NAMES) {
      try {
        encodings.set(name, loaded.getEncoding(name));
      } catch {
        // 单编码失败：仅该编码族回退 len/2（pickEncoding 查表未命中）
      }
    }
    if (encodings.size === 0) {
      degraded = true;
    }
  })();
  return initPromise;
}

// ---------------------------------------------------------------------------
// 模型族键 + 编码映射
// ---------------------------------------------------------------------------

/**
 * 模型族键（EMA 校准与 usage 配对的 key）：`type + "/" + name` 直拼，
 * 不做归一——调用方传规范值（provider.type 与模型名字面）。
 */
export function modelFamilyKey(
  providerType: string,
  modelName: string,
): string {
  return `${providerType}/${modelName}`;
}

/** OpenAI 日期后缀（gpt-4o-2024-07-18 → gpt-4o；同款正则见 model-catalog） */
const DATE_SUFFIX_RE = /-(20\d{2})-(\d{2})-(\d{2})$/;

/**
 * 模型名轻量归一（仅本模块编码路由用）：trim + 小写 + 剥 provider 路径
 * 前缀（openai/gpt-4o → gpt-4o，vLLM/LiteLLM 风格）+ 剥 ollama tag
 * （qwen3:8b → qwen3）+ 剥 OpenAI 日期后缀。目录面归一在 model-catalog
 * 的 candidatesOf（模块私有），此处不跨模块拉依赖。
 */
function normalizeModelName(raw: string): string {
  const id = raw.trim().toLowerCase();
  if (!id) {
    return "";
  }
  const slashIdx = id.lastIndexOf("/");
  const noPath = slashIdx >= 0 ? id.slice(slashIdx + 1) : id;
  const noTag = noPath.split(":")[0] || noPath;
  return noTag.replace(DATE_SUFFIX_RE, "");
}

/** openai 新代（o200k_base）：gpt-4o 系/gpt-4.1 系/gpt-5 系/o 系推理/
 *  codex/gpt-oss（o[134] 带 [-.] 或结尾，防误吞 "openai" 类前缀） */
const O200K_MODEL_RE =
  /^(gpt-4o|gpt-4\.1|gpt-5|gpt-oss|chatgpt-4o|o[134]([-.]|$))/;
/** openai 旧代（cl100k_base）：gpt-4（非 4o/4.1，前缀已被上行截走）/
 *  gpt-3.5/azure gpt-35/text-*（davinci、embedding、moderation）/旧补全系 */
const CL100K_MODEL_RE = /^(gpt-4|gpt-3\.5|gpt-35|text-|davinci|babbage|code-)/;

/**
 * 编码映射表（brief 接口⑤，builder 代际裁定见 task-1-report）：
 * - 模型名强信号优先（跨 provider 生效——openai-compatible 网关跑
 *   claude/gemini 仍落对编码，spec 设计决定 1 同思路）：
 *   claude* → o200k_base（Anthropic 自有分词器不公开，o200k 为业界
 *   通行近似）、gemini* → cl100k_base（近似）；
 * - providerType 含 "anthropic" → o200k_base；含 "gemini"/"google"
 *   → cl100k_base；
 * - providerType 含 "openai"（即 openai-compatible）→ 按模型名代际：
 *   命中新代正则 → o200k_base、命中旧代正则 → cl100k_base、未知名
 *   默认 o200k_base（builder 裁定：openai 协议族默认新代基线，现行
 *   主流新模型皆 o200k 后裔，EMA 3 样本后吸收残余偏差）；
 * - ollama / 未知族 → undefined（调用方回退 estimateTokens 退化估算）。
 */
export function encodingForModel(
  providerType: string,
  modelName: string,
): TokenEncodingName | undefined {
  const name = normalizeModelName(modelName);
  if (name.startsWith("claude")) {
    return "o200k_base";
  }
  if (name.startsWith("gemini")) {
    return "cl100k_base";
  }
  const type = providerType.trim().toLowerCase();
  if (type.includes("anthropic")) {
    return "o200k_base";
  }
  if (type.includes("gemini") || type.includes("google")) {
    return "cl100k_base";
  }
  if (type.includes("openai")) {
    if (O200K_MODEL_RE.test(name)) {
      return "o200k_base";
    }
    if (CL100K_MODEL_RE.test(name)) {
      return "cl100k_base";
    }
    return DEFAULT_ENCODING;
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// 同步计数入口（分块 + 采样护栏）
// ---------------------------------------------------------------------------

/** 编码查表：未 init（表空）或 degraded → null；族无编码 → null */
function pickEncoding(model?: TokenModelRef): TiktokenLike | null {
  if (degraded || encodings.size === 0) {
    return null;
  }
  const name = model
    ? encodingForModel(model.providerType, model.modelName)
    : DEFAULT_ENCODING;
  if (!name) {
    return null;
  }
  return encodings.get(name) ?? null;
}

/**
 * 编码分块步长（字符）：js-tiktoken 纯 JS BPE 的合并循环为片内 O(n²)
 * （头注释实测），块步长必须远小于病态阈值——64 字符单片最坏 ~7ms、
 * 典型亚毫秒，全文计数线性化。块界劈开 BPE piece 至多多计 1 token
 * （CJK 场景 +1.6% 上界），EMA 校准吸收。
 */
const ENCODE_CHUNK_CHARS = 64;
/** 精确计数字符上限：超过只精数头部采样窗、余量按密度外推（超长文本
 *  全量精数的耗时不可接受——见头注释实测；1024 字符内最坏 ~110ms） */
const EXACT_COUNT_CHAR_LIMIT = 1024;
/** 采样窗大小（字符）：外推基准窗，头部 512 字符的计数密度代表全文 */
const SAMPLE_WINDOW_CHARS = 512;

/** 块界回退一位避免劈开代理对（emoji 等 astral 字符跨块） */
function chunkEndOf(text: string, start: number): number {
  const end = Math.min(start + ENCODE_CHUNK_CHARS, text.length);
  if (end < text.length && end > start) {
    const last = text.charCodeAt(end - 1);
    if (last >= 0xd800 && last < 0xdc00) {
      return end - 1 > start ? end - 1 : end;
    }
  }
  return end;
}

/** 分块精数（线性化全文编码：每块独立 encode 后求和） */
function encodedCountExact(encoding: TiktokenLike, text: string): number {
  let total = 0;
  for (let start = 0; start < text.length;) {
    const end = chunkEndOf(text, start);
    total += encoding.encode(text.slice(start, end)).length;
    start = end;
  }
  return total;
}

/**
 * 编码计数（唯一 encode 出口）：
 * - ≤1024 字符：分块精数（块界至多 +1 token/块，见 ENCODE_CHUNK_CHARS）；
 * - >1024 字符：头部 512 字符精数外推全文（round 按密度），单次调用
 *   计码工作量封顶在采样窗——超长工具输出/历史不冻结主进程；密度
 *   前后不均匀时估计偏差 ±20% 级，由 EMA 校准吸收。
 */
function encodedCount(encoding: TiktokenLike, text: string): number {
  if (text.length <= EXACT_COUNT_CHAR_LIMIT) {
    return encodedCountExact(encoding, text);
  }
  const sample = encodedCountExact(
    encoding,
    text.slice(0, SAMPLE_WINDOW_CHARS),
  );
  if (sample <= 0) {
    return 0;
  }
  return Math.round((sample * text.length) / SAMPLE_WINDOW_CHARS);
}

/**
 * 编码计数缓存（content 寻址，B4 T2 实测驱动）：同一文本在单次 send
 * 内被重复计数多次（预算探测 / usage 拆解 / runChatStream 组装各计一遍，
 * 跨 send 历史增量稳定）——缓存使重复探测量近零。键 = 编码名 → 文本
 * 两级 Map（免拼大 key 串）；总量封顶整体清空驱逐。reset 随编码态一并
 * 清空（伪编码器注入/degraded 切换不留陈值）
 */
const countCache = new Map<TokenEncodingName, Map<string, number>>();
const COUNT_CACHE_MAX_ENTRIES = 1024;
const COUNT_CACHE_MAX_CHARS = 4_000_000;
let countCacheChars = 0;

function cachedEncodedCount(
  name: TokenEncodingName,
  encoding: TiktokenLike,
  text: string,
): number {
  let perEncoding = countCache.get(name);
  if (!perEncoding) {
    perEncoding = new Map();
    countCache.set(name, perEncoding);
  }
  const hit = perEncoding.get(text);
  if (hit !== undefined) {
    return hit;
  }
  const count = encodedCount(encoding, text);
  if (
    perEncoding.size >= COUNT_CACHE_MAX_ENTRIES ||
    countCacheChars + text.length > COUNT_CACHE_MAX_CHARS
  ) {
    countCache.clear();
    countCacheChars = 0;
    // clear 后 perEncoding 已是游离 Map，重建并挂回（否则本次写入丢失）
    perEncoding = new Map();
    countCache.set(name, perEncoding);
  }
  perEncoding.set(text, count);
  countCacheChars += text.length;
  return count;
}

/**
 * 基线 token 计数（同步，恒不抛）：
 * - 已 init 且非 degraded：model 给定 → encodingForModel 路由编码计数
 *   （未知族回退 estimateTokens）；model 缺省 → 单编码基线
 *   （o200k_base）；
 * - 未 init / degraded / 编码加载失败 / encode 异常 → estimateTokens
 *   （ceil(len/2)）口径。
 * 返回值是基线，不含校准比率——校准计数 = 本函数 × calibrationRatio。
 */
export function countTextTokens(text: string, model?: TokenModelRef): number {
  const encoding = pickEncoding(model);
  if (!encoding) {
    return estimateTokens(text);
  }
  const name = model
    ? encodingForModel(model.providerType, model.modelName)
    : DEFAULT_ENCODING;
  if (!name) {
    return estimateTokens(text);
  }
  try {
    return cachedEncodedCount(name, encoding, text);
  } catch {
    // 编码器字符级异常（理论不可达）也兜底——计数在预算热路径上，抛错会击穿调用方
    return estimateTokens(text);
  }
}

// ---------------------------------------------------------------------------
// usage 回读 EMA 校准
// ---------------------------------------------------------------------------

/** EMA 平滑系数（α=0.3：新样本权重三成，单异常样本被历史稀释） */
const EMA_ALPHA = 0.3;
/** 单样本比率 clamp 边界（防异常样本把比率拖出物理合理域） */
const RATIO_MIN = 0.3;
const RATIO_MAX = 3;
/** 校准生效最小样本数（3 样本前 calibrationRatio 恒 1） */
const MIN_CALIBRATION_SAMPLES = 3;

/** EMA 状态（进程内存；持久化面经 calibrationStateSnapshot/
 * loadCalibrationState 出入——落库/回灌在装配面，core 零存储依赖） */
const calibrationMap = new Map<string, { samples: number; ratio: number }>();

/**
 * 记录一条 usage 配对样本并更新该族 EMA 比率（同步，静默拒收无效样本）。
 *
 * 契约（Review Focus 2 样本污染防护，调用方必须遵守）：
 * - `actualTotalInputTokens` 必须传 **uncached 口径总和** =
 *   usage.input_tokens + cache_read_input_tokens +
 *   cache_creation_input_tokens（Anthropic 命名；其余族取等价总和或
 *   直接 input_tokens）。只传 input_tokens 时，缓存命中会使其实际偏小，
 *   比率被系统性往下拖——缓存命中率越高污染越重，校准将反向失真；
 * - `baselineCount` 必须是**同一请求**发送前对同一 payload 的基线计数
 *   （现场配对，countTextTokens 全量口径），跨请求拼凑的样本无效；
 * - baseline/actual 非正或非有限数的样本静默拒收（不计入 EMA）。
 *
 * 单样本比率 = actual / baseline，先 clamp 到 [0.3, 3] 再入 EMA
 * （ratio = ratio × (1-α) + sample × α，α=0.3）——单异常样本至多把
 * 比率移动 30% 权重，不跳变。
 */
export function recordUsageSample(
  familyKey: string,
  baselineCount: number,
  actualTotalInputTokens: number,
): void {
  if (
    !Number.isFinite(baselineCount) ||
    baselineCount <= 0 ||
    !Number.isFinite(actualTotalInputTokens) ||
    actualTotalInputTokens <= 0
  ) {
    return;
  }
  const sample = actualTotalInputTokens / baselineCount;
  const clamped = Math.min(Math.max(sample, RATIO_MIN), RATIO_MAX);
  const state = calibrationMap.get(familyKey);
  if (!state) {
    calibrationMap.set(familyKey, { samples: 1, ratio: clamped });
    return;
  }
  state.samples += 1;
  state.ratio = state.ratio * (1 - EMA_ALPHA) + clamped * EMA_ALPHA;
}

/**
 * 模型族校准比率（≥3 有效样本后生效，未满返回 1 = 纯基线）。请求前
 * 调用则同输入同计数（比率只在响应后经 recordUsageSample 更新，
 * spec「同输入同截断」不变量）。
 */
export function calibrationRatio(familyKey: string): number {
  const state = calibrationMap.get(familyKey);
  if (!state || state.samples < MIN_CALIBRATION_SAMPLES) {
    return 1;
  }
  return state.ratio;
}

// ---------------------------------------------------------------------------
// 校准状态快照/回灌（校准持久化批 Task 1：EMA 状态落库的数据面单源——
// 持久化在装配面（core 零存储依赖纪律），本模块只导出状态的序列化形态
// 与恢复入口）
// ---------------------------------------------------------------------------

/** 校准状态条目（llmCalibration 表行的 core 侧形状：EMA 状态而非样本流水） */
export interface CalibrationStateEntry {
  familyKey: string;
  samples: number;
  ratio: number;
}

/**
 * 导出当前 EMA 状态全量快照（持久化面每采样即写的读侧；顺序=Map 插入
 * 序，仅信息性——消费方按 familyKey upsert）。
 */
export function calibrationStateSnapshot(): CalibrationStateEntry[] {
  return Array.from(calibrationMap.entries(), ([familyKey, state]) => ({
    familyKey,
    samples: state.samples,
    ratio: state.ratio,
  }));
}

/**
 * 回灌 EMA 状态（装配面 init 时 load 一次；**状态恢复语义，绝不走
 * recordUsageSample**——回灌值直写 calibrationMap，samples 原样续接、
 * 不经 clamp/EMA 折算，防「回灌已校准数」的自指收敛与样本计数错位）。
 * - 无效条目静默跳过不炸：familyKey 非非空字符串、samples 非整数/负值/
 *   零/非有限数、ratio 非有限数或越出 clamp 域 [0.3, 3]（EMA 产物恒在
 *   域内，越界即脏数据）——均拒绝；
 * - 同族重复出现以后者为准（直写 upsert）；空数组/undefined 入参为
 *   no-op（持久化首启表空自然从头积累）；
 * - 回灌后 samples<3 仍恒 1（3 样本门槛在 calibrationRatio 读侧，口径
 *   不变）；samples≥3 的比率**立即生效**。
 */
export function loadCalibrationState(
  entries: readonly CalibrationStateEntry[] | undefined,
): void {
  for (const entry of entries ?? []) {
    if (!entry || typeof entry !== "object") continue;
    const { familyKey, samples, ratio } = entry;
    if (typeof familyKey !== "string" || !familyKey) continue;
    if (!Number.isInteger(samples) || samples < 1) continue;
    if (!Number.isFinite(ratio) || ratio < RATIO_MIN || ratio > RATIO_MAX) {
      continue;
    }
    calibrationMap.set(familyKey, { samples, ratio });
  }
}

// ---------------------------------------------------------------------------
// 测试复位
// ---------------------------------------------------------------------------

/**
 * 全量复位（编码缓存/degraded/init 态/EMA 表）。导出面仅供单测消费
 * （模块级单例态的用例间隔离），生产链路勿调。
 */
export function resetTokenCountingForTests(): void {
  encodings.clear();
  degraded = false;
  initPromise = null;
  calibrationMap.clear();
  countCache.clear();
  countCacheChars = 0;
}
