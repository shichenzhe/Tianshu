-- /electron/infrastructure/script/v7/upgrade-table.sql
-- v7 增量（校准持久化批 Task 2，校准 EMA 持久化 spec 2026-11-30 §3）：
-- llmCalibration 校准 EMA 状态表——每模型族一行（familyKey 唯一），重启
-- 回灌存续（批 11 automation 长期任务样本不再随 desktop 重启丢失）。行
-- = EMA 状态而非样本流水（无存量迁移面：内存态重启即丢，持久化首启表
-- 空自然从头积累）。沿 v4 建表形态：v1 为发布前全量快照不再回写；建表
-- IF NOT EXISTS 幂等（本脚本全量无 ALTER，重复执行安全）；新装库（v1
-- 建全量后逐版到 v7）与旧库升级同走本脚本。唯一索引用具名 CREATE UNIQUE
-- INDEX（prisma @@unique 默认名 <table>_<列>_key，schema ↔ v7 漂移守卫
-- 按此名钉住；ensureLlmCalibrationTable 启动幂等补建同款 DDL 双轨）。

--/p 校准 EMA 状态行：ratio 应用恒在内存（core calibrationRatio 读侧，
--/p 回灌经 loadCalibrationState 状态恢复直写、绝不走 recordUsageSample
--/p 防自指收敛）；samples≥3 比率生效门槛在 core 读侧（回灌后口径不变）；
--/p updatedAt 随即写 upsert 刷新（每采样一次，低频）
CREATE TABLE IF NOT EXISTS llmCalibration (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    familyKey TEXT NOT NULL,
    providerType TEXT NOT NULL,
    modelName TEXT NOT NULL,
    samples INTEGER NOT NULL,
    ratio REAL NOT NULL,
    updatedAt DATETIME NOT NULL
);

--/p 族键唯一索引（prisma @unique 默认名）：每族恰一行，即写 upsert
--/p 幂等（familyKey = providerType + "/" + modelName，modelFamilyKey
--/p 直拼形态；providerType/provider 侧字面量不含 "/"，拆首段即逆映射）
CREATE UNIQUE INDEX IF NOT EXISTS llmCalibration_familyKey_key ON llmCalibration (familyKey);
