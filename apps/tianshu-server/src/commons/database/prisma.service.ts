import { Injectable, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import {
  dbUrlOptions,
  engineOf,
  ensureDatabase,
  overriddenDbUrl,
  type DbEngine,
} from './db-url';
import { ensureGraphRunNodeTable } from './ensure-graph-run-node-table';
import { ensureApprovalPendingTable } from './ensure-approval-pending-table';
import { ensureCompactionKeptWindowColumns } from './ensure-compaction-kept-window-columns';
import { ensureLlmCalibrationTable } from './ensure-llm-calibration-table';
import { ensureAutomationRunGraphSnapshotColumn } from './ensure-automation-run-snapshot';
import { ensureAutomationTaskCatchUpLimitColumn } from './ensure-automation-task-catch-up-limit';
import { ensureModelCapabilityColumns } from './ensure-model-capability-columns';
import { ensurePermissionPatternColumns } from './ensure-permission-pattern-columns';
import { ensureRunSessionAggregation } from './ensure-run-session-aggregation';

type PrismaClientOptions = ConstructorParameters<typeof PrismaClient>[0];

/** 双引擎 client 构造器统一类型面（SQLite 本尊与 PG 生成物同构——TS 类型面
 * 统一用 SQLite 端，业务代码零改动） */
type PrismaClientCtor = new (options?: PrismaClientOptions) => PrismaClient;

/** 按 engine 装载 client 类：postgres → 派生 PG 生成物（prisma:generate:pg
 * 产出，CJS 同步 require——构建期产物，git-ignored）；sqlite → @prisma/client
 * 本尊。TS 类型面统一用 SQLite 端——两端 schema 同构（表体逐字节钉死，
 * derive-pg.mjs），业务代码零改动。
 *
 * require 形态裁定（unsafe 类型化批 T1）：此处必须保持动态 require、不得改
 * 静态 import——prisma-pg 是 git-ignored 生成物（fresh clone 缺席），静态
 * import 在生成缺席时 tsc 编译即失败（TS2307），条件加载「生成缺席降级」
 * 语义依赖 require 的编译期不解析；类型面以精确单跳结构断言收窄（仅声明
 * 本文件消费的 PrismaClient 导出面），不引入 any 链。 */
function loadClientClass(engine: 'sqlite' | 'postgres'): PrismaClientCtor {
  if (engine === 'postgres') {
    // no-require-imports 豁免备案（spec 批 18 / GA-T4 commonjs require 同族）：
    // 此处必须保持动态 require——prisma-pg 是 git-ignored 生成物（fresh clone
    // 缺席），改静态 import 在生成缺席时 tsc 编译即失败（TS2307），条件加载
    // 「生成缺席降级」语义依赖 require 的编译期不解析（批 15 根修面裁定，
    // 详见上方 loadClientClass 头注释）
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- 动态 require：生成物缺席时编译期不解析才能降级
    const pg = require('../../generated/prisma-pg') as {
      PrismaClient: PrismaClientCtor;
    };
    return pg.PrismaClient;
  }
  return PrismaClient;
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  private readonly engineClient: PrismaClient;
  /** 装载引擎（构造期判定）——onModuleInit 传给 ensureGraphRunNodeTable
   * 做 PG 跳过判定；实例自有字段，与 engineClient 同入 get-trap 放行清单 */
  private readonly dbEngine: DbEngine;
  // options 供测试注入临时库（datasources url 优先于 env 判 engine，见
  // test/support/test-db.ts）；DI 无参构造 → env（TIANSHU_DB_URL）判定。
  // 类型面保持 extends PrismaClient（SQLite 端，业务代码零改动）；运行时
  // 构造器返回 Proxy 把 Prisma 面转发到按 scheme 二选一的内部 engineClient
  // ——super() 的 SQLite 实例在两种引擎下都仅作类型占位（未连接、无 IO，
  // 真实连接/查询全走 engineClient）。
  constructor(@Optional() options?: PrismaClientOptions) {
    super(options ?? dbUrlOptions());
    // PrismaClientOptions['datasources'] = { db?: { url?: string } }（Prisma 6
    // 生成类型）——test-db/dbUrlOptions 注入即此形状，直取无需 any
    const url = options?.datasources?.db?.url ?? overriddenDbUrl();
    this.dbEngine = engineOf(url);
    const ClientClass = loadClientClass(this.dbEngine);
    this.engineClient = new ClientClass(options ?? dbUrlOptions());
    // 转发判定须用显式门面自收口清单，不能用 `prop in target`：实测
    // Prisma 6 生成 client 的 model 代理与 $connect 等均为构造器安装的
    // 实例自有属性（非原型成员），`in` 判定会全数劫持回 super 占位实例，
    // PG 态静默落回 SQLite 引擎。symbol/`__proto__`/engineClient 与
    // PrismaService 自身方法（prototype 自有成员：onModuleInit 等）走
    // target，其余 Prisma 面（model 代理/$transaction/raw 事务同面）一律
    // 转发 engineClient。
    return new Proxy(this, {
      get: (target, prop, receiver) => {
        if (
          typeof prop === 'symbol' ||
          prop === 'engineClient' ||
          prop === 'dbEngine' ||
          prop === '__proto__' ||
          Object.prototype.hasOwnProperty.call(PrismaService.prototype, prop)
        ) {
          const own: unknown = Reflect.get(target, prop, receiver);
          return own;
        }
        // 动态面（model 代理/$transaction/raw 事务同面等运行时键）unknown
        // 收窄：引擎 client 的 Prisma 面静态类型已由 extends PrismaClient
        // 供出，转发仅保运行时语义；函数值以精确单跳断言绑定 thisArg
        //（行为同 value.bind，零 any 泄漏）
        const value: unknown = Reflect.get(target.engineClient, prop);
        if (typeof value !== 'function') {
          return value;
        }
        // 函数值转发：strictBindCallApply=false 下原生 bind 宽签名恒返回
        // any——按消费面形状以精确 bind 签名单跳收窄，运行时同 value.bind
        const bindable = value as {
          bind: (thisArg: object) => (...args: unknown[]) => unknown;
        };
        return bindable.bind(target.engineClient);
      },
    });
  }

  async onModuleInit() {
    // 首启建库须先于连接（env 注入态 + dev 态：目录确保 + 缺库/空壳
    // migrate deploy，见 db-url.ts）
    ensureDatabase();
    await this.engineClient.$connect();
    // 存量升级库幂等补建 graphRunNode（migrate deploy 只覆盖缺库/空壳首启，
    // 见 ensure-graph-run-node-table.ts 头注释）；this 经 Proxy 已具备
    // Prisma 面（$executeRawUnsafe 转发 engineClient，RawExecutor 结构满足）
    await ensureGraphRunNodeTable(this, this.dbEngine);
    // automationRun 快照列同款存量路径（批1C）：快路径库不跑迁移，缺列时
    // 图运行 createRun 100% 失败——探测补列（新库/PG 走 1_ 增量迁移）
    await ensureAutomationRunGraphSnapshotColumn(this, this.dbEngine);
    // automationTask 补跑上限列同款存量路径（批3A）：缺列时保存端点写
    // catchUpLimit 即失败——探测补列（新库/PG 走 2_ 增量迁移）
    await ensureAutomationTaskCatchUpLimitColumn(this, this.dbEngine);
    // model 能力矩阵四列同款存量路径（批5）：缺列时模型 save/读取即失败
    // ——探测补列（新库/PG 走 3_ 增量迁移）
    await ensureModelCapabilityColumns(this, this.dbEngine);
    // toolPermission 参数级审批两列同款存量路径（批7）：缺列时记忆查表
    // 即失败——探测补列 + 唯一索引替换（新库/PG 走 4_ 增量迁移）
    await ensurePermissionPatternColumns(this, this.dbEngine);
    // 运行会话聚合列/索引与 prompt 会话回填同款存量路径（migration 5）
    await ensureRunSessionAggregation(this, this.dbEngine);
    // 审批挂起表建表（A1 批 Task 5，migration 7）：SQLite 存量升级库幂等
    // 补建——先于 ChatRunnerService onModuleInit 的恢复扫描（否则 no such
    // table）
    await ensureApprovalPendingTable(this, this.dbEngine);
    // 校准 EMA 状态表建表（校准持久化批 Task 3，migration 17）：SQLite
    // 存量升级库幂等补建——先于 ChatRunnerService onModuleInit 的校准回灌
    //（否则 findMany no such table；approvalPending 先例同款时序）
    await ensureLlmCalibrationTable(this, this.dbEngine);
    // session 保留窗口两列同款存量路径（会话压缩加固批 2，migration 21）：
    // 缺列时读会话行即失败——聊天主链整体不可用；探测补列（新库/PG 走 21
    // 增量迁移）
    await ensureCompactionKeptWindowColumns(this, this.dbEngine);
  }

  async onModuleDestroy() {
    await this.engineClient.$disconnect();
  }
}
