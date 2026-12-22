import { describe, expect, it } from "vitest";
import {
  DEFAULT_TRANSCRIPT_RETENTION,
  TRANSCRIPT_RETENTION_DAYS_MAX,
  isTranscriptRetentionValid,
  parseTranscriptRetention,
  type TranscriptRetentionParse,
} from "./retention";

const on = (days: number): TranscriptRetentionParse => ({
  retention: { enabled: true, days },
  malformed: false,
});
const off = (days: number): TranscriptRetentionParse => ({
  retention: { enabled: false, days },
  malformed: false,
});
/** 行在场却读不出可信配置：按关闭处理并标记 malformed（宁可不删，RM3） */
const broken: TranscriptRetentionParse = {
  retention: { enabled: false, days: 30 },
  malformed: true,
};

/** spec 2026-12-22 §4.1 归一表逐行 */
const cases: Array<[string, unknown, TranscriptRetentionParse]> = [
  ["缺席 = 缺省", undefined, on(30)],
  ["缺省对象", '{"enabled":true,"days":30}', on(30)],
  ["对象入参（无头端 config.yml）", { enabled: true, days: 7 }, on(7)],
  ["enabled 缺席的对象入参", '{"days":7}', on(7)],
  ["显式关闭", '{"enabled":false,"days":30}', off(30)],
  ["关闭且天数超上限：夹到 3650", '{"enabled":false,"days":9000}', off(3650)],
  ["关闭且天数不可用：回落缺省", '{"enabled":false,"days":"x"}', off(30)],
  ["days 缺席", '{"enabled":true}', on(30)],
  ["days 非整数：取整", '{"enabled":true,"days":30.7}', on(30)],
  ["days 超上限：夹到 3650", '{"enabled":true,"days":99999}', on(3650)],
  ["下界 1 合法", '{"enabled":true,"days":1}', on(1)],
  ["days 为 0", '{"enabled":true,"days":0}', broken],
  ["days 为负", '{"enabled":true,"days":-5}', broken],
  ["days 为字符串", '{"enabled":true,"days":"30"}', broken],
  ["enabled 为字符串", '{"enabled":"false","days":30}', broken],
  ["行不是 JSON", "enabled", broken],
  ["行是空串", "", broken],
  ["行是 JSON 数字", "30", broken],
  ["行是 JSON 数组", "[30]", broken],
  ["行是 JSON null", "null", broken],
];

describe("parseTranscriptRetention（spec 2026-12-22 §4.1）", () => {
  it.each(cases)("%s", (_label, raw, expected) => {
    expect(parseTranscriptRetention(raw)).toEqual(expected);
  });

  it("缺省常量：开启 30 天；取值域 [1, 3650]", () => {
    expect(DEFAULT_TRANSCRIPT_RETENTION).toEqual({ enabled: true, days: 30 });
    expect(TRANSCRIPT_RETENTION_DAYS_MAX).toBe(3650);
  });

  it("每次返回新对象：调用方改动不污染缺省常量", () => {
    const first = parseTranscriptRetention(undefined).retention;
    first.enabled = false;
    expect(parseTranscriptRetention(undefined).retention.enabled).toBe(true);
    expect(DEFAULT_TRANSCRIPT_RETENTION.enabled).toBe(true);
  });

  it("isTranscriptRetentionValid：两字段齐全且 days 为 [1, 3650] 内的整数才为真", () => {
    expect(isTranscriptRetentionValid({ enabled: true, days: 1 })).toBe(true);
    expect(isTranscriptRetentionValid({ enabled: false, days: 3650 })).toBe(
      true,
    );
    expect(isTranscriptRetentionValid({ enabled: true, days: 0 })).toBe(false);
    expect(isTranscriptRetentionValid({ enabled: true, days: 3651 })).toBe(
      false,
    );
    expect(isTranscriptRetentionValid({ enabled: true, days: 1.5 })).toBe(
      false,
    );
    expect(isTranscriptRetentionValid({ enabled: "true", days: 30 })).toBe(
      false,
    );
    expect(isTranscriptRetentionValid({ enabled: true })).toBe(false);
    expect(isTranscriptRetentionValid(null)).toBe(false);
  });
});
