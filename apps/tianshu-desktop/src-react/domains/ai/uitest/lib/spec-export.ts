// src-react/domains/ai/uitest/lib/spec-export.ts
/**
 * Playwright spec 导出（三期 Task 8，R39 逃生舱）：stepsJson → `.spec.ts`
 * 字符串的纯模板生成（零运行时依赖，输出即文本——调用方负责保存/复制）。
 *
 * 逃生舱口径（头注释同文随产物落盘）：
 * - 语义近似而非逐字等价：定位链只导出首个定位提示（driver resolveLocator
 *   的回退候选不导出）；文本断言导出为 toContainText（平台内子串包含语义）、
 *   url 断言导出为 toHaveURL 正则字面量（contains 子串语义）、visible 导出
 *   为 toBeVisible（平台内为「定位可解析」判定）；断言时序/重试语义以平台
 *   内重放为准；
 * - frames（PA2 批 2）：带 frame 路径的步骤逐层链出 .contentFrame()
 *   （frame 层与定位链同样只导出首个提示）；无 frames 的用例产物逐字不变；
 * - 登录态与凭据材料不随导出：测试体首行留占位注释，需登录的页面自行补齐；
 * - 视觉断言（expect matcher:screenshot）导出为 toHaveScreenshot 注释占位：
 *   导出物不带基线图，需先 `npx playwright test --update-snapshots` 捕获；
 * - 带 dialog 的动作（PA 批 4c）挂的是一次性 dialog 监听：某一步没等到框时，
 *   那一份监听会留到页面上的下一个对话框（平台内是按步作废加 10 秒留驻窗）
 *   ——导出物是近似，头注释注明（PA 批 4c 终审修复波，2026-12-16）；
 * - extract 步为 AI 语义抽取，无模板对应代码，同样注释占位留痕。
 *
 * 映射总表：goto→page.goto；act click/fill/select/press/hover→locator 同名
 * 方法、scroll→page.mouse.wheel；expect text/visible/url/value/count→
 * toContainText/toBeVisible/toHaveURL/toHaveValue/toHaveCount；wait selector/
 * url/timeout→locator.waitFor/page.waitForURL/page.waitForTimeout；
 * screenshot 步→page.screenshot(fullPage)。EN3/EN4（工程版批 1）新枚举
 * （expect attr/title/enabled/editable/checked、wait netMock/networkidle、
 * loop/branch 块 kind）暂无导出模板——一律注释占位（块语义与网络桩属
 * 平台内执行面，无逐字模板对应）；ai 断言（AI 判定批 4）同此——判定走
 * 平台内 judge 端口的 LLM 判定，导出物没有对应的逐字模板，注释占位。必需参数缺失（driver
 * REQUIRED_ARG_KEY 快速失败）与空串正则源（空正则字面量不可渲染）等
 * 不可映射步一律注释占位，产物在任意 schema 合法输入下均可解析。
 * PA 批 4a：act dblclick/check/uncheck→同名方法、rightclick→
 * click({ button: "right" }，timeout 并入同一对象)、drag→dragTo(目标，
 * 与源同 frames)、带 frames 的 scroll 先 hover 框内目标再 wheel。
 * PA 批 4b：act upload→setInputFiles（短文本内联成 name / mimeType /
 * buffer 三键的 payload；base64、超长、内容为空的整步注释占位）。
 * PA 批 4c：act 带 dialog→动作行之前先挂一次性监听 page.once("dialog")；
 * expect dialog/download→注释占位——两者依赖平台内的运行期记录，下载断言
 * 要与点击并发等待，没有逐字模板。
 */
import type {
  FramePath,
  LocatorChain,
  UitestStep,
} from "@tianshu/core/uitest/schema";
import type { UitestUploadFile } from "@tianshu/core/uitest/upload";
import { parseStepsOrError } from "./display";

/** 导出入口：用例名（test 标题）+ baseUrl（goto 相对地址基准）+ stepsJson */
export interface SpecExportInput {
  name: string;
  baseUrl?: string | null;
  stepsJson: string;
}

/** 生成结果：stepsJson 非法 → {code:null, error}（parseSteps 可读原因） */
export type SpecExportOutcome =
  { code: string; error: null } | { code: null; error: string };

/** 头注释五要点（逃生舱定位随产物落盘，测试钉住在场；一次性对话框监听
 *  的近似是 PA 批 4c 终审修复波补的） */
export const SPEC_HEADER_NOTE = {
  escapeHatch:
    "逃生舱定位：语义近似的起步模板，供脱离平台后在 Playwright 工程内继续维护",
  notVerbatim:
    "不承诺行为逐字等价：定位链只导出首个定位提示（回退候选不导出），断言时序与重试语义以平台内重放为准",
  noLoginMaterial:
    "登录态与凭据材料不随导出（测试体首行留占位注释，需登录的页面请自行补齐）",
  visualBaseline:
    "视觉断言步导出为注释占位：导出物不带基线图，先 `npx playwright test --update-snapshots` 捕获基线后再启用",
  dialogListener:
    "带 dialog 的动作挂的是一次性 dialog 监听——某一步没等到框时，那一份监听会留到页面上的下一个对话框（平台内是按步作废加 10 秒留驻窗）",
} as const;

/** 测试体首行占位注释（不导出登录材料，文案避开凭据域专有名词） */
export const LOGIN_PLACEHOLDER_NOTE =
  "登录态占位：平台内保存的登录材料不随导出，需登录的页面请自行补齐";

type GotoStep = Extract<UitestStep, { kind: "goto" }>;
type ActStep = Extract<UitestStep, { kind: "act" }>;
type ExtractStep = Extract<UitestStep, { kind: "extract" }>;
type ExpectStep = Extract<UitestStep, { kind: "expect" }>;
type WaitStep = Extract<UitestStep, { kind: "wait" }>;
type ScreenshotStep = Extract<UitestStep, { kind: "screenshot" }>;

/** 字符串字面量引号包装（JSON 转义即合法 TS 字面量，含引号/换行安全） */
const q = (text: string): string => JSON.stringify(text);

/** 多行文本收单行：折掉全部行终止符——\n、\r、U+2028、U+2029 在 JS 里
 *  都是行终止符，落进 // 注释会把后半句变成代码（note / schemaHint / 上传
 *  文件名落注释共用；CRLF 仍记一个空格） */
const oneline = (text: string): string =>
  text.replace(/\r?\n|[\r\u2028\u2029]/g, " ");

/** 正则字面量安全转义（含 / 与换行——url 子串常含路径分隔符） */
function escapeRegExp(text: string): string {
  return text
    .replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n");
}

/** 独占一个 options 位（click/hover/waitFor）：无 timeout 空参 */
function timeoutArg(timeoutMs?: number): string {
  return timeoutMs === undefined ? "" : `{ timeout: ${timeoutMs} }`;
}

/** 追加 options 位（goto/fill 与 expect 断言第二参）：无 timeout 空串 */
function timeoutOpt(timeoutMs?: number): string {
  return timeoutMs === undefined ? "" : `, { timeout: ${timeoutMs} }`;
}

/** 单 hint → 定位方法调用（不带作用域前缀）：只取首提示（回退候选不
 *  导出，头注释已注明） */
function hintCall(hint: LocatorChain[number]): string {
  switch (hint.by) {
    case "role":
      return hint.name === undefined
        ? `getByRole(${q(hint.role)})`
        : `getByRole(${q(hint.role)}, { name: ${q(hint.name)} })`;
    case "text":
      return `getByText(${q(hint.text)})`;
    case "label":
      return `getByLabel(${q(hint.label)})`;
    case "placeholder":
      return `getByPlaceholder(${q(hint.text)})`;
    case "testId":
      return `getByTestId(${q(hint.id)})`;
    case "css":
      return `locator(${q(hint.selector)})`;
  }
}

/** 定位作用域表达式：无 frames → page；带 frames → 逐层 .contentFrame()
 *  （与 driver 的 resolveScope 同写法，每层同样只取首提示） */
function scopeExpr(frames: FramePath | undefined): string {
  return (frames ?? []).reduce(
    (expr, level) =>
      level[0] === undefined
        ? expr
        : `${expr}.${hintCall(level[0])}.contentFrame()`,
    "page",
  );
}

/** 定位链 → locator 表达式；缺省/空链兜底 body（driver chainOrBody 同口径） */
function locatorExpr(
  chain: LocatorChain | undefined,
  frames?: FramePath,
): string {
  const hint = chain?.[0];
  const call = hint === undefined ? 'locator("body")' : hintCall(hint);
  return `${scopeExpr(frames)}.${call}`;
}

/** goto 地址解析：相对地址按 new URL(url, baseUrl) 解析（runner 同语义）；
 *  无 baseUrl 或解析失败原样导出（不静默拼地址，运行期语义与平台内一致失败） */
function resolveGotoUrl(
  url: string,
  baseUrl: string | null | undefined,
): string {
  try {
    return new URL(url, baseUrl ?? undefined).href;
  } catch {
    return url;
  }
}

function gotoLines(
  step: GotoStep,
  baseUrl: string | null | undefined,
): string[] {
  const url = resolveGotoUrl(step.url, baseUrl);
  return [`await page.goto(${q(url)}${timeoutOpt(step.timeoutMs)});`];
}

/** act 映射（PA 批 4c 起分两层）：动作行见 actActionLines；步骤带 dialog
 *  时动作行之前先出一次性对话框监听行（dialogListenerLine） */
function actLines(step: ActStep, index: number): string[] {
  const loc = locatorExpr(step.locators, step.frames);
  const arg = timeoutArg(step.timeoutMs);
  const opt = timeoutOpt(step.timeoutMs);
  const value = q(step.value ?? "");
  const lines = actActionLines(step, index, loc, arg, opt, value);
  const listener = dialogListenerLine(step, lines[0]);
  return listener === null ? lines : [listener, ...lines];
}

/** act 的对话框监听行（PA 批 4c）：null = 不出——步骤不带 dialog，或整步是
 *  注释占位（首行 // TODO，如不可内联的 upload——占位步没有会触发对话框的
 *  代码行）。出则先于该步全部代码行挂 page.once，与驱动「监听先于触发
 *  动作」同序；一次性监听是近似——没等到框的那一份会留到下一个对话框
 *  （驱动的策略按步作废） */
function dialogListenerLine(
  step: ActStep,
  firstLine: string | undefined,
): string | null {
  if (step.dialog === undefined || firstLine?.startsWith("// TODO") === true) {
    return null;
  }
  return `page.once("dialog", (dialog) => dialog.${step.dialog}());`;
}

/** act 动作映射（PA 批 4a 起含 dblclick / rightclick / check / uncheck /
 *  drag，PA 批 4b 起含 upload）：value 缺省空串（runner step.value ??
 *  "" 同口径）；scroll 像素量解析同 runner（Number(value || 400)，非数值
 *  兜底 400）；drag 的目标与源同一作用域表达式（共用步骤的 frames），
 *  同样只导首个提示；upload 走 uploadLines（短文本内联，其余整步占位） */
function actActionLines(
  step: ActStep,
  index: number,
  loc: string,
  arg: string,
  opt: string,
  value: string,
): string[] {
  switch (step.action) {
    case "click":
    case "dblclick":
    case "check":
    case "uncheck":
      return [`await ${loc}.${step.action}(${arg});`];
    case "rightclick": {
      const timeout =
        step.timeoutMs === undefined ? "" : `, timeout: ${step.timeoutMs}`;
      return [`await ${loc}.click({ button: "right"${timeout} });`];
    }
    case "hover":
      return [`await ${loc}.hover(${arg});`];
    case "fill":
      return [`await ${loc}.fill(${value}${opt});`];
    case "select":
      return [`await ${loc}.selectOption(${value}${opt});`];
    case "press":
      return [`await ${loc}.press(${value}${opt});`];
    case "drag":
      return [
        `await ${loc}.dragTo(${locatorExpr(step.to, step.frames)}${opt});`,
      ];
    case "scroll":
      return scrollLines(step, loc);
    case "upload":
      return uploadLines(step, index, loc);
  }
}

/** act scroll（PA 批 4a 进 frame）：不带 frames 只有滚轮一行（产物与此前
 *  逐字一致）；带 frames 先 hover 框内目标再滚轮（与驱动同序） */
function scrollLines(step: ActStep, loc: string): string[] {
  const raw = Number(step.value || 400);
  const wheel = `await page.mouse.wheel(0, ${Number.isFinite(raw) ? raw : 400});`;
  const framed = step.frames !== undefined && step.frames.length > 0;
  return framed ? [`await ${loc}.hover();`, wheel] : [wheel];
}

/** 导出里单个文件内联渲染的字符上限（按 JS 字符串长度）：超过它的与
 *  base64 一样整步注释占位——逃生舱模板不该被一份大文件撑成巨长字面量 */
export const SPEC_UPLOAD_INLINE_MAX = 2_000;

/** act upload（PA 批 4b）：文件全是上限内的非空纯文本才内联成 setInputFiles
 *  （payload 同驱动 uploadPayload 的键序，timeout 作第二参）；含 base64、
 *  超长或空内容的整步注释占位 */
function uploadLines(step: ActStep, index: number, loc: string): string[] {
  const files = step.files ?? [];
  const issue = uploadUnmappableReason(files);
  if (issue !== null) {
    return unmappedLines(step, index, issue);
  }
  return [
    `await ${loc}.setInputFiles([`,
    ...files.map(uploadPayloadLine),
    `]${timeoutOpt(step.timeoutMs)});`,
  ];
}

/** upload 整步不可内联的原因（null = 可内联）。空内容镜像驱动的快速失败
 *  （导出的脚本不上传 0 字节文件冒充成功），排在 base64 / 超长之前、只列
 *  内容为空的文件——它是回编辑器补得上内容的；base64 / 超长列全部文件名 */
function uploadUnmappableReason(files: UitestUploadFile[]): string | null {
  const empty = files.filter((file) => file.content.length === 0);
  if (empty.length > 0) {
    return `upload 含内容为空的文件（${uploadFileNames(empty)}），须先在编辑器里补上内容`;
  }
  const bulky = files.filter(
    (file) =>
      file.contentBase64 === true ||
      file.content.length > SPEC_UPLOAD_INLINE_MAX,
  );
  return bulky.length > 0
    ? `upload 含 base64 或超过 ${SPEC_UPLOAD_INLINE_MAX} 字符的文件（${uploadFileNames(files)}）`
    : null;
}

/** 文件名清单落注释（两条占位原因共用）：换行收单行——文件名可含换行
 *  （schema 只禁 / 与 \），原样落进 // 注释会把行截断、产物不可解析 */
function uploadFileNames(files: UitestUploadFile[]): string {
  return files.map((file) => oneline(file.name)).join("、");
}

/** 单个文件 → setInputFiles 的 payload 字面量（键序同驱动 uploadPayload：
 *  name / mimeType / buffer；不给 mimeType 不带该键——浏览器按扩展名推断；
 *  能内联的都是纯文本，buffer 恒按 utf8；行首两格让文件行比 await 语句深
 *  一层，组装时统一再加两格） */
function uploadPayloadLine(file: UitestUploadFile): string {
  const mime =
    file.mimeType !== undefined ? ` mimeType: ${q(file.mimeType)},` : "";
  const buffer = `buffer: Buffer.from(${q(file.content)}, "utf8")`;
  return `  { name: ${q(file.name)},${mime} ${buffer} },`;
}

/** 不可映射步占位（driver 快速失败镜像：不渲染代码行，注释留痕——
 *  防 schema 合法形态产出语法破损/静默错断言的 .spec.ts） */
function unmappedLines(
  step: UitestStep,
  index: number,
  reason: string,
): string[] {
  return [
    `// TODO: 步骤 ${index + 1}（${step.kind}）无法自动映射：${reason}——请在天枢内重放`,
  ];
}

/**
 * expect 必需 args 校验（driver REQUIRED_ARG_KEY 同口径）：缺失即占位
 * （平台内快速失败，导出不静默产出 "undefined" 断言）；url 额外拦空串
 * ——空正则字面量（`//`）是注释而非表达式，产物会语法破损。
 */
function expectRequiredArgIssue(step: ExpectStep): string | null {
  switch (step.matcher) {
    // dialog（PA 批 4c）与 text 同键：消息包含的必需 args.text
    case "text":
    case "dialog":
      return step.args.text === undefined ? "缺少断言参数 args.text" : null;
    case "url": {
      if (step.args.contains === undefined) {
        return "缺少断言参数 args.contains";
      }
      return String(step.args.contains) === ""
        ? "args.contains 为空串，正则字面量无法渲染"
        : null;
    }
    case "value":
      return step.args.value === undefined ? "缺少断言参数 args.value" : null;
    case "count":
      return step.args.expected === undefined
        ? "缺少断言参数 args.expected"
        : null;
    // 批 4（AI 判定）：ai 的必需 args.prompt——缺或纯空白都拦（编辑器闸
    // EXPECT_REQUIRED_KEYS.ai / 发布闸 aiPromptGate / 驱动侧 core 三处
    // 同口径）
    case "ai":
      return typeof step.args.prompt === "string" &&
        step.args.prompt.trim().length > 0
        ? null
        : "缺少断言参数 args.prompt";
    default:
      // 无必需键：visible 无参、download 的 name 可选（attr / title 等无模板的
      // matcher 直接落 expectLines 的占位，不查参数）；screenshot 已在
      // expectLines 入口截流
      return null;
  }
}

/** expect 视觉断言（R24）→ toHaveScreenshot 注释占位：导出物无基线图，
 *  先 --update-snapshots 捕获后启用；maxDiffRatio → maxDiffPixelRatio */
function screenshotExpectLines(step: ExpectStep, index: number): string[] {
  const raw = step.args.maxDiffRatio;
  const ratio = typeof raw === "number" && raw >= 0 && raw <= 1 ? raw : 0.02;
  const no = index + 1;
  return [
    `// 视觉断言步（第 ${no} 步）：基线图不随导出——先 \`npx playwright test --update-snapshots\` 捕获基线后启用下行`,
    `// await expect(page).toHaveScreenshot("step-${no}.png", { maxDiffPixelRatio: ${ratio} });`,
  ];
}

/** expect 五定向映射（not 反转 → .not.；必需 args 缺失/空正则源 → 占位） */
function expectLines(step: ExpectStep, index: number): string[] {
  if (step.matcher === "screenshot") {
    return screenshotExpectLines(step, index);
  }
  const issue = expectRequiredArgIssue(step);
  if (issue !== null) {
    return unmappedLines(step, index, issue);
  }
  const loc = locatorExpr(step.locators, step.frames);
  const dot = step.not === true ? ".not." : ".";
  const opt = timeoutOpt(step.timeoutMs);
  switch (step.matcher) {
    case "text":
      return [
        `await expect(${loc})${dot}toContainText(${q(String(step.args.text))}${opt});`,
      ];
    case "visible":
      return [
        `await expect(${loc})${dot}toBeVisible(${timeoutArg(step.timeoutMs)});`,
      ];
    case "url":
      return [
        `await expect(page)${dot}toHaveURL(/${escapeRegExp(String(step.args.contains))}/${opt});`,
      ];
    case "value":
      return [
        `await expect(${loc})${dot}toHaveValue(${q(String(step.args.value))}${opt});`,
      ];
    case "count": {
      const raw = Number(step.args.expected);
      const expected = Number.isFinite(raw) ? raw : 0;
      return [`await expect(${loc})${dot}toHaveCount(${expected}${opt});`];
    }
    // EN4 五属性态（工程版批 1 编译闭合）：执行面批 2 落地后若成模板
    // （toHaveAttribute/toHaveTitle/toBeEnabled/toBeEditable/toBeChecked）
    // 再扩真映射，本批注释占位
    case "attr":
      return unmappedLines(step, index, "attr 属性断言暂无导出模板");
    case "title":
      return unmappedLines(step, index, "title 标题断言暂无导出模板");
    // PA 批 4c：对话框 / 下载断言读平台内的运行期事件记录面，无逐字模板
    // 对应——注释占位
    case "dialog":
      return unmappedLines(step, index, "dialog 对话框断言暂无导出模板");
    case "download":
      return unmappedLines(step, index, "download 下载断言暂无导出模板");
    // 批 4（AI 判定）：ai 断言走平台内的 judge 端口（LLM 判定——prompt /
    // 总闸 / 模型选择都在平台内），无逐字 Playwright 模板——注释占位
    case "ai":
      return unmappedLines(step, index, "ai 断言暂无导出模板");
    case "enabled":
    case "editable":
    case "checked":
      return unmappedLines(step, index, `${step.matcher} 属性断言暂无导出模板`);
  }
}

/** extract 步注释占位：AI 语义抽取无模板对应代码，name/schemaHint 留痕 */
function extractLines(step: ExtractStep, index: number): string[] {
  const no = index + 1;
  return [
    `// 抽取步（第 ${no} 步「${oneline(step.name)}」）：AI 语义抽取无模板对应代码——请按 schemaHint「${oneline(step.schemaHint)}」人工改为页面读取逻辑`,
  ];
}

/** wait 三态：url 缺失/空串占位（空正则字面量 `//` 会破损产物） */
function waitLines(step: WaitStep, index: number): string[] {
  switch (step.for) {
    case "selector":
      return [
        `await ${locatorExpr(step.locators, step.frames)}.waitFor(${timeoutArg(step.timeoutMs)});`,
      ];
    case "url": {
      if (step.url === undefined) {
        return unmappedLines(step, index, "缺少 url 字段");
      }
      if (step.url === "") {
        return unmappedLines(step, index, "url 为空串，正则字面量无法渲染");
      }
      return [
        `await page.waitForURL(/${escapeRegExp(step.url)}/${timeoutOpt(step.timeoutMs)});`,
      ];
    }
    case "timeout":
      return [`await page.waitForTimeout(${step.ms ?? 0});`];
    // EN4 两新态（工程版批 1 编译闭合）：netMock 属平台内网络桩执行面、
    // networkidle 在导出环境不可控——均注释占位
    case "netMock":
    case "networkidle":
      return unmappedLines(
        step,
        index,
        `wait ${step.for} 暂无导出模板（平台内执行面语义）`,
      );
  }
}

/** screenshot 存证步：page.screenshot fullPage（runner 同语义），note 留注释 */
function screenshotLines(step: ScreenshotStep, index: number): string[] {
  const no = index + 1;
  const note =
    step.note !== undefined ? [`// 截图存证：${oneline(step.note)}`] : [];
  return [
    ...note,
    `await page.screenshot({ path: "step-${no}.png", fullPage: true });`,
  ];
}

/** 逐 kind 分发（行不带缩进，组装时统一加两格） */
function renderStep(
  step: UitestStep,
  index: number,
  baseUrl: string | null | undefined,
): string[] {
  switch (step.kind) {
    case "goto":
      return gotoLines(step, baseUrl);
    case "act":
      return actLines(step, index);
    case "expect":
      return expectLines(step, index);
    case "extract":
      return extractLines(step, index);
    case "wait":
      return waitLines(step, index);
    case "screenshot":
      return screenshotLines(step, index);
    // EN3 块 kind（工程版批 1 编译闭合）：loop/branch 块语义依赖平台内
    // 变量池与执行面，无逐字模板对应——注释占位
    case "loop":
      return unmappedLines(step, index, "loop 块循环语义属平台内执行面");
    case "branch":
      return unmappedLines(step, index, "branch 条件分支语义属平台内执行面");
  }
}

/** 头注释块（逃生舱五要点，凭据域专有名词不入文案） */
function headerComment(): string[] {
  return [
    "/**",
    " * 天枢 UI 测试用例导出（R39 逃生舱模板，纯模板生成零依赖）：",
    ` * - ${SPEC_HEADER_NOTE.escapeHatch}`,
    ` * - ${SPEC_HEADER_NOTE.notVerbatim}`,
    ` * - ${SPEC_HEADER_NOTE.noLoginMaterial}`,
    ` * - ${SPEC_HEADER_NOTE.visualBaseline}`,
    ` * - ${SPEC_HEADER_NOTE.dialogListener}`,
    " */",
  ];
}

/**
 * stepsJson → `.spec.ts` 字符串：parseSteps 校验失败返回 error 面（可读
 * 原因直通 toast）；成功拼头注释 + import + test 骨架（用例名 JSON 转义
 * 落标题）+ 登录态占位注释 + 逐步映射（行统一两格缩进）。
 */
export function buildSpecSource(input: SpecExportInput): SpecExportOutcome {
  const parsed = parseStepsOrError(input.stepsJson);
  if (parsed.steps === null) {
    return { code: null, error: parsed.error };
  }
  const body = parsed.steps.flatMap((step, index) =>
    renderStep(step, index, input.baseUrl),
  );
  const lines = [
    ...headerComment(),
    "",
    'import { expect, test } from "@playwright/test";',
    "",
    `test(${q(input.name)}, async ({ page }) => {`,
    `  // ${LOGIN_PLACEHOLDER_NOTE}`,
    ...body.map((line) => `  ${line}`),
    "});",
    "",
  ];
  return { code: lines.join("\n"), error: null };
}
