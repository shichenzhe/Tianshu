// relay-admin/main.ts 接线守护：Nest 自带关停钩子只挂统一收口不接管的信号
//（主应用 main.ts 同构，HK 批 3 R95；挂账清偿批）
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('relay-admin/main.ts 接线守护', () => {
  const source = readFileSync(
    resolve(__dirname, '../../src/relay-admin/main.ts'),
    'utf8',
  );

  it('Nest 自带关停钩子只挂 nestedShutdownSignals()，不挂全量', () => {
    expect(source).toMatch(
      /app\.enableShutdownHooks\(nestedShutdownSignals\(\)\)/,
    );
    expect(source).not.toMatch(/app\.enableShutdownHooks\(\)/);
  });
});
