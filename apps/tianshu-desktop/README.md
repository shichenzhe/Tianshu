# Tianshu Desktop（桌面端）

天枢主战场：Electron + Prisma + TypeScript + React 的桌面应用，单 UI 可切换本地/远程主机（单 UI 多主机架构）。新人上手全流程见仓库根 [docs/onboarding.md](../../docs/onboarding.md)。

## 目录结构

```
electron/            主进程（后端）
  Application.ts     应用装配入口——各域 IPC 注册的调用点
  main.ts            Electron 主进程入口
  preload.ts         IPC 桥接（通道白名单校验）
  commons/           公共工具（Winston 日志、Prisma、ipc-channels 白名单、paths 数据根解析）
  infrastructure/    Prisma 客户端、迁移注册表 v1..v17、版本管理
  domains/           业务域后端（entity + repo 仓储模式，每域文件头有注释导读）
src-react/           渲染端（前端 React）
  routes/            React Router（Hash 模式，JWT 认证守卫）
  domains/<域>/       api/ + components/ + views/ + store/ 四件套
  components/        公共组件（基于 shadcn/ui）
  lib/ipc.ts         统一 IPC 出口（自动附登录 token，禁裸 window.ipcRenderer）
  i18n/locales/      zh-CN + en-US 双语
prisma/schema.prisma 数据模型（38 张表）
tests/               单元测试（Vitest）+ E2E 冒烟（tests/ai/console/ 下 e2e-*.ts）
scripts/             脚手架脚本（init 等）
.native-node/        node-ABI 原生副本（vitest 专用，postinstall 自动装配）
```

## 开发命令（仓库根执行，`-w` 等价于在本目录直跑）

```bash
npm run dev            # 开发调试
npm run test           # 单元测试
npm run lint / typecheck
npm run test:e2e:*     # E2E 系列（server/graph/bridge/ui/uitest/relayE2E）
```

## 双 ABI（重要）

主 `node_modules` 的 better-sqlite3 是 **Electron ABI**（dev/打包用）；`.native-node/` 是 **node-ABI 副本**（vitest 用）。**永远不要手动 `npm rebuild better-sqlite3` 切换**——两端互不覆盖，rebuild 反而毁掉另一端。坏了跑仓库根 `npm run setup:native`（三件套验齐修好，分级报告）。

## 打包注意

- 单实例模式（生产只允许一个窗口）；硬件加速已禁用
- 构建时自动复制 `script` 与 `docs/update-log.md` 到 `dist-electron`（Prisma 客户端随主进程打包内联）
- `apps/tianshu-server` **不内嵌**于安装包（独立部署）；本地无头端仅 dev 态可达，打包态前置拒绝
- 数据根 `~/.tianshu`（生产 `app/`、开发 `dev/` 分组；`TIANSHU_DATA_ROOT` 环境变量可覆盖）
