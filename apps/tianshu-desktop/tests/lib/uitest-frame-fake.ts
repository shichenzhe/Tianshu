import type { Frame, Page } from "playwright-core";
import { vi } from "vitest";

/** 单个替身 frame 的剧本 */
export interface FakeFrameSpec {
  /** 父 frame 在入参里的下标；缺省 = 直接挂在主 frame 下 */
  parent?: number;
  /** 一行探测快照文本（如 "- generic [ref=f5e1]:"）；缺省空串（空 frame） */
  probe?: string;
  /** 探测抛错（已分离、超时） */
  probeError?: Error;
  /** 探测耗时（毫秒，缺省 0） */
  probeDelayMs?: number;
  /** 探测永不返回（挂起的 frame）——不起定时器 */
  hang?: boolean;
  /** frameElement() 抛错（frame 已分离） */
  frameError?: Error;
  /** frameElement().evaluate 回传的 iframe 元素属性 */
  attrs?: {
    id?: string;
    name?: string | null;
    title?: string | null;
    path?: string;
  };
  /** 选择器 → 该 iframe 元素在父文档内的命中数（未登记的选择器记 0） */
  hits?: Record<string, number>;
}

export interface FakeFrameWorld {
  page: Page;
  main: Frame;
  /** 子 frame，顺序同入参 */
  frames: Frame[];
  /** 各子 frame 被探测的次数（下标同 frames） */
  probes: number[];
  /** 主 frame 被探测的次数（应为 0） */
  mainProbes: number;
}

export const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export function makeFrameWorld(specs: FakeFrameSpec[]): FakeFrameWorld {
  const probes = specs.map(() => 0);
  const frames: Frame[] = [];
  const world: FakeFrameWorld = {
    page: {} as Page,
    main: {} as Frame,
    frames,
    probes,
    mainProbes: 0,
  };
  function makeFrame(index: number | null): Frame {
    const spec = index === null ? undefined : specs[index];
    const frame = {
      locator: vi.fn((selector: string) => ({
        count: async () =>
          specs.reduce(
            (sum, child, i) =>
              i !== index && (child.parent ?? null) === index
                ? sum + (child.hits?.[selector] ?? 0)
                : sum,
            0,
          ),
        ariaSnapshot: vi.fn(async () => {
          if (spec === undefined) {
            world.mainProbes += 1;
            return "";
          }
          probes[index as number] += 1;
          if (spec.hang === true) await new Promise<never>(() => {});
          if (spec.probeDelayMs !== undefined) await sleep(spec.probeDelayMs);
          if (spec.probeError !== undefined) throw spec.probeError;
          return spec.probe ?? "";
        }),
      })),
      parentFrame: () =>
        index === null ? null : (frames[spec?.parent ?? -1] ?? world.main),
      frameElement: async () => {
        if (spec?.frameError !== undefined) throw spec.frameError;
        return {
          evaluate: async () => ({
            id: "",
            name: null,
            title: null,
            path: "body > iframe",
            ...spec?.attrs,
          }),
          dispose: async () => {},
        };
      },
    };
    return frame as unknown as Frame;
  }
  world.main = makeFrame(null);
  specs.forEach((_spec, index) => frames.push(makeFrame(index)));
  world.page = {
    frames: () => [world.main, ...frames],
    mainFrame: () => world.main,
  } as unknown as Page;
  return world;
}
