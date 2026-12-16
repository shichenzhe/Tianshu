// electron/domains/ai/uitest/recorder/recorder-fold.ts
/**
 * 录制事件流去噪折叠纯函数（第二批 Task 1，spec R15 前置；PA 批 5 Task 1
 * 扩至十三态——新动作 / 帧上下文 / 双击回溯 / 末尾不稳定步数）：注入脚本
 * 经 exposeBinding 上抛的 RecorderEvent 流 → 结构化 UitestStep[]（六 kind
 * 既有形态，零新 schema——R18）。折叠规则（产物以测试全分支锚定；第三
 * 批多标签捕获起 input 合并与 navigate 去抖均按事件携带的 page 序号分
 * 桶——分桶只影响合并/去抖判定，步骤产出顺序仍为事件时间序；无 page
 * 键的旧事件归同一 undefined 桶，既有行为零破坏）：
 * 1. 同 page 同 chain 同 frames 的连续 input 合并为单 act fill（后值
 *    覆盖——流式替换末尾 fill 的 value；连续段无时间窗限制，只要求中间
 *    无其他事件）；
 * 2. input 后 ≤linkNavMs 内同 chain 的 Enter → fill+press 两步——产物
 *    上与规则 3 同形（fill 已在 input 时产出，Enter 一律追加 press），
 *    窗口判定不改变步骤形状；Enter 与其他非 input 事件一样终结合并段
 *    （后续同链 input 产新 fill，不回溯并入旧值）；
 * 3. 无前置 input 的独立 keydown → act press（value=键名，driver 侧
 *    locator.press(value 当键名)；脚本侧现只上抛 Enter，key 留泛化）；
 * 4. change → act select（value=选中值）；
 * 5. click → act click——链接判定职责前置注入脚本侧（`<a href>` 同源
 *    click 脚本只发 navigate 不发 click），fold 不做链接语义；
 * 6. navigate 去抖（同 page 桶内判定）：与该 page 前一声 goto 步 URL 相
 *    同，或与该 page 前一 navigate 事件间隔 <linkNavMs（严格小于，恰等
 *    窗界保留）→ 丢弃；异 page 事件不触发也不重置本桶；被丢弃的
 *    navigate 同样终结连续 input 段（合并前提是「事件间」无间隔）；
 * 7. 空事件流 → []；
 * 8. toggle → act check（checked 真）/ act uncheck（假），不带 value；
 * 9. dblclick → 回看事件流末尾连续的同 page、同 chain、同 frames 的
 *    click（中间夹任何别的事件即断），取与 dblclick 事件时刻差 <
 *    dblclickWindowMs 的至多两条，删去它们产出的末尾 click 步，再追加
 *    act dblclick；
 * 10. contextmenu → act rightclick；
 * 11. dragstart 记下源（chain + frames）；其后第一声 drop，frames 与源
 *     深等才产 act drag（locators=源链、to=目标链）；无论产不产步待配
 *     对都清掉；dragend 也清掉待配对（取消的拖拽不产步）；拖拽进行中
 *     物理上不会出现的事件（click / keydown / input / toggle / filechange
 *     / dblclick / contextmenu）或 navigate 入流同样清掉（dragend 丢失时
 *     旧源不滞留到之后的 drop 上）；三态均不因自身产步；
 * 12. filechange → act upload（files 取前 UPLOAD_MAX_FILES 个文件名各成
 *     一个 { name, content: "" } 占位，内容留编辑器补录）；空列表不
 *     产步；
 * 13. 带定位链的事件 frames 非空时产物步带 frames 键；缺省或空数组不
 *     落键（主 frame 产物与无帧时代逐字相同）。
 * seal 不产步；与所有非 input 事件一样终结 input 合并段，并断开末尾
 * click 连段。「同链」（规则 1 合并 / 规则 9 回溯 / held 连段）自本批
 * 起 = 同 page + 同 chain 深等 + 同 frames 深等（缺省与空数组等价）。
 * 消费方：Task 3 RecorderHost（事件累积折叠，每产新步 onStep 回调；
 * foldHoldingTail 另报末尾不稳定步数 held，供宿主扣留可能被双击回溯
 * 的末尾步）。
 */
import type {
  ActAction,
  FramePath,
  LocatorChain,
  UitestStep,
} from "@tianshu/core/uitest/schema";
import {
  type UitestUploadFile,
  UPLOAD_MAX_FILES,
} from "@tianshu/core/uitest/upload";

/**
 * 录制事件（跨任务契约，注入脚本 → exposeBinding 载荷）：定位链已在
 * 脚本内算好（R16——role+name/text 兜底的 2-4 级回退链），fold 只做
 * 去噪折叠，不碰 DOM 语义。page 为 host 侧 enrich 的标签页序号（第三批
 * 多标签捕获：脚本不改，binding 回调 source.page 映射会话内递增序号）；
 * 缺席（undefined）收容无 page 维度的旧事件——全部归同一桶，既有行为
 * 零破坏。frames（PA 批 5）为事件目标所在的 frame 路径：带定位链的事
 * 件都可带，非空才落产物键（主 frame 的事件不带）。seal 的 page 仅为
 * 可选占位：seal 由宿主扣留窗到点自行追加（不经 binding、实际不带
 * page），但宿主 withPageNumber 对整条事件流做通用 enrich 展开
 * （`{ ...payload, page }`），联合的每个成员都须认 page 键。
 */
export type RecorderEvent =
  | {
      type: "click";
      chain: LocatorChain;
      ts: number;
      page?: number;
      frames?: FramePath;
    }
  | {
      type: "input";
      chain: LocatorChain;
      value: string;
      ts: number;
      page?: number;
      frames?: FramePath;
    }
  | {
      type: "change";
      chain: LocatorChain;
      value: string;
      ts: number;
      page?: number;
      frames?: FramePath;
    }
  | {
      type: "keydown";
      chain: LocatorChain;
      key: string;
      ts: number;
      page?: number;
      frames?: FramePath;
    }
  | {
      type: "toggle";
      chain: LocatorChain;
      checked: boolean;
      ts: number;
      page?: number;
      frames?: FramePath;
    }
  | {
      type: "filechange";
      chain: LocatorChain;
      files: string[];
      ts: number;
      page?: number;
      frames?: FramePath;
    }
  | {
      type: "dblclick";
      chain: LocatorChain;
      ts: number;
      page?: number;
      frames?: FramePath;
    }
  | {
      type: "contextmenu";
      chain: LocatorChain;
      ts: number;
      page?: number;
      frames?: FramePath;
    }
  | {
      type: "dragstart";
      chain: LocatorChain;
      ts: number;
      page?: number;
      frames?: FramePath;
    }
  | {
      type: "drop";
      chain: LocatorChain;
      ts: number;
      page?: number;
      frames?: FramePath;
    }
  | { type: "dragend"; ts: number; page?: number }
  | { type: "seal"; ts: number; page?: number }
  | { type: "navigate"; url: string; ts: number; page?: number };

/** 导航归并窗缺省（ms）——Enter 合成语义与 navigate 去抖共用 */
export const DEFAULT_LINK_NAV_MS = 500;
/** 双击回溯窗缺省（ms）——规则 9：click 与 dblclick 的时刻差小于此窗才并入 */
export const DEFAULT_DBLCLICK_WINDOW_MS = 600;
/** 规则 9：一次 dblclick 至多并入的 click 步数（浏览器双击 = click×2 + dblclick） */
const DBLCLICK_ABSORB_MAX = 2;
/** 规则 11 的清源事件：拖拽进行中物理上不会出现的非拖拽事件（click /
 *  keydown / input / toggle / filechange / dblclick / contextmenu）与 navigate
 *  ——dragend 丢失时（拖拽途中源文档被替换 / 跨帧乱序）旧源不得滞留到之后
 *  的 drop 上 */
const DRAG_INTERRUPTING_TYPES: ReadonlySet<RecorderEvent["type"]> = new Set([
  "click",
  "keydown",
  "input",
  "toggle",
  "filechange",
  "dblclick",
  "contextmenu",
  "navigate",
]);

export interface FoldOpts {
  linkNavMs?: number;
  dblclickWindowMs?: number;
}
/** held：产物末尾尚不稳定的步数——末事件为 input 时是 1（合并段末步）；
 * 否则是末尾连续同 page、同 chain、同 frames 的 click 数；都不是是 0 */
export interface FoldResult {
  steps: UitestStep[];
  held: number;
}

/** 按事件态取成员窄类型（各规则函数入参） */
type EventOf<T extends RecorderEvent["type"]> = Extract<
  RecorderEvent,
  { type: T }
>;
/** 拖拽三态：dragstart / drop（带定位链）+ dragend（无定位链） */
type DragEvent = EventOf<"dragstart" | "drop" | "dragend">;
/** 直译六态：change / keydown / toggle / contextmenu / filechange（各至多
 *  产一步）+ seal（不产步） */
type DirectEvent = EventOf<
  "change" | "keydown" | "toggle" | "contextmenu" | "filechange" | "seal"
>;
/** 直译五态（直译六态去掉 seal——都带定位链与 frames） */
type DirectChainEvent = Exclude<DirectEvent, EventOf<"seal">>;
/** 规则函数签名：入参按事件态收窄（处理表 HANDLERS 的表项与事件态一一对应） */
type Handler<K extends RecorderEvent["type"]> = (
  ctx: FoldCtx,
  event: EventOf<K>,
) => void;
/** 处理表类型：键集即 RecorderEvent 的 type 全集——新增事件态漏登记即编译期报错 */
type Handlers = { [K in RecorderEvent["type"]]: Handler<K> };

/** act fill 步窄类型（合并需回写 value，UitestStep 联合上不可直赋） */
interface FillStep {
  kind: "act";
  action: "fill";
  locators: LocatorChain;
  frames?: FramePath;
  value: string;
}

/**
 * 流式尾部聚合状态（存活期 = 同目标连续 input 段）：fill 持段内步引用，
 * last 记段内最新一声 input——其 ts 即规则 2 窗口锚点（Enter 产物同形
 * 故实现不分支，状态保真备演进），其 page/chain/frames 即合并判定的同
 * 目标基准（第三批 per-page 分桶：同链异 page 不并入同段）。
 */
interface LastInput {
  fill: FillStep;
  last: EventOf<"input">;
}

/** 每 page 的 navigate 去抖状态（第三批 per-page 分桶）：gotoUrl 为该
 * page 最近一声产步 goto 的 URL，navTs 为该 page 最近一声 navigate 事件
 * 时刻（含被去抖丢弃的）；undefined 键收容无 page 维度的旧事件 */
interface NavBucket {
  gotoUrl: string | null;
  navTs: number | null;
}

/** 定位面（带定位链的事件都满足）：同目标判定（规则 1 合并、规则 9
 *  回溯、held 的 click 连段）= 同 page + 同 chain 深等 + 同 frames 深等 */
interface Target {
  chain: LocatorChain;
  page?: number;
  frames?: FramePath;
}

/** 单趟折叠的尾部状态（每条事件至多转移其一；段级不变量在分派后统一恢复） */
interface FoldState {
  steps: UitestStep[];
  lastInput: LastInput | null;
  /** per-page navigate 去抖分桶（无 page 旧事件归 undefined 同桶） */
  navBuckets: Map<number | undefined, NavBucket>;
  /** 末尾 click 连段（事件流末尾连续的同目标 click，与产物末尾的 click
   *  步一一对应）——规则 9 的回溯对象，其长度即非 input 流的 held */
  clickRun: EventOf<"click">[];
  /** 待配对的拖拽源：dragstart 记（覆盖旧源）、首个 drop / dragend / 拖拽中
   *  不会出现的事件清（规则 11） */
  dragSource: EventOf<"dragstart"> | null;
}

/** 单趟折叠的只读配置（两个时间窗）+ 尾部状态 */
interface FoldCtx {
  state: FoldState;
  linkNavMs: number;
  dblclickWindowMs: number;
}

/** chain 深等比较（LocatorHint 字面量形态、键序脚本侧稳定——JSON 比对） */
function sameChain(a: LocatorChain, b: LocatorChain): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** frames 深等比较（同上走 JSON）：缺省与空数组等价（均为主 frame） */
function sameFrames(
  a: FramePath | undefined,
  b: FramePath | undefined,
): boolean {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

/** 同目标判定：同 page + 同 chain + 同 frames（三处同链判定的单份） */
function sameTarget(a: Target, b: Target): boolean {
  return (
    a.page === b.page &&
    sameChain(a.chain, b.chain) &&
    sameFrames(a.frames, b.frames)
  );
}

/** act 步可选部件（声明序即产物键序 to → frames → files → value，接在
 *  kind/action/locators 之后——JSON 文本下游逐字比对，勿改序） */
interface ActStepParts {
  to?: LocatorChain;
  frames?: FramePath;
  files?: UitestUploadFile[];
  value?: string;
}

/** 规则 13：事件 frames 非空才落产物键（缺省与空数组均为主 frame——不
 *  落键，主 frame 产物与无帧时代逐字相同） */
function framePart(frames: FramePath | undefined): ActStepParts {
  return frames && frames.length > 0 ? { frames } : {};
}

/** act 步构造：部件按声明序接在 locators 之后（缺省部件不落键） */
function actStep(
  action: ActAction,
  locators: LocatorChain,
  parts: ActStepParts = {},
): UitestStep {
  return { kind: "act", action, locators, ...parts };
}

/** 规则 1：同目标连续 input 并入末尾 fill（后值覆盖、刷新段末事件），
 *  否则开新段 */
function foldInput(ctx: FoldCtx, event: EventOf<"input">): void {
  const { state } = ctx;
  const lastInput = state.lastInput;
  if (lastInput && sameTarget(lastInput.last, event)) {
    lastInput.fill.value = event.value;
    lastInput.last = event;
    return;
  }
  const fill: FillStep = {
    kind: "act",
    action: "fill",
    locators: event.chain,
    ...framePart(event.frames),
    value: event.value,
  };
  state.steps.push(fill);
  state.lastInput = { fill, last: event };
}

/** 规则 5：click → act click，并续末尾 click 连段（同目标续段、异目标
 *  重起——连段供规则 9 回溯与 held） */
function foldClick(ctx: FoldCtx, event: EventOf<"click">): void {
  const { state } = ctx;
  state.steps.push(actStep("click", event.chain, framePart(event.frames)));
  const run = state.clickRun;
  const continuous = run.length > 0 && sameTarget(run[run.length - 1], event);
  if (continuous) {
    run.push(event);
  } else {
    state.clickRun = [event];
  }
}

/** 规则 9：末尾同目标 click 连段里时刻差 < dblclickWindowMs 的至多两条
 *  并入，再追加 act dblclick */
function foldDblclick(ctx: FoldCtx, event: EventOf<"dblclick">): void {
  const { state } = ctx;
  const absorbed = absorbedClicks(state.clickRun, event, ctx.dblclickWindowMs);
  state.steps.splice(state.steps.length - absorbed, absorbed);
  state.steps.push(actStep("dblclick", event.chain, framePart(event.frames)));
}

/** 连段末尾起逐条回看：与 dblclick 同目标且时刻差 < 窗（严格小于，恰等
 *  窗界保留）才计入，至多 DBLCLICK_ABSORB_MAX 条；首个出窗即停——并入
 *  的恒为连段（即产物）末尾的连续若干条 */
function absorbedClicks(
  run: EventOf<"click">[],
  dblclick: EventOf<"dblclick">,
  windowMs: number,
): number {
  let count = 0;
  for (let i = run.length - 1; i >= 0 && count < DBLCLICK_ABSORB_MAX; i -= 1) {
    if (!sameTarget(run[i], dblclick) || dblclick.ts - run[i].ts >= windowMs) {
      break;
    }
    count += 1;
  }
  return count;
}

/** 规则 11 拖拽三态（均不因自身产步）：dragstart 记源（覆盖旧源）、
 *  dragend 清源（取消的拖拽）、drop 交 foldDrop 配对 */
function foldDrag(ctx: FoldCtx, event: DragEvent): void {
  const { state } = ctx;
  if (event.type === "drop") {
    foldDrop(state, event);
  } else {
    state.dragSource = event.type === "dragstart" ? event : null;
  }
}

/** 规则 11：待配对源与 drop 的 frames 深等才产 act drag（locators=源
 *  链、to=目标链、frames 取源）；产不产步待配对都清掉 */
function foldDrop(state: FoldState, event: EventOf<"drop">): void {
  const source = state.dragSource;
  state.dragSource = null;
  if (!source || !sameFrames(source.frames, event.frames)) return;
  state.steps.push(
    actStep("drag", source.chain, {
      to: event.chain,
      ...framePart(source.frames),
    }),
  );
}

/** 规则 6：同 page 同 URL/间隔才去抖（第三批 per-page 分桶）：判据比较
 *  对象均为该 page 桶内前一声，异 page 事件不触发也不重置本桶 */
function foldNavigate(ctx: FoldCtx, event: EventOf<"navigate">): void {
  const { state } = ctx;
  const bucket = state.navBuckets.get(event.page) ?? {
    gotoUrl: null,
    navTs: null,
  };
  const duplicate =
    bucket.gotoUrl === event.url ||
    (bucket.navTs !== null && event.ts - bucket.navTs < ctx.linkNavMs);
  bucket.navTs = event.ts;
  if (!duplicate) {
    state.steps.push({ kind: "goto", url: event.url });
    bucket.gotoUrl = event.url;
  }
  state.navBuckets.set(event.page, bucket);
}

/** 直译六态（规则 3/4/8/10/12）：seal 不产步——其段级效果（终结 input
 *  段、断开 click 连段）由 foldHoldingTail 分派后的不变量统一施加；其余
 *  各至多产一步 */
function foldDirect(ctx: FoldCtx, event: DirectEvent): void {
  if (event.type === "seal") return;
  const step = directStep(event);
  if (step) ctx.state.steps.push(step);
}

/** 直译步（null = 不产步：空文件列表） */
function directStep(event: DirectChainEvent): UitestStep | null {
  const parts = framePart(event.frames);
  const chain = event.chain;
  switch (event.type) {
    case "change":
      return actStep("select", chain, { ...parts, value: event.value });
    case "keydown":
      return actStep("press", chain, { ...parts, value: event.key });
    case "toggle":
      return actStep(event.checked ? "check" : "uncheck", chain, parts);
    case "contextmenu":
      return actStep("rightclick", chain, parts);
    case "filechange":
      return uploadStep(chain, event.files, parts);
  }
}

/** 规则 12：文件名各成一个空内容占位（内容留编辑器补录），截到
 *  UPLOAD_MAX_FILES 个；空列表不产步 */
function uploadStep(
  locators: LocatorChain,
  names: string[],
  parts: ActStepParts,
): UitestStep | null {
  if (names.length === 0) return null;
  const files = names
    .slice(0, UPLOAD_MAX_FILES)
    .map((name) => ({ name, content: "" }));
  return actStep("upload", locators, { ...parts, files });
}

/** 规则处理表：事件态 → 规则函数（文件头规则 1–13 的落点一览）。直译六
 *  态共用 foldDirect、拖拽三态共用 foldDrag */
const HANDLERS: Handlers = {
  click: foldClick,
  dblclick: foldDblclick,
  input: foldInput,
  dragstart: foldDrag,
  drop: foldDrag,
  dragend: foldDrag,
  navigate: foldNavigate,
  change: foldDirect,
  keydown: foldDirect,
  toggle: foldDirect,
  contextmenu: foldDirect,
  filechange: foldDirect,
  seal: foldDirect,
};

/** 按事件态查表分派：type 须取自 event.type（同源传入，表项入参随之收窄
 *  到该态） */
function applyEvent<K extends RecorderEvent["type"]>(
  ctx: FoldCtx,
  type: K,
  event: EventOf<K>,
): void {
  HANDLERS[type](ctx, event);
}

/** 末尾不稳定步数：末事件为 input → 1（合并段末步），否则末尾同目标
 *  click 连段长，都不是 0 */
function holdingTail(
  state: FoldState,
  last: RecorderEvent | undefined,
): number {
  return last?.type === "input" ? 1 : state.clickRun.length;
}

/** 单趟折叠上下文：空尾部状态 + 两个时间窗（缺省取常量） */
function createFoldContext(opts?: FoldOpts): FoldCtx {
  return {
    state: {
      steps: [],
      lastInput: null,
      navBuckets: new Map(),
      clickRun: [],
      dragSource: null,
    },
    linkNavMs: opts?.linkNavMs ?? DEFAULT_LINK_NAV_MS,
    dblclickWindowMs: opts?.dblclickWindowMs ?? DEFAULT_DBLCLICK_WINDOW_MS,
  };
}

/** 分派后的段级不变量（每条事件分派完统一恢复三条）：任何非 input 事件
 *  终结连续 input 段（规则 1 合并前提——事件级，产不产步、去不去抖都算
 *  「中间的其他事件」）；任何非 click 事件断开末尾 click 连段（规则 9 回溯
 *  与 held 只看事件流末尾连续的 click；dblclick 在分派时已消费连段）；
 *  拖拽进行中不会出现的事件清掉待配对的源（规则 11——见
 *  DRAG_INTERRUPTING_TYPES） */
function restoreTailInvariants(state: FoldState, event: RecorderEvent): void {
  if (event.type !== "input") state.lastInput = null;
  if (event.type !== "click") state.clickRun = [];
  if (DRAG_INTERRUPTING_TYPES.has(event.type)) state.dragSource = null;
}

/**
 * 事件流 → 步骤序列 + 末尾不稳定步数（纯函数）：单趟查表分派到各规则
 * 函数 + 尾部聚合状态机。分派后统一恢复段级不变量（restoreTailInvariants）。
 */
export function foldHoldingTail(
  events: RecorderEvent[],
  opts?: FoldOpts,
): FoldResult {
  const ctx = createFoldContext(opts);
  for (const event of events) {
    applyEvent(ctx, event.type, event);
    restoreTailInvariants(ctx.state, event);
  }
  return {
    steps: ctx.state.steps,
    held: holdingTail(ctx.state, events.at(-1)),
  };
}

/** 事件流 → 步骤序列（foldHoldingTail 的 steps 视图——只关心产物的消费面） */
export function foldRecordedSteps(
  events: RecorderEvent[],
  opts?: FoldOpts,
): UitestStep[] {
  return foldHoldingTail(events, opts).steps;
}
