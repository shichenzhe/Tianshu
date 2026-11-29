import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsNotEmpty } from 'class-validator';

/**
 * 会话状态待审清单载荷（审批消费批 Task 3，session/status）：重启恢复的
 * 挂起审批行透出——desktop server-face 同形（协议 SessionStatusResult 单源）
 */
export class SessionStatusDto {
  @ApiProperty({ description: '会话标识' })
  @IsNotEmpty({ message: '会话标识不能为空' })
  @IsInt({ message: '会话标识必须是整数' })
  sessionId: number;
}
