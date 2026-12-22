/**
 * 通用 option 通道拒写保留类型（HK 批修复轮，裁定 R49）：hook 审阅行的写
 * 入口只有 hooks:approve / hooks:reject（自带审计与归属校验）——
 * option:create / update / delete 对保留类型一律 RESERVED_OPTION_TYPE 拒绝
 * 且不触达 prisma；非保留类型照常透传。
 * 挂账清偿批 2（P3-170 (7)）：读值带缓存的应用设置项（transcriptsEnabled /
 * hooksEnabled）同样拒写（RESERVED_OPTION_NAME）——写入只经 settings:set
 * （写后失效门面缓存），通用通道直写会让门面继续用旧值。
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { isPackaged: false } }));
vi.mock("../../electron/commons/ipc-user", () => ({
  handleUser: vi.fn(),
}));
vi.mock("../../electron/commons/prisma-client", () => ({
  default: {
    option: {
      create: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
}));

import prisma from "../../electron/commons/prisma-client";
import OptionRepository from "../../electron/domains/option/option.repo";

describe("通用 option 通道拒写保留类型（hookApproval）", () => {
  it("create / update / delete 一律 RESERVED_OPTION_TYPE 且 prisma 零调用", async () => {
    const repo = new OptionRepository();
    await expect(
      repo.create(
        { type: "hookApproval", name: "fp", value: "{}", note: undefined },
        1,
      ),
    ).rejects.toThrow("RESERVED_OPTION_TYPE");
    await expect(
      repo.update(
        { type: "hookApproval", name: "fp", value: "x", note: undefined },
        1,
      ),
    ).rejects.toThrow("RESERVED_OPTION_TYPE");
    await expect(
      repo.delete({ type: "hookApproval", name: "fp" }, 1),
    ).rejects.toThrow("RESERVED_OPTION_TYPE");
    expect(prisma.option.create).not.toHaveBeenCalled();
    expect(prisma.option.updateMany).not.toHaveBeenCalled();
    expect(prisma.option.deleteMany).not.toHaveBeenCalled();
  });

  it("非保留类型照常透传 prisma", async () => {
    // 测试卫生（顺手修 2 E-3）：断言不依赖此前用例的零触达
    vi.mocked(prisma.option.create).mockClear();
    vi.mocked(prisma.option.updateMany).mockClear();
    vi.mocked(prisma.option.deleteMany).mockClear();
    const repo = new OptionRepository();
    vi.mocked(prisma.option.create).mockResolvedValue({ id: 9 } as never);
    vi.mocked(prisma.option.updateMany).mockResolvedValue({ count: 1 });
    vi.mocked(prisma.option.deleteMany).mockResolvedValue({ count: 1 });
    await expect(
      repo.create(
        { type: "app", name: "proxyMode", value: "system", note: undefined },
        1,
      ),
    ).resolves.toBe(9);
    await expect(
      repo.update(
        { type: "app", name: "proxyMode", value: "none", note: undefined },
        1,
      ),
    ).resolves.toBe(true);
    await expect(
      repo.delete({ type: "app", name: "proxyMode" }, 1),
    ).resolves.toBe(true);
    expect(prisma.option.create).toHaveBeenCalledTimes(1);
    expect(prisma.option.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.option.deleteMany).toHaveBeenCalledTimes(1);
  });

  it("读值带缓存的应用设置项（app/transcriptsEnabled、app/hooksEnabled、app/transcriptsRetention）update / delete 抛 RESERVED_OPTION_NAME 且不触库", async () => {
    vi.mocked(prisma.option.updateMany).mockClear();
    vi.mocked(prisma.option.deleteMany).mockClear();
    const repo = new OptionRepository();
    for (const name of [
      "transcriptsEnabled",
      "hooksEnabled",
      "transcriptsRetention",
    ]) {
      await expect(
        repo.update({ type: "app", name, value: "false", note: undefined }, 1),
      ).rejects.toThrow(`RESERVED_OPTION_NAME: app/${name}`);
      await expect(repo.delete({ type: "app", name }, 1)).rejects.toThrow(
        `RESERVED_OPTION_NAME: app/${name}`,
      );
    }
    expect(prisma.option.updateMany).not.toHaveBeenCalled();
    expect(prisma.option.deleteMany).not.toHaveBeenCalled();
  });

  it("create 同款守卫：app/transcriptsEnabled 抛 RESERVED_OPTION_NAME；app/keepAwake 照常可写", async () => {
    vi.mocked(prisma.option.create).mockClear();
    vi.mocked(prisma.option.create).mockResolvedValue({ id: 11 } as never);
    const repo = new OptionRepository();
    await expect(
      repo.create(
        {
          type: "app",
          name: "transcriptsEnabled",
          value: "false",
          note: undefined,
        },
        1,
      ),
    ).rejects.toThrow("RESERVED_OPTION_NAME: app/transcriptsEnabled");
    expect(prisma.option.create).not.toHaveBeenCalled();
    // 不带缓存的应用设置项照常可写
    await expect(
      repo.create(
        { type: "app", name: "keepAwake", value: "true", note: undefined },
        1,
      ),
    ).resolves.toBe(11);
    expect(prisma.option.create).toHaveBeenCalledTimes(1);
  });
});
