import { ExecutionContext } from '@nestjs/common';
import { of, firstValueFrom } from 'rxjs';
import { FastifyReply, FastifyRequest } from 'fastify';
import { LoggerFactory } from 'src/commons/log/logger-factory';
import { Logger } from 'src/commons/log/logger';
import { RequestLoggerInterceptor } from 'src/commons/web/interceptor/request-logger.interceptor';

/**
 * 请求日志凭据脱敏（终审必修 1）：url/query 的 token、authorization 头、
 * 响应体（及请求体）中 apiKey/authKey/token/accessToken/refreshToken 键值
 * 打码为 ***——日志落盘旋转保留 7 天，不可回传明文。拦截器直构（LoggerFactory
 * 替身捕获 info 调用），不经 Nest 测试模块。
 * 图体面（工作流团队共享批终审修复 A1，2026-12-29）：graph-library 的
 * publish / sync 请求体与 get / version-get 响应含整份 graphJson（密钥藏在
 * JSON 字符串里，键名打码盖不住）——只记长度 + sha256 摘要。
 */

interface CapturedLog {
  level: 'info' | 'warn' | 'error';
  message: string;
}

/** 请求行日志回解形状（拦截器 JSON.stringify 产物，仅标注断言面所触字段） */
interface RequestLogLine<B = Record<string, unknown>> {
  url: string;
  queryParams: Record<string, unknown>;
  headers: Record<string, unknown>;
  body: B;
}

/** 响应行日志回解形状：response 为 sanitize 后 JSON 字符串（超长截断 4096） */
interface ResponseLogLine {
  response: unknown;
}

/** 响应体回解形状：断言面只触 data 载荷（包裹 code/success/message 不入断言） */
interface ResponseBody<D> {
  data: D;
}

function buildInterceptor() {
  const logs: CapturedLog[] = [];
  const fakeLogger = {
    info: (message: string) => logs.push({ level: 'info', message }),
    warn: (message: string) => logs.push({ level: 'warn', message }),
    error: (message: string) => logs.push({ level: 'error', message }),
  } as unknown as Logger;
  const factory = {
    create: () => fakeLogger,
  } as unknown as LoggerFactory;
  return { interceptor: new RequestLoggerInterceptor(factory), logs };
}

/** 构造仅含拦截器所读字段的 mock ExecutionContext */
function buildContext(
  request: Partial<FastifyRequest>,
  response: Partial<FastifyReply> = { statusCode: 200 },
): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ExecutionContext;
}

/** 跑一轮拦截：返回 {请求行 JSON, 响应行 JSON, 响应体对象, 全部日志行}（各取
 *  首条 info）。JSON.parse any 链在解析咽喉点单跳收窄（日志行形状由拦截器
 *  序列化逻辑决定，断言面字段逐一入注解——形状漂移由下游 expect red 兜底）；
 *  D=响应体 data 载荷形状、B=请求体形状，需字段访问处传入，默认 unknown/
 *  Record。 */
async function runOnce<D = unknown, B = Record<string, unknown>>(
  request: Partial<FastifyRequest>,
  responseData: unknown,
): Promise<{
  requestLog: RequestLogLine<B>;
  responseLog: ResponseLogLine;
  responseBody: ResponseBody<D> | undefined;
  logs: CapturedLog[];
}> {
  const { interceptor, logs } = buildInterceptor();
  await firstValueFrom(
    interceptor.intercept(buildContext(request), {
      handle: () => of(responseData),
    }),
  );
  const requestLog = JSON.parse(
    logs.find((l) => l.message.includes('url'))!.message,
  ) as RequestLogLine<B>;
  const responseLog = JSON.parse(
    logs.filter((l) => l.message.includes('response'))[0].message,
  ) as ResponseLogLine;
  // response 字段为 sanitize 后的 JSON 字符串（未截断时可回解；图体路径的
  // 摘要行不是 JSON——回解失败按「无响应体对象」处理，断言面看原字符串）
  const responseBody =
    typeof responseLog.response === 'string' &&
    responseLog.response.length < 4096
      ? parseJsonSafe<ResponseBody<D>>(responseLog.response)
      : undefined;
  return { requestLog, responseLog, responseBody, logs };
}

/** JSON 回解（失败回 undefined——摘要行 / 截断行等非 JSON 形状） */
function parseJsonSafe<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

describe('RequestLoggerInterceptor 凭据脱敏', () => {
  it('url 与 queryParams 的 token 打码 ***，其余参数保留', async () => {
    const { requestLog } = await runOnce(
      {
        method: 'GET',
        url: '/event?token=secret-token&stream=1',
        query: { token: 'secret-token', stream: '1' },
        headers: {},
      },
      null,
    );
    expect(requestLog.url).toBe('/event?token=***&stream=1');
    expect(requestLog.url).not.toContain('secret-token');
    expect(requestLog.queryParams).toEqual({ token: '***', stream: '1' });
  });

  it('url 中段参数 token 打码（非首个参数）', async () => {
    const { requestLog } = await runOnce(
      {
        method: 'GET',
        url: '/session/query?page=1&token=abc&size=10',
        query: { page: '1', token: 'abc', size: '10' },
        headers: {},
      },
      null,
    );
    expect(requestLog.url).toBe('/session/query?page=1&token=***&size=10');
    expect(requestLog.queryParams.token).toBe('***');
  });

  it('authorization 头剔除（Bearer 凭证不落日志），其余头保留', async () => {
    const { requestLog } = await runOnce(
      {
        method: 'POST',
        url: '/session/send',
        headers: {
          authorization: 'Bearer secret-token',
          host: '127.0.0.1:3000',
          'content-type': 'application/json',
        },
      },
      { code: '2000' },
    );
    expect(requestLog.headers).not.toHaveProperty('authorization');
    expect(JSON.stringify(requestLog.headers)).not.toContain('secret-token');
    expect(requestLog.headers).toHaveProperty('host');
  });

  it('响应体 provider/query 形状：records[].apiKey 递归打码，非敏感字段保留', async () => {
    const { responseLog, responseBody } = await runOnce<{
      records: { apiKey: string | null; name: string }[];
      total: number;
    }>(
      { method: 'POST', url: '/provider/query', headers: {} },
      {
        code: '2000',
        success: true,
        data: {
          records: [
            { id: 1, name: 'openai', apiKey: 'sk-plain-secret' },
            { id: 2, name: 'ollama', apiKey: null },
          ],
          total: 2,
        },
      },
    );
    expect(responseLog.response).not.toContain('sk-plain-secret');
    expect(responseBody!.data.records[0].apiKey).toBe('***');
    expect(responseBody!.data.records[0].name).toBe('openai');
    // null 值原样保留（区别于“已打码”）
    expect(responseBody!.data.records[1].apiKey).toBeNull();
    expect(responseBody!.data.total).toBe(2);
  });

  it('响应体嵌套（data.records 一层）与 accessToken/refreshToken 键打码', async () => {
    const { responseLog, responseBody } = await runOnce<{
      nested: { keep: string };
    }>(
      { method: 'POST', url: '/auth/login', headers: {} },
      {
        data: {
          accessToken: 'jwt-access-secret',
          refreshToken: 'jwt-refresh-secret',
          nested: { apiKey: 'deep-key', keep: 'ok' },
        },
      },
    );
    expect(responseLog.response).not.toContain('jwt-access-secret');
    expect(responseLog.response).not.toContain('jwt-refresh-secret');
    expect(responseLog.response).not.toContain('deep-key');
    expect(responseBody!.data.nested.keep).toBe('ok');
  });

  it('备份 claim 凭据打码（备份多用户批复审）：包装响应 data.clientToken 整值 ***，clientId 保留', async () => {
    // backup/claim 响应经 ResponseInterceptor 包装后 tap 侧看到的形状——
    // clientToken 为长期设备凭据（spec 2026-10-28「明文仅 claim 回显一次」
    // 不变量：日志面也不得落盘）
    const { responseLog, responseBody } = await runOnce<{
      clientId: string;
      clientToken: string;
    }>(
      { method: 'POST', url: '/backup/claim', headers: {} },
      {
        code: '2000',
        success: true,
        data: { clientId: 'imac-1', clientToken: 'device-longterm-secret' },
      },
    );
    expect(responseLog.response).not.toContain('device-longterm-secret');
    expect(responseBody!.data.clientToken).toBe('***');
    expect(responseBody!.data.clientId).toBe('imac-1');
  });

  it('AK 签发/轮换响应打码（Task 11 复审）：包装响应 data.akSecret 整值 ***，akId 保留', async () => {
    // POST /relay-admin/aks 与 /rotate-secret 响应经 ResponseInterceptor 包装
    // 后 tap 侧看到的形状——akSecret 为 32B hex 长期凭证（spec §5.2「明文
    // 仅签发/轮换回显一次」不变量：按日轮转日志面同样不得落盘，
    // clientToken 2026-10-28 批同款镜像）
    const plain = 'a'.repeat(64);
    const { responseLog, responseBody } = await runOnce<{
      akId: string;
      akSecret: string;
    }>(
      { method: 'POST', url: '/relay-admin/aks', headers: {} },
      {
        code: '2000',
        success: true,
        data: { akId: '0d9f5a11-0000-4000-8000-000000000000', akSecret: plain },
      },
    );
    expect(responseLog.response).not.toContain(plain);
    expect(responseBody!.data.akSecret).toBe('***');
    expect(responseBody!.data.akId).toBe(
      '0d9f5a11-0000-4000-8000-000000000000',
    );
  });

  it('token 换发响应打码（Task 12）：包装响应 data.accessToken 整值 ***（camelCase 命中既有 accesstoken 键），expiresAt/maxAgeSec 保留', async () => {
    // POST /relay-admin/token 成功响应经 ResponseInterceptor 包装后 tap 侧
    // 看到的形状——accessToken 为 30d access JWT（spec §5.3），凭证不落
    // 按日轮转日志（脱敏键白名单小写比较，'accesstoken' 覆盖 camelCase 键）
    const plain = 'eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.cGF5bG9hZA.signature';
    const { responseLog, responseBody } = await runOnce<{
      accessToken: string;
      expiresAt: number;
      maxAgeSec: number;
    }>(
      { method: 'POST', url: '/relay-admin/token', headers: {} },
      {
        code: '2000',
        success: true,
        data: {
          accessToken: plain,
          expiresAt: 1790000000000,
          maxAgeSec: 2592000,
        },
      },
    );
    expect(responseLog.response).not.toContain(plain);
    expect(responseBody!.data.accessToken).toBe('***');
    expect(responseBody!.data.maxAgeSec).toBe(2592000);
    expect(responseBody!.data.expiresAt).toBe(1790000000000);
  });

  it('请求体 apiKey 打码（provider/save upsert 携带明文密钥）', async () => {
    const { requestLog } = await runOnce<
      unknown,
      { providers: { apiKey: string; baseUrl: string }[] }
    >(
      {
        method: 'POST',
        url: '/provider/save',
        body: {
          providers: [
            { name: 'openai', apiKey: 'sk-plain-secret', baseUrl: 'https://x' },
          ],
        },
        headers: {},
      },
      { code: '2000' },
    );
    const logged = JSON.stringify(requestLog.body);
    expect(logged).not.toContain('sk-plain-secret');
    expect(requestLog.body.providers[0].apiKey).toBe('***');
    expect(requestLog.body.providers[0].baseUrl).toBe('https://x');
  });

  it('打码不改写原对象（响应体原值透传客户端，仅日志打码）', async () => {
    const responseData = { data: { records: [{ apiKey: 'sk-plain-secret' }] } };
    await runOnce(
      { method: 'POST', url: '/provider/query', headers: {} },
      responseData,
    );
    expect(responseData.data.records[0].apiKey).toBe('sk-plain-secret');
  });

  it('口令面打码（复审补）：login 请求体 password 与 user 响应 passwordHash/改密三键', async () => {
    // /auth/login 请求体 password
    const { requestLog } = await runOnce(
      {
        method: 'POST',
        url: '/auth/login',
        body: { username: 'admin', password: '123456-plain' },
        headers: {},
      },
      { code: '2000' },
    );
    expect(JSON.stringify(requestLog.body)).not.toContain('123456-plain');
    expect(requestLog.body.password).toBe('***');
    expect(requestLog.body.username).toBe('admin');

    // user query 响应 records[].passwordHash（bcrypt 摘要）
    const { responseLog, responseBody } = await runOnce<{
      records: { passwordHash: string; username: string }[];
    }>(
      { method: 'POST', url: '/user/query', headers: {} },
      {
        data: {
          records: [
            { id: 1, username: 'admin', passwordHash: '$2b$10$hashvalue' },
          ],
        },
      },
    );
    expect(responseLog.response).not.toContain('$2b$10$hashvalue');
    expect(responseBody!.data.records[0].passwordHash).toBe('***');
    expect(responseBody!.data.records[0].username).toBe('admin');

    // 改密 DTO 三键（oldPassword/newPassword/confirmPassword）
    const change = await runOnce(
      {
        method: 'POST',
        url: '/auth/change-password',
        body: {
          oldPassword: 'old-plain',
          newPassword: 'new-plain',
          confirmPassword: 'new-plain',
        },
        headers: {},
      },
      { code: '2000' },
    );
    const loggedChange = JSON.stringify(change.requestLog.body);
    expect(loggedChange).not.toContain('old-plain');
    expect(loggedChange).not.toContain('new-plain');
    expect(change.requestLog.body).toEqual({
      oldPassword: '***',
      newPassword: '***',
      confirmPassword: '***',
    });
  });

  it('超长响应仍截断 4096 字符（打码后口径）', async () => {
    const big = { data: { blob: 'x'.repeat(9000) } };
    const { responseLog } = await runOnce(
      { method: 'POST', url: '/provider/query', headers: {} },
      big,
    );
    expect((responseLog.response as string).length).toBe(4096);
  });

  /** 图体夹具：graphJson 是 JSON 字符串——token 藏在字符串里，键名打码盖不住 */
  const EMBEDDED_TOKEN = 'sk-graph-embedded-secret';
  const GRAPH_WITH_SECRET = JSON.stringify({
    nodes: [
      {
        id: 'n1',
        kind: 'http',
        auth: { type: 'bearer', token: EMBEDDED_TOKEN },
      },
    ],
    edges: [],
  });
  const PAYLOAD_DIGEST_LINE = /^<payload \d+B 摘要 [0-9a-f]{8}>$/;

  it.each(['publish', 'sync'])(
    'graph-library/%s 请求体只记摘要：graphJson 内嵌的 token 不落日志（工作流团队共享终审 A1）',
    async (face) => {
      const body =
        face === 'publish'
          ? {
              entries: [
                {
                  clientKey: '1',
                  name: '父流程',
                  graphJson: GRAPH_WITH_SECRET,
                },
              ],
            }
          : {
              centralId: 'c-1',
              baseVersion: 1,
              name: '父流程',
              graphJson: GRAPH_WITH_SECRET,
            };
      const { requestLog, logs } = await runOnce<unknown, string>(
        {
          method: 'POST',
          url: `/graph-library/${face}`,
          body,
          headers: {},
        },
        { code: '2000', success: true, data: {} },
      );
      expect(requestLog.body).toMatch(PAYLOAD_DIGEST_LINE);
      // 整轮日志（请求行 + 响应行）都不含密钥与图体内容
      const all = JSON.stringify(logs);
      expect(all).not.toContain(EMBEDDED_TOKEN);
      expect(all).not.toContain('父流程');
    },
  );

  it.each([
    '/graph-library/get?id=c-1',
    '/graph-library/version-get?id=c-1&version=2',
  ])(
    '%s 响应只记摘要：graphJson 开头的 token 不落日志（截断的前 4096 字恰是图体开头）',
    async (url) => {
      const { responseLog, logs } = await runOnce(
        { method: 'GET', url, headers: {} },
        {
          code: '2000',
          success: true,
          data: { id: 'c-1', name: '父流程', graphJson: GRAPH_WITH_SECRET },
        },
      );
      expect(responseLog.response).toMatch(PAYLOAD_DIGEST_LINE);
      const all = JSON.stringify(logs);
      expect(all).not.toContain(EMBEDDED_TOKEN);
      expect(all).not.toContain('父流程');
    },
  );

  it('摘要规则只盖图体路径：list / versions 响应照旧打码记录，带查询串的 publish / get 照样命中', async () => {
    // list 响应不含 graphJson——照旧是 JSON 文本（可回解）
    const listed = await runOnce<Array<{ name: string }>>(
      { method: 'GET', url: '/graph-library/list', headers: {} },
      { code: '2000', success: true, data: [{ id: 'c-1', name: '列表行' }] },
    );
    expect(listed.responseBody!.data[0].name).toBe('列表行');
    // versions 响应同为无图体的 JSON
    const versions = await runOnce<Array<{ version: number }>>(
      {
        method: 'GET',
        url: '/graph-library/versions?graphId=c-1',
        headers: {},
      },
      { code: '2000', success: true, data: [{ version: 1 }] },
    );
    expect(versions.responseBody!.data[0].version).toBe(1);
    // 路径判定锚在段尾：带查询串照样命中、同名前缀的别的段不误伤
    const withQuery = await runOnce(
      {
        method: 'POST',
        url: '/graph-library/publish?source=test',
        headers: {},
      },
      { code: '2000', success: true, data: {} },
    );
    expect(withQuery.requestLog.body).toMatch(PAYLOAD_DIGEST_LINE);
    const prefixed = await runOnce(
      { method: 'GET', url: '/graph-library/getX?id=c-1', headers: {} },
      { code: '2000', success: true, data: { id: 'c-1' } },
    );
    expect(prefixed.responseBody!.data).toEqual({ id: 'c-1' });
  });
});
