// FG 批（混版本能力门控，台账 P2-9）Task 2：无头端 uitest-step-features
// 在**陈旧 core dist** 形态下的行为——文件级把 @tianshu/core 的 parseSteps
// 换成「校验照旧、产物剥掉每一步的 frames（含块子步）」的 jest.fn，模拟
// 旧 core / 陈旧 dist 的 zod strip：不报 uitestFrames（三上报点同源）、
// 守卫拒绝带 frames 的用例（Review Focus 1 / 2：goto 多带 frames 保守拦、
// frames: [] 与不带 frames 不拦）、runtimeCoreKeepsFrames() 回 false、
// 探针解析抛错按不认得、启动自检告警一次。真 dist 形态另见
// uitest-step-features.spec。探测与守卫无状态——用例相互独立、不分先后。
jest.mock('@tianshu/core', () => {
  const actual =
    jest.requireActual<typeof import('@tianshu/core')>('@tianshu/core');
  const strip = (steps: unknown[]): unknown[] =>
    (steps as Array<Record<string, unknown>>).map((step) => {
      const { frames: _frames, ...rest } = step;
      void _frames;
      return {
        ...rest,
        ...(Array.isArray(rest.steps) ? { steps: strip(rest.steps) } : {}),
        ...(Array.isArray(rest.then) ? { then: strip(rest.then) } : {}),
        ...(Array.isArray(rest.else) ? { else: strip(rest.else) } : {}),
      };
    });
  return {
    ...actual,
    parseSteps: jest.fn((json: string) => strip(actual.parseSteps(json))),
  };
});

import { parseSteps } from '@tianshu/core';
import { CAPABILITIES, UITEST_FRAMES_CAPABILITY } from '@tianshu/protocol';
import {
  UITEST_FRAMES_STALE_CORE_MESSAGE,
  UITEST_FRAMES_UNSUPPORTED_MESSAGE,
  assertRunnableOnThisRuntime,
  runtimeCoreKeepsFrames,
  warnIfRuntimeCoreStale,
} from 'src/modules/team/uitest-step-features';
import { reportedCapabilities } from 'src/modules/info/reported-capabilities';

const parseStepsMock = parseSteps as jest.MockedFunction<typeof parseSteps>;

const FRAMES = [[{ by: 'css', selector: 'iframe' }]];
const framesCaseJson = (): string =>
  JSON.stringify([
    {
      kind: 'act',
      action: 'click',
      locators: [{ by: 'css', selector: '#a' }],
      frames: FRAMES,
    },
  ]);

describe('uitest-step-features 陈旧 core 形态（FG 批，混版本能力门控，台账 P2-9）', () => {
  it('不报：reportedCapabilities() 恰等于 [...CAPABILITIES]（不含 uitestFrames）', () => {
    const reported = reportedCapabilities();
    expect(reported).toEqual([...CAPABILITIES]);
    expect(reported).not.toContain(UITEST_FRAMES_CAPABILITY);
  });

  it('守卫：带 frames 的 JSON 抛 UITEST_FRAMES_UNSUPPORTED_MESSAGE；goto 多带 frames 的也抛（保守）；frames: [] 的、不带 frames 的、非法 JSON 的都不抛', () => {
    expect(() => assertRunnableOnThisRuntime(framesCaseJson())).toThrow(
      UITEST_FRAMES_UNSUPPORTED_MESSAGE,
    );
    expect(() =>
      assertRunnableOnThisRuntime(
        JSON.stringify([{ kind: 'goto', url: '/', frames: FRAMES }]),
      ),
    ).toThrow(UITEST_FRAMES_UNSUPPORTED_MESSAGE);
    expect(() =>
      assertRunnableOnThisRuntime(
        JSON.stringify([
          {
            kind: 'act',
            action: 'click',
            locators: [{ by: 'css', selector: '#a' }],
            frames: [],
          },
        ]),
      ),
    ).not.toThrow();
    expect(() =>
      assertRunnableOnThisRuntime(
        JSON.stringify([{ kind: 'goto', url: '/login' }]),
      ),
    ).not.toThrow();
    expect(() => assertRunnableOnThisRuntime('{not json')).not.toThrow();
  });

  it('runtimeCoreKeepsFrames() 回 false（探针步骤的 frames 被剥）', () => {
    expect(runtimeCoreKeepsFrames()).toBe(false);
  });

  it('探针解析抛错 → 按不认得处理：不抛、回 false', () => {
    parseStepsMock.mockImplementationOnce(() => {
      throw new Error('schema 变了');
    });
    // 整批终审 M-2：单次调用——抛错即这条断言本身失败。原先的 not.toThrow
    // 先消耗掉抛错的 mockImplementationOnce，回 false 那条跑在缺省剥 frames
    // 的 mock 上，catch 回 true 的变异体也能活
    expect(runtimeCoreKeepsFrames()).toBe(false);
  });

  it('启动自检：warnIfRuntimeCoreStale(logger) 记一条 warn，文案 = UITEST_FRAMES_STALE_CORE_MESSAGE（含 uitestFrames 与 npm run sync:core）', () => {
    const logger = { warn: jest.fn() };
    warnIfRuntimeCoreStale(logger);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(UITEST_FRAMES_STALE_CORE_MESSAGE);
    expect(UITEST_FRAMES_STALE_CORE_MESSAGE).toContain('uitestFrames');
    expect(UITEST_FRAMES_STALE_CORE_MESSAGE).toContain('npm run sync:core');
  });
});
