import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsString } from 'class-validator';

/**
 * 中断轮恢复载荷（resumeTurn 远程化批 Task 2，session/resumeTurn）：
 * turnKey 来自 session/status 扩形 resumableTurn 探测拉回（控制端原样
 * 回传——恢复入口按钮可见性由 status 驱动）
 */
export class ResumeTurnDto {
  @ApiProperty({ description: '会话标识' })
  @IsNotEmpty({ message: '会话标识不能为空' })
  @IsInt({ message: '会话标识必须是整数' })
  sessionId: number;

  @ApiProperty({ description: '恢复轮键（status.resumableTurn 拉回值）' })
  @IsNotEmpty({ message: '恢复轮键不能为空' })
  @IsString({ message: '恢复轮键必须是字符串' })
  turnKey: string;
}
