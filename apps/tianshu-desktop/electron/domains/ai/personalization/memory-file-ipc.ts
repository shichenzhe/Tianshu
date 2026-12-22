/**
 * 个人记忆文件的 IPC 面（MF，RM 批，spec 2026-12-22 §5.9）：设置页「记忆文件」行的
 * 三个 invoke 通道——取信息（路径 + 是否超限，缺席先补建）、用系统默认应用打开、
 * 在系统文件管理器中显示。userId 一律经 token 解出（handleUser），前端不传。
 * 失败以错误码抛出（MEMORY_FILE_UNAVAILABLE / MEMORY_FILE_OPEN_FAILED /
 * MEMORY_FILE_REVEAL_FAILED），渲染层映射 i18n 文案。
 * 独立于 MemoryService（其单测的 electron 桩不带 shell）——本模块只有自己的测试
 * 触达 electron。纪律：禁用 enum 与构造参数属性。
 */
import { shell } from "electron";
import { handleUser } from "../../../commons/ipc-user";
import Log from "../../../commons/Log";
import { loadPersonalization } from "./personalization.repo";
import {
  ensureMemoryFile,
  readShadowProfile,
  type MemoryFileInfo,
} from "./memory-file";

/** 本 IPC 面的服务结构子集（MemoryFileService 实例天然满足；测试替身不引类构造） */
export interface MemoryFileFace {
  fileInfo(userId: number): Promise<MemoryFileInfo | null>;
  openFile(userId: number): Promise<string>;
  revealFile(userId: number): Promise<void>;
}

export class MemoryFileService {
  /** 记忆文件信息：确保文件在场（缺席以影子行原文补建）；文件面未装配 / 未登录态返回 null */
  async fileInfo(userId: number): Promise<MemoryFileInfo | null> {
    // 补建底稿取影子行原文（RM32）：生效副本已截到 8000 字符，
    // 超限画像用它补建会丢掉超出部分；影子行也没有才回落生效副本
    const shadow = await readShadowProfile(userId);
    const fallback =
      shadow ?? (await loadPersonalization(userId)).memoryProfile;
    return ensureMemoryFile(userId, fallback);
  }

  /** 用系统默认应用打开记忆文件；返回文件路径 */
  async openFile(userId: number): Promise<string> {
    const info = await this.ensuredFileOf(userId);
    const openError = await shell.openPath(info.path);
    if (openError) {
      Log.warn(`[memory-file] 记忆文件打开失败：${openError}`);
      throw new Error("MEMORY_FILE_OPEN_FAILED");
    }
    return info.path;
  }

  /** 在系统文件管理器中显示记忆文件 */
  async revealFile(userId: number): Promise<void> {
    const info = await this.ensuredFileOf(userId);
    try {
      shell.showItemInFolder(info.path);
    } catch (error) {
      Log.warn("[memory-file] 记忆文件显示位置失败", error);
      throw new Error("MEMORY_FILE_REVEAL_FAILED", { cause: error });
    }
  }

  /** 打开 / 显示位置的共用前置：记忆文件在场（缺席先补建） */
  private async ensuredFileOf(userId: number): Promise<MemoryFileInfo> {
    const info = await this.fileInfo(userId);
    if (info === null) {
      throw new Error("MEMORY_FILE_UNAVAILABLE");
    }
    return info;
  }
}

/** 注册三通道（Application 在 MemoryService.registerIpc 之后调用） */
export function registerMemoryFileIpc(face: MemoryFileFace): void {
  handleUser("personalization:memoryFileInfo", (_, userId) =>
    face.fileInfo(userId),
  );
  handleUser("personalization:openMemoryFile", (_, userId) =>
    face.openFile(userId),
  );
  handleUser("personalization:revealMemoryFile", (_, userId) =>
    face.revealFile(userId),
  );
}
