#!/usr/bin/env node
/**
 * 生成物拷贝（nest build 后置步）：src/generated（prisma 双 client：prisma +
 * prisma-pg）与 src/relay-admin/generated（relay-admin 独立库 client）→ dist
 * 对应位——原 nest-cli.json assets 目录拷贝面等价替身。
 *
 * 为什么不走 nest-cli assets：@nestjs/cli 11.0.24 硬钉 glob@13.0.6，其
 * assets 管理器（copy-path-resolve 的 depth 判据）按绝对路径假设实现，而
 * glob 13 对含 magic 的目录双 glob 返回 **cwd 相对路径**（statSync 靠 cwd
 * 蒙混过关，copyPathResolve 深度校验即炸）——目录型 assets 在
 * `nest build` 稳定触发「Path outside of project folder is not allowed」
 * （文件型 config.yml 非 magic 模式返回绝对路径不受影响，故保留）。
 * hoisting 布局决定本机是否踩中（server-local glob 缺席时解析落根 7.2.3
 * 侥幸可过），lockfile 钉死 13 后 fresh clone 必踩——此为仓库级 build 缺陷，
 * 非本机环境问题。
 *
 * fs.cpSync 直拷零 glob 依赖，不受 CLI/glob 版本演化影响；deleteOutDir 已
 * 清 dist，此处整目录 rm + 拷贝保证幂等新鲜（陈旧 client 不残留）。源目录
 * 缺席（fresh clone 未跑 prisma:generate）跳过并提示——与原 assets 行为
 * 一致（源缺席本就拷不到东西），运行时缺 client 的报错面照旧。
 */
import { cpSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');

const pairs = [
  { src: join(rootDir, 'src', 'generated'), dest: join(rootDir, 'dist', 'src', 'generated') },
  {
    src: join(rootDir, 'src', 'relay-admin', 'generated'),
    dest: join(rootDir, 'dist', 'src', 'relay-admin', 'generated'),
  },
];

for (const { src, dest } of pairs) {
  if (!existsSync(src)) {
    console.warn(
      `[copy-generated] 跳过（源不存在，先跑 prisma:generate*）：${src}`,
    );
    continue;
  }
  rmSync(dest, { recursive: true, force: true });
  cpSync(src, dest, { recursive: true });
  console.log(`[copy-generated] ${src} → ${dest}`);
}
