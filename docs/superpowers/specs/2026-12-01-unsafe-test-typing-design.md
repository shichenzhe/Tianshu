# server test 面 unsafe-* 类型化批（Batch 16: Test Typing Sweep）设计（2026-12-01）

来源：批 15（unsafe src 93）台账留置项「test 478（收口实测 466）下批顺带」。用户拍板：**466 一次性 3 task**（server lint 面彻底清零——src+test 全零，未来新增 unsafe 立即可见）。

## 摸底实况（2026-12-01 eslint 全量）

466 条 unsafe-*（47 文件）：member-access 336 / assignment 100 / argument 17 / return 9 / call 4。**根因集中三族，非散乱 mock 机械项**：

1. **supertest `res.body: any` 面（~280 条，大头）**：HTTP 集成断言 `res.body.success`/`res.body.data` 全走 unsafe 链——team-controller.spec 80 / relay-admin 族（token/aks/relay-link/users/bootstrap/ra-test-app）~99 / case-library 30 / uitest-run+uitest-executor+vault+follow+member-guard ~63 / provider、webhook、session 等散布
2. **`JSON.parse` 返回 any 面（67 条）**：request-logger.spec 单文件——`JSON.parse(logs.find(...)!.message)` 后日志对象逐字段断言全 unsafe
3. **jest mock 参数面（散点 ~119 条）**：`jest.fn(async ({ where }: any) => ...)` 形态（backup-registry 17、chat-runner 2 等）+ 三族外的杂散

响应包裹形状单源已核：`ResponseInterceptor`（src/commons/web/interceptor/response.interceptor.ts:52-56）→ `{code: '2000', success: true, data: T, message: 'success'}`；test 侧 token.spec 已有 `response.body.data as {...}` 精确单跳先例形态。

## Intent 与 Why

test 面类型化价值低于 src（mock/断言面），但 supertest 族有真实收益：**断言形状漂移时测试 red 而非静默过 any 链**（字段改名/包裹形状变化立即暴露）。一次性收干净后 eslint 基线归零，探针数字可复现。

## Goals

1. **server test 面 unsafe-* 466 条清零**（47 文件）——`npx eslint test` unsafe-* 0
2. **测试行为保真**：类型化只加形状不弱化断言（expect 数量/强度不减、断言语义不变）；既有套件全绿零未归因（本机基线在册 memory：db-url 6/configuration 两套件/relay-admin env 缺失/read-skill/security-gate-install 2 等）
3. **tsc 零新增错** + nest build

## Non-goals

- src 面（批 15 已清偿）
- require-await 102 / no-require-imports 19 / no-unused-vars 等其他归档类
- eslint 规则升降级（只修不调规则）
- desktop/mobile lint 面

## Anti-goals

- `as any`/双跳强转绕过（修对不绕）
- **弱化断言换取类型通过**（删 expect/把深度断言改成 truthy/any 化 mock 返回值等——类型化与断言强度是两回事）
- 为过 lint 改测试语义（断言值/期望值变更）

## Approaches（已选）

- 范围：**466 一次性 3 task**（选定）vs 只做 supertest 族 ~280（价值/成本更优但留 ~186 条 lint 噪音）vs 先做浏览器下载档（另一台账项，test 466 继续留）
- 修复形态：helper 单点根修 + 逐文件套用 vs 逐处 as 断言（脏且量大）

## 设计决定（my call）

1. **supertest 族 helper 单点根修**：typed helper（如 `asApiBody<T>(res)`）收编 `res.body` any 面——默认泛型 `unknown`（code/success/message 直接 typed；data 需字段访问处精确 T 或断言处单跳收窄），落点 test/commons helper 文件（读实况定名）；逐处形态对齐 token.spec 既有 `body.data as {...}` 先例
2. **JSON.parse 族就地类型化**：request-logger.spec 单文件——`unknown` + 形状收窄（`Record<string, unknown>` + 逐字段断言守卫），不引全局 helper（单文件不值）
3. **jest mock 族参数面精确化**：`({ where }: any)` → Prisma where 类型或最小形状接口——mock 语义（jest.fn 实现体）不变
4. **修复分级**：真类型化 > unknown+守卫收窄 > 精确单跳结构断言（批 15 豁免形态延续）；**零双跳强转**
5. **断言保真纪律**：diff 中 expect 数量不减、断言深度不降；类型化与断言变更不得同 commit（若发现测试真 bug——修对披露，与类型化分离标注）

## 留给 builder 的

- helper 精确形态与落点（读实况：supertest 断言面变体——`.expect(200, cb)`/`.then(res)`/agent 复用等）
- 三 task 切分细案（预估：T1 helper 根修+request-logger 族 / T2 team+relay-admin 大面 / T3 mock 族+散点收尾——按族行数平衡定）
- 逐文件实况清单（eslint 明细驱动，不以本 spec 行数估算为准）

## 验收

- `npx eslint test` unsafe-* 0（466 清零）；`npx tsc --noEmit` 零新增错
- 相关模块套件全绿零未归因；断言保真（expect 数量 diff 零减少——可 grep 对账）
- src 面零回归（`npx eslint src` unsafe 0 保持）
