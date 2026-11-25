import { IsBoolean, IsInt, IsOptional } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * 图运行断点续跑DTO（A1 批 Task 3，spec §4.1 runResume：{runId}——失败
 * run 行校验后按原 thread 重入：saver 在座自断点续跑（断点前节点不重
 * 执行、新 run 行 attempt+1），saver 降级态退化全新执行；语义与 desktop
 * orchestration:resumeRun 通道对称）。
 * resumePayload（A1 批 Task 4）：挂起 run（interrupted）的审批决议
 * （true/false）——在座经 Command({resume}) 重入，approve 节点按决议走
 * true/false 分支；interrupted run 缺决议拒绝、失败 run 带决议拒绝
 */
export class GraphRunResumeDto {
  @ApiProperty({ description: '待续跑的失败/挂起运行标识' })
  @IsInt({ message: '运行标识必须是整数' })
  runId: number;

  @ApiProperty({
    description: '挂起 run 的审批决议（true=通过 / false=拒绝）',
    required: false,
  })
  @IsBoolean({ message: '审批决议必须是布尔值' })
  @IsOptional()
  resumePayload?: boolean;
}
