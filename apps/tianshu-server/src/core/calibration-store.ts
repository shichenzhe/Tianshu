/**
 * 校准 EMA 状态持久化装配面（校准持久化批 Task 3，spec 2026-11-30——
 * desktop electron/domains/ai/calibration-store.ts 已审形态 mirror）：
 * core 只持状态序列化形态（calibrationStateSnapshot/loadCalibrationState，
 * 零存储依赖纪律），落库/回灌在本装配面。chat 面（chat-runner）与
 * automation 面（automation-runner）两采样点共用——即写/回灌/配对取值
 * 三面单源。
 *
 * server 授权面偏差（与 desktop 唯一形态差，报告披露）：desktop 经模块
 * 单例 import prisma 取库，server 两采样点各自取库面（chat-runner
 * this.prisma 注入 / automation graphExecutorRuntime().db 运行时句柄）
 * ——db 改经首参注入（recordLlmCall server 先例 recordLlmCall(db, …)）。
 *
 * 写时机裁定（spec Approaches）：每采样即写（低频——每条 EMA 样本一次
 * upsert），仅 upsert 本次采样族行（非全量 snapshot 扫写——其余族行未
 * 变，重写无意义；按实现最小面）。fire-and-forget 自吞错（监控埋点
 * recordLlmCall 先例）：同步抛错 try/catch + 异步拒绝 .catch 双兜，
 * 持久化失败绝不影响采样主链路。
 */
import { Logger } from '@nestjs/common';
import {
  calibrationStateSnapshot,
  loadCalibrationState as loadCalibrationStateCore,
  modelFamilyKey,
} from '@tianshu/core';
import type { MessageBlock, UsageBlock } from '@tianshu/protocol';

const logger = new Logger('CalibrationStore');

/** 结构最小面（recordLlmCall server 先例同款形态）：仅 llmCalibration
 * upsert/findMany 两通道——PrismaService / 测试库替身同构满足 */
interface CalibrationDbLike {
  llmCalibration: {
    upsert(args: {
      where: { familyKey: string };
      update: { samples: number; ratio: number; updatedAt: Date };
      create: {
        familyKey: string;
        providerType: string;
        modelName: string;
        samples: number;
        ratio: number;
        updatedAt: Date;
      };
    }): Promise<unknown>;
    findMany(): Promise<
      Array<{ familyKey: string; samples: number; ratio: number }>
    >;
  };
}

/**
 * 即写：把指定模型族当前 EMA 状态 upsert 进 llmCalibration 表（族行，
 * familyKey 唯一）。必须在 recordUsageSample 之后调用（快照读侧取采样
 * 后状态——写失败/样本被 core 拒收时 EMA 态不变，upsert 幂等无害）。
 */
export function saveCalibrationState(
  db: CalibrationDbLike,
  providerType: string,
  modelName: string,
): void {
  try {
    const familyKey = modelFamilyKey(providerType, modelName);
    const entry = calibrationStateSnapshot().find(
      (candidate) => candidate.familyKey === familyKey,
    );
    if (!entry) {
      return;
    }
    void db.llmCalibration
      .upsert({
        where: { familyKey: entry.familyKey },
        update: {
          samples: entry.samples,
          ratio: entry.ratio,
          updatedAt: new Date(),
        },
        create: {
          familyKey: entry.familyKey,
          providerType,
          modelName,
          samples: entry.samples,
          ratio: entry.ratio,
          updatedAt: new Date(),
        },
      })
      .catch((e) =>
        logger.warn(`校准状态即写失败（不影响主链路）: ${String(e)}`),
      );
  } catch (e) {
    // 同步抛错兜底（prisma delegate 缺席/构造即炸——同样不影响主链路）
    logger.warn(`校准状态即写失败（不影响主链路）: ${String(e)}`);
  }
}

/**
 * 回灌：llmCalibration 全表 → core loadCalibrationState 状态恢复直写
 * （装配面 init 时 load 一次；绝不走 recordUsageSample——回灌值视作既有
 * EMA 状态，samples 原样续接，无效行由 core 静默拒收）。表空 = 持久化
 * 首启自然从头积累（no-op）。
 */
export async function loadCalibrationStateFromDb(
  db: CalibrationDbLike,
): Promise<void> {
  const rows = await db.llmCalibration.findMany();
  loadCalibrationStateCore(
    rows.map((row) => ({
      familyKey: row.familyKey,
      samples: row.samples,
      ratio: row.ratio,
    })),
  );
}

/**
 * F-2 首步配对取值（装配面消费口径，校准持久化批；desktop 已审形态
 * 逐字 mirror）：blocks 内 usage 块的配对 input 三值和 = 首步 input +
 * cacheRead + cacheCreation；首步字段仅在工具循环多轮（首步≠总量）时由
 * core 携带，**字段缺席回退总量三值**（单轮/纯聊天首步=总量，语义等价
 * 零变化）。无 usage 块（错误轮/中止）返回 null——调用方不采样（既有
 * 口径不变）。
 *
 * 契约（token-count.recordUsageSample）：返回值为 uncached 口径总和，
 * baseline 必须是同一请求发送前的同 payload 基线计数（requestBaselineTokens）。
 */
export function usagePairingInput(blocks: MessageBlock[]): number | null {
  const usage = blocks.find((b): b is UsageBlock => b.type === 'usage');
  if (!usage) {
    return null;
  }
  return (
    (usage.firstRunInputTokens ?? usage.input) +
    (usage.firstRunCacheReadTokens ?? usage.cacheReadTokens ?? 0) +
    (usage.firstRunCacheCreationTokens ?? usage.cacheCreationTokens ?? 0)
  );
}
