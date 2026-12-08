// uitest 三期视觉比对纯函数单测（R24/R28）：合成 png 四例——同图 pass /
// 异图 diff（diffPng 可解码且红色高亮）/ maxDiffRatio 边界含等号
// （ratio==max 算 pass，严超才 diff）/ 尺寸不一致 size_mismatch 双尺寸
// 回传。合成图一律实色块 + alpha 恒 255：pixelmatch 的 AA 判定在实色
// 均匀区域恒 false，差像素计数即块面积，边界例的等号语义不被计数漂移
// 打穿。
// 工程版批 4（EN12）追加：baselineFileName 文件名拼接 / readPngSize
// IHDR 零解码读尺寸（非 PNG throw）/ maskRegions 矩形 clip 涂黑（矩形
// 外保持原色、负坐标越界安全、空数组等效图）。
import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";

import {
  baselineFileName,
  compareVisual,
  maskRegions,
  readPngSize,
} from "./visual";

type Rgb = [number, number, number];

/** 画布 + 左上角 bw×bh 实色块（块色/底色显式传参，alpha 恒 255） */
function canvasWithBlock(
  w: number,
  h: number,
  bw: number,
  bh: number,
  block: Rgb,
  bg: Rgb,
): Buffer {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const colored = y < bh && x < bw;
      const c = colored ? block : bg;
      png.data[p] = c[0];
      png.data[p + 1] = c[1];
      png.data[p + 2] = c[2];
      png.data[p + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

/** 全画布实色 png */
function solidPng(w: number, h: number, rgb: Rgb): Buffer {
  return canvasWithBlock(w, h, w, h, rgb, rgb);
}

/** 全画布实色 png（EN12 批 4 用例助手，与 solidPng 同义——一维直填形态） */
function makePng(w: number, h: number, rgb: [number, number, number]): Buffer {
  const img = new PNG({ width: w, height: h });
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = rgb[0];
    img.data[i + 1] = rgb[1];
    img.data[i + 2] = rgb[2];
    img.data[i + 3] = 255;
  }
  return PNG.sync.write(img);
}

describe("compareVisual", () => {
  it("同图 → pass", () => {
    const png = solidPng(10, 10, [0, 0, 0]);
    expect(
      compareVisual({ baseline: png, actual: png, maxDiffRatio: 0.02 }),
    ).toEqual({ kind: "pass" });
  });

  it("异图超阈 → diff，diffRatio>0 且 diffPng 可解码、尺寸同源、红色高亮", () => {
    const baseline = solidPng(10, 10, [255, 0, 0]);
    const actual = solidPng(10, 10, [0, 0, 255]);
    const r = compareVisual({ baseline, actual, maxDiffRatio: 0.02 });
    expect(r.kind).toBe("diff");
    if (r.kind !== "diff") return;
    expect(r.diffRatio).toBe(1);
    expect(r.diffPng.length).toBeGreaterThan(0);
    const decoded = PNG.sync.read(r.diffPng);
    expect(decoded.width).toBe(10);
    expect(decoded.height).toBe(10);
    // pixelmatch diff 图：差像素染 diffColor（255,0,0）
    expect(Array.from(decoded.data.slice(0, 4))).toEqual([255, 0, 0, 255]);
  });

  it("maxDiffRatio 边界含等号：ratio==max 算 pass，严超才 diff", () => {
    // 100×100 = 10000 px，maxDiffRatio 0.02 → 阈恰 200 px；白块 100×2
    // 于黑底（pixelmatch 对实色均匀区计数恒等于块面积，探针实证）
    const baseline = solidPng(100, 100, [0, 0, 0]);
    const justAt = canvasWithBlock(
      100,
      100,
      100,
      2,
      [255, 255, 255],
      [0, 0, 0],
    );
    expect(
      compareVisual({ baseline, actual: justAt, maxDiffRatio: 0.02 }),
    ).toEqual({ kind: "pass" });
    // 严超 1 px：白块 67×3 = 201 px（2.01%>2%）→ diff
    const justOver = canvasWithBlock(
      100,
      100,
      67,
      3,
      [255, 255, 255],
      [0, 0, 0],
    );
    const r = compareVisual({ baseline, actual: justOver, maxDiffRatio: 0.02 });
    expect(r.kind).toBe("diff");
    if (r.kind !== "diff") return;
    expect(r.diffRatio).toBeCloseTo(0.0201, 5);
  });

  it("尺寸不一致 → size_mismatch，双尺寸回传", () => {
    const baseline = solidPng(10, 10, [0, 0, 0]);
    const actual = solidPng(20, 20, [0, 0, 0]);
    expect(compareVisual({ baseline, actual, maxDiffRatio: 0.02 })).toEqual({
      kind: "size_mismatch",
      baselineSize: { w: 10, h: 10 },
      actualSize: { w: 20, h: 20 },
    });
  });
});

describe("baselineFileName", () => {
  it("按 step-<n>@<w>x<h>.png 拼接", () => {
    expect(baselineFileName(3, { width: 1280, height: 720 })).toBe(
      "step-3@1280x720.png",
    );
  });
});

describe("readPngSize", () => {
  it("读 IHDR 宽高（零解码）", () => {
    const png = makePng(320, 200, [255, 0, 0]);
    expect(readPngSize(png)).toEqual({ width: 320, height: 200 });
  });
  it("非 PNG 数据 throw", () => {
    expect(() => readPngSize(Buffer.from("not a png"))).toThrow(/PNG/);
  });
});

describe("maskRegions", () => {
  it("矩形内涂黑，矩形外保持原色", () => {
    const png = makePng(4, 4, [255, 255, 255]);
    const out = maskRegions(png, [{ x: 1, y: 1, width: 2, height: 1 }]);
    const img = PNG.sync.read(out);
    // (0,0) 保持白
    expect(img.data[0]).toBe(255);
    // (1,1) 涂黑
    const idx = (4 * 1 + 1) << 2;
    expect(img.data[idx]).toBe(0);
    expect(img.data[idx + 1]).toBe(0);
    expect(img.data[idx + 2]).toBe(0);
    // alpha 不动
    expect(img.data[idx + 3]).toBe(255);
  });
  it("负坐标与越界矩形 clip 安全（不炸不涂出界）", () => {
    const png = makePng(4, 4, [255, 255, 255]);
    const out = maskRegions(png, [
      { x: -2, y: -2, width: 4, height: 4 },
      { x: 3, y: 3, width: 10, height: 10 },
    ]);
    const img = PNG.sync.read(out);
    // (0,0) 被第一个矩形涂黑（交集部分）
    expect(img.data[0]).toBe(0);
    // (3,3) 被第二个矩形涂黑
    const idx = (4 * 3 + 3) << 2;
    expect(img.data[idx]).toBe(0);
  });
  it("空矩形数组返回等效图（可解码且尺寸不变）", () => {
    const png = makePng(4, 4, [10, 20, 30]);
    const img = PNG.sync.read(maskRegions(png, []));
    expect(img.width).toBe(4);
    expect(img.height).toBe(4);
    expect(img.data[0]).toBe(10);
  });
});
