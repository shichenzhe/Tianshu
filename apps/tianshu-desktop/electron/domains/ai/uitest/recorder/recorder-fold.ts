// electron/domains/ai/uitest/recorder/recorder-fold.ts
/**
 * 录制事件流去噪折叠纯函数（第二批 Task 1，spec R15 前置）：注入脚本经
 * exposeBinding 上抛的 RecorderEvent 流 → 结构化 UitestStep[]（六 kind
 * 既有形态，零新 schema——R18）。折叠规则（产物以测试全分支锚定；第三
 * 批多标签捕获起 input 合并与 navigate 去抖均按事件携带的 page 序号分
 * 桶——分桶只影响合并/去抖判定，步骤产出顺序仍为事件时间序；无 page
 * 键的旧事件归同一 undefined 桶，既有行为零破坏）：
 * 1. 同 page 同 chain 深等的连续 input 合并为单 act fill（后值覆盖——
 *    流式替换末尾 fill 的 value；连续段无时间窗限制，只要求中间无其他
 *    事件）；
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
 * 7. 空事件流 → []。
 * 消费方：Task 3 RecorderHost（事件累积折叠，每产新步 onStep 回调）。
 */
import type { LocatorChain, UitestStep } from "@tianshu/core/uitest/schema";

/**
 * 录制事件（跨任务契约，注入脚本 → exposeBinding 载荷）：定位链已在
 * 脚本内算好（R16——role+name/text 兜底的 2-4 级回退链），fold 只做
 * 去噪折叠，不碰 DOM 语义。page 为 host 侧 enrich 的标签页序号（第三批
 * 多标签捕获：脚本不改，binding 回调 source.page 映射会话内递增序号）；
 * 缺席（undefined）收容无 page 维度的旧事件——全部归同一桶，既有行为
 * 零破坏。
 */
export type RecorderEvent =
  | {
      type: "click";
      chain: LocatorChain;
      ts: number;
      page?: number;
    }
  | {
      type: "input";
      chain: LocatorChain;
      value: string;
      ts: number;
      page?: number;
    }
  | {
      type: "change";
      chain: LocatorChain;
      value: string;
      ts: number;
      page?: number;
    }
  | {
      type: "keydown";
      chain: LocatorChain;
      key: string;
      ts: number;
      page?: number;
    }
  | { type: "navigate"; url: string; ts: number; page?: number };

/** 导航归并窗缺省（ms）——Enter 合成语义与 navigate 去抖共用 */
export const DEFAULT_LINK_NAV_MS = 500;

/** act fill 步窄类型（合并需回写 value，UitestStep 联合上不可直赋） */
interface FillStep {
  kind: "act";
  action: "fill";
  locators: LocatorChain;
  value: string;
}

/**
 * 流式尾部聚合状态（存活期 = 同 page 同 chain 连续 input 段）：fill 持
 * 段内步引用与 chain/value，ts 记段内最新 input 时刻（规则 2 窗口锚点
 * ——Enter 产物同形故实现不分支，状态保真备演进）；page 记段所属标签
 * （第三批 per-page 分桶——同链异 page 不并入同段）。
 */
interface LastInput {
  fill: FillStep;
  ts: number;
  page?: number;
}

/** 每 page 的 navigate 去抖状态（第三批 per-page 分桶）：gotoUrl 为该
 * page 最近一声产步 goto 的 URL，navTs 为该 page 最近一声 navigate 事件
 * 时刻（含被去抖丢弃的）；undefined 键收容无 page 维度的旧事件 */
interface NavBucket {
  gotoUrl: string | null;
  navTs: number | null;
}

/** chain 深等比较（LocatorHint 字面量形态、键序脚本侧稳定——JSON 比对） */
function sameChain(a: LocatorChain, b: LocatorChain): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** act 步构造：click 无 value；fill/select/press 带 value（press 为键名） */
function actStep(
  action: "click" | "fill" | "select" | "press",
  locators: LocatorChain,
  value?: string,
): UitestStep {
  return value === undefined
    ? { kind: "act", action, locators }
    : { kind: "act", action, locators, value };
}

/**
 * 事件流 → 步骤序列（纯函数）：单趟 switch 分派 + 尾部聚合状态机——
 * lastInput 命中（同链深等）则流式替换末尾 fill 的 value（规则 1），
 * 否则产新步；navigate 双判据去抖（规则 6）。
 */
export function foldRecordedSteps(
  events: RecorderEvent[],
  opts?: { linkNavMs?: number },
): UitestStep[] {
  const linkNavMs = opts?.linkNavMs ?? DEFAULT_LINK_NAV_MS;
  const steps: UitestStep[] = [];
  let lastInput: LastInput | null = null;
  /** per-page navigate 去抖分桶（无 page 旧事件归 undefined 同桶） */
  const navBuckets = new Map<number | undefined, NavBucket>();

  for (const event of events) {
    // 任何非 input 事件终结连续 input 段（规则 1 合并前提——事件级，
    // 产不产步、去不去抖都算「中间的其他事件」）
    if (event.type !== "input") {
      lastInput = null;
    }
    switch (event.type) {
      case "click":
        steps.push(actStep("click", event.chain));
        break;
      case "input": {
        if (
          lastInput &&
          lastInput.page === event.page &&
          sameChain(lastInput.fill.locators, event.chain)
        ) {
          lastInput.fill.value = event.value;
          lastInput.ts = event.ts;
        } else {
          const fill: FillStep = {
            kind: "act",
            action: "fill",
            locators: event.chain,
            value: event.value,
          };
          steps.push(fill);
          lastInput = { fill, ts: event.ts, page: event.page };
        }
        break;
      }
      case "change":
        steps.push(actStep("select", event.chain, event.value));
        break;
      case "keydown":
        steps.push(actStep("press", event.chain, event.key));
        break;
      case "navigate": {
        // 同 page 同 URL/间隔才去抖（第三批 per-page 分桶）：判据比较
        // 对象均为该 page 桶内前一声，异 page 事件不触发也不重置本桶
        const bucket = navBuckets.get(event.page) ?? {
          gotoUrl: null,
          navTs: null,
        };
        const duplicate =
          bucket.gotoUrl === event.url ||
          (bucket.navTs !== null && event.ts - bucket.navTs < linkNavMs);
        bucket.navTs = event.ts;
        if (!duplicate) {
          steps.push({ kind: "goto", url: event.url });
          bucket.gotoUrl = event.url;
        }
        navBuckets.set(event.page, bucket);
        break;
      }
    }
  }
  return steps;
}
