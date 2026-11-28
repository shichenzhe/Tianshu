# B2 工具面动态化 设计（2026-11-28）

来源：架构迭代 roadmap 批 5 + A2/C4 批 deferred。用户已拍板三问：折叠层**重估保留**（registry 请求级化为主线）；C4 tools 字段**路由到装配面**（硬路由）；成员循环分层**评估+落实现**（收益成立则实现）。

## Intent 与 Why

天枢工具面的三处进程级共享状态在并发与重连下不安全：①`tool-registry.ts` 的 `getDefinitions()` 返回模块级**活数组**，`unregisterTools` 就地 splice「保活引用」（注释自认）；②`mcp-manager.adaptiveDefinitions` 是**模块级单例**却被「会话级自适应」语义消费；③server mirror 同病。MCP 重连与并发会话装配存在竞态（roadmap 验收项直指此处）。

**调研结论（本批最重要的前提修正）**：roadmap 原文「升级 langgraph 评估官方动态工具面能力，能原生则退役自研折叠层」——经 langgraph 1.6.0（本仓已装）官方文档/论坛调研：JS ToolNode 无 per-request binding API（官方=固定 name-indexed dispatcher）；官方对大工具注册表的建议恰是「execution layer + model layer 分离、模型面只渲染 shortlist」——**天枢 list_tools/call_tool 两跳正是该 split 的自研实现**（与 MCP progressive disclosure 同构），且 chat 面 `new AliasToolNode(tools)` 已是每请求构造的官方推荐形态。折叠层是**上下文预算方案而非 langgraph 补丁，无官方原生能力可替代退役**——用户裁定保留不动。

## Goals

1. **registry 请求级快照化**：`getDefinitions()` 返回快照（浅拷贝）；`registerTools`/`unregisterTools` 改写时复制（整组替换产生新数组，不再就地突变）；下游缓存活引用的调用方逐个排查改快照语义。desktop + server mirror 双端。
2. **adaptiveDefinitions 去单例化**：「会话级自适应折叠」的计算从模块级单例缓存改为无状态纯计算（逐 send 重算，builder check 裁定——会话中途可换模型使会话键前提不成立，无状态化是最干净消解）。
3. **竞态测试钉**（roadmap 验收项）：并发会话装配中途 MCP 重连/注销 splice——断言装配面拿到的工具集不受突变影响（快照隔离）；重连后新会话拿新工具集。
4. **C4 tools 字段路由到装配面**：`lookupModelCatalog` 查得显式 `tools === false` → 装配面不注入工具组（模型收不到 tools，纯聊天跑）+ Log.warn 一次/会话（UI 提示不做，见设计决定 3）；undefined（未声明）/未收录 → 不拦截（与 B4 vision 告警裁定同语义：只有显式否定才动作）。判定点单源（chat.service/成员循环/graph-executor ports/server chat-runner 四面共用 core 谓词）。
5. **成员循环分层重构评估+落实现**（A2 deferred：抽共享「agent 循环核」）：runChatStream 主循环与 runMemberAgent 成员循环的公共循环逻辑单源化评估——缝风险（A2 时因 checkpointer 叠加而搁置）在 B4 落定后的今天重估；收益成立（重复面 > 阈值且接缝可测）则实现，不成立则 spec 记结论进台账。

## Non-goals

- 折叠层退役/形态重造（retrieval shortlist 等同源方案不重造）——用户裁定保留
- langgraph 版本升级（1.6.0 已在，无升级必要）
- per-member 工具覆盖 UI（A2 Non-goal 备案延续）；成员断点恢复承诺
- catalog 社区目录源/overlay 拉取（C4 批 deferred 另议）

## Anti-goals

- 破坏折叠层语义（两跳/预算线/自适应判定零行为漂移——B4 T2 刚换的 token 口径不动）
- registry 快照化引入每请求 O(n) 深拷贝（工具定义对象浅拷贝数组即可，定义对象本身不可变约定）

## Constraints

- 双端 mirror：desktop `electron/domains/ai/agent/tool-registry.ts` + server `src/core/tools/tool-registry.ts` 成对改（check:drift 基线同步）
- 写时复制的数组替换不改变既有 IPC 面行为（mcp 注册/注销通道返回值语义不变）
- C4 路由判定单源进 @tianshu/core（三端可消费；lookupModelCatalog 已在 core）
- main 直进、dist 不入 add、TDD、SDD、中文 commit

## Approaches（已选）

- **折叠层**：A 退役换直注 / B 换 retrieval shortlist / **C 重估保留+registry 请求级化（选定）**——依据官方调研结论（无原生替代 + 官方建议同款 split）+ 用户拍板
- **registry 形态**：A 每读浅拷贝（简单，工具量级 ~几十，成本可忽略）/ B 版本化不可变快照（过度设计）——**选 A**，写时复制 + 读方拿到的永远是不再突变的数组
- **C4 降级语义**：A 硬拦截报错 / **B 禁注入继续跑+提示（选定）**——对齐 B4 vision「不拦截」先例，纯聊天可用性好于硬错
- **分层重构**：评估驱动（实现与否取决于重复面实测与接缝可测性），spec 记录评估结论

## 设计决定（my call）

1. `getDefinitions()` 返回 `[...definitions]` 浅拷贝；`registerTools`/`unregisterTools` 内部改为「构造新数组整体替换模块引用」——两处叠加后「活引用」语义自然消亡；builder check 已核实全部调用方（chat.service/automation-runner/graph-executor/测试）即取即用无长寿命引用，快照化近乎行为中性
2. **adaptiveDefinitions 去单例化（builder check 问题 1 裁定）**：不做会话 memo——直接改为无缓存纯计算（逐 send 重算），键的维度问题（会话中途可换模型：ChatSendParams.modelId 逐 send 覆盖、session:setModel 通道、chat-runner 逐 send 更新 currentModelId——「同会话窗口恒定」前提不成立）随无状态化自然消亡；调用成本为同步小循环可忽略，语义最干净且与「既有自适应测试零改动」验收兼容（memo 落 mcp-manager 需改签名会破坏该验收）。若性能实测定要缓存，键 = (contextWindow, MCP 注册代次) 二元组（折叠判定输入只跟窗口与注册集有关，与 会话身份无关），落消费侧
3. **C4 提示降级为日志（builder check 问题 2 裁定）**：`tools: false` 禁注入 + Log.warn 一次/会话（与 B4 vision 完全同形），**不做会话内 UI 提示**——理由：静态表几乎全 `tools: true`，路由短期不触发（防呆性质）；UI 提示的三种载体（新 chunk 型动 protocol 三端 / renderer toast 新推通道 / 持久化块触 blocks 三拷贝+drift tolerance=0）涟漪都不抵收益；catalog overlay 接入后若真高频触发再立 UI 面（台账记触发条件）。warn 键：chat 面对齐 visionWarnedSessions 用 sessionId；graph 面图执行去会话化（sessionId=null）用 run 级 once 键（graphRunId，实现期定）
4. **server chat 面一并覆盖（builder check 问题 3 裁定）**：判定谓词单源在 core，server chat-runner 装配面（collectToolDefinitions 两调用点）同款接入——不做则移动端会话对 `tools: false` 模型仍注入工具，两端行为不对称是隐性坑；成本仅两调用点+warn 日志
5. 静态表几乎全 `tools: true`——路由短期近乎不触发，价值在防呆（用户自配 false 怪模型）与 catalog overlay 未来接入；验收以构造 `tools: false` 夹具为准
6. 分层重构评估起点（builder check 附带核实）：A2 已完成引擎单源（member-loop 本就是 core runChatStream 纯组合），剩余「公共循环逻辑」只可能是 chat.service 与 member-loop 各自的宿主壳层（checkpointer/fallback/持久化 vs 预算/转发）——重复面大概率小，评估很可能诚实收敛为「不成立，记台账」；评估口径：公共面行数 × 漂移风险 vs 抽核测试面重建成本

## 留给 builder 的

- tool-registry 活引用下游的完整排查清单（grep getDefinitions 全部调用方，标注哪些依赖活引用）
- adaptiveDefinitions 会话 memo 的落点（mcp-manager 内 Map vs chat.service 侧缓存）
- 分层重构的接缝图（runChatStream/runMemberAgent 逐段对照）
- task 切分（writing-plans 阶段）

## 验收（roadmap 原文 + 补充）

- 折叠层语义零漂移（既有折叠/直注/自适应测试全绿零改动）
- 并发会话 + MCP 重连竞态测试通过（roadmap 验收原文）
- registry 快照隔离：装配中数组不被突变（测试钉）
- `tools: false` 模型：装配面零工具注入 + 告警一次 + 会话可跑（测试钉）；undefined/未收录模型行为零变化
- server mirror 同步（drift 基线更新 + server 套件绿）
- 分层重构：实现则双循环单源化后全部既有测试绿；不实现则 spec 记评估结论与触发条件
