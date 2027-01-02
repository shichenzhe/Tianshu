import { CAPABILITIES, UITEST_FRAMES_CAPABILITY } from '@tianshu/protocol';
import { runtimeCoreKeepsFrames } from '../team/uitest-step-features';

/**
 * 无头端对外上报的能力清单（FG 批，混版本能力门控，台账 P2-9）：静态
 * `CAPABILITIES` 之后，运行时 core 认得 frames 时追加 `uitestFrames`。
 * 三上报点同源——`/info`、SSE 首帧 `server.connected`、中继 `register` 帧。
 *
 * 为什么不进静态清单：静态清单是一致构建下的事实；「新服务端代码 +
 * 陈旧 core dist」时写死会误报——而那正是台账点名的形态。每次现探、
 * 不缓存（一次微型 zod 解析）；陈旧 dist 下探针的 frames 被 zod 剥掉，
 * 这里就不报，桌面发布口与团队面据此拒发 / 拦下（可见的拒绝，不假绿）。
 * 依赖方向：只引 uitest-step-features，不引控制器（relay-client.ts 本就
 * 引 info.controller 的 instanceId，无环）。
 */
export function reportedCapabilities(): string[] {
  return [
    ...CAPABILITIES,
    ...(runtimeCoreKeepsFrames() ? [UITEST_FRAMES_CAPABILITY] : []),
  ];
}
