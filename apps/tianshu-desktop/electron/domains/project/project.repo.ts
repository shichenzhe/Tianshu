/**
 * 项目仓储：项目 CRUD + 成员/能力挂载/动态流会话管理（项目模块一期 spec §4）；
 * 二期起挂接资产空间生命周期——create/remove/getDetail 维护
 * userData/projects/<id>/assets 目录与对应 workspace 行（二期 spec §3.2）
 */
import prisma from "../../commons/prisma-client";
import Log from "../../commons/Log";
import { handleUser } from "../../commons/ipc-user";
import { projectsDir } from "../../commons/paths";
import { revokeSession } from "../ai/file-window/granted-paths";
import { deleteChatThreadsBySession } from "../ai/orchestration/checkpoint-store";
import { hooks } from "../ai/hooks/hook-service";
import { sessionTranscripts } from "../ai/chat/session-transcript";
import { emitProjectChanged } from "./project-change-bus";
import { safeJoin } from "./asset.repo";
import {
  extractMemoryBody,
  mergeMemoryContent,
  MEMORY_FILE,
  type ProjectMemoryEntry,
} from "./project-memory";
import fs from "node:fs/promises";
import path from "node:path";
import type { SecurityEventSink } from "../../../src-react/domains/security/model/types";
import {
  PROJECT_NAME_EXISTS,
  PROJECT_NOT_FOUND,
  ProjectBindingInput,
  ProjectBindingItem,
  ProjectBindingType,
  ProjectCreateParams,
  ProjectDetail,
  ProjectRecord,
  ProjectUpdateParams,
} from "./project.entity";
import type { ProjectMemberItem } from "./project.entity";
import type { ProjectPromptContext } from "./project-prompt";
import type {
  SessionMode,
  SessionRecord,
} from "../../../src-react/domains/ai/api/session.api";

/** 能力挂载类型 → 源实体表 */
const ITEM_TABLES: Record<
  ProjectBindingType,
  "assistant" | "skillRecord" | "mcpServer"
> = {
  assistant: "assistant",
  skill: "skillRecord",
  mcpServer: "mcpServer",
};

type ProjectRow = NonNullable<
  Awaited<ReturnType<typeof prisma.project.findFirst>>
>;
type ProjectBindingRow = NonNullable<
  Awaited<ReturnType<typeof prisma.projectBinding.findFirst>>
>;
type SessionRow = NonNullable<
  Awaited<ReturnType<typeof prisma.session.findFirst>>
>;
type WorkspaceRow = NonNullable<
  Awaited<ReturnType<typeof prisma.workspace.findFirst>>
>;

export default class ProjectRepository {
  constructor() {
    this.registerHandlers();
  }

  /**
   * 注册IPC处理程序
   */
  private registerHandlers() {
    // userId 由 token 解出（commons/ipc-user）；ownerId 不再信任前端传参
    handleUser("project:list", (_, userId) => this.list(userId));
    handleUser("project:getDetail", (_, userId, id: number) =>
      this.getDetail(id, userId),
    );
    handleUser("project:create", (_, userId, params: ProjectCreateParams) =>
      this.create(params, userId),
    );
    handleUser("project:update", (_, userId, params: ProjectUpdateParams) =>
      this.update(params, userId),
    );
    handleUser("project:delete", (_, userId, id: number) =>
      this.remove(id, userId),
    );
    handleUser(
      "project:setBindings",
      (_, userId, projectId: number, items: ProjectBindingInput[]) =>
        this.setBindings(projectId, items, userId),
    );
    handleUser("project:listMembers", (_, userId, projectId: number) =>
      this.listMembers(projectId, userId),
    );
    // 项目记忆回写（批8 P0）：交接摘要 + 产出物索引 → 资产空间 memory.md
    handleUser(
      "project:appendMemory",
      (_, userId, projectId: number, entry: ProjectMemoryEntry) =>
        this.appendMemory(projectId, entry, userId),
    );
  }

  // 项目域审计出口（批8 P2）：Application 注入 auditLogService.append；
  // 缺席（测试/未接线）时静默空转，行为与接入前一致
  private auditSink: SecurityEventSink | null = null;

  /** 安装审计出口（Application 装配接 auditLogService；传 null 卸载） */
  installAuditSink(sink: SecurityEventSink | null): void {
    this.auditSink = sink;
  }

  /** 项目对当前用户可见（owner 或成员）；不可见与不存在同报错。
   *  A7 起提升为公开方法（不注册 IPC）：被控面 planView/asset tap
   *  逐方法守门复用（两域 Repository 历史裸暴露无 userId 参数） */
  async assertProjectVisible(projectId: number, userId: number): Promise<void> {
    await this.mustVisibleRow(projectId, userId);
  }

  /** 可见性校验实现（返回项目行供写路径复用） */
  private async mustVisibleRow(
    id: number,
    userId: number,
  ): Promise<ProjectRow> {
    const row = await prisma.project.findUnique({ where: { id } });
    if (row && row.ownerId === userId) {
      return row;
    }
    const member = row
      ? await prisma.projectMember.findFirst({
          where: { projectId: id, userId },
        })
      : null;
    if (!row || !member) {
      throw new Error(PROJECT_NOT_FOUND);
    }
    return row;
  }

  /** 写操作校验：仅 owner 可改 */
  private async assertProjectOwned(
    id: number,
    userId: number,
  ): Promise<ProjectRow> {
    const row = await this.mustVisibleRow(id, userId);
    if (row.ownerId !== userId) {
      throw new Error(PROJECT_NOT_FOUND);
    }
    return row;
  }

  /**
   * 项目列表：按更新时间倒序，逐行补动态流会话 id
   * @param ownerId 创建人用户 id
   */
  async list(ownerId: number): Promise<ProjectRecord[]> {
    const rows = await prisma.project.findMany({
      where: { ownerId },
      orderBy: { updatedAt: "desc" },
    });
    return Promise.all(rows.map((row) => this.toRecordWithSession(row)));
  }

  /**
   * 项目详情：项目 + 资产空间（自愈） + 能力挂载 + 动态流会话
   * （主会话缺失自愈重建，二期 D10——对齐既有「自愈重绑」模式）
   * @param id 项目 id
   */
  async getDetail(id: number, userId: number): Promise<ProjectDetail> {
    await this.mustVisibleRow(id, userId);
    const row = await prisma.project.findUnique({ where: { id } });
    if (!row) {
      throw new Error(PROJECT_NOT_FOUND);
    }
    const workspace = await this.ensureAssetWorkspace(row);
    let session = await prisma.session.findFirst({
      where: { projectId: id },
      // 项目主会话=最早创建（D2）：与 toRecordWithSession 同口径，多会话后取值一致
      orderBy: { createdAt: "asc" },
    });
    if (!session) {
      // 主会话自愈重建（D10）：用户经会话树删光项目会话后项目页不再 404
      // ——复用创建链（title=项目名、不传 welcomeMessage、继承最近模型），
      // 与上方资产空间自愈同构；list 侧缺会话兜底 0 不自愈（轻列表路径）
      session = await this.createProjectSession(
        id,
        { ownerId: userId, name: row.name },
        workspace.id,
        userId,
      );
    }
    const bindings = await this.listBindingItems(id);
    return {
      project: this.toRecord(row, session.id),
      assetWorkspaceId: workspace.id,
      bindings,
      // 响应内立即反映重绑后的资产空间（自愈当次即一致）
      session: this.toSession({ ...session, workspaceId: workspace.id }),
    };
  }

  /**
   * 创建项目：重名检查 → project + owner 成员 + 初始挂载 + 资产空间 + 动态流会话（含欢迎消息）
   * @param params 创建参数
   */
  async create(
    params: ProjectCreateParams,
    userId: number,
  ): Promise<ProjectRecord> {
    // v12 多用户隔离：ownerId 以 token 解出的用户为准，忽略前端传参
    const owned: ProjectCreateParams = { ...params, ownerId: userId };
    await this.ensureNameAvailable(userId, owned.name);
    const row = await prisma.project.create({
      data: {
        name: owned.name,
        systemPrompt: owned.systemPrompt,
        templateKey: owned.templateKey,
        ownerId: userId,
      },
    });
    await this.createOwnerAndBindings(row.id, userId, owned);
    const workspace = await this.ensureAssetWorkspace(row);
    const session = await this.createProjectSession(
      row.id,
      owned,
      workspace.id,
      userId,
    );
    // 批③：写后广播（本地 UI 与 face tap 共用本方法——单点双路径覆盖）
    emitProjectChanged();
    return this.toRecord(row, session.id);
  }

  /**
   * 删除项目：先清资产空间（目录树 + workspace 行），再级联清
   * 附件关联 → 定时任务 → 计划事项 → planView → 审批挂起行 → message →
   * session → member → binding → project（附件关联与 approvalPending 表无
   * projectId 列，分别按事项 id 集 / 项目会话 id 集先删；
   * 双语义：删项目时文件实体随资产目录树一并销毁，仅删除单个计划事项
   * 路径的附件关联解绑会保留文件实体在资产空间）
   * @param id 项目 id
   */
  async remove(id: number, userId: number): Promise<void> {
    const row = await this.assertProjectOwned(id, userId);
    await this.removeAssetWorkspace(id);
    // 级联清计划事项附件关联（v6 附件表无 projectId 列，按事项 id 集删；
    // 文件实体已随上面的资产目录树销毁——"保留在资产空间"仅是删除单个
    // 事项/解绑附件路径的语义，此处不再成立）
    const itemIds = await prisma.planItem.findMany({
      where: { projectId: id },
      select: { id: true },
    });
    await prisma.planItemAttachment.deleteMany({
      where: { planItemId: { in: itemIds.map((item) => item.id) } },
    });
    // 级联清项目定时任务（子系统 E）
    await prisma.automationTask.deleteMany({ where: { projectId: id } });
    // 级联清项目计划事项（projectId 精确匹配，本地任务 null 不受影响，三期 spec §3.1）
    await prisma.planItem.deleteMany({ where: { projectId: id } });
    // 级联清项目视图配置（子系统 A）
    await prisma.planView.deleteMany({ where: { projectId: id } });
    const sessions = await prisma.session.findMany({
      where: { projectId: id },
      select: { id: true, userId: true },
    });
    // 审批挂起行随项目会话批清（A2 批 final review 修复波）：session 删除面
    // （deleteSession）与工作空间删除面（deleteWorkspace）已有 A1 批 Task 5
    // 清理联动，项目删除面此处对齐补齐——approvalPending 无 projectId 列，
    // 按项目会话 id 集 in 删（deleteWorkspace 同款 where 形态、同序先于
    // message/session 删除）；本仓储级联为顺序执行非事务，与既有各面一致
    await prisma.approvalPending.deleteMany({
      where: { sessionId: { in: sessions.map((s) => s.id) } },
    });
    await prisma.message.deleteMany({
      where: { sessionId: { in: sessions.map((s) => s.id) } },
    });
    await prisma.session.deleteMany({ where: { projectId: id } });
    // HK + TR：SessionEnd(session_deleted) 先结算，记录文件随后删（裁定 R13 /
    // R62：项目删除面第三处联动）；逐会话各成一链，互不等待；两者均自吞错，
    // 清理非写入不受开关约束
    for (const sessionId of sessions.map((s) => s.id)) {
      void hooks()
        .sessionDeleted([sessionId])
        .finally(() => void sessionTranscripts().remove([sessionId]));
    }
    // 会话级路径授权随删回收（T28 spec §16 项 1）：级联删会话后尽力回收
    // （revoke 内部自吞错；桶键取会话行自带 userId）；同口径联动聊天
    // checkpoint thread 批清（A2 批 Task 3 裁定 1/6——项目会话删除面）
    for (const s of sessions) {
      await revokeSession(s.id, s.userId ?? null);
      await deleteChatThreadsBySession(s.id);
    }
    await prisma.projectMember.deleteMany({ where: { projectId: id } });
    await prisma.projectBinding.deleteMany({ where: { projectId: id } });
    await prisma.project.delete({ where: { id } });
    // 审计（批8 P2）：删除项目是不可逆级联（资产目录树 + 会话 + 计划
    // + 定时任务全毁），完成后必留痕（失败回写不影响主流程——sink 内部吞错）
    this.auditSink?.({
      eventType: "project.removed",
      decision: "approved",
      detail: { projectId: id, name: row.name, ownerId: row.ownerId },
    });
    emitProjectChanged();
  }

  /**
   * 更新项目基础字段；改名时校验同用户重名
   * @param params 更新参数
   */
  async update(params: ProjectUpdateParams, userId: number): Promise<void> {
    const row = await this.assertProjectOwned(params.id, userId);
    // 显式判空：name 缺席跳过校验；空串绕过重名校验（truthiness 漏洞）
    if (
      params.name !== undefined &&
      params.name.length > 0 &&
      params.name !== row.name
    ) {
      await this.ensureNameAvailable(row.ownerId, params.name, params.id);
    }
    await prisma.project.update({
      where: { id: params.id },
      data: { name: params.name, systemPrompt: params.systemPrompt },
    });
    emitProjectChanged();
  }

  /**
   * 能力挂载全量替换：先清空再批量写入
   * @param projectId 项目 id
   * @param items 挂载列表（空数组即清空）
   */
  async setBindings(
    projectId: number,
    items: ProjectBindingInput[],
    userId: number,
  ): Promise<void> {
    const row = await this.assertProjectOwned(projectId, userId);
    // 审计 diff 基线（批8 P2）：全量替换前的既有挂载集
    const previous = await prisma.projectBinding.findMany({
      where: { projectId },
    });
    await this.replaceBindings(projectId, items);
    // 审计（批8 P2）：挂载变更按 itemType:itemId 键 diff 留痕
    const keyOf = (item: { itemType: string; itemId: number }) =>
      `${item.itemType}:${item.itemId}`;
    const before = new Set(previous.map(keyOf));
    const after = new Set(items.map(keyOf));
    this.auditSink?.({
      eventType: "project.bindingChanged",
      decision: "info",
      detail: {
        projectId,
        name: row.name,
        added: [...after].filter((key) => !before.has(key)),
        removed: [...before].filter((key) => !after.has(key)),
      },
    });
  }

  /** 挂载全量替换实现（创建流程内部复用，免权限校验） */
  private async replaceBindings(
    projectId: number,
    items: ProjectBindingInput[],
  ): Promise<void> {
    await prisma.projectBinding.deleteMany({ where: { projectId } });
    if (items.length > 0) {
      await prisma.projectBinding.createMany({
        data: items.map((item) => ({
          projectId,
          itemType: item.itemType,
          itemId: item.itemId,
        })),
      });
    }
  }

  /**
   * 项目成员列表（joinedAt asc，owner 在前不保证——按加入序），
   * join user 取昵称（缺昵称回退用户名）
   */
  async listMembers(
    projectId: number,
    userId: number,
  ): Promise<ProjectMemberItem[]> {
    await this.mustVisibleRow(projectId, userId);
    const members = await prisma.projectMember.findMany({
      where: { projectId },
      orderBy: { joinedAt: "asc" },
    });
    const users = await prisma.user.findMany({
      where: { id: { in: members.map((m) => m.userId) } },
    });
    const byId = new Map(users.map((u) => [u.id, u]));
    return members.map((m) => {
      const user = byId.get(m.userId);
      return {
        userId: m.userId,
        nickname: user?.nickname || user?.username || "",
        username: user?.username ?? "",
        role: m.role,
      };
    });
  }

  /**
   * 项目提示词上下文（项目模块一期）：project 行 + 三源挂载名/prompt 集合，
   * 供 ChatService 组装项目会话 system base（project-prompt.buildProjectSystemBase）
   * @param projectId 项目 id；项目行缺失返回 null（调用方回退助手 prompt）
   */
  async getPromptContext(
    projectId: number,
  ): Promise<ProjectPromptContext | null> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
    });
    if (!project) {
      return null;
    }
    const bindings = await prisma.projectBinding.findMany({
      where: { projectId },
      orderBy: { id: "asc" },
    });
    const idsByType = this.groupBindingIds(bindings);
    const [assistantRows, skillRows, mcpRows] = await Promise.all([
      idsByType.assistant.length > 0
        ? prisma.assistant.findMany({
            where: { id: { in: idsByType.assistant } },
            select: { id: true, systemPrompt: true },
          })
        : [],
      idsByType.skill.length > 0
        ? prisma.skillRecord.findMany({
            where: { id: { in: idsByType.skill } },
            select: { id: true, name: true },
          })
        : [],
      idsByType.mcpServer.length > 0
        ? prisma.mcpServer.findMany({
            // 仅启用行（二期 §3.7 声明与实际一致）：禁用 server 的工具未注册
            // 进 registry，软约束声明不得将其列为可用能力
            where: { id: { in: idsByType.mcpServer }, enabled: true },
            select: { id: true, name: true },
          })
        : [],
    ]);
    return {
      projectName: project.name,
      systemPrompt: project.systemPrompt,
      boundAssistantPrompts: this.orderByIds(
        idsByType.assistant,
        assistantRows,
      ).map((row) => row.systemPrompt),
      boundSkillNames: this.orderByIds(idsByType.skill, skillRows).map(
        (row) => row.name,
      ),
      boundConnectorNames: this.orderByIds(idsByType.mcpServer, mcpRows).map(
        (row) => row.name,
      ),
      // 项目记忆（批8 P0）：资产空间 memory.md 正文，缺失/空为 null
      memoryMarkdown: await this.readMemoryBody(projectId),
    };
  }

  /**
   * 项目记忆回写（批8 P0，设计文档 §6 P0）：交接摘要 + 产出物索引追加进
   * 资产空间固定文件 memory.md（条目追加在尾、超上限裁最旧，纯函数见
   * project-memory）；getPromptContext 读回注入项目会话上下文。
   * 前端挂点为 HandoverDialog 确认（失败静默不阻塞交接主流程）
   * @param projectId 项目 id（须对当前用户可见）
   * @param entry 记忆条目（标题/摘要/产出物索引）
   */
  async appendMemory(
    projectId: number,
    entry: ProjectMemoryEntry,
    userId: number,
  ): Promise<void> {
    const row = await this.mustVisibleRow(projectId, userId);
    const workspace = await this.ensureAssetWorkspace(row);
    const dir = workspace.directoryPath ?? this.assetsDirOf(projectId);
    const file = safeJoin(dir, MEMORY_FILE);
    const existing = await this.readFileOrNull(file);
    try {
      await fs.writeFile(file, mergeMemoryContent(existing, entry), "utf-8");
    } catch (error) {
      // 前端静默吞错（交接主流程不阻塞），主进程侧必留痕
      Log.error(`项目记忆写入失败（projectId=${projectId}）`, error);
      const cause = error instanceof Error ? error.message : String(error);
      throw new Error(`项目记忆写入失败（projectId=${projectId}）：${cause}`, {
        cause: error,
      });
    }
  }

  /** 读文件；缺失/失败归 null（记忆读写均为尽力而为层） */
  private async readFileOrNull(file: string): Promise<string | null> {
    try {
      const content = await fs.readFile(file, "utf-8");
      return typeof content === "string" ? content : null;
    } catch {
      return null;
    }
  }

  /** 项目记忆正文（批8 P0）：尽力而为读入——workspace 行缺失/文件缺失/
   *  读取失败一律 null 不注入，不阻塞 getPromptContext 主流程 */
  private async readMemoryBody(projectId: number): Promise<string | null> {
    const workspace = await prisma.workspace.findFirst({
      where: { projectId },
      select: { directoryPath: true },
    });
    if (!workspace?.directoryPath) {
      return null;
    }
    const content = await this.readFileOrNull(
      path.join(workspace.directoryPath, MEMORY_FILE),
    );
    return extractMemoryBody(content);
  }

  /** 挂载行按类型分组取源 id（保持挂载写入顺序） */
  private groupBindingIds(
    bindings: ProjectBindingRow[],
  ): Record<ProjectBindingType, number[]> {
    const idsByType: Record<ProjectBindingType, number[]> = {
      assistant: [],
      skill: [],
      mcpServer: [],
    };
    for (const row of bindings) {
      idsByType[row.itemType as ProjectBindingType].push(row.itemId);
    }
    return idsByType;
  }

  /** findMany in-查询不保序：按挂载 id 顺序重排源实体行（已删源自然出队） */
  private orderByIds<T extends { id: number }>(ids: number[], rows: T[]): T[] {
    const byId = new Map(rows.map((row) => [row.id, row]));
    return ids.flatMap((id) => {
      const row = byId.get(id);
      return row ? [row] : [];
    });
  }

  /** 同用户下项目名唯一校验（excludeId 用于改名时排除自身） */
  private async ensureNameAvailable(
    ownerId: number,
    name: string,
    excludeId?: number,
  ): Promise<void> {
    const duplicate = await prisma.project.findFirst({
      where: {
        ownerId,
        name,
        ...(excludeId !== undefined && { NOT: { id: excludeId } }),
      },
    });
    if (duplicate) {
      throw new Error(PROJECT_NAME_EXISTS);
    }
  }

  /** 建 owner 成员行 + 初始能力挂载 */
  private async createOwnerAndBindings(
    projectId: number,
    userId: number,
    params: ProjectCreateParams,
  ): Promise<void> {
    await prisma.projectMember.create({
      data: { projectId, userId, role: "owner" },
    });
    const bindings = params.bindings ?? [];
    if (bindings.length > 0) {
      await this.replaceBindings(projectId, bindings);
    }
  }

  /**
   * 确保项目资产空间存在（幂等）：缺失时补建目录 + workspace 行，
   * 并把项目会话重绑到资产空间。二期新建项目与一期旧项目自愈共用
   * （升级后首个 getDetail 即完成迁移，无需 SQL 数据脚本，二期 §3.2）；
   * 三期资产仓储经构造注入复用，故为公开方法
   * @param project 项目行
   */
  async ensureAssetWorkspace(project: ProjectRow): Promise<WorkspaceRow> {
    const existing = await prisma.workspace.findFirst({
      where: { projectId: project.id },
    });
    if (existing) {
      return existing;
    }
    const directoryPath = this.assetsDirOf(project.id);
    await this.ensureAssetsDir(directoryPath);
    const workspace = await prisma.workspace.create({
      data: {
        name: `资产 · ${project.name}`,
        directoryPath,
        projectId: project.id,
        // v12 多用户隔离：资产空间随项目 owner
        userId: project.ownerId,
      },
    });
    await this.rebindProjectSessions(project.id, workspace.id);
    return workspace;
  }

  /** 建资产目录；失败转中文错误（附 cause，不落脏 workspace 行） */
  private async ensureAssetsDir(directoryPath: string): Promise<void> {
    try {
      await fs.mkdir(directoryPath, { recursive: true });
    } catch (error) {
      const cause = error instanceof Error ? error.message : String(error);
      throw new Error(`资产目录创建失败（${directoryPath}）：${cause}`, {
        cause: error,
      });
    }
  }

  /** 项目会话整体重绑资产空间（updateMany：一期异常数据容错多行） */
  private async rebindProjectSessions(
    projectId: number,
    workspaceId: number,
  ): Promise<void> {
    await prisma.session.updateMany({
      where: { projectId },
      data: { workspaceId },
    });
  }

  /**
   * 删除项目资产空间：rm 整个 projects/<id> 目录树（比只删 assets 干净）
   * + workspace 行。fs 失败仅记日志不抛出——项目 DB 级联必须完成，
   * 残留目录留待用户手动清理（记 concern，二期 §4 异常兜底）
   * @param projectId 项目 id
   */
  private async removeAssetWorkspace(projectId: number): Promise<void> {
    const workspace = await prisma.workspace.findFirst({
      where: { projectId },
    });
    if (!workspace) {
      return;
    }
    try {
      await fs.rm(this.projectRootDir(projectId, workspace.directoryPath), {
        recursive: true,
        force: true,
      });
    } catch (error) {
      Log.error(`删除项目资产目录失败（projectId=${projectId}）`, error);
    }
    await prisma.workspace.delete({ where: { id: workspace.id } });
  }

  /** 资产目录：~/.tianshu 数据根下 projects/<id>/assets（物理布局即目录树） */
  private assetsDirOf(projectId: number): string {
    return path.join(projectsDir(), String(projectId), "assets");
  }

  /** 项目根目录：优先取 workspace 行记录目录的父级，缺记录按约定路径兜底 */
  private projectRootDir(
    projectId: number,
    directoryPath: string | null,
  ): string {
    return directoryPath
      ? path.dirname(directoryPath)
      : path.dirname(this.assetsDirOf(projectId));
  }

  /**
   * 建动态流会话：挂项目资产空间，非空欢迎消息落首条消息。
   * 模型继承「全局最近一次选择」（二期口径：资产空间是新建空空间，
   * 按空间查恒取不到值——spec §2；hasModel 门控沿用一期用户反馈）
   */
  private async createProjectSession(
    projectId: number,
    params: ProjectCreateParams,
    workspaceId: number,
    userId: number,
  ): Promise<SessionRow> {
    const latest = await prisma.session.findFirst({
      where: { currentModelId: { not: null }, userId },
      orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }],
      select: { currentModelId: true },
    });
    const session = await prisma.session.create({
      data: {
        projectId,
        workspaceId,
        title: params.name,
        currentModelId: latest?.currentModelId ?? undefined,
        userId,
      },
    });
    if (params.welcomeMessage) {
      await this.appendWelcomeMessage(session.id, params.welcomeMessage);
    }
    return session;
  }

  /** 欢迎消息：assistant 首条文本块 + 刷新会话 lastMessageAt */
  private async appendWelcomeMessage(
    sessionId: number,
    text: string,
  ): Promise<void> {
    await prisma.message.create({
      data: {
        sessionId,
        role: "assistant",
        blocks: JSON.stringify([{ type: "text", text }]),
      },
    });
    await prisma.session.update({
      where: { id: sessionId },
      data: { lastMessageAt: new Date() },
    });
  }

  /** 逐行补动态流会话 id（项目创建即建会话，缺失兜底 0） */
  private async toRecordWithSession(row: ProjectRow): Promise<ProjectRecord> {
    const session = await prisma.session.findFirst({
      where: { projectId: row.id },
      // 项目主会话=最早创建（D2）：多会话后语义稳定，指向项目创建时建的那条
      orderBy: { createdAt: "asc" },
    });
    return this.toRecord(row, session?.id ?? 0);
  }

  /** 能力挂载列表：逐行回查源实体取显示名与存在性 */
  private async listBindingItems(
    projectId: number,
  ): Promise<ProjectBindingItem[]> {
    const rows = await prisma.projectBinding.findMany({ where: { projectId } });
    return Promise.all(rows.map((row) => this.toBindingItem(row)));
  }

  /** 单条挂载：源实体被删时绑定表未存名字，以 #id 兜底并标 valid=false */
  private async toBindingItem(
    row: ProjectBindingRow,
  ): Promise<ProjectBindingItem> {
    const itemType = row.itemType as ProjectBindingType;
    const source = await this.findBindingSource(itemType, row.itemId);
    return {
      id: row.id,
      itemType,
      itemId: row.itemId,
      itemName: source?.name ?? `#${row.itemId}`,
      valid: source != null,
    };
  }

  /** 回查挂载源实体（存在则取显示名） */
  private async findBindingSource(
    itemType: ProjectBindingType,
    itemId: number,
  ): Promise<{ name: string } | null> {
    const table = ITEM_TABLES[itemType];
    if (table === "assistant") {
      return prisma.assistant.findUnique({
        where: { id: itemId },
        select: { name: true },
      });
    }
    if (table === "skillRecord") {
      return prisma.skillRecord.findUnique({
        where: { id: itemId },
        select: { name: true },
      });
    }
    return prisma.mcpServer.findUnique({
      where: { id: itemId },
      select: { name: true },
    });
  }

  /** project 行 → ProjectRecord（DateTime → ISO；sessionId 由调用方补齐） */
  private toRecord(row: ProjectRow, sessionId: number): ProjectRecord {
    return {
      id: row.id,
      name: row.name,
      systemPrompt: row.systemPrompt,
      templateKey: row.templateKey,
      ownerId: row.ownerId,
      sessionId,
      createdAt: this.toIso(row.createdAt),
      updatedAt: this.toIso(row.updatedAt),
    };
  }

  /** session 行 → SessionRecord（语义同 ai/chat/session.repo 的 toSession，P3 mode null 归一 "agent"） */
  private toSession(row: SessionRow): SessionRecord {
    return {
      ...row,
      assistantId: row.assistantId ?? undefined,
      currentModelId: row.currentModelId ?? undefined,
      // 应用绑定（切片 C）：null 归一 undefined（普通会话）
      appId: row.appId ?? undefined,
      mode: (row.mode as SessionMode | null) ?? "agent",
      lastMessageAt: row.lastMessageAt?.toISOString() ?? undefined,
      pinnedAt: row.pinnedAt?.toISOString() ?? undefined,
      archivedAt: row.archivedAt?.toISOString() ?? undefined,
      createdAt: this.toIso(row.createdAt),
      updatedAt: this.toIso(row.updatedAt),
    };
  }

  /** DateTime → ISO 字符串；缺省值兜底空串 */
  private toIso(date: Date | null | undefined): string {
    return date ? date.toISOString() : "";
  }
}
