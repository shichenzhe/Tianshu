/**
 * UI 测试（uitest）frame 感知（PA 批 3 Task 2，spec §5）：把 Playwright
 * frame 对象折成可持久化的 frame 路径（FramePath），并按 ref 前缀探测
 * 「哪个 frame 是哪条路径」——会话工具据此给 aria 表元素标注 frames、
 * 生成 frame 图例。零 electron；Frame / Page 一律用 playwright-core 真身
 * 类型（frameElement().evaluate 是带约束的泛型重载，结构化收窄对不上）。
 * 三块：
 * - 浏览器内回调 readFrameAttributes：经 frameElement().evaluate 注入
 *   页面执行，读出 iframe 元素在父文档内的 id / name / title 与
 *   nth-of-type 路径。函数体必须自包含——引用本模块的任何函数、常量
 *   都是页面内 ReferenceError，助手一律内嵌在函数体里；
 * - frame 路径折算 framePathOf：自外向内逐层折成单 hint 定位链（计划层
 *   裁定 6）——候选序 #id → iframe[name=…] → iframe[title=…] →
 *   nth-of-type 路径，取首个在父文档内 count() === 1 的；id 是简单 CSS
 *   标识符写 #id，否则写 iframe[id="…"]（React 的 :r1: 这类不做标识符
 *   转义）。主 frame、嵌套超过 FRAME_PATH_MAX_DEPTH 层、某层候选全不
 *   唯一 → undefined；
 * - 前缀探测 probeFrameKeys：对各子 frame 并行取 body 的一行 ai 快照
 *   （depth: 1），快照里第一个 ref 的 frame 前缀（frameKeyOfRef）即该
 *   frame 的前缀 → 待解释前缀 → 路径表。前缀折算结束才移出待解释集合
 *   （同一前缀只认领一次），集合清空即返回（不等仍在跑的探测，返回后
 *   表不再被追加），全部探测结束也返回；探测异常（已分离/超时/
 *   frameset 页无 body）与无 ref 的空快照跳过；主 frame 永不探测（其
 *   探测会被挂起的子 frame 拖满超时，且锚点前缀取自快照结构）；page
 *   没有探测面（既有替身 page 无 frames()）按「页面没有 iframe」返回
 *   空表。
 */
import type { Frame, Page } from "playwright-core";
import {
  FRAME_PATH_MAX_DEPTH,
  frameKeyOfRef,
  type FramePath,
  type LocatorChain,
  type PlaywrightPageLike,
} from "@tianshu/core";

/** frame 探测面：真实 Page 的 frames() / mainFrame()（Pick 保留真身签名） */
export type FrameProbePage = Pick<Page, "frames" | "mainFrame">;

/** iframe 元素在父文档内的身份属性（readFrameAttributes 的产物，一层一个） */
export interface FrameAttributes {
  /** id 属性（缺失为空串） */
  id: string;
  /** name 属性（缺失为 null） */
  name: string | null;
  /** title 属性（缺失为 null） */
  title: string | null;
  /** nth-of-type 路径：从 html 的子元素起算，层间 " > " */
  path: string;
}

/**
 * 读 iframe 元素在父文档内的身份属性（浏览器内回调，离线直调传 DOM 节点
 * 即可——单测用假 DOM）：
 * - path：自下而上走 parentElement 到文档根，逐段写「标签」或
 *   「标签:nth-of-type(序号)」——同标签兄弟唯一时只写标签名；丢掉最外层
 *   html 一段后以 " > " 连接（对 html 自身调用是空串）；
 * - id / name / title 原样读出。
 * 自包含约束见文件头；内嵌助手 twins 数同标签兄弟（step 给遍历方向）。
 */
export function readFrameAttributes(node: Node): FrameAttributes {
  const el = node as Element;
  function twins(cur: Element, step: (sib: Element) => Element | null): number {
    let count = 0;
    for (let s = step(cur); s !== null; s = step(s)) {
      if (s.tagName === cur.tagName) count += 1;
    }
    return count;
  }
  const parts: string[] = [];
  for (let cur: Element | null = el; cur !== null; cur = cur.parentElement) {
    const tag = cur.tagName.toLowerCase();
    const prev = twins(cur, (sib) => sib.previousElementSibling);
    const next = twins(cur, (sib) => sib.nextElementSibling);
    parts.unshift(prev + next === 0 ? tag : `${tag}:nth-of-type(${prev + 1})`);
  }
  const path = parts.filter((part) => part !== "html").join(" > ");
  const attr = (name: string) => el.getAttribute(name);
  return { id: el.id, name: attr("name"), title: attr("title"), path };
}

/** frame 自外向内的各层（不含主 frame）：自身起向上收到直接挂在主 frame
 *  下的那一层为止；主 frame 自身 → 空数组 */
function frameLevels(frame: Frame): Frame[] {
  const levels: Frame[] = [];
  let cur: Frame | null = frame;
  while (cur !== null && cur.parentFrame() !== null) {
    levels.unshift(cur);
    cur = cur.parentFrame();
  }
  return levels;
}

/** 读一层 iframe 元素的身份属性：frameElement() 句柄用后即弃（dispose
 *  失败不上升——属性已读到即可） */
async function readAttributes(level: Frame): Promise<FrameAttributes> {
  const handle = await level.frameElement();
  try {
    return await handle.evaluate(readFrameAttributes);
  } finally {
    handle.dispose().catch(() => {});
  }
}

/** CSS 双引号字符串字面量：只转义五个会破坏字面量的字符——换行/回车/
 *  换页走 CSS 十六进制转义，尾随空格把转义与其后的字符隔开 */
function cssQuote(value: string): string {
  return `"${value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\a ")
    .replace(/\r/g, "\\d ")
    .replace(/\f/g, "\\c ")}"`;
}

/** 不必转义即可进 #id 的 id（简单 CSS 标识符） */
const SIMPLE_CSS_ID_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/** id 候选择形：简单 CSS 标识符 → `#id`；其余（React 的 :r1: 等）→
 *  `iframe[id="…"]` 属性选择器 */
function cssIdSelector(id: string): string {
  return SIMPLE_CSS_ID_RE.test(id) ? `#${id}` : `iframe[id=${cssQuote(id)}]`;
}

/** 一层 iframe 的候选择优序（计划层裁定 6）：#id → iframe[name=…] →
 *  iframe[title=…] → 浏览器回调给出的 nth-of-type 路径。空属性不出候选
 *  （id 缺失是空串，name/title 缺失是 null、空串视同缺失）；路径恒排末尾 */
function iframeCandidates(attrs: FrameAttributes): string[] {
  const candidates: string[] = [];
  if (attrs.id !== "") candidates.push(cssIdSelector(attrs.id));
  if (attrs.name) candidates.push(`iframe[name=${cssQuote(attrs.name)}]`);
  if (attrs.title) candidates.push(`iframe[title=${cssQuote(attrs.title)}]`);
  candidates.push(attrs.path);
  return candidates;
}

/** 一层 iframe 的定位链（单 css hint）：候选逐个在父文档内判唯一
 *  （count() === 1），取首个命中；主 frame 或候选全不唯一 → undefined */
async function iframeChainOf(level: Frame): Promise<LocatorChain | undefined> {
  const parent = level.parentFrame();
  if (parent === null) return undefined;
  const attrs = await readAttributes(level);
  for (const selector of iframeCandidates(attrs)) {
    if ((await parent.locator(selector).count()) === 1) {
      return [{ by: "css", selector }];
    }
  }
  return undefined;
}

/** frame → frame 路径（自外向内，每层一条单 hint 定位链）：主 frame、
 *  嵌套超过 FRAME_PATH_MAX_DEPTH 层、任一层无可用候选 → undefined */
export async function framePathOf(
  frame: Frame,
): Promise<FramePath | undefined> {
  const levels = frameLevels(frame);
  if (levels.length === 0 || levels.length > FRAME_PATH_MAX_DEPTH) {
    return undefined;
  }
  const path: LocatorChain[] = [];
  for (const level of levels) {
    const chain = await iframeChainOf(level);
    if (chain === undefined) return undefined;
    path.push(chain);
  }
  return path;
}

/** 探测快照里第一个 ref——探测只需知道「这个 frame 的前缀是什么」 */
const FIRST_REF_RE = /\[ref=([^\]]+)\]/;

/** 单个 frame 的极浅探测：body 的一行 ai 快照（depth: 1）里第一个 ref 的
 *  frame 前缀；无 ref（空 frame）或任何异常（已分离/超时/frameset 页无
 *  body）→ undefined。限时交给 ariaSnapshot 的 timeout */
async function probeKey(
  frame: Frame,
  timeoutMs: number,
): Promise<string | undefined> {
  try {
    const snapshot = await frame
      .locator("body")
      .ariaSnapshot({ mode: "ai", timeout: timeoutMs, depth: 1 });
    const ref = FIRST_REF_RE.exec(snapshot)?.[1];
    return ref === undefined ? undefined : frameKeyOfRef(ref);
  } catch {
    return undefined;
  }
}

/** 探测面判定（类型守卫）：page 有 frames() / mainFrame() 才能探测——
 *  既有替身 page（PlaywrightPageLike 结构面）没有这两面，按「页面没有
 *  iframe」处理 */
function hasProbeFace(
  page: PlaywrightPageLike | FrameProbePage,
): page is FrameProbePage {
  return (
    "frames" in page && "mainFrame" in page && typeof page.frames === "function"
  );
}

/** 一次探测的解释状态 */
interface ProbeState {
  /** 待解释前缀：认领后要等折算结束才移出——清空即「全部解释完」。提前
   *  移出会让先折完的看到集合已空、带着缺项的表返回（Task 2 审阅发现） */
  pending: Set<string>;
  /** 已认领的前缀（同一前缀只认领一次） */
  claimed: Set<string>;
  /** 已解释出路径的前缀 → 路径 */
  found: Map<string, FramePath>;
  /** 待解释集合清空的信号（probeFrameKeys 早退的一端） */
  emptied: Promise<void>;
  /** emptied 的结算口 */
  settleEmptied: () => void;
}

/** 起一份探测状态，并接上「待解释集合清空」的结算口（结算口在 Promise
 *  executor 里接——relay-transport settleE2e 同款；executor 同步执行，
 *  占位的空函数随即被换成真结算口） */
function createProbeState(keys: ReadonlySet<string>): ProbeState {
  let settleEmptied = (): void => {};
  const emptied = new Promise<void>((resolve) => {
    settleEmptied = () => resolve();
  });
  return {
    pending: new Set(keys),
    claimed: new Set(),
    found: new Map(),
    emptied,
    settleEmptied,
  };
}

/** 单个 frame 的解释：探测出的前缀在待解释集合里且尚无人认领才认领，并
 *  折算路径；折算结束（得到路径 / 嵌套过深确定折不出 / frame 已分离而
 *  抛错）之后才把它移出待解释集合——得到路径的写进结果，移出后集合清空
 *  即发清空信号。折算期间前缀留在集合里，先折完的才不会误判「已全部
 *  解释完」 */
async function explainProbe(
  frame: Frame,
  state: ProbeState,
  timeoutMs: number,
): Promise<void> {
  const key = await probeKey(frame, timeoutMs);
  if (key === undefined) return;
  if (!state.pending.has(key) || state.claimed.has(key)) return;
  state.claimed.add(key);
  const path = await framePathOf(frame).catch(() => undefined);
  if (path !== undefined) state.found.set(key, path);
  state.pending.delete(key);
  if (state.pending.size === 0) state.settleEmptied();
}

/** 探测对象：page.frames() 里除主 frame 外的 frame（主 frame 永不探测） */
function probeTargets(page: FrameProbePage): Frame[] {
  const main = page.mainFrame();
  return page.frames().filter((frame) => frame !== main);
}

/**
 * ref 前缀探测：返回「已解释的前缀 → frame 路径」。keys 是待解释的前缀
 * （快照里 iframe 行下元素的 frameKeyOfRef 集合）；keys 为空或 page 没有
 * 探测面 → 空表。否则对各子 frame 并发起探测；待解释集合清空时立即返回
 * （不等仍在跑的探测），全部探测结束也返回。前缀折算结束才移出待解释
 * 集合，所以清空即全部解释完——返回之后表不再被追加（迟到的探测认领不到
 *  待解释前缀）。折不出路径的前缀不在表里。
 */
export async function probeFrameKeys(
  page: PlaywrightPageLike | FrameProbePage,
  keys: ReadonlySet<string>,
  timeoutMs: number,
): Promise<Map<string, FramePath>> {
  if (keys.size === 0 || !hasProbeFace(page)) return new Map();
  const state = createProbeState(keys);
  const probes = probeTargets(page).map((frame) =>
    explainProbe(frame, state, timeoutMs),
  );
  const settled = Promise.allSettled(probes).then(() => state.found);
  return Promise.race([settled, state.emptied.then(() => state.found)]);
}
