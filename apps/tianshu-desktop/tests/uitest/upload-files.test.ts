// PA 批 4b Task 8：选中的文件并入现有列表时的分拣——个数与内容合计两个上限。
// 每条夹具本身是合法列表（过得了 core 的 uitestUploadFilesSchema），并入产物
// 再交真实校验器过一遍——编辑器的分拣口径与 schema 的上限不许走散。
import { describe, expect, it } from "vitest";
import {
  UPLOAD_FILE_CONTENT_MAX,
  UPLOAD_MAX_FILES,
  UPLOAD_STEP_CONTENT_MAX,
  uitestUploadFilesSchema,
} from "@tianshu/core/uitest/upload";
import type { UitestUploadFile } from "@tianshu/core/uitest/upload";
import { fitPickedFiles } from "../../src-react/domains/ai/uitest/lib/upload-files";

// 纯文本文件（不带 contentBase64——任意长度都过得了 schema 的 base64
// 校验；分拣只看 content 的字符数）
const file = (name: string, size: number): UitestUploadFile => ({
  name,
  content: "A".repeat(size),
});

/** 并入产物过真实校验器——只在 current 自身合法的用例里调（已超限的
 *  current 连自己都过不了上限） */
function expectValidMerge(
  current: UitestUploadFile[],
  added: UitestUploadFile[],
) {
  expect(
    uitestUploadFilesSchema.safeParse([...current, ...added]).success,
  ).toBe(true);
}

describe("fitPickedFiles（PA 批 4b）", () => {
  it("全部放得下 → added 照序、overflow 为空；picked 为空 → added 为空", () => {
    const picked = [file("a.txt", 3), file("b.txt", 5)];
    expect(fitPickedFiles([file("old.txt", 2)], picked)).toEqual({
      added: picked,
      overflow: [],
    });
    expect(fitPickedFiles([file("old.txt", 2)], [])).toEqual({
      added: [],
      overflow: [],
    });
    expectValidMerge([file("old.txt", 2)], picked);
  });

  it("超出个数上限的进 overflow（已有个数算在内）", () => {
    const current = Array.from({ length: UPLOAD_MAX_FILES - 1 }, (_, i) =>
      file(`old-${i}.txt`, 1),
    );
    const out = fitPickedFiles(current, [
      file("ok.txt", 1),
      file("over.txt", 1),
    ]);
    expect(out.added.map((f) => f.name)).toEqual(["ok.txt"]);
    expect(out.overflow.map((f) => f.name)).toEqual(["over.txt"]);
    // 并入后恰 10 个（上限含端点）过得了 schema
    expectValidMerge(current, out.added);
  });

  it("超出内容合计上限的进 overflow；之后的文件若放得下仍收下", () => {
    // 现有两个合法文件合计 UPLOAD_STEP_CONTENT_MAX - 10（单个都不超
    // UPLOAD_FILE_CONTENT_MAX——夹具自己是合法列表）
    const current = [
      file("old-a.bin", UPLOAD_FILE_CONTENT_MAX),
      file("old-b.bin", UPLOAD_STEP_CONTENT_MAX - 10 - UPLOAD_FILE_CONTENT_MAX),
    ];
    const out = fitPickedFiles(current, [
      file("big.bin", 11),
      file("small.txt", 10),
      file("next.txt", 1),
    ]);
    expect(out.added.map((f) => f.name)).toEqual(["small.txt"]);
    expect(out.overflow.map((f) => f.name)).toEqual(["big.bin", "next.txt"]);
    // small.txt 并入后合计恰为上限（<= 含端点）过得了 schema
    expectValidMerge(current, out.added);
  });

  it("现有列表已超限时，选中的全部进 overflow", () => {
    const out = fitPickedFiles(
      [file("huge.bin", UPLOAD_STEP_CONTENT_MAX + 1)],
      [file("a.txt", 1)],
    );
    expect(out).toEqual({ added: [], overflow: [file("a.txt", 1)] });
  });
});
