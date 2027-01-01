// tests/uitest/spec-export.test.ts
/**
 * Playwright spec 导出单测（三期 Task 8，R39 逃生舱）：
 * - 逐 kind 映射断言（goto/act 动作/expect 五定向/extract/wait 三态/
 *   screenshot 存证；PA 批 4a（2026-12-12）另起一组钉五个新动作的导出
 *   形态、drag 目标、带 frames 的 scroll；PA 批 4b（2026-12-14）另起一组
 *   钉 upload 的导出形态——短文本内联、base64 / 超长 / 空内容整步占位、
 *   文件内容与文件名落产物的转义；PA 批 4c（2026-12-15）另起一组钉
 *   expect dialog / download 两个事件断言的注释占位，再一组钉 act 带
 *   dialog 的一次性对话框监听行与 expect dialog 缺 args.text 的占位原因；
 *   PA 批 4c 终审修复波（2026-12-16）补钉 dismiss 监听行恰在其动作行的前
 *   一行）；
 * - 头注释在场（逃生舱定位 + 不承诺逐字等价 + 登录材料不导出占位 +
 *   视觉基线 --update-snapshots 捕获说明 + 一次性对话框监听的近似）；
 * - 视觉断言（expect matcher:screenshot）→ toHaveScreenshot 注释占位；
 * - 凭据材料零出现：产物不含 storageState/credential 字样（R39/R6 不导
 *   出登录态与凭据——注释占位文案亦避开这两个词）；
 * - 定位链只导出首提示（回退候选省略，头注释注明）；
 * - 用例名转义（引号/换行安全落 test 标题）；
 * - 主进程默认文件名清洗（sanitizeSpecSaveName：basename + 强制 .spec.ts
 *   后缀，防目录注入，media-export sanitizeSaveName 先例）。
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  buildSpecSource,
  LOGIN_PLACEHOLDER_NOTE,
  SPEC_HEADER_NOTE,
} from "../../src-react/domains/ai/uitest/lib/spec-export";
import { sanitizeSpecSaveName } from "../../electron/domains/ai/uitest/spec-save";

/** 按行断言产物包含（trim 后精确行匹配，缩进无关） */
function expectLine(code: string, line: string): void {
  expect(code.split("\n").map((l) => l.trim())).toContain(line);
}

// 语法底线守卫：产物逐个过 TS 解析（空正则字面量会退化成
// `//` 行注释吃掉行尾——评审点名的 schema 合法但产物破损形态）
function expectParsable(code: string): void {
  const sourceFile = ts.createSourceFile(
    "exported.spec.ts",
    code,
    ts.ScriptTarget.ES2020,
    true,
    ts.ScriptKind.TS,
  );
  expect(
    (sourceFile as unknown as { parseDiagnostics: unknown[] }).parseDiagnostics,
  ).toEqual([]);
}

describe("spec 导出头注释（逃生舱定位）", () => {
  it("头注释在场：逃生舱/不承诺逐字等价/登录材料不导出/视觉基线捕获说明/一次性对话框监听的近似", () => {
    const { code, error } = buildSpecSource({
      name: "登录冒烟",
      baseUrl: "https://a.test",
      stepsJson: "[]",
    });
    expect(error).toBeNull();
    expect(code).toContain(SPEC_HEADER_NOTE.escapeHatch);
    expect(code).toContain(SPEC_HEADER_NOTE.notVerbatim);
    expect(code).toContain(SPEC_HEADER_NOTE.noLoginMaterial);
    expect(code).toContain(SPEC_HEADER_NOTE.visualBaseline);
    // PA 批 4c 终审修复波：带 dialog 的动作挂的是一次性监听——导出物是近似
    expect(code).toContain(SPEC_HEADER_NOTE.dialogListener);
    expect(code).toContain("10 秒留驻窗");
    expect(code).toContain("--update-snapshots");
  });

  it("凭据材料零出现：产物不含 storageState/credential 字样（含头注释）", () => {
    const { code } = buildSpecSource({
      name: "凭据 vault 用例",
      baseUrl: null,
      stepsJson:
        '[{"kind":"goto","url":"https://a.test/login"},{"kind":"screenshot"}]',
    });
    expect(/storageState|credential/i.test(code)).toBe(false);
  });

  it("测试体内登录材料占位注释在场", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: "[]",
    });
    expect(code).toContain(LOGIN_PLACEHOLDER_NOTE);
  });

  it("import 行与 test 骨架在场", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: "[]",
    });
    expectLine(code, 'import { expect, test } from "@playwright/test";');
    expect(code).toContain('test("t", async ({ page }) => {');
    expectLine(code, "});");
  });
});

describe("goto 映射", () => {
  it("相对地址按 baseUrl 解析为绝对地址（new URL 语义同 runner）", () => {
    const { code, error } = buildSpecSource({
      name: "t",
      baseUrl: "https://a.test",
      stepsJson: '[{"kind":"goto","url":"/login"}]',
    });
    expect(error).toBeNull();
    expectLine(code, 'await page.goto("https://a.test/login");');
  });

  it("绝对地址原样导出；timeoutMs 落 { timeout }", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: "https://a.test",
      stepsJson: '[{"kind":"goto","url":"https://b.test/x","timeoutMs":5000}]',
    });
    expectLine(code, 'await page.goto("https://b.test/x", { timeout: 5000 });');
  });

  it("无 baseUrl 的相对地址原样导出（同 runner 失败语义，不静默拼地址）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: '[{"kind":"goto","url":"/login"}]',
    });
    expectLine(code, 'await page.goto("/login");');
  });
});

describe("act 六动作映射（getByRole/getByText 等语义近似）", () => {
  it("click：role+name 定位 → getByRole(...).click()", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"act","action":"click","locators":[{"by":"role","role":"button","name":"提交"}]}]',
    });
    expectLine(
      code,
      'await page.getByRole("button", { name: "提交" }).click();',
    );
  });

  it("fill：css 定位 → locator(...).fill(value)", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"act","action":"fill","locators":[{"by":"css","selector":"#user"}],"value":"alice"}]',
    });
    expectLine(code, 'await page.locator("#user").fill("alice");');
  });

  it("fill 缺 value 落空串（runner value ?? '' 同口径）；timeoutMs 落 options", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"act","action":"fill","locators":[{"by":"label","label":"用户名"}],"timeoutMs":3000}]',
    });
    expectLine(
      code,
      'await page.getByLabel("用户名").fill("", { timeout: 3000 });',
    );
  });

  it("select → selectOption(value)；press → press(value)", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"act","action":"select","locators":[{"by":"testId","id":"city"}],"value":"2"},' +
        '{"kind":"act","action":"press","locators":[{"by":"placeholder","text":"搜索"}],"value":"Enter"}]',
    });
    expectLine(code, 'await page.getByTestId("city").selectOption("2");');
    expectLine(code, 'await page.getByPlaceholder("搜索").press("Enter");');
  });

  it("hover → hover()；scroll → page.mouse.wheel(0, dy)（value 缺省 400 同 runner）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"act","action":"hover","locators":[{"by":"text","text":"菜单"}]},' +
        '{"kind":"act","action":"scroll","locators":[{"by":"css","selector":"body"}],"value":"800"}]',
    });
    expectLine(code, 'await page.getByText("菜单").hover();');
    expectLine(code, "await page.mouse.wheel(0, 800);");
  });

  it("定位链多候选只导出首提示（回退候选省略，语义近似口径）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"act","action":"click","locators":[{"by":"role","role":"button","name":"提交"},{"by":"text","text":"提交"}]}]',
    });
    expectLine(
      code,
      'await page.getByRole("button", { name: "提交" }).click();',
    );
    expect(code).not.toContain('getByText("提交")');
  });
});

describe("expect 五定向 + 视觉映射", () => {
  it("text → toContainText（平台内子串包含语义）；not:true → .not.", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"expect","matcher":"text","locators":[{"by":"text","text":"欢迎"}],"args":{"text":"欢迎回来"}},' +
        '{"kind":"expect","matcher":"text","locators":[{"by":"text","text":"页"}],"args":{"text":"失败"},"not":true}]',
    });
    expectLine(
      code,
      'await expect(page.getByText("欢迎")).toContainText("欢迎回来");',
    );
    expectLine(
      code,
      'await expect(page.getByText("页")).not.toContainText("失败");',
    );
  });

  it("visible → toBeVisible（定位可解析的近似）；缺省 locators 兜底 body（chainOrBody 同口径）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"expect","matcher":"visible","args":{}},' +
        '{"kind":"expect","matcher":"visible","locators":[{"by":"css","selector":".ok"}],"args":{}}]',
    });
    expectLine(code, 'await expect(page.locator("body")).toBeVisible();');
    expectLine(code, 'await expect(page.locator(".ok")).toBeVisible();');
  });

  it("url → toHaveURL 正则字面量（contains 子串语义，特殊字符转义）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"expect","matcher":"url","args":{"contains":"a.test/dashboard?x=1"}}]',
    });
    expectLine(
      code,
      "await expect(page).toHaveURL(/a\\.test\\/dashboard\\?x=1/);",
    );
  });

  it("value → toHaveValue；count → toHaveCount", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"expect","matcher":"value","locators":[{"by":"placeholder","text":"邮箱"}],"args":{"value":"a@b.c"}},' +
        '{"kind":"expect","matcher":"count","locators":[{"by":"css","selector":".item"}],"args":{"expected":3}}]',
    });
    expectLine(
      code,
      'await expect(page.getByPlaceholder("邮箱")).toHaveValue("a@b.c");',
    );
    expectLine(code, 'await expect(page.locator(".item")).toHaveCount(3);');
  });

  it("screenshot matcher → toHaveScreenshot 注释占位（步序号 + maxDiffRatio 映射）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"goto","url":"https://a.test"},{"kind":"expect","matcher":"screenshot","args":{"maxDiffRatio":0.05}}]',
    });
    expect(code).toContain("toHaveScreenshot");
    expect(code).toContain("--update-snapshots");
    // 占位为注释：toHaveScreenshot 行不生效
    expectLine(
      code,
      '// await expect(page).toHaveScreenshot("step-2.png", { maxDiffPixelRatio: 0.05 });',
    );
  });

  it("screenshot matcher 缺 maxDiffRatio 落缺省 0.02（runner 同口径）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: '[{"kind":"expect","matcher":"screenshot","args":{}}]',
    });
    expectLine(
      code,
      '// await expect(page).toHaveScreenshot("step-1.png", { maxDiffPixelRatio: 0.02 });',
    );
  });
});

describe("extract / wait / screenshot 映射", () => {
  it("extract → 注释占位（AI 语义抽取无模板代码，schemaHint 留痕）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"extract","name":"itemName","schemaHint":"商品标题字符串"}]',
    });
    expect(code).toContain("itemName");
    expect(code).toContain("商品标题字符串");
    // 无可生成代码：该步为纯注释（非注释行零 itemName 出现）
    const nonCommentLines = code
      .split("\n")
      .filter((l) => !l.trim().startsWith("//"));
    expect(nonCommentLines.join("\n")).not.toContain("itemName");
  });

  it("wait 三态：selector → waitFor；url → waitForURL 正则；timeout → waitForTimeout", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"wait","for":"selector","locators":[{"by":"text","text":"就绪"}]},' +
        '{"kind":"wait","for":"url","url":"a.test/done","timeoutMs":8000},' +
        '{"kind":"wait","for":"timeout","ms":1000}]',
    });
    expectLine(code, 'await page.getByText("就绪").waitFor();');
    expectLine(
      code,
      "await page.waitForURL(/a\\.test\\/done/, { timeout: 8000 });",
    );
    expectLine(code, "await page.waitForTimeout(1000);");
  });

  it("screenshot 步 → page.screenshot fullPage 存证（note 留注释）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: '[{"kind":"screenshot","note":"首页存证"}]',
    });
    expectLine(
      code,
      'await page.screenshot({ path: "step-1.png", fullPage: true });',
    );
    expect(code).toContain("首页存证");
  });
});

describe("用例名转义与解析失败", () => {
  it("用例名含引号/反斜杠安全落 test 标题（JSON 字符串转义）", () => {
    const { code } = buildSpecSource({
      name: '带"引号"的\\名字',
      baseUrl: null,
      stepsJson: "[]",
    });
    expect(code).toContain(
      'test("带\\"引号\\"的\\\\名字", async ({ page }) => {',
    );
  });

  it("stepsJson 非法 → error 文案（code 为 null）", () => {
    const { error } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: '{"kind":"goto"}',
    });
    expect(error).toContain("uitest 步骤");
  });
});

describe("不可映射步注释占位（driver 快速失败镜像，评审 Important 1/rider）", () => {
  it("wait for:url 缺 url → 占位注释（无 waitForURL 代码行），产物可解析", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: '[{"kind":"wait","for":"url"}]',
    });
    expectLine(
      code,
      "// TODO: 步骤 1（wait）无法自动映射：缺少 url 字段——请在天枢内重放",
    );
    expect(code).not.toContain("waitForURL");
    expectParsable(code);
  });

  it("wait for:url url 空串 → 占位（空正则字面量不可渲染，不产 // 破损）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: '[{"kind":"wait","for":"url","url":""}]',
    });
    expectLine(
      code,
      "// TODO: 步骤 1（wait）无法自动映射：url 为空串，正则字面量无法渲染——请在天枢内重放",
    );
    expect(code).not.toContain("waitForURL");
    expectParsable(code);
  });

  it("expect url contains 空串 → 占位，无 toHaveURL 代码行，产物可解析", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: '[{"kind":"expect","matcher":"url","args":{"contains":""}}]',
    });
    expectLine(
      code,
      "// TODO: 步骤 1（expect）无法自动映射：args.contains 为空串，正则字面量无法渲染——请在天枢内重放",
    );
    expect(code).not.toContain("toHaveURL");
    expectParsable(code);
  });

  it("expect url 缺 args.contains → 占位（driver REQUIRED_ARG_KEY 同口径）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"expect","matcher":"url","locators":[{"by":"css","selector":"body"}],"args":{}}]',
    });
    expectLine(
      code,
      "// TODO: 步骤 1（expect）无法自动映射：缺少断言参数 args.contains——请在天枢内重放",
    );
    expect(code).not.toContain("toHaveURL");
    expectParsable(code);
  });

  it("expect text 缺 args.text → 占位（不再静默导出 undefined 断言，rider）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"expect","matcher":"text","locators":[{"by":"text","text":"欢迎"}],"args":{}}]',
    });
    expectLine(
      code,
      "// TODO: 步骤 1（expect）无法自动映射：缺少断言参数 args.text——请在天枢内重放",
    );
    expect(code).not.toContain("toContainText");
    expect(code).not.toContain('"undefined"');
    expectParsable(code);
  });

  it("expect value 缺 args.value / count 缺 args.expected → 占位（不再兜底 toHaveCount(0)）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"expect","matcher":"value","locators":[{"by":"placeholder","text":"邮箱"}],"args":{}},' +
        '{"kind":"expect","matcher":"count","locators":[{"by":"css","selector":".item"}],"args":{}}]',
    });
    expectLine(
      code,
      "// TODO: 步骤 1（expect）无法自动映射：缺少断言参数 args.value——请在天枢内重放",
    );
    expectLine(
      code,
      "// TODO: 步骤 2（expect）无法自动映射：缺少断言参数 args.expected——请在天枢内重放",
    );
    expect(code).not.toContain("toHaveValue");
    expect(code).not.toContain("toHaveCount");
    expectParsable(code);
  });

  it("全部退化形态组合产物仍可解析（语法底线扩样）", () => {
    const { code, error } = buildSpecSource({
      name: "退化形态用例",
      baseUrl: null,
      stepsJson:
        "[" +
        '{"kind":"wait","for":"url"},' +
        '{"kind":"wait","for":"url","url":""},' +
        '{"kind":"expect","matcher":"url","args":{"contains":""}},' +
        '{"kind":"expect","matcher":"url","args":{}},' +
        '{"kind":"expect","matcher":"text","args":{}},' +
        '{"kind":"expect","matcher":"value","args":{}},' +
        '{"kind":"expect","matcher":"count","args":{}}' +
        "]",
    });
    expect(error).toBeNull();
    expectParsable(code);
  });
});

describe("产物语法有效性（逃生舱底线：生成物可被 TS 解析）", () => {
  // 全 kind 覆盖样本：任意 kind 组合的产物都必须是合法 TS——行级断言
  // 只钉映射正确性，此处兜住「拼出来根本编译不过」的结构性缺陷
  const ALL_KINDS_STEPS_JSON =
    "[" +
    '{"kind":"goto","url":"/login","timeoutMs":5000},' +
    '{"kind":"act","action":"click","locators":[{"by":"role","role":"button","name":"提交"},{"by":"text","text":"提交"}]},' +
    '{"kind":"act","action":"fill","locators":[{"by":"css","selector":"#user"}],"value":"alice","timeoutMs":3000},' +
    '{"kind":"act","action":"scroll","locators":[{"by":"css","selector":"body"}],"value":"800"},' +
    '{"kind":"extract","name":"itemName","schemaHint":"商品标题\\n多行提示"},' +
    '{"kind":"expect","matcher":"text","locators":[{"by":"text","text":"欢迎"}],"args":{"text":"欢迎回来"},"not":true,"timeoutMs":2000},' +
    '{"kind":"expect","matcher":"visible","args":{}},' +
    '{"kind":"expect","matcher":"url","args":{"contains":"a.test/dashboard?x=1"}},' +
    '{"kind":"expect","matcher":"value","locators":[{"by":"placeholder","text":"邮箱"}],"args":{"value":"a@b.c"}},' +
    '{"kind":"expect","matcher":"count","locators":[{"by":"css","selector":".item"}],"args":{"expected":3}},' +
    '{"kind":"expect","matcher":"screenshot","args":{"maxDiffRatio":0.05}},' +
    '{"kind":"wait","for":"selector","locators":[{"by":"text","text":"就绪"}]},' +
    '{"kind":"wait","for":"url","url":"a.test/done"},' +
    '{"kind":"wait","for":"timeout","ms":1000},' +
    '{"kind":"screenshot","note":"首页存证"}' +
    "]";

  it("全 kind 组合产物零解析错误（typescript parseDiagnostics 空）", () => {
    const { code, error } = buildSpecSource({
      name: "全 kind 用例",
      baseUrl: "https://a.test",
      stepsJson: ALL_KINDS_STEPS_JSON,
    });
    expect(error).toBeNull();
    const sourceFile = ts.createSourceFile(
      "exported.spec.ts",
      code,
      ts.ScriptTarget.ES2020,
      true,
      ts.ScriptKind.TS,
    );
    expect(
      (sourceFile as unknown as { parseDiagnostics: unknown[] })
        .parseDiagnostics,
    ).toEqual([]);
  });
});

describe("主进程默认文件名清洗（sanitizeSpecSaveName）", () => {
  it("强制 .spec.ts 后缀（无扩展名补齐）", () => {
    expect(sanitizeSpecSaveName("登录冒烟")).toBe("登录冒烟.spec.ts");
  });

  it("已有其他扩展名一律改写为 .spec.ts（后缀口径统一）", () => {
    expect(sanitizeSpecSaveName("case.txt")).toBe("case.spec.ts");
    expect(sanitizeSpecSaveName("case.spec.ts")).toBe("case.spec.ts");
  });

  it("路径分隔符与非法字符剔除（防目录注入），空名兜底", () => {
    expect(sanitizeSpecSaveName("..\\x/y*.ts?")).toBe("y.spec.ts");
    expect(sanitizeSpecSaveName("  ")).toBe("case.spec.ts");
  });
});

describe("frames frame 路径导出（PA2 批 2）", () => {
  const frames = (...selectors: string[]) =>
    selectors.map((selector) => [{ by: "css", selector }]);

  it("act 带 frames → page.locator(外层).contentFrame().locator(内层).contentFrame() 之后再接动作", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: JSON.stringify([
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#btn" }],
          frames: frames("#outer", "#nested"),
        },
      ]),
    });
    expectLine(
      code,
      'await page.locator("#outer").contentFrame().locator("#nested").contentFrame().locator("#btn").click();',
    );
    expectParsable(code);
  });

  it("frame 层六种 hint 都能导出，每层只取首提示", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: JSON.stringify([
        {
          kind: "act",
          action: "hover",
          locators: [{ by: "testId", id: "btn" }],
          frames: [
            [
              { by: "role", role: "main" },
              { by: "css", selector: "#x" },
            ],
            [{ by: "testId", id: "f2" }],
          ],
        },
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#a" }],
          frames: [[{ by: "label", label: "外框" }]],
        },
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#b" }],
          frames: [[{ by: "placeholder", text: "搜" }]],
        },
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#c" }],
          frames: [[{ by: "text", text: "面板" }]],
        },
      ]),
    });
    expectLine(
      code,
      'await page.getByRole("main").contentFrame().getByTestId("f2").contentFrame().getByTestId("btn").hover();',
    );
    expectLine(
      code,
      'await page.getByLabel("外框").contentFrame().locator("#a").click();',
    );
    expectLine(
      code,
      'await page.getByPlaceholder("搜").contentFrame().locator("#b").click();',
    );
    expectLine(
      code,
      'await page.getByText("面板").contentFrame().locator("#c").click();',
    );
  });

  it("expect text 与 wait selector 带 frames 同样链出", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: JSON.stringify([
        {
          kind: "expect",
          matcher: "text",
          locators: [{ by: "css", selector: "#t" }],
          args: { text: "ok" },
          frames: frames("#outer"),
        },
        {
          kind: "wait",
          for: "selector",
          locators: [{ by: "css", selector: "#w" }],
          frames: frames("#outer"),
        },
      ]),
    });
    expectLine(
      code,
      'await expect(page.locator("#outer").contentFrame().locator("#t")).toContainText("ok");',
    );
    expectLine(
      code,
      'await page.locator("#outer").contentFrame().locator("#w").waitFor();',
    );
  });

  it("frames: [] 与不带 frames 的产物逐字相同", () => {
    const withEmpty = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: JSON.stringify([
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#btn" }],
          frames: [],
        },
      ]),
    });
    const without = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson: JSON.stringify([
        {
          kind: "act",
          action: "click",
          locators: [{ by: "css", selector: "#btn" }],
        },
      ]),
    });
    expect(withEmpty.code).toBe(without.code);
  });
});

// PA 批 4a Task 6 追加：五个新动作的导出形态、带 frames 的 scroll（hover + wheel）。
describe("spec-export act 新动作（PA 批 4a）", () => {
  const hint = (selector: string) => ({ by: "css" as const, selector });

  it('dblclick / rightclick / check / uncheck → 同名方法与 click({ button: "right" })', () => {
    const { code, error } = buildSpecSource({
      name: "t",
      baseUrl: "https://example.com",
      stepsJson: JSON.stringify([
        { kind: "act", action: "dblclick", locators: [hint("#b")] },
        {
          kind: "act",
          action: "rightclick",
          locators: [hint("#b")],
          timeoutMs: 3000,
        },
        { kind: "act", action: "check", locators: [hint("#cb")] },
        { kind: "act", action: "uncheck", locators: [hint("#cb")] },
      ]),
    });
    expect(error).toBeNull();
    expectLine(code, 'await page.locator("#b").dblclick();');
    expectLine(
      code,
      'await page.locator("#b").click({ button: "right", timeout: 3000 });',
    );
    expectLine(code, 'await page.locator("#cb").check();');
    expectLine(code, 'await page.locator("#cb").uncheck();');
  });

  it("drag → dragTo(目标)：目标同作用域表达式、只导首提示", () => {
    const { code, error } = buildSpecSource({
      name: "t",
      baseUrl: "https://example.com",
      stepsJson: JSON.stringify([
        {
          kind: "act",
          action: "drag",
          locators: [hint("#item"), hint(".alt")],
          to: [hint("#bin")],
          frames: [[hint("#outer")]],
        },
      ]),
    });
    expect(error).toBeNull();
    expectLine(
      code,
      'await page.locator("#outer").contentFrame().locator("#item").dragTo(page.locator("#outer").contentFrame().locator("#bin"));',
    );
    expect(code).not.toContain(".alt");
  });

  it("drag 缺 to 不出代码——error 指明 to（schema refine 的前置镜像）", () => {
    const { code, error } = buildSpecSource({
      name: "t",
      baseUrl: "https://example.com",
      stepsJson: JSON.stringify([
        { kind: "act", action: "drag", locators: [hint("#item")] },
      ]),
    });
    expect(code).toBeNull();
    expect(error).toContain("drag 动作必须提供 to");
  });

  it("带 frames 的 scroll → hover + wheel；不带 frames 的 scroll 产物不变", () => {
    const { code, error } = buildSpecSource({
      name: "t",
      baseUrl: "https://example.com",
      stepsJson: JSON.stringify([
        {
          kind: "act",
          action: "scroll",
          locators: [hint("#list")],
          frames: [[hint("#outer")]],
        },
        { kind: "act", action: "scroll", locators: [hint("#list")] },
      ]),
    });
    expect(error).toBeNull();
    expectLine(
      code,
      'await page.locator("#outer").contentFrame().locator("#list").hover();',
    );
    // 两条 scroll 各一行 wheel（带 frames 的像素量缺省 400、不带 frames 的也缺省 400）
    expect(code.match(/await page\.mouse\.wheel\(0, 400\);/g)).toHaveLength(2);
    // hover 只出现在带 frames 的那一条上
    expect(code.match(/\.hover\(\);/g)).toHaveLength(1);
    // hover 行在 wheel 行之前（与驱动同序）
    const hoverAt = code.indexOf('locator("#list").hover();');
    const wheelAt = code.indexOf("await page.mouse.wheel(0, 400);");
    expect(hoverAt).toBeGreaterThanOrEqual(0);
    expect(hoverAt).toBeLessThan(wheelAt);
  });

  it("frames: [] 的 scroll → 只有 wheel 行（空数组 = 主 frame，产物与不带 frames 逐字一致）", () => {
    const { code, error } = buildSpecSource({
      name: "t",
      baseUrl: "https://example.com",
      stepsJson: JSON.stringify([
        {
          kind: "act",
          action: "scroll",
          locators: [hint("#list")],
          frames: [],
        },
      ]),
    });
    expect(error).toBeNull();
    expect(code).toContain("await page.mouse.wheel(0, 400);");
    expect(code).not.toContain(".hover(");
  });
});

// PA 批 4b Task 5：upload 的导出——短文本内联成 setInputFiles，base64 / 超长 /
// 空内容整步注释占位。
describe("spec-export upload（PA 批 4b）", () => {
  const files = [
    { name: "a.csv", mimeType: "text/csv", content: "x,y\n" },
    { name: "b.txt", content: "hello" },
  ];
  const upload = (files: unknown[], extra: Record<string, unknown> = {}) =>
    JSON.stringify([
      {
        kind: "act",
        action: "upload",
        locators: [{ by: "css", selector: "#files" }],
        files,
        ...extra,
      },
      { kind: "goto", url: "/" },
    ]);
  const build = (stepsJson: string) =>
    buildSpecSource({ name: "上传", baseUrl: null, stepsJson });
  const png = { name: "p.png", content: "iVBORw0KGgo=", contentBase64: true };

  it("全是短文本 → setInputFiles 内联：name / mimeType / buffer（不给 mimeType 的文件不带该键），产物可解析", () => {
    const { code, error } = build(upload(files));
    expect(error).toBeNull();
    expectLine(code!, 'await page.locator("#files").setInputFiles([');
    expectLine(
      code!,
      '{ name: "a.csv", mimeType: "text/csv", buffer: Buffer.from("x,y\\n", "utf8") },',
    );
    expectLine(
      code!,
      '{ name: "b.txt", buffer: Buffer.from("hello", "utf8") },',
    );
    expectLine(code!, "]);");
    // 缩进：文件行恰比 await 行深一层（两个空格）——expectLine 对缩进不敏感，
    // 单独钉（产物示意与 prettier 的嵌套口径）
    const rows = code!.split("\n");
    const indent = (row: string) => row.match(/^ */)![0];
    const awaitIndent = indent(
      rows.find((row) => row.includes(".setInputFiles(["))!,
    );
    const payloadRows = rows.filter((row) => row.includes("Buffer.from("));
    expect(payloadRows).toHaveLength(2);
    for (const row of payloadRows) {
      expect(indent(row)).toBe(`${awaitIndent}  `);
    }
    expectParsable(code!);
  });

  it("带 timeoutMs → 第二参 { timeout: N }", () => {
    const { code, error } = build(upload(files, { timeoutMs: 3000 }));
    expect(error).toBeNull();
    expectLine(code!, "], { timeout: 3000 });");
    expectParsable(code!);
  });

  it("含 base64 文件 → 注释占位、列出全部文件名", () => {
    const { code, error } = build(upload([files[0], png]));
    expect(error).toBeNull();
    expectLine(
      code!,
      "// TODO: 步骤 1（act）无法自动映射：upload 含 base64 或超过 2000 字符的文件（a.csv、p.png）——请在天枢内重放",
    );
    expect(code).not.toContain("setInputFiles");
    expectParsable(code!);
  });

  it("含超过 2000 字符的文本 → 注释占位", () => {
    const { code, error } = build(
      upload([{ name: "big.txt", content: "x".repeat(2001) }]),
    );
    expect(error).toBeNull();
    expectLine(
      code!,
      "// TODO: 步骤 1（act）无法自动映射：upload 含 base64 或超过 2000 字符的文件（big.txt）——请在天枢内重放",
    );
    expect(code).not.toContain("setInputFiles");
    expectParsable(code!);
  });

  it("恰好 2000 字符 → 仍内联", () => {
    const { code, error } = build(
      upload([{ name: "edge.txt", content: "x".repeat(2000) }]),
    );
    expect(error).toBeNull();
    expectLine(
      code!,
      `{ name: "edge.txt", buffer: Buffer.from("${"x".repeat(2000)}", "utf8") },`,
    );
    expect(code).not.toContain("无法自动映射");
    expectParsable(code!);
  });

  it("带 frames → 作用域表达式逐层 contentFrame()", () => {
    const { code, error } = build(
      upload(files, { frames: [[{ by: "css", selector: "#outer" }]] }),
    );
    expect(error).toBeNull();
    expectLine(
      code!,
      'await page.locator("#outer").contentFrame().locator("#files").setInputFiles([',
    );
    expectParsable(code!);
  });

  it("内容含引号、反斜杠与换行 → 按字符串字面量正确转义，产物可解析", () => {
    const content = 'a"b\\c\n';
    const { code, error } = build(upload([{ name: "c.txt", content }]));
    expect(error).toBeNull();
    expectLine(
      code!,
      `{ name: "c.txt", buffer: Buffer.from(${JSON.stringify(content)}, "utf8") },`,
    );
    expectParsable(code!);
  });

  it("含内容为空的文件 → 整步注释占位、列出该文件名，产物里不出现 setInputFiles", () => {
    const { code, error } = build(
      upload([
        { name: "a.csv", content: "x,y\n" },
        { name: "empty.txt", content: "" },
        { name: "b.txt", content: "hello" },
      ]),
    );
    expect(error).toBeNull();
    expectLine(
      code!,
      "// TODO: 步骤 1（act）无法自动映射：upload 含内容为空的文件（empty.txt），须先在编辑器里补上内容——请在天枢内重放",
    );
    // 整步占位：前后两个正常文件也不内联
    expect(code).not.toContain("setInputFiles");
    expect(code).not.toContain("Buffer.from");
    expectParsable(code!);
  });

  it("文件名带换行 → 占位注释仍单行、产物可解析（base64 与空内容两条占位路径同此）", () => {
    const tricky = "a\nb.txt";
    const base64 = build(upload([{ ...png, name: tricky }]));
    const empty = build(upload([{ name: tricky, content: "" }]));
    for (const { code, error } of [base64, empty]) {
      expect(error).toBeNull();
      expectParsable(code!);
    }
    expectLine(
      base64.code!,
      "// TODO: 步骤 1（act）无法自动映射：upload 含 base64 或超过 2000 字符的文件（a b.txt）——请在天枢内重放",
    );
    expectLine(
      empty.code!,
      "// TODO: 步骤 1（act）无法自动映射：upload 含内容为空的文件（a b.txt），须先在编辑器里补上内容——请在天枢内重放",
    );
  });

  it("文件名含孤立的 \\r / U+2028 / U+2029 → 占位注释仍单行、产物可解析（三种各占一个文件名；两条占位路径同此）", () => {
    // 三者都是 JS 的行终止符：不折掉的话 // 注释在文件名处截断，后半句成代码
    const names = ["a\rb.txt", "c\u2028d.txt", "e\u2029f.txt"];
    const base64 = build(upload(names.map((name) => ({ ...png, name }))));
    const empty = build(upload(names.map((name) => ({ name, content: "" }))));
    for (const { code, error } of [base64, empty]) {
      expect(error).toBeNull();
      expectParsable(code!);
    }
    expectLine(
      base64.code!,
      "// TODO: 步骤 1（act）无法自动映射：upload 含 base64 或超过 2000 字符的文件（a b.txt、c d.txt、e f.txt）——请在天枢内重放",
    );
    expectLine(
      empty.code!,
      "// TODO: 步骤 1（act）无法自动映射：upload 含内容为空的文件（a b.txt、c d.txt、e f.txt），须先在编辑器里补上内容——请在天枢内重放",
    );
  });

  it("空内容与 base64 / 超长并存 → 先报内容为空（守护用例，跑即绿）", () => {
    const { code, error } = build(
      upload([
        png,
        { name: "big.txt", content: "x".repeat(2001) },
        { name: "empty.txt", content: "" },
      ]),
    );
    expect(error).toBeNull();
    expectLine(
      code!,
      "// TODO: 步骤 1（act）无法自动映射：upload 含内容为空的文件（empty.txt），须先在编辑器里补上内容——请在天枢内重放",
    );
    expect(code).not.toContain("base64 或超过");
    expect(code).not.toContain("setInputFiles");
    expectParsable(code!);
  });
});

// PA 批 4c Task 2：expect 的两个事件断言（对话框 / 下载）读的是平台内的运行期
// 事件记录面，无逐字模板对应——注释占位（导出的最终形态）。
describe("spec-export expect 事件断言占位（PA 批 4c）", () => {
  const build = (stepsJson: string) =>
    buildSpecSource({ name: "t", baseUrl: null, stepsJson });

  it("expect dialog → 注释占位，产物里不出断言代码行，可解析", () => {
    const { code, error } = build(
      '[{"kind":"expect","matcher":"dialog","args":{"text":"确定删除"}}]',
    );
    expect(error).toBeNull();
    expectLine(
      code!,
      "// TODO: 步骤 1（expect）无法自动映射：dialog 对话框断言暂无导出模板——请在天枢内重放",
    );
    expect(code).not.toContain("await expect(");
    expectParsable(code!);
  });

  it("expect download → 注释占位，产物里不出断言代码行，可解析", () => {
    const { code, error } = build(
      '[{"kind":"expect","matcher":"download","args":{}}]',
    );
    expect(error).toBeNull();
    expectLine(
      code!,
      "// TODO: 步骤 1（expect）无法自动映射：download 下载断言暂无导出模板——请在天枢内重放",
    );
    expect(code).not.toContain("await expect(");
    expectParsable(code!);
  });
});

// PA 批 4c Task 7：act 带 dialog 的导出——动作行之前先挂 page.once 一次性监听
// （整步占位的不另出这一行）；expect dialog 缺 args.text 的占位原因指名缺参数
// （其余 dialog / download 断言照旧是上一组的注释占位）。
describe("spec-export 对话框的导出（PA 批 4c）", () => {
  const build = (stepsJson: string) =>
    buildSpecSource({ name: "t", baseUrl: null, stepsJson });
  const hint = (selector: string) => ({ by: "css", selector });

  it("act 带 dialog → 动作行之前一行 page.once（accept / dismiss 各断言），产物可解析", () => {
    const { code, error } = build(
      JSON.stringify([
        {
          kind: "act",
          action: "click",
          locators: [hint("#del")],
          dialog: "accept",
        },
        {
          kind: "act",
          action: "click",
          locators: [hint("#del")],
          dialog: "dismiss",
        },
        // 不带 dialog 的步骤不出监听行（产物与此前逐字一致）
        { kind: "act", action: "click", locators: [hint("#ok")] },
      ]),
    );
    expect(error).toBeNull();
    expectLine(code!, 'page.once("dialog", (dialog) => dialog.accept());');
    expectLine(code!, 'await page.locator("#del").click();');
    expectLine(code!, 'page.once("dialog", (dialog) => dialog.dismiss());');
    expectLine(code!, 'await page.locator("#ok").click();');
    // 监听行在该步动作行的前一行（该步代码行的最前面）
    const rows = code!.split("\n").map((row) => row.trim());
    const onceAt = rows.indexOf(
      'page.once("dialog", (dialog) => dialog.accept());',
    );
    const clickAt = rows.indexOf('await page.locator("#del").click();');
    expect(onceAt).toBeGreaterThanOrEqual(0);
    expect(onceAt).toBeLessThan(clickAt);
    expect(clickAt - onceAt).toBe(1);
    // dismiss 的监听行同样恰在其动作行（第二个 #del 点击）的前一行
    const dismissAt = rows.indexOf(
      'page.once("dialog", (dialog) => dialog.dismiss());',
    );
    const secondClickAt = rows.indexOf(
      'await page.locator("#del").click();',
      clickAt + 1,
    );
    expect(secondClickAt - dismissAt).toBe(1);
    // 只有带 dialog 的两步各出一行
    expect(code!.match(/page\.once\(/g)).toHaveLength(2);
    expectParsable(code!);
  });

  it("upload 整步占位时不另出对话框行", () => {
    const { code, error } = build(
      JSON.stringify([
        {
          kind: "act",
          action: "upload",
          locators: [hint("#files")],
          files: [
            { name: "p.png", content: "iVBORw0KGgo=", contentBase64: true },
          ],
          dialog: "accept",
        },
      ]),
    );
    expect(error).toBeNull();
    expectLine(
      code!,
      "// TODO: 步骤 1（act）无法自动映射：upload 含 base64 或超过 2000 字符的文件（p.png）——请在天枢内重放",
    );
    expect(code).not.toContain("page.once");
    expectParsable(code!);
  });

  it("expect dialog 缺 args.text → 占位原因指名缺参数", () => {
    const { code, error } = build(
      '[{"kind":"expect","matcher":"dialog","args":{}}]',
    );
    expect(error).toBeNull();
    expectLine(
      code!,
      "// TODO: 步骤 1（expect）无法自动映射：缺少断言参数 args.text——请在天枢内重放",
    );
    expect(code).not.toContain("暂无导出模板");
    expectParsable(code!);
  });
});

/** AI 判定批 4（AJ30 三处守的导出面，spec 2026-12-31-uitest-llm-judgment）：
 *  expect ai 走平台内的 judge 端口（LLM 判定），无逐字 Playwright 模板——
 *  一律注释占位；缺 prompt 的占位指名 args.prompt（与编辑器闸 / 发布闸
 *  同口径）。 */
describe("expect ai 断言（AI 判定批 4，导出占位）", () => {
  it("ai 断言 → 注释占位（judge 端口无逐字模板，带 prompt 也不导出代码行）", () => {
    const { code } = buildSpecSource({
      name: "t",
      baseUrl: null,
      stepsJson:
        '[{"kind":"expect","matcher":"ai","args":{"prompt":"页面显示登录成功"}}]',
    });
    expectLine(
      code,
      "// TODO: 步骤 1（expect）无法自动映射：ai 断言暂无导出模板——请在天枢内重放",
    );
    expect(code).not.toContain("toContainText");
    expectParsable(code);
  });

  it("ai 缺 prompt / 纯空白 prompt → 占位指名 args.prompt（不再说「暂无导出模板」）", () => {
    for (const args of ["{}", '{"prompt":"   "}']) {
      const { code } = buildSpecSource({
        name: "t",
        baseUrl: null,
        stepsJson: `[{"kind":"expect","matcher":"ai","args":${args}}]`,
      });
      expectLine(
        code,
        "// TODO: 步骤 1（expect）无法自动映射：缺少断言参数 args.prompt——请在天枢内重放",
      );
      expectParsable(code);
    }
  });
});
