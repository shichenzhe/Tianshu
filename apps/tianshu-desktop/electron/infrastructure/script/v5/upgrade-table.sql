-- /electron/infrastructure/script/v5/upgrade-table.sql
-- v5 增量（uitest 四期中心用例库 spec 2026-11-28 §2/§3）：本地缓存行
-- 标记一列。沿 v3/v4 形态：v1 为发布前全量快照不再回写；ALTER ADD
-- COLUMN 无 IF NOT EXISTS（SQLite 无此语法），靠 db_version 一次性执行
-- 保证幂等；新装库（v1 建全量后逐版到 v5）与旧库升级同走本脚本。
-- v2 建表不回写（老库已执行 v2，重复列会炸）

--/p 本地中心库缓存标记列（四期 R61/R68）：非空=已发布/已拉取——本地
--/p 副本降只读缓存（R69 repo 层 updateCase/deleteCase 拦截，先于任何
--/p 写与基线清理）；detachCentral 置 null 恢复私有可编辑（R67 中心已删）
ALTER TABLE testCase ADD COLUMN centralId TEXT NULL;
