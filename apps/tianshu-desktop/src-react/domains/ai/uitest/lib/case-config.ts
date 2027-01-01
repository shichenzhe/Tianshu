// src-react/domains/ai/uitest/lib/case-config.ts
/**
 * 用例配置草稿的纯函数（DR 批3 Task 8；规格 DR45、DR73，裁定 B3-12）：
 * testCase.configJson 文本 ↔ 宽松形态的草稿 CaseConfigDraft——数值字段都是
 * 字符串、表格行带 id。配置标签页（Task 11）、保存链（Task 13）与运行结果页
 * （Task 14）只跟这里打交道。三条约定：
 * - 只改已知键、未知键原样透传：顶层的进 draft.extra，写回时先铺它；规则行
 *   同理——行上的未知键与 respond 里表单不出的 headers / bodyBase64 / 未知键
 *   收进行上的 extra（以 respond 为键收），写回时先铺 extra 再铺表单字段。
 *   core 的 parseCaseConfig 会剥未知键，所以 extra 取自原文、不取它的返回值。
 * - 「未设置」不落键：stopOnFailure 只在 false 时落（true 是运行时缺省）、
 *   retryCount 只在非 "0" 时落（空串按 "0"）、两个开关只在 true 时落、语言与
 *   时区去首尾空格后非空才落、视口在 viewportPreset 不是 "default" 时落；
 *   规则行按 mode 落 respond（状态码、延时、响应体合法 / 非空才落）或 abort。
 *   ai 段（批 4，AJ1/AJ27）同款口径：reviewEnabled 只在 true 时落
 *   ai.review.enabled、modelId 是正整数才落（null 与 0 都不落——core schema
 *   int().min(1)）、三处全空不落 ai 键。
 * - {} 与 null 等价：比较一律经 normalizeConfigJson（键排序后的紧凑 JSON，
 *   已知键的空容器当没设置），configJsonToWire 拿「库内值解成草稿再写回」的
 *   文本作比较基准，只在与它归一后不同才给出发送的文本——没配过配置的用例
 *   每次保存不会多出一版。
 * 读：parseCaseConfig 抛错或顶层不是对象，整份标成 brokenRaw（表单不可
 * 编辑，Task 11 据此出说明；保存时也不发 configJson）。写：configDraftToJson
 * 的前置是 validateConfigDraft 回空——不合法的数值在这里只是不落键（防御），
 * 报错归校验。空行不进 JSON：变量行名称与值都空、规则行地址与其余都空
 * （状态码的缺省 200 不算填了——表单「添加规则」的新行就带着它；中断方式选了
 * 非缺省值算填了）、数据集行一个键都落不下（空格是 undefined，DR 批3 Task 11
 * 控制器裁定）。
 * 行 id 是确定的：读出时变量行按名称（"var:<名称>"）、规则行按下标
 * （"mock:<下标>"）——同一个 JSON 两次解出的草稿深等（页面用「草稿对基准
 * 深不等」判脏，基准每次渲染都从用例行重算）；newRowId()（随机）只给用户
 * 在表单里新加的行。
 * 校验（validateConfigDraft）可带基准草稿（DR 批3 终审修复波 C-01）：
 * {"a":""}、{"a":[]}、{"":"x"} 是 core 收、运行时合法的形态，读出草稿就带
 * varValueRequired / varNameRequired——与基准里同 id 的行深等（列：下标相同
 * 且列名相同）的行 / 列，名称、值、格式三类不报；重名类与「有值却没起名的
 * 列」不滤（滤掉会静默丢数据）。变量名与数据集列名还受格式校验（C-03：
 * 运行时只认 ${\w+}，nameInvalid）。
 * 零 React 依赖；一律不改入参。
 */
import {
  parseCaseConfig,
  type UitestCaseConfig,
  type UitestNetMock,
} from "@tianshu/core/uitest/schema";

export interface ConfigVarRow {
  id: string;
  name: string;
  values: string[];
  /** 原文里值是数组（供 loop over 遍历——core 只认数组）——写回落数组；
   *  表单「再加一个值」时置 true，之后不必改回 false（保持数组才不影响
   *  loop over） */
  isArray: boolean;
}
/** 列由用户添加。rows[i] 与 columns 等长：格是 undefined 表示这一行不带这个
 *  变量（写回时省略这个键——补成空串会把盖在下面的同名变量盖成空）。配置
 *  表单（Task 11）里空着的格、用户清空的格都是 undefined，从不写空串；空串
 *  只来自库内原文，没被用户动过的格照写 */
export interface ConfigDatasetDraft {
  columns: string[];
  rows: (string | undefined)[][];
}
export type ConfigMockMethod = "" | NonNullable<UitestNetMock["method"]>;
export interface ConfigNetMockRow {
  id: string;
  urlPattern: string;
  method: ConfigMockMethod; // "" = 任意方法（不落键）
  mode: "respond" | "abort";
  status: string; // respond 模式
  body: string;
  delayMs: string;
  abortMode: NonNullable<UitestNetMock["abort"]>;
  times: string;
  /** 表单不出、原样保留的部分：行上的未知键，以及 respond 里表单不出的键
   *  （headers、bodyBase64 及未知键——以 respond 为键收）。写回时先铺它再铺表单字段 */
  extra: Record<string, unknown>;
}
/** AI 判定辅助段（批 4，AJ1/AJ27）的草稿形态：两个 modelId 都是 model 表
 *  行 id（null = 跟随全局默认，写回不落键）；reviewEnabled 只有显式 true
 *  才落 ai.review.enabled */
export interface CaseAiDraft {
  reviewEnabled: boolean;
  reviewModelId: number | null;
  assertModelId: number | null;
}
export interface CaseConfigDraft {
  stopOnFailure: boolean; // 表单开关「失败即停」；true 是运行时缺省，不落键
  retryCount: string; // "0" | "1" | "2"；空草稿是 "0"，空串按 "0" 处理
  stepScreenshots: boolean;
  viewportPreset: string; // "default" | "<宽>x<高>"（见 VIEWPORT_PRESETS）| "custom"
  /** 当前视口的宽高（十进制文本）：预设时是预设的尺寸、缺省是 1280×720，
   *  自定义时写回按它们落——表单从预设切到「自定义」时输入框里有现成的值 */
  viewportWidth: string;
  viewportHeight: string;
  locale: string;
  timezone: string;
  vars: ConfigVarRow[];
  datasets: ConfigDatasetDraft;
  netMocks: ConfigNetMockRow[];
  harReplay: boolean;
  /** AI 判定辅助段（批 4）：复核开关与两个模型选择——全「未设置」时写回
   *  不落 ai 键（形态见 CaseAiDraft） */
  ai: CaseAiDraft;
  /** 表单盖不住的键，原样透传 */
  extra: Record<string, unknown>;
  /** 库里的 configJson 解析不了时的原文；正常是 null（此时表单不可编辑，Task 11 据此出说明） */
  brokenRaw: string | null;
}
export interface ConfigIssue {
  /** 出问题的行 id（变量行 / 规则行）；数据集的列没有 id——格式不对的列用
   *  "column:<下标>"（终审修复波 C-03），其余两条列级校验项不带 rowId */
  rowId?: string;
  messageKey: ConfigIssueKey; // "uitest:config.issue.<名>"
}

/** 视口预设下拉里 "default" 之外的六项（"default" 是不带 viewport 键时的
 *  运行时缺省 1280×720——与其中第一项运行时等值，只是不落键） */
export const VIEWPORT_PRESETS: readonly {
  key: string;
  width: number;
  height: number;
}[] = [
  { key: "1280x720", width: 1280, height: 720 },
  { key: "1366x768", width: 1366, height: 768 },
  { key: "1440x900", width: 1440, height: 900 },
  { key: "1920x1080", width: 1920, height: 1080 },
  { key: "390x844", width: 390, height: 844 },
  { key: "768x1024", width: 768, height: 1024 },
];

const DEFAULT_PRESET = "default";
const CUSTOM_PRESET = "custom";
/** 运行时缺省视口（主进程 CONTEXT_VIEWPORT）——不带 viewport 键时的宽高 */
const DEFAULT_VIEWPORT = { width: 1280, height: 720 } as const;
/** 新行切到「中断」时的缺省中断方式（respond 行读不出 abort，先给个合法值） */
const DEFAULT_ABORT_MODE = "connectionrefused";
/** 已知的十一个顶层键（core UitestCaseConfig——那边加键时这里要跟） */
const KNOWN_KEYS = [
  "vars",
  "datasets",
  "netMocks",
  "viewport",
  "locale",
  "timezone",
  "stopOnFailure",
  "retryCount",
  "harReplay",
  "stepScreenshots",
  "ai",
] as const;
/** 其中值是容器的三个键：空容器（没键的 vars、没元素的 datasets / netMocks）
 *  草稿表达不了，归一时当没设置 */
const CONTAINER_KEYS: readonly string[] = ["vars", "datasets", "netMocks"];
const MOCK_ROW_KEYS = [
  "urlPattern",
  "method",
  "respond",
  "abort",
  "times",
] as const;
/** respond 里表单出的三个键——其余的进行上的 extra.respond */
const MOCK_RESPOND_FORM_KEYS = ["status", "body", "delayMs"] as const;
const RETRY_VALUES = ["0", "1", "2"];

/** 校验文案键（Task 11 的表单按它出文案；config-form 的 FIELD_OF_ISSUE 与它
 *  经 ConfigIssueKey 绑定——终审修复波 C-08） */
const ISSUE = {
  varNameRequired: "uitest:config.issue.varNameRequired",
  varValueRequired: "uitest:config.issue.varValueRequired",
  varNameDuplicate: "uitest:config.issue.varNameDuplicate",
  datasetColumnDuplicate: "uitest:config.issue.datasetColumnDuplicate",
  datasetColumnNameRequired: "uitest:config.issue.datasetColumnNameRequired",
  nameInvalid: "uitest:config.issue.nameInvalid",
  mockUrlRequired: "uitest:config.issue.mockUrlRequired",
  mockStatusRange: "uitest:config.issue.mockStatusRange",
  mockDelayInvalid: "uitest:config.issue.mockDelayInvalid",
  mockTimesInvalid: "uitest:config.issue.mockTimesInvalid",
  viewportInvalid: "uitest:config.issue.viewportInvalid",
  retryInvalid: "uitest:config.issue.retryInvalid",
  aiReviewModelInvalid: "uitest:config.issue.aiReviewModelInvalid",
  aiAssertModelInvalid: "uitest:config.issue.aiAssertModelInvalid",
} as const;

export type ConfigIssueKey = (typeof ISSUE)[keyof typeof ISSUE];

/** 变量名 / 数据集列名的格式（C-03）：运行时插值只认 ${\w+}，数据集的列名在
 *  运行时就是变量名 */
const NAME_RE = /^\w+$/;
/** 格式不对的列在校验项上的 rowId 前缀（列没有 id；后跟列下标） */
const COLUMN_ID_PREFIX = "column:";

export function emptyConfigDraft(): CaseConfigDraft {
  return {
    stopOnFailure: true,
    retryCount: "0",
    stepScreenshots: false,
    viewportPreset: DEFAULT_PRESET,
    viewportWidth: String(DEFAULT_VIEWPORT.width),
    viewportHeight: String(DEFAULT_VIEWPORT.height),
    locale: "",
    timezone: "",
    vars: [],
    datasets: { columns: [], rows: [] },
    netMocks: [],
    harReplay: false,
    ai: { reviewEnabled: false, reviewModelId: null, assertModelId: null },
    extra: {},
    brokenRaw: null,
  };
}

export function newRowId(): string {
  return crypto.randomUUID();
}

// ---------- 小工具 ----------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 往 Record 里落一个自有键——不用赋值：键名是 "__proto__" 时赋值改的是
 *  原型、键落不下来（变量名 / 列名 / 未知键都来自用户或原文） */
function setOwnKey(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function omitKeys(
  record: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(record)) {
    if (!keys.includes(key)) setOwnKey(out, key, record[key]);
  }
  return out;
}

/** 非负整数的十进制文本 → 数值；不是（空串、带符号 / 小数 / 空白 / 非数字 /
 *  超出安全整数）回 null */
function parseUint(text: string): number | null {
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
}

function parsePositiveInt(text: string): number | null {
  const value = parseUint(text);
  return value !== null && value >= 1 ? value : null;
}

/** 状态码：100–599 的整数（core schema 同界） */
function parseStatus(text: string): number | null {
  const value = parseUint(text);
  return value !== null && value >= 100 && value <= 599 ? value : null;
}

/** 「未设置不落键」——值为 undefined 的键不写 */
function put(out: Record<string, unknown>, key: string, value: unknown): void {
  if (value !== undefined) out[key] = value;
}

/** 解析不出的数值（null）也当「不落」——写回面对不合法的输入只是防御 */
function orUndefined(value: number | null): number | undefined {
  return value === null ? undefined : value;
}

function issue(messageKey: ConfigIssueKey, rowId?: string): ConfigIssue {
  return rowId === undefined ? { messageKey } : { rowId, messageKey };
}

// ---------- 读：configJson → 草稿 ----------

type ConfigRead =
  | { kind: "empty" }
  | { kind: "broken" }
  | { kind: "ok"; cfg: UitestCaseConfig; raw: Record<string, unknown> };

/** 不抛：null / 空串是 empty；不是合法 JSON、顶层不是对象或过不了 core 的
 *  schema 都是 broken；成功时 cfg 是校验后的对象（已知键从这里取）、raw 是
 *  原文（未知键从这里取——cfg 已被 zod 剥过） */
function readConfig(json: string | null): ConfigRead {
  if (json === null || json === "") return { kind: "empty" };
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return { kind: "broken" };
  }
  if (!isRecord(raw)) return { kind: "broken" };
  try {
    const cfg = parseCaseConfig(json);
    return cfg === null ? { kind: "empty" } : { kind: "ok", cfg, raw };
  } catch {
    return { kind: "broken" };
  }
}

function presetKey(width: number, height: number): string {
  const preset = VIEWPORT_PRESETS.find(
    (item) => item.width === width && item.height === height,
  );
  return preset?.key ?? CUSTOM_PRESET;
}

/** 没带 viewport 键是 "default"（哪怕尺寸恰是某个预设的——落不落键是两回事） */
function viewportDraft(
  viewport: UitestCaseConfig["viewport"],
): Pick<
  CaseConfigDraft,
  "viewportPreset" | "viewportWidth" | "viewportHeight"
> {
  const { width, height } = viewport ?? DEFAULT_VIEWPORT;
  return {
    viewportPreset:
      viewport === undefined ? DEFAULT_PRESET : presetKey(width, height),
    viewportWidth: String(width),
    viewportHeight: String(height),
  };
}

/** 变量行 id 按名称派生（对象的键唯一，所以不会撞）；值是数组就记成 isArray */
function varsDraft(vars: UitestCaseConfig["vars"]): ConfigVarRow[] {
  return Object.entries(vars ?? {}).map(([name, value]) => ({
    id: `var:${name}`,
    name,
    values: typeof value === "string" ? [value] : [...value],
    isArray: typeof value !== "string",
  }));
}

/** 列按首次出现的顺序收齐；源里缺的格是 undefined */
function datasetsDraft(
  records: NonNullable<UitestCaseConfig["datasets"]>,
): ConfigDatasetDraft {
  const index = new Map<string, number>();
  for (const record of records) {
    for (const key of Object.keys(record)) {
      if (!index.has(key)) index.set(key, index.size);
    }
  }
  const columns = [...index.keys()];
  const rows = records.map((record) => {
    const cells: (string | undefined)[] = columns.map(() => undefined);
    for (const [key, value] of Object.entries(record)) {
      const at = index.get(key);
      if (at !== undefined) cells[at] = value;
    }
    return cells;
  });
  return { columns, rows };
}

/** 规则行 id 按下标派生 */
function mocksDraft(
  mocks: UitestNetMock[],
  rawMocks: unknown,
): ConfigNetMockRow[] {
  const rawList: unknown[] = Array.isArray(rawMocks) ? rawMocks : [];
  return mocks.map((mock, i) => mockDraft(mock, rawList[i], i));
}

/** respond 的延时 → 草稿文本（没带是空串） */
function delayText(respond: UitestNetMock["respond"]): string {
  return respond !== undefined && respond.delayMs !== undefined
    ? String(respond.delayMs)
    : "";
}

function mockDraft(
  mock: UitestNetMock,
  rawMock: unknown,
  index: number,
): ConfigNetMockRow {
  const respond = mock.respond;
  return {
    id: `mock:${index}`,
    urlPattern: mock.urlPattern,
    method: mock.method ?? "",
    mode: respond !== undefined ? "respond" : "abort",
    status: respond === undefined ? "" : String(respond.status),
    body: respond?.body ?? "",
    delayMs: delayText(respond),
    abortMode: mock.abort ?? DEFAULT_ABORT_MODE,
    times: mock.times === undefined ? "" : String(mock.times),
    extra: mockExtra(mock, rawMock),
  };
}

/** 规则行里表单不出的部分：行上的未知键；respond 里 headers / bodyBase64
 *  与未知键（以 respond 为键收——HAR 转出来的规则带 bodyBase64，丢了会改变
 *  被桩的响应） */
function mockExtra(
  mock: UitestNetMock,
  rawMock: unknown,
): Record<string, unknown> {
  const raw = isRecord(rawMock) ? rawMock : {};
  const extra = omitKeys(raw, MOCK_ROW_KEYS);
  const respondExtra =
    mock.respond !== undefined && isRecord(raw.respond)
      ? omitKeys(raw.respond, MOCK_RESPOND_FORM_KEYS)
      : {};
  // respond 里没有表单不出的键就不挂空的 respond
  if (Object.keys(respondExtra).length > 0) extra.respond = respondExtra;
  return extra;
}

/** 批 2 遗留补落（批 4 起有消费者——本文件草稿读侧的判读入口）：用例级
 *  AI 视觉复核开关判读——只有显式 true 为开（缺段 / 非 true 都按关） */
export function aiReviewEnabled(config: UitestCaseConfig | null): boolean {
  return config?.ai?.review?.enabled === true;
}

/** ai 段 → 草稿（读侧）：enabled 的判读走 aiReviewEnabled 单份（只有显式
 *  true 是开）；modelId 缺段按 null（跟随全局默认） */
function aiDraftFromConfig(cfg: UitestCaseConfig): CaseAiDraft {
  return {
    reviewEnabled: aiReviewEnabled(cfg),
    reviewModelId: cfg.ai?.review?.modelId ?? null,
    assertModelId: cfg.ai?.assertModelId ?? null,
  };
}

function draftFromParsed(
  cfg: UitestCaseConfig,
  raw: Record<string, unknown>,
): CaseConfigDraft {
  return {
    ...emptyConfigDraft(),
    stopOnFailure: cfg.stopOnFailure !== false,
    retryCount: cfg.retryCount === undefined ? "0" : String(cfg.retryCount),
    stepScreenshots: cfg.stepScreenshots === true,
    harReplay: cfg.harReplay === true,
    ...viewportDraft(cfg.viewport),
    locale: cfg.locale ?? "",
    timezone: cfg.timezone ?? "",
    vars: varsDraft(cfg.vars),
    datasets: datasetsDraft(cfg.datasets ?? []),
    netMocks: mocksDraft(cfg.netMocks ?? [], raw.netMocks),
    ai: aiDraftFromConfig(cfg),
    extra: omitKeys(raw, KNOWN_KEYS),
  };
}

export function configDraftFromJson(json: string | null): CaseConfigDraft {
  const read = readConfig(json);
  if (read.kind === "empty") return emptyConfigDraft();
  if (read.kind === "broken") return { ...emptyConfigDraft(), brokenRaw: json };
  return draftFromParsed(read.cfg, read.raw);
}

// ---------- 校验 ----------

/** 一行至多一条：先名称（空 → 格式）、再值、再重名 */
function varIssues(rows: ConfigVarRow[]): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (isBlankVarRow(row)) continue;
    if (row.name === "") {
      issues.push(issue(ISSUE.varNameRequired, row.id));
    } else if (!NAME_RE.test(row.name)) {
      issues.push(issue(ISSUE.nameInvalid, row.id));
    } else if (row.values.every((value) => value === "")) {
      issues.push(issue(ISSUE.varValueRequired, row.id));
    } else if (seen.has(row.name)) {
      issues.push(issue(ISSUE.varNameDuplicate, row.id));
    }
    seen.add(row.name);
  }
  return issues;
}

/** 有值却没起名的列的下标（写回时空名列连同它的值一起被丢掉，所以要报）。
 *  格是 undefined 才算没值——"" 是带一个空值（变量行 varNameRequired 的同款
 *  守卫）；校验项 datasetColumnNameRequired 与表单标列头共用这一判据 */
export function unnamedValueColumns(datasets: ConfigDatasetDraft): number[] {
  return datasets.columns
    .map((name, index) => ({ name, index }))
    .filter(
      ({ name, index }) =>
        name === "" &&
        datasets.rows.some((cells) => cells[index] !== undefined),
    )
    .map(({ index }) => index);
}

/** 列名重复（每个重名的列从第二个起一条）、格式不对的列名（C-03，rowId 是
 *  "column:<下标>"——表单据此标列头），其后是有值却没起名的列（每个一条）；
 *  前后两种不带 rowId（列没有 id） */
function datasetIssues(datasets: ConfigDatasetDraft): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const seen = new Set<string>();
  for (const name of datasets.columns) {
    // 空名列写回时去掉，不算重复、也不算格式不对
    if (name === "") continue;
    if (seen.has(name)) issues.push(issue(ISSUE.datasetColumnDuplicate));
    seen.add(name);
  }
  datasets.columns.forEach((name, index) => {
    if (name !== "" && !NAME_RE.test(name)) {
      issues.push(issue(ISSUE.nameInvalid, `${COLUMN_ID_PREFIX}${index}`));
    }
  });
  issues.push(
    ...unnamedValueColumns(datasets).map(() =>
      issue(ISSUE.datasetColumnNameRequired),
    ),
  );
  return issues;
}

function viewportIssues(draft: CaseConfigDraft): ConfigIssue[] {
  if (draft.viewportPreset !== CUSTOM_PRESET) return [];
  const ok =
    parsePositiveInt(draft.viewportWidth) !== null &&
    parsePositiveInt(draft.viewportHeight) !== null;
  return ok ? [] : [issue(ISSUE.viewportInvalid)];
}

/** 「返回」行为才看状态码与延时——「中断」行为下表单不出这两个框，写回也不落 */
function respondIssues(row: ConfigNetMockRow): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  if (parseStatus(row.status) === null) {
    issues.push(issue(ISSUE.mockStatusRange, row.id));
  }
  if (row.delayMs !== "" && parseUint(row.delayMs) === null) {
    issues.push(issue(ISSUE.mockDelayInvalid, row.id));
  }
  return issues;
}

/** 地址空只报地址（先填它）；次数空不报（不落键） */
function mockIssues(rows: ConfigNetMockRow[]): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  for (const row of rows) {
    if (isBlankMockRow(row)) continue;
    if (row.urlPattern === "") {
      issues.push(issue(ISSUE.mockUrlRequired, row.id));
      continue;
    }
    if (row.mode === "respond") issues.push(...respondIssues(row));
    if (row.times !== "" && parsePositiveInt(row.times) === null) {
      issues.push(issue(ISSUE.mockTimesInvalid, row.id));
    }
  }
  return issues;
}

/** ai 段 modelId 的校验口径（批 4）：null（跟随全局默认）或非负整数——
 *  表单下拉只会给正整数（model 表行 id）或 null，这条拦的是程序态草稿的
 *  坏值；放行的 0 在写回侧另有下限（见 aiModelWritten） */
function aiModelIdOk(modelId: number | null): boolean {
  return modelId === null || (Number.isInteger(modelId) && modelId >= 0);
}

/** ai 段 modelId 的落键口径（写回侧）：正整数才落——core schema 是
 *  int().min(1)，0 / 小数落进去会写出下次读取 broken 的文本；不落等于回到
 *  缺省（跟 null 一样），校验放行的 0 也走这条 */
function aiModelWritten(modelId: number | null): modelId is number {
  return modelId !== null && Number.isInteger(modelId) && modelId >= 1;
}

function aiIssues(ai: CaseAiDraft): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  if (!aiModelIdOk(ai.reviewModelId)) {
    issues.push(issue(ISSUE.aiReviewModelInvalid));
  }
  if (!aiModelIdOk(ai.assertModelId)) {
    issues.push(issue(ISSUE.aiAssertModelInvalid));
  }
  return issues;
}

/** 校验草稿（保存前渲染层先做一遍；文案走 i18n）。次序是表单的分组次序：
 *  运行 → 浏览器 → 变量 → 数据集 → 网络模拟 → AI 判定；空行跳过、不报错。
 *  给了基准草稿（库内值解出的那份）时，与基准深等的行 / 列上的名称、值、
 *  格式三类校验项不报（exemptUntouched，终审修复波 C-01） */
export function validateConfigDraft(
  draft: CaseConfigDraft,
  baseline?: CaseConfigDraft,
): ConfigIssue[] {
  const retryOk =
    draft.retryCount === "" || RETRY_VALUES.includes(draft.retryCount);
  const issues: ConfigIssue[] = [
    ...(retryOk ? [] : [issue(ISSUE.retryInvalid)]),
    ...viewportIssues(draft),
    ...varIssues(draft.vars),
    ...datasetIssues(draft.datasets),
    ...mockIssues(draft.netMocks),
    ...aiIssues(draft.ai),
  ];
  return exemptUntouched(issues, draft, baseline);
}

/** 没碰过的行 / 列上可以不报的校验项（C-01） */
const UNTOUCHED_EXEMPT: ReadonlySet<ConfigIssueKey> = new Set([
  ISSUE.varNameRequired,
  ISSUE.varValueRequired,
  ISSUE.nameInvalid,
]);

/** 这一行 / 列与基准里的同一个比，没动过：行按 id 找、深等；列没有 id，按下标
 *  对位、列名相同（所以列的「没动过」只看列名——格里的值改了不算动这一列） */
function isUntouched(
  draft: CaseConfigDraft,
  baseline: CaseConfigDraft,
  rowId: string,
): boolean {
  if (rowId.startsWith(COLUMN_ID_PREFIX)) {
    const index = Number(rowId.slice(COLUMN_ID_PREFIX.length));
    return draft.datasets.columns[index] === baseline.datasets.columns[index];
  }
  const current = draft.vars.find((row) => row.id === rowId);
  const saved = baseline.vars.find((row) => row.id === rowId);
  return (
    current !== undefined &&
    saved !== undefined &&
    JSON.stringify(current) === JSON.stringify(saved)
  );
}

/** 滤掉没碰过的行 / 列上的名称、值、格式三类校验项（C-01）：那些是库内原样、
 *  主进程收的形态，用户只改了配置里别的键不该被它们拦住。重名类与
 *  datasetColumnNameRequired 不在 UNTOUCHED_EXEMPT 里——滤掉会静默丢数据 */
function exemptUntouched(
  issues: readonly ConfigIssue[],
  draft: CaseConfigDraft,
  baseline: CaseConfigDraft | undefined,
): ConfigIssue[] {
  if (baseline === undefined) return [...issues];
  return issues.filter(
    (item) =>
      !(
        item.rowId !== undefined &&
        UNTOUCHED_EXEMPT.has(item.messageKey) &&
        isUntouched(draft, baseline, item.rowId)
      ),
  );
}

// ---------- 写：草稿 → configJson ----------

function isBlankVarRow(row: ConfigVarRow): boolean {
  return row.name === "" && row.values.every((value) => value === "");
}

/** 规则行的「其余都空」：方法、响应体、延时、次数都没填；状态码是缺省的
 *  200（表单「添加规则」的新行就带着它）或没填。中断方式是下拉、总有值——
 *  只在选了非缺省值时算填了东西（终审修复波 C-02：只选了中断方式的规则不再
 *  当空行静默丢掉，校验会要地址） */
function isBlankMockRow(row: ConfigNetMockRow): boolean {
  const statusBlank =
    row.mode === "abort" || row.status === "" || row.status === "200";
  const abortChosen =
    row.mode === "abort" && row.abortMode !== DEFAULT_ABORT_MODE;
  return (
    !abortChosen &&
    row.urlPattern === "" &&
    row.method === "" &&
    row.body === "" &&
    row.delayMs === "" &&
    row.times === "" &&
    statusBlank
  );
}

/** 变量一行一个键：落数组的两种情形——isArray（原文是数组，或表单「再加一个
 *  值」过）或非空值不止一个（终审修复波 C-11：isArray 没置上却填了两个值，
 *  只落第一个等于静默丢一个值）；否则落第一个非空值的字符串（值里的空串是
 *  没填的框，不写） */
function varsToJson(
  rows: ConfigVarRow[],
): Record<string, string | string[]> | undefined {
  const vars: Record<string, string | string[]> = {};
  for (const row of rows) {
    if (isBlankVarRow(row)) continue;
    const values = row.values.filter((value) => value !== "");
    setOwnKey(
      vars,
      row.name,
      row.isArray || values.length > 1 ? values : (values[0] ?? ""),
    );
  }
  return Object.keys(vars).length > 0 ? vars : undefined;
}

/** 空名列去掉；没有留下来的列就不落键；缺的格（undefined）省略键；一个键都
 *  落不下的行不落（格全是 undefined，或只有空名列下的值——与变量行、规则行
 *  「空行不进 JSON」同一约定：表单「添加一行」后没填就保存，不会写出让用例
 *  多跑一遍的 {}；有一格是 "" 或别的值照旧保留）；一行都没留下也不落键 */
function datasetsToJson(
  draft: ConfigDatasetDraft,
): Record<string, string>[] | undefined {
  const kept = draft.columns
    .map((name, i) => ({ name, i }))
    .filter((column) => column.name !== "");
  if (kept.length === 0) return undefined;
  const records: Record<string, string>[] = [];
  for (const cells of draft.rows) {
    const record: Record<string, string> = {};
    for (const { name, i } of kept) {
      if (cells[i] !== undefined) setOwnKey(record, name, cells[i]);
    }
    if (Object.keys(record).length > 0) records.push(record);
  }
  return records.length > 0 ? records : undefined;
}

/** respond 一层合并：extra.respond 在前（headers / bodyBase64 等表单不出的键
 *  留着），表单字段在后——状态码整数、延时 ≥ 0 的整数、响应体非空才落 */
function respondToJson(
  row: ConfigNetMockRow,
  extraRespond: unknown,
): Record<string, unknown> {
  const respond: Record<string, unknown> = isRecord(extraRespond)
    ? { ...extraRespond }
    : {};
  put(respond, "status", orUndefined(parseStatus(row.status)));
  if (row.body !== "") respond.body = row.body;
  if (row.delayMs !== "") {
    put(respond, "delayMs", orUndefined(parseUint(row.delayMs)));
  }
  return respond;
}

/** 一行的表单字段：先铺 extra 里行上的部分（未知键），再铺表单字段；
 *  方法非空、次数是 ≥ 1 的整数才落；按 mode 落 respond 或 abort（另一个
 *  不落——草稿里的 extra.respond 在中断模式下留着、切回来还在） */
function mockToJson(row: ConfigNetMockRow): Record<string, unknown> {
  const out = omitKeys(row.extra, ["respond"]);
  out.urlPattern = row.urlPattern;
  if (row.method !== "") out.method = row.method;
  if (row.mode === "respond") {
    out.respond = respondToJson(row, row.extra.respond);
  } else {
    out.abort = row.abortMode;
  }
  if (row.times !== "") {
    put(out, "times", orUndefined(parsePositiveInt(row.times)));
  }
  return out;
}

function mocksToJson(
  rows: ConfigNetMockRow[],
): Record<string, unknown>[] | undefined {
  const mocks = rows.filter((row) => !isBlankMockRow(row)).map(mockToJson);
  return mocks.length > 0 ? mocks : undefined;
}

/** 预设给预设的尺寸；自定义给草稿的宽高（都才是正整数才落）；"default" 不落 */
function viewportToJson(
  draft: CaseConfigDraft,
): { width: number; height: number } | undefined {
  if (draft.viewportPreset === DEFAULT_PRESET) return undefined;
  const preset = VIEWPORT_PRESETS.find(
    (item) => item.key === draft.viewportPreset,
  );
  if (preset !== undefined)
    return { width: preset.width, height: preset.height };
  const width = parsePositiveInt(draft.viewportWidth);
  const height = parsePositiveInt(draft.viewportHeight);
  return width !== null && height !== null ? { width, height } : undefined;
}

function trimmedOrUndefined(text: string): string | undefined {
  const trimmed = text.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** ai 段 → JSON（批 4）：同一条「未设置不落键」——enabled 只在 true 时落
 *  （false 是缺省，照 stopOnFailure 口径）、modelId 经 aiModelWritten 正整数
 *  才落、三处都空就不落 ai 键（全缺省，写回与没配过等价） */
function aiToJson(ai: CaseAiDraft): Record<string, unknown> | undefined {
  const review: Record<string, unknown> = {};
  if (ai.reviewEnabled) review.enabled = true;
  if (aiModelWritten(ai.reviewModelId)) review.modelId = ai.reviewModelId;
  const out: Record<string, unknown> = {};
  if (Object.keys(review).length > 0) out.review = review;
  if (aiModelWritten(ai.assertModelId)) out.assertModelId = ai.assertModelId;
  return Object.keys(out).length > 0 ? out : undefined;
}

/** 固定次序：先铺 extra，再按 core schema 的键序写已知键 */
function buildConfig(draft: CaseConfigDraft): Record<string, unknown> {
  const out: Record<string, unknown> = { ...draft.extra };
  put(out, "vars", varsToJson(draft.vars));
  put(out, "datasets", datasetsToJson(draft.datasets));
  put(out, "netMocks", mocksToJson(draft.netMocks));
  put(out, "viewport", viewportToJson(draft));
  put(out, "locale", trimmedOrUndefined(draft.locale));
  put(out, "timezone", trimmedOrUndefined(draft.timezone));
  put(out, "stopOnFailure", draft.stopOnFailure ? undefined : false);
  put(
    out,
    "retryCount",
    draft.retryCount === "1" || draft.retryCount === "2"
      ? Number(draft.retryCount)
      : undefined,
  );
  put(out, "harReplay", draft.harReplay ? true : undefined);
  put(out, "stepScreenshots", draft.stepScreenshots ? true : undefined);
  put(out, "ai", aiToJson(draft.ai));
  return out;
}

/** 草稿 → 紧凑 JSON 文本。前置：validateConfigDraft 回空 */
export function configDraftToJson(draft: CaseConfigDraft): string {
  return JSON.stringify(buildConfig(draft));
}

// ---------- 归一与保存 ----------

/** 键排序后的 JSON 文本（嵌套对象同样排序，数组保持顺序）——只拼文本、
 *  不重建对象：原文里 "__proto__" 这样的自有键才不会被吃掉 */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  if (isRecord(value)) {
    const body = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",");
    return `{${body}}`;
  }
  return JSON.stringify(value);
}

/** 空容器：没键的对象或没元素的数组 */
function isEmptyContainer(value: unknown): boolean {
  if (Array.isArray(value)) return value.length === 0;
  return isRecord(value) && Object.keys(value).length === 0;
}

/** 去掉已知键里的空容器（vars {} / datasets [] / netMocks []）——草稿表达
 *  不了这种形态，归一时当没设置，「没动过不发」才不会在它们身上失效 */
function withoutEmptyContainers(
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) {
    const empty = CONTAINER_KEYS.includes(key) && isEmptyContainer(raw[key]);
    if (!empty) setOwnKey(out, key, raw[key]);
  }
  return out;
}

export function normalizeConfigJson(json: string | null): string | null {
  if (json === null || json.trim() === "") return null;
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return json;
  }
  if (!isRecord(raw)) return json;
  const text = canonicalJson(withoutEmptyContainers(raw));
  return text === "{}" ? null : text;
}

/** 「没动过」的比较基准：库内值解成草稿再写回、归一后的文本——草稿表达不了
 *  的形态（显式写了缺省值的键、空容器、数据集缺格、语言带首尾空格）在两边
 *  同时被抹平，不用一个个认。库内值解析不了时比原文：坏文本不能被草稿往返
 *  吞掉——替换它得发新文本、清掉它得发 null */
function savedBaseline(savedJson: string | null): string | null {
  const savedDraft = configDraftFromJson(savedJson);
  return savedDraft.brokenRaw !== null
    ? normalizeConfigJson(savedJson)
    : normalizeConfigJson(configDraftToJson(savedDraft));
}

export function configJsonToWire(
  draft: CaseConfigDraft,
  savedJson: string | null,
): string | null | undefined {
  if (draft.brokenRaw !== null) return undefined;
  const next = configDraftToJson(draft);
  const nextNorm = normalizeConfigJson(next);
  const saved = savedBaseline(savedJson);
  if (nextNorm === null) return saved === null ? undefined : null;
  return nextNorm === saved ? undefined : next;
}

// ---------- 两个开关的读取（运行结果页等只读场景） ----------

function configFlag(
  json: string | null,
  flag: "harReplay" | "stepScreenshots",
): boolean {
  const read = readConfig(json);
  return read.kind === "ok" && read.cfg[flag] === true;
}

export function harReplayEnabled(json: string | null): boolean {
  return configFlag(json, "harReplay");
}

export function stepScreenshotsEnabled(json: string | null): boolean {
  return configFlag(json, "stepScreenshots");
}
