// electron/domains/ai/uitest/upload-pick.ts
/**
 * 「选取本机文件」读入辅助（PA 批 4b Task 7）：把对话框选中的路径读成内联
 * 上传文件（@tianshu/core UitestUploadFile——内容一律 base64、
 * contentBase64 为 true，文本与二进制同一形态，不猜编码）。本模块只做
 * 纯逻辑分拣，不碰 electron API——文件 IO 经 io 注入，vitest 可直测
 * （spec-save.ts 先例）；对话框与读文件由调用方在主进程完成，渲染层拿到
 * 的是读好的内容而不是路径。单个文件超限或读不了只进 rejected，不拖累
 * 其余文件。
 */
import path from "node:path";
import {
  UPLOAD_FILE_MAX_BYTES,
  type UitestUploadPickResult,
} from "@tianshu/core/uitest/upload";

/** 文件 IO 注入面（生产取 node:fs/promises：sizeOf 为 stat 的 size，
 *  readFile 为整文件读入） */
export interface UploadPickIo {
  sizeOf(path: string): Promise<number>;
  readFile(path: string): Promise<Buffer>;
}

/** 只有 rejected 一条的结果（files 恒空） */
function rejectedOnly(
  name: string,
  reason: UitestUploadPickResult["rejected"][number]["reason"],
): UitestUploadPickResult {
  return { files: [], rejected: [{ name, reason }] };
}

/**
 * 单个文件的成败分拣。大小防线有两道，理由不同：
 * - 读取前按 sizeOf 判（stat）：超限就不读内容——避免把大文件整个读进
 *   内存；
 * - 读取后按实际字节数再判：stat 与读取之间文件可能变大（正在被写入），
 *   放行会产出一个过不了步骤校验的文件，用户要到保存时才看到校验错误。
 * sizeOf / readFile 抛错一律收作 unreadable（不区分原因——系统路径与
 * 错误细节不出主进程，结果里只有文件名）。
 */
export async function readOneUploadFile(
  filePath: string,
  io: UploadPickIo,
): Promise<UitestUploadPickResult> {
  const name = path.basename(filePath);
  try {
    if ((await io.sizeOf(filePath)) > UPLOAD_FILE_MAX_BYTES) {
      return rejectedOnly(name, "tooLarge");
    }
    const content = await io.readFile(filePath);
    if (content.length > UPLOAD_FILE_MAX_BYTES) {
      return rejectedOnly(name, "tooLarge");
    }
    return {
      files: [
        { name, content: content.toString("base64"), contentBase64: true },
      ],
      rejected: [],
    };
  } catch {
    return rejectedOnly(name, "unreadable");
  }
}

/**
 * 按给定次序逐个读入并归并——顺序有语义：files 的次序即用户在对话框里
 * 选定的次序（逐个 await，不并发）；空列表不碰文件系统。
 */
export async function readUploadFiles(
  paths: string[],
  io: UploadPickIo,
): Promise<UitestUploadPickResult> {
  const result: UitestUploadPickResult = { files: [], rejected: [] };
  for (const filePath of paths) {
    const one = await readOneUploadFile(filePath, io);
    result.files.push(...one.files);
    result.rejected.push(...one.rejected);
  }
  return result;
}
