/**
 * 会话工具权限中心（运行态 + 工具记忆持久面 + IPC 注册）——
 * 2026-12-02 自 chat.service.ts 迁出（P1-7 拆分批第二刀）：
 * - 运行态 PermissionStore（default 询问 / full 放行）——chat 流
 *   fullAccess/accessMode 判定同源消费（经 ChatService 薄委托）
 * - 工具记忆（toolPermission 表读写 + 审计）与 SP6 系统授权卡
 *   （full 总览收回 / 记忆列表撤销）
 * - permission:* 十通道注册
 * ChatService public 六方法保留薄委托签名——server-face permission
 * 面桥（结构子集消费）零改动；deps 经箭头闭包延迟绑定（构造器
 * 参数属性在字段初始化器之后赋值，运行时调用时已就绪）。
 */
import { ipcMain } from "electron";
import prisma from "../../../commons/prisma-client";
import { handleUser } from "../../../commons/ipc-user";
import type { SecurityEventSink } from "../../../../src-react/domains/security/model/types";
import { PermissionStore } from "../agent/permission-mode";

/** SP6 系统授权卡：完全访问会话行（permission:listFullGrants 载荷，spec §4.1） */
export interface FullSessionGrant {
  sessionId: number;
  title: string;
}

/** SP6 系统授权卡：工具记忆行（permission:listRemembered 载荷，spec §4.2）。
 *  参数级审批批（security P1-3）：pattern/lastUsedAt 增量可选段——
 *  与 @tianshu/protocol PermissionRememberedItem 同形（server-face 桥透传） */
export interface RememberedToolGrant {
  id: number;
  workspaceName: string;
  toolName: string;
  createdAt: string;
  /** 参数级 pattern（null = 整工具记忆） */
  pattern?: string | null;
  /** 最近一次命中 ISO（null = 落行后从未命中） */
  lastUsedAt?: string | null;
}

/** 最小依赖面（SessionRepository 结构子集 + 审计出口） */
export interface PermissionCenterDeps {
  assertSessionOwned: (sessionId: number, userId: number) => Promise<unknown>;
  assertWorkspaceOwned: (
    workspaceId: number,
    userId: number,
  ) => Promise<unknown>;
  getSession: (
    sessionId: number,
  ) => Promise<{ title: string | null } | null | undefined>;
  getWorkspace: (
    workspaceId: number,
  ) => Promise<{ name?: string | null } | null>;
  /** 可选审计出口（SecurityEventSink 同型；缺席跳过审计） */
  audit?: SecurityEventSink;
}

export class ChatPermissionCenter {
  private store = new PermissionStore();

  constructor(private deps: PermissionCenterDeps) {}

  /** 注册 permission:* 十通道（构造期一次性） */
  registerIpc(): void {
    // P3 会话工具权限：default 询问 / full 放行（spec §8：无会话校验静默收）
    handleUser("permission:get", async (_, userId, sessionId: number) => {
      await this.deps.assertSessionOwned(sessionId, userId);
      return this.get(sessionId);
    });
    handleUser(
      "permission:set",
      async (_, userId, sessionId: number, mode: "default" | "full") => {
        await this.deps.assertSessionOwned(sessionId, userId);
        this.set(sessionId, mode);
      },
    );
    // P4 工作空间级工具记忆（参照 Claude Code allowed-tools）：
    // 「允许并记住」写表 → 该工具在本工作空间后续免审。
    // 参数级审批批（security P1-3）：pattern 可选（审批横幅下拉的参数
    // 前缀选项——bash `git *` / write `src/**`；缺席 = 整工具记忆）
    handleUser(
      "permission:rememberTool",
      async (
        _,
        userId,
        workspaceId: number,
        toolName: string,
        pattern?: string | null,
      ): Promise<void> => {
        await this.rememberTool(workspaceId, toolName, userId, pattern);
      },
    );
    handleUser(
      "permission:listAllowedTools",
      async (_, userId, workspaceId: number): Promise<string[]> => {
        await this.deps.assertWorkspaceOwned(workspaceId, userId);
        // 参数级审批批：同工具可有多行（pattern 各异/整工具行）——
        // 该面语义为「工具名清单」，按名去重
        return prisma.toolPermission
          .findMany({
            where: { workspaceId },
            orderBy: { createdAt: "desc" },
            select: { toolName: true },
          })
          .then((rows) => [...new Set(rows.map((row) => row.toolName))]);
      },
    );
    handleUser(
      "permission:forgetTool",
      async (
        _,
        userId,
        workspaceId: number,
        toolName: string,
      ): Promise<void> => {
        await this.deps.assertWorkspaceOwned(workspaceId, userId);
        await prisma.toolPermission.deleteMany({
          where: { workspaceId, toolName },
        });
      },
    );
    // SP6 系统授权卡：full 会话总览与一键收回（spec §4.1）。
    // 运行态内存表（主进程单实例），收回属收紧权限无泄露面，维持全局通道
    ipcMain.handle(
      "permission:listFullGrants",
      (): Promise<FullSessionGrant[]> => this.listFullGrants(),
    );
    ipcMain.handle("permission:revokeAllFull", (): number =>
      this.revokeAllFull(),
    );
    // SP6 工具记忆管理（spec §4.2）：撤销后该工具回到逐次审批流
    handleUser(
      "permission:listRemembered",
      (_, userId): Promise<RememberedToolGrant[]> =>
        this.listRemembered(userId),
    );
    handleUser(
      "permission:revokeRemembered",
      (_, userId, id: number): Promise<void> =>
        this.revokeRemembered(id, userId),
    );
    handleUser("permission:revokeAllRemembered", (_, userId): Promise<number> =>
      this.revokeAllRemembered(userId),
    );
  }

  /* ── 运行态（chat 流 fullAccess/accessMode 判定消费面）── */

  get(sessionId: number): "default" | "full" {
    return this.store.get(sessionId);
  }

  set(sessionId: number, mode: "default" | "full"): void {
    this.store.set(sessionId, mode);
  }

  /* ── SP6 系统授权卡 / 工具记忆持久面 ── */

  /** full 会话总览（SP6 spec §4.1）：标题查询失败行回落「会话 #id」不整表失败（spec §8）；public——server-face permission 面桥消费（全局运行态，与 IPC 同口径） */
  async listFullGrants(): Promise<FullSessionGrant[]> {
    return Promise.all(
      this.store.listFull().map(async (sessionId) => ({
        sessionId,
        title: (await this.sessionTitleOf(sessionId)) ?? `会话 #${sessionId}`,
      })),
    );
  }

  /** 一键收回 full 会话（SP6 spec §4.1）：空集 no-op 不审计（spec §8）；
   *  返回收回条数——IPC 面忽略返回值，server-face permission 面回
   *  {revoked}（被控面增强，spec §1.1） */
  revokeAllFull(): number {
    const ids = this.store.listFull();
    for (const id of ids) {
      this.store.set(id, "default");
    }
    if (ids.length === 0) {
      return 0;
    }
    this.deps.audit?.({
      eventType: "permission.full-revoked",
      decision: "info",
      detail: { count: ids.length },
    });
    return ids.length;
  }

  /** 工具记忆列表（SP6 spec §4.2）：空间名 join 失败行回落 #workspaceId（spec §8）；v12 限定本人空间；public——server-face permission 面桥消费。
   *  参数级审批批（security P1-3）：透出 pattern/lastUsedAt（增量可选段——
   *  旧端不识别不炸；lastUsedAt null = 落行后从未命中） */
  async listRemembered(userId: number): Promise<RememberedToolGrant[]> {
    const ownedWorkspaceIds = await this.ownedWorkspaceIds(userId);
    const rows = await prisma.toolPermission.findMany({
      where: { workspaceId: { in: ownedWorkspaceIds } },
      orderBy: { createdAt: "desc" },
    });
    return Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        workspaceName:
          (await this.workspaceNameOf(row.workspaceId)) ??
          `#${row.workspaceId}`,
        toolName: row.toolName,
        createdAt: row.createdAt.toISOString(),
        pattern: row.pattern,
        lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      })),
    );
  }

  /** 撤销单条工具记忆（SP6 spec §4.2）：不存在/非本人空间幂等 no-op 不审计（spec §8）；public——server-face permission 面桥消费 */
  async revokeRemembered(id: number, userId: number): Promise<void> {
    const ownedWorkspaceIds = await this.ownedWorkspaceIds(userId);
    const row = await prisma.toolPermission.findFirst({
      where: { id, workspaceId: { in: ownedWorkspaceIds } },
    });
    if (!row) {
      return;
    }
    await prisma.toolPermission.delete({ where: { id } });
    this.deps.audit?.({
      eventType: "permission.remembered-revoked",
      decision: "info",
      detail: {
        tool: row.toolName,
        workspace:
          (await this.workspaceNameOf(row.workspaceId)) ??
          `#${row.workspaceId}`,
      },
    });
  }

  /** 全部撤销工具记忆（SP6 spec §4.2）：空集 no-op 不审计（spec §8）；v12 限定本人空间；public 且返回撤销条数——IPC 面忽略返回值，server-face permission 面回 {revoked}（被控面增强，spec §1.1） */
  async revokeAllRemembered(userId: number): Promise<number> {
    const ownedWorkspaceIds = await this.ownedWorkspaceIds(userId);
    const { count } = await prisma.toolPermission.deleteMany({
      where: { workspaceId: { in: ownedWorkspaceIds } },
    });
    if (count === 0) {
      return 0;
    }
    this.deps.audit?.({
      eventType: "permission.remembered-revoked-all",
      decision: "info",
      detail: { count },
    });
    return count;
  }

  /** 工作空间级工具记忆落行（审批「允许并记住」）——pattern 可选参数级
   *  glob（`src/**`），同 pattern 行幂等（findFirst+create——SQLite
   *  NULL 互异使 null 行不可用复合唯一 upsert，单进程写路径无竞态） */
  async rememberTool(
    workspaceId: number,
    toolName: string,
    userId: number,
    pattern?: string | null,
  ): Promise<void> {
    await this.deps.assertWorkspaceOwned(workspaceId, userId);
    const normalizedPattern =
      typeof pattern === "string" && pattern.trim() !== ""
        ? pattern.trim()
        : null;
    const existing = await prisma.toolPermission.findFirst({
      where: { workspaceId, toolName, pattern: normalizedPattern },
      select: { id: true },
    });
    if (!existing) {
      await prisma.toolPermission.create({
        data: {
          workspaceId,
          toolName,
          ...(normalizedPattern != null ? { pattern: normalizedPattern } : {}),
        },
      });
    }
    // remembered 审计（SP1 终审归档补齐项，SP2 接入）
    this.deps.audit?.({
      eventType: `${
        toolName === "bash" ? "command-safety" : "file-safety"
      }.remembered`,
      decision: "info",
      detail: { tool: toolName, workspaceId, pattern: normalizedPattern },
    });
  }

  /* ── 私有工具 ── */

  /** 会话标题查询：失败/缺行返回 null（调用方走回落文案），不冒泡整表失败 */
  private async sessionTitleOf(sessionId: number): Promise<string | null> {
    try {
      return (await this.deps.getSession(sessionId))?.title ?? null;
    } catch {
      return null;
    }
  }

  /** 本人全部工作空间 id（工具记忆按空间过滤数据源；toolPermission 为裸列无 relation） */
  private async ownedWorkspaceIds(userId: number): Promise<number[]> {
    return (
      await prisma.workspace.findMany({
        where: { userId },
        select: { id: true },
      })
    ).map((row) => row.id);
  }

  /** 工作空间名查询：失败/缺行返回 null（调用方走 #id 回落文案） */
  private async workspaceNameOf(workspaceId: number): Promise<string | null> {
    try {
      return (await this.deps.getWorkspace(workspaceId))?.name ?? null;
    } catch {
      return null;
    }
  }
}
