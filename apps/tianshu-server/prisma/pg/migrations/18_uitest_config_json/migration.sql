-- EN1 工程版批 1 Task 12a（spec 2026-12-07）：中心用例两表 +configJson
-- 执行配置列——PG 方言变体（主 schema 单源派生；SQLite 端 18_uitest_config_json
-- 同语义——列名/nullable 两端一致，TEXT 方言一致）。null=全缺省（旧客户端
-- 发布不带字段静默等价）；CentralTestCaseVersion 快照列同加（R66 全量快照
-- 含配置）——缺列则回滚丢配置。PG 无存量升级库面：boot 自动 migrate deploy
-- 增量全覆盖。
-- AlterTable
ALTER TABLE "CentralTestCase" ADD COLUMN "configJson" TEXT;

-- AlterTable
ALTER TABLE "CentralTestCaseVersion" ADD COLUMN "configJson" TEXT;
