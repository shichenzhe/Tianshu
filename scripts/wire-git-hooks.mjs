#!/usr/bin/env node
/**
 * AR-T1（spec 2026-12-05-audit-remediation §1）：登记 .githooks 为本仓
 * git hooks 目录（git config core.hooksPath）。幂等——postinstall 每次
 * 重跑仅重写同值。副作用（spec Ruling 3）：启用后 .git/hooks 下的个人
 * 钩子被绕过，需要者迁入 .githooks/。非 git 环境（如解包分发）静默跳过。
 */
import { execFileSync } from "node:child_process";

try {
  execFileSync("git", ["config", "core.hooksPath", ".githooks"], {
    stdio: "pipe",
  });
  console.log(
    "[wire-git-hooks] core.hooksPath=.githooks 已登记（post-merge 自动刷新共享包 dist）",
  );
} catch (error) {
  console.warn(
    `[wire-git-hooks] git config 失败（非 git 环境？跳过）：${error.message}`,
  );
}
