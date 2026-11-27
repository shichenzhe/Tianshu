-- /electron/infrastructure/script/v4/upgrade-table.sql
-- v4 增量（uitest 三期视觉回归+凭据 vault spec 2026-11-27 §3.2/§4.1）：
-- 凭据 vault 建表 + 视觉回归两列。v1 为发布前全量快照不再回写；建表
-- IF NOT EXISTS 幂等；ALTER ADD COLUMN 无 IF NOT EXISTS（SQLite 无此
-- 语法），靠 db_version 一次性执行保证幂等；新装库（v1 建全量后逐版到
-- v4）与旧库升级同走本脚本。v2 已建两表（testCase/testStepResult）的
-- 新列走本处 ALTER——v2 建表不回写（老库已执行 v2，重复列会炸）

--/p 新建凭据 vault 表（三期 §4.1 R32）：登录态集中加密管理，用例经
--/p testCase.credentialId 引用（读侧 ?? storageStateRelPath 回落 R33）。
--/p sealedBlob 经 security 域 sealSecret enc:v1 信封——safeStorage 不可
--/p 用沿用明文兜底（面板「未加密」徽标按前缀判定）；面板只显字节数
--/p 不回显内容（R35）；lastUsedAt 重放读侧命中时更新
CREATE TABLE IF NOT EXISTS credentialRecord (
    id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
    userId INTEGER NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'storageState',
    sealedBlob TEXT NOT NULL,
    createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updatedAt DATETIME NOT NULL,
    lastUsedAt DATETIME NULL
);

--/p 凭据列表按用户过滤
--/ignore
CREATE INDEX IF NOT EXISTS credentialRecord_userId_index ON credentialRecord (userId);

--/p 用例凭据引用列（三期 §4.1 R33）：读侧 credentialId 优先、回落
--/p storageStateRelPath（存量用例零迁移可用）；写侧单轨 vault，relPath
--/p 只读不写；引用未空时删除凭据被拦截（R35）
ALTER TABLE testCase ADD COLUMN credentialId INTEGER NULL;

--/p 步骤 diff 图相对路径列（三期 §3.3 R27）：pixelmatch diff 图落
--/p uitest/runs/<runId>/step-<n>-diff.png 相对数据根，视觉失败步落库，
--/p RunDetail 三图并排消费（步行持久化面透传，无 diff 图步 NULL）
ALTER TABLE testStepResult ADD COLUMN diffImageRelPath TEXT NULL;
