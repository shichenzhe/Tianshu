/**
 * PA 批 4b Task 1（2026-12-14）：upload 契约单份——文件形态、个数与内容
 * 上限、哨兵常量、zod schema、选取结果形状。文件内容内联在步骤里（文本放
 * content，二进制放 base64——contentBase64 为 true），不落盘、不依赖文件
 * 系统；驱动在消费端解码（netMock bodyBase64 先例）。步骤 schema（schema.ts
 * 的 act 臂 files）与会话工具参数面共用本模块；修复 prompt 的省略与保存时
 * 的回填在 upload-omit.ts。本模块不依赖 schema.ts（无循环）。
 */
import { z } from "zod";

/** 一步 upload 的文件个数上限（每步 1–10 个） */
export const UPLOAD_MAX_FILES = 10;
/** 单个文件 content 的字符上限（按 JS 字符串长度，即 UTF-16 码元） */
export const UPLOAD_FILE_CONTENT_MAX = 128_000;
/** 一步内各文件 content 的合计字符上限 */
export const UPLOAD_STEP_CONTENT_MAX = 256_000;
/** 「选取本机文件」读入的原始字节上限——96,000 字节的 base64 恰为
 *  128,000 字符（UPLOAD_FILE_CONTENT_MAX），再多一字节就超单文件上限 */
export const UPLOAD_FILE_MAX_BYTES = 96_000;
/** 修复 prompt 里超长上传内容的省略哨兵（保存时按步序号 + 文件序号从
 *  既有用例回填原内容） */
export const UPLOAD_CONTENT_OMITTED = "<<content-omitted>>";
/** 修复 prompt 省略上传内容的阈值（content 超过此字符数才换成哨兵） */
export const HEAL_UPLOAD_CONTENT_LIMIT = 200;

/** 上传文件（内容内联）：name 须是纯文件名；content 必填（录制占位为
 *  空串，完整性交给编辑器与驱动）；contentBase64 为 true 时 content 是
 *  base64，否则按 utf8 文本 */
export interface UitestUploadFile {
  name: string;
  mimeType?: string;
  content: string;
  contentBase64?: boolean;
}

/** 「选取本机文件」的结果（两端共享故放 core）：放得下的文件与被拒清单
 *  （tooLarge 超 UPLOAD_FILE_MAX_BYTES / unreadable 读不了 / empty 0 字节
 *  ——与录制占位（content 为空）无法区分，选取通道显式拒收；PA 批 4b
 *  终审修复波起）——单个文件超限、为空或读不了不拖累其余文件 */
export interface UitestUploadPickResult {
  files: UitestUploadFile[];
  rejected: Array<{
    name: string;
    reason: "tooLarge" | "unreadable" | "empty";
  }>;
}

/** 规范 base64（带填充）：若干整组四字符 + 可选的末组（两组 == 或三组
 *  =）。Buffer.from(content, "base64") 对缺位或夹带其它字符的输入静默解出
 *  垃圾，故在解析期拒收 */
const BASE64_RE =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** 上传文件：name 须是纯文件名；content 必填（录制占位为空串）；base64 合法性在解析期守 */
export const uitestUploadFileSchema: z.ZodType<UitestUploadFile> = z
  .object({
    name: z
      .string()
      .min(1, "上传文件的 name 不能为空")
      .refine((name) => !/[\\/]/.test(name), {
        message: "上传文件的 name 须是纯文件名（不含 / 与 \\）",
      }),
    mimeType: z.string().optional(),
    content: z
      .string()
      .max(
        UPLOAD_FILE_CONTENT_MAX,
        `单个上传文件的内容不能超过 ${UPLOAD_FILE_CONTENT_MAX} 字符`,
      ),
    contentBase64: z.boolean().optional(),
  })
  .refine(
    (file) => file.contentBase64 !== true || BASE64_RE.test(file.content),
    {
      message: "contentBase64 为 true 时 content 须是合法 base64",
      path: ["content"],
    },
  );

/** 一步的文件列表：1–10 个、content 合计不超上限 */
export const uitestUploadFilesSchema: z.ZodType<UitestUploadFile[]> = z
  .array(uitestUploadFileSchema)
  .min(1, "upload 至少要有一个文件")
  .max(UPLOAD_MAX_FILES, `upload 每步最多 ${UPLOAD_MAX_FILES} 个文件`)
  .refine(
    (files) =>
      files.reduce((sum, file) => sum + file.content.length, 0) <=
      UPLOAD_STEP_CONTENT_MAX,
    {
      message: `upload 一步的内容合计不能超过 ${UPLOAD_STEP_CONTENT_MAX} 字符`,
    },
  );
