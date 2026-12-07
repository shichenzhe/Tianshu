-- EN1 工程版批 1 Task 12a（spec 2026-12-07）：中心用例两表 +configJson
-- 执行配置列（vars/datasets/netMocks/viewport/locale/timezone/stopOnFailure/
-- retryCount/harReplay——@tianshu-core parseCaseConfig 单源，与桌面
-- testCase.configJson 同构；null=全缺省，旧客户端发布不带字段静默等价）。
-- CentralTestCaseVersion 快照列同加（R66 全量快照含配置）——缺列则回滚
-- 丢配置（vars 类执行配置静默回落全缺省）；credentialId 类当前行属性不
-- 入快照的语义不变。PG 端 18_uitest_config_json 同语义（TEXT 方言一致）。
-- AlterTable
ALTER TABLE "CentralTestCase" ADD COLUMN "configJson" TEXT;

-- AlterTable
ALTER TABLE "CentralTestCaseVersion" ADD COLUMN "configJson" TEXT;
