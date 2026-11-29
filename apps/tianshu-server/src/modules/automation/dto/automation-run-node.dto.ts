import { ApiProperty } from '@nestjs/swagger';
import type {
  AutomationRunNodeRecord,
  GraphNodeStepRecord,
} from '@tianshu/protocol';

/**
 * 节点内 agent 步骤响应 DTO（C2 批 Task 5，trace 粒度展示面）：wire 形状
 * = 协议包 GraphNodeStepRecord（llm 步=model/tokens；tool 步=name/ok/
 * durationMs；nodeRound=节点内 agent 循环轮，T4 切界归属挂行）。
 */
export class GraphNodeStepDto implements GraphNodeStepRecord {
  @ApiProperty({ description: '步骤类型', enum: ['llm', 'tool'] })
  kind: 'llm' | 'tool';

  @ApiProperty({ description: '节点内 agent 循环轮（1 基，执行实例内）' })
  nodeRound: number;

  @ApiProperty({
    description: 'llm 步：model 行 id',
    type: 'number',
    nullable: true,
    required: false,
  })
  modelId?: number | null;

  @ApiProperty({
    description: 'llm 步：模型名（model 表批查补位，未命中 null）',
    type: 'string',
    nullable: true,
    required: false,
  })
  modelName?: string | null;

  @ApiProperty({
    description: 'llm 步：轮 prompt tokens',
    type: 'number',
    nullable: true,
    required: false,
  })
  promptTokens?: number | null;

  @ApiProperty({
    description: 'llm 步：轮 completion tokens',
    type: 'number',
    nullable: true,
    required: false,
  })
  completionTokens?: number | null;

  @ApiProperty({
    description: 'tool 步：工具名',
    required: false,
  })
  toolName?: string;

  @ApiProperty({
    description: 'tool 步：state done→true（denied/error→false）',
    type: 'boolean',
    required: false,
  })
  ok?: boolean;

  @ApiProperty({
    description: '步耗时 ms（llm=轮耗时；tool=工具耗时）',
    type: 'number',
    nullable: true,
  })
  durationMs: number | null;
}

/**
 * 运行节点详情响应 DTO（移动端执行详情批）：wire 形状 = 协议包
 * AutomationRunNodeRecord（graphRunNode 表逐字段透传，mirror 桌面
 * GraphRunNodeRow 同构；class implements 编译期绑定）。响应为裸数组，
 * 经 controller 内联 array schema（items $ref 本 DTO）。
 */
export class AutomationRunNodeDto implements AutomationRunNodeRecord {
  @ApiProperty({ description: '节点行标识' })
  id: number;

  @ApiProperty({ description: '所属运行标识' })
  runId: number;

  @ApiProperty({
    description: '节点 id（C3-b 环图重入逐轮落新行——读通道透出最大 round 行）',
  })
  nodeId: string;

  @ApiProperty({
    description: '环图重入轮次（C3-b）：即该节点执行轮数（旧远端/单轮缺省 1）',
    required: false,
  })
  round?: number;

  @ApiProperty({ description: '节点名', type: 'string', nullable: true })
  nodeName: string | null;

  @ApiProperty({ description: '节点状态', enum: ['success', 'failed'] })
  status: string;

  @ApiProperty({
    description: '渲染后完整输入（截 64KB）',
    type: 'string',
    nullable: true,
  })
  input: string | null;

  @ApiProperty({
    description: '完整输出（截 64KB；failed 行为失败全貌文本）',
    type: 'string',
    nullable: true,
  })
  output: string | null;

  @ApiProperty({
    description: '失败结构化 JSON 序列：{ code, message, detail }',
    type: 'string',
    nullable: true,
  })
  errorJson: string | null;

  @ApiProperty({
    description: '工具调用摘要数组 JSON 序列：[{ name, ok, durationMs }]',
    type: 'string',
    nullable: true,
  })
  toolCallsJson: string | null;

  @ApiProperty({ description: '提示词 tokens', type: 'number', nullable: true })
  promptTokens: number | null;

  @ApiProperty({ description: '补全 tokens', type: 'number', nullable: true })
  completionTokens: number | null;

  @ApiProperty({ description: '耗时（ms）' })
  durationMs: number;

  @ApiProperty({ description: '开始时间（ISO）' })
  startedAt: string;

  @ApiProperty({
    description: 'imageGen 产物相对数据根路径（移动端无文件通道暂不消费）',
    type: 'string',
    nullable: true,
  })
  outputImage: string | null;

  @ApiProperty({
    description: '循环节点死信（onItemError=continue）',
    type: 'string',
    nullable: true,
  })
  errorOutput: string | null;

  @ApiProperty({
    description: '降级继续标记 JSON 序列：{ code, message }',
    type: 'string',
    nullable: true,
  })
  fallbackJson: string | null;

  @ApiProperty({
    description:
      '节点内 agent 步骤（C2 Task 5，可选）：T2 per-step 事件经 T4 切界归属挂行；零事件（老 run/非 llm 节点）字段缺席',
    type: () => [GraphNodeStepDto],
    required: false,
  })
  steps?: GraphNodeStepRecord[];
}
