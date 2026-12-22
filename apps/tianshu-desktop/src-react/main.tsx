/**
 * React 应用入口
 */

import { StrictMode } from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DismissableToaster } from "@/components/ui/toast";

import router from "./routes";
import { initSkin } from "./stores/skin.store";
import { initFontScale } from "@/domains/app-settings/model/font-scale";
import { registerMainWindowNavigate } from "@/domains/ai/file-window/lib/main-window-navigate";
import { initUiDriveListener } from "@/domains/ai/server/lib/ui-drive-listener";
import { initHookEvents } from "@/domains/ai/hooks/lib/hook-events";
import { registerQueryInvalidation } from "@/lib/query-invalidate-events";
import { registerQueryCacheSession } from "@/lib/query-cache-session";
import { hostScopedQueryHash } from "@/domains/ai/host-routing/host-query";
import "./i18n";
import { initLocale } from "./i18n";
import "./styles/globals.css";

// 初始化皮肤主题（必须在渲染前执行）
initSkin();

// 初始化语言设置
initLocale();

// 恢复字体缩放档位（必须在渲染前执行，避免首帧字号跳变）
initFontScale();

// 跨窗导航监听（T22 文件窗 ChatPane 设置类入口）：主进程聚焦本窗并推
// fileWindow:navigate 时跳对应路由（事件仅发主窗，文件窗注册无副作用）
registerMainWindowNavigate(router);

// ui-drive 被控监听（UD-T2，spec §2.3）：被控面三端点 → 主进程推
// ui:openSession/notify/openRoute 时激活会话/sonner toast/白名单路由跳转
// （事件仅发主窗 webContents，文件窗注册无副作用——同上先例）
initUiDriveListener(router);

// Hook 事件监听（HK 批，spec §5.3）：待审阅提示（直达设置 Hook 页）与
// hook systemMessage——事件只发主窗（修复轮 1 裁定 R65；远程主机的
// hooks.notice 帧同款，HK 批 3 裁定 R81）；main.tsx 是所有窗口的共用入口，
// 文件窗注册的监听收不到事件
initHookEvents();

// 创建 React Query 客户端
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      // M14：全局 staleTime——路由/会话往返不重复 IPC 全量重拉（事件
      // invalidate 链路完备，数据新鲜度由失效驱动而非挂载驱动）
      staleTime: 30_000,
      // 批3B：queryKey 主机隔离——hash 携带 activeHost 令牌，同 key 跨
      // 主机落不同缓存项（切换不清缓存，回切秒开；详见 host-query 头注释）
      queryKeyHashFn: hostScopedQueryHash,
    },
  },
});

// changed 事件 → 缓存失效常驻注册（app 级：组件级监听随路由卸载丢事件）
registerQueryInvalidation(queryClient);

// 登录用户变化 → 清空查询缓存常驻注册（RM 清偿批，spec §13.1）：换号登录
// 不沿用上一个用户的数据（见 lib/query-cache-session.ts 头注释）
registerQueryCacheSession(queryClient);

// 确保存在 root 元素
let rootElement = document.getElementById("root");
if (!rootElement) {
  rootElement = document.createElement("div");
  rootElement.id = "root";
  document.body.appendChild(rootElement);
}

ReactDOM.createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <DismissableToaster position="top-center" richColors />
    </QueryClientProvider>
  </StrictMode>,
);
