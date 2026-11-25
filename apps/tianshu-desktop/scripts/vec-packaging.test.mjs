// sqlite-vec 打包链接入断言（B3 批 Task 1）：三处配置必须同时成立——
// 1) prod 依赖声明（electron-builder 装运 prod 依赖，缺声明则打包态缺失）
// 2) 主进程 external（dependencies=external 互锁铁律——不外部化则
//    sqlite-vec 的 require.resolve/getLoadablePath 被打进 bundle 失真）
// 3) asarUnpack 命中平台子包二进制（vec0.dll 等原生扩展在 asar 内不可
//    被 sqlite3_loadExtension 加载，必须落 app.asar.unpacked 实体路径）
// 用文本断言而非 JSON 解析：electron-builder.json5 含注释，且要防的回归
// 是「条目被删」这一文本级事实。
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const desktopDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const read = (rel) => readFileSync(path.join(desktopDir, rel), "utf8");

describe("sqlite-vec 打包链接入（B3 Task 1）", () => {
  it("package.json 声明 sqlite-vec 生产依赖", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.dependencies["sqlite-vec"]).toMatch(/\^?0\.1\.\d+/);
  });

  it("vite 主进程 external 含 sqlite-vec（运行时 require 可解析）", () => {
    const viteConfig = read("vite.config.ts");
    expect(viteConfig).toMatch(/external[\s\S]*?"sqlite-vec"/);
  });

  it("electron-builder asarUnpack 覆盖 sqlite-vec 平台子包二进制", () => {
    const builderConfig = read("electron-builder.json5");
    expect(builderConfig).toMatch(/asarUnpack[\s\S]*?sqlite-vec-/);
  });
});
