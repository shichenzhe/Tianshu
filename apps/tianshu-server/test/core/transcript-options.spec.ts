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

/** 以给定的 TIANSHU_DATA_ROOT 跑一段断言并还原（缺席传 undefined）。resolveDataRoot('')
 *  未设环境变量时是空串（expandHome('') = ''），jest 环境不设该变量——环境变量分支
 *  都要显式设置（与 skills-tail.spec 同款） */
function withDataRootEnv<T>(value: string | undefined, body: () => T): T {
  const prev = process.env.TIANSHU_DATA_ROOT;
  if (value === undefined) {
    delete process.env.TIANSHU_DATA_ROOT;
  } else {
    process.env.TIANSHU_DATA_ROOT = value;
  }
  try {
    return body();
  } finally {
    if (prev === undefined) {
      delete process.env.TIANSHU_DATA_ROOT;
    } else {
      process.env.TIANSHU_DATA_ROOT = prev;
    }
  }
}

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
    const options = withDataRootEnv('/tmp/rmp-root-env', () =>
      transcriptOptionsOf(getOf({ dataRoot: '' })),
    );
    expect(options.dataRoot).toBe('/tmp/rmp-root-env');
  });

  it('数据根：环境变量缺席时用配置值', () => {
    const options = withDataRootEnv(undefined, () =>
      transcriptOptionsOf(getOf({ dataRoot: '/tmp/rmp-root' })),
    );
    expect(options.dataRoot).toBe('/tmp/rmp-root');
  });
});
