# hygiene 收尾批（Batch 14: Hygiene Sweep）设计（2026-12-01）

来源：批 13 final review 与各批遗留登记项打包清偿——全部一行~十行级，单 implementer 一轮完成。性质=小变更（short design）。

## Intent 与 Why

五个已登记小项分散在各批 final review 与基线表，都是历史批次的尾巴——打包一次清偿比逐批零敲更省 review 面，且 member-loop④ 是**确定性红**（每跑必红），清掉后 desktop 基线表缩一族。

## Goals（五项打包）

1. **member-loop④ 补锚**（审批消费批 d83c5e61 前置变更锚未同步——确定性红）：desktop `tests/ai/member-loop.test.ts:427-431` requestApproval 期望补第 4 参 `{toolName, argsDigest}` 形态（审批消费批 T2 落地形态——`{ toolName: "read", argsDigest: <sha256 截 16 hex> }`，读 d83c5e61 落地实况对齐精确值）
2. **chat-resume-degrade.spec 头注陈旧**（批 13 final review M-1）：server `test/core/chat-resume-degrade.spec.ts:9/:124` 两处「server 聊天装配不注 saver」——批 13 T1 已注 saver，头注/行注更新为本批后现状（测试本体零改动）
3. **ResumableTurnInfo 本地重复定义**（批 13 final review M-2）：desktop `src-react/domains/ai/api/chat.api.ts:45-49` 本地 interface → protocol re-export（`RestoredApprovalItem` 先例形态照抄——import type + re-export）
4. **checkpoint-store 对子登记**（批 13 final review M-5）：desktop `electron/domains/ai/orchestration/checkpoint-store.ts` ↔ server `src/core/graph/checkpoint-store.ts` 登记 drift manifest（`packages/tianshu-core/scripts/drift-manifest.json`）——**登记基线取当前实况数字**（两文件批 13 T1 后同构度好，容差按 manifest 既有惯例）；登记后跑 check:drift 验证 0 ALERT
5. **session-send.spec lint 1E**（批 13 T4 concern 预存）：server `src/modules/session/session-send.spec.ts:430` no-unnecessary-type-assertion——删多余断言（一行）

## Non-goals

- protocol-package 2 红+6 prettier（并行会话欠账——其收口后核销）
- server-face 恢复面双缺（触发条件=诉求，独立批）
- mobile 补拉时序令牌（下一 mobile 批顺带）
- server lint unsafe-* 508 立项/require-await 102/cacheTokensOf DRY（工程立项级独立处理）

## Constraints

- 全部照已登记实况处置，零新设计；测试本体零改动（除 member-loop④ 锚值补参）
- main 直进、git add 只加自己的文件、TDD 不适用（既有红锚修复非新功能）、中文 commit
- drift 登记 manifest 后必须 0 ALERT 验证；member-loop④ 补锚后该测试转绿验证
- 禁用 worktree/junction

## Approaches（已选）

- 打包单 implementer 一轮（选定——五项互不依赖，review 面一次过）vs 分两 task（无必要）
- ResumableTurnInfo 收编形态：protocol re-export（先例形态）vs 保留本地（不收编——M-2 明示悖离先例，收编）

## 验收

- member-loop④ 测试转绿（确定性红清零）；desktop 基线表缩一族（memory 基线表⑨退役注记）
- check:drift 0 ALERT（checkpoint-store 对子登记生效）；chat-resume-degrade.spec 单跑绿（注释改动零行为）
- desktop lint 改面零新增；typecheck 三端
