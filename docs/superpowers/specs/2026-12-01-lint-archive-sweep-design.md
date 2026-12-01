# server lint 归档类清尾批（Batch 18: Lint Archive Sweep）设计（2026-12-01）

来源：批 16 收官后台账项「133 归档类（价值/成本比待议）」。用户拍板：**A 一次清尾——server eslint src+test 彻底归零**。

## 摸底实况（2026-12-01 eslint 全量，195 条）

**test 面 133**：require-await 94 / no-require-imports 18 / no-unused-vars 12 / no-base-to-string 3 / no-unnecessary-type-assertion 3 / restrict-template-expressions 2 / no-unused-expressions 1

**src 面 62**：prettier/prettier 37 / require-await 8 / no-base-to-string 5 / no-unused-vars 4 / no-unnecessary-type-assertion 4 / no-floating-promises 3 / no-require-imports 1 / no-redundant-type-constituents 1

## 风险三档（处置纪律的根据）

1. **纯机械**（约 65 条）：prettier 37（格式化）/ no-unnecessary-type-assertion 7（删冗余断言）/ no-redundant-type-constituents 1 / no-unused-vars 16（删未用——test mock 常见 `_` 前缀约定面）/ restrict-template-expressions 2（插值 String() 显式化）——批量修，行为零影响
2. **低风险语义**（约 121 条）：require-await 102（**删 async 前核调用面**——`await 同步值` 合法、`.then()` 不合法；test 面 94 条 jest/vitest 测试函数删 async 后返回值形态变化，jest 对返回 Promise 的用例有隐式 await 语义）、no-require-imports test 18（mock/夹具里的 require 改 ESM import——test 面无条件加载语义）
3. **行为敏感**（约 9 条，逐条核+修对披露）：
   - **src no-require-imports :37 = prisma.service.ts 条件加载 require（批 15 根修面）**——禁改 import（生成缺席降级语义），处置=eslint-disable 单行备案（GA-T4 先例形态）
   - no-floating-promises 3（operation-log.interceptor :76/:88 fire-and-forget 日志 + relay-admin/main.ts :92 启动面）——`void` 意图标注为主，真该 await 的修对披露
   - no-base-to-string src 5（chat-runner :336/:341、library.module :58、provider.repository :326/:327）——泛型安全显式化（String(x) 收窄形态），行为等价论证
   - no-unused-expressions 1（test）——表达式断言形态改 expect 显式

## Intent 与 Why

批 15/16 已清 unsafe 面；本批清余量归档类——server eslint src+test 全量归零，lint 基线完全干净（未来任何新增 lint 问题立即可见）。纯卫生收益，无行为改进承诺（行为敏感 9 条的必要调整逐条披露）。

## Goals

1. **server eslint src+test 零输出**（195 条清零——error 与 warning 全清）
2. 行为保真：相关套件全绿零未归因（本机基线在册 memory）；tsc 零新增
3. 行为敏感面修对披露（9 条逐条——语义等价论证或豁免备案）

## Non-goals

- unsafe-* 面（批 15/16 已清——本批若行号漂移致复发即顺手修回，不算扩面）
- eslint 规则升降级（只修不调规则；prisma.service 单行 disable 是豁免备案非规则调整）
- desktop/mobile lint 面

## Anti-goals

- `as any`/双跳强转（批 15/16 纪律延续）
- 为过 lint 改测试断言语义（expect 数量/深度不减——批 16 纪律延续）
- prisma.service require 改 import（破坏条件加载语义=NEEDS_FIX）
- 删 async 引爆 `.then()` 调用面（每处删 async 前调用面核过才动）

## Approaches（已选）

- 范围：**src+test 195 一次两 task**（选定）vs 只 test 133 vs 分三批（过度切分）

## 设计决定（my call）

1. 处置按风险三档走：机械批修→低风险逐文件核调用面→敏感逐条披露（本 spec 已列 9 条清单）
2. prisma.service :37 no-require-imports=单行 disable 备案（GA-T4 commonjs require 豁免同族——条件加载语义批 15 在册）
3. require-await 删 async 的调用面核法：grep 调用点 `.then(` 消费；test 面 jest 用例返回 Promise 面删除后以显式 await 补齐语义（若用例内确有 await 则删 async 后补 await 即可，若无 await 纯删）
4. no-floating-promises 以 `void` 意图标注为缺省形态（fire-and-forget 日志/启动面），仅当确有等待必要时改 await
5. commit 分离：纯机械+低风险一 commit；行为敏感 9 条若有真修对单独 commit 标注（批 15 先例）

## 留给 builder 的

- 195 条的逐文件实况清单（eslint 明细驱动）
- test 面 no-require-imports 18 条的 require 用途分型（mock 注入/夹具加载——改 import 形态逐型定）
- no-base-to-string 的具体收窄形态（读各点实况）

## 验收

- `npx eslint src test` 零输出（全面归零）；`npx tsc --noEmit` 零新增
- 相关模块套件全绿零未归因；expect 对账不减（批 16 口径）
- 行为敏感 9 条处置清单入报告（每条：处置形态+语义等价论证/豁免备案）
