// E2E 冒烟专用预载：让 playwright-core 起的测试浏览器直连
// （`--proxy-server=direct://`），不随系统代理解析。
//
// 为什么需要：两条浏览器冒烟（npm run test:e2e:server / test:e2e:uitest）的
// 被测页只在 127.0.0.1，但浏览器缺省跟随系统代理——系统代理是一条 PAC 且
// PAC 取不回来时，Chromium 处理首个请求（含 loopback：隐式绕过要等代理解析
// 完成才生效）前要等 PAC 取回超时 30 秒，恰等于 uitest 的步骤预算，首步必红。
// 浏览器的启动参数是产品代码写死的（没有注入口），所以给 chromium.launch
// 追加直连参数。两条链的接法：
//   - test:e2e:uitest：冒烟进程入口 import 本文件——四个浏览器启动位（含
//     产品闭包 uitest-ipc.ts 的那个）全在同一进程、同一个 playwright-core 实例
//   - test:e2e:server：无头端子进程的 argv 加 --import <本文件>——浏览器在
//     子进程里起
//
// playwright-core 按进程 cwd 解析：与被测代码的解析起点同一棵 node_modules
// 树，补丁才落在同一个模块实例上（两条链的 cwd 都是被测端的应用目录）。
// 前提：被测代码经外部 require 加载 playwright-core（nest build 的 tsc 产物
// 满足；build:bundle 会把它内联，垫片对那种产物不生效）。
import { createRequire } from "node:module";
import path from "node:path";

let chromium;
try {
  ({ chromium } = createRequire(path.join(process.cwd(), "package.json"))(
    "playwright-core",
  ));
} catch (error) {
  throw new Error(
    `[browser-direct-proxy] 按 cwd（${process.cwd()}）解析 playwright-core 失败：${error.message}`,
    { cause: error },
  );
}
if (!chromium || typeof chromium.launch !== "function") {
  throw new Error(
    "[browser-direct-proxy] 解析到的 playwright-core 没有 chromium.launch",
  );
}
// 生效信号：打上补丁时向 stderr 写这一行——test:e2e:server 的冒烟在无头端握手
// 后查它（e2e-smoke.ts 的 BROWSER_DIRECT_PROXY_MARKER 与此同文），预载没跑到
// 或补丁没打上就当场红；test:e2e:uitest 的冒烟在同一进程里，直接查
// chromium.launch 上的标记（e2e-uitest-smoke.ts 的 assertBrowserDirectProxy）。
// 两个信号兜的是同一件事：前提被打破时补丁打在没人用的实例上，症状与没有
// 垫片一样（被测页首步 30 秒超时），在无代理的机器上则永远不红
const MARKER =
  "[browser-direct-proxy] chromium.launch += --proxy-server=direct://";

// 幂等：同一进程被预载两次时只打一次补丁
if (!chromium.launch.__browserDirectProxy) {
  const launch = chromium.launch.bind(chromium);
  const directLaunch = (options = {}) =>
    launch({
      ...options,
      args: [...(options.args ?? []), "--proxy-server=direct://"],
    });
  Object.defineProperty(directLaunch, "__browserDirectProxy", { value: true });
  chromium.launch = directLaunch;
  process.stderr.write(`${MARKER}\n`);
}
