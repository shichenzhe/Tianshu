/** 子进程 env 装配（SP5 网络安全门）：bash 工具与 hook 命令执行器共用——
 *  网络安全门装且本地代理启动时注入 proxy 指向，缺省继承（返回 undefined） */
import { getNetworkGate } from "../../security/network-gate";

export function buildChildEnv(): NodeJS.ProcessEnv | undefined {
  const proxyEnv = getNetworkGate()?.childProxyEnv();
  return proxyEnv ? { ...process.env, ...proxyEnv } : undefined;
}
