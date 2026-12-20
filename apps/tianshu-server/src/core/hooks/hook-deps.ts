/**
 * 服务端 hook 门面的生产依赖装配（HK 批 3 Task 3）：把 HookHostDeps 的每一项
 * 接到无头端的载体上。与桌面的装配差异（裁定 R75 / R77 / R81 / R83）——
 * 无总开关（恒开）；用户级配置 = 数据根下 settings.json；子进程环境 =
 * 服务进程环境 + TIANSHU_PROJECT_DIR；工作空间行属伴生用户；留痕落
 * MemberActionLog；提示经事件总线 hooks.notice 事件。其余项（配置加载 /
 * 执行器 / 配置骨架）与桌面同源（core 单份）。overrides 供测试直构与 Nest
 * 图外的装配覆盖（HOOKS_DEPS）。
 */
import path from 'node:path';
import {
  SESSION_END_BUDGET_MS,
  createCommandExecutor,
  createHookConfigFile,
  createHookConfigLoader,
  createHttpExecutor,
  type HookAuditEvent,
  type HookHostDeps,
} from '@tianshu/core/dist/hooks';
import type { PrismaService } from 'src/commons/database/prisma.service';
import { COMPANION_USER_ID } from 'src/commons/config/tianshu-config.entity';
import type { EventBusService } from 'src/commons/event-bus/event-bus.service';
import { extractAssistantText } from '../chat/assistant-text';
import type { SessionTranscriptService } from '../session-transcript.service';
import { normalizeWorkspacePath } from '../tools/workspace-path';

export interface HookDepsInput {
  prisma: PrismaService;
  /** 已解析的绝对路径（Nest 工厂经 resolveDataRoot；直构由调用方给定） */
  dataRoot: string;
  transcripts?: SessionTranscriptService;
  bus?: EventBusService;
  /** 审计链入口（生产 = HookAuditRecorder.record） */
  audit: (event: HookAuditEvent) => void;
  /** 日志出口（生产 = Nest Logger） */
  warn: (message: string, error?: unknown) => void;
  /** 覆盖项（测试注入假执行器 / 假 loader）；Nest 的 @Optional 缺席注入为 null */
  overrides?: Partial<HookHostDeps> | null;
}

/** 用户级配置文件：数据根下 settings.json（桌面 = 数据根分组目录下同名文件） */
export function userHookConfigPath(dataRoot: string): string {
  return path.join(dataRoot, 'settings.json');
}

/** hook 口径的工作空间绑定目录（绝对、去尾分隔符——指纹含 cwd） */
export async function hookWorkspaceDirectoryOf(
  prisma: Pick<PrismaService, 'workspace'>,
  workspaceId: number,
): Promise<string | null> {
  const row = await prisma.workspace.findFirst({
    where: { id: workspaceId },
    select: { directoryPath: true },
  });
  return row?.directoryPath?.trim()
    ? normalizeWorkspacePath(row.directoryPath)
    : null;
}

/** 会话运行目录：会话所属工作空间的绑定目录（未绑定 / 会话不存在为 null） */
export async function hookSessionWorkingDirectory(
  prisma: Pick<PrismaService, 'sessionRecord' | 'workspace'>,
  sessionId: number,
): Promise<string | null> {
  const row = await prisma.sessionRecord.findFirst({
    where: { id: sessionId },
    select: { workspaceId: true },
  });
  return row ? hookWorkspaceDirectoryOf(prisma, row.workspaceId) : null;
}

/** 工作空间归属校验：行须属伴生用户，否则按「未绑定」拒绝（不泄漏存在性，
 *  与 WorkspaceService.assertOwned 同界——团队面 owner 审阅端点的前置） */
export async function assertHookWorkspaceBound(
  prisma: Pick<PrismaService, 'workspace'>,
  workspaceId: number,
): Promise<void> {
  const row = await prisma.workspace.findFirst({
    where: { id: workspaceId, userId: COMPANION_USER_ID },
    select: { id: true },
  });
  if (!row) {
    throw new Error('HOOK_WORKSPACE_UNBOUND');
  }
}

/** 门面提示 → 事件总线 hooks.notice（R81；无总线 = 静默） */
export function publishHookNotice(
  bus: EventBusService | undefined,
  channel: string,
  payload: unknown,
): void {
  if (!bus) {
    return;
  }
  if (channel === 'hooks:pending') {
    const count = recordOf(payload).count;
    bus.publish({
      type: 'hooks.notice',
      payload: {
        kind: 'pending',
        ...(typeof count === 'number' ? { count } : {}),
      },
    });
  } else if (channel === 'hooks:systemMessage') {
    const record = recordOf(payload);
    // unknown 直 String() 会落 [object Object]——只接受字符串形态
    const message = typeof record.message === 'string' ? record.message : '';
    bus.publish({
      type: 'hooks.notice',
      payload: {
        kind: 'systemMessage',
        message,
        ...(typeof record.sessionId === 'number'
          ? { sessionId: record.sessionId }
          : {}),
      },
    });
  }
}

function recordOf(payload: unknown): Record<string, unknown> {
  return typeof payload === 'object' && payload !== null
    ? (payload as Record<string, unknown>)
    : {};
}

export function serverHookDeps(input: HookDepsInput): HookHostDeps {
  const { prisma, dataRoot, transcripts } = input;
  return {
    db: prisma.option,
    loader: createHookConfigLoader({
      userConfigPath: () => userHookConfigPath(dataRoot),
    }),
    executors: { command: createCommandExecutor(), http: createHttpExecutor() },
    childEnv: (cwd) => ({ ...process.env, TIANSHU_PROJECT_DIR: cwd }),
    userConfigPath: () => userHookConfigPath(dataRoot),
    // 无头端无总开关（裁定 R75）
    isEnabled: () => Promise.resolve(true),
    warn: input.warn,
    cwdOfSession: (sessionId) => hookSessionWorkingDirectory(prisma, sessionId),
    messageCount: (sessionId) =>
      prisma.messageRecord.count({ where: { sessionId } }),
    lastAssistantMessage: async (sessionId) => {
      const rows = await prisma.messageRecord.findMany({
        where: { sessionId, role: 'assistant' },
        orderBy: { id: 'desc' },
        take: 1,
        select: { id: true, blocks: true },
      });
      const last = rows[0];
      return last
        ? { id: last.id, text: extractAssistantText(last.blocks) }
        : null;
    },
    transcriptPathOf: async (sessionId) =>
      (await transcripts?.existingFilePath(sessionId)) ?? null,
    recordHook: async (sessionId, event) => {
      await transcripts?.recordHookEvent(sessionId, event);
    },
    auditSink: input.audit,
    broadcast: (channel, payload) =>
      publishHookNotice(input.bus, channel, payload),
    assertWorkspaceOwned: async (workspaceId) => {
      await assertHookWorkspaceBound(prisma, workspaceId);
    },
    workspaceDirectoryOf: (workspaceId) =>
      hookWorkspaceDirectoryOf(prisma, workspaceId),
    createConfigFile: createHookConfigFile,
    // 无头端没有「打开配置」的入口（端点不暴露 openConfig；此处只是依赖占位）
    openPath: () =>
      Promise.reject(new Error('无头服务端没有可打开配置文件的界面')),
    dataHome: () => dataRoot,
    now: Date.now,
    sessionEndBudgetMs: SESSION_END_BUDGET_MS,
    ...input.overrides,
  };
}
