# docs 目录导读

本目录是天枢的文档树。新人从 [`onboarding.md`](onboarding.md) 进入（从 clone 到改出第一个 bug 的最短路径）。

## 一级清单

| 位置 | 定位 |
|---|---|
| [`onboarding.md`](onboarding.md) | **新人第一站**：环境/代码地图/一条消息的旅程/改东西模板路径/验证矩阵/常见坑 |
| [`guide.md`](guide.md) | 桌面端「添加业务域七步」开发教程 + AI 模块 P1-P3 演进史 |
| [`user-manual.md`](user-manual.md) | 面向零基础**使用者**的 22 章用户手册（非开发文档） |
| [`update-log.md`](update-log.md) | 发版 changelog（**构建时复制进 dist-electron，勿改名勿移动**） |
| [`update-server.md`](update-server.md) | 自托管更新源（GitHub Releases）运维说明 |
| [`architecture/`](architecture/) | 术语总表 glossary（一词多义收口）· 复杂度预算台账（欠账与冻结规则）· 架构决策记录 |
| [`design/`](design/README.md) | 13 篇模块技术方案（2026-11-05 基线快照）+ README 索引 + improvement-log |
| [`superpowers/`](superpowers/) | specs（156 篇设计/执行文档）+ plans（132 篇实施计划）——**代号解码入口在 [specs/README.md](superpowers/specs/README.md)** |
| [`demo-app/`](demo-app/README.md) | 可导入的工作流演示资产 |
| [`images/`](images/) | README 截图 |
| [`archive/`](archive/) | 已归档历史文档（落地 PRD/过期初稿/已整改审计快照，各带归档说明） |

## 身份注明

- 根部的 `公众号系列-*`、`公众号文章-*`、`公众号素材-*` 等 **untracked 文件是创作素材，不是工程文档**，不入本索引、不参与维护约定。
- `CLAUDE.md`（仓库根）是 AI 协作纪律文档（面向 Claude Code 等 AI 助手），人类开发者读 [`onboarding.md`](onboarding.md) 即可；两者重叠处以代码实况为权威。

## 维护约定

- 新增顶层文档：本表加一行。
- 术语/代号发现新混淆：随手增补 glossary / specs README——它们是新人唯一的查词入口。
