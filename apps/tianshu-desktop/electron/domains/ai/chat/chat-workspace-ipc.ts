/**
 * 工作空间目录绑定 IPC（workspace:bindDirectory/unbindDirectory/openLocal）
 * ——2026-12-02 自 chat.service.ts registerHandlers 迁出（P1-7 拆分批）：
 * 目录选择弹窗在主进程（dialog 属 GUI，repo 不引 electron），用户取消
 * 返回 null 渲染层静默处理；存入前归一化（resolve + 去尾分隔符）。
 * 依赖注入 SessionRepository 的两个写方法；通道行为与注册时序逐字保持。
 */
import { dialog } from "electron";
import path from "node:path";
import { handleUser } from "../../../commons/ipc-user";
import { normalizeWorkspacePath } from "../agent/workspace-path";
import type { WorkspaceRecord } from "../../../../src-react/domains/ai/api/workspace.api";

/** 最小依赖面（SessionRepository 两写方法的结构子集——返回协变兼容） */
export interface WorkspaceIpcDeps {
  updateWorkspaceBoundDirectory: (
    workspaceId: number,
    directoryPath: string | null,
    userId: number,
  ) => Promise<WorkspaceRecord | null>;
  createWorkspace: (
    params: { name: string; directoryPath: string },
    userId: number,
  ) => Promise<WorkspaceRecord | null>;
}

/** 注册 workspace:* 三通道 */
export function registerWorkspaceIpc(deps: WorkspaceIpcDeps): void {
  // P1 工作空间目录绑定：目录选择弹窗在主进程（dialog 属 GUI，repo 不引 electron）。
  // 用户取消返回 null，渲染层静默处理；存入前归一化（resolve + 去尾分隔符）
  handleUser(
    "workspace:bindDirectory",
    async (_, userId, workspaceId: number): Promise<WorkspaceRecord | null> => {
      const result = await dialog.showOpenDialog({
        properties: ["openDirectory"],
      });
      if (result.canceled || !result.filePaths[0]) {
        return null;
      }
      return deps.updateWorkspaceBoundDirectory(
        workspaceId,
        normalizeWorkspacePath(result.filePaths[0]),
        userId,
      );
    },
  );
  // 解绑走同一写通道（null = 解绑），独立于 workspace:update 参数类型
  handleUser(
    "workspace:unbindDirectory",
    async (_, userId, workspaceId: number): Promise<WorkspaceRecord | null> =>
      deps.updateWorkspaceBoundDirectory(workspaceId, null, userId),
  );
  // 新建任务页「打开本地空间」：一次调用 = 目录选择 + 以目录名建空间并
  // 绑定（用户取消返回 null，渲染层静默处理）；归一化同 bindDirectory
  handleUser(
    "workspace:openLocal",
    async (_, userId): Promise<WorkspaceRecord | null> => {
      const result = await dialog.showOpenDialog({
        properties: ["openDirectory"],
      });
      if (result.canceled || !result.filePaths[0]) {
        return null;
      }
      const directoryPath = normalizeWorkspacePath(result.filePaths[0]);
      return deps.createWorkspace(
        {
          name: path.basename(directoryPath),
          directoryPath,
        },
        userId,
      );
    },
  );
}
