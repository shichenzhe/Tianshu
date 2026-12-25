/**
 * graph-executor 薄装配层（A3 批 Task 2，2026-11-25）：执行器主体已随
 * Task 1 下沉 @tianshu/core/graph-executor 单份实现（函数序与本文件装配
 * 前一致），本文件退化为宿主装配——从原实现同源依赖模块 import 构造
 * GraphExecutorPorts，模块加载时 installGraphExecutor 一次（desktop 每
 * 进程一套装配，core 进程级单例——对齐 server executor-runtime 习惯），
 * 并 re-export core 导出面（与本文件装配前完全一致的 21 符号清单）。
 *
 * 测试 vi.mock 链为何继续生效：装配层 import 的宿主模块与原实现文件
 * 完全同源（electron / commons/prisma-client / commons/Log /
 * automation-runner / skill-loader / command-gate / provider-runtime /
 * langchain-model-factory / monitor-events / automation-change-bus …），
 * vi.mock 按解析后模块 ID 拦截、与本文件的 import 写法无关；ports 闭包
 * 晚绑定（调用时才读宿主绑定），tests/ai/ 下 graph 测试文件的 import
 * 路径与 vi.mock 目标零改动继续命中。
 */
import { BrowserWindow, Notification } from "electron";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import prisma from "../../../commons/prisma-client";
import {
  skillsDir,
  libraryDir,
  workflowAssetsDir,
} from "../../../commons/paths";
import Log from "../../../commons/Log";
import {
  advanceTask,
  collectTools,
  rememberedToolOf,
  resolveAutomationPermissions,
} from "../automation/automation-runner";
import { emitAutomationChanged } from "../automation/automation-change-bus";
import { notifyGraphRunChanged } from "./graph-change-bus";
import { openProviderSecrets } from "../provider/provider-runtime";
import { createChatModel } from "./langchain-model-factory";
import { toLangChainTools } from "./langchain-tool-adapter";
import { commandGate } from "../../security/command-gate";
import { fileGate } from "../../security/file-gate";
import { loadSkills } from "../agent/skill-loader";
import { normalizeWorkspacePath } from "../agent/workspace-path";
import { resolveDataSource } from "./datasource-resolver";
import { openSecret } from "../../security/secret-field";
import { signAcs3 } from "./acs3-sign";
import { formatDbResult, runDatabaseQuery } from "./db-client";
import { recordLlmCall, recordToolCall } from "../monitor/monitor-events";
import { getCheckpointSaver } from "./checkpoint-store";
import { installGraphExecutor, type GraphExecutorPorts } from "@tianshu/core";

/** 宿主注入面：原实现各宿主调用点 → 原宿主模块委托（载荷逐点一致；
 * 方法语法成员可直接落模块函数，实现不依赖 this） */
const ports: GraphExecutorPorts = {
  // ---- 数据面（run 行创建/收尾、节点详情行、模型/图/资料库行） ----
  createRunRow: async (data) => {
    const run = await prisma.automationRun.create({ data });
    // 行落库之后才广播（列表重取读得到新行）；子运行在 notifyGraphRunChanged 里被挡掉
    notifyGraphRunChanged(data.triggerType);
    return run.id;
  },
  finishRunRow: async ({ runId, triggerType, ...data }) => {
    await prisma.automationRun.update({ where: { id: runId }, data });
    notifyGraphRunChanged(triggerType);
  },
  upsertNodeRecord: (data) =>
    prisma.graphRunNode.upsert({
      where: {
        runId_nodeId_round: {
          runId: data.runId,
          nodeId: data.nodeId,
          round: data.round,
        },
      },
      create: data,
      update: data,
    }),
  // C3-b 环图轮次：现存行数即最大轮次（轮次连续无缺口），core 据此 +1
  findNodeRounds: (runId, nodeId) =>
    prisma.graphRunNode.count({ where: { runId, nodeId } }),
  // 断点续跑原 run 行加载（A1 批 Task 3）：core resume 分流前置校验与
  // attempt+1/trace 继承的数据源（消费面五字段投影）
  findRunRow: (runId) =>
    prisma.automationRun.findUnique({
      where: { id: runId },
      select: {
        id: true,
        graphId: true,
        status: true,
        attempt: true,
        graphTrace: true,
      },
    }),
  findGraphRow: (graphId, userId) =>
    prisma.graphDefinition.findFirst({ where: { id: graphId, userId } }),
  loadModelRow: (modelId) =>
    prisma.model.findUnique({ where: { id: modelId } }),
  loadProviderRow: (providerId) =>
    prisma.provider.findUnique({ where: { id: providerId } }),
  listLibraryFileRows: (userId) =>
    prisma.libraryItem.findMany({ where: { userId, kind: "file" } }),
  // model_missing 停调度：载荷精确为 error+disabled+statusNote 三键
  markTaskModelMissing: async (taskId) => {
    await prisma.automationTask.update({
      where: { id: taskId },
      data: { status: "error", enabled: false, statusNote: "model_missing" },
    });
  },

  // ---- 推送面 ----
  // 载荷照透（含 Task 3 前置新增的 runId）：desktop UI 按 nodeId/status
  // 消费，多一字段向后兼容——透传保持 core 载荷单源
  pushNodeStatus: (payload) => {
    try {
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.send("orchestration:node-status", payload);
      }
    } catch {
      // 推送尽力而为（无窗口/测试环境静默）
    }
  },
  notify: (title, body) => {
    // Electron Notification 即通道：构造/show 抛错由 core 映射 send_failed
    new Notification({ title, ...(body ? { body } : {}) }).show();
    return "shown";
  },
  // 图面 per-step 事件链（C2 批 Task 2，trace 粒度）：节点内每轮 LLM 调用
  // 一条 llm 事件、每工具步一条工具事件——三键（graphRunId/graphNodeId/
  // nodeRound）+ modelId + 逐轮 usage 直写事件表（recordLlmCall/
  // recordToolCall 自吞错 fire-and-forget）。run 尾派生录制
  // （recordGraphMonitorEvents——trace 摘要派生：每节点一条、modelId 恒
  // null、tokens 只取末消息 usage）已退役，保留即双计（spec 设计决定 3）；
  // monitor 图面聚合口径迁移为逐事件求和
  recordLlmStep: (event) =>
    void recordLlmCall(prisma, {
      userId: event.userId,
      scene: "graph",
      graphId: event.graphId,
      modelId: event.modelId,
      graphRunId: event.graphRunId,
      graphNodeId: event.graphNodeId,
      nodeRound: event.nodeRound,
      inputTokens: event.inputTokens,
      outputTokens: event.outputTokens,
      // 卫生批 Task 3（B4 F-1 终修）：缓存计量两列透传（可选字段缺席不落）
      cacheReadTokens: event.cacheReadTokens,
      cacheCreationTokens: event.cacheCreationTokens,
      durationMs: event.durationMs,
    }),
  recordToolStep: (event) =>
    void recordToolCall(prisma, {
      userId: event.userId,
      scene: "graph",
      toolName: event.toolName,
      state: event.ok ? "done" : "error",
      durationMs: event.durationMs,
      graphRunId: event.graphRunId,
      graphNodeId: event.graphNodeId,
      nodeRound: event.nodeRound,
    }),
  emitAutomationChanged: (taskId) => emitAutomationChanged(taskId),

  // ---- 路径面（数据根三目录） ----
  skillsDir,
  libraryDir,
  workflowAssetsDir,
  // 节点超长 IO 外置落盘（C3-a，A3 批 Task 4）：relPath 相对
  // workflowAssetsDir()，全量内容落 run-assets/{runId}/…；返回绝对路径
  // （人检视 run 历史可直接粘贴打开——数据根相对路径需先知根，展示价值
  // 低，两端单选绝对路径）；任何失败吞掉返回 null 降级 64KB 截断，
  // 外置绝不炸 run
  writeRunAsset: async (relPath, content) => {
    try {
      const absPath = path.join(workflowAssetsDir(), relPath);
      await mkdir(path.dirname(absPath), { recursive: true });
      await writeFile(absPath, content, "utf8");
      return absPath;
    } catch {
      return null;
    }
  },

  // ---- 引擎面（LangChain 工厂 + 凭证解密 + ACS3 签名） ----
  // checkpointer 装配（A1 批 Task 2）：checkpoints.db 懒建单例经 T1 的
  // compile 口 port 注入——全部图运行落 checkpoint（thread_id 既有
  // graph-{graphId}-run-{runId} 映射），断点续跑/HITL 基座
  graphCompileOptions: () => ({ checkpointer: getCheckpointSaver() }),
  // 双参量纲收口移 core 侧（A1 批 Task 1：defaultDeps options===undefined
  // 条件透传），装配层直接引用原函数——vi.fn 实参个数断言链零改动
  createChatModel,
  // 宿主 ToolDefinition 与 core ExecutorToolDefinition 自 A1 批 Task 1
  // 起双向兼容（execute 放宽 Promise<ToolResult>，tool-result 单源）——
  // 运行时产物即 ToolDefinition 原对象零转换透传，类型桥 retired
  toLangChainTools: (defs, agent, opts) => toLangChainTools(defs, agent, opts),
  openProviderSecrets,
  signAcs3,

  // ---- 安全面 ----
  commandGate,
  fileGate,
  normalizeWorkspacePath,
  loadSkills,

  // ---- automation 面（断环摘取四符号：runner 调 executor、executor
  // 经注入单向回调，core 不内联任何一份实现） ----
  // 返回 cast retired（A1 批 Task 1）：execute 放宽后宿主 ToolDefinition
  // 与 core 投影双向兼容，原函数直接引用
  collectTools,
  resolveAutomationPermissions,
  rememberedToolOf,
  advanceTask,

  // ---- 编排服务面（原实现的动态 import 面在此收口） ----
  extractDocumentText: async (filePath) => {
    const { extractDocumentText, DocExtractError } =
      await import("./doc-extract");
    try {
      return { ok: true as const, text: await extractDocumentText(filePath) };
    } catch (e) {
      // DocExtractError 平面化为 ok:false 判别（core 消费面），其余原样
      // 上抛走通用归因——与原实现 handler 内 instanceof 分支语义等价
      if (e instanceof DocExtractError) {
        return { ok: false as const, code: e.code, message: e.message };
      }
      throw e;
    }
  },
  upsertChunks: (params) =>
    import("./vector-store").then((vs) => vs.upsertChunks(params)),
  searchChunks: (params) =>
    import("./vector-store").then((vs) => vs.searchChunks(params)),
  searchFts: (params) =>
    import("./vector-store").then((vs) => vs.searchFts(params)),
  // db-client 为同步 port（formatDbResult 无 await 面），静态引同原模块
  runDatabaseQuery,
  formatDbResult,

  // ---- 杂项 ----
  log: Log,
  // 数据源引用解析（desktop 独有面）：lookup 闭包在此拼装——原实现
  // database 节点 handler 内联的元库查询 + 密文解密，载荷逐字保留
  resolveDataSource: ({ dataSourceId, userId }) =>
    resolveDataSource({
      dataSourceId,
      userId,
      lookup: async (id, owner) => {
        // 安全批 E1：数据源 password 密文透明解密（裸配置节点不走此路径）
        const row = await prisma.dataSourceConfig.findFirst({
          where: { id, userId: owner },
        });
        return row
          ? {
              ...row,
              password: await openSecret("dataSource.password", row.password),
            }
          : null;
      },
    }),
  // httpUrlPolicy 缺席：core 缺省 { allowPrivateNetwork: true } 与原实现
  // http 节点 URL 守卫字面量一致（S5 裁定桌面端内网全权），无需注入
};

/** 进程级单例安装（desktop 每进程一次；后装覆盖，测试经 reset 隔离） */
installGraphExecutor(ports);

// ---- 导出面：与本文件装配前完全一致（21 符号），tests/ai 与 electron/
// 消费方（automation-runner/graph.repo/webhook-server/library-* /
// db-client 的 NodeContext 类型）零改动 ----
export {
  executeGraphRun,
  runGraphToResult,
  classifyCodeFailure,
  codeBranchOutcome,
  withQueryParams,
  polishNodePrompt,
  splitIterateItems,
  parseIterateCount,
  resolveJsonPath,
  evalCondition,
  testSingleNode,
  embedTexts,
  makeHybridSearchNodeHandler,
  makeRerankNodeHandler,
  applyVariableTransforms,
} from "@tianshu/core";
export type {
  TraceEntry,
  GraphRow,
  GraphRunParams,
  GraphExecutorDeps,
  NodeContext,
  GraphRunResult,
} from "@tianshu/core";
