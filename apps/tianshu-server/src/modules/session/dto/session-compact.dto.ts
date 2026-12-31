import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsNotEmpty } from 'class-validator';

/**
 * 会话压缩载荷（A9 会话内工具批，spec 2026-10-26 §1 阶段 2：{sessionId}）。
 * 异步语义对齐 send 先例：202 受理即返回，被控端后台执行——先算压缩计划：
 * 没有可摘要的内容直接经 notice chunk 提示 COMPACT_NOT_NEEDED（不跑摘要轮）；
 * 有计划走摘要专用请求（读全部原始历史、不带工具）→ 成功才一次写入
 * summary / compactedUpToId / 保留窗口（中止 / 失败回滚本轮落的行，失败经
 * notice chunk 提示原因）；完成后经 session.updated 事件刷新（控制端重拉
 * getById）
 */
export class SessionCompactDto {
  @ApiProperty({ description: '会话标识' })
  @IsNotEmpty({ message: '会话标识不能为空' })
  @IsInt({ message: '会话标识必须是整数' })
  sessionId: number;
}
