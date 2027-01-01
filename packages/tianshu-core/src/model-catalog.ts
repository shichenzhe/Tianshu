/**
 * 内置模型目录（provider-model §6 项 1b/5，Task 9 批 5）：常见模型 id →
 * contextWindow/价格（USD 每 1M token）/能力（vision/tools）静态表——本地
 * 数据零外部依赖、零网络请求。定位是「DB 显式值的回填层」而非真相源：
 * model 表显式 contextWindow / priceIn·OutPerMTokens 恒优先，目录只在
 * DB 为空时兜底（effectiveContextWindow 四层链 model > 目录 > provider >
 * DEFAULT_CONTEXT_WINDOW）。价格与窗口为收录时点近似值（各厂商页为准），
 * 用户可在模型表单显式覆盖。
 *
 * 运行时覆盖层（C4 批 2026-11-25）：host 侧拉取 OpenAI 兼容 /v1/models
 * 成功后经 registerCatalogOverlay 把远端 id（及上游透出的窗口提示字段）
 * 注册进进程内覆盖层——lookupModelCatalog 逐候选先查覆盖层（字段级
 * 叠加：覆盖层给出字段优先，缺席字段静态表补），再落静态表。core 保持
 * 零网络：拉取在 host（桌面 connectivity / server provider.repository），
 * 网络失败静默不注册——离线行为与本层引入前完全一致。
 *
 * 别名容错（lookupModelCatalog 归一序）：小写/去空白 → ollama 冒号 tag
 * （qwen3:8b → qwen3，含 :latest）→ provider 路径前缀（openai/gpt-4o →
 * gpt-4o）→ 日期后缀（OpenAI gpt-4o-2024-07-18 → gpt-4o；Anthropic 快照
 * 紧凑形 claude-opus-5-5-20261101 → claude-opus-5-5）→ 显式别名表
 * （claude-3-5-sonnet → claude-3-5-sonnet-latest 等市场惯用短名）。
 */
import { DEFAULT_CONTEXT_WINDOW } from "./param-merge";

export interface ModelCatalogEntry {
  /** 上下文窗口（token） */
  contextWindow?: number;
  /** 输入单价（USD / 1M token）；本地模型缺省（≠ 0） */
  priceInPerMTokens?: number;
  /** 输出单价（USD / 1M token） */
  priceOutPerMTokens?: number;
  /** 视觉输入（多模态图片） */
  vision?: boolean;
  /** function-calling / 工具调用 */
  tools?: boolean;
}

/** 目录主体：厂商 API 原生 id 为键（小写） */
const CATALOG: Record<string, ModelCatalogEntry> = {
  // —— DeepSeek ——
  "deepseek-chat": {
    contextWindow: 128_000,
    priceInPerMTokens: 0.27,
    priceOutPerMTokens: 1.1,
    tools: true,
  },
  "deepseek-reasoner": {
    contextWindow: 128_000,
    priceInPerMTokens: 0.55,
    priceOutPerMTokens: 2.19,
    tools: true,
  },
  // —— Kimi（月之暗面）——
  "kimi-k2-instruct": {
    contextWindow: 131_072,
    priceInPerMTokens: 0.6,
    priceOutPerMTokens: 2.5,
    tools: true,
  },
  "kimi-k2-0711-preview": {
    contextWindow: 131_072,
    priceInPerMTokens: 0.6,
    priceOutPerMTokens: 2.5,
    tools: true,
  },
  "kimi-k2-thinking": {
    contextWindow: 262_144,
    priceInPerMTokens: 0.6,
    priceOutPerMTokens: 2.5,
    tools: true,
  },
  "moonshot-v1-8k": {
    contextWindow: 8_192,
    priceInPerMTokens: 1.7,
    priceOutPerMTokens: 1.7,
    tools: true,
  },
  "moonshot-v1-32k": {
    contextWindow: 32_768,
    priceInPerMTokens: 3.4,
    priceOutPerMTokens: 3.4,
    tools: true,
  },
  "moonshot-v1-128k": {
    contextWindow: 131_072,
    priceInPerMTokens: 8.5,
    priceOutPerMTokens: 8.5,
    tools: true,
  },
  // —— 通义千问（Qwen 商用线）——
  "qwen-max": {
    contextWindow: 32_768,
    priceInPerMTokens: 0.24,
    priceOutPerMTokens: 0.92,
    tools: true,
  },
  "qwen-plus": {
    contextWindow: 131_072,
    priceInPerMTokens: 0.08,
    priceOutPerMTokens: 0.28,
    tools: true,
  },
  "qwen-turbo": {
    contextWindow: 131_072,
    priceInPerMTokens: 0.05,
    priceOutPerMTokens: 0.2,
    tools: true,
  },
  "qwen-vl-max": {
    contextWindow: 32_768,
    priceInPerMTokens: 0.28,
    priceOutPerMTokens: 0.85,
    vision: true,
    tools: true,
  },
  "qwen3-max": {
    contextWindow: 262_144,
    priceInPerMTokens: 1.2,
    priceOutPerMTokens: 6,
    tools: true,
  },
  "qwen3-vl-plus": {
    contextWindow: 131_072,
    priceInPerMTokens: 0.28,
    priceOutPerMTokens: 0.85,
    vision: true,
    tools: true,
  },
  // —— 智谱 GLM ——
  "glm-4.6": {
    contextWindow: 200_000,
    priceInPerMTokens: 0.6,
    priceOutPerMTokens: 2.2,
    tools: true,
  },
  "glm-4.5": {
    contextWindow: 131_072,
    priceInPerMTokens: 0.6,
    priceOutPerMTokens: 2.2,
    tools: true,
  },
  "glm-4.5-air": {
    contextWindow: 131_072,
    priceInPerMTokens: 0.1,
    priceOutPerMTokens: 0.4,
    tools: true,
  },
  "glm-4-plus": {
    contextWindow: 131_072,
    priceInPerMTokens: 0.7,
    priceOutPerMTokens: 0.7,
    tools: true,
  },
  "glm-4-flash": {
    contextWindow: 131_072,
    priceInPerMTokens: 0,
    priceOutPerMTokens: 0,
    tools: true,
  },
  "glm-4v-plus": {
    contextWindow: 8_192,
    priceInPerMTokens: 0.14,
    priceOutPerMTokens: 0.14,
    vision: true,
  },
  // —— OpenAI ——
  "gpt-4o": {
    contextWindow: 128_000,
    priceInPerMTokens: 2.5,
    priceOutPerMTokens: 10,
    vision: true,
    tools: true,
  },
  "gpt-4o-mini": {
    contextWindow: 128_000,
    priceInPerMTokens: 0.15,
    priceOutPerMTokens: 0.6,
    vision: true,
    tools: true,
  },
  "gpt-4.1": {
    contextWindow: 1_048_576,
    priceInPerMTokens: 2,
    priceOutPerMTokens: 8,
    vision: true,
    tools: true,
  },
  "gpt-4.1-mini": {
    contextWindow: 1_048_576,
    priceInPerMTokens: 0.4,
    priceOutPerMTokens: 1.6,
    vision: true,
    tools: true,
  },
  "gpt-4.1-nano": {
    contextWindow: 1_048_576,
    priceInPerMTokens: 0.1,
    priceOutPerMTokens: 0.4,
    vision: true,
    tools: true,
  },
  "gpt-5": {
    contextWindow: 400_000,
    priceInPerMTokens: 1.25,
    priceOutPerMTokens: 10,
    vision: true,
    tools: true,
  },
  "gpt-5-mini": {
    contextWindow: 400_000,
    priceInPerMTokens: 0.25,
    priceOutPerMTokens: 2,
    vision: true,
    tools: true,
  },
  "gpt-5.1": {
    contextWindow: 400_000,
    priceInPerMTokens: 1.25,
    priceOutPerMTokens: 10,
    vision: true,
    tools: true,
  },
  "gpt-5-nano": {
    contextWindow: 400_000,
    priceInPerMTokens: 0.05,
    priceOutPerMTokens: 0.4,
    vision: true,
    tools: true,
  },
  o3: {
    contextWindow: 200_000,
    priceInPerMTokens: 2,
    priceOutPerMTokens: 8,
    vision: true,
    tools: true,
  },
  "o4-mini": {
    contextWindow: 200_000,
    priceInPerMTokens: 1.1,
    priceOutPerMTokens: 4.4,
    vision: true,
    tools: true,
  },
  "gpt-4-turbo": {
    contextWindow: 128_000,
    priceInPerMTokens: 10,
    priceOutPerMTokens: 30,
    vision: true,
    tools: true,
  },
  // —— Anthropic ——
  "claude-opus-4-5": {
    contextWindow: 200_000,
    priceInPerMTokens: 5,
    priceOutPerMTokens: 25,
    vision: true,
    tools: true,
  },
  "claude-opus-4-1": {
    contextWindow: 200_000,
    priceInPerMTokens: 15,
    priceOutPerMTokens: 75,
    vision: true,
    tools: true,
  },
  "claude-sonnet-4-5": {
    contextWindow: 200_000,
    priceInPerMTokens: 3,
    priceOutPerMTokens: 15,
    vision: true,
    tools: true,
  },
  "claude-haiku-4-5": {
    contextWindow: 200_000,
    priceInPerMTokens: 1,
    priceOutPerMTokens: 5,
    vision: true,
    tools: true,
  },
  "claude-3-7-sonnet-latest": {
    contextWindow: 200_000,
    priceInPerMTokens: 3,
    priceOutPerMTokens: 15,
    vision: true,
    tools: true,
  },
  "claude-3-5-sonnet-latest": {
    contextWindow: 200_000,
    priceInPerMTokens: 3,
    priceOutPerMTokens: 15,
    vision: true,
    tools: true,
  },
  "claude-3-5-haiku-latest": {
    contextWindow: 200_000,
    priceInPerMTokens: 0.8,
    priceOutPerMTokens: 4,
    tools: true,
  },
  // —— Anthropic 现役模型（CW 批，2026-12-31 收录）：窗口/能力取自厂商
  // Models Overview 的 Current Models 表（均为 100 万窗口、vision/tools
  // 全开）。价格同处写明的照录；Opus 4.6 / 4.7、Sonnet 4.6 三条的参考
  // 没写价格，取公开发布价。Haiku 5.5 超过 10 万 token 的部分单价是
  // 5 倍，目录只有一档，录 10 万以内那档。按新到旧排列。
  "claude-opus-5-5": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 4,
    priceOutPerMTokens: 20,
    vision: true,
    tools: true,
  },
  "claude-opus-5": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 5,
    priceOutPerMTokens: 25,
    vision: true,
    tools: true,
  },
  "claude-opus-4-8": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 5,
    priceOutPerMTokens: 25,
    vision: true,
    tools: true,
  },
  "claude-opus-4-7": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 5,
    priceOutPerMTokens: 25,
    vision: true,
    tools: true,
  },
  "claude-opus-4-6": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 5,
    priceOutPerMTokens: 25,
    vision: true,
    tools: true,
  },
  "claude-sonnet-5-5": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 2,
    priceOutPerMTokens: 10,
    vision: true,
    tools: true,
  },
  "claude-sonnet-5": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 2,
    priceOutPerMTokens: 10,
    vision: true,
    tools: true,
  },
  "claude-sonnet-4-6": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 3,
    priceOutPerMTokens: 15,
    vision: true,
    tools: true,
  },
  "claude-haiku-5-5": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 0.1,
    priceOutPerMTokens: 0.5,
    vision: true,
    tools: true,
  },
  "claude-fable-5-2": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 8,
    priceOutPerMTokens: 40,
    vision: true,
    tools: true,
  },
  "claude-mythos-5-2": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 8,
    priceOutPerMTokens: 40,
    vision: true,
    tools: true,
  },
  "claude-fable-5-1": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 10,
    priceOutPerMTokens: 50,
    vision: true,
    tools: true,
  },
  "claude-mythos-5-1": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 10,
    priceOutPerMTokens: 50,
    vision: true,
    tools: true,
  },
  "claude-fable-5": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 10,
    priceOutPerMTokens: 50,
    vision: true,
    tools: true,
  },
  "claude-mythos-5": {
    contextWindow: 1_000_000,
    priceInPerMTokens: 10,
    priceOutPerMTokens: 50,
    vision: true,
    tools: true,
  },
  // —— Google Gemini ——
  "gemini-3-pro-preview": {
    contextWindow: 1_048_576,
    priceInPerMTokens: 2,
    priceOutPerMTokens: 12,
    vision: true,
    tools: true,
  },
  "gemini-2.5-pro": {
    contextWindow: 1_048_576,
    priceInPerMTokens: 1.25,
    priceOutPerMTokens: 10,
    vision: true,
    tools: true,
  },
  "gemini-2.5-flash": {
    contextWindow: 1_048_576,
    priceInPerMTokens: 0.3,
    priceOutPerMTokens: 2.5,
    vision: true,
    tools: true,
  },
  "gemini-2.5-flash-lite": {
    contextWindow: 1_048_576,
    priceInPerMTokens: 0.1,
    priceOutPerMTokens: 0.4,
    vision: true,
    tools: true,
  },
  "gemini-2.0-flash": {
    contextWindow: 1_048_576,
    priceInPerMTokens: 0.1,
    priceOutPerMTokens: 0.4,
    vision: true,
    tools: true,
  },
  "gemini-1.5-pro": {
    contextWindow: 2_097_152,
    priceInPerMTokens: 1.25,
    priceOutPerMTokens: 5,
    vision: true,
    tools: true,
  },
  "gemini-1.5-flash": {
    contextWindow: 1_048_576,
    priceInPerMTokens: 0.075,
    priceOutPerMTokens: 0.3,
    vision: true,
    tools: true,
  },
  // —— Ollama / 本地开源系（无价格；窗口为常用发行默认，量化变体同基）——
  qwen3: { contextWindow: 131_072, tools: true },
  "qwen3-coder": { contextWindow: 262_144, tools: true },
  "qwen2.5": { contextWindow: 131_072, tools: true },
  "deepseek-r1": { contextWindow: 131_072 },
  llama3: { contextWindow: 8_192 },
  "llama3.1": { contextWindow: 128_000, tools: true },
  "llama3.2": { contextWindow: 128_000, tools: true },
  "llama3.3": { contextWindow: 128_000, tools: true },
  "llama4-scout": { contextWindow: 10_485_760, tools: true },
  mistral: { contextWindow: 32_768, tools: true },
  "mistral-nemo": { contextWindow: 128_000, tools: true },
  gemma3: { contextWindow: 128_000, vision: true },
  gemma2: { contextWindow: 8_192 },
  phi4: { contextWindow: 16_384 },
};

/** 市场惯用短名 → 目录键（显式别名，归一序兜底前命中） */
const ALIASES: Record<string, string> = {
  "claude-3-5-sonnet": "claude-3-5-sonnet-latest",
  "claude-3-5-haiku": "claude-3-5-haiku-latest",
  "claude-3-7-sonnet": "claude-3-7-sonnet-latest",
  "claude-sonnet-4": "claude-sonnet-4-5",
  "claude-haiku-4": "claude-haiku-4-5",
  "claude-opus-4": "claude-opus-4-1",
  "deepseek-v3": "deepseek-chat",
  "deepseek-v3.1": "deepseek-chat",
  "deepseek-v3.2": "deepseek-chat",
  "kimi-k2": "kimi-k2-instruct",
  "gemini-3-pro": "gemini-3-pro-preview",
};

/** OpenAI 日期后缀（gpt-4o-2024-07-18 → gpt-4o） */
const DATE_SUFFIX = /-(20\d{2})-(\d{2})-(\d{2})$/;

/**
 * Anthropic 快照紧凑日期后缀（claude-opus-5-5-20261101 → claude-opus-5-5）：
 * Anthropic 快照 id 的日期无连字符，与 OpenAI 形不同（CW 批收录现役
 * Claude 时补）；与 OpenAI 形互斥（年后的字符是「-」还是数字）。
 */
const DATE_SUFFIX_COMPACT = /-(20\d{2})(\d{2})(\d{2})$/;

/** 归一候选序：原值 → 剥冒号 tag → 剥路径前缀 → 剥日期后缀（逐级再试）→ 别名表展开；导出供测试 */
export function candidatesOf(rawModelId: string): string[] {
  const id = rawModelId.trim().toLowerCase();
  if (!id) {
    return [];
  }
  const out = [id];
  // ollama tag：qwen3:8b / qwen3:latest → qwen3
  const colon = id.split(":")[0];
  if (colon && colon !== id) {
    out.push(colon);
  }
  out.push(...pathPrefixOf(id));
  return expandAliases(stripDateSuffixes(out));
}

/**
 * provider 路径前缀：openai/gpt-4o → gpt-4o（vLLM/LiteLLM 风格），剥完再试一次
 * 冒号 tag。以 / 结尾的 id 剥出的是空串——不压候选（与抽出本函数之前等价）
 */
function pathPrefixOf(id: string): string[] {
  if (!id.includes("/")) {
    return [];
  }
  const slash = id.slice(id.lastIndexOf("/") + 1);
  if (!slash) {
    return [];
  }
  const slashColon = slash.split(":")[0];
  return slashColon && slashColon !== slash ? [slash, slashColon] : [slash];
}

/** 日期后缀：对已有候选各试一次 OpenAI 形与 Anthropic 快照紧凑形（互斥），剥出的基座 id 追加在后 */
function stripDateSuffixes(candidates: string[]): string[] {
  const out = [...candidates];
  for (const base of candidates) {
    if (DATE_SUFFIX.test(base)) {
      out.push(base.replace(DATE_SUFFIX, ""));
    }
    if (DATE_SUFFIX_COMPACT.test(base)) {
      out.push(base.replace(DATE_SUFFIX_COMPACT, ""));
    }
  }
  return out;
}

/** 别名表逐候选展开（claude-3-5-sonnet → …-latest），同一别名只加一次 */
function expandAliases(candidates: string[]): string[] {
  const out = [...candidates];
  for (const base of candidates) {
    const aliased = ALIASES[base];
    if (aliased && !out.includes(aliased)) {
      out.push(aliased);
    }
  }
  return out;
}

/**
 * 运行时覆盖层（C4）：host 拉 /models 成功后注册的进程内增补条目。
 * 键为归一化（trim + 小写）的远端模型 id；多次注册不同 key 累积（多
 * provider 并存）、同 key 后写覆盖（再次拉到即刷新）——目录是尽力
 * 而为的知识层，上游下架旧 id 残留无害。
 */
let overlayEntries: Record<string, ModelCatalogEntry> | null = null;

/** 注册键归一：与 lookupModelCatalog 首级候选同口径（trim + 小写） */
function normalizeOverlayKey(modelId: string): string | null {
  const key = modelId.trim().toLowerCase();
  return key || null;
}

/** 条目净化：剥除值为 undefined 的字段（不让显式 undefined 杀伤静态表同名字段的叠加语义） */
function sanitizeEntry(entry: ModelCatalogEntry): ModelCatalogEntry {
  const clean: ModelCatalogEntry = {};
  for (const [field, value] of Object.entries(entry)) {
    if (value !== undefined) {
      clean[field as keyof ModelCatalogEntry] = value;
    }
  }
  return clean;
}

/**
 * 注册运行时覆盖层条目（C4）：host 侧拉取 OpenAI 兼容 /v1/models 成功后
 * 调用（桌面 connectivity.listRemoteModels / server provider.repository
 * fetchUpstreamModels）；网络失败静默不注册（离线零变化）。纯同步、零
 * 网络——本模块不发起任何请求。
 */
export function registerCatalogOverlay(
  entries: Record<string, ModelCatalogEntry>,
): void {
  if (!overlayEntries) {
    overlayEntries = {};
  }
  for (const [rawKey, rawEntry] of Object.entries(entries)) {
    const key = normalizeOverlayKey(rawKey);
    if (!key || rawEntry === null || typeof rawEntry !== "object") {
      continue;
    }
    overlayEntries[key] = sanitizeEntry(rawEntry);
  }
}

/** 清空覆盖层（测试复位 / provider 全量重置用）：静态行为完全还原 */
export function clearCatalogOverlay(): void {
  overlayEntries = null;
}

/** /models 行窗口提示字段（各家 OpenAI 兼容实现的非标透出，收录时点；
 * Anthropic 官方 API 的原生字段名也在列——新字段只追加在表末尾，既有
 * 字段的取值次序不变） */
const WINDOW_HINT_FIELDS = [
  "context_length", // OpenRouter / one-api 系
  "max_model_len", // vLLM
  "max_context_length", // LM Studio
  "inputTokenLimit", // Gemini v1beta（驼峰原生字段名）
  "max_input_tokens", // Anthropic Models API 的 /v1/models 行原生字段名
] as const;

/** 十进制纯数字串（trim 后校验；Gemini int64 REST 形态是字符串） */
const DECIMAL_STRING = /^\d+(\.\d+)?$/;

/**
 * /models 行 → 窗口提示提取（C4）：按字段表探测首个可解析正数——
 * number 须 finite 且 > 0；字符串仅收十进制纯数字（review Fix 3 收窄：
 * 不做 Number() 全量强转，布尔 true→1、"0x20000"→131072 等病态输入
 * 拒收）；其余类型/非正数返回 undefined（存在性条目照旧）。
 */
export function contextWindowHintOf(
  row: Record<string, unknown>,
): number | undefined {
  for (const field of WINDOW_HINT_FIELDS) {
    const raw = row[field];
    if (typeof raw === "number") {
      if (Number.isFinite(raw) && raw > 0) {
        return raw;
      }
      continue;
    }
    if (typeof raw === "string" && DECIMAL_STRING.test(raw.trim())) {
      const value = Number(raw);
      if (value > 0) {
        return value;
      }
    }
  }
  return undefined;
}

/**
 * 远端模型清单 → 覆盖层条目（C4 host 侧拉取后注册的纯映射，桌面/server
 * 单份共用）：每个 id 落存在性条目（{} —— /v1/models 不回价格/能力，仅
 * 标记「该 id 在此 provider 有效」），上游透出窗口提示字段时携带
 * contextWindow（vLLM/LM Studio/Gemini 系有值，Anthropic Models API 的
 * `max_input_tokens` 也在列——CW6；lookup 时字段级叠加静态表，未知 id 即得
 * 真实窗口而非 DEFAULT 兜底）。
 */
export function catalogOverlayFromRemoteModels(
  models: ReadonlyArray<{ modelId: string; contextWindow?: number }>,
): Record<string, ModelCatalogEntry> {
  const overlay: Record<string, ModelCatalogEntry> = {};
  for (const model of models) {
    const key = normalizeOverlayKey(model.modelId);
    if (!key) {
      continue;
    }
    overlay[key] =
      model.contextWindow !== undefined && model.contextWindow > 0
        ? { contextWindow: model.contextWindow }
        : {};
  }
  return overlay;
}

/** 目录查找（含别名容错 + 运行时覆盖层）；未收录返回 undefined */
export function lookupModelCatalog(
  modelId: string,
): ModelCatalogEntry | undefined {
  // 全候选扫描（review Fix 1）：overlay 命中不提前返回——空条目/缺字段
  // 由后续候选的静态命中补齐（llama3:latest 空 overlay + 静态 llama3 →
  // 照旧 8192，不再屏蔽降级 {}）。同侧多候选命中时早候选字段优先
  // （fillMissingFields：已收集字段保留，后命中只补缺）
  let staticEntry: ModelCatalogEntry | undefined;
  let overlayEntry: ModelCatalogEntry | undefined;
  for (const candidate of candidatesOf(modelId)) {
    const overlayHit = overlayEntries?.[candidate];
    if (overlayHit) {
      overlayEntry = overlayEntry
        ? fillMissingFields(overlayEntry, overlayHit)
        : overlayHit;
    }
    const staticHit = CATALOG[candidate];
    if (staticHit) {
      staticEntry = staticEntry
        ? fillMissingFields(staticEntry, staticHit)
        : staticHit;
    }
  }
  if (!overlayEntry && !staticEntry) {
    return undefined;
  }
  // 字段级叠加：覆盖层给出字段赢，缺席字段静态表补（条目经注册期净化/
  // 静态表恒定义，无 undefined 值键混入）
  return { ...staticEntry, ...overlayEntry };
}

/** 同侧多候选命中合并：target 已有字段保留，src 只补缺（早候选优先） */
function fillMissingFields(
  target: ModelCatalogEntry,
  src: ModelCatalogEntry,
): ModelCatalogEntry {
  return { ...src, ...target };
}

/**
 * 工具调用能力谓词（B2 批 Task 3，C4 catalog tools 字段路由到装配面）：
 * 仅显式 `tools === false` 才判否（装配面禁注入工具组），其余——显式
 * true / 已收录未声明（undefined）/ 未收录（含空串与纯空白名，lookup
 * 返回 undefined）——一律 true，零拦截。语义对齐 B4 vision 告警裁定
 * 「只有显式否定才动作」：undefined（已收录未声明）≠ 不支持，未收录
 * =「完全不知道」更不误杀。直查形态（内调 lookupModelCatalog）而非
 * entry 参：四个装配面（desktop chat.service / 成员循环 / graph-executor
 * / server chat-runner）手头都只有模型名串，无持有 entry 的调用方。
 */
export function modelSupportsTools(modelName: string): boolean {
  return lookupModelCatalog(modelName)?.tools !== false;
}

/**
 * 生效上下文窗口四层兜底（Task 9 批 5 起）：model 显式 > 内置目录 >
 * provider 级默认 > DEFAULT_CONTEXT_WINDOW = 131_072。目录层先于 provider
 * ——目录值是按模型 id 的精确知识，provider 级是整服务商的粗默认。
 */
export function effectiveContextWindow(
  modelId: string,
  modelWindow: number | null | undefined,
  providerWindow: number | null | undefined,
): number {
  return (
    modelWindow ??
    lookupModelCatalog(modelId)?.contextWindow ??
    providerWindow ??
    DEFAULT_CONTEXT_WINDOW
  );
}
