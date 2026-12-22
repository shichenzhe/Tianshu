// src-react/lib/query-cache-session.ts
/**
 * 登录用户变化 → 查询缓存清空的 app 级常驻注册（RM 清偿批，spec §13.1）。
 * 登出只重置用户 store、不清 React Query 缓存：换号登录后，上一个用户
 * staleTime 内取过的数据与 staleTime: Infinity 的画像缓存会被下一个用户
 * 直接命中。main.tsx 创建 client 后调用一次。
 *
 * 清空发生在「登录」（id 变为非 0）而不是「登出」：登录时认证界面尚未挂载，
 * 清空没有观察者受影响；登出时清空会让仍挂载的组件在卸载前用空 token
 * 重取一遍。同一用户重新登录也全量重拉一次。
 */
import type { QueryClient } from "@tanstack/react-query";
import type { StoreApi, UseBoundStore } from "zustand";
import { useUserStore, type UserStore } from "@/domains/user/store/user.store";

export function registerQueryCacheSession(
  client: QueryClient,
  store: UseBoundStore<StoreApi<UserStore>> = useUserStore,
): void {
  let lastId = store.getState().user.id;
  store.subscribe((state) => {
    const nextId = state.user.id;
    if (nextId === lastId) {
      return;
    }
    lastId = nextId;
    if (nextId !== 0) {
      client.clear();
    }
  });
}
