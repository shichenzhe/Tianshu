// 工作流团队共享 graphLibrary（设计 2026-12-28 §5.2 / §6.3）Task 3：graph-library
// 八端点 HTTP e2e（2026-12-30 移动端接入批另增 pull，见文末 describe）——
// publish 单条 / 级联批次（refs 的 clientKey→uuid 换算落
// refsJson）/ 同名拒与整批原子（一个事务全成或全不成，裁定 P-15）/ list·get
// 形状（list 不含 graphJson、get 含）+ graphPull 审计（detail 携 graphId）/
// sync 乐观锁（409 body 恰 {success:false, version, lastModifiedBy}）/ force
// 越过 baseVersion 比对 / delete 权限矩阵（创建者 / owner / 他人 403）+ 被
// 引用拒删 IN_USE + 级联删版本行 / versions·version-get 形状 / rollback 追加
// 新版 / 错误码信封（message 恰 GRAPH_LIB_* 码、404 真状态码——桌面 detach
// 据此，裁定 P-3 / P-27）/ 五 action 审计进活动流（TEAM_ACTIVITY_ACTIONS
// additive，P-12b）/ 无成员头 401（@TeamFace 强制）。真装配照
// case-library.controller.spec harness（真实守卫链 + 拦截器 + 过滤器 + 临时库）。
// 终审修复波 A（2026-12-29）追加：负向鉴权 it.each 全覆盖（A4；现九端点）/ 并发
// 双删败者 404（A2 的 HTTP 面——事务边界的服务级钉在 graph-library.service
// .spec）/ 回滚撞名 409（A3）/ 自引用边 409 CLOSURE_CYCLE（A8）/ 入参长度上限
// 与 400 信封码（A7、A10）/ modifiedAt 钉 ISO 格式（A11）。
import { INestApplication } from '@nestjs/common';
import * as http from 'node:http';
import request from 'supertest';
import type { Response as SupertestResponse } from 'supertest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GraphPublishEntryDto } from 'src/modules/team/graph-library.controller';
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
const CYCLE = 'GRAPH_LIB_CLOSURE_CYCLE';
const UNKNOWN_ID = '00000000-0000-0000-0000-000000000000';
/** 入参校验失败（ValidationPipe → BadRequestException → TeamStatusFilter 直出
 *  400）：400 在 ErrorCodeFactory 没有映射（team-status.filter 的 @Catch 集是
 *  2026-11-29 uitest 三线批加的、本批未动），落 INTERNAL_SERVER_ERROR '5000'
 *  ——存量口径，钉现状 */
const VALIDATION_CODE = '5000';
/** 线上时间字段：Date#toISOString() 的形（桌面端要 new Date() 解析） */
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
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

/** 入参校验失败的 400 信封（ValidationPipe → BadRequestException →
 *  TeamStatusFilter 直出）：code '5000' 存量口径（A10）。message 走
 *  exception.message——ValidationPipe 构造的 BadRequestException 在这里是 Nest 的
 *  缺省文案（校验明细在 getResponse().message，不进信封），只钉非空字符串；
 *  「拒的原因是长度」由边界值放行用例反证 */
function expectValidation(res: SupertestResponse): void {
  expect(res.status).toBe(400);
  expect(res.body).toEqual({
    code: VALIDATION_CODE,
    success: false,
    data: null,
    message: expect.any(String) as string,
  });
  expect((res.body as { message: string }).message.length).toBeGreaterThan(0);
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
        lastModifiedAt: string;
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
      // 线上时间字段是 ISO-8601 UTC 毫秒形（桌面端要解析，终审修复 A11）
      expect(body.data.lastModifiedAt).toMatch(ISO_UTC);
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

    const REF_MUST_BE_EXCLUSIVE =
      '引用边的 clientKey 与 refCentralId 必须恰给其一';
    const BAD_REF_CASES: Array<[string, EntryInput['refs'], string]> = [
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
        REF_MUST_BE_EXCLUSIVE,
      ],
      [
        'clientKey 与 refCentralId 都不给',
        [{ nodeId: 'n1', refName: 'x' }],
        REF_MUST_BE_EXCLUSIVE,
      ],
      [
        'clientKey 不在本批条目中',
        [{ nodeId: 'n1', refName: 'x', clientKey: 'ghost' }],
        '引用边的 clientKey 不在本批条目中',
      ],
    ];

    it.each(BAD_REF_CASES)(
      '坏引用边（%s）→ 400（信封 code 5000 存量口径、message 恰 service 文案），整批不写',
      async (_label, refs, message) => {
        const before = await rowCount();
        const res = await post('publish', jiaAk, {
          entries: [entry('a', '坏引用', { refs })],
        }).expect(400);
        expectEnvelope(res, 400, VALIDATION_CODE, message);
        expect(await rowCount()).toEqual(before);
      },
    );

    it('批内 clientKey 重复 → 400，整批不写', async () => {
      const before = await rowCount();
      const res = await post('publish', jiaAk, {
        entries: [entry('k', '键重复甲'), entry('k', '键重复乙')],
      }).expect(400);
      expectEnvelope(res, 400, VALIDATION_CODE, '批次内 clientKey 重复');
      expect(await rowCount()).toEqual(before);
    });

    it('自引用边（ref 的 clientKey 指回自己那条）→ 409 GRAPH_LIB_CLOSURE_CYCLE，整批不写（终审修复 A8：桌面先拦环、这里纵深防御）', async () => {
      const before = await rowCount();
      const res = await post('publish', jiaAk, {
        entries: [
          entry('a', '自环甲', {
            refs: [{ nodeId: 'n1', refName: '自环甲', clientKey: 'a' }],
          }),
          entry('b', '连带回滚乙'),
        ],
      }).expect(409);
      expectEnvelope(res, 409, '4090', CYCLE);
      expect(await rowCount()).toEqual(before);
    });
  });

  describe('入参长度上限与形状（终审修复 A7 / A10）', () => {
    it.each([
      ['name 256 字', { name: '长'.repeat(256) }],
      ['description 2001 字', { description: '长'.repeat(2001) }],
    ])(
      'publish 单项 %s → 400（信封 code 5000 存量口径），整批不写',
      async (_label, extra) => {
        const before = await rowCount();
        const res = await post('publish', jiaAk, {
          entries: [entry('long', '超长入参', extra)],
        });
        expectValidation(res);
        expect(await rowCount()).toEqual(before);
      },
    );

    it('publish 单项 refs 201 条 → 400（ArrayMaxSize 200），整批不写', async () => {
      const before = await rowCount();
      const res = await post('publish', jiaAk, {
        entries: [
          entry('refs', '超批引用', {
            refs: Array.from({ length: 201 }, (_, i) => ({
              nodeId: `n${i}`,
              refName: 'x',
              refCentralId: UNKNOWN_ID,
            })),
          }),
        ],
      });
      expectValidation(res);
      expect(await rowCount()).toEqual(before);
    });

    it('publish entries 空数组 → 400（至少一条）', async () => {
      expectValidation(await post('publish', jiaAk, { entries: [] }));
    });

    it('publish entries 201 项 → 400（ArrayMaxSize 200），整批不写', async () => {
      const before = await rowCount();
      const res = await post('publish', jiaAk, {
        entries: Array.from({ length: 201 }, (_, i) =>
          entry(`k${i}`, `超批${i}`),
        ),
      });
      expectValidation(res);
      expect(await rowCount()).toEqual(before);
    });

    it('graphJson 2 000 001 字 → DTO 校验拒（maxLength）——HTTP 面走不到：测试装配的 Fastify 缺省 bodyLimit 1 MiB 先 413，生产 main.ts 是 16 MiB', async () => {
      const dto = plainToInstance(GraphPublishEntryDto, {
        clientKey: 'a',
        name: '超长图体',
        graphJson: 'x'.repeat(2_000_001),
        refs: [],
      });
      const errors = await validate(dto);
      expect(errors.map((e) => e.property)).toEqual(['graphJson']);
      expect(errors[0].constraints).toHaveProperty('maxLength');
      // 同一 DTO 恰 2 000 000 字过校验（上限含端点）
      const edge = plainToInstance(GraphPublishEntryDto, {
        clientKey: 'a',
        name: '超长图体',
        graphJson: 'x'.repeat(2_000_000),
        refs: [],
      });
      expect(await validate(edge)).toEqual([]);
    });

    it('边界值放行：name 恰 255 字、description 恰 2000 字 → 200', async () => {
      const items = await publish(jiaAk, [
        entry('edge', '界'.repeat(255), { description: '描'.repeat(2000) }),
      ]);
      expect(await graphRow(items[0].centralId)).toMatchObject({
        name: '界'.repeat(255),
        description: '描'.repeat(2000),
      });
    });

    it('sync：name 256 字 → 400，行不动', async () => {
      const [item] = await publish(jiaAk, [entry('sv', '同步超长')]);
      expectValidation(
        await post(
          'sync',
          jiaAk,
          syncBody(item.centralId, 1, '长'.repeat(256)),
        ),
      );
      expect(await graphRow(item.centralId)).toMatchObject({
        name: '同步超长',
        version: 1,
      });
    });

    it('sync：refs 201 条 → 400（ArrayMaxSize 200），行不动', async () => {
      const [item] = await publish(jiaAk, [entry('sr', '同步超批')]);
      const res = await post('sync', jiaAk, {
        ...syncBody(item.centralId, 1, '同步超批'),
        refs: Array.from({ length: 201 }, (_, i) => ({
          nodeId: `n${i}`,
          refCentralId: UNKNOWN_ID,
          refName: 'x',
        })),
      });
      expectValidation(res);
      expect(await versionCount(item.centralId)).toBe(1);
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

    it('名字没变（同步不改名）不算重名 → 200；别人的同名行不动（读库行，不看回包）', async () => {
      const [taken] = await publish(jiaAk, [entry('t', '已占用名甲')]);
      const [item] = await publish(jiaAk, [entry('same', '同名自留')]);
      const takenBefore = await graphRow(taken.centralId);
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
      // 库行按值不变（终审修复 A10：原先断言的是 publish 回包里的常量 1）
      expect(await graphRow(taken.centralId)).toEqual(takenBefore);
      expect(await graphRow(item.centralId)).toMatchObject({
        name: '同名自留',
        description: '内容改了名字没改',
        version: 2,
      });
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

    it('refs 指回自己这条 → 409 GRAPH_LIB_CLOSURE_CYCLE，行不动（终审修复 A8：桌面先拦环、这里纵深防御）', async () => {
      const [item] = await publish(jiaAk, [entry('self', '同步自环')]);
      const res = await post(
        'sync',
        yiAk,
        syncBody(item.centralId, 1, '同步自环', {
          refs: [
            { nodeId: 'n1', refCentralId: item.centralId, refName: '同步自环' },
          ],
        }),
      ).expect(409);
      expectEnvelope(res, 409, '4090', CYCLE);
      expect(await graphRow(item.centralId)).toMatchObject({
        refsJson: '[]',
        version: 1,
        lastModifiedByMemberId: jiaMemberId,
      });
      expect(await versionCount(item.centralId)).toBe(1);
    });
  });

  describe('POST /graph-library/delete（权限矩阵 + 被引用拒删）', () => {
    it('member 删他人 → 403（信封 code 4030、message 恰 service 文案）且行保留、零 graphDelete 审计', async () => {
      const [others] = await publish(jiaAk, [entry('o', '甲的工作流')]);
      const deleteBefore = await db.prisma.memberActionLog.count({
        where: { action: 'graphDelete' },
      });
      const res = await post('delete', yiAk, { id: others.centralId }).expect(
        403,
      );
      expectEnvelope(
        res,
        403,
        '4030',
        '无权删除该工作流（仅创建者本人或 owner）',
      );
      expect(await graphRow(others.centralId)).toBeTruthy();
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'graphDelete' },
        }),
      ).toBe(deleteBefore);
    });

    it('并发双删同一条：恰一个 200、一个 404 GRAPH_LIB_NOT_FOUND（败者 deleteMany count=0，不再落意外错误——终审修复 A2）', async () => {
      const [item] = await publish(jiaAk, [entry('dd', '并发双删')]);
      const results = await Promise.all([
        post('delete', jiaAk, { id: item.centralId }),
        post('delete', ownerAk, { id: item.centralId }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
      expectEnvelope(
        results.find((r) => r.status === 404) as SupertestResponse,
        404,
        '4040',
        NOT_FOUND,
      );
      expect(
        asApiBody(results.find((r) => r.status === 200) as SupertestResponse)
          .success,
      ).toBe(true);
      expect(await graphRow(item.centralId)).toBeNull();
      expect(await versionCount(item.centralId)).toBe(0);
      // 恰一条 graphDelete 审计（败者不落）
      expect(
        await db.prisma.memberActionLog.count({
          where: {
            action: 'graphDelete',
            detail: { contains: item.centralId },
          },
        }),
      ).toBe(1);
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

    it('versions?graphId= → 倒序两行 {version,name,modifiedBy,modifiedAt}（不含 graphJson；modifiedAt 是 ISO-8601 UTC 毫秒形——桌面端要解析，终审修复 A11）', async () => {
      const rows = asApiBody<Array<Record<string, unknown>>>(
        await get('versions', yiAk, { graphId }).expect(200),
      ).data;
      expect(rows).toEqual([
        {
          version: 2,
          name: NAME_V2,
          modifiedBy: YI_NAME,
          modifiedAt: expect.stringMatching(ISO_UTC) as string,
        },
        {
          version: 1,
          name: '版本链主图',
          modifiedBy: JIA_NAME,
          modifiedAt: expect.stringMatching(ISO_UTC) as string,
        },
      ]);
      expect(rows.some((r) => 'graphJson' in r)).toBe(false);
      // 与库行按值对上（Date#toISOString()），不是别的格式化
      const stored = await db.prisma.centralGraphVersion.findMany({
        where: { graphId },
        orderBy: { version: 'desc' },
      });
      expect(rows.map((r) => r.modifiedAt)).toEqual(
        stored.map((s) => s.modifiedAt.toISOString()),
      );
      expect(new Date(rows[0].modifiedAt as string).getTime()).toBe(
        stored[0].modifiedAt.getTime(),
      );
    });

    it('version-get?graphId=&version= → 单版详情含 description/graphJson/refsJson（modifiedAt 同为 ISO-8601 UTC 毫秒形）', async () => {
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
        modifiedAt: expect.stringMatching(ISO_UTC) as string,
      });
      const stored = await db.prisma.centralGraphVersion.findFirst({
        where: { graphId, version: 2 },
      });
      expect(body.data.modifiedAt).toBe(stored!.modifiedAt.toISOString());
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

    it('恢复目标版的名字已被别人占用 → 409 GRAPH_LIB_NAME_TAKEN，什么都不写、不落审计（终审修复 A3）', async () => {
      // 甲发布「撞名foo」（v1）→ 同步改名「撞名bar」（v2）→ 乙发布「撞名foo」
      // → 甲回滚到 v1 会把名字一起恢复成 foo——列表将出现两条 foo，破坏
      // §6.3「名字是对齐键」；拒绝且甲那条停在 v2
      const [a] = await publish(jiaAk, [entry('a', '撞名foo')]);
      await post('sync', jiaAk, syncBody(a.centralId, 1, '撞名bar')).expect(
        200,
      );
      const [b] = await publish(yiAk, [entry('b', '撞名foo')]);
      const rbBefore = await db.prisma.memberActionLog.count({
        where: { action: 'graphRollback' },
      });
      const before = await graphRow(a.centralId);
      const res = await post('rollback', jiaAk, {
        graphId: a.centralId,
        targetVersion: 1,
        expectedVersion: 2,
      }).expect(409);
      expectEnvelope(res, 409, '4090', NAME_TAKEN);
      expect(await graphRow(a.centralId)).toEqual(before);
      expect(await versionCount(a.centralId)).toBe(2);
      expect(
        await db.prisma.memberActionLog.count({
          where: { action: 'graphRollback' },
        }),
      ).toBe(rbBefore);
      // 列表里仍只有一个「撞名foo」——乙那条
      const foo = (await listRows(yiAk)).filter((r) => r.name === '撞名foo');
      expect(foo.map((r) => r.id)).toEqual([b.centralId]);
    });

    it('目标版的名字没被占用（别人后来改名让开）→ 回滚照常放行', async () => {
      // 控制组：同名条目先改走，再回滚就不撞
      const [a] = await publish(jiaAk, [entry('a', '让位foo')]);
      await post('sync', jiaAk, syncBody(a.centralId, 1, '让位bar')).expect(
        200,
      );
      const [b] = await publish(yiAk, [entry('b', '让位foo')]);
      await post('sync', yiAk, syncBody(b.centralId, 1, '让位foo·乙改')).expect(
        200,
      );
      const res = await post('rollback', jiaAk, {
        graphId: a.centralId,
        targetVersion: 1,
        expectedVersion: 2,
      }).expect(200);
      expect(asApiBody<{ version: number }>(res).data).toEqual({ version: 3 });
      expect(await graphRow(a.centralId)).toMatchObject({
        name: '让位foo',
        version: 3,
      });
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

    /** 九端点负向鉴权面（终审修复 A4；2026-12-30 加 pull）：@TeamFace() 是
     *  逐处理器可选、类级 @Public()——任一端点漏标就匿名开放，此前只测了
     *  list 一条。成员头两种缺省形：无头 / 无效 AK，member.guard.ts 既有语义
     *  都是 401（本族端点全无角色要求，403 不在这张表里） */
    const ANONYMOUS_HEADERS: Array<[string, Record<string, string>]> = [
      ['无成员头', bearer()],
      ['无效成员 AK', { ...bearer(), 'X-Tianshu-Member': 'tsm-not-a-member' }],
    ];
    const ENDPOINT_FACES: Array<[string, () => request.Test]> = [
      ['GET list', () => request(server).get('/graph-library/list')],
      [
        'GET get',
        () =>
          request(server).get('/graph-library/get').query({ id: UNKNOWN_ID }),
      ],
      [
        'GET versions',
        () =>
          request(server)
            .get('/graph-library/versions')
            .query({ graphId: UNKNOWN_ID }),
      ],
      [
        'GET version-get',
        () =>
          request(server)
            .get('/graph-library/version-get')
            .query({ graphId: UNKNOWN_ID, version: 1 }),
      ],
      [
        'POST publish',
        () =>
          request(server)
            .post('/graph-library/publish')
            .send({ entries: [entry('a', '匿名发布')] }),
      ],
      [
        'POST sync',
        () =>
          request(server)
            .post('/graph-library/sync')
            .send(syncBody(UNKNOWN_ID, 1, '匿名同步')),
      ],
      [
        'POST delete',
        () =>
          request(server)
            .post('/graph-library/delete')
            .send({ id: UNKNOWN_ID }),
      ],
      [
        'POST rollback',
        () =>
          request(server).post('/graph-library/rollback').send({
            graphId: UNKNOWN_ID,
            targetVersion: 1,
            expectedVersion: 1,
          }),
      ],
      [
        'POST pull',
        () =>
          request(server)
            .post('/graph-library/pull')
            .send({ centralId: UNKNOWN_ID }),
      ],
    ];
    const ANONYMOUS_CASES = ENDPOINT_FACES.flatMap(([face, send]) =>
      ANONYMOUS_HEADERS.map(
        ([variant, headers]) =>
          [`${face} · ${variant}`, send, headers] as const,
      ),
    );

    it.each(ANONYMOUS_CASES)(
      '%s → 401（信封 code 4010）',
      async (_label, send, headers) => {
        const res = await send().set(headers).expect(401);
        expect(res.body).toMatchObject({
          code: '4010',
          success: false,
          data: null,
        });
        // authFail 审计 fire-and-forget（同 IP 同分钟节流 10 条——超量静默
        // 丢弃，不影响 401 裁决）——让出不污染后续断言
        await new Promise((resolve) => setTimeout(resolve, 20));
      },
    );
  });

  describe('POST /graph-library/pull（2026-12-30 移动端接入批：无头端拉取编排）', () => {
    /** pull 用合法图（repo 保存期 validateGraph + normalizeGraph；GRAPH_JSON
     *  常量是发布面夹具——server publish 不校验，拉取面会整组拒） */
    const PULL_GRAPH_JSON = JSON.stringify({
      version: 1,
      inputSchema: {},
      nodes: [
        {
          id: 'n1',
          name: 'n1',
          onError: 'abort',
          kind: 'llm',
          modelId: 999,
          prompt: 'p',
          outputMode: 'text',
          tools: false,
          timeoutMs: 180_000,
          retries: 0,
        },
      ],
      edges: [{ from: 'n1', to: 'END' }],
    });

    it('新拉取 → 200 成功信封 outcome=pulled（镜像三列落库 + graphPull 审计），重绑清单带 modelId 未命中项', async () => {
      const [item] = await publish(jiaAk, [
        entry('p1', '拉取甲', { graphJson: PULL_GRAPH_JSON }),
      ]);
      const res = await post('pull', jiaAk, {
        centralId: item.centralId,
      }).expect(200);
      const body = asApiBody<{ outcome: string }>(res);
      expect(body.success).toBe(true);
      expect(body.data.outcome).toBe('pulled');
      const data = body.data as {
        outcome: 'pulled';
        pulled: Array<{
          localId: number;
          centralId: string;
          created: boolean;
          aligned: boolean;
        }>;
        rebind: Array<{ kind: string; hit: boolean; refId: number | null }>;
      };
      expect(data.pulled).toHaveLength(1);
      expect(data.pulled[0]).toMatchObject({
        centralId: item.centralId,
        created: true,
        aligned: false,
      });
      // 落地图行（伴生用户名下）+ 镜像三列
      const row = await db.prisma.graphDefinition.findUniqueOrThrow({
        where: { id: data.pulled[0].localId },
      });
      expect(row.userId).toBe(1);
      expect(row.centralId).toBe(item.centralId);
      expect(row.centralVersion).toBe(item.version);
      expect(row.lastSyncedLocalVersion).toBe(row.version);
      // 重绑：modelId 999 无头端没有 → hit=false
      expect(data.rebind).toEqual([
        expect.objectContaining({ kind: 'model', refId: 999, hit: false }),
      ]);
      // graphPull 审计 await 落行（确定性口径）
      const audit = await db.prisma.memberActionLog.findFirst({
        where: { action: 'graphPull', memberId: jiaMemberId },
        orderBy: { id: 'desc' },
      });
      expect(audit?.detail).toContain(item.centralId);
    });

    it('覆盖闸：闭包成员镜像有未同步改动、没带 confirmOverwrite → 200 信封 outcome=needOverwriteConfirm（什么都不写）；带 true → 就地更新', async () => {
      const [item] = await publish(jiaAk, [
        entry('p2', '拉取乙', { graphJson: PULL_GRAPH_JSON }),
      ]);
      // 造一条未同步改动的镜像行（centralVersion 落后、本地 version 领先）
      await db.prisma.graphDefinition.create({
        data: {
          name: '拉取乙的本地镜像',
          graphJson: PULL_GRAPH_JSON,
          userId: 1,
          centralId: item.centralId,
          centralVersion: 1,
          lastSyncedLocalVersion: 1,
        },
      });
      await db.prisma.graphDefinition.updateMany({
        where: { centralId: item.centralId, userId: 1 },
        data: { version: { increment: 1 } },
      });
      const gate = await post('pull', jiaAk, {
        centralId: item.centralId,
      }).expect(200);
      const gateBody = asApiBody<{ outcome: string }>(gate);
      expect(gateBody.data.outcome).toBe('needOverwriteConfirm');
      expect((gateBody.data as { names?: string[] }).names).toEqual([
        '拉取乙的本地镜像',
      ]);
      // 带 confirmOverwrite → pulled（就地更新、行 id 不变）
      const pulled = await post('pull', jiaAk, {
        centralId: item.centralId,
        confirmOverwrite: true,
      }).expect(200);
      const pulledData = asApiBody<{ outcome: string }>(pulled).data as {
        outcome: 'pulled';
        pulled: Array<{ localId: number; centralId: string }>;
      };
      const landed = pulledData.pulled[0];
      expect(landed.centralId).toBe(item.centralId);
      const row = await db.prisma.graphDefinition.findFirstOrThrow({
        where: { centralId: item.centralId, userId: 1 },
      });
      expect(row.id).toBe(landed.localId);
      expect(row.centralVersion).toBe(item.version);
    });

    it('中心已删：根缺 + 本地镜像在场 → 200 信封 outcome=detached（三列清空）；再拉 → blocked NOT_FOUND', async () => {
      const [item] = await publish(jiaAk, [
        entry('p3', '拉取丙', { graphJson: PULL_GRAPH_JSON }),
      ]);
      // 直接造镜像行（centralId 对齐条目；publish 面不经校验，pull 面只读
      // 镜像三列与本行 id——graphJson 用合法夹具防误用）
      await db.prisma.graphDefinition.create({
        data: {
          name: '拉取丙的本地镜像',
          graphJson: PULL_GRAPH_JSON,
          userId: 1,
          centralId: item.centralId,
          centralVersion: 1,
          lastSyncedLocalVersion: 1,
        },
      });
      // 删中心条目（发布人自己删）
      await post('delete', jiaAk, { id: item.centralId }).expect(200);
      const res = await post('pull', jiaAk, {
        centralId: item.centralId,
      }).expect(200);
      expect(asApiBody<{ outcome: string }>(res).data.outcome).toBe('detached');
      // 三列已清空、行本体保留（转回纯本地）；(userId, centralId) 唯一索引
      // 保证 detached 后再拉走 blocked NOT_FOUND
      const row = await db.prisma.graphDefinition.findFirstOrThrow({
        where: { name: '拉取丙的本地镜像', userId: 1 },
      });
      expect(row.centralId).toBeNull();
      expect(row.centralVersion).toBeNull();
      expect(row.lastSyncedLocalVersion).toBeNull();
      expect(
        asApiBody<{ outcome: string }>(
          await post('pull', jiaAk, { centralId: item.centralId }).expect(200),
        ).data.outcome,
      ).toBe('blocked');
    });
  });
});
