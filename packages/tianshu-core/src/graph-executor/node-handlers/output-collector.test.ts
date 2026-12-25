/** 首尾保留收集器（并行汇合批 4）：stderr 这类「报错在末尾」的流，收满上限后
 *  不再整段丢弃后续内容——头部留一半、其余额度给滚动更新的末尾，中间省略
 *  多少记数；给出串连标注在内不超过上限 */
import { describe, expect, it } from "vitest";
import { createTailKeeper, TAIL_MARKER_RESERVE } from "./output-collector";

describe("createTailKeeper", () => {
  it("不超限：原样拼回", () => {
    const keeper = createTailKeeper(100);
    for (const chunk of ["a".repeat(30), "b".repeat(30), "c".repeat(30)]) {
      keeper.push(chunk);
    }
    expect(keeper.text()).toBe(
      "a".repeat(30) + "b".repeat(30) + "c".repeat(30),
    );
  });

  it("超限：头部留一半、末尾留其余额度，中间标注省略的字符数；总长不超过上限", () => {
    const keeper = createTailKeeper(1000);
    keeper.push(`${"头".repeat(600)}${"中".repeat(400)}${"尾".repeat(600)}`);
    const text = keeper.text();
    const tailLength = 500 - TAIL_MARKER_RESERVE;
    const dropped = 1600 - 500 - tailLength;
    expect(text).toBe(
      `${"头".repeat(500)}…（已省略 ${dropped} 字符）…${"尾".repeat(tailLength)}`,
    );
    expect(text.length).toBeLessThanOrEqual(1000);
    expect(text).not.toContain("中");
  });

  it("分块到达与一次到达结果相同；没丢的时候不出现标注", () => {
    const stream = `${"甲".repeat(150)}${"乙".repeat(150)}`;
    const whole = createTailKeeper(200);
    whole.push(stream);
    const pieces = createTailKeeper(200);
    for (let i = 0; i < stream.length; i += 7) {
      pieces.push(stream.slice(i, i + 7));
    }
    expect(pieces.text()).toBe(whole.text());
    expect(whole.text()).toContain("…（已省略 ");
    const quiet = createTailKeeper(200);
    quiet.push("短");
    expect(quiet.text()).toBe("短");
  });
});
