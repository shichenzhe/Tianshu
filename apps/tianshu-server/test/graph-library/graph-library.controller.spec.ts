// 工作流团队共享 graphLibrary（设计 2026-12-28 §5.2 / §6.3）Task 3：graph-library
// 八端点 HTTP e2e——publish 单条 / 级联批次（refs 的 clientKey→uuid 换算落
// refsJson）/ 同名拒与整批原子（一个事务全成或全不成，裁定 P-15）/ list·get
// 形状（list 不含 graphJson、get 含）+ graphPull 审计（detail 携 graphId）/
// sync 乐观锁（409 body 恰 {success:false, version, lastModifiedBy}）/ force
// 越过 baseVersion 比对 / delete 权限矩阵（创建者 / owner / 他人 403）+ 被
// 引用拒删 IN_USE + 级联删版本行 / versions·version-get 形状 / rollback 追加
// 新版 / 错误码信封（message 恰 GRAPH_LIB_* 码、404 真状态码——桌面 detach
// 据此，裁定 P-3 / P-27）/ 五 action 审计进活动流（TEAM_ACTIVITY_ACTIONS
// additive，P-12b）/ 无成员头 401（@TeamFace 强制）。真装配照
// case-library.controller.spec harness（真实守卫链 + 拦截器 + 过滤器 + 临时库）。
import { INestApplication } from '@nestjs/common';
import * as http from 'node:http';
import request from 'supertest';
import type { Response as SupertestResponse } from 'supertest';
import { TeamMemberService } from 'src/modules/team/team-member.service';
import { REMOVED_MEMBER_NAME } from 'src/modules/team/member-display';
import { LoggerFactory } from 'src/commons/log/logger-factory';
import { createTestDb, type TestDb } from '../support/test-db';
import { createTeamTestApp } from '../team/team-test-app';
import { asApiBody } from '../helpers/api-body';

/** publish 批内单项（协议 GraphLibraryPublishEntry 同形；测试面字段可选） */
interface EntryInput {
  clientKey: string;
  name: string;
  description?: string | null;
  graphJson?: string;
  refs?: Array<{
    nodeId: string;
    refName: string;
    clientKey?: string;
    refCentralId?: string;
  }>;
}

interface PublishItem {
  clientKey: string;
  centralId: string;
  version: number;
}

const NOT_FOUND = 'GRAPH_LIB_NOT_FOUND';
const NAME_TAKEN = 'GRAPH_LIB_NAME_TAKEN';
const IN_USE = 'GRAPH_LIB_IN_USE';
const UNKNOWN_ID = '00000000-0000-0000-0000-000000000000';
const GRAPH_JSON = JSON.stringify({
  nodes: [{ id: 'm1', kind: 'llm' }],
  edges: [],
});
const GRAPH_JSON_V2 = JSON.stringify({
  nodes: [{ id: 'n1', kind: 'subflow', graphId: 9 }],
  edges: [],
});

/** TeamStatusFilter 普通信封（403/404/409）：code 走 ErrorCodeFactory、data 恒
 *  null、message 恰错误码字符串（裁定 P-27：明细不随信封走） */
function expectEnvelope(
  res: SupertestResponse,
  status: number,
  code: string,
  message: string,
): void {
  expect(res.status).toBe(status);
  expect(res.body).toEqual({ code, success: false, data: null, message });
}

describe('GraphLibraryController（工作流团队共享 spec 2026-12-28）', () => {
  let db: TestDb;
  let app: INestApplication;
  let server: http.Server;
  let svc: TeamMemberService;
  const TOKEN_KEY = 'TIANSHU_TOKEN';
  const STATIC_TOKEN = 'st-graph-library-test';
  let originalToken: string | undefined;
  // 身份夹具：owner 任意删、成员甲乙覆盖创建者 / 他人 / 并发写冲突面
  let ownerAk = '';
  let ownerMemberId = '';
  let jiaAk = '';
  let jiaMemberId = '';
  let yiAk = '';
  let yiMemberId = '';
  const JIA_NAME = '成员甲';
  const YI_NAME = '成员乙';

  const bearer = () => ({ Authorization: `Bearer ${STATIC_TOKEN}` });

  /** 成员请求头（静态 token + 成员 AK 双凭证） */
  const asMember = (ak: string) => ({
    Authorization: `Bearer ${STATIC_TOKEN}`,
    'X-Tianshu-Member': ak,
  });

  const post = (path: string, ak: string, body: object) =>
    request(server).post(`/graph-library/${path}`).set(asMember(ak)).send(body);

  const get = (
    path: string,
    ak: string,
    query: Record<string, string | number>,
  ) =>
    request(server)
      .get(`/graph-library/${path}`)
      .set(asMember(ak))
      .query(query);

  /** 缺省条目：带描述、无 refs、GRAPH_JSON（可逐字段覆写） */
  const entry = (
    clientKey: string,
    name: string,
    extra: Partial<EntryInput> = {},
  ): EntryInput => ({
    clientKey,
    name,
    description: `${name}的描述`,
    graphJson: GRAPH_JSON,
    refs: [],
    ...extra,
  });

  /** 发布一批（期望 200），回 items（按批序） */
  const publish = async (
    ak: string,
    entries: EntryInput[],
  ): Promise<PublishItem[]> => {
    const res = await post('publish', ak, { entries }).expect(200);
    return asApiBody<{ items: PublishItem[] }>(res).data.items;
  };

  /** 单图同步载荷（缺省：不改名、无 refs、GRAPH_JSON） */
  const syncBody = (
    centralId: string,
    baseVersion: number,
    name: string,
    extra: Record<string, unknown> = {},
  ) => ({
    centralId,
    baseVersion,
    name,
    description: null,
    graphJson: GRAPH_JSON,
    refs: [],
    ...extra,
  });

  const graphRow = (id: string) =>
    db.prisma.centralGraph.findUnique({ where: { id } });

  const versionCount = (graphId: string) =>
    db.prisma.centralGraphVersion.count({ where: { graphId } });

  /** 两表行数（整批原子断言面） */
  const rowCount = async () => ({
    graphs: await db.prisma.centralGraph.count(),
    versions: await db.prisma.centralGraphVersion.count(),
  });

  const listRows = async (ak: string) =>
    asApiBody<Array<Record<string, unknown>>>(
      await get('list', ak, {}).expect(200),
    ).data;

  beforeAll(async () => {
    originalToken = process.env[TOKEN_KEY];
    delete process.env[TOKEN_KEY]; // claim 前置校验逐请求读 env——先删后设
    db = await createTestDb();
    const booted = await createTeamTestApp(db);
    app = booted.app;
    server = booted.server;
    svc = app.get(TeamMemberService);
    process.env[TOKEN_KEY] = STATIC_TOKEN;
    // owner 认领 + 两名普通成员（甲/乙）——AK 明文夹具供 HTTP 双凭证
    const claimed = await request(server)
      .post('/team/claim-owner')
      .set(bearer())
      .send({ displayName: '站长' })
      .expect(200);
    ownerAk = asApiBody<{ ak: string }>(claimed).data.ak;
    ownerMemberId = (await svc.resolveByAk(ownerAk))!.memberId;
    jiaAk = (
      await svc.joinByInvite(
        (await svc.createInviteCode({})).inviteCode,
        JIA_NAME,
      )
    ).ak;
    jiaMemberId = (await svc.resolveByAk(jiaAk))!.memberId;
    yiAk = (
      await svc.joinByInvite(
        (await svc.createInviteCode({})).inviteCode,
        YI_NAME,
      )
    ).ak;
    yiMemberId = (await svc.resolveByAk(yiAk))!.memberId;
  }, 120_000);

  afterAll(async () => {
    await app.close();
    // winston 轮转传输器持临时根内日志文件句柄——清场前统一收口
    app.get(LoggerFactory).closeAll();
    await db.cleanup();
    if (originalToken === undefined) {
      delete process.env[TOKEN_KEY];
    } else {
      process.env[TOKEN_KEY] = originalToken;
    }
  });

  describe('GET /graph-library/list', () => {
    it('空库 → data 恰 []', async () => {
      const res = await get('list', yiAk, {}).expect(200);
      expect(asApiBody(res).success).toBe(true);
      expect(asApiBody<unknown[]>(res).data).toEqual([]);
    });

    it('有条目：不含 graphJson、带 refsJson/tagsJson、创建人与修改人是 displayName、lastModifiedAt 倒序', async () => {
      const [a, b, c] = await publish(jiaAk, [
        entry('a', '列表甲'),
        entry('b', '列表乙'),
        entry('c', '列表丙'),
      ]);
      // 同批发布 lastModifiedAt 同值——显式错开钉倒序（a 最新 → 在最前）
      const base = Date.now() + 3 * 24 * 3600 * 1000;
      for (const [i, item] of [a, b, c].entries()) {
        await db.prisma.centralGraph.update({
          where: { id: item.centralId },
          data: { lastModifiedAt: new Date(base - i * 3600 * 1000) },
        });
      }
      const rows = await listRows(yiAk);
      expect(rows.slice(0, 3).map((r) => r.id)).toEqual([
        a.centralId,
        b.centralId,
        c.centralId,
      ]);
      expect(rows.some((r) => 'graphJson' in r)).toBe(false);
      expect(rows[0]).toEqual({
        id: a.centralId,
        name: '列表甲',
        description: '列表甲的描述',
        tagsJson: null,
        refsJson: '[]',
        version: 1,
        createdBy: JIA_NAME,
        lastModifiedBy: JIA_NAME,
        lastModifiedAt: new Date(base).toISOString(),
      });
    });

    it('创建人被移除后 创建人/修改人回落「（已移除成员）」', async () => {
      const bingAk = (
        await svc.joinByInvite(
          (await svc.createInviteCode({})).inviteCode,
          '成员丙',
        )
      ).ak;
      const [item] = await publish(bingAk, [entry('bing', '丙的工作流')]);
      await svc.revoke((await svc.resolveByAk(bingAk))!.memberId);
      const mine = (await listRows(yiAk)).find((r) => r.id === item.centralId);
      expect(mine).toMatchObject({
        createdBy: REMOVED_MEMBER_NAME,
        lastModifiedBy: REMOVED_MEMBER_NAME,
      });
    });

    it('同批发布 lastModifiedAt 同值 → 按 id 倒序定序（裁定 P-29：排序加次键）', async () => {
      // 五条同批：批序恰等于 id 倒序的概率只有 1/120——无次键时本断言几乎必红
      const items = await publish(
        jiaAk,
        ['p', 'q', 'r', 's', 't'].map((key) => entry(key, `同批${key}`)),
      );
      const ids = items.map((item) => item.centralId);
      const idSet = new Set(ids);
      const mine = (await listRows(yiAk)).filter((row) =>
        idSet.has(row.id as string),
      );
      // 前提：同批确为同一时间戳（否则本用例测不到并列路径）
      expect(new Set(mine.map((row) => row.lastModifiedAt)).size).toBe(1);
      expect(mine.map((row) => row.id)).toEqual([...ids].sort().reverse());
    });
  });

  describe('GET /graph-library/get', () => {
    it('存在 → 详情含 graphJson 全量 + graphPull 审计（detail 携 graphId）', async () => {
      const detailJson = JSON.stringify({ nodes: [{ id: 'n1' }] });
      const [item] = await publish(jiaAk, [
        entry('g1', '详情用', { graphJson: detailJson }),
      ]);
      const body = asApiBody<{
        graphJson: string;
        refsJson: string;
        version: number;
        name: string;
        description: string | null;
        createdBy: string;
        lastModifiedBy: string;
      }>(await get('get', yiAk, { id: item.centralId }).expect(200));
      expect(body.success).toBe(true);
      expect(body.data).toMatchObject({
        id: item.centralId,
        name: '详情用',
        description: '详情用的描述',
        graphJson: detailJson,
        refsJson: '[]',
        version: 1,
        createdBy: JIA_NAME,
        lastModifiedBy: JIA_NAME,
      });
      const log = await db.prisma.memberActionLog.findFirst({
        where: { action: 'graphPull', detail: `graphId=${item.centralId}` },
      });
      expect(log).toBeTruthy();
      expect(log!.memberId).toBe(yiMemberId);
    });

    it('不存在 → 404 真状态码，信封 message 恰 GRAPH_LIB_NOT_FOUND', async () => {
      const res = await get('get', yiAk, { id: UNKNOWN_ID }).expect(404);
      expectEnvelope(res, 404, '4040', NOT_FOUND);
    });
  });

  describe('POST /graph-library/publish（建 v1）', () => {
    it('单条 → 200 {items:[{clientKey, centralId, version:1}]} + 主行（refsJson "[]"、tagsJson null）+ v1 快照 + graphPublish 审计（detail 携 graphIds）', async () => {
      const before = await rowCount();
      const items = await publish(jiaAk, [
        entry('solo', '单发工作流', { description: null }),
      ]);
      expect(items).toEqual([
        {
          clientKey: 'solo',
          centralId: expect.any(String) as string,
          version: 1,
        },
      ]);
      const row = await graphRow(items[0].centralId);
      expect(row).toMatchObject({
        name: '单发工作流',
        description: null,
        graphJson: GRAPH_JSON,
        tagsJson: null,
        refsJson: '[]',
        version: 1,
        createdByMemberId: jiaMemberId,
        lastModifiedByMemberId: jiaMemberId,
      });
      const snaps = await db.prisma.centralGraphVersion.findMany({
        where: { graphId: items[0].centralId },
      });
      expect(snaps).toHaveLength(1);
      expect(snaps[0]).toMatchObject({
        version: 1,
        name: '单发工作流',
        description: null,
        graphJson: GRAPH_JSON,
        refsJson: '[]',
        modifiedByMemberId: jiaMemberId,
      });
      expect(await rowCount()).toEqual({
        graphs: before.graphs + 1,
        versions: before.versions + 1,
      });
      const log = await db.prisma.memberActionLog.findFirst({
        where: {
          action: 'graphPublish',
          detail: { contains: items[0].centralId },
        },
      });
      expect(log!.memberId).toBe(jiaMemberId);
      expect(log!.detail).toBe(`graphIds=${items[0].centralId}`);
    });

    it('级联两条：A 的 ref 以 clientKey 指向批内 B → refsJson 按值换成 B 的 uuid（主行与 v1 快照同值），items 按批序', async () => {
      const items = await publish(jiaAk, [
        entry('a', '父流程', {
          refs: [{ nodeId: 'n1', refName: '子流程', clientKey: 'b' }],
        }),
        entry('b', '子流程'),
      ]);
      expect(items.map((i) => i.clientKey)).toEqual(['a', 'b']);
      const [a, b] = items;
      const rowA = await graphRow(a.centralId);
      expect(rowA!.refsJson).toBe(
        `[{"nodeId":"n1","refCentralId":"${b.centralId}","refName":"子流程"}]`,
      );
      const snapA = await db.prisma.centralGraphVersion.findFirst({
        where: { graphId: a.centralId, version: 1 },
      });
      expect(snapA!.refsJson).toBe(rowA!.refsJson);
      expect((await graphRow(b.centralId))!.refsJson).toBe('[]');
      const log = await db.prisma.memberActionLog.findFirst({
        where: {
          action: 'graphPublish',
          detail: `graphIds=${a.centralId},${b.centralId}`,
        },
      });
      expect(log!.memberId).toBe(jiaMemberId);
    });

    it('ref 以 refCentralId 指向已在中心的条目 → 原样落库不换算', async () => {
      const [existing] = await publish(jiaAk, [entry('x', '既有子流程')]);
      const [a] = await publish(yiAk, [
        entry('a', '引用既有', {
          refs: [
            {
              nodeId: 'n9',
              refName: '既有子流程',
              refCentralId: existing.centralId,
            },
          ],
        }),
      ]);
      expect((await graphRow(a.centralId))!.refsJson).toBe(
        `[{"nodeId":"n9","refCentralId":"${existing.centralId}","refName":"既有子流程"}]`,
      );
    });

    it('同名条目已存在 → 409 GRAPH_LIB_NAME_TAKEN（普通信封），整批不写（原子）', async () => {
      await publish(jiaAk, [entry('dup', '重名工作流')]);
      const before = await rowCount();
      const res = await post('publish', yiAk, {
        entries: [entry('n1', '全新甲'), entry('n2', '重名工作流')],
      }).expect(409);
      expectEnvelope(res, 409, '4090', NAME_TAKEN);
      expect(await rowCount()).toEqual(before);
    });

    it('批内重名 → 409 GRAPH_LIB_NAME_TAKEN，整批不写', async () => {
      const before = await rowCount();
      const res = await post('publish', jiaAk, {
        entries: [entry('p', '批内同名'), entry('q', '批内同名')],
      }).expect(409);
      expectEnvelope(res, 409, '4090', NAME_TAKEN);
      expect(await rowCount()).toEqual(before);
    });

    it('ref 的 refCentralId 不存在 → 404 GRAPH_LIB_NOT_FOUND，整批不写', async () => {
      const before = await rowCount();
      const res = await post('publish', jiaAk, {
        entries: [
          entry('a', '悬空引用'),
          entry('b', '连带回滚', {
            refs: [{ nodeId: 'n1', refName: '缺', refCentralId: UNKNOWN_ID }],
          }),
        ],
      }).expect(404);
      expectEnvelope(res, 404, '4040', NOT_FOUND);
      expect(await rowCount()).toEqual(before);
    });

    const BAD_REF_CASES: Array<[string, EntryInput['refs']]> = [
      [
        'clientKey 与 refCentralId 同时给',
        [
          {
            nodeId: 'n1',
            refName: 'x',
            clientKey: 'self',
            refCentralId: UNKNOWN_ID,
          },
        ],
      ],
      ['clientKey 与 refCentralId 都不给', [{ nodeId: 'n1', refName: 'x' }]],
      [
        'clientKey 不在本批条目中',
        [{ nodeId: 'n1', refName: 'x', clientKey: 'ghost' }],
      ],
    ];

    it.each(BAD_REF_CASES)(
      '坏引用边（%s）→ 400，整批不写',
      async (_label, refs) => {
        const before = await rowCount();
        const res = await post('publish', jiaAk, {
          entries: [entry('a', '坏引用', { refs })],
        }).expect(400);
        expect(asApiBody(res)).toMatchObject({ success: false, data: null });
        expect(asApiBody(res).message.length).toBeGreaterThan(0);
        expect(await rowCount()).toEqual(before);
      },
    );

    it('批内 clientKey 重复 → 400，整批不写', async () => {
      const before = await rowCount();
      const res = await post('publish', jiaAk, {
        entries: [entry('k', '键重复甲'), entry('k', '键重复乙')],
      }).expect(400);
      expect(asApiBody(res)).toMatchObject({ success: false, data: null });
      expect(asApiBody(res).message.length).toBeGreaterThan(0);
      expect(await rowCount()).toEqual(before);
    });
  });

  describe('POST /graph-library/sync（乐观锁）', () => {
    it('baseVersion 匹配 → version+1：主行四字段按值换、修改人=同步者、追加 v2 快照、graphSync 审计', async () => {
      const [sub] = await publish(jiaAk, [entry('sub', '同步目标子图')]);
      const [item] = await publish(jiaAk, [entry('main', '同步主图')]);
      const refs = [
        { nodeId: 'n1', refCentralId: sub.centralId, refName: '同步目标子图' },
      ];
      const res = await post('sync', yiAk, {
        centralId: item.centralId,
        baseVersion: 1,
        name: '同步主图·改',
        description: '改过的描述',
        graphJson: GRAPH_JSON_V2,
        refs,
      }).expect(200);
      expect(asApiBody<{ version: number }>(res).data).toEqual({ version: 2 });
      const row = await graphRow(item.centralId);
      expect(row).toMatchObject({
        name: '同步主图·改',
        description: '改过的描述',
        graphJson: GRAPH_JSON_V2,
        refsJson: `[{"nodeId":"n1","refCentralId":"${sub.centralId}","refName":"同步目标子图"}]`,
        version: 2,
        createdByMemberId: jiaMemberId,
        lastModifiedByMemberId: yiMemberId,
      });
      const snaps = await db.prisma.centralGraphVersion.findMany({
        where: { graphId: item.centralId },
        orderBy: { version: 'asc' },
      });
      expect(snaps.map((s) => s.version)).toEqual([1, 2]);
      expect(snaps[1]).toMatchObject({
        name: '同步主图·改',
        description: '改过的描述',
        graphJson: GRAPH_JSON_V2,
        refsJson: row!.refsJson,
        modifiedByMemberId: yiMemberId,
      });
      const listed = (await listRows(yiAk)).find(
        (r) => r.id === item.centralId,
      );
      expect(listed).toMatchObject({
        createdBy: JIA_NAME,
        lastModifiedBy: YI_NAME,
        version: 2,
      });
      const log = await db.prisma.memberActionLog.findFirst({
        where: {
          action: 'graphSync',
          detail: { startsWith: `graphId=${item.centralId}` },
        },
      });
      expect(log!.memberId).toBe(yiMemberId);
      expect(log!.detail).toBe(`graphId=${item.centralId};version=2`);
    });

    it('名字没变（同步不改名）不算重名 → 200', async () => {
      const [taken] = await publish(jiaAk, [entry('t', '已占用名甲')]);
      const [item] = await publish(jiaAk, [entry('same', '同名自留')]);
      const res = await post(
        'sync',
        jiaAk,
        syncBody(item.centralId, 1, '同名自留', {
          description: '内容改了名字没改',
        }),
      ).expect(200);
      expect(asApiBody<{ version: number }>(res).data).toEqual({
        version: 2,
      });
      expect(taken.version).toBe(1);
    });

    it('baseVersion 落后于中心 → 409 body 恰 {success:false, version, lastModifiedBy}；不落快照不落审计', async () => {
      const [item] = await publish(jiaAk, [entry('c', '冲突主图')]);
      // 乙先推一版（v2）——甲手里的 baseVersion 还是 1
      await post('sync', yiAk, syncBody(item.centralId, 1, '冲突主图')).expect(
        200,
      );
      const syncBefore = await db.prisma.memberActionLog.count({
        where: { action: 'graphSync' },
      });
      const stale = await post(
        'sync',
        jiaAk,
        syncBody(item.centralId, 1, '冲突主图·甲为准'),
      ).expect(409);
      expect(stale.body).toEqual({
        success: false,
        version: 2,
        lastModifiedBy: YI_NAME,
      });
      expect(Object.keys(stale.body as Record<string, unknown>).sort()).toEqual(
        ['lastModifiedBy', 'success', 'version'],
      );
      expect(await versionCount(item.centralId)).toBe(2);
      expect((await graphRow(item.centralId))!.name).toBe('冲突主图');
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'graphSync' },
        }),
      ).toBe(syncBefore);
    });

    it('force:true 越过 baseVersion 比对 → 以本地为准推一版（version 仍递增）', async () => {
      const [item] = await publish(jiaAk, [entry('f', '强制覆盖')]);
      await post('sync', yiAk, syncBody(item.centralId, 1, '强制覆盖')).expect(
        200,
      );
      const res = await post(
        'sync',
        jiaAk,
        syncBody(item.centralId, 1, '强制覆盖·甲为准', {
          description: '以甲为准',
          force: true,
        }),
      ).expect(200);
      expect(asApiBody<{ version: number }>(res).data).toEqual({ version: 3 });
      expect(await graphRow(item.centralId)).toMatchObject({
        name: '强制覆盖·甲为准',
        description: '以甲为准',
        version: 3,
        lastModifiedByMemberId: jiaMemberId,
      });
    });

    it('改名撞别的条目的名字 → 409 GRAPH_LIB_NAME_TAKEN，行不动', async () => {
      await publish(jiaAk, [entry('t', '别人的工作流')]);
      const [item] = await publish(jiaAk, [entry('m', '自己的工作流')]);
      const res = await post(
        'sync',
        yiAk,
        syncBody(item.centralId, 1, '别人的工作流'),
      ).expect(409);
      expectEnvelope(res, 409, '4090', NAME_TAKEN);
      expect(await graphRow(item.centralId)).toMatchObject({
        name: '自己的工作流',
        version: 1,
        lastModifiedByMemberId: jiaMemberId,
      });
      expect(await versionCount(item.centralId)).toBe(1);
    });

    it('同步到不存在的 centralId → 404 GRAPH_LIB_NOT_FOUND（桌面据此 detach）', async () => {
      const res = await post(
        'sync',
        yiAk,
        syncBody(UNKNOWN_ID, 1, '中心已删'),
      ).expect(404);
      expectEnvelope(res, 404, '4040', NOT_FOUND);
    });

    it('refs 指向不存在的条目 → 404 GRAPH_LIB_NOT_FOUND，行不动', async () => {
      const [item] = await publish(jiaAk, [entry('r', '悬空同步')]);
      const res = await post(
        'sync',
        yiAk,
        syncBody(item.centralId, 1, '悬空同步', {
          refs: [{ nodeId: 'n1', refCentralId: UNKNOWN_ID, refName: '缺' }],
        }),
      ).expect(404);
      expectEnvelope(res, 404, '4040', NOT_FOUND);
      expect(await graphRow(item.centralId)).toMatchObject({
        version: 1,
        lastModifiedByMemberId: jiaMemberId,
      });
    });
  });

  describe('POST /graph-library/delete（权限矩阵 + 被引用拒删）', () => {
    it('member 删他人 → 403 且行保留、零 graphDelete 审计', async () => {
      const [others] = await publish(jiaAk, [entry('o', '甲的工作流')]);
      const deleteBefore = await db.prisma.memberActionLog.count({
        where: { action: 'graphDelete' },
      });
      const res = await post('delete', yiAk, { id: others.centralId }).expect(
        403,
      );
      expect(res.status).toBe(403);
      expect(asApiBody(res)).toMatchObject({
        code: '4030',
        success: false,
        data: null,
      });
      expect(asApiBody(res).message.length).toBeGreaterThan(0);
      expect(await graphRow(others.centralId)).toBeTruthy();
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'graphDelete' },
        }),
      ).toBe(deleteBefore);
    });

    it('创建者删自己 → 成功：主行与版本行一并清 + graphDelete 审计（detail 携 graphId;version）', async () => {
      const [mine] = await publish(jiaAk, [entry('d1', '甲的两版')]);
      await post('sync', jiaAk, syncBody(mine.centralId, 1, '甲的两版')).expect(
        200,
      );
      expect(await versionCount(mine.centralId)).toBe(2);
      const deleteBefore = await db.prisma.memberActionLog.count({
        where: { action: 'graphDelete' },
      });
      await post('delete', jiaAk, { id: mine.centralId }).expect(200);
      expect(await graphRow(mine.centralId)).toBeNull();
      expect(await versionCount(mine.centralId)).toBe(0);
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'graphDelete' },
        }),
      ).toBe(deleteBefore + 1);
      const log = await db.prisma.memberActionLog.findFirst({
        where: {
          action: 'graphDelete',
          detail: `graphId=${mine.centralId};version=2`,
        },
      });
      expect(log!.memberId).toBe(jiaMemberId);
    });

    it('owner 删他人的 → 成功', async () => {
      const [yis] = await publish(yiAk, [entry('y', '乙的工作流')]);
      await post('delete', ownerAk, { id: yis.centralId }).expect(200);
      expect(await graphRow(yis.centralId)).toBeNull();
      expect(await versionCount(yis.centralId)).toBe(0);
      const log = await db.prisma.memberActionLog.findFirst({
        where: {
          action: 'graphDelete',
          detail: `graphId=${yis.centralId};version=1`,
        },
      });
      expect(log!.memberId).toBe(ownerMemberId);
    });

    it('被引用（发布挂的边）→ 409 GRAPH_LIB_IN_USE，行与版本行保留；引用方删掉后才可删', async () => {
      const [parent, child] = await publish(jiaAk, [
        entry('p', '引用方', {
          refs: [{ nodeId: 'n1', refName: '被引用方', clientKey: 'c' }],
        }),
        entry('c', '被引用方'),
      ]);
      // 创建者本人与 owner 都删不掉被引用方
      for (const ak of [jiaAk, ownerAk]) {
        const res = await post('delete', ak, { id: child.centralId }).expect(
          409,
        );
        expectEnvelope(res, 409, '4090', IN_USE);
      }
      expect(await graphRow(child.centralId)).toBeTruthy();
      expect(await versionCount(child.centralId)).toBe(1);
      expect(
        await db.prisma.memberActionLog.count({
          where: {
            action: 'graphDelete',
            detail: { contains: child.centralId },
          },
        }),
      ).toBe(0);
      // 出边不挡引用方自己；引用方删掉后子条目可删
      await post('delete', jiaAk, { id: parent.centralId }).expect(200);
      await post('delete', jiaAk, { id: child.centralId }).expect(200);
      expect(await graphRow(child.centralId)).toBeNull();
    });

    it('经 sync 挂上的引用边同样拒删', async () => {
      const [parent, child] = await publish(jiaAk, [
        entry('p', '同步引用方'),
        entry('c', '同步被引用方'),
      ]);
      await post(
        'sync',
        yiAk,
        syncBody(parent.centralId, 1, '同步引用方', {
          refs: [
            {
              nodeId: 'n1',
              refCentralId: child.centralId,
              refName: '同步被引用方',
            },
          ],
        }),
      ).expect(200);
      const res = await post('delete', ownerAk, { id: child.centralId }).expect(
        409,
      );
      expectEnvelope(res, 409, '4090', IN_USE);
      expect(await graphRow(child.centralId)).toBeTruthy();
    });

    it('不存在 → 404 GRAPH_LIB_NOT_FOUND', async () => {
      const res = await post('delete', yiAk, { id: UNKNOWN_ID }).expect(404);
      expectEnvelope(res, 404, '4040', NOT_FOUND);
    });
  });

  describe('GET /graph-library/versions 与 /graph-library/version-get', () => {
    let graphId = '';
    let subId = '';
    const NAME_V2 = '版本链主图·v2';
    const G2 = JSON.stringify({ nodes: [{ id: 'n1', kind: 'subflow' }] });

    beforeAll(async () => {
      const [sub] = await publish(jiaAk, [entry('sub', '版本链子图')]);
      subId = sub.centralId;
      const [item] = await publish(jiaAk, [entry('v', '版本链主图')]);
      graphId = item.centralId;
      await post(
        'sync',
        yiAk,
        syncBody(graphId, 1, NAME_V2, {
          description: '次版描述',
          graphJson: G2,
          refs: [{ nodeId: 'n1', refCentralId: subId, refName: '版本链子图' }],
        }),
      ).expect(200);
    });

    it('versions?graphId= → 倒序两行 {version,name,modifiedBy,modifiedAt}（不含 graphJson）', async () => {
      const rows = asApiBody<Array<Record<string, unknown>>>(
        await get('versions', yiAk, { graphId }).expect(200),
      ).data;
      expect(rows).toEqual([
        {
          version: 2,
          name: NAME_V2,
          modifiedBy: YI_NAME,
          modifiedAt: expect.any(String) as string,
        },
        {
          version: 1,
          name: '版本链主图',
          modifiedBy: JIA_NAME,
          modifiedAt: expect.any(String) as string,
        },
      ]);
      expect(rows.some((r) => 'graphJson' in r)).toBe(false);
    });

    it('version-get?graphId=&version= → 单版详情含 description/graphJson/refsJson', async () => {
      const body = asApiBody<Record<string, unknown>>(
        await get('version-get', yiAk, { graphId, version: 2 }).expect(200),
      );
      expect(body.data).toEqual({
        version: 2,
        name: NAME_V2,
        description: '次版描述',
        graphJson: G2,
        refsJson: `[{"nodeId":"n1","refCentralId":"${subId}","refName":"版本链子图"}]`,
        modifiedBy: YI_NAME,
        modifiedAt: expect.any(String) as string,
      });
    });

    it('versions/version-get 图不存在、version-get 版本不存在 → 404 GRAPH_LIB_NOT_FOUND', async () => {
      expectEnvelope(
        await get('versions', yiAk, { graphId: UNKNOWN_ID }).expect(404),
        404,
        '4040',
        NOT_FOUND,
      );
      expectEnvelope(
        await get('version-get', yiAk, {
          graphId: UNKNOWN_ID,
          version: 1,
        }).expect(404),
        404,
        '4040',
        NOT_FOUND,
      );
      expectEnvelope(
        await get('version-get', yiAk, { graphId, version: 99 }).expect(404),
        404,
        '4040',
        NOT_FOUND,
      );
    });
  });

  describe('POST /graph-library/rollback（目标版快照追加新 version，乐观锁）', () => {
    it('回滚：四字段全还原 + 新版本快照 + graphRollback 审计；过期 expectedVersion → 409 三键', async () => {
      const [sub] = await publish(jiaAk, [entry('sub', '回滚子图')]);
      const [item] = await publish(jiaAk, [
        entry('rb', '回滚主图', { description: '初版描述' }),
      ]);
      // 乙推 v2（改名 / 改描述 / 改图 / 挂引用边）
      await post(
        'sync',
        yiAk,
        syncBody(item.centralId, 1, '回滚主图·改', {
          description: '次版描述',
          graphJson: GRAPH_JSON_V2,
          refs: [
            { nodeId: 'n1', refCentralId: sub.centralId, refName: '回滚子图' },
          ],
        }),
      ).expect(200);
      const rbBefore = await db.prisma.memberActionLog.count({
        where: { action: 'graphRollback' },
      });
      // 甲持过期 expectedVersion=1 回滚 → 409 三键（中心已是 v2，乙改的）
      const stale = await post('rollback', jiaAk, {
        graphId: item.centralId,
        targetVersion: 1,
        expectedVersion: 1,
      }).expect(409);
      expect(stale.body).toEqual({
        success: false,
        version: 2,
        lastModifiedBy: YI_NAME,
      });
      expect(Object.keys(stale.body as Record<string, unknown>).sort()).toEqual(
        ['lastModifiedBy', 'success', 'version'],
      );
      expect(await versionCount(item.centralId)).toBe(2);
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'graphRollback' },
        }),
      ).toBe(rbBefore);
      // 甲持正确 expectedVersion=2 回滚到 v1 → 新 version=3，内容与引用边全还原
      const ok = await post('rollback', jiaAk, {
        graphId: item.centralId,
        targetVersion: 1,
        expectedVersion: 2,
      }).expect(200);
      expect(asApiBody<{ version: number }>(ok).data).toEqual({ version: 3 });
      expect(await graphRow(item.centralId)).toMatchObject({
        name: '回滚主图',
        description: '初版描述',
        graphJson: GRAPH_JSON,
        refsJson: '[]',
        version: 3,
        lastModifiedByMemberId: jiaMemberId,
      });
      const snap3 = await db.prisma.centralGraphVersion.findFirst({
        where: { graphId: item.centralId, version: 3 },
      });
      expect(snap3).toMatchObject({
        name: '回滚主图',
        description: '初版描述',
        graphJson: GRAPH_JSON,
        refsJson: '[]',
        modifiedByMemberId: jiaMemberId,
      });
      const versions = asApiBody<Array<{ version: number }>>(
        await get('versions', yiAk, { graphId: item.centralId }).expect(200),
      ).data;
      expect(versions.map((v) => v.version)).toEqual([3, 2, 1]);
      const log = await db.prisma.memberActionLog.findFirst({
        where: {
          action: 'graphRollback',
          detail: `graphId=${item.centralId};version=3`,
        },
      });
      expect(log!.memberId).toBe(jiaMemberId);
    });

    it('图不存在 / 目标版本不存在 → 404 GRAPH_LIB_NOT_FOUND', async () => {
      const [item] = await publish(jiaAk, [entry('nf', '回滚缺版')]);
      const cases: Array<[string, number, number]> = [
        [UNKNOWN_ID, 1, 1],
        [item.centralId, 99, 1],
      ];
      for (const [graphId, targetVersion, expectedVersion] of cases) {
        const res = await post('rollback', yiAk, {
          graphId,
          targetVersion,
          expectedVersion,
        }).expect(404);
        expectEnvelope(res, 404, '4040', NOT_FOUND);
      }
      expect(await versionCount(item.centralId)).toBe(1);
    });

    it('目标版的引用目标已被删 → 404 GRAPH_LIB_NOT_FOUND，行不动、无快照无审计（裁定 P-28：闭包必须保持闭合）', async () => {
      const [a, b] = await publish(jiaAk, [
        entry('a', '闭包主图', {
          refs: [{ nodeId: 'n1', refName: '闭包子图', clientKey: 'b' }],
        }),
        entry('b', '闭包子图'),
      ]);
      // 同步去掉引用边（v2 无 refs）→ 子图失去引用方，可删
      await post('sync', jiaAk, syncBody(a.centralId, 1, '闭包主图')).expect(
        200,
      );
      await post('delete', jiaAk, { id: b.centralId }).expect(200);
      const rbBefore = await db.prisma.memberActionLog.count({
        where: { action: 'graphRollback' },
      });
      // 回滚到 v1（引用已删的子图）→ 404，主图停在 v2
      const res = await post('rollback', jiaAk, {
        graphId: a.centralId,
        targetVersion: 1,
        expectedVersion: 2,
      }).expect(404);
      expectEnvelope(res, 404, '4040', NOT_FOUND);
      expect(await graphRow(a.centralId)).toMatchObject({
        version: 2,
        refsJson: '[]',
        lastModifiedByMemberId: jiaMemberId,
      });
      expect(await versionCount(a.centralId)).toBe(2);
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'graphRollback' },
        }),
      ).toBe(rbBefore);
    });

    it('目标版的引用目标都还在 → 回滚成功且引用边随快照还原（P-28 只拦缺目标的）', async () => {
      const [sub] = await publish(jiaAk, [entry('sub', '还原子图')]);
      const refs = [
        { nodeId: 'n1', refCentralId: sub.centralId, refName: '还原子图' },
      ];
      const [item] = await publish(jiaAk, [entry('a', '还原主图', { refs })]);
      await post(
        'sync',
        yiAk,
        syncBody(item.centralId, 1, '还原主图·v2'),
      ).expect(200);
      const res = await post('rollback', jiaAk, {
        graphId: item.centralId,
        targetVersion: 1,
        expectedVersion: 2,
      }).expect(200);
      expect(asApiBody<{ version: number }>(res).data).toEqual({ version: 3 });
      expect(await graphRow(item.centralId)).toMatchObject({
        name: '还原主图',
        version: 3,
        refsJson: `[{"nodeId":"n1","refCentralId":"${sub.centralId}","refName":"还原子图"}]`,
      });
    });
  });

  describe('审计白名单与守卫', () => {
    it('五 action 进活动流（TEAM_ACTIVITY_ACTIONS additive，P-12b）', async () => {
      const feed = await svc.listActivity(100);
      const actions = new Set(feed.map((a) => a.action));
      for (const action of [
        'graphPublish',
        'graphPull',
        'graphSync',
        'graphDelete',
        'graphRollback',
      ]) {
        expect(actions.has(action)).toBe(true);
      }
    });

    it('无成员头 → 401（@TeamFace 强制）', async () => {
      await request(server)
        .get('/graph-library/list')
        .set(bearer())
        .expect(401);
      // MemberGuard authFail 审计 fire-and-forget——让出不污染后续断言
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
  });
});
