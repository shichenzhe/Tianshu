import type { Response as SupertestResponse } from 'supertest';

/**
 * 统一响应包裹形状（HTTP 集成测试断言面）。
 *
 * 形状单源：src/commons/web/interceptor/response.interceptor.ts 成功分支
 * `{code:'2000', success:true, data, message:'success'}`；错误分支
 * HttpExceptionFilter 同形（success:false / data:null）。因此 code/success/
 * message 用宽化注解（string/boolean/string）兼容双态，不写窄字面量
 * （'2000'/true）避免错误路径断言假红。
 */
export interface ApiBody<T = unknown> {
  code: string;
  success: boolean;
  data: T;
  message: string;
}

/**
 * supertest res.body（superagent `Response.body: any`）any 链单点根修。
 *
 * 用法：
 *   const body = asApiBody<{ id: string }>(res);
 *   expect(body.data.id).toBe('u1');
 *
 * 泛型 T 默认 unknown——data 无需字段访问处可不传；需要字段访问处给精确 T
 * （或保持默认并在调用处对 body.data 单跳收窄，形态对齐 token.spec 既有
 * `response.body.data as {...}` 先例）。code/success/message 直接 typed，
 * 断言包裹形状漂移时立即 red 而非静默过 any 链。
 */
export function asApiBody<T = unknown>(res: SupertestResponse): ApiBody<T> {
  return res.body as ApiBody<T>;
}
