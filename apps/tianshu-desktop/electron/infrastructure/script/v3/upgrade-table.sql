-- /electron/infrastructure/script/v3/upgrade-table.sql
-- v3 增量加列（uitest 二期定时回归 spec 2026-11-27 §2）：automation
-- 挂接——任务目标快照列与运行聚合结果列。v1 为发布前全量快照不再回写，
-- 两列以 ALTER TABLE ADD COLUMN 增量补齐（SQLite 无 IF NOT EXISTS，
-- 靠 db_version 一次性执行保证幂等）；新装库（v1 建全量后逐版到 v3）
-- 与旧库升级同走本脚本

--/p 定时回归任务目标快照（R15 显式 caseIds 快照 + R18 observe 开关）：
--/p { caseIds: number[], failFast: boolean, observe: boolean } 的 JSON 序列
ALTER TABLE automationTask ADD COLUMN uitestTargetJson TEXT NULL;

--/p 定时回归运行聚合结果（R23 项枚举 passed|failed|error|case_missing|skipped）：
--/p [{ caseId, caseName, runId?, status, ... }] 的 JSON 序列，截 64KB
--/p （graphJsonSnapshot 先例；runId 仅 passed/failed/error 执行项有值）
ALTER TABLE automationRun ADD COLUMN uitestResultJson TEXT NULL;
