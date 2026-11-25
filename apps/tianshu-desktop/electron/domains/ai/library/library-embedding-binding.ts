// electron/domains/ai/library/library-embedding-binding.ts
/**
 * library embedding 模型显式绑定（B3 批 Task 4）：option 表存储键形态
 * 与读取面。键按 option 域 per-user 惯例——type 非 "app" 归当前用户
 * （option.repo ownerOf 语义），value = String(model.id)；写面走既有
 * option:create/update IPC 通道（设置 UI 入口留给后续批）。未配置/
 * 非法值/读取故障一律 null（回退现状缺省推断，不炸写/检索面）。
 */
export const LIBRARY_EMBEDDING_OPTION_TYPE = "ai";
export const LIBRARY_EMBEDDING_OPTION_NAME = "library.embeddingModelId";

/** option 读取最小 prisma 结构（真实客户端/测试 stub 均可注入；option
 *  面可选——注入 db 无该面时视为未配置） */
export interface LibraryOptionPrisma {
  option?: {
    findFirst(args: {
      where: { type: string; name: string; userId: number };
      select: { value: true };
    }): Promise<{ value: string } | null>;
  };
}

/** 读配置位：行值须为正整数才生效（防脏值直灌 embed 模型号） */
export async function readConfiguredLibraryEmbeddingModel(
  db: LibraryOptionPrisma,
  userId: number,
): Promise<number | null> {
  try {
    const row = await db.option?.findFirst({
      where: {
        type: LIBRARY_EMBEDDING_OPTION_TYPE,
        name: LIBRARY_EMBEDDING_OPTION_NAME,
        userId,
      },
      select: { value: true },
    });
    const parsed = row ? Number(row.value) : Number.NaN;
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  } catch {
    // 配置面故障降级缺省推断——写/检索面绝不因 option 读失败而炸
    return null;
  }
}
