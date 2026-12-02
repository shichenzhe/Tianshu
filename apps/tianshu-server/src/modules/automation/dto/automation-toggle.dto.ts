import { IsBoolean, IsInt } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

/**
 * 任务启停DTO（2026-12-02 P2-4：graph/toggle 同构——取代控制端
 * 「拉全量列表→翻转 enabled→save 全量回传」三跳编舞）
 */
export class AutomationToggleDto {
  @ApiProperty({ description: '任务标识' })
  @IsInt({ message: '任务标识必须是整数' })
  id: number;

  @ApiProperty({ description: '目标启停态' })
  @IsBoolean({ message: '启停必须是布尔值' })
  enabled: boolean;
}
