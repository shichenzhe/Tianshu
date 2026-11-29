import { ApiProperty } from '@nestjs/swagger';
import type { OtelSpan } from '@tianshu/core';

/**
 * 运行 trace 导出响应 DTO（C2 批 Task 4，trace 粒度）：wire 形状 = core
 * OtelSpan（OTel SDK spans 数据模型最小可用子集——class implements 编译
 * 期绑定；id 确定性派生 sha256，traceId 16 字节/spanId 8 字节 hex）。
 * 响应为裸数组，经 controller 内联 array schema（items $ref 本 DTO，
 * AutomationRunNodeDto 先例）。
 */
export class AutomationRunTraceDto implements OtelSpan {
  @ApiProperty({ description: 'trace 标识（32-hex，sha256(graphRunId) 派生）' })
  traceId: string;

  @ApiProperty({ description: 'span 标识（16-hex，traceId+行 id 确定性派生）' })
  spanId: string;

  @ApiProperty({
    description: '父 span 标识（步骤 span 挂节点 span；节点为根 span 缺席）',
    required: false,
    type: 'string',
    nullable: true,
  })
  parentSpanId?: string;

  @ApiProperty({ description: 'span 名（节点名/llm/工具名）' })
  name: string;

  @ApiProperty({
    description: 'SpanKind 数值（INTERNAL=1/CLIENT=3，llm 步=CLIENT）',
  })
  kind: number;

  @ApiProperty({ description: '开始时间（Unix 纳秒字符串，OTLP-JSON 惯例）' })
  startTimeUnixNano: string;

  @ApiProperty({ description: '结束时间（Unix 纳秒字符串）' })
  endTimeUnixNano: string;

  @ApiProperty({
    description:
      '属性（节点 nodeId/name/status/durationMs/tokens/round；llm 步 modelId/tokens；tool 步 toolName/ok/durationMs）',
    type: 'object',
    // 值域对齐 TS 类型（durationMs/ok/modelId 非字符串值——裸 string
    // 声明会误导契约生成面，GraphRunDto anyOf 先例）
    additionalProperties: {
      anyOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
    },
  })
  attributes: Record<string, string | number | boolean>;

  @ApiProperty({
    description: 'Span.Status（UNSET=0/OK=1/ERROR=2，failed 附 message 摘要）',
    type: 'object',
    additionalProperties: true,
  })
  status: { code: number; message?: string };
}
