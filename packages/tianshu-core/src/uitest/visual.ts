/**
 * uitest 三期视觉比对纯函数（2026-11-27 spec §3.1，R24/R28/R30）：pngjs
 * 解码 + pixelmatch 像素级比对，三态结果判别联合（pass / diff /
 * size_mismatch）——runner 视觉分支与 server 三期复用同源消费。
 * - maxDiffRatio 为整体 diff 率上限（像素数/总像素），<= 上限即 pass
 *   （含等号，R26 首跑捕获语义之外唯一隐性通过口）；超阈回传 diffPng
 *   （pixelmatch diffImage，差像素红色高亮）供落盘与 RunDetail 三图；
 * - pixelmatch per-pixel threshold 固定 0.1 内置不外露（R24）；
 * - 依赖口径：pixelmatch 锁 ^5.3.0（最后 CJS 版）——6+ 纯 ESM；Node
 *   20.19+ 的 require(esm) 虽已默认启用、bundle 侧亦可内联消化，但
 *   server jest 的 CJS 加载器对外部 ESM 包仍需 transformIgnorePatterns
 *   配置面改动；锁 5.3.0 保 dist require/jest/bundle 三消费面零配置
 *   改动，且 @types/pixelmatch 5.x 直接对齐，比对 API（threshold 选项
 *   + diff 图回填 + Buffer 形参）与 6+ 零差异。pngjs ^7 CJS。
 */
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";

/** pixelmatch per-pixel 判定阈值（固定 0.1，spec R24 内置不外露） */
const PIXELMATCH_THRESHOLD = 0.1;

export interface VisualCompareInput {
  /** 基线 png（宿主 loadBaseline 产物） */
  baseline: Buffer;
  /** 实际 png（driver 视口截图） */
  actual: Buffer;
  /** 整体 diff 率上限（0–1，缺省语义在 runner） */
  maxDiffRatio: number;
}

/** 比对三态：pass（<= 阈）/ diff（超阈，带率与 diff 图）/ 尺寸不一致 */
export type VisualCompareResult =
  | { kind: "pass" }
  | { kind: "diff"; diffRatio: number; diffPng: Buffer }
  | {
      kind: "size_mismatch";
      baselineSize: { w: number; h: number };
      actualSize: { w: number; h: number };
    };

/**
 * 视觉比对：pngjs 同步解码 → 尺寸守门（R28：尺寸不一致直接
 * size_mismatch，不比内容）→ pixelmatch（per-pixel threshold 0.1）逐
 * 像素比对 → diff 率 <= maxDiffRatio 判 pass，超阈回传率 + diff 图。
 * 解码失败（非法 png）向上抛 Error，由 runner 视觉分支转步 failed。
 */
export function compareVisual(i: VisualCompareInput): VisualCompareResult {
  const baseline = PNG.sync.read(i.baseline);
  const actual = PNG.sync.read(i.actual);
  if (baseline.width !== actual.width || baseline.height !== actual.height) {
    return {
      kind: "size_mismatch",
      baselineSize: { w: baseline.width, h: baseline.height },
      actualSize: { w: actual.width, h: actual.height },
    };
  }
  const { width, height } = baseline;
  const diff = new PNG({ width, height });
  const diffPixels = pixelmatch(
    baseline.data,
    actual.data,
    diff.data,
    width,
    height,
    { threshold: PIXELMATCH_THRESHOLD },
  );
  const diffRatio = diffPixels / (width * height);
  if (diffRatio <= i.maxDiffRatio) return { kind: "pass" };
  return { kind: "diff", diffRatio, diffPng: PNG.sync.write(diff) };
}
