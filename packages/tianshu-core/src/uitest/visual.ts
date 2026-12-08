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
 * - 工程版批 4（2026-12-08 EN12）：mask 涂色与多 viewport 基线三导出
 *   ——baselineFileName 基线文件名单源 / readPngSize IHDR 零解码读
 *   尺寸 / maskRegions 矩形 clip 涂黑（runner 接线在后续任务）。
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

/** EN12 mask/多 viewport（工程版批 4）：坐标矩形（Playwright boundingBox
 * 形状；元素级坐标系平移换算在 runner，本函数只按入参涂色） */
export interface MaskRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 多 viewport 基线文件名单源（EN12）：step-<n>@<w>x<h>.png——宿主四处
 * （makeReplayVisual/makeCaptureVisual/makeServerVisualContext/setBaseline）
 * 经此拼接，杜绝格式漂移 */
export function baselineFileName(
  stepIndex: number,
  viewport: { width: number; height: number },
): string {
  return `step-${stepIndex}@${viewport.width}x${viewport.height}.png`;
}

/** PNG IHDR 尺寸读取（零解码）：签名 8B + 长度 4B + "IHDR" 4B 后即宽高
 * （offset 16/20，big-endian uint32）——通用导出：当前消费面仅单测锚行
 * 为（E2E/宿主未来按需面备用），无 setBaseline 消费（裁定 7 机制修订后
 * setBaseline 按「未来重放读的名」落盘——caseCfg.viewport ?? 缺省视口，
 * 不再按 PNG 实际尺寸命名，批 4 Task 3 review 记档勘正） */
export function readPngSize(png: Buffer): { width: number; height: number } {
  if (png.length < 24 || png.readUInt32BE(12) !== 0x49484452) {
    throw new Error("非 PNG 数据（IHDR 缺失）");
  }
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** mask 涂色纯黑（裁定 3：最简单可预测） */
const MASK_RGB = [0, 0, 0] as const;

/**
 * mask 涂色（EN12，纯函数）：逐矩形与图框求交（clip——负坐标/越界安全
 * 裁掉）后涂纯黑，alpha 保持原值。返回重编码 Buffer（visual 步低频，
 * 双编解码损耗接受——不改 compareVisual 接口，捕获与比对两侧同一语义：
 * 基线即涂色图，重放 actual 亦涂色图）。
 */
export function maskRegions(png: Buffer, rects: MaskRect[]): Buffer {
  const img = PNG.sync.read(png);
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(img.width, Math.ceil(r.x + r.width));
    const y1 = Math.min(img.height, Math.ceil(r.y + r.height));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = (img.width * y + x) << 2;
        img.data[idx] = MASK_RGB[0];
        img.data[idx + 1] = MASK_RGB[1];
        img.data[idx + 2] = MASK_RGB[2];
      }
    }
  }
  return PNG.sync.write(img);
}
