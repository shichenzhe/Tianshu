-- llmCalibration 校准 EMA 状态表（校准持久化批 Task 3，spec 2026-11-30）：
-- 每模型族一行（familyKey 唯一）EMA 状态 upsert，重启回灌存续——无头端
-- 长期任务样本跨重启不再丢失。行 = EMA 状态而非样本流水（无存量迁移面：
-- 内存态重启即丢，持久化首启表空自然从头积累）。SQLite 存量升级库走快
-- 路径不跑迁移，由 ensureLlmCalibrationTable 启动幂等补建同款 DDL
-- （ensure-graph-run-node-table 先例）；PG 无存量升级库面，派生 schema
-- migrate deploy 全覆盖（17_llm_calibration 同名迁移成对）。
CREATE TABLE "llmCalibration" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "familyKey" TEXT NOT NULL,
    "providerType" TEXT NOT NULL,
    "modelName" TEXT NOT NULL,
    "samples" INTEGER NOT NULL,
    "ratio" REAL NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- 族键唯一索引（prisma @unique 默认名 <table>_<列>_key）：每族恰一行，
-- 即写 upsert 幂等；唯一索引名与 desktop v7 脚本/ensure DDL 同名
--（llmCalibration_familyKey_key）
CREATE UNIQUE INDEX "llmCalibration_familyKey_key" ON "llmCalibration"("familyKey");
