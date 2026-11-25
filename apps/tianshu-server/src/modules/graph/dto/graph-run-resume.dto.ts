import { IsInt } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * 图运行断点续跑DTO（A1 批 Task 3，spec §4.1 runResume：{runId}——失败
 * run 行校验后按原 thread 重入：saver 在座自断点续跑（断点前节点不重
 * 执行、新 run 行 attempt+1），saver 降级态退化全新执行；语义与 desktop
 * orchestration:resumeRun 通道对称）
 */
export class GraphRunResumeDto {
  @ApiProperty({ description: '待续跑的失败运行标识' })
  @IsInt({ message: '运行标识必须是整数' })
  runId: number;
}
