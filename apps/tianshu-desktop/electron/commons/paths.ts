/**
 * 天枢用户数据目录解析（供 prisma-client / 各 repo / 安全门等共用）。
 * 数据统一收敛 ~/.tianshu：跨平台经 os.homedir()（macOS/Linux 为 ~、
 * Windows 为 C:\Users\<user>），path.join 自动处理分隔符，无需平台分支。
 * app/ 为生产数据、dev/ 为开发数据——开发期 snapshot-guard 可能 drop
 * 重建库等破坏性操作只应波及开发数据，与生产数据物理隔离。
 * 依赖 electron app（主进程专用；单测经 vi.mock 注入，file-history 先例）。
 */
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import { readConfiguredDataRoot } from "./data-root-config";

/** 默认数据根 ~/.tianshu（未配置/未覆盖时的基准） */
export function defaultTianshuRoot(): string {
  return path.join(os.homedir(), ".tianshu");
}

/**
 * 数据根：所有用户数据统一收敛于此，便于查找与备份。
 * 优先级 TIANSHU_DATA_ROOT 环境变量（测试隔离/开发者显式覆盖）>
 * userData/data-root.json 用户配置（设置面板「数据目录」，重启生效）>
 * 默认 ~/.tianshu。跨平台经 os.homedir()（macOS/Linux 为 ~、Windows 为
 * C:\Users\<user>），path.join 自动处理分隔符。
 */
export function tianshuRoot(): string {
  return (
    process.env.TIANSHU_DATA_ROOT ??
    readConfiguredDataRoot() ??
    defaultTianshuRoot()
  );
}

/** 应用数据分组根：生产 ~/.tianshu/app、开发 ~/.tianshu/dev */
export function appDataHome(): string {
  return path.join(tianshuRoot(), app.isPackaged ? "app" : "dev");
}

/** 分组下子目录（各具名目录的唯一出口，防调用方散拼字符串） */
function appDataDir(sub: string): string {
  return path.join(appDataHome(), sub);
}

export function databaseDir(): string {
  return appDataDir("database");
}

/** checkpoints.db 独立库落点（A1 批 Task 2）：与主库同目录（database/
 * 分组下），LangGraph checkpointer 专用——两文件各自 WAL 互不干扰 */
export function checkpointsDbPath(): string {
  return path.join(databaseDir(), "checkpoints.db");
}

export function skillsDir(): string {
  return appDataDir("skills");
}

export function libraryDir(): string {
  return appDataDir("library");
}

export function logsDir(): string {
  return appDataDir("logs");
}

export function attachmentsDir(): string {
  return appDataDir("attachments");
}

export function workflowAssetsDir(): string {
  return appDataDir("workflow-assets");
}

/** 运行 trace 导出目录（C2 批 Task 4）：orchestration:exportTrace 通道
 * 落盘 {runId}.json（OTel span 树，buildOtelSpanTree 单源输出） */
export function tracesDir(): string {
  return appDataDir("traces");
}

/** 会话记录（transcript，TR 批）目录：一会话一文件 <sessionId>.jsonl（append-only 投影） */
export function transcriptsDir(): string {
  return appDataDir("transcripts");
}

/** 个人记忆文件根（MF 批）：每用户一目录 memory/<userId>/memory.md——画像记忆的真源，
 *  随应用数据备份（BACKUP_ASSET_DIRS） */
export function memoryDir(): string {
  return appDataDir("memory");
}

/** 某用户的记忆文件目录（userId 须为正整数——调用方经 memoryProfileUserIdOf 保证） */
export function memoryUserDir(userId: number): string {
  return path.join(memoryDir(), String(userId));
}

/** 用户级设置文件（HK 批：用户级 hook 配置所在；与工作空间 .tianshu/settings.json 同形） */
export function userSettingsPath(): string {
  return path.join(appDataHome(), "settings.json");
}

export function projectsDir(): string {
  return appDataDir("projects");
}

export function fileHistoryDir(): string {
  return appDataDir("file-history");
}

/** UI 测试（uitest）域数据子树根（T6）：运行截图、storageState、浏览器
 * 二进制统一收敛（R9 不复用 artifact 表），下辖目录经具名函数取用 */
export function uitestDir(): string {
  return appDataDir("uitest");
}

/** 运行产物目录（截图证据 uitest/runs/<runId>/，repo.saveStepScreenshot） */
export function uitestRunsDir(): string {
  return path.join(uitestDir(), "runs");
}

/** uitest HAR 录制目录（工程版批 2 EN8）：uitest/har/<caseId>/<ts>.har */
export function uitestHarDir(): string {
  return path.join(uitestDir(), "har");
}

/** 视觉基线目录（三期 R25：uitest/baselines/<caseId>/step-<n>.png——
 * 存在即基线，元数据不落库；stepsJson 变更经 repo.clearBaselines 整目录清除） */
export function uitestBaselinesDir(): string {
  return path.join(uitestDir(), "baselines");
}

/** storageState 文件目录（会话登录态导出，uitest_open 注入面） */
export function uitestStorageStatesDir(): string {
  return path.join(uitestDir(), "storage-states");
}

/** chromium 二进制安装目录（binary-resolver 首启下载缓存） */
export function uitestBrowserDir(): string {
  return path.join(uitestDir(), "browser");
}

/** JWT 密钥文件（数据分组根直下，随应用数据备份） */
export function jwtSecretPath(): string {
  return path.join(appDataHome(), ".jwt-secret");
}
