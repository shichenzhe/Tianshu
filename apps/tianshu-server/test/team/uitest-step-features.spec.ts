// FG 批（混版本能力门控，台账 P2-9）Task 2：无头端 uitest-step-features
// ——在**真 core dist** 上的行为：副本 stepsUseFrames 的判据语义（与 core
// uitest/schema.ts 同款；两份的一致性由同表同判的一致性测试钉住——整批终审
// 建议 ①）、runtimeCoreKeepsFrames() 探针的 frames 保住、
// reportedCapabilities() = 静态清单 + uitestFrames、守卫一致构建下不拦
// （含 goto 多带 frames 的手写 JSON——Review Focus 1 / 2）、两条文案。
// 陈旧 core 形态（parseSteps 剥 frames）另见 uitest-step-features-stale-core。
import {
  parseSteps,
  stepsUseFrames as coreStepsUseFrames,
} from '@tianshu/core';
import { CAPABILITIES, UITEST_FRAMES_CAPABILITY } from '@tianshu/protocol';
import {
  UITEST_FRAMES_STALE_CORE_MESSAGE,
  UITEST_FRAMES_UNSUPPORTED_MESSAGE,
  assertRunnableOnThisRuntime,
  runtimeCoreKeepsFrames,
  stepsUseFrames,
  warnIfRuntimeCoreStale,
} from 'src/modules/team/uitest-step-features';
import { reportedCapabilities } from 'src/modules/info/reported-capabilities';

const FRAMES = [[{ by: 'css', selector: 'iframe' }]];
const locators = [{ by: 'css', selector: '#a' }];
const act = (extra: Record<string, unknown> = {}) => ({
  kind: 'act',
  action: 'click',
  locators: [{ by: 'css', selector: '#a' }],
  ...extra,
});

/** 带 frames 的最小用例（act 步）原始 JSON */
function framesCaseJson(): string {
  return JSON.stringify([act({ frames: FRAMES })]);
}

/** 不带 frames 的用例原始 JSON */
function happyJson(): string {
  return JSON.stringify([{ kind: 'goto', url: '/login' }]);
}

describe('uitest-step-features（FG 批，混版本能力门控，台账 P2-9）', () => {
  it('stepsUseFrames 副本：四臂带非空 frames → true；空数组 / 不带 → false；块两臂嵌套 → true', () => {
    const four = [
      act({ frames: FRAMES }),
      {
        kind: 'extract',
        name: 't',
        schemaHint: 'string',
        locators,
        frames: FRAMES,
      },
      {
        kind: 'expect',
        matcher: 'text',
        locators,
        args: { text: 'x' },
        frames: FRAMES,
      },
      { kind: 'wait', for: 'selector', locators, frames: FRAMES },
    ];
    for (const step of four) {
      // 经 JSON 往返：入参是 JSON.parse 出来的原始对象，不依赖 schema
      expect(
        stepsUseFrames(JSON.parse(JSON.stringify([step])) as unknown[]),
      ).toBe(true);
    }
    expect(stepsUseFrames([act()])).toBe(false);
    expect(stepsUseFrames([act({ frames: [] })])).toBe(false);
    // 块子步经 steps（loop 体）/ then / else（branch 两臂）下钻——三层嵌套
    const nested = [
      {
        kind: 'loop',
        count: 1,
        steps: [
          {
            kind: 'branch',
            left: 'x',
            op: 'exists',
            then: [act({ frames: FRAMES })],
            else: [act()],
          },
        ],
      },
    ];
    expect(stepsUseFrames(nested)).toBe(true);
    nested[0].steps[0].then = [act()];
    nested[0].steps[0].else = [act({ frames: FRAMES })];
    expect(stepsUseFrames(nested)).toBe(true);
  });

  // 整批终审建议 ①：副本与 core 的 stepsUseFrames 是两份同形实现（陈旧 dist
  // 下不能依赖 core 的新导出，见源文件头），此前只靠互相引用的注释保持相等
  // ——同一张输入表把两份钉在一起，改任一处的语义都先在这里红。表按
  // 「下钻键各自单边」排：steps / then / else 各有只有自己带 frames 的行
  it('同形一致性：副本与 core 的 stepsUseFrames 对同一张输入表同判（四臂 / 三个下钻键各单边 / 空 frames / 非数组 frames / 非对象元素 / goto 手写 / 深嵌套 / 空入参）', () => {
    const extract = {
      kind: 'extract',
      name: 't',
      schemaHint: 'string',
      locators,
      frames: FRAMES,
    };
    const expectStep = {
      kind: 'expect',
      matcher: 'text',
      locators,
      args: { text: 'x' },
      frames: FRAMES,
    };
    const wait = { kind: 'wait', for: 'selector', locators, frames: FRAMES };
    const branch = (then: unknown[], otherwise: unknown[]) => ({
      kind: 'branch',
      left: 'x',
      op: 'exists',
      then,
      else: otherwise,
    });
    const nest = (leaf: unknown): unknown => {
      let deep = leaf;
      for (let i = 0; i < 20_000; i++) {
        deep = { kind: 'loop', count: 1, steps: [deep] };
      }
      return deep;
    };
    const table: Array<[string, unknown[], boolean]> = [
      [
        '四臂各带 frames',
        [act({ frames: FRAMES }), extract, expectStep, wait],
        true,
      ],
      [
        '只有 loop 体里带',
        [{ kind: 'loop', count: 2, steps: [act({ frames: FRAMES })] }],
        true,
      ],
      [
        'branch 只有 then 臂带',
        [branch([act({ frames: FRAMES })], [act()])],
        true,
      ],
      [
        'branch 只有 else 臂带',
        [branch([act()], [act({ frames: FRAMES })])],
        true,
      ],
      [
        'loop → branch → then 三层',
        [
          {
            kind: 'loop',
            count: 1,
            steps: [branch([act({ frames: FRAMES })], [])],
          },
        ],
        true,
      ],
      [
        'goto 手写的 frames',
        [{ kind: 'goto', url: '/', frames: FRAMES }],
        true,
      ],
      ['不带 frames', [act(), { kind: 'goto', url: '/' }], false],
      ['frames: []（主 frame）', [act({ frames: [] })], false],
      [
        'frames 不是数组',
        [act({ frames: 'iframe' }), act({ frames: {} }), act({ frames: null })],
        false,
      ],
      ['非对象元素', [null, 1, 'x', { frames: [] }, { steps: 'nope' }], false],
      ['深嵌套两万层最里层不带', [nest(act())], false],
      ['深嵌套两万层最里层带', [nest(act({ frames: FRAMES }))], true],
      ['空入参', [], false],
    ];
    for (const [label, steps, expected] of table) {
      // 经 JSON 往返：入参是 JSON.parse 出来的原始对象，不依赖 schema；深嵌套
      // 两行直接传引用（与上面深嵌套用例同款）。行名与两份判据一并进断言
      // 对象——失败时的差异里直接看得到是哪一行、哪一份走样
      const raw = label.startsWith('深嵌套')
        ? steps
        : (JSON.parse(JSON.stringify(steps)) as unknown[]);
      expect({
        label,
        core: coreStepsUseFrames(raw),
        twin: stepsUseFrames(raw),
      }).toEqual({ label, core: expected, twin: expected });
    }
  });

  it('不按 kind 区分：原始对象上 goto 带 frames → true', () => {
    expect(stepsUseFrames([{ kind: 'goto', url: '/', frames: FRAMES }])).toBe(
      true,
    );
  });

  it('深嵌套两万层不抛 RangeError（迭代实现，与 core 同款）', () => {
    let deep: unknown = act();
    for (let i = 0; i < 20_000; i++) {
      deep = { kind: 'loop', count: 1, steps: [deep] };
    }
    expect(() => stepsUseFrames([deep])).not.toThrow();
    expect(stepsUseFrames([deep])).toBe(false);
  });

  it('真 core dist：runtimeCoreKeepsFrames() 为 true——探针步骤的 frames 保住了', () => {
    expect(runtimeCoreKeepsFrames()).toBe(true);
    // 真 dist 确实保住探针的 frames（上面那条为真的来路）
    expect(
      stepsUseFrames(
        parseSteps(JSON.stringify([act({ frames: FRAMES })])) as unknown[],
      ),
    ).toBe(true);
  });

  it('真 core dist：启动自检不告警', () => {
    const logger = { warn: jest.fn() };
    warnIfRuntimeCoreStale(logger);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('真 core dist：reportedCapabilities() = 静态清单 + uitestFrames（静态部分逐项相等、无重复）', () => {
    const reported = reportedCapabilities();
    expect(reported).toEqual([...CAPABILITIES, UITEST_FRAMES_CAPABILITY]);
    expect(new Set(reported).size).toBe(reported.length);
  });

  it('真 core dist：守卫不拦——带 frames 的、goto 多带 frames 的、不带 frames 的原始 JSON 都不抛', () => {
    expect(() => assertRunnableOnThisRuntime(framesCaseJson())).not.toThrow();
    expect(() =>
      assertRunnableOnThisRuntime(
        JSON.stringify([{ kind: 'goto', url: '/', frames: FRAMES }]),
      ),
    ).not.toThrow();
    expect(() => assertRunnableOnThisRuntime(happyJson())).not.toThrow();
  });

  it('两条文案都点名 frame 定位 / frames / @tianshu/core / npm run sync:core；自检那条还点名 uitestFrames', () => {
    for (const message of [
      UITEST_FRAMES_UNSUPPORTED_MESSAGE,
      UITEST_FRAMES_STALE_CORE_MESSAGE,
    ]) {
      expect(message).toContain('frame 定位');
      expect(message).toContain('frames');
      expect(message).toContain('@tianshu/core');
      expect(message).toContain('npm run sync:core');
    }
    expect(UITEST_FRAMES_STALE_CORE_MESSAGE).toContain('uitestFrames');
  });
});
