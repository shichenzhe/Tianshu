# uitest 工程版批 4（EN12 视觉增强）实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** expect screenshot 三段增强——元素级截图（locatorScreenshot）、mask 涂色（maskLocators）、多 viewport 基线文件名（step-\<n\>@\<w\>x\<h\>.png，老基线零迁移回退）。

**Architecture:** core 只加纯函数与 driver 可选接口（schema maskLocators 平级字段 / visual.ts maskRegions+readPngSize+baselineFileName / UitestDriver 两可选成员 / runner 视觉分支改造）；文件 IO 落点全在宿主——桌面 makeReplayVisual/makeCaptureVisual/setBaseline 与 server makeServerVisualContext 同构改文件名规则；save_case 验证重放顺手补 viewport 透传（EN6 消费缺口，多 viewport 基线的必炸前置）。

**Tech Stack:** TypeScript、pngjs ^7（core 已有）、pixelmatch ^5.3.0（不动）、Playwright boundingBox/screenshot（locator 可选面）、Vitest（core/desktop）、Jest（server）、E2E test:e2e:uitest。

**Spec:** docs/superpowers/specs/2026-12-07-uitest-engineering-design.md §5 EN12（:140-144）

## Global Constraints

- **基线 commit**：main @646bcc1d（批 3 已合并）。本批基座：core 视觉比对 visual.ts compareVisual 三态判别联合不动接口；VisualContext（loadBaseline/saveBaseline/saveDiff）**接口签名零改动**（spec 明言「core 接口零改动，落点全在宿主」）
- **类型环境**：vitest/eslint 均不查类型——每任务收尾必须独立跑 typecheck（core: `npm --prefix packages/tianshu-core run build`；desktop: `npm run typecheck -w apps/tianshu-desktop`；server: `npm run build -w apps/tianshu-server`）。管道尾退出码坑：测试命令文件重定向取真实退出码
- **UitestDriver 成员语法**：接口方法一律**方法签名语法**（箭头属性语法炸真身可赋值性——strictFunctionTypes 无方法双变豁免，批 2 教训）
- **PlaywrightLocatorLike 扩容用可选成员**：`screenshot?` / `boundingBox?` 照 ariaSnapshot? 可选先例（替身 page 不实现不炸）；真身实现里 undefined → 指名 throw
- **core 零新文件**：maskRegions/readPngSize/baselineFileName 全落 visual.ts（既有文件），E2E core-shim copyCoreFile 清单零改动
- **工具注册数不变**：批 4 不加会话工具，uitest-tools.test.ts 形状断言与 collect-tools-exclusion.test.ts 计数断言不动
- **依赖分区铁律**：desktop 不加 pngjs 依赖（readPngSize 在 core，桌面经 alias import core 即得）
- **E2E 环境**：跑 test:e2e:uitest 用 node 22（`export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"`）；worktree .native-node 若为 node-26 副本/软链，E2E 前须本地装 node-22 副本（照批 3 task-6 先例，复原命令留报告）；desktop 全量 vitest 用 node 26（.native-node 主树 ABI 147）
- **挂账边界**：P2-2 aria 时序归批 5 不入本批；P3-4 body 保真度不属本批域保持挂账；批 3 语义裁定终态（configJson 三态/netMocks 透传/heal 判定/归属预检/labeled 拷贝）勿翻案
- **worktree server jest 环境三补**：node_modules 软链主树 + 根 @tianshu/core|protocol 软链改指 worktree packages + relay-admin prisma:generate:ra（Task 4 dispatch 时附）
- **基线语义守恒**：老基线 `step-<n>.png` 永不迁移不改名；读侧新名 miss → 旧名回退；写侧（saveBaseline/setBaseline）一律落新名 `step-<n>@<w>x<h>.png`

## 批内裁定（spec 文字与 schema 现状的落位收口）

1. **maskLocators 落位**：spec 写 `args.maskLocators?: LocatorChain[]`，但 schema args 类型是 `Record<string, string | number>` 装不下结构化数组——落位为 expect 臂**平级可选字段** `maskLocators?: LocatorChain[]`（与 locators 同位，zod `z.array(locatorHintSchema).optional()`）。spec 文字视为示意，语义不变（expect 步参数）。非 screenshot matcher 的步带 maskLocators 不报错（schema 透传，执行面按「仅视觉步消费」静默忽略——与 locators 在 text matcher 上的既有宽容一致）
2. **mask 矩形来源**：spec 只言明「比对前涂纯色（core 纯函数）」，矩形坐标必须来自 driver——UitestDriver 加**两个可选成员**（spec 只命名了 locatorScreenshot）：`locatorScreenshot?(chain): Promise<Buffer>`（元素级截图）与 `locatorRects?(chains): Promise<MaskRect[]>`（页面坐标矩形，逐链 boundingBox；链未命中/不可见 throw）。两成员均为可选（替身友好，照 network?/ariaSnapshot? 先例）；缺失时对应能力 failed 指名文案
3. **mask 涂色纯黑 rgb(0,0,0)**（spec 未指定色——最简单可预测）；maskRegions 对每矩形与图框求交（clip），负坐标/越界安全裁掉
4. **元素级 + mask 组合坐标系**：locatorRects 一次传 `[...(elChain ? [elChain] : []), ...maskChains]` 按序返回；元素级时 maskRect 平移换算（r.x - elRect.x, r.y - elRect.y）再涂——mask 语义按「截图坐标系」解析，全页步用页面坐标、元素步用相对坐标
5. **错误分类**：mask rects 取值失败 → **failed**（配置/页面面，进 heal——批 3 自愈上下文有 aria 可修定位链）；元素级 locatorScreenshot 抛错 → **failed**（定位面故障非基建）；viewportScreenshot 抛错维持 **error**（基建面，现款不动）。实现面：大 catch 按取图通道分流（viaLocator flag），mask rects 段独立 try 前置
6. **多 viewport 文件名**：`step-<n>@<w>x<h>.png` 格式单源 core 导出 `baselineFileName(stepIndex, viewport)`；「实际生效 viewport」桌面 = `cfg?.viewport ?? CONTEXT_VIEWPORT`（与 openEphemeral :183 `o.viewport ?? CONTEXT_VIEWPORT` 同源同值）；server 恒 `CONTEXT_VIEWPORT`（server 无 cfg.viewport 通道，executor :136 常量）。元素级与多 viewport 正交：元素级不改变「一步一断言」基线组织（spec :142「基线路径不变」指组织结构），文件名规则统一按本条
7. **setBaseline 落新名按「未来重放读的名」**（**Task 3 review P1-1 机制修订**——初版按 PNG 实际尺寸命名在元素级步交叉出孤儿名：元素图尺寸=元素框，落 `@<元素宽>x<元素高>` 名读侧永查不到，bless 静默无效；根因是混淆「文件名=viewport 归属键」与「文件内容尺寸」——基线文件名只是归属键，actual 与 baseline 的内容尺寸比对由 compareVisual 的 size_mismatch 语义承担）：落盘名 = `baselineFileName(stepNo, caseCfg?.viewport ?? CONTEXT_VIEWPORT)`（caseCfg 从 run.caseId 经 getCase 解析 configJson；与 loadBaseline 读侧名同源同规则）；旧名文件不删（零破坏）。server 无 setBaseline 通道（grep 证实）无需对应
8. **save_case 验证重放 viewport 透传**：现款 openEphemeral（uitest-tools.ts:1047）不传 viewport——caseCfg.viewport 配置的用例在保存冒烟恒 1280×720 跑，replayCase 却按 configJson.viewport 跑 → 基线尺寸必然 size_mismatch（EN6 消费缺口，多 viewport 基线放大为必炸）。本批补 `...(caseCfg?.viewport !== undefined ? { viewport: caseCfg.viewport } : {})`，与 replayCase（uitest-ipc.ts:684）同构
9. **capture 视觉 ctx 装配顺序**：makeCaptureVisual 需要 caseCfg.viewport，而现款 caseCfg 解析（uitest-tools.ts:1040-1042）在视觉 ctx 装配（:1016-1020）之后——实现时将 caseCfg 解析提前到视觉 ctx 装配之前（parseCaseConfig 纯函数无副作用，提前安全）
10. **「已捕获基线」语义不变**：baseline null → saveBaseline（涂色后图）+ passed；元素级捕获的基线即元素图，重放比对对象同为元素图——R28 尺寸检查与 R29①「设为新基线」链天然自洽，setBaseline 面仅改落盘名（裁定 7），门控逻辑零改动

---

### Task 0: 契约核查（只读）

**Files:** 只读核查，无修改。

**Interfaces:**
- Consumes: 批内裁定 1-10 与侦察结论
- Produces: 逐项实况核验表（偏差即申报，不许静默采信 plan 数值）

- [ ] **Step 1: 核查以下 10 项实况，逐项记录文件:行号与现状**

1. schema.ts expect 臂（:188-210 区）与 args 类型 `Record<string, string|number>`；UitestStep 类型 expect 臂有无 maskLocators
2. runner.ts VisualContext 接口（:112-117）签名；UitestDriver 现态成员数（七必选+三可选）；runVisualExpect（:281-336）现款错误分类（actual===undefined → error）
3. visual.ts 现有导出（compareVisual/VisualCompareInput/VisualCompareResult）——批 4 新增不与其冲突
4. playwright-driver.ts PlaywrightLocatorLike 成员表（:42-55）与 resolveLocator（:220-235）/chainOrBody（:237-240）可复用面；makePlaywrightDriver 返回对象结构（:726 起）
5. uitest-ipc.ts makeReplayVisual（:362-395）基线路径拼接（:370）与调用点（:718）；setBaseline 落盘（:1155）
6. uitest-browser.ts CONTEXT_VIEWPORT（:51）导出与 openEphemeral viewport 缺省（:183）
7. uitest-tools.ts makeCaptureVisual（:178-220）基线路径单源（:197）与调用点（:1016-1020）；caseCfg 解析位（:1040-1042）；save_case openEphemeral 调用（:1047-1049）无 viewport 键
8. uitest-executor.service.ts CONTEXT_VIEWPORT（:136）与 makeServerVisualContext（:189-230）基线路径（:199-201）；grep setBaseline 证实 server 无此通道
9. desktop 测试锚点：uitest-ipc.test.ts / uitest-tools.test.ts 既有视觉相关用例的位置与替身形态（真库不可行两路替身法）
10. core 测试锚点：schema.test.ts / visual.test.ts / runner.test.ts / playwright-driver.test.ts 既有视觉/mask 相关段与替身 driver 形态

- [ ] **Step 2: 写核查报告（.superpowers/sdd/2026-12-08-uitest-engineering-batch4/task-0-report.md），偏差逐条申报**

- [ ] **Step 3: 无代码，无 commit**

---

### Task 1: core 纯函数面——schema maskLocators + visual.ts 三导出

**Files:**
- Modify: `packages/tianshu-core/src/uitest/schema.ts`（expect 臂两处：类型接口 + zod）
- Modify: `packages/tianshu-core/src/uitest/visual.ts`（新增三导出）
- Test: `packages/tianshu-core/src/uitest/schema.test.ts`、`packages/tianshu-core/src/uitest/visual.test.ts`

**Interfaces:**
- Consumes: locatorHintSchema（schema.ts 既有）；PNG（pngjs 既有 dep）
- Produces（Task 2/3/4 依赖，签名逐字）:
  - `UitestStep` expect 臂新字段 `maskLocators?: LocatorChain[]`（类型+zod 双落）
  - `interface MaskRect { x: number; y: number; width: number; height: number }`
  - `function baselineFileName(stepIndex: number, viewport: { width: number; height: number }): string` → `step-<n>@<w>x<h>.png`
  - `function readPngSize(png: Buffer): { width: number; height: number }`（IHDR offset 16/20，非 PNG throw）
  - `function maskRegions(png: Buffer, rects: MaskRect[]): Buffer`（涂黑 rgb(0,0,0)，与图框求交 clip）

- [ ] **Step 1: 写失败测试（visual.test.ts）**

```ts
import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { baselineFileName, maskRegions, readPngSize } from "./visual";

function makePng(w: number, h: number, rgb: [number, number, number]): Buffer {
  const img = new PNG({ width: w, height: h });
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = rgb[0];
    img.data[i + 1] = rgb[1];
    img.data[i + 2] = rgb[2];
    img.data[i + 3] = 255;
  }
  return PNG.sync.write(img);
}

describe("baselineFileName", () => {
  it("按 step-<n>@<w>x<h>.png 拼接", () => {
    expect(baselineFileName(3, { width: 1280, height: 720 })).toBe(
      "step-3@1280x720.png",
    );
  });
});

describe("readPngSize", () => {
  it("读 IHDR 宽高（零解码）", () => {
    const png = makePng(320, 200, [255, 0, 0]);
    expect(readPngSize(png)).toEqual({ width: 320, height: 200 });
  });
  it("非 PNG 数据 throw", () => {
    expect(() => readPngSize(Buffer.from("not a png"))).toThrow(/PNG/);
  });
});

describe("maskRegions", () => {
  it("矩形内涂黑，矩形外保持原色", () => {
    const png = makePng(4, 4, [255, 255, 255]);
    const out = maskRegions(png, [{ x: 1, y: 1, width: 2, height: 1 }]);
    const img = PNG.sync.read(out);
    // (0,0) 保持白
    expect(img.data[0]).toBe(255);
    // (1,1) 涂黑
    const idx = (4 * 1 + 1) << 2;
    expect(img.data[idx]).toBe(0);
    expect(img.data[idx + 1]).toBe(0);
    expect(img.data[idx + 2]).toBe(0);
    // alpha 不动
    expect(img.data[idx + 3]).toBe(255);
  });
  it("负坐标与越界矩形 clip 安全（不炸不涂出界）", () => {
    const png = makePng(4, 4, [255, 255, 255]);
    const out = maskRegions(png, [
      { x: -2, y: -2, width: 4, height: 4 },
      { x: 3, y: 3, width: 10, height: 10 },
    ]);
    const img = PNG.sync.read(out);
    // (0,0) 被第一个矩形涂黑（交集部分）
    expect(img.data[0]).toBe(0);
    // (3,3) 被第二个矩形涂黑
    const idx = (4 * 3 + 3) << 2;
    expect(img.data[idx]).toBe(0);
  });
  it("空矩形数组返回等效图（可解码且尺寸不变）", () => {
    const png = makePng(4, 4, [10, 20, 30]);
    const img = PNG.sync.read(maskRegions(png, []));
    expect(img.width).toBe(4);
    expect(img.height).toBe(4);
    expect(img.data[0]).toBe(10);
  });
});
```

- [ ] **Step 2: schema.test.ts 失败测试——expect 臂 maskLocators 透传**

```ts
it("expect 臂 maskLocators 结构化数组透传（EN12 批 4）", () => {
  const step = {
    kind: "expect",
    matcher: "screenshot",
    args: {},
    maskLocators: [{ by: "css", selector: ".timestamp" }],
  };
  const parsed = uitestStepSchema.parse(step);
  expect(parsed).toEqual(step);
});
```

（锚定 schema.test.ts 既有 import 形态与 describe 归组，implementer 以实况为准。**注意（Task 0 核查点 10）**：`uitestStepSchema` 是 schema.ts :167 **模块私有 const（未 export）**——测试须经既有 `parseSteps(JSON.stringify(step))` 形态校验（schema.test.ts 既有用法），不得直接 import。）

- [ ] **Step 3: 跑测试确认失败**

```bash
cd packages/tianshu-core && npx vitest run src/uitest/visual.test.ts src/uitest/schema.test.ts > /tmp/b4-t1.log 2>&1; echo "exit=$?"
```

Expected: FAIL（maskRegions/baselineFileName/readPngSize 未导出；maskLocators parse 后丢失）

- [ ] **Step 4: 实现——visual.ts 三导出（追加在文件尾，头注释补一行批 4 记录）**

```ts
/** EN12 mask/多 viewport（工程版批 4）：坐标矩形（Playwright boundingBox
 * 形状；元素级坐标系平移换算在 runner，本函数只按入参涂色） */
export interface MaskRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 多 viewport 基线文件名单源（EN12）：step-<n>@<w>x<h>.png——宿主四处
 * （makeReplayVisual/makeCaptureVisual/makeServerVisualContext/setBaseline）
 * 经此拼接，杜绝格式漂移 */
export function baselineFileName(
  stepIndex: number,
  viewport: { width: number; height: number },
): string {
  return `step-${stepIndex}@${viewport.width}x${viewport.height}.png`;
}

/** PNG IHDR 尺寸读取（零解码）：签名 8B + 长度 4B + "IHDR" 4B 后即宽高
 * （offset 16/20，big-endian uint32）——setBaseline 落新名按实际尺寸消费 */
export function readPngSize(png: Buffer): { width: number; height: number } {
  if (png.length < 24 || png.readUInt32BE(12) !== 0x49484452) {
    throw new Error("非 PNG 数据（IHDR 缺失）");
  }
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}

/** mask 涂色纯黑（裁定 3：最简单可预测） */
const MASK_RGB = [0, 0, 0] as const;

/**
 * mask 涂色（EN12，纯函数）：逐矩形与图框求交（clip——负坐标/越界安全
 * 裁掉）后涂纯黑，alpha 保持原值。返回重编码 Buffer（visual 步低频，
 * 双编解码损耗接受——不改 compareVisual 接口，捕获与比对两侧同一语义：
 * 基线即涂色图，重放 actual 亦涂色图）。
 */
export function maskRegions(png: Buffer, rects: MaskRect[]): Buffer {
  const img = PNG.sync.read(png);
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x));
    const y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(img.width, Math.ceil(r.x + r.width));
    const y1 = Math.min(img.height, Math.ceil(r.y + r.height));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = (img.width * y + x) << 2;
        img.data[idx] = MASK_RGB[0];
        img.data[idx + 1] = MASK_RGB[1];
        img.data[idx + 2] = MASK_RGB[2];
      }
    }
  }
  return PNG.sync.write(img);
}
```

- [ ] **Step 5: 实现——schema.ts expect 臂双落**

类型接口 expect 臂（locators 字段后）加：

```ts
      /** EN12 mask（工程版批 4）：比对前涂黑区域的定位链——args 装不下
       * 结构化数组，平级字段落位（plan 裁定 1）；仅 matcher=screenshot
       * 有语义，其余 matcher 执行面静默忽略（照 locators 宽容先例） */
      maskLocators?: LocatorChain[];
```

zod expect 臂（`locators: z.array(locatorHintSchema).optional(),` 后）加（**Task 2 review P1-1 勘正**：maskLocators 是 `LocatorChain[]` = 链**数组**（LocatorHint[][]，每链一个涂色区域）——双层 z.array，min(1) fail-fast：空数组 ≡ 缺席不落键、空链早拒绝（resolveLocator 空链必 throw），显式配置了 mask 却不生效比忘配更危险）：

```ts
      maskLocators: z.array(z.array(locatorHintSchema).min(1)).min(1).optional(),
```

zod 上的注释已说明 screenshot 三期语义——在其下追加一行：`// maskLocators（批 4 EN12）：涂黑区域定位链，schema 只透传`。

- [ ] **Step 6: 跑测试确认通过 + core build（typecheck 独立跑）**

```bash
cd packages/tianshu-core && npx vitest run src/uitest/visual.test.ts src/uitest/schema.test.ts > /tmp/b4-t1b.log 2>&1; echo "exit=$?"
npm --prefix packages/tianshu-core run build > /tmp/b4-t1c.log 2>&1; echo "exit=$?"
```

Expected: 全 PASS + build exit 0

- [ ] **Step 7: Commit**

```bash
git add packages/tianshu-core/src/uitest/schema.ts packages/tianshu-core/src/uitest/visual.ts packages/tianshu-core/src/uitest/schema.test.ts packages/tianshu-core/src/uitest/visual.test.ts
git commit -m "feat(uitest): 批4 core 纯函数面——schema maskLocators 平级字段 + visual maskRegions/readPngSize/baselineFileName"
```

---

### Task 2: core 执行面——UitestDriver 两可选成员 + playwright-driver 实现 + runVisualExpect 改造

**Files:**
- Modify: `packages/tianshu-core/src/uitest/runner.ts`（UitestDriver 接口 + runVisualExpect + 头注释）
- Modify: `packages/tianshu-core/src/uitest/playwright-driver.ts`（PlaywrightLocatorLike 可选成员 + makePlaywrightDriver 两实现）
- Test: `packages/tianshu-core/src/uitest/runner.test.ts`、`packages/tianshu-core/src/uitest/playwright-driver.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `MaskRect` / `maskRegions` / `LocatorChain`（schema 既有）；resolveLocator（playwright-driver :220-235 既有）
- Produces（Task 3/4/6 依赖）:
  - `UitestDriver` 新可选成员 `locatorScreenshot?: (chain: LocatorChain) => Promise<Buffer>`、`locatorRects?: (chains: LocatorChain[]) => Promise<MaskRect[]>`（头注释「七必选+五可选」）
  - runVisualExpect 语义终态：元素级（locators 非空）走 locatorScreenshot；maskLocators 非空先取 rects（前置段独立 try）再涂色；错误分类按裁定 5

- [ ] **Step 1: 写失败测试（runner.test.ts 视觉分支新用例）**

```ts
it("EN12 元素级：expect screenshot 带 locators 走 locatorScreenshot 捕获与比对", async () => {
  // 替身 driver：viewportScreenshot 记录调用（断言未被触达），
  // locatorScreenshot 返回 40×30 纯色图
  const step: UitestStep = {
    kind: "expect",
    matcher: "screenshot",
    locators: [{ by: "css", selector: "#card" }],
    args: {},
  };
  // 首跑：基线 null → saveBaseline 收到元素图（40×30），passed「已捕获基线」
  // 二跑：loadBaseline 返回同图 → pass
  // 三跑：返回异色图且 maxDiffRatio 0 → failed「视觉基线不一致」
  // 断言点：saveBaseline 收到的 png 解码尺寸 40×30（元素图非视口图）；
  // viewportScreenshot 调用计数 0
});

it("EN12 driver 缺 locatorScreenshot → failed 指名文案", async () => {
  // 替身 driver 无 locatorScreenshot 成员、步骤带 locators
  // 断言 failed + 文案含「元素级截图」
});

it("EN12 mask：maskRegions 涂色后比对（actual 与基线均涂色）", async () => {
  // 替身 driver：viewportScreenshot 返回白底图 + 右下角动态色块（每次调用色值不同）；
  // locatorRects 返回动态色块矩形；步骤 maskLocators 非空
  // 首跑捕获基线（涂色后）；二跑色块变色 → 仍 pass（涂黑后无差异）
  // 对照组：同替身无 maskLocators → 二跑 failed diff
});

it("EN12 mask rects 取值失败 → failed（不 error）", async () => {
  // 替身 driver locatorRects throw「定位链未命中」
  // 断言 status failed（非 error——heal 链语义）+ 文案含「mask」
});

it("EN12 driver 缺 locatorRects → failed 指名文案", async () => {
  // 替身 driver 无 locatorRects、步骤 maskLocators 非空
  // 断言 failed + 文案含「mask 定位」
});

it("EN12 viewportScreenshot 抛错维持 error（基建面现款不动）", async () => {
  // 无 locators 无 maskLocators，viewportScreenshot throw
  // 断言 status error——回归守卫
});
```

（测试体按 brief 语义展开为完整断言——替身 driver 形态照 runner.test.ts 既有视觉段先例；上述为断言要点非逐字代码。）

- [ ] **Step 2: 写失败测试（playwright-driver.test.ts）**

```ts
it("locatorScreenshot：resolveLocator 命中后 locator.screenshot()", async () => {
  // 替身 page：locator 返回带 screenshot 的 locator mock
  // 断言返回 Buffer 且 screenshot 以无参调用
});
it("locatorScreenshot：locator 无 screenshot 面 → throw 指名", async () => {
  // 替身 locator 不带 screenshot（可选成员缺省）
  // 断言 throw /元素级截图/
});
it("locatorRects：逐链 boundingBox 页面坐标", async () => {
  // 两链各返回 {x,y,width,height}
  // 断言按序返回两矩形
});
it("locatorRects：boundingBox null（不可见）→ throw 指名", async () => {
  // 断言 throw /不可见或未挂载/
});
```

- [ ] **Step 3: 跑测试确认失败**

```bash
cd packages/tianshu-core && npx vitest run src/uitest/runner.test.ts src/uitest/playwright-driver.test.ts > /tmp/b4-t2.log 2>&1; echo "exit=$?"
```

Expected: FAIL

- [ ] **Step 4: 实现——runner.ts**

UitestDriver 接口（viewportScreenshot 后、network? 前）加两成员（**方法签名语法**）：

```ts
  /**
   * EN12 元素级截图（工程版批 4，可选面）：定位链解析后对元素截图
   * （scrollIntoView 真身自带）——expect screenshot 带 locators 时视觉
   * 分支消费；缺失时视觉步 failed 指名（照 ariaSnapshot? 先例）
   */
  locatorScreenshot?(chain: LocatorChain): Promise<Buffer>;
  /**
   * EN12 mask 定位框（工程版批 4，可选面）：逐链页面坐标矩形（链未命中
   * /元素不可见 throw）——maskLocators 涂色矩形源；缺失时 mask 步 failed
   * 指名
   */
  locatorRects?(chains: LocatorChain[]): Promise<MaskRect[]>;
```

头注释「七必选+三可选」改「七必选+五可选」（加 locatorScreenshot?/locatorRects? 并各一行语义）。

runVisualExpect 改造——取图段（`actual = await limit(driver.viewportScreenshot());` 处）替换为：

```ts
  const elChain =
    step.locators !== undefined && step.locators.length > 0
      ? step.locators
      : undefined;
  const maskChains = step.maskLocators ?? [];
  // mask 矩形前置段（裁定 5：配置/页面面失败 failed 不 error——比对前置
  // 面独立 try，不进大 catch 的基建分类）
  let maskRects: MaskRect[] = [];
  let elRect: MaskRect | undefined;
  if (maskChains.length > 0) {
    if (driver.locatorRects === undefined) {
      return finish("failed", "driver 未提供 mask 定位框能力（locatorRects）");
    }
    try {
      const allRects = await limit(
        driver.locatorRects([...(elChain !== undefined ? [elChain] : []), ...maskChains]),
      );
      elRect = elChain !== undefined ? allRects[0] : undefined;
      maskRects = allRects.slice(elChain !== undefined ? 1 : 0);
    } catch (cause) {
      return finish("failed", `mask 定位失败: ${describeError(cause)}`);
    }
  }
  let viaLocator = false;
  let actual: Buffer | undefined;
  try {
    if (elChain !== undefined) {
      if (driver.locatorScreenshot === undefined) {
        return finish("failed", "driver 未提供元素级截图能力（locatorScreenshot）");
      }
      viaLocator = true;
      actual = await limit(driver.locatorScreenshot(elChain));
    } else {
      actual = await limit(driver.viewportScreenshot());
    }
    if (maskRects.length > 0) {
      // 元素级坐标系平移换算（裁定 4）：mask 矩形按截图坐标系解析
      const shifted =
        elRect !== undefined
          ? maskRects.map((r) => ({
              x: r.x - elRect.x,
              y: r.y - elRect.y,
              width: r.width,
              height: r.height,
            }))
          : maskRects;
      actual = maskRegions(actual, shifted);
    }
    // ……（baseline null→saveBaseline+passed；pass/size_mismatch/diff 三分支现款不动）
  } catch (cause) {
    if (actual === undefined) {
      // 取图失败分类（裁定 5）：元素定位面 failed（进 heal——自愈上下文
      // 有 aria 可修定位链）；视口截图面 error（基建，现款不动）
      return finish(
        viaLocator ? "failed" : "error",
        `视觉步截图失败: ${describeError(cause)}`,
      );
    }
    // 比对后段异常转 failed——现款不动
    return finish("failed", describeError(cause), { screenshot: actual });
  }
```

（「……」处为现款代码原样保留——implementer 以实况为准，只替换取图段与 catch 分类，比对/捕获/diff 落盘分支零改动。import 区加 `maskRegions` 与 `MaskRect`（from "./visual"）。）

- [ ] **Step 5: 实现——playwright-driver.ts**

PlaywrightLocatorLike 扩容（**交叉式非联合式——Task 0 核查点 4：联合式上单侧独有成员 TS2339 编译红**；实况 :45-60）：

```ts
export type PlaywrightLocatorLike = Pick<
  Locator,
  | "count"
  | "click"
  | "fill"
  | "selectOption"
  | "press"
  | "hover"
  | "innerText"
  | "inputValue"
  | "getAttribute"
  | "isEnabled"
  | "isEditable"
  | "isChecked"
> &
  // EN12 元素级/mask 面（批 4）——真身 Locator 有，替身可缺省；消费面
  // undefined 指名 throw（照 ariaSnapshot? 先例）
  Partial<Pick<Locator, "screenshot" | "boundingBox">>;
```

makePlaywrightDriver 返回对象加（viewportScreenshot 后）：

```ts
    // EN12 元素级截图（批 4）：resolveLocator 命中后 locator.screenshot
    locatorScreenshot: async (chain) => {
      const locator = await resolveLocator(page, chain);
      if (locator.screenshot === undefined) {
        throw new Error("当前驱动不支持元素级截图");
      }
      return locator.screenshot();
    },
    // EN12 mask 定位框（批 4）：逐链 boundingBox 页面坐标；不可见/未挂载
    // 指名 throw（null 框比 silent 空矩形安全——涂色语义不容含糊）
    locatorRects: async (chains) => {
      const rects: MaskRect[] = [];
      for (const chain of chains) {
        const locator = await resolveLocator(page, chain);
        if (locator.boundingBox === undefined) {
          throw new Error("当前驱动不支持定位框");
        }
        const box = await locator.boundingBox();
        if (box === null) {
          throw new Error("定位元素不可见或未挂载（boundingBox null）");
        }
        rects.push(box);
      }
      return rects;
    },
```

（import 区加 `MaskRect` from "./visual"——**用 `import type`**（Task 0 额外发现 C：playwright-driver 拷贝件 shim 改写规则无 `./visual` 值条目；type-only import 被 transform 擦除零改写，shim 面零影响）。**注意**：这两个实现是恒在成员（非条件 spread）——driver 能力缺失由内层 throw 指名，与 applyNetMocks「方法恒在内层快速抛错」先例同构；UitestDriver 接口的 `?` 是给替身 driver 的豁免。）

- [ ] **Step 6: 跑测试确认通过 + core build**

```bash
cd packages/tianshu-core && npx vitest run src/uitest > /tmp/b4-t2b.log 2>&1; echo "exit=$?"
npm --prefix packages/tianshu-core run build > /tmp/b4-t2c.log 2>&1; echo "exit=$?"
```

Expected: core 全量 PASS + build exit 0（替身 page/locator 若因新可选成员不兼容，修替身不修接口）

- [ ] **Step 7: Commit**

```bash
git add packages/tianshu-core/src/uitest/runner.ts packages/tianshu-core/src/uitest/playwright-driver.ts packages/tianshu-core/src/uitest/runner.test.ts packages/tianshu-core/src/uitest/playwright-driver.test.ts
git commit -m "feat(uitest): 批4 core 执行面——UitestDriver locatorScreenshot/locatorRects 可选面 + runVisualExpect 元素级/mask 分支与错误分类"
```

---

### Task 3: 桌面宿主——三装配点多 viewport 文件名 + setBaseline 新名 + save_case viewport 透传

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts`（makeReplayVisual + 调用点 + setBaseline）
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（makeCaptureVisual + 调用点装配顺序 + openEphemeral viewport）
- Test: `apps/tianshu-desktop/tests/` 下 uitest-ipc / uitest-tools 对应测试文件（Task 0 核查的锚点为准）

**Interfaces:**
- Consumes: Task 1 `baselineFileName` / `readPngSize`（core import）；Task 2 语义（元素级基线=元素图，宿主无感）；uitest-browser.ts `CONTEXT_VIEWPORT`（:51 导出既有）
- Produces:
  - makeReplayVisual(caseId, runId, **viewport**)——第三参 `{width,height}`；loadBaseline 新名→旧名回退；saveBaseline 落新名
  - makeCaptureVisual(caseId, mode, baselinesDir, **viewport**)——第四参同形；同回退/落新名规则
  - setBaseline 落盘名 `baselineFileName(stepNo, caseCfg?.viewport ?? CONTEXT_VIEWPORT)`（裁定 7 机制修订终态——readPngSize 仍为 Task 1 导出，setBaseline 不再消费）
  - save_case 验证重放 openEphemeral 消费 `caseCfg?.viewport`

- [ ] **Step 1: 写失败测试（以 Task 0 核查的测试文件实况为准——替身形态照既有视觉段先例）**

断言要点（每条一个用例）：
1. makeReplayVisual：saveBaseline 落 `step-<n>@1280x720.png`（cfg.viewport 缺省 CONTEXT_VIEWPORT）；loadBaseline 新名命中优先
2. 旧名回退：盘上只有 `step-<n>.png`（模拟老基线）→ loadBaseline 返回其内容（老基线零迁移）
3. 新旧并存：新名 miss + 旧名在 → 回退旧名；新名在 + 旧名也在 → 只读新名
4. cfg.viewport=375×667 → 文件名 `step-<n>@375x667.png`
5. setBaseline：落盘文件名为 `step-<n>@<caseCfg.viewport 或缺省视口>.png`（裁定 7 机制修订终态——断言 viewport 归属名而非 PNG 内容尺寸；含 case configJson viewport=375×667 臂与无 configJson 缺省臂）
6. save_case 验证重放：caseCfg.viewport=375×667 → openEphemeral 收到 viewport 键；caseCfg 无 viewport → 无键（照批 3 netMocks 透传测试形态）
7. makeCaptureVisual：create/update 两态落新名（现款「update 模式落文件/create stash flush」语义不变，只换文件名）

- [ ] **Step 2: 跑测试确认失败**

```bash
cd apps/tianshu-desktop && npx vitest run tests/<uitest-ipc 对应文件> tests/<uitest-tools 对应文件> > /tmp/b4-t3.log 2>&1; echo "exit=$?"
```

Expected: FAIL

- [ ] **Step 3: 实现——uitest-ipc.ts**

makeReplayVisual（:362）签名加第三参 `viewport: { width: number; height: number }`；内部：

```ts
  const baselinePath = (stepIndex: number): string =>
    path.join(uitestBaselinesDir(), String(caseId), baselineFileName(stepIndex, viewport));
  const legacyBaselinePath = (stepIndex: number): string =>
    path.join(uitestBaselinesDir(), String(caseId), `step-${stepIndex}.png`);
```

loadBaseline 改双段：

```ts
    loadBaseline: async (stepIndex) => {
      try {
        return readFileSync(baselinePath(stepIndex));
      } catch (cause) {
        if (!isEnoent(cause)) throw cause;
      }
      try {
        // 老基线零迁移回退（EN12）：批 4 前捕获的基线无 viewport 归属
        return readFileSync(legacyBaselinePath(stepIndex));
      } catch (cause) {
        if (isEnoent(cause)) return null;
        throw cause;
      }
    },
```

saveBaseline 的 writeFileSync 目标换 `baselinePath(stepIndex)`（mkdirSync 不变）。头注释补一行批 4 文件名规则记录。

调用点（:718）改：

```ts
        const visual = makeReplayVisual(
          caseId,
          runId,
          cfg?.viewport ?? CONTEXT_VIEWPORT,
        );
```

（import 区加 `CONTEXT_VIEWPORT` from "./uitest-browser"、`baselineFileName` from core——core import 路径照本文件既有 @tianshu/core 或 alias 实况。）

setBaseline（:1155 区，**Task 3 review P1-1 勘正后终态**）：

```ts
        const png = await readFile(actualAbs);
        // EN12 批 4（裁定 7 机制修订）：落「未来重放读的名」——case
        // configJson viewport ?? CONTEXT_VIEWPORT 与 loadBaseline 读侧
        // 名同源同规则（初版按 PNG 实际尺寸在元素级步落孤儿名：元素图
        // 尺寸≠viewport，读侧永查不到）；旧名文件不删（零破坏）
        const caseRow = await UitestRepo.getCase(owned.run.caseId, userId);
        const caseCfg = caseRow ? parseCaseConfig(caseRow.configJson ?? null) : null;
        writeFileSync(
          path.join(dir, baselineFileName(stepNo, caseCfg?.viewport ?? CONTEXT_VIEWPORT)),
          png,
        );
```

（既有测试 :1433-1461 替身图换真 PNG 的适配仍需要——readFile 后无 readPngSize，但测试断言落盘名换为新名规则。）

（**Task 3 review P1-2 收口面**：RunDetail.tsx:265 前端旧名硬编码——新基线预览 miss + bless 反馈 key 失效。批内修法（review 建议 A）：主进程 screenshotRead 通道对旧名形状 relPath ENOENT 时，glob 同目录 `step-<n>@*.png` 取最新 mtime 返回（~15 行，零协议改动，两症状同治；多 viewport 并存取最新为预览近似语义——注释记近似口径）。）

- [ ] **Step 4: 实现——uitest-tools.ts**

makeCaptureVisual（:189-224）签名加第四参 `viewport: { width: number; height: number }`；基线路径单源（:197 附近）换 `baselineFileName(stepIndex, viewport)`，loadBaseline 双段回退（同 Step 3 形态——**Task 0 额外发现 F：现款 loadBaseline 是 existsSync 形态，改 readFileSync+isEnoent 双段时保持与 makeReplayVisual 同构**），saveBaseline 落新名。头注释补批 4 记录。

调用点装配顺序调整（裁定 9 + **Task 0 核查点 7 等价替代**）：**把 makeCaptureVisual 装配挪至 caseCfg 解析之后**（caseCfg 解析实况 :1043-1046 区；不移动 `repo.getCase` IO 与其 try 块——异常路径现走受控 fail 不变）；makeCaptureVisual 第四参传 `caseCfg?.viewport ?? CONTEXT_VIEWPORT`。

save_case 验证重放 openEphemeral（:1047-1049）加：

```ts
          ...(caseCfg?.viewport !== undefined
            ? { viewport: caseCfg.viewport }
            : {}),
```

（裁定 8；注释注明与 replayCase :684 同构、EN6 消费缺口收口。import 区加 `CONTEXT_VIEWPORT` from "./uitest-browser"。）

- [ ] **Step 5: 跑测试确认通过 + typecheck**

```bash
cd apps/tianshu-desktop && npx vitest run tests/<对应文件> > /tmp/b4-t3b.log 2>&1; echo "exit=$?"
npm run typecheck -w apps/tianshu-desktop > /tmp/b4-t3c.log 2>&1; echo "exit=$?"
```

Expected: PASS + typecheck exit 0

- [ ] **Step 6: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-ipc.ts apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts <测试文件>
git commit -m "feat(uitest): 批4 桌面宿主——三装配点多 viewport 基线文件名 + setBaseline 新名 + save_case viewport 透传"
```

---

### Task 4: server 同构——makeServerVisualContext 多 viewport

**Files:**
- Modify: `apps/tianshu-server/src/modules/team/uitest-executor.service.ts`（makeServerVisualContext）
- Test: server 对应 spec 文件（Task 0 核查锚点为准）

**Interfaces:**
- Consumes: Task 1 `baselineFileName`；executor :136 `CONTEXT_VIEWPORT`（server 恒此值——无 cfg.viewport 通道，裁定 6）
- Produces: makeServerVisualContext 基线读侧新名→旧名回退、写侧落新名（与桌面 makeReplayVisual 同构；键控 centralCaseId 不变）

- [ ] **Step 1: 写失败测试**（server jest；断言要点：saveBaseline 落 `step-<n>@1280x720.png`；盘上只有旧名时 loadBaseline 回退命中；两态与桌面同构）

- [ ] **Step 2: 跑测试确认失败**

```bash
cd apps/tianshu-server && npx jest <对应 spec> > /tmp/b4-t4.log 2>&1; echo "exit=$?"
```

Expected: FAIL

- [ ] **Step 3: 实现——makeServerVisualContext（:189-230）**

签名加第二参 `viewport: { width: number; height: number }`；baselinePath（:199-201）换 `baselineFileName(stepIndex, viewport)` + legacy 双段回退（loadBaseline 同桌面形态）；saveBaseline 落新名。调用点（:447）传 `CONTEXT_VIEWPORT`。头注释补批 4 记录（server viewport 恒定不开放——裁走 :351 既有注释口径）。

- [ ] **Step 4: 跑测试确认通过 + server build**

```bash
cd apps/tianshu-server && npx jest <对应 spec> > /tmp/b4-t4b.log 2>&1; echo "exit=$?"
npm run build -w apps/tianshu-server > /tmp/b4-t4c.log 2>&1; echo "exit=$?"
```

Expected: PASS + build exit 0

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-server/src/modules/team/uitest-executor.service.ts <测试文件>
git commit -m "feat(uitest): 批4 server 同构——makeServerVisualContext 多 viewport 基线文件名（viewport 恒 CONTEXT_VIEWPORT）"
```

---

### Task 5: 挂账顺手收——P3-6 网络摘要总数标注 + P3-5 空数组臂直测

**Files:**
- Modify: `apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts`（save_case 网络摘要段 :1125 区）
- Test: uitest-tools 对应测试文件

**Interfaces:**
- Consumes: uitest_har「其余 X 条截断」文案先例（uitest-tools.ts :679-720 区）；P3-6（批 3 final review）
- Produces: save_case 网络摘要超限段带总数标注；netMocks 空数组臂直测补齐

- [ ] **Step 1: 写失败测试**

1. P3-6：网络条目 >20 时摘要尾部含「其余 N 条截断」（N=总数-20）；≤20 时无该标注
2. P3-5：save_case 宿主级 netMocks 为空数组 `[]` → 验证重放 runTestSteps 收到空数组键（非 undefined 不落键——与批 3 三态同构的边界直测）

- [ ] **Step 2: 跑测试确认失败**（同 Task 3 跑法）

- [ ] **Step 3: 实现——摘要段（:1125 区）照 uitest_har 先例**

```ts
        // P3-6（批 3 final review）：超限截断须标注总数——LLM 不把已列
        // 条目误判为全集（照 uitest_har「其余 X 条截断」先例）
        ...(entries.length > 20
          ? [`（其余 ${entries.length - 20} 条截断）`]
          : []),
```

（具体落位与变量名以实况为准——implementer 找到 `slice(0, 20)` 消费段后按上下文接入，文案与 uitest_har 先例对齐。）

- [ ] **Step 4: 跑测试确认通过 + typecheck**

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/electron/domains/ai/uitest/uitest-tools.ts <测试文件>
git commit -m "chore(uitest): 批4 挂账顺手收——save_case 网络摘要超限总数标注（P3-6）+ 宿主级 netMocks 空数组臂直测（P3-5）"
```

---

### Task 6: E2E 真浏览器三路径 + 全量收口

**Files:**
- Modify: `apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts`（新增三场景——Task 0 额外发现 B：实况路径在 tests/ 下非 scripts/）
- Test: `npm run test:e2e:uitest`（node 22）

**Interfaces:**
- Consumes: Task 1-4 全部产物；E2E core-shim 机制（本批 core 零新文件——shim 面无改动，但 runVisualExpect/maskRegions 行为经 copyCoreFile 既有清单生效）
- Produces: E2E 视觉三场景（元素级/mask/多 viewport 回退）全绿

- [ ] **Step 1: 新增 E2E 场景（照既有场景结构——fixture 页 + openEphemeral 真浏览器链）**

1. **元素级**：静态页固定元素 → 用例步骤 `expect screenshot + locators` → 首跑 detail「已捕获基线」+ 盘上基线文件名 `step-<n>@1280x720.png`（元素图）→ 二跑 pass
2. **mask**：动态文本元素页（每次渲染时间戳）→ 无 mask 两 run 必 diff（先断言对照组 failed）→ 加 maskLocators 重录 → 二跑 pass
3. **多 viewport**：configJson.viewport=375×667 → 捕获落 `step-<n>@375x667.png` → 断言回退：删新名留旧名副本 → loadBaseline 命中旧名（比对 pass 或 size_mismatch 文案出现均可——回退语义本身被触达即过；断言以实现语义为准，写场景前先跑一次人工核对）

（场景 3 断言口径在实现时按实际行为收紧为精确断言——「均可」只允许存在于探索步，最终提交必须收敛。）

- [ ] **Step 2: E2E 环境准备**（.native-node 若为 node-26 伴生，本地装 node-22 副本；照批 3 task-6 偏差申报 2 先例，复原命令留报告）

- [ ] **Step 3: 跑 E2E**

```bash
export PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"
npm run test:e2e:uitest > /tmp/b4-t6.log 2>&1; echo "exit=$?"
```

Expected: exit 0（既有 21 断言组 + 新三场景全绿）

- [ ] **Step 4: 全量回归（node 26 恢复 PATH 后）**

```bash
npm run test:packages > /tmp/b4-t6b.log 2>&1; echo "exit=$?"
npm run test > /tmp/b4-t6c.log 2>&1; echo "exit=$?"
cd apps/tianshu-server && npx jest > /tmp/b4-t6d.log 2>&1; echo "exit=$?"
```

Expected: 全绿（core 数 + desktop 数 + server 数；flaky 单跑复核记档）

- [ ] **Step 5: Commit**

```bash
git add apps/tianshu-desktop/tests/ai/uitest/e2e-uitest-smoke.ts
git commit -m "test(uitest): 批4 E2E——元素级/mask/多 viewport 回退三路径真浏览器场景"
```

---

## Self-Review

**1. Spec 覆盖**（EN12 三段）：
- 元素级（:142）：Task 2（locatorScreenshot + runVisualExpect）✓；「基线路径不变（step-\<n\>.png，一步一断言）」与 :144 多 viewport 文件名的表面矛盾由裁定 6 收口（组织结构不变、文件名规则统一）✓
- mask（:143）：Task 1（maskRegions+maskLocators）+ Task 2（runner 涂色接线）✓
- 多 viewport（:144）：Task 1 baselineFileName + Task 3 三装配点 + Task 4 server 同构；「core 接口零改动」✓（VisualContext 签名未动）；「回退旧文件名」✓；「落点全在宿主」✓（文件名拼接待任务拆解中 core 只出格式单源函数——spec 所言「落点」指文件 IO，格式单源不违）
- 批 4 挂账消费：P3-5（Task 5）✓、P3-6（Task 5）✓、P2-2/P3-4 边界明确不入（Global Constraints）✓

**2. Placeholder 扫描**：Task 5 Step 3 落位代码标注「以实况为准」——有具体文案与先例锚点（uitest_har），非 placeholder；Task 3/4 测试步骤为「断言要点列表」——替身形态由 Task 0 核查锚定后照既有先例展开，批 3 同形先例已验证可行。

**3. 类型一致性**：`MaskRect`（Task 1 定义）→ Task 2 UitestDriver/runner/playwright-driver 消费同名 ✓；`baselineFileName(stepIndex, viewport)` 四处消费签名一致 ✓；`makeReplayVisual(caseId, runId, viewport)` / `makeCaptureVisual(caseId, mode, baselinesDir, viewport)` / `makeServerVisualContext(..., viewport)` 参数序在各任务 Interfaces 块一致 ✓；`locatorRects` 返回序契约（`[...el, ...mask]` 按序）在 Task 2 runner 消费与 playwright-driver 实现两侧一致 ✓。

**4. 风险点自查**：save_case 装配顺序调整（裁定 9）动 :1016-1042 区——parseCaseConfig 提前对 create 模式（savedRow null → caseCfg null）安全；E2E 场景 3 回退断言的探索步已标注收敛要求；server jest 在 worktree 的环境三补在 dispatch 时附。
