// apps/tianshu-server/scripts/smoke-image-hook.cjs
// 镜像启动冒烟的预载钩子（scripts/smoke-image.mjs 经 node -r 预载；LS 批，
// 台账 P2-20 (b)）：把本机的 node_modules 伪装成 runner 镜像的——runner 段
// npm ci --omit=dev 只装 bundle 白名单在根锁里的依赖闭包，这里对等地只让放行
// 表（TIANSHU_SMOKE_ALLOW 指向的 JSON，{ roots, names }）里的外部包解析得到，
// 其余外部包的解析一律表现为「未安装」（MODULE_NOT_FOUND），与容器里缺包的
// 结局一致。TIANSHU_SMOKE_BLOCK（可缺省）是逗号分隔的额外拦截清单：列在里面
// 的包即使在放行表里也拦，用来演示「镜像里缺某个包」的启动结局。
// Node 内建、相对 / 绝对路径与 # 开头的子路径导入不受影响。
// 用法：TIANSHU_SMOKE_ALLOW=<allow.json> node -r scripts/smoke-image-hook.cjs <入口.js>
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');

const USAGE =
  '用法：TIANSHU_SMOKE_ALLOW=<allow.json> node -r scripts/smoke-image-hook.cjs <入口.js>（通常经 npm run smoke:image 间接调用）';

/** 放行表：{ roots: string[]; names: string[] }——判定只用 names（闭包全集） */
function loadAllowNames(file) {
  try {
    const { names } = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(names)) throw new Error('放行表没有 names 数组');
    return new Set(names);
  } catch (error) {
    console.error(
      `[smoke-image-hook] 放行表读不了：${file}（${error.message}）`,
    );
    process.exit(2);
  }
}

const allowFile = process.env.TIANSHU_SMOKE_ALLOW;
if (!allowFile) {
  console.error(`[smoke-image-hook] 缺少 TIANSHU_SMOKE_ALLOW。${USAGE}`);
  process.exit(2);
}
const ALLOWED = loadAllowNames(allowFile);
const BLOCKED = new Set(
  (process.env.TIANSHU_SMOKE_BLOCK ?? '').split(',').filter(Boolean),
);

/** 说明符 → 包名（@scope/name/sub → @scope/name；pkg/sub → pkg） */
const packageNameOf = (request) =>
  request.startsWith('@')
    ? request.split('/').slice(0, 2).join('/')
    : request.split('/')[0];

/** 外部包 = 不是 Node 内建、不是相对 / 绝对路径、不是 # 子路径导入 */
function isExternal(request) {
  return (
    !request.startsWith('.') &&
    !request.startsWith('#') &&
    !path.isAbsolute(request) &&
    !Module.isBuiltin(request)
  );
}

const original = Module._resolveFilename;
const blockedNames = new Set();
Module._resolveFilename = function smokeImageResolve(request, ...rest) {
  if (isExternal(request)) {
    const name = packageNameOf(request);
    if (BLOCKED.has(name) || !ALLOWED.has(name)) {
      blockedNames.add(name);
      const err = new Error(`Cannot find module '${request}'`);
      err.code = 'MODULE_NOT_FOUND';
      throw err;
    }
  }
  return original.call(this, request, ...rest);
};

process.on('exit', () => {
  const names = [...blockedNames].sort().join(', ');
  console.log(`[smoke-image-hook] 拦掉的外部包：${names || '无'}`);
});
