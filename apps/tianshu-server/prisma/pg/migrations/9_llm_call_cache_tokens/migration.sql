-- llmCallEvent 缓存计量两列（B4 批 Task 5，prompt caching 计量）：PG 方言
-- 变体（主 schema 单源派生；SQLite 端 9_llm_call_cache_tokens 同语义——
-- 列名/nullable 两端一致）。
ALTER TABLE "llmCallEvent" ADD COLUMN "cacheReadTokens" INTEGER;
ALTER TABLE "llmCallEvent" ADD COLUMN "cacheCreationTokens" INTEGER;
