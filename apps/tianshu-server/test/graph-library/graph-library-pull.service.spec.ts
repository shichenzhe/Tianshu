// 无头端工作流团队库拉取编排（2026-12-30 移动端接入批）真库钉测：
// createTestDb（db push 以 schema 为单一事实源——镜像三列随迁移 20 在场），
// 覆盖 outcome 判别联合的五臂与落地细节（引用重写 / 镜像三列 / P-40 对齐
// 不动 / P-62 覆盖闸 / §7.4 detach / 重绑清单查表）。graph-library.service
// .spec 的真库用例同款手法（A9 先例）。
import { validateGraph } from '@tianshu/core/dist/graph-schema';
import { COMPANION_USER_ID } from 'src/commons/config/tianshu-config.entity';
import { GraphRepository } from 'src/modules/graph/graph.repository';
import { GraphLibraryPullService } from 'src/modules/team/graph-library-pull.service';
import type { GraphLibraryPullResult } from '@tianshu/protocol';
import { createTestDb, type TestDb } from '../support/test-db';

// ─── 夹具：最小合法图（照 core graph-team-library.test 的节点形状）───

type Raw = Record<string, unknown>;

const llm = (id: string, extra: Raw = {}): Raw => ({
  id,
  name: id,
  onError: 'abort',
  kind: 'llm',
  modelId: 1,
  prompt: 'p',
  outputMode: 'text',
  tools: false,
  timeoutMs: 180_000,
  retries: 0,
  ...extra,
});

const subflow = (id: string, graphId: number, name = id): Raw => ({
  id,
  name,
  onError: 'abort',
  kind: 'subflow',
  graphId,
  inputs: [],
  async: false,
});

const database = (id: string, extra: Raw = {}): Raw => ({
  id,
  name: id,
  onError: 'abort',
  kind: 'database',
  engine: 'postgres',
  sqlitePath: '',
  host: '',
  port: 5432,
  database: '',
  username: '',
  password: '',
  sql: 'select 1',
  params: [],
  maxRows: 1000,
  batchSource: '',
  retries: 0,
  ...extra,
});

function chainEdges(nodes: Raw[]): Raw[] {
  const ids = nodes.map((node) => node.id);
  const hops = ids.slice(0, -1).map((from, i) => ({ from, to: ids[i + 1] }));
  return [...hops, { from: ids[ids.length - 1], to: 'END' }];
}

/** 最小合法图：构造即过 validateGraph（夹具坏了直接抛，不伪装成被测行为失败） */
function graphJson(nodes: Raw[], edges?: Raw[]): string {
  const graph = {
    version: 1,
    inputSchema: {},
    nodes,
    edges: edges ?? chainEdges(nodes),
  };
  const result = validateGraph(graph);
  if (!result.ok) {
    throw new Error(`夹具不是合法图: ${JSON.stringify(result.issues)}`);
  }
  return JSON.stringify(graph);
}

type LooseNode = { id: string; kind?: string; graphId?: number };

const nodesOf = (json: string): LooseNode[] =>
  (JSON.parse(json) as { nodes: LooseNode[] }).nodes;

/** 中心条目行（直接落 CentralGraph 表——发布面绕过，编排语义在 pull 侧） */
async function createCentral(
  db: TestDb,
  params: {
    id: string;
    name: string;
    graphJson: string;
    refs?: Array<{ nodeId: string; refCentralId: string; refName: string }>;
    version?: number;
  },
): Promise<void> {
  await db.prisma.centralGraph.create({
    data: {
      id: params.id,
      name: params.name,
      graphJson: params.graphJson,
      refsJson: JSON.stringify(params.refs ?? []),
      version: params.version ?? 1,
      createdByMemberId: 'creator',
      lastModifiedByMemberId: 'creator',
    },
  });
}

/** 无头端库镜像行（预检 / detach 用例直接落行） */
async function createMirror(
  db: TestDb,
  params: {
    name: string;
    centralId: string;
    graphJson: string;
    version?: number;
    centralVersion?: number | null;
    lastSyncedLocalVersion?: number | null;
  },
): Promise<{ id: number; version: number }> {
  const row = await db.prisma.graphDefinition.create({
    data: {
      name: params.name,
      graphJson: params.graphJson,
      userId: COMPANION_USER_ID,
      version: params.version ?? 1,
      centralId: params.centralId,
      centralVersion: params.centralVersion ?? null,
      lastSyncedLocalVersion: params.lastSyncedLocalVersion ?? null,
    },
  });
  return { id: row.id, version: row.version };
}

describe('GraphLibraryPullService（无头端拉取编排，真库）', () => {
  let db: TestDb;
  let svc: GraphLibraryPullService;

  beforeAll(async () => {
    db = await createTestDb();
    svc = new GraphLibraryPullService(
      db.prisma,
      new GraphRepository(db.prisma),
    );
  }, 120_000);

  afterAll(async () => {
    await db.cleanup();
  });

  it('新拉取：根条目无引用 → 新建图行 + 镜像三列 + 重绑清单（model 未命中）', async () => {
    await createCentral(db, {
      id: 'c-root-1',
      name: '中心图甲',
      graphJson: graphJson([llm('n1', { modelId: 999 })]),
    });
    const result = await svc.pull('c-root-1', false);
    expect(result.outcome).toBe('pulled');
    if (result.outcome !== 'pulled') return;
    expect(result.pulled).toHaveLength(1);
    expect(result.pulled[0]).toMatchObject({
      centralId: 'c-root-1',
      created: true,
      aligned: false,
    });
    // 落地行：伴生用户名下、镜像三列对齐点
    const row = await db.prisma.graphDefinition.findUniqueOrThrow({
      where: { id: result.pulled[0].localId },
    });
    expect(row.userId).toBe(COMPANION_USER_ID);
    expect(row.centralId).toBe('c-root-1');
    expect(row.centralVersion).toBe(1);
    expect(row.lastSyncedLocalVersion).toBe(row.version);
    // 重绑清单：llm 的 modelId=999 无头端没有 → hit=false
    expect(result.rebind).toEqual([
      {
        graphId: row.id,
        graphName: '中心图甲',
        nodeName: 'n1',
        nodeKind: 'llm',
        kind: 'model',
        refId: 999,
        hit: false,
      },
    ]);
  });

  it('闭包拉取：依赖先落地（postOrder），根图的 subflow graphId 重写到本地 id', async () => {
    await createCentral(db, {
      id: 'c-dep-1',
      name: '子流程',
      graphJson: graphJson([llm('n1')]),
    });
    await createCentral(db, {
      id: 'c-root-2',
      name: '父流程',
      graphJson: graphJson([subflow('s1', 42), llm('n1')]),
      refs: [{ nodeId: 's1', refCentralId: 'c-dep-1', refName: '子流程' }],
    });
    const result = await svc.pull('c-root-2', false);
    expect(result.outcome).toBe('pulled');
    if (result.outcome !== 'pulled') return;
    expect(result.pulled.map((p) => p.centralId)).toEqual([
      'c-dep-1',
      'c-root-2',
    ]);
    const depId = result.pulled[0].localId;
    const rootRow = await db.prisma.graphDefinition.findUniqueOrThrow({
      where: { id: result.pulled[1].localId },
    });
    const subNode = nodesOf(rootRow.graphJson).find((n) => n.id === 's1');
    expect(subNode?.graphId).toBe(depId);
  });

  it('引用边指认（refsJson 带名字）：依赖缺 → blocked CLOSURE_MISSING 带名字；坏边（nodeId 不在图里）→ 同码带指认', async () => {
    await createCentral(db, {
      id: 'c-root-3',
      name: '缺依赖图',
      graphJson: graphJson([llm('n1')]),
      refs: [{ nodeId: 'n1', refCentralId: 'c-gone', refName: '被删的子图' }],
    });
    const missing = await svc.pull('c-root-3', false);
    expect(missing).toEqual({
      outcome: 'blocked',
      code: 'GRAPH_LIB_CLOSURE_MISSING',
      names: ['被删的子图'],
    });
    // 坏边：边指的 nodeId 不在图内（() => 0 探测）——边原样写、条目名带上
    await createCentral(db, {
      id: 'c-root-4',
      name: '坏边图',
      graphJson: graphJson([llm('n1')]),
      refs: [{ nodeId: 'ghost', refCentralId: 'c-dep-1', refName: 'x' }],
    });
    const badEdge = await svc.pull('c-root-4', false);
    expect(badEdge.outcome).toBe('blocked');
    if (badEdge.outcome !== 'blocked') return;
    expect(badEdge.code).toBe('GRAPH_LIB_CLOSURE_MISSING');
    expect(badEdge.names.join(' ')).toContain('x');
  });

  it('环：A ↔ B → blocked CLOSURE_CYCLE；根缺且无镜像 → blocked NOT_FOUND', async () => {
    await createCentral(db, {
      id: 'c-cyc-a',
      name: '环甲',
      graphJson: graphJson([llm('n1')]),
      refs: [{ nodeId: 'n1', refCentralId: 'c-cyc-b', refName: '环乙' }],
    });
    await createCentral(db, {
      id: 'c-cyc-b',
      name: '环乙',
      graphJson: graphJson([llm('n1')]),
      refs: [{ nodeId: 'n1', refCentralId: 'c-cyc-a', refName: '环甲' }],
    });
    const cycle = await svc.pull('c-cyc-a', false);
    expect(cycle.outcome).toBe('blocked');
    if (cycle.outcome !== 'blocked') return;
    expect(cycle.code).toBe('GRAPH_LIB_CLOSURE_CYCLE');
    expect(cycle.names).toEqual(['环甲', '环乙']);
    const notFound = await svc.pull('c-never', false);
    expect(notFound).toEqual({
      outcome: 'blocked',
      code: 'GRAPH_LIB_NOT_FOUND',
      names: ['c-never'],
    });
  });

  it('覆盖闸（P-62）：闭包成员镜像有未同步改动、没带 confirmOverwrite → needOverwriteConfirm（什么都不写）；带了 → 就地更新', async () => {
    await createCentral(db, {
      id: 'c-root-5',
      name: '覆盖图',
      version: 2,
      graphJson: graphJson([llm('n1', { prompt: '中心新版' })]),
    });
    const mirror = await createMirror(db, {
      name: '本地改过的镜像',
      centralId: 'c-root-5',
      graphJson: graphJson([llm('n1', { prompt: '本地改' })]),
      centralVersion: 1,
      lastSyncedLocalVersion: 1,
    });
    // 镜像行版本已被本地编辑推到 2（version 自增），预检记录的是读到的 version
    await db.prisma.graphDefinition.update({
      where: { id: mirror.id },
      data: { version: { increment: 1 } },
    });
    const gate = await svc.pull('c-root-5', false);
    expect(gate).toEqual({
      outcome: 'needOverwriteConfirm',
      names: ['本地改过的镜像'],
    });
    // 闸后零写入：graphJson 还是本地版
    const untouched = await db.prisma.graphDefinition.findUniqueOrThrow({
      where: { id: mirror.id },
    });
    expect(untouched.graphJson).toContain('本地改');
    // 带确认 → 覆盖（就地更新、行 id 不变）
    const pulled = await svc.pull('c-root-5', true);
    expect(pulled.outcome).toBe('pulled');
    if (pulled.outcome !== 'pulled') return;
    const landed = pulled.pulled.find((p) => p.centralId === 'c-root-5');
    expect(landed).toMatchObject({
      localId: mirror.id,
      created: false,
      aligned: false,
    });
    const updated = await db.prisma.graphDefinition.findUniqueOrThrow({
      where: { id: mirror.id },
    });
    expect(updated.graphJson).toContain('中心新版');
    expect(updated.centralVersion).toBe(2);
    expect(updated.lastSyncedLocalVersion).toBe(updated.version);
  });

  it('对齐不动（P-40）：镜像 centralVersion == 中心当前版且本地没改 → aligned: true，行不重写（updatedAt 不动）', async () => {
    await createCentral(db, {
      id: 'c-root-6',
      name: '对齐图',
      version: 1,
      graphJson: graphJson([llm('n1')]),
    });
    const mirror = await createMirror(db, {
      name: '对齐镜像',
      centralId: 'c-root-6',
      graphJson: graphJson([llm('n1')]),
      centralVersion: 1,
      lastSyncedLocalVersion: 1,
    });
    const before = await db.prisma.graphDefinition.findUniqueOrThrow({
      where: { id: mirror.id },
    });
    const result = await svc.pull('c-root-6', false);
    expect(result.outcome).toBe('pulled');
    if (result.outcome !== 'pulled') return;
    expect(result.pulled[0]).toMatchObject({
      localId: mirror.id,
      created: false,
      aligned: true,
    });
    const after = await db.prisma.graphDefinition.findUniqueOrThrow({
      where: { id: mirror.id },
    });
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
    expect(after.version).toBe(before.version);
  });

  it('中心已删（§7.4）：根缺 + 无头端确有镜像 → detached + 三列清空；同条目再拉 → blocked NOT_FOUND', async () => {
    const mirror = await createMirror(db, {
      name: '待 detach 的镜像',
      centralId: 'c-deleted',
      graphJson: graphJson([llm('n1')]),
      centralVersion: 3,
      lastSyncedLocalVersion: 1,
    });
    const result = await svc.pull('c-deleted', false);
    expect(result).toEqual({ outcome: 'detached' });
    const row = await db.prisma.graphDefinition.findUniqueOrThrow({
      where: { id: mirror.id },
    });
    expect(row.centralId).toBeNull();
    expect(row.centralVersion).toBeNull();
    expect(row.lastSyncedLocalVersion).toBeNull();
    // 行本体保留（转回纯本地）
    expect(row.name).toBe('待 detach 的镜像');
    // detach 后再拉：无镜像 → blocked NOT_FOUND
    expect(await svc.pull('c-deleted', false)).toEqual({
      outcome: 'blocked',
      code: 'GRAPH_LIB_NOT_FOUND',
      names: ['c-deleted'],
    });
  });

  it('重绑查表命中：model 经 provider.userId 过滤——命中行 hit=true；dataSource 恒 hit=false（无头端无凭据库）', async () => {
    const provider = await db.prisma.provider.create({
      data: {
        name: '甲',
        type: 'openai',
        baseUrl: 'https://x',
        userId: COMPANION_USER_ID,
      },
    });
    const model = await db.prisma.model.create({
      data: { providerId: provider.id, modelId: 'm1' },
    });
    await createCentral(db, {
      id: 'c-root-7',
      name: '重绑图',
      graphJson: graphJson([
        llm('n1', { modelId: model.id }),
        database('n2', { dataSourceId: 77 }),
      ]),
    });
    const result = await svc.pull('c-root-7', false);
    expect(result.outcome).toBe('pulled');
    if (result.outcome !== 'pulled') return;
    const hits = new Map(result.rebind.map((hit) => [hit.nodeName, hit]));
    expect(hits.get('n1')).toMatchObject({ kind: 'model', hit: true });
    expect(hits.get('n2')).toMatchObject({
      kind: 'dataSource',
      refId: 77,
      hit: false,
    });
  });

  it('落地途中镜像被改（预检之后有人保存，version 对不上）→ localChanged，行不被动', async () => {
    await createCentral(db, {
      id: 'c-root-8',
      name: '竞态图',
      version: 2,
      graphJson: graphJson([llm('n1')]),
    });
    const mirror = await createMirror(db, {
      name: '竞态镜像',
      centralId: 'c-root-8',
      graphJson: graphJson([llm('n1')]),
      centralVersion: 1,
      lastSyncedLocalVersion: 1,
    });
    // 预检会读到 version=1（未同步改动不成立——预检放行）；
    // 落地前把行 version 推高（模拟预检之后有人保存）→ updateGraph 乐观锁败者
    const svcWithSpy = new GraphLibraryPullService(
      db.prisma,
      new GraphRepository(db.prisma),
    );
    const findMirrorSpy = jest.spyOn(
      GraphLibraryPullService.prototype as unknown as {
        findMirror: (centralId: string) => Promise<unknown>;
      },
      'findMirror',
    );
    let calls = 0;
    findMirrorSpy.mockImplementation(async (centralId: string) => {
      calls += 1;
      // 预检（第 1 次）回原行；落地（第 2 次）回 version+1 的行——预检后有人保存
      const row = await db.prisma.graphDefinition.findFirstOrThrow({
        where: { centralId, userId: COMPANION_USER_ID },
      });
      if (calls === 2) {
        return { ...row, version: row.version + 1 };
      }
      return row;
    });
    try {
      const result: GraphLibraryPullResult = await svcWithSpy.pull(
        'c-root-8',
        false,
      );
      expect(result).toEqual({ outcome: 'localChanged' });
      // 行未被动过
      const row = await db.prisma.graphDefinition.findUniqueOrThrow({
        where: { id: mirror.id },
      });
      expect(row.graphJson).toContain('n1');
      expect(row.centralVersion).toBe(1);
    } finally {
      findMirrorSpy.mockRestore();
    }
  });
});
