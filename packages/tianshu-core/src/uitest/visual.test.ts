// uitest 三期视觉比对纯函数单测（R24/R28）：合成 png 四例——同图 pass /
// 异图 diff（diffPng 可解码且红色高亮）/ maxDiffRatio 边界含等号
// （ratio==max 算 pass，严超才 diff）/ 尺寸不一致 size_mismatch 双尺寸
// 回传。合成图一律实色块 + alpha 恒 255：pixelmatch 的 AA 判定在实色
// 均匀区域恒 false，差像素计数即块面积，边界例的等号语义不被计数漂移
// 打穿。
import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";

import { compareVisual } from "./visual";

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
