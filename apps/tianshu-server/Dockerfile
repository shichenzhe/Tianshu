# apps/tianshu-server/Dockerfile
# monorepo 根 context 构建（docker build -f apps/tianshu-server/Dockerfile .）：
# builder 全量 npm ci（lock 钉死，不省 dev）→ prisma generate（先于 build，TS 类型依赖）
# → 三包 build → 组装 vendor 内嵌 bundle（@tianshu/* → file:./vendors/*）。
# 六坑处置见 docs/superpowers/specs/2026-10-31-server-docker-deploy-design.md
# （坑 1「apk 工具链编过 node-pty」已随 --ignore-scripts 免编译整行移除，
# 见下 npm ci 注释；其余各坑处置不变）；坑 8（2026-11-29 uitest 四期三线
# runner 基座换 Playwright 官方镜像 + 数据根上卷）见同文档「坑 8」节
FROM node:20.19.5-alpine3.22 AS builder
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/tianshu-protocol/package.json packages/tianshu-protocol/
COPY packages/tianshu-core/package.json packages/tianshu-core/
COPY apps/tianshu-server/package.json apps/tianshu-server/
# builder 的工作区集 = 根 + 两共享包 + server（无 desktop：.dockerignore 排除）
# ——服务端源码 import 到的包（含只为类型而装的驱动，以及不自带类型的包的
# @types/*）必须由 apps/tianshu-server/package.json 自己声明，靠桌面依赖提升
# 的包这里装不到：缺包 nest build 报 TS2307，缺 @types 则在 noImplicitAny:false
# 下静默 any、不做检查（LD 批，台账 P2-2；守护测试 test/declared-imports.spec.ts）
# 镜像内 npm 10 无 allowScripts 门禁（那系宿主 npm 11 机制），脚本本会全跑；
# `npm ci --ignore-scripts` 连根 package.json postinstall 的
# `electron-builder install-app-deps` 一并免掉——否则 better-sqlite3 会按
# Electron 44 头文件源码重编（g++ 编不过 v8config.h）。本 builder 只需
# tsc + 声明文件 + prisma generate（显式 RUN 非 lifecycle；engine 是按需
# 下载的预编译二进制，非源码编译），node-pty/better-sqlite3 等原生重编
# 全不需要——apk python3/make/g++ 工具链行据此移除（原坑 1 处置由免脚本
# 取代）；bcrypt 等运行时原生依赖由 runner 层 npm ci（脚本照跑）装。
# ELECTRON_SKIP_BINARY_DOWNLOAD=1 保留作双保险：万一后人去掉
# --ignore-scripts，electron 二进制下载仍被显式跳过
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
# npmmirror 仅用于 lock 钉死的 ci（不做 semver 解析，无版本集差异风险）
RUN npm config set registry https://registry.npmmirror.com/ && npm ci --ignore-scripts
COPY packages packages
COPY apps/tianshu-server apps/tianshu-server
# prisma client 生成必须先于 nest build（DTO 引用生成枚举类型）。
# 双引擎（spec 2026-10-31）双 generate：SQLite 本尊（node_modules/.prisma）+
# 派生 PG 变体——derive 单源派生 schema → 独立 output src/generated/prisma-pg
# （PrismaService Proxy 门面运行时按 scheme require，postgres 态消费）。
# 派生与生成同在镜像内跑。注意 prisma 自定义 output 不清场：context 若随行
# 宿主（darwin/win）生成物，其平台 engine 二进制会残留混入镜像——先 rm 再
# 生成，产物 engine 仅 builder 平台（linux-musl，与 runner 同源）；root
# .dockerignore 另将 src/generated 挡在 context 外（双保险）
# relay-admin 独立库 client 同理必须生成（nest build 全量编译 src/，ra 的
# prisma.service 顶层 import 该产物；runner 镜像不跑 ra 入口，纯过 tsc 类型）
# ——rm 清宿主副本逻辑与 PG 对称，.dockerignore 已挡 context 双保险
RUN cd apps/tianshu-server && npx prisma generate \
 && npm run prisma:pg:derive && rm -rf src/generated \
 && npx prisma generate --schema prisma/pg/schema.prisma \
 && rm -rf src/relay-admin/generated \
 && npx prisma generate --schema prisma/relay-admin/schema.prisma
# 先清宿主随 context 带入的两包 dist（防陈旧产物顶替/误过产物闸）；
# tianshu-core 的 tsc 因 @langchain peer 存在 6 项既有类型报错而 exit 2
# ——host 侧同判（exit code 不作判据，Dockerfile.relay 已验证模式）：
# 构建允许失败但必须实际产出 dist/index.js，真失败（零产出）由产物存在
# 性闸住；server nest build 仍取全量 exit 0（消费 core dist 声明，不受
# 其源码类型报错波及）
RUN rm -rf packages/tianshu-core/dist packages/tianshu-protocol/dist \
 && npm --prefix packages/tianshu-protocol run build \
 && { npm --prefix packages/tianshu-core run build; [ -f packages/tianshu-core/dist/index.js ]; } \
 && npm run build -w apps/tianshu-server \
 && cd apps/tianshu-server && node scripts/build-bundle.mjs
# 组装 bundle 化镜像（2026-11-09 瘦身批）：业务代码全部打进单文件
# dist/src/main.js（tsc→esbuild 两段式，装饰器 metadata 由 tsc 保真，
# 见 scripts/build-bundle.mjs），node_modules 只剩 external 白名单——
# prisma（CLI migrate deploy，db-url.ts 钉 node_modules/prisma/build/
# index.js 路径）+ @prisma/client（engine 二进制不可包）+ pg（检索库
# 动态 import）+ bcrypt（原生 .node 不可包）+ playwright-core（按安装目录
# 找文件，打进 bundle 后镜像启动即崩——2027-01-02 LD 批）。@tianshu/* vendors
# 与 LangChain/openai/date-fns 等全树已进 bundle，不再安装/不再随行。
#
# 运行时资源锚点（bundle 后 __dirname 坍缩为 dist/src 单点）：
# - config.yml：configuration.ts join(__dirname,'../../../') = /config/
#   （dist/src 三级上=容器根——实测 2026-11-10；经 /bundle-cfg 中转由
#   runner 层 COPY 到 /config）
# - generated/prisma-pg：PrismaService require('../../generated/prisma-pg')
#   → /app/generated/（JS 产物可包但 engine 路径基于 __dirname 解析，
#   external 整目录随行；产物自含 runtime/ 与 engine 二进制+schema）
# - prisma 迁移树：runner 首启 `migrate deploy`——SQLite 用 prisma/
#   migrations、PG 用 prisma/pg/migrations（db-url.ts 契约同源），整树
#   cp 随行（原机制不变）；dev 库 local.db 已被 root .dockerignore 的
#   **/local.db* 挡在 context 外，不会混入镜像
RUN mkdir -p /bundle/dist/src /bundle/config /bundle/generated /bundle/prisma /bundle-cfg \
 && cp apps/tianshu-server/dist/src/main.js apps/tianshu-server/dist/src/main.js.map /bundle/dist/src/ \
 && cp apps/tianshu-server/dist/config/config.yml /bundle-cfg/config.yml \
 && cp -r apps/tianshu-server/src/generated/prisma-pg /bundle/generated/prisma-pg \
 && cp -r apps/tianshu-server/prisma/. /bundle/prisma/ \
 && node -e "const fs=require('fs');const ver=f=>{try{return JSON.parse(fs.readFileSync(f,'utf8')).version}catch(e){}};const local='apps/tianshu-server/node_modules/',root='node_modules/';const dep=k=>ver(local+k+'/package.json')||ver(root+k+'/package.json');const p={name:'tianshu-server-bundle',version:'0.1.0',private:true,dependencies:{prisma:dep('prisma'),'@prisma/client':dep('@prisma/client'),pg:dep('pg'),bcrypt:dep('bcrypt'),'playwright-core':dep('playwright-core')}};for(const k of Object.keys(p.dependencies)){if(!p.dependencies[k]){console.error('白名单依赖缺版本:',k);process.exit(1);}}fs.writeFileSync('/bundle/package.json',JSON.stringify(p,null,2))"
# bundle lock：官方源生成（semver 解析需官方版本集；npmmirror 有同步缺口），
# 随 bundle 交付 → runner 换 npm ci 确定性安装，lock 留镜像可审计。
# --registry 必须显式钉官方源：上面 npm config set 写入的是全局配置，跨层粘滞
RUN cd /bundle && npm install --package-lock-only --omit=dev --no-audit --no-fund --registry=https://registry.npmjs.org/

# —— runner 基座（坑 8，2026-11-29 uitest 四期三线）——
# 从 node:20.19.5-alpine3.22 换 Playwright 官方 Debian 镜像：Alpine/musl
# 不在 Playwright 支持面（官方文档明示 musl 发行版不支持，firefox/webkit
# 均为 glibc 构建），uitest 需在容器内跑 chromium——官方基座自带全量
# 浏览器系统依赖与内置浏览器（/ms-playwright/）。tag 钉死规则：跟随根
# package-lock.json 的 playwright-core 解析值（双 workspace 均 ^1.56.0，
# npm 去重实际解析 1.65.1——若按依赖声明字面钉 v1.56.0-noble 反造
# core(1.65.1)↔browser(1.56) 版本偏斜，官方明示版本不匹配会找不到浏览器
# 可执行文件）。tag 升级时下方 UITEST_BROWSER_PATH 与 FROM 同步改。runner 里
# playwright-core 另有一路来源（2027-01-02 LD 批，台账 P2-2）：bundle 白名单经
# dep() 写进 /bundle/package.json、builder 段由 npm install --package-lock-only
# 解析——两路同出根锁、同解析到 1.65.1，dep() 自动跟随根锁；升 tag 时要同步改
# 的字面量只有 FROM 的 tag 与 UITEST_BROWSER_PATH 的 revision（三处一致由
# test/declared-imports.spec.ts 断言）。本机没有 docker 时用 `npm run
# smoke:image` 模拟镜像启动路径（CI 没有镜像构建步骤，台账 P2-20）
FROM mcr.microsoft.com/playwright:v1.65.1-noble AS runner
WORKDIR /app
ENV NODE_ENV=production
# uitest chromium 显式供给（browser-supply env 档直用——launch 显式失败
# 可诊断，不静默回落 CDN 下载）。路径 = 镜像内置浏览器根 /ms-playwright/
# 下 chromium-<revision>/chrome-linux64/chrome：revision 1255 取自
# playwright-core 1.65.1 browsers.json（与 FROM tag 同源）；chrome-linux64/
# 是 Chrome for Testing 构建的 linux 布局（1.65.1 EXECUTABLE_PATHS 实证，
# 旧 chrome-linux/ 布局已废）
ENV UITEST_BROWSER_PATH=/ms-playwright/chromium-1255/chrome-linux64/chrome
COPY --from=builder /bundle /app
# config.yml 落 /config（bundle 态 configuration.ts __dirname 三级上解析位）
COPY --from=builder /bundle-cfg /config
# npm 缓存定向 /tmp 并同层清除：npm ci 默认写 /root/.npm/_cacache，层内
# 不删即固化进镜像（实测 ~97MB 纯垃圾——du /app 对不上层大小即此因）。
# 注：libphonenumber-js（13MB）实测不可剔——class-validator 装饰器
# decorator/decorators.js 顶层全量 re-export（IsPhoneNumber 顶层 require），
# 剔除即 MODULE_NOT_FOUND 启动崩（2026-11-09 容器实测），非懒加载
RUN npm ci --omit=dev --no-audit --no-fund --cache /tmp/npm-cache \
 && rm -rf /tmp/npm-cache
# —— prisma client 平台重生成（坑 8 连带发现）——
# builder（alpine）生成的 client 内嵌 linux-musl 查询引擎二进制
# （prisma 6.19.3 library 引擎按生成平台落二进制），本段基座换 Debian
# noble（glibc）后 musl .so dlopen 直接失败、首个 DB 查询即崩。builder
# 段不动（约定），平台差在 runner 收口：按运行平台重生成两 client——
# main schema 缺省输出 node_modules/.prisma；PG 变体 output
# src/generated/prisma-pg，重生成后搬回运行时 require 锚 /app/generated/
# （PrismaService require('../../generated/prisma-pg')）。本 RUN 替代原
# builder .prisma COPY（坑 #5 产物——musl 引擎版已无用，整行移除）；
# engines 为构建期按需下载（与 builder generate 同机制，非源码编译）
RUN rm -rf node_modules/.prisma \
 && npx prisma generate \
 && npx prisma generate --schema prisma/pg/schema.prisma \
 && rm -rf generated/prisma-pg && mkdir -p generated \
 && cp -r src/generated/prisma-pg generated/prisma-pg \
 && rm -rf src
EXPOSE 3000
CMD ["node","dist/src/main.js"]
