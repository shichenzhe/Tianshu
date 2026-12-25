/** execScript 的输出收集（并行汇合批 4）：stderr 超过收集上限时留首尾并标注
 *  ——报错通常在末尾，原先只留头部、把真正的报错静默丢掉 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CODE_OUTPUT_LIMIT, execScript } from "./code";

let dir = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "tianshu-tail-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function run(script: string) {
  const file = join(dir, "script.mjs");
  await writeFile(file, script, "utf-8");
  return execScript("node", file, {
    cwd: dir,
    timeoutMs: 20_000,
    signal: new AbortController().signal,
    stdin: "",
  });
}

describe("execScript 的输出收集", () => {
  it("stderr 超过收集上限：留首尾并标注省略了多少，末尾的报错还在", async () => {
    const filler = CODE_OUTPUT_LIMIT + 40_000;
    // 末尾那行隔 200ms 再写：保证它在上限已满之后才到达——同一次写入可能被一次
    // 读走，旧实现就碰巧留着它，RED 不确定
    const outcome = await run(
      `console.error("E".repeat(${filler}));
await new Promise((resolve) => setTimeout(resolve, 200));
console.error("TAIL-MARKER");`,
    );
    expect(outcome.stderr.startsWith("E".repeat(1000))).toBe(true);
    expect(outcome.stderr.slice(-20)).toContain("TAIL-MARKER");
    expect(outcome.stderr).toContain("…（已省略 ");
    expect(outcome.stderr.length).toBeLessThanOrEqual(CODE_OUTPUT_LIMIT);
  });

  it("stderr 不超限：原样保留", async () => {
    const outcome = await run(
      `console.error("短报错");
process.exitCode = 3;`,
    );
    expect(outcome.stderr).toBe("短报错\n");
    expect(outcome.exitCode).toBe(3);
  });
});
