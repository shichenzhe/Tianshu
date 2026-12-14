import { describe, expect, it } from "vitest";
import {
  HEAL_UPLOAD_CONTENT_LIMIT,
  UPLOAD_CONTENT_OMITTED,
  UPLOAD_FILE_CONTENT_MAX,
  UPLOAD_FILE_MAX_BYTES,
  UPLOAD_MAX_FILES,
  UPLOAD_STEP_CONTENT_MAX,
  uitestUploadFileSchema,
} from "./upload";

// PA 批 4b Task 1：upload 契约的常量与 base64 规则。
describe("upload 契约（PA 批 4b）", () => {
  it("上限取 spec 数值；96,000 字节的 base64 恰为 128,000 字符", () => {
    expect([
      UPLOAD_MAX_FILES,
      UPLOAD_FILE_CONTENT_MAX,
      UPLOAD_STEP_CONTENT_MAX,
      HEAL_UPLOAD_CONTENT_LIMIT,
    ]).toEqual([10, 128_000, 256_000, 200]);
    expect(UPLOAD_FILE_MAX_BYTES).toBe(96_000);
    expect(Buffer.alloc(UPLOAD_FILE_MAX_BYTES).toString("base64")).toHaveLength(
      UPLOAD_FILE_CONTENT_MAX,
    );
    expect(
      Buffer.alloc(UPLOAD_FILE_MAX_BYTES + 1).toString("base64"),
    ).toHaveLength(UPLOAD_FILE_CONTENT_MAX + 4);
    expect(UPLOAD_CONTENT_OMITTED).toBe("<<content-omitted>>");
  });

  it("base64 规则：空串、一组 / 两组 / 三组结尾的合法形态通过，缺位或含非法字符不通过", () => {
    for (const content of ["", "QQ==", "QUJD", "QUJDRA=="]) {
      expect(
        uitestUploadFileSchema.safeParse({
          name: "a",
          content,
          contentBase64: true,
        }).success,
        content,
      ).toBe(true);
    }
    for (const content of ["A", "QUJDRA=", "QUJD RA==", "===="]) {
      expect(
        uitestUploadFileSchema.safeParse({
          name: "a",
          content,
          contentBase64: true,
        }).success,
        content,
      ).toBe(false);
    }
  });

  it("contentBase64 不为 true 时 content 不受 base64 规则约束", () => {
    expect(
      uitestUploadFileSchema.safeParse({ name: "a", content: "不是 base64" })
        .success,
    ).toBe(true);
    expect(
      uitestUploadFileSchema.safeParse({
        name: "a",
        content: "不是 base64",
        contentBase64: false,
      }).success,
    ).toBe(true);
  });
});
