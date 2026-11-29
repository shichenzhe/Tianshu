-- /electron/infrastructure/script/v6/upgrade-table.sql
-- v6 增量（uitest 四期四线团队凭据 vault spec 2026-11-29 §3）：团队凭据
-- 引用一列 + 并发防重唯一索引（评审 F-2）。沿 v3–v5 形态：v1 为发布前
-- 全量快照不再回写；ALTER ADD COLUMN 无 IF NOT EXISTS（SQLite 无此语法），
-- 靠 db_version 一次性执行保证幂等；新装库（v1 建全量后逐版到 v6）与旧库
-- 升级同走本脚本。

--/p 团队凭据引用列（四期四线 R83）：非空=团队派生凭据行——拉取/同步
--/p 对齐链按 teamCredentialId 查本地持有（未持有→vaultGet 重密封新建；
--/p 已持有且中心 version 变化→就地刷新 id 不变照 R41；已最新→零
--/p vaultGet）；本地私有凭据行恒 NULL。对齐版本对照值不落库（即时比对
--/p ——编排进程内存记账，避免额外加列）
ALTER TABLE credentialRecord ADD COLUMN teamCredentialId TEXT NULL;

--/p 防重清场（评审 F-2）：并发双 pull 竞态若已产生重复团队派生行，先清
--/p 重（每组 userId+teamCredentialId 保留最小 id）再落唯一索引——NULL
--/p 行（本地私有凭据）不参与清重，SQLite 唯一索引对 NULL 不冲突
DELETE FROM credentialRecord
    WHERE teamCredentialId IS NOT NULL
      AND id NOT IN (
        SELECT MIN(id) FROM credentialRecord
        WHERE teamCredentialId IS NOT NULL
        GROUP BY userId, teamCredentialId
    );

--/p 唯一索引（评审 F-2）：名称按 prisma @@unique 默认约定 <table>_<列> _key
--/p （schema ↔ v6 漂移守卫按此名钉住）——并发双 upsert 唯一冲突由 repo
--/p P2002 捕获转重查就地刷新（恰一行）
CREATE UNIQUE INDEX IF NOT EXISTS credentialRecord_userId_teamCredentialId_key ON credentialRecord (userId, teamCredentialId);
