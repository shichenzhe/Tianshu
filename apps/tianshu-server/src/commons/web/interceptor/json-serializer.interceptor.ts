import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Decimal } from '@prisma/client/runtime/library';
import { map, Observable } from 'rxjs';
import { DateUtil } from 'src/commons/util/date.util';

@Injectable()
export class JsonSerializerInterceptor implements NestInterceptor {
  // 返回面 Observable<unknown>：CallHandler 契约面 Observable<any> 的
  // 泛型实参改注 unknown——管线值域脱离 any（序列化器对任意形状值合法，
  // unknown 即其真实值域；NestInterceptor 契约 Observable<any> 兼容本返回）
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next
      .handle()
      .pipe(map((data: unknown) => this.serializeObject(data)));
  }

  private serializeObject<T>(obj: T): T {
    if (obj === null || obj === undefined) {
      return obj;
    }

    if (obj instanceof Date) {
      return DateUtil.format(obj) as T;
    }

    if (obj instanceof Decimal) {
      return obj.toNumber() as T;
    }

    if (Array.isArray(obj)) {
      // item 显式 unknown：Array.isArray 判窄到 any[]，注 unknown 后递归
      // 调用面脱离 any（元素运行时形状任意正是本序列化器的契约）
      return obj.map((item: unknown) => this.serializeObject(item)) as T;
    }

    if (typeof obj === 'object') {
      // 深遍历面全 unknown：键值取读与递归返回均不落 any（result 保持
      // unknown 值域，最终 as T 与原实现同形）
      const result: Record<string, unknown> = {};
      Object.keys(obj).forEach((key) => {
        const value = (obj as Record<string, unknown>)[key];
        result[key] = this.serializeObject(value);
      });
      return result as T;
    }

    return obj;
  }
}
