# 桌面端自动更新源切换为 GitHub Releases —— 设计

日期：2026-11-24
状态：待批准

## 意图

桌面端自动更新当前处于禁用状态（`publish.url` 与 `UPGRADE_URL` 均为空，generic provider 形同虚设）。远程仓库 `github.com/shichenzhe/Tianshu` 为公开仓库（匿名 GitHub API 返回 200 已验证），electron-updater 的 GitHub provider 拉公开仓库 Release 无需任何 token；且发版流水线（`.github/workflows/release.yml`，tag `v*` 触发）已把安装包与 `latest*.yml` 附到 GitHub Release——客户端指过去即可启用自动更新。

## 目标 / 非目标 / 反目标

- **目标**：打包态客户端经 GitHub Releases 检查、下载、安装更新；开发态跳过更新检查。
- **非目标**：不动 CI 发版流程（仍 `--publish never` + softprops attach）；不做私有仓库 token 方案；不清理 `init.mjs` 占位符机制。
- **反目标**：不引入 owner/repo 双配置源（这正是要收掉的模板遗留）。

## 约束

- 仓库公开是前提（免 token）；若将来转私有，此方案失效，需另行设计。
- electron-updater 按 tag `v{version}` 匹配 Release，`latest.yml` 资产名须与安装包一致——CI 附的就是同一次构建产物，天然一致。
- 旧版已装用户（generic 空 url，更新禁用）不受本次改动影响。
- IPC 事件名（`update-not-available` / `update-available` / `update-downloaded` / `update-error`）不变，渲染端零改动。

## 方案取舍

- **方案 A（选定）：真源放 `electron-builder.json5`**。`publish` 写真实 owner/repo，打包时自动进 `app-update.yml`，electron-updater 原生读取；`init-updater.ts` 删掉 `setFeedURL` 覆盖逻辑；删掉名存实亡的 `UPGRADE_URL`。单一配置源，代码变简。代价：开发态不再支持 `dev-app-update.yml` 调测更新（仓库中本就没有该文件，无实际损失；真需要时再加回）。
- **方案 B（弃）：真源放 `Constants.ts`**。新增 `UPGRADE_GITHUB_OWNER/REPO` 常量保留"留空禁用"语义，改动面最小，但 `publish` 配置形同虚设，留下双源困惑。

## 改动点

> 实现期发现（2026-11-24）：`Constants.UPGRADE_URL` 除 init-updater 外，还被网络安全门引用——
> `Application.ts:353` 将其传入 `buildExemptDomains` 作为沙箱豁免域。切换 GitHub 后更新流量指向
> `api.github.com` / `github.com` / `objects.githubusercontent.com` 三域，豁免域随之改为常量列表。
> 已并入下述改动点。

1. `apps/tianshu-desktop/electron-builder.json5`：`publish` 改为 `{ provider: "github", owner: "shichenzhe", repo: "Tianshu" }`，注释同步更新。
2. `apps/tianshu-desktop/electron/init-updater.ts`：
   - 删 `isUpdaterDisabled`、`setFeedURL`、`forceDevUpdateConfig` 分支；
   - 开发态（`!app.isPackaged`）直接回发 `update-not-available` 并跳过初始化（保留"检查更新菜单始终有响应"的行为，dev 态下 IPC `check-for-updates` 仍注册、仍回发）；
   - 其余事件回发、下载进度、`install-update` IPC 不变。
3. `apps/tianshu-desktop/electron/Constants.ts`：删 `UPGRADE_URL`，新增 `UPGRADE_HOSTS: string[] = ["api.github.com", "github.com", "objects.githubusercontent.com"]`（网络安全门豁免域）。
4. `apps/tianshu-desktop/electron/Application.ts:353`：`buildExemptDomains(providerDomains, Constants.UPGRADE_URL)` → `buildExemptDomains(providerDomains, Constants.UPGRADE_HOSTS)`；`electron/domains/security/domain-policy.ts` 的 `buildExemptDomains` 第二参数改为 `string[]`（内部展开拼接，裸主机名走既有 `normalizeDomain` 兜底分支）；`tests/security/domain-policy.test.ts` 对应改数组传参。
5. `docs/update-server.md`：更新为 GitHub Releases 用法说明（generic 反代用法降级为附注）。

## 测试

- `tests/electron/init-updater.test.ts`（新增）：dev 态回发 `update-not-available` 且不触碰 autoUpdater；packaged 态调用 `checkForUpdates` 并注册事件回发。
- `tests/security/domain-policy.test.ts`：`buildExemptDomains` 数组签名下的既有断言迁移 + 主机名列表归一化断言。

## 留给实现者

- 验证：`npm run typecheck` + 桌面端既有单测；本地 `npm run build` 打包确认 electron-builder 对 github publish 配置在 `--publish never` 下不索要 GH_TOKEN、`app-update.yml` 生成内容正确（provider/owner/repo）。
- 若本地打包无安装包产出验证条件不足，至少验证 `app-update.yml` 内容与 typecheck。
