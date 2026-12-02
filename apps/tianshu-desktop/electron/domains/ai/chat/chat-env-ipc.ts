/**
 * 聊天域环境能力 IPC（file:* / skill:openDir / widget:capture）——
 * 2026-12-02 自 chat.service.ts registerHandlers 迁出（P1-7 拆分批）：
 * 这些通道是主进程 GUI/文件系统能力桥（dialog/clipboard/shell/fs），
 * 与会话流编排无概念关系，此前混在 ChatService 使其成为半个
 * application 层。依赖注入 sessions.getWorkspace（归属校验）；通道
 * 行为与注册时序逐字保持（ChatService 构造期一次性注册）。
 */
import { clipboard, dialog, ipcMain, shell } from "electron";
import fs from "node:fs/promises";
import path from "node:path";
import { handleUser } from "../../../commons/ipc-user";
import { skillsDir, attachmentsDir, appDataHome } from "../../../commons/paths";
import { listWorkspaceFiles, readTextFileGuarded } from "@tianshu/core";
import { resolveSafePath } from "../agent/file-tools";
import {
  imageMimeOf,
  IMAGE_READ_LIMIT,
  readImageAsDataUrl,
  readWorkspaceFile,
} from "./workspace-files";
import { savePastedImage } from "./pasted-image-store";
import {
  parseImageDataUrl,
  sanitizeSaveName,
  saveImageDataUrl,
} from "./media-export";
import {
  grantExternalPaths,
  isExternalReadAllowed,
} from "./external-file-gate";

/** 最小依赖面（SessionRepository.getWorkspace 的结构子集——返回协变兼容；
 *  userId 可空：null 与传入 userId 不等即无权限，与原实现判断同口径） */
export interface EnvIpcDeps {
  getWorkspace: (
    workspaceId: number,
  ) => Promise<{ userId: number | null; directoryPath: string | null } | null>;
}

/** 注册 file:* 系、skill:openDir、widget:capture 共 13 通道（幂等性同 ipcMain 语义） */
export function registerEnvIpc(deps: EnvIpcDeps): void {
  // 技能目录一键打开（P2 skill 无管理界面，文件系统即配置——保证发现性）
  ipcMain.handle("skill:openDir", async (): Promise<string> => {
    const dir = skillsDir();
    await fs.mkdir(dir, { recursive: true });
    // openPath 失败时 resolve 而非 reject（返回错误串）——转 reject 让渲染层 toast
    const openError = await shell.openPath(dir);
    if (openError) {
      throw new Error(openError);
    }
    return dir;
  });
  // P3 文件引用：多选弹窗 + 逐文件读取文本（≤512KB、NUL 视为二进制拒绝）。
  // 单文件失败不影响其余（带 error 返回，渲染层 toast 后丢弃）；取消返回空数组。
  // 图片扩展跳过文本守卫（多模态图片批：真实 PNG/JPEG 必含 NUL 曾被整批
  // 判「二进制文件不支持」；不读字节带 image 标记返回，渲染层挂图片 pill
  // 走 image part；10MB 上限入口预检，收编/落块侧同限兜底）
  ipcMain.handle(
    "file:pickAndRead",
    async (): Promise<
      Array<
        | { path: string; content: string }
        | { path: string; error: string }
        | { path: string; content: string; image: true }
      >
    > => {
      const result = await dialog.showOpenDialog({
        properties: ["openFile", "multiSelections"],
      });
      if (result.canceled || result.filePaths.length === 0) {
        return [];
      }
      // 选择器 = 用户显式给出：登记读授权——发送时 @token 经
      // readWorkspaceFile 出界的绝对路径可回退 readExternalFile
      // （预读无沙箱而发送读取有沙箱的口径断裂修复）
      grantExternalPaths(result.filePaths);
      return Promise.all(
        result.filePaths.map(async (filePath) => {
          try {
            const stat = await fs.stat(filePath);
            if (imageMimeOf(filePath)) {
              if (stat.size > IMAGE_READ_LIMIT) {
                return { path: filePath, error: "图片超过 10MB 上限" };
              }
              return { path: filePath, content: "", image: true as const };
            }
            if (stat.size > 512 * 1024) {
              return { path: filePath, error: "超过 512KB 上限" };
            }
            const buf = await fs.readFile(filePath);
            if (buf.includes(0)) {
              return { path: filePath, error: "二进制文件不支持" };
            }
            return { path: filePath, content: buf.toString("utf8") };
          } catch {
            return { path: filePath, error: "读取失败" };
          }
        }),
      );
    },
  );
  // @ 联想数据源：工作空间内文件清单（相对路径，posix 分隔符）；
  // 排除 node_modules/.git/dist 与隐藏项，上限 2000；未绑定目录返回 null
  handleUser(
    "file:listWorkspaceFiles",
    async (_, userId, workspaceId: number): Promise<string[] | null> => {
      const workspace = await deps.getWorkspace(workspaceId);
      if (!workspace || workspace.userId !== userId) {
        return null;
      }
      const root = workspace.directoryPath?.trim();
      if (!root) {
        return null;
      }
      // FA-T1：清单口径收编 @tianshu/core（无头端/face files 端点同源）
      return listWorkspaceFiles(root);
    },
  );
  // @ 选中后读取工作空间内单个文件；resolveSafePath 校验 + 同 pickAndRead 的
  // 大小/二进制规则
  handleUser(
    "file:readWorkspaceFile",
    async (
      _,
      userId,
      workspaceId: number,
      relPath: string,
    ): Promise<{ content: string } | { error: string }> => {
      const workspace = await deps.getWorkspace(workspaceId);
      if (!workspace || workspace.userId !== userId) {
        return { error: "未绑定工作空间目录" };
      }
      const root = workspace.directoryPath?.trim();
      if (!root) {
        return { error: "未绑定工作空间目录" };
      }
      let absolute: string;
      try {
        absolute = resolveSafePath(root, relPath);
      } catch {
        // 稳定码（前端判据）：出界绝对路径（＋菜单/粘贴等已授权来源）
        // 回退 readExternalFile 授权门读取，其余调用方语义不变
        return { error: "PATH_OUTSIDE_WORKSPACE" };
      }
      // FA-T1：守卫读取（512KB/NUL）收编 @tianshu/core readTextFileGuarded
      const guarded = await readTextFileGuarded(absolute);
      if (!guarded.ok) {
        if (guarded.reason === "too-large") {
          return { error: "超过 512KB 上限" };
        }
        if (guarded.reason === "binary") {
          return { error: "二进制文件不支持" };
        }
        return { error: "读取失败" };
      }
      return { content: guarded.content };
    },
  );
  // @ 新建任务落地页/资料库引用：读取用户显式给出（资料库/选择器/拖拽）
  // 的本地文件绝对路径（路径引用不拷贝），复用 readWorkspaceFile 的
  // 512KB 注入上限与图片 dataUrl 逻辑。external-file-gate 授权门：
  // 未授权路径直接拒绝——防渲染层 XSS 任意读本地文件
  handleUser("file:readExternalFile", (_, _userId, absPath: string) => {
    if (!isExternalReadAllowed(absPath)) {
      throw new Error(
        "未授权的文件路径（仅限资料库或经选择器/拖拽给出的文件）",
      );
    }
    return readWorkspaceFile(path.resolve(absPath));
  });
  // 拖拽路径授权登记：preload 的 getPathForFile 解出真实拖拽路径后经
  // 原生 send 直达本通道。刻意不进 preload 白名单——渲染层无法伪造
  // 授权（XSS 合成的 File 经 webUtils 解出空串）
  ipcMain.on("file:grant-external-path", (_e, absPath: unknown) => {
    if (typeof absPath === "string") {
      grantExternalPaths([absPath]);
    }
  });
  // 新建任务落地页附件：本地文件选择器（多选）；仅取绝对路径——内容经
  // file:readExternalFile 按需读取校验（区别于 pickAndRead 的选读一体），
  // 取消/空选返回 null；返回即登记读授权（选择器 = 用户显式给出）
  handleUser("file:pickLocalFiles", async (): Promise<string[] | null> => {
    const result = await dialog.showOpenDialog({
      properties: ["openFile", "multiSelections"],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    grantExternalPaths(result.filePaths);
    return result.filePaths;
  });
  // 资料库「上传文件夹」：目录选择器（单选）；路径由主进程
  // library:importFolder 直接消费（不经 readExternalFile 授权链），
  // 取消返回 null
  handleUser("file:pickLocalFolder", async (): Promise<string | null> => {
    const result = await dialog.showOpenDialog({
      properties: ["openDirectory"],
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return result.filePaths[0] ?? null;
  });
  // 粘贴截图落盘：渲染层钉字节转 base64 直传 → attachments/（10MB 上限
  // 与扩展白名单见 pasted-image-store）；落盘即登记读授权（用户显式粘贴
  // = 显式给出），返回绝对路径挂 pill，发送时经 readExternalFile 读取
  handleUser(
    "file:savePastedImage",
    async (_, _userId, name: string, base64: string): Promise<string> => {
      const abs = await savePastedImage({
        base64,
        ext: path.extname(name).slice(1),
        rootDir: attachmentsDir(),
      });
      grantExternalPaths([abs]);
      return abs;
    },
  );
  // 消息图片块展示：imagePath（相对数据根）→ dataUrl；readImageAsDataUrl
  // 内部防 ../ 越根穿越 + 10MB 上限 + 收录格式校验，读不到返回 null
  // （渲染层降级「图片已失效」占位）。无需授权门——只放行数据根内文件
  handleUser(
    "file:readMessageImage",
    async (_, _userId, imagePath: string): Promise<string | null> => {
      if (typeof imagePath !== "string" || imagePath === "") {
        return null;
      }
      return readImageAsDataUrl(appDataHome(), imagePath);
    },
  );
  // macOS size-0 截图兜底（WorkBuddy 同款坑）：剪贴板 image File 的
  // getAsFile 拿不到字节时，主进程直接读剪贴板位图（PNG）落盘同上；
  // Electron 44 剪贴板为 W3C 异步风格（read → ClipboardItem.getType），
  // 无图返回 null
  handleUser("file:readClipboardImage", async (): Promise<string | null> => {
    const items = await clipboard.read();
    for (const item of items) {
      const imageType =
        item.types.find((type) => type.startsWith("image/")) ?? "";
      if (imageType === "") {
        continue;
      }
      const payload = await item.getType(imageType);
      // image/* 必为 Blob（getType 仅 bookmark 类型返回 ClipboardBookmark）
      if (!(payload instanceof Blob)) {
        continue;
      }
      const buffer = Buffer.from(await payload.arrayBuffer());
      if (buffer.length === 0) {
        continue;
      }
      const abs = await savePastedImage({
        base64: buffer.toString("base64"),
        ext: imageType.split("/")[1] ?? "png",
        rootDir: attachmentsDir(),
      });
      grantExternalPaths([abs]);
      return abs;
    }
    return null;
  });
  // 聊天输出便捷导出批：dataUrl 图片另存为——消息图片 lightbox / mermaid
  // 导出 / widget 图表截图下载共用；校验与写盘纯函数见 media-export
  // （mime 白名单 + 10MB 上限 + 默认名清洗），用户取消返回 null
  handleUser(
    "file:saveDataUrl",
    async (
      _,
      _userId,
      dataUrl: unknown,
      defaultName: unknown,
    ): Promise<string | null> => {
      if (typeof dataUrl !== "string" || typeof defaultName !== "string") {
        throw new Error("IMAGE_DATAURL_INVALID");
      }
      const parsed = parseImageDataUrl(dataUrl);
      const result = await dialog.showSaveDialog({
        defaultPath: sanitizeSaveName(defaultName, parsed.ext),
      });
      if (result.canceled || !result.filePath) {
        return null;
      }
      return saveImageDataUrl(dataUrl, result.filePath);
    },
  );
  // widget 图表区域截图：rect 为渲染层 iframe getBoundingClientRect（DIP，
  // 与 capturePage 同单位），event.sender 绑定调用窗无跨窗风险；iframe
  // 内部滚动时仅截可视区（协议限制，见组件注释）
  handleUser(
    "widget:capture",
    async (event, _userId, rect: unknown): Promise<string> => {
      const { x, y, width, height } = (rect ?? {}) as Record<string, unknown>;
      const valid =
        [x, y, width, height].every(
          (v) => typeof v === "number" && Number.isFinite(v),
        ) &&
        (width as number) > 0 &&
        (height as number) > 0;
      if (!valid) throw new Error("WIDGET_CAPTURE_RECT_INVALID");
      const image = await event.sender.capturePage({
        x: x as number,
        y: y as number,
        width: Math.round(width as number),
        height: Math.round(height as number),
      });
      return image.toDataURL();
    },
  );
}
