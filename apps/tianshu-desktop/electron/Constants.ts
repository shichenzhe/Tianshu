export class Constants {
  // 日志保留天数
  static readonly LOG_KEEP_DAYS: string = "7d";
  static readonly LOG_MAX_SIZE: string = "20m";
  // 更新流量域（GitHub Releases：清单 API + 下载 + 302 资产 CDN——
  // 实测 2026-11-24 资产重定向至 release-assets.githubusercontent.com，
  // objects 域保留作 electron-updater 版本差异余量），网络安全门豁免域
  // 用；仓库转私有则更新不可用
  static readonly UPGRADE_HOSTS: string[] = [
    "api.github.com",
    "github.com",
    "release-assets.githubusercontent.com",
    "objects.githubusercontent.com",
  ];
  // Playwright CDN 下载域（uitest T9）：chromium 首启下载走
  // cdn.playwright.dev 的 CFT 构建路径（binary-resolver CDN_BASE），
  // 307 重定向落点 storage.googleapis.com/chrome-for-testing-public
  // 同入豁免（门禁逐 hop 判定，落点不在豁免域则窄配置下被拦），
  // 网络安全门豁免域用（UPGRADE_HOSTS 先例）
  static readonly PLAYWRIGHT_CDN_HOSTS: string[] = [
    "cdn.playwright.dev",
    "storage.googleapis.com",
  ];
  // SkillHub 市场 API Key（env 覆盖优先；默认占位符 = 不发送，真实值由 npm run init 写入）
  static readonly SKILLHUB_API_KEY: string =
    process.env.SKILLHUB_API_KEY ?? "skh-your-api-key";
  // 数据库版本（v1 为发布前全量建表脚本，已合并 v2–v14 全部变更；发布后
  // schema 变更再 +1 并在 script/ 下建 vN 目录）
  // v2 = uitest 三表（spec 2026-11-26 §3：testCase/testRun/testStepResult）
  // v3 = uitest 二期定时回归两列（spec 2026-11-27 §2：automationTask
  // uitestTargetJson + automationRun uitestResultJson，ALTER ADD COLUMN）
  // v4 = uitest 三期凭据 vault + 视觉回归（spec 2026-11-27 §3.2/§4.1：
  // credentialRecord 建表 + testCase.credentialId + testStepResult
  // diffImageRelPath 两 ALTER）
  // v5 = uitest 四期中心用例库（spec 2026-11-28 §2/§3：testCase.centralId
  // 缓存标记一 ALTER——非空=已发布/已拉取只读缓存）
  // v6 = uitest 四期四线团队凭据 vault（spec 2026-11-29 §3：credentialRecord
  // teamCredentialId 一 ALTER + 并发防重唯一索引（清重后 CREATE UNIQUE
  // INDEX）——非空=团队派生凭据行，拉取/同步对齐链按此查持有）
  // v7 = 校准 EMA 状态表（校准持久化批 Task 2，spec 2026-11-30 §3：
  // llmCalibration 建表——每模型族一行 EMA 状态，familyKey 唯一索引，
  // 重启回灌存续；建表全 IF NOT EXISTS 无 ALTER，ensureLlmCalibrationTable
  // 启动幂等补建同款 DDL 双轨）
  // AR-T2 S2（2026-12-05）：迁移注册表 v1..v17（v8+ 为原 ensure* 收编）；
  // 存量库 db_version=7 升级路径由 runner 从 v8 幂等补跑
  // v18 = uitest P2 清账批 P2-2（2026-12-06：testCase 中心缓存并发防重
  // 唯一索引 (userId, workspaceId, centralId)，建前清重——代码步骤
  // steps.ensureTestCaseCentralUniqueIndex，非 script/vN 目录）
  // v19 = uitest 工程版批 1 EN1（2026-12-07：testCase.configJson 用例级
  // 配置列——vars/datasets/netMocks/viewport/locale/timezone/
  // stopOnFailure/retryCount/harReplay/stepScreenshots（第十键，DR 批3 DR73
  // 加）序列化文本，null=全缺省；代码步骤
  // steps.ensureTestCaseConfigColumn 幂等补列）
  // v20 = uitest 桌面端界面重做 DR 批1（2026-12-19，spec §6 DR56/DR57：
  // testFolder 用例目录表 + testCaseVersion 版本历史表；testCase 加
  // folderId/priority/lastRunId/lastRunStatus 四个可空列与 version（NOT
  // NULL DEFAULT 1），testRun 加 failureCategory/datasetIndex/attempt 三个
  // 可空列；三类回填——最近结果两列、每个现有用例第 1 版、已有失败运行
  // 的归类；代码步骤 steps.ensureUitestDesktopUi 幂等建表/补列/回填）
  // v21 = 工作流列表第 3 批（2026-12-26，设计 2026-12-24-graph-list-run-drawer
  // §7 / §13：automationRun 的 inputJson / degraded、graphDefinition 的
  // runPresetsJson 三列 + 两条只扫索引的索引 + 降级标记回填；代码步骤
  // steps.ensureRunInputMemory 幂等补列/建索引/回填）
  // v22 = 工作流版本历史批（2026-12-27，设计 2026-12-24-graph-version-history §5.1：
  // graphDefinitionVersion 版本历史表 + 唯一索引 (graphId, version) + 索引 (userId,
  // graphId)；只建表与索引、不回填——升级前已有的图在下一次保存时才记第 1 版；代码
  // 步骤 steps.ensureGraphVersionHistory 幂等建表/建索引）
  // v23 = 工作流团队共享批（2026-12-28，设计 2026-12-28-graph-team-library §7.1：
  // graphDefinition 的 centralId / centralVersion / lastSyncedLocalVersion 三个镜像列 +
  // 唯一索引 (userId, centralId) 防并发双拉；只加列与索引、不回填——存量图三列为
  // NULL 即纯本地；代码步骤 steps.ensureGraphTeamLibrary 幂等补列/建索引）
  // v24 = uitest AI 判定批（2026-12-31，设计 2026-12-31-uitest-llm-judgment AJ7：
  // testStepResult 复核结论两列 + testRun 诊断文本一列，只加列不回填）
  // v25 = 会话压缩加固批 2（2026-12-31，设计 2026-12-30-session-compaction-hardening
  // §6 CH11：session 的 compactedKeptFromId / compactedKeptToId 两个保留窗口列——
  // 压缩后仍回到模型历史的最近几轮原文，范围 (from, to]；只加列、不回填——存量
  // 会话两列为 NULL 即旧行为（模型历史只取压缩点之后）；代码步骤
  // steps.ensureCompactionKeptWindow 幂等补列。开发期原编号 v24，与同日合入的
  // uitest AI 判定批撞号后顺移为 v25——这一步连同 v24 的补列一起重跑，见 registry.ts）
  static readonly DATABASE_VERSION: number = 25;
}
