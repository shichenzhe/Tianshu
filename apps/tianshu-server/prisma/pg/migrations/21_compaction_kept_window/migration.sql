-- 会话压缩加固批 2（设计 2026-12-30-session-compaction-hardening §6 CH11）：session
-- 加保留窗口两列——压缩把旧对话摘要成一段 summary 之后，最近几轮的原文仍然
-- 回到模型历史，范围 (compactedKeptFromId, compactedKeptToId]，与压缩点之后的
-- (compactedUpToId, ∞) 取并集。两列全可空、无默认、不回填存量会话：两列任一
-- 为空 = 旧行为（模型历史只取压缩点之后）。桌面 v24 同形态；SQLite 端
-- 21_compaction_kept_window 目录同名、语句逐字一致（本迁移没有方言差）。
ALTER TABLE "session" ADD COLUMN "compactedKeptFromId" INTEGER;
ALTER TABLE "session" ADD COLUMN "compactedKeptToId" INTEGER;
