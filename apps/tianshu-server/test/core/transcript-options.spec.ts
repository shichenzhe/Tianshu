// 装配选项纯函数（RM 清偿批任务 2 / f，spec 2026-12-22 §13）：config.yml 的
// tianshu 段 → SessionTranscriptOptions 的映射——缺 transcript 段回落缺省
// （RM9）、写了原样透传、数据根经 resolveDataRoot 解析（TIANSHU_DATA_ROOT
// 环境变量优先、缺席时用配置值）。直驱纯函数，不起 Nest 测试图
import { TianshuTranscriptConfig } from 'src/commons/config/tianshu-config.entity';
import { transcriptOptionsOf } from 'src/core/transcript.module';

/** 取值桩：仅 tianshu 键有值，其余键（swagger 等）回落传入缺省 */
const getOf =
  (tianshu: Record<string, unknown>) =>
  <T>(key: string, def: T): T =>
    key === 'tianshu' ? (tianshu as T) : def;

describe('transcriptOptionsOf', () => {
  it('config.yml 缺 transcript 段：retention 回落缺省（开启 30 天，RM9）', () => {
    const options = transcriptOptionsOf(getOf({ dataRoot: '/tmp/rmp-root' }));
    expect(options.retention).toEqual(TianshuTranscriptConfig.getDefault());
  });

  it('写了 transcript 段：原样透传', () => {
    const options = transcriptOptionsOf(
      getOf({
        dataRoot: '/tmp/rmp-root',
        transcript: { retention: { enabled: false, days: 7 } },
      }),
    );
    expect(options.retention).toEqual({
      retention: { enabled: false, days: 7 },
    });
  });

  it('数据根经 resolveDataRoot 解析：TIANSHU_DATA_ROOT 环境变量优先于配置值', () => {
    // resolveDataRoot('') 未设环境变量时是空串（expandHome('') = ''），jest
    // 环境不设该变量——按实际语义钉环境变量优先分支（前后保存/删除隔离，
    // 与 skills-tail.spec 同款）
    const prev = process.env.TIANSHU_DATA_ROOT;
    process.env.TIANSHU_DATA_ROOT = '/tmp/rmp-root-env';
    try {
      const options = transcriptOptionsOf(getOf({ dataRoot: '' }));
      expect(options.dataRoot).toBe('/tmp/rmp-root-env');
    } finally {
      if (prev === undefined) {
        delete process.env.TIANSHU_DATA_ROOT;
      } else {
        process.env.TIANSHU_DATA_ROOT = prev;
      }
    }
  });

  it('数据根：环境变量缺席时用配置值', () => {
    const prev = process.env.TIANSHU_DATA_ROOT;
    delete process.env.TIANSHU_DATA_ROOT;
    try {
      const options = transcriptOptionsOf(getOf({ dataRoot: '/tmp/rmp-root' }));
      expect(options.dataRoot).toBe('/tmp/rmp-root');
    } finally {
      if (prev !== undefined) {
        process.env.TIANSHU_DATA_ROOT = prev;
      }
    }
  });
});
