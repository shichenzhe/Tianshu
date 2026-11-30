-- llmCalibration 校准 EMA 状态表（校准持久化批 Task 3，spec 2026-11-30）：
-- PG 方言变体（主 schema 单源派生；SQLite 端 17_llm_calibration 同语义——
-- 列名/nullable 两端一致；唯一索引名两端一致；ratio Float→DOUBLE PRECISION
-- prisma 派生惯例）。行 = EMA 状态而非样本流水（无存量迁移面：内存态重启
-- 即丢，持久化首启表空自然从头积累）。PG 无存量升级库面——派生 schema
-- migrate deploy 每次启动幂等全覆盖，本迁移即建表唯一路径。
CREATE TABLE "llmCalibration" (
    "id" SERIAL NOT NULL,
    "familyKey" TEXT NOT NULL,
    "providerType" TEXT NOT NULL,
    "modelName" TEXT NOT NULL,
    "samples" INTEGER NOT NULL,
    "ratio" DOUBLE PRECISION NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "llmCalibration_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "llmCalibration_familyKey_key" ON "llmCalibration"("familyKey");
