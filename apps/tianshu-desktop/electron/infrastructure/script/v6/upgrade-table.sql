-- /electron/infrastructure/script/v6/upgrade-table.sql
-- v6 增量（uitest 四期四线团队凭据 vault spec 2026-11-29 §3）：团队凭据
-- 引用一列。沿 v3/v4/v5 形态：v1 为发布前全量快照不再回写；ALTER ADD
-- COLUMN 无 IF NOT EXISTS（SQLite 无此语法），靠 db_version 一次性执行
-- 保证幂等；新装库（v1 建全量后逐版到 v6）与旧库升级同走本脚本。

--/p 团队凭据引用列（四期四线 R83）：非空=团队派生凭据行——拉取/同步
--/p 对齐链按 teamCredentialId 查本地持有（未持有→vaultGet 重密封新建；
--/p 已持有且中心 version 变化→就地刷新 id 不变照 R41；已最新→零
--/p vaultGet）；本地私有凭据行恒 NULL。对齐版本对照值不落库（即时比对
--/p ——编排进程内存记账，避免额外加列）
ALTER TABLE credentialRecord ADD COLUMN teamCredentialId TEXT NULL;
