/**
 * 监控仓储（spec §5）：monitor:stats 聚合查询——7 天窗口三查
 * findMany（llm/tool/模型名联查补位）+ computeMonitorStats 内存聚合。
 */
import prisma from "../../../commons/prisma-client";
import { handleUser } from "../../../commons/ipc-user";
import type { MonitorScene, MonitorStats } from "@tianshu/protocol";
import { computeMonitorStats } from "./monitor-stats";

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 7;

// uitest（AI 判定批 1）：读侧协议联合已扩——chip 过滤真实生效须同步白名单，
// 否则 uitest 静默回落全场景统计
const SCENES: MonitorScene[] = ["chat", "graph", "automation", "uitest"];

export class MonitorRepository {
  constructor() {
    handleUser("monitor:stats", (_, userId: number, scene?: string) =>
      this.getStats(
        userId,
        SCENES.includes(scene as MonitorScene)
          ? (scene as MonitorScene)
          : undefined,
      ),
    );
  }

  async getStats(userId: number, scene?: MonitorScene): Promise<MonitorStats> {
    const since = new Date(Date.now() - WINDOW_DAYS * DAY_MS);
    const where = {
      userId,
      createdAt: { gte: since },
      ...(scene ? { scene } : {}),
    };
    const [llmRows, toolRows] = await Promise.all([
      prisma.llmCallEvent.findMany({
        where,
        select: {
          modelId: true,
          inputTokens: true,
          outputTokens: true,
          // 缓存计量列（B4 批 T5 命中率聚合；旧库补列后恒在场）
          cacheReadTokens: true,
          cacheCreationTokens: true,
          createdAt: true,
        },
      }),
      prisma.toolCallEvent.findMany({
        where,
        select: {
          toolName: true,
          state: true,
          durationMs: true,
          createdAt: true,
        },
      }),
    ]);
    const modelIds = [
      ...new Set(
        llmRows.map((r) => r.modelId).filter((id): id is number => id !== null),
      ),
    ];
    const models = modelIds.length
      ? await prisma.model.findMany({
          where: { id: { in: modelIds } },
          // 价格列（批5 P1-3 成本折算）：DB 显式价优先于内置目录价
          select: {
            id: true,
            name: true,
            modelId: true,
            priceInPerMTokens: true,
            priceOutPerMTokens: true,
          },
        })
      : [];
    return computeMonitorStats(llmRows, toolRows, models, new Date());
  }
}

export default MonitorRepository;
