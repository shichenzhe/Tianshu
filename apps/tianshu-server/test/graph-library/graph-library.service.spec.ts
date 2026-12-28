// 工作流团队共享终审修复波 A（2026-12-29）服务级钉测——graph-library.service
// 的事务边界与查询面，补 HTTP e2e 钉不到的三处：
// - deleteGraph（A2）：鉴权读 + IN_USE 读 + 删除同一 $transaction 且全走 tx
//   客户端（spy 次序）；并发双删的败者 deleteMany count=0 →
//   GRAPH_LIB_NOT_FOUND（此前落到裸 P2025 当意外错误）；越权 / IN_USE 在事务
//   内抛出即不删、不落审计；
// - publish 原子性过第一笔写（A9）：两条目的批，第二笔 appendSnapshot 抛 →
//   拒绝且真库零行零版本（真事务回滚——既有 HTTP 用例都在首个 INSERT 前拒）；
// - list 查询面 omit graphJson（A5）。
// 替身事务 = $transaction(fn) 把 tx 交给 fn 并记序；A9 走真临时库（createTestDb
// 先例）的真事务 commit / rollback。
import {
  GraphClosureCycleError,
  GraphInUseError,
  GraphLibraryForbiddenError,
  GraphLibraryNotFoundError,
  GraphLibraryService,
} from 'src/modules/team/graph-library.service';
import { PrismaService } from 'src/commons/database/prisma.service';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import type { MemberActor } from 'src/modules/team/central-case.service';
import { createTestDb, type TestDb } from '../support/test-db';

/** 替身里的主行（只带 deleteGraph 读到的三列） */
const ROW = { id: 'g1', createdByMemberId: 'creator', version: 3 };

/** 引用边夹具：name 这条的某个节点指向 target */
const refTo = (target: string) =>
  JSON.stringify([{ nodeId: 'n1', refCentralId: target, refName: 'x' }]);

const creator: MemberActor = { memberId: 'creator', role: 'member' };
const owner: MemberActor = { memberId: 'owner', role: 'owner' };

/** 替身回值：记序 + Promise.resolve（不写无 await 的 async） */
function rec<V>(events: string[], mark: string, value: V): Promise<V> {
  events.push(mark);
  return Promise.resolve(value);
}

/** 服务级替身：$transaction 把 tx 客户端交给回调并记序——断言面是「哪个
 *  客户端被调、按什么次序」，不碰真库。根客户端（非事务）也记序，用来钉
 *  「删除路径不在事务外读」 */
function buildDeleteStub(options: {
  deleteCount: number;
  referrerNames?: string[];
}) {
  const events: string[] = [];
  const tx = {
    centralGraph: {
      findUnique: jest.fn(() => rec(events, 'tx.read', ROW)),
      findMany: jest.fn((args: { where: { id: { not: string } } }) =>
        rec(events, `tx.inUse(not=${args.where.id.not})`, [
          ...(options.referrerNames ?? []).map((name) => ({
            name,
            refsJson: refTo(args.where.id.not),
          })),
        ]),
      ),
      deleteMany: jest.fn((args: { where: { id: string } }) =>
        rec(events, `tx.delete(${args.where.id})`, {
          count: options.deleteCount,
        }),
      ),
    },
    centralGraphVersion: {
      deleteMany: jest.fn((args: { where: { graphId: string } }) =>
        rec(events, `tx.deleteVersions(${args.where.graphId})`, {
          count: options.deleteCount === 0 ? 0 : ROW.version,
        }),
      ),
    },
  };
  const prisma = {
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) => {
      events.push('$transaction');
      return fn(tx);
    }),
    centralGraph: {
      findUnique: jest.fn(() => rec(events, 'ROOT.read', ROW)),
      findMany: jest.fn(() => rec(events, 'ROOT.inUse', [])),
    },
  };
  const logAction = jest.fn(
    (_memberId: string, action: string, detail?: string): Promise<void> =>
      rec(events, `audit(${action} ${detail ?? ''})`, undefined),
  );
  const svc = new GraphLibraryService(
    prisma as unknown as PrismaService,
    { logAction } as unknown as TeamMemberService,
  );
  return { svc, events, tx, prisma, logAction };
}

describe('GraphLibraryService.deleteGraph 事务边界（终审修复 A2）', () => {
  it('鉴权读 → IN_USE 读 → 删主行 → 级联删版本全在同一个 $transaction 的 tx 上，按序；事务外零读；审计在事务后', async () => {
    const { svc, events, prisma } = buildDeleteStub({ deleteCount: 1 });
    await svc.deleteGraph('g1', creator);
    expect(events).toEqual([
      '$transaction',
      'tx.read',
      'tx.inUse(not=g1)',
      'tx.delete(g1)',
      'tx.deleteVersions(g1)',
      'audit(graphDelete graphId=g1;version=3)',
    ]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    // IN_USE 读不再走事务外的根客户端（并发 sync 能插进读与删之间——终审实测可复现）
    expect(prisma.centralGraph.findMany).not.toHaveBeenCalled();
    expect(prisma.centralGraph.findUnique).not.toHaveBeenCalled();
  });

  it('并发双删的败者：行读到了、deleteMany count=0 → GRAPH_LIB_NOT_FOUND（不再落裸 P2025）；版本行不动、不落审计', async () => {
    const { svc, events, tx, logAction } = buildDeleteStub({
      deleteCount: 0,
    });
    await expect(svc.deleteGraph('g1', owner)).rejects.toBeInstanceOf(
      GraphLibraryNotFoundError,
    );
    expect(events).toEqual([
      '$transaction',
      'tx.read',
      'tx.inUse(not=g1)',
      'tx.delete(g1)',
    ]);
    expect(tx.centralGraphVersion.deleteMany).not.toHaveBeenCalled();
    expect(logAction).not.toHaveBeenCalled();
  });

  it('被引用拒删在事务内：不删主行、不动版本、不落审计', async () => {
    const { svc, tx, logAction } = buildDeleteStub({
      deleteCount: 1,
      referrerNames: ['父流程'],
    });
    await expect(svc.deleteGraph('g1', owner)).rejects.toBeInstanceOf(
      GraphInUseError,
    );
    expect(tx.centralGraph.deleteMany).not.toHaveBeenCalled();
    expect(tx.centralGraphVersion.deleteMany).not.toHaveBeenCalled();
    expect(logAction).not.toHaveBeenCalled();
  });

  it('越权拒删在事务内：IN_USE 都不读、不删、不落审计', async () => {
    const { svc, events, tx, logAction } = buildDeleteStub({
      deleteCount: 1,
    });
    await expect(
      svc.deleteGraph('g1', { memberId: 'yi', role: 'member' }),
    ).rejects.toBeInstanceOf(GraphLibraryForbiddenError);
    expect(events).toEqual(['$transaction', 'tx.read']);
    expect(tx.centralGraph.deleteMany).not.toHaveBeenCalled();
    expect(logAction).not.toHaveBeenCalled();
  });
});

describe('GraphLibraryService.list 查询面（终审修复 A5）', () => {
  it('findMany 带 omit graphJson——列表不取整列；行形状不变（无 graphJson 键）', async () => {
    const findMany = jest.fn(() =>
      Promise.resolve([
        {
          id: 'g1',
          name: '列表行',
          description: null,
          tagsJson: null,
          refsJson: '[]',
          version: 1,
          createdByMemberId: 'creator',
          lastModifiedByMemberId: 'creator',
          lastModifiedAt: new Date('2026-12-29T00:00:00.000Z'),
        },
      ]),
    );
    const prisma = {
      centralGraph: { findMany },
      teamMember: {
        findMany: jest.fn(() =>
          Promise.resolve([{ id: 'creator', displayName: '成员甲' }]),
        ),
      },
    };
    const svc = new GraphLibraryService(
      prisma as unknown as PrismaService,
      {} as TeamMemberService,
    );
    const rows = await svc.list();
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ omit: { graphJson: true } }),
    );
    expect(rows).toEqual([
      {
        id: 'g1',
        name: '列表行',
        description: null,
        tagsJson: null,
        refsJson: '[]',
        version: 1,
        createdBy: '成员甲',
        lastModifiedBy: '成员甲',
        lastModifiedAt: '2026-12-29T00:00:00.000Z',
      },
    ]);
  });
});

describe('GraphLibraryService.publish 原子性过第一笔写（终审修复 A9，真库）', () => {
  let db: TestDb;
  let svc: GraphLibraryService;
  const GRAPH_JSON = JSON.stringify({ nodes: [{ id: 'n1', kind: 'llm' }] });

  /** appendSnapshot 原型方法签名（private——测试经原型 spy 替身，类型面手工镜像） */
  type AppendSnapshot = (
    tx: unknown,
    graphId: string,
    version: number,
    content: unknown,
    by: MemberActor,
    now: Date,
  ) => Promise<unknown>;

  beforeAll(async () => {
    db = await createTestDb();
    svc = new GraphLibraryService(db.prisma, new TeamMemberService(db.prisma));
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
  });

  it('两条目的批：第二笔 appendSnapshot 抛 → 整批拒绝，真事务回滚后零行零版本、零审计', async () => {
    const proto = GraphLibraryService.prototype as unknown as {
      appendSnapshot: AppendSnapshot;
    };
    const real = proto.appendSnapshot;
    const spy = jest
      .spyOn(proto, 'appendSnapshot')
      .mockImplementation((...args) => {
        if (spy.mock.calls.length === 2) {
          throw new Error('第二笔快照写失败（注入）');
        }
        // appendSnapshot 只用 tx 与入参、不读 this——直接调用原实现即可透传
        return real(...args);
      });
    const before = {
      graphs: await db.prisma.centralGraph.count(),
      versions: await db.prisma.centralGraphVersion.count(),
      audits: await db.prisma.memberActionLog.count({
        where: { action: 'graphPublish' },
      }),
    };
    try {
      await expect(
        svc.publish(
          {
            entries: [
              {
                clientKey: 'a',
                name: '原子甲',
                description: null,
                graphJson: GRAPH_JSON,
                refs: [],
              },
              {
                clientKey: 'b',
                name: '原子乙',
                description: null,
                graphJson: GRAPH_JSON,
                refs: [],
              },
            ],
          },
          owner,
        ),
      ).rejects.toThrow('第二笔快照写失败');
      // 第一笔（主行 + v1 快照）确已写过——第二笔抛后真事务回滚
      expect(spy).toHaveBeenCalledTimes(2);
      expect(await db.prisma.centralGraph.count()).toBe(before.graphs);
      expect(await db.prisma.centralGraphVersion.count()).toBe(before.versions);
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'graphPublish' },
        }),
      ).toBe(before.audits);
      expect(
        await db.prisma.centralGraph.findMany({
          where: { name: { in: ['原子甲', '原子乙'] } },
        }),
      ).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  it('对照：去掉注入后同一批照常落两行两版本（证明上条的零行是回滚而非本来就写不进）', async () => {
    const result = await svc.publish(
      {
        entries: [
          {
            clientKey: 'a',
            name: '对照甲',
            description: null,
            graphJson: GRAPH_JSON,
            refs: [],
          },
          {
            clientKey: 'b',
            name: '对照乙',
            description: null,
            graphJson: GRAPH_JSON,
            refs: [],
          },
        ],
      },
      owner,
    );
    expect(result.items.map((item) => item.version)).toEqual([1, 1]);
    expect(
      await db.prisma.centralGraph.count({
        where: { name: { in: ['对照甲', '对照乙'] } },
      }),
    ).toBe(2);
    expect(
      await db.prisma.centralGraphVersion.count({
        where: {
          graphId: { in: result.items.map((item) => item.centralId) },
        },
      }),
    ).toBe(2);
  });

  it('publish 的自引用边在事务前拒（GRAPH_LIB_CLOSURE_CYCLE），零写入', async () => {
    const before = await db.prisma.centralGraph.count();
    await expect(
      svc.publish(
        {
          entries: [
            {
              clientKey: 'a',
              name: '自环',
              description: null,
              graphJson: GRAPH_JSON,
              refs: [{ nodeId: 'n1', refName: '自环', clientKey: 'a' }],
            },
          ],
        },
        owner,
      ),
    ).rejects.toBeInstanceOf(GraphClosureCycleError);
    expect(await db.prisma.centralGraph.count()).toBe(before);
  });
});
