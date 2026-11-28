-- llmCallEvent 缓存计量两列（B4 批 Task 5，prompt caching 计量）：usage 块
-- cacheReadTokens/cacheCreationTokens 落列（monitor 命中率聚合口径
-- cacheRead/(input+cacheRead+cacheCreation)）。SQLite 存量升级库由桌面侧
-- ensureMonitorTables 启动幂等补建同款语义（无桌面 ensure 面——server 迁移
-- 成对即本文件）；nullable：旧块/非缓存族无计量面记 NULL。
ALTER TABLE "llmCallEvent" ADD COLUMN "cacheReadTokens" INTEGER;
ALTER TABLE "llmCallEvent" ADD COLUMN "cacheCreationTokens" INTEGER;
