/**
 * 工具集装配（OM-S4f 五刀，自 chat-runner.service.ts 迁出——mirror
 * desktop chat-toolset.ts 同构）：collectChatToolDefinitions 按 C4 tools
 * 路由/工作空间绑定/项目归属/场景门控装配工具组；workflowTools 为
 * 工作流+展示工具门控（mirror tool-groups 轻量复刻）。toolsWarnedSessions
 * 告警去重态随迁为模块级（内存态，与既有「重启丢失可接受」同性质）。
 */
import type { PrismaService } from 'src/commons/database/prisma.service';
import { modelSupportsTools } from '@tianshu/core';
import { makeReadSkillTool } from '../tools/read-skill';
import { makeCreateSkillTool } from '../tools/create-skill';
import { makePlanTools, PLAN_TOOL_NAMES } from '../tools/plan-tools';
import { makeWebTools } from '../tools/web-tools';
import { makeRunCommandTool } from '../tools/command-tool';
import { FILE_TOOLS } from '../tools/file-tools';
import { BROWSER_BRIDGE_TOOLS } from '../tools/bridge/browser-bridge-tools';
import { makeLibrarySearchTool } from '../library/library-tools';
import { makeHistorySearchTool } from '../tools/history-search-tool';
import type { ToolDefinition } from '../tools/tool-definition';
import type { AssembledContext } from './chat-context-assembly';

// workflow 工具族（getWorkflowToolbox/WORKFLOW_TOOL_NAMES/DISPLAY_TOOL_NAMES
// 的 import 面迁入时按服务原 import 行照搬——见下方 import 块补充）
import { getWorkflowToolbox } from '../tools/workflow-toolbox';
import { WORKFLOW_TOOL_NAMES } from '../tools/workflow-tools';
import { DISPLAY_TOOL_NAMES } from '../tools/display-tools';

/** 五刀依赖注入面：数据访问 + 目录派生 + 日志 */
export interface ChatToolsetDeps {
  prisma: PrismaService;
  logger: Pick<Console, 'warn'>;
  skillsDir(): string;
}

/**
 * 注入工具集（mirror collectToolDefinitions 无头版）：read_skill 常驻
 * （未绑定目录也注入）；create_skill 落盘用户技能目录不依赖工作空间，
 * 同样常驻；plan_* 项目专属（仅项目会话注入）；文件五件与 fetch
 * 依赖工作空间路径，仅绑定目录后注入；bash 例外——未绑定目录
 * 也注入（cwd 锚点落家目录；allowDangerousTools=false 时在门层整体拒绝）；
 * browser 四件桥版（TB-T2/R3 缺口 1，spec §2.3）常驻注入——执行体发
 * tool.request 转控制端桌面执行，不依赖本机工作空间；library_search
 * （PL-2，spec §2.2）同样常驻——用户级资料库语义检索，不依赖工作空间。
 */
/**
 * 不支持工具模型已告警会话集（B2 批 Task 3，C4 catalog tools 消费——
 * 计数口径层，mirror desktop toolsWarnedSessions 同款）：每会话只告警
 * 一次；内存态（重启丢失仅是可能再告警一次，可接受）
 */
const toolsWarnedSessions = new Set<number>();

/** 不支持工具模型告警（计数口径层）：catalog 判定在装配入口已过，本方法只管一次/会话去重 */
function warnIfToolsToUnsupportedModel(
  sessionId: number | null,
  modelId: string,
  deps: ChatToolsetDeps,
): void {
  if (sessionId === null || toolsWarnedSessions.has(sessionId)) {
    return;
  }
  toolsWarnedSessions.add(sessionId);
  deps.logger.warn(
    `模型 ${modelId} 目录声明不支持工具调用（catalog tools: false），本轮不注入工具组——按纯聊天执行（B2 C4 tools 路由）`,
  );
}

export function collectChatToolDefinitions(
  ctx: AssembledContext,
  deps: ChatToolsetDeps,
): ToolDefinition[] {
  // C4 tools 路由（B2 批 Task 3，mirror desktop collectToolDefinitions
  // 同款）：catalog 显式 tools === false → 零注入（工具数组空——模型收
  // 不到 tools，纯聊天跑）+ warn 一次/会话（键 sessionId，形态对齐
  // desktop visionWarnedSessions 先例）；undefined（已收录未声明）/未
  // 收录零拦截零变化——谓词单源 @tianshu/core modelSupportsTools
  if (!modelSupportsTools(ctx.modelRow.modelId)) {
    warnIfToolsToUnsupportedModel(
      ctx.agent.sessionId,
      ctx.modelRow.modelId,
      deps,
    );
    return [];
  }
  const baseTools: ToolDefinition[] = [
    ...FILE_TOOLS,
    makeRunCommandTool(),
    ...makeWebTools(),
    makeCreateSkillTool({
      skillsRoot: deps.skillsDir(),
      prisma: deps.prisma.skillRecord,
    }),
  ];
  const workspaceScoped = ctx.agent.workspacePath
    ? baseTools
    : baseTools.filter(
        (def) => def.name === 'bash' || def.name === 'create_skill',
      );
  const injected = ctx.isProjectSession
    ? workspaceScoped
    : // plan 组项目专属：非项目会话剔除（显式名集——2026-10-29 改名
      // 批次 todo_* 坍缩后原 plan_ 前缀过滤失效，mirror 同款修正）
      workspaceScoped.filter((def) => !PLAN_TOOL_NAMES.includes(def.name));
  const planTools = ctx.isProjectSession
    ? makePlanTools({ prisma: deps.prisma })
    : [];
  return [
    makeReadSkillTool(ctx.skills),
    ...planTools,
    ...injected,
    ...BROWSER_BRIDGE_TOOLS,
    // PL-2：library_search 资料库语义检索常驻（用户级资料库不依赖工作
    // 空间；显式注入本仓 prisma，不经 graph 运行时解析）
    makeLibrarySearchTool({ db: deps.prisma }),
    // search_history（spec 2026-11-02 移植批）：历史会话检索常驻（用户
    // 级能力不依赖工作空间；三级裁剪兜底回捞，mirror 同批落地）
    makeHistorySearchTool({ db: deps.prisma }),
    // F1/F2（2026-10-29）：工作流六件 + 展示三件——mirror
    // filterToolsBySession 展示组/工作流组同门轻量复刻（automation/
    // coding 场景，或安装了 workflow-creator 技能）；实例自聚合 registry
    // 取（装配在 GraphModule 启动工厂，run 闭包走 GraphService.run——
    // registry 缺席即测试态未挂 GraphModule，自然不注入）
    ...workflowTools(ctx),
  ];
}

/** 工作流+展示工具门控（mirror tool-groups 轻量复刻；场景值域
 *  daily/coding/design/automation 按值判定）。per-skill 工具声明批
 *  （skills-tools-mcp §6-1）：挂载技能 frontmatter `tools: workflow`
 *  声明同样开门（mirror skillDeclaredGroups 同语义轻量复刻） */
function workflowTools(ctx: AssembledContext): ToolDefinition[] {
  const capable =
    ctx.scenario === 'automation' ||
    ctx.scenario === 'coding' ||
    ctx.skills.some(
      (skill) =>
        skill.name === 'workflow-creator' ||
        (skill.tools ?? []).includes('workflow'),
    );
  if (!capable) {
    return [];
  }
  const names = new Set<string>([
    ...WORKFLOW_TOOL_NAMES,
    ...DISPLAY_TOOL_NAMES,
  ]);
  return getWorkflowToolbox().filter((def) => names.has(def.name));
}
