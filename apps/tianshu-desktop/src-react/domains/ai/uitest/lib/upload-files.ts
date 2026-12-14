// src-react/domains/ai/uitest/lib/upload-files.ts
/**
 * 「选取本机文件」的结果并入现有文件列表时的分拣（PA 批 4b Task 8）。
 * 选取通道（Task 7）只管单个文件读不读得进来，不设每步的个数与合计上限
 * ——每步的两个上限（个数 ≤ UPLOAD_MAX_FILES、content 合计 ≤
 * UPLOAD_STEP_CONTENT_MAX，core upload 契约单份）在这里收口：按选中顺序
 * 收下还放得下的，放不下的进 overflow（调用方逐个 toast 指名原因）。某个
 * 文件放不下不影响其后的文件（放得下的照常收下）；现有列表自身已超限时
 * 选中的全部放不下。
 */
import {
  UPLOAD_MAX_FILES,
  UPLOAD_STEP_CONTENT_MAX,
  type UitestUploadFile,
} from "@tianshu/core/uitest/upload";

/** 把选中的文件按顺序分拣成「放得下的」与「放不下的」（已有一并算入两个
 *  上限） */
export function fitPickedFiles(
  current: UitestUploadFile[],
  picked: UitestUploadFile[],
): { added: UitestUploadFile[]; overflow: UitestUploadFile[] } {
  const added: UitestUploadFile[] = [];
  const overflow: UitestUploadFile[] = [];
  let used = current.reduce((sum, file) => sum + file.content.length, 0);
  for (const file of picked) {
    const fits =
      current.length + added.length < UPLOAD_MAX_FILES &&
      used + file.content.length <= UPLOAD_STEP_CONTENT_MAX;
    if (fits) {
      added.push(file);
      used += file.content.length;
    } else {
      overflow.push(file);
    }
  }
  return { added, overflow };
}
