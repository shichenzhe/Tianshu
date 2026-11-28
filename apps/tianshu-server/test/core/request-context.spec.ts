import {
  appendRequestContext,
  withTimeBlock,
  formatTimeContext,
} from '@tianshu/core';

// 移植自 mirror tests/ai/request-context.test.ts（B4 批 Task 3）：
// server 经 @tianshu/core dist 消费——本套件即 dist 新鲜度的消费面锚
// （stale dist 无 appendRequestContext 导出时本组全红）。

const NOW = new Date(2026, 8, 23, 9, 5);

const msg = (role: 'user' | 'assistant', ...texts: string[]) => ({
  role,
  blocks: JSON.stringify(texts.map((text) => ({ type: 'text', text }))),
});

describe('appendRequestContext（server mirror）', () => {
  it('尾部注入：最后一条 user 消息 blocks 尾部追加文本块，原文逐字保留', () => {
    const history = [
      msg('user', '早问'),
      msg('assistant', '答'),
      msg('user', '新问'),
    ];
    const out = appendRequestContext(history, '编排指令\n\n当前图快照：SNAP-A');
    expect(out).toHaveLength(3);
    expect(JSON.parse(out[2].blocks)).toEqual([
      { type: 'text', text: '新问' },
      { type: 'text', text: '编排指令\n\n当前图快照：SNAP-A' },
    ]);
    expect(JSON.parse(out[0].blocks)).toEqual([{ type: 'text', text: '早问' }]);
    expect(JSON.parse(history[2].blocks)).toEqual([
      { type: 'text', text: '新问' },
    ]);
  });

  it('空白/缺席 → 原样返回；无 user 消息 → 原样返回', () => {
    const history = [msg('user', '问')];
    expect(appendRequestContext(history, undefined)).toBe(history);
    expect(appendRequestContext(history, '')).toBe(history);
    const assistants = [msg('assistant', '答')];
    expect(appendRequestContext(assistants, 'CTX')).toBe(assistants);
  });

  it('与 withTimeBlock 组合：头时间行 + 尾请求级上下文', () => {
    const history = [msg('user', '正文')];
    const timeInjected = withTimeBlock(history[0].blocks, NOW);
    const out = appendRequestContext(
      [{ role: 'user', blocks: timeInjected }],
      'CTX',
    );
    expect(JSON.parse(out[0].blocks)).toEqual([
      { type: 'text', text: `当前时间：${formatTimeContext(NOW)}` },
      { type: 'text', text: '正文' },
      { type: 'text', text: 'CTX' },
    ]);
  });
});
