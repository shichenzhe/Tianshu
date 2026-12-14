/**
 * PA 批 4b Task 3（2026-12-14）：修复 prompt 的上传内容省略与保存时的回填
 * ——成对使用的纯函数，三组：
 * - 省略（omitUploadContents）：修复 prompt 组装步骤 JSON 之前，把 content
 *   超过 HEAL_UPLOAD_CONTENT_LIMIT 的上传文件换成哨兵 UPLOAD_CONTENT_OMITTED
 *   （免得一个上传步撑爆输入卡）；没有可省略内容时返回入参本身（同一引用
 *   ——调用方据此沿用快照原串）。hasLongUploadContent / omittedUploadAt 是
 *   配套的两个查询。
 * - 回填（backfillOmittedUploads）：保存时模型把哨兵原样交回，按同位步、同
 *   文件序号从既有用例取回内容；对不上就抛——不回填成别的文件。产物按
 *   登记序重建（PA 批 4b 终审修复波）。
 * - 保全（assertOmittedUploadsKept）：既有用例里被省略过的文件（长内容）
 *   须在新步骤的同一位置逐字存在（content 与 contentBase64 的布尔语义），
 *   否则抛——覆盖「编造内容」「整步删掉」两种丢失形态；看的是回填之后的
 *   结果。
 * 「同位」对块内步骤递归成立：loop 的循环体、branch 的 then / else 块内按
 * 块内步序号回填与校验，位置说明带块名（「第 2 步的 then 块第 1 步的第 1 个
 * 文件」）。本模块对 schema.ts 只有类型依赖。
 */
import { HEAL_UPLOAD_CONTENT_LIMIT, UPLOAD_CONTENT_OMITTED } from "./upload";
import type { UitestUploadFile } from "./upload";
import type { UitestStep } from "./schema";

/** act 臂的 upload 步（窄类型；files 在类型上仍可选，取值处兜空） */
type UploadStep = Extract<UitestStep, { kind: "act" }> & { action: "upload" };
/** loop / branch 两受控复合步（各自递归进块） */
type LoopStep = Extract<UitestStep, { kind: "loop" }>;
type BranchStep = Extract<UitestStep, { kind: "branch" }>;

/** 块名——接在所在步的位置说明之后（「第 2 步的 then 块第 1 步」） */
const LOOP_BODY = "的循环体";
const THEN_BLOCK = "的 then 块";
const ELSE_BLOCK = "的 else 块";
const NOT_UPLOAD_STEP = "既有用例的同一位置不是 upload 步";
const NO_SUCH_FILE = "既有用例的同一位置没有这个文件";

/** 是否 upload 步——省略、回填、保全三处共用的谓词单份 */
function isUploadStep(step: UitestStep | undefined): step is UploadStep {
  return step !== undefined && step.kind === "act" && step.action === "upload";
}

/** 修复 prompt 里会被省略的上传内容（content 超过阈值） */
function isLongContent(content: string): boolean {
  return content.length > HEAL_UPLOAD_CONTENT_LIMIT;
}

/** 文件内容是不是修复 prompt 的省略哨兵 */
function isSentinel(content: string): boolean {
  return content === UPLOAD_CONTENT_OMITTED;
}

/** 块内第 index 步的位置说明；顶层块名为空串（「第 N 步」） */
function stepWhere(block: string, index: number): string {
  return `${block}第 ${index + 1} 步`;
}

/** 复合步的子块：块内步骤（branch 的 else 可缺省）与块名 */
interface ChildBlock {
  steps: UitestStep[] | undefined;
  block: string;
}

/** 一步的子块与块名——查找（findUploadFile）与保全（assertBlocksKept）共用 */
function childBlocks(step: UitestStep, where: string): ChildBlock[] {
  if (step.kind === "loop") {
    return [{ steps: step.steps, block: `${where}${LOOP_BODY}` }];
  }
  if (step.kind === "branch") {
    return [
      { steps: step.then, block: `${where}${THEN_BLOCK}` },
      { steps: step.else, block: `${where}${ELSE_BLOCK}` },
    ];
  }
  return [];
}

/** 逐项改写；全没换就返回入参本身（同一引用——结构共享的数组层） */
function rewriteAll<T>(
  items: T[],
  rewrite: (item: T, index: number) => T,
): T[] {
  const out = items.map(rewrite);
  return out.some((item, index) => item !== items[index]) ? out : items;
}

/** 字段没换就返回入参本身，换了才新建对象（结构共享的对象层） */
function withField<T extends object, K extends keyof T>(
  source: T,
  key: K,
  value: T[K],
): T {
  return source[key] === value ? source : { ...source, [key]: value };
}

// ---- 省略 ----

/** 省略一个文件：长内容换成哨兵（新对象），其余原样返回（同一引用）。
 *  哨兵一律是纯文本形态、不带 contentBase64 键：带 true 的哨兵过不了步骤
 *  校验（upload.ts 要求 contentBase64 为 true 时 content 是合法 base64）；
 *  回填取的是既有用例的整份文件，contentBase64 随之恢复 */
function omitFile(file: UitestUploadFile): UitestUploadFile {
  if (!isLongContent(file.content)) return file;
  return {
    name: file.name,
    ...(file.mimeType !== undefined ? { mimeType: file.mimeType } : {}),
    content: UPLOAD_CONTENT_OMITTED,
  };
}

/** 省略一个块（branch 的 then / else 可缺省——缺省原样返回 undefined） */
function omitBlock(steps: UitestStep[] | undefined): UitestStep[] | undefined {
  return steps === undefined ? undefined : omitUploadContents(steps);
}

/** 省略 upload 步：逐文件换哨兵；全没换就返回入参本身 */
function omitUploadStep(step: UploadStep): UitestStep {
  const files =
    step.files === undefined ? undefined : rewriteAll(step.files, omitFile);
  return withField(step, "files", files);
}

/** 省略一步：upload 步逐文件换哨兵，loop / branch 递归进块；全没换就返回入参本身 */
function omitStep(step: UitestStep): UitestStep {
  if (step.kind === "loop") {
    return withField(step, "steps", omitUploadContents(step.steps));
  }
  if (step.kind === "branch") {
    const then = withField(step, "then", omitUploadContents(step.then));
    return withField(then, "else", omitBlock(step.else));
  }
  return isUploadStep(step) ? omitUploadStep(step) : step;
}

/**
 * 修复 prompt 的省略：content 超过 HEAL_UPLOAD_CONTENT_LIMIT 的上传文件换成
 * 哨兵 UPLOAD_CONTENT_OMITTED（块内的上传步同样省略），其余原样。哨兵是
 * 纯文本形态、不带 contentBase64，省略产物因此过得了 parseSteps（见
 * omitFile）。没有可省略的内容时返回入参本身（同一引用——调用方据此沿用
 * 快照原串）。
 */
export function omitUploadContents(steps: UitestStep[]): UitestStep[] {
  return rewriteAll(steps, omitStep);
}

/**
 * 有会被省略的上传内容：任一文件 content 超过 HEAL_UPLOAD_CONTENT_LIMIT
 * （块内递归）。
 */
export function hasLongUploadContent(steps: UitestStep[]): boolean {
  return (
    findUploadFile(steps, "", (file) => isLongContent(file.content)) !== null
  );
}

/**
 * 第一个哨兵文件的位置说明（「第 3 步的第 2 个文件」「第 2 步的 then 块
 * 第 1 步的第 1 个文件」）；没有哨兵为 null。
 */
export function omittedUploadAt(steps: UitestStep[]): string | null {
  return findUploadFile(steps, "", (file) => isSentinel(file.content));
}

/** 深度优先找第一个让 match 成立的上传文件，返回它的位置说明；没有为 null */
function findUploadFile(
  steps: UitestStep[],
  block: string,
  match: (file: UitestUploadFile) => boolean,
): string | null {
  for (const [index, step] of steps.entries()) {
    const where = stepWhere(block, index);
    if (isUploadStep(step)) {
      const hit = (step.files ?? []).findIndex(match);
      if (hit !== -1) return `${where}的第 ${hit + 1} 个文件`;
    }
    for (const child of childBlocks(step, where)) {
      const found = findUploadFile(child.steps ?? [], child.block, match);
      if (found !== null) return found;
    }
  }
  return null;
}

// ---- 回填 ----

/** 某一步的第 index 个上传文件——不是 upload 步或没有这个序号时为 undefined */
function sourceFileAt(
  step: UitestStep | undefined,
  index: number,
): UitestUploadFile | undefined {
  return isUploadStep(step) ? step.files?.[index] : undefined;
}

/** 哨兵的来源检查：既有用例同位步的第 index 个文件与哨兵的文件名对得上、
 *  且有内容，才回填得了。对得上返回 null，否则是四种原因之一 */
function sourceMismatch(
  prev: UitestStep | undefined,
  index: number,
  name: string,
): string | null {
  if (!isUploadStep(prev)) return NOT_UPLOAD_STEP;
  const source = prev.files?.[index];
  if (source === undefined) return NO_SUCH_FILE;
  if (source.name !== name) {
    return `文件名与既有用例的「${source.name}」不一致`;
  }
  if (source.content === "") return "既有用例的这个文件没有内容";
  return null;
}

/** 回填失败文案：哪一步哪个文件对不上、为什么、怎么恢复 */
function backfillFailure(where: string, index: number, why: string): string {
  return `上传内容回填失败：${where}的第 ${index + 1} 个上传文件对不上既有用例（${why}）——修复 prompt 里被省略的上传内容只能按原步序号、原文件序号回填；若在它之前增删了步骤或文件，请恢复原位后再保存`;
}

/** 回填产物按登记序重建（name → mimeType → content → contentBase64）：
 *  name / content / contentBase64 取既有用例的，mimeType 取哨兵文件的（给了
 *  才覆盖既有用例的）。此前是 `{ ...source, mimeType }`——既有文件没有
 *  mimeType 而模型给哨兵补了时，mimeType 排在末尾（PA 批 4b 终审修复波） */
function restoredFile(
  source: UitestUploadFile,
  file: UitestUploadFile,
): UitestUploadFile {
  const mimeType = file.mimeType ?? source.mimeType;
  return {
    name: source.name,
    ...(mimeType !== undefined ? { mimeType } : {}),
    content: source.content,
    ...(source.contentBase64 !== undefined
      ? { contentBase64: source.contentBase64 }
      : {}),
  };
}

/** 回填一个文件：非哨兵原样返回；哨兵换成既有用例的同位文件——name /
 *  content / contentBase64 取既有用例的，mimeType 取 next 的（给了才覆盖） */
function backfillFile(
  file: UitestUploadFile,
  prev: UitestStep | undefined,
  where: string,
  index: number,
): UitestUploadFile {
  if (!isSentinel(file.content)) return file;
  const why = sourceMismatch(prev, index, file.name);
  const source = sourceFileAt(prev, index);
  // 对不上就抛，不回填成别的文件（来源缺失时 why 必有值——兜底同一原因）
  if (why !== null || source === undefined) {
    throw new Error(backfillFailure(where, index, why ?? NO_SUCH_FILE));
  }
  return restoredFile(source, file);
}

/** 回填 loop 步：循环体按块内步序号递归；既有用例同位不是 loop 时块内没有来源 */
function backfillLoop(
  step: LoopStep,
  prev: UitestStep | undefined,
  where: string,
): UitestStep {
  const body = backfillSteps(
    step.steps,
    prev?.kind === "loop" ? prev.steps : undefined,
    `${where}${LOOP_BODY}`,
  );
  return withField(step, "steps", body);
}

/** 回填 branch 步：then / else 两块各自递归（else 可缺省）；既有用例同位
 *  不是 branch 时块内没有来源 */
function backfillBranch(
  step: BranchStep,
  prev: UitestStep | undefined,
  where: string,
): UitestStep {
  const same = prev?.kind === "branch" ? prev : undefined;
  const then = backfillSteps(step.then, same?.then, `${where}${THEN_BLOCK}`);
  const elseBlock = backfillBlock(
    step.else,
    same?.else,
    `${where}${ELSE_BLOCK}`,
  );
  return withField(withField(step, "then", then), "else", elseBlock);
}

/** 回填 upload 步：逐文件回填（只有哨兵才换）；全没换就返回入参本身 */
function backfillUploadStep(
  step: UploadStep,
  prev: UitestStep | undefined,
  where: string,
): UitestStep {
  const files =
    step.files === undefined
      ? undefined
      : rewriteAll(step.files, (file, index) =>
          backfillFile(file, prev, where, index),
        );
  return withField(step, "files", files);
}

/** 回填一步：loop / branch 递归进块，upload 步逐文件回填；全没换就返回入参本身 */
function backfillStep(
  step: UitestStep,
  prev: UitestStep | undefined,
  where: string,
): UitestStep {
  if (step.kind === "loop") return backfillLoop(step, prev, where);
  if (step.kind === "branch") return backfillBranch(step, prev, where);
  return isUploadStep(step) ? backfillUploadStep(step, prev, where) : step;
}

/** 回填一个块（branch 的 then / else 可缺省——缺省原样返回 undefined） */
function backfillBlock(
  steps: UitestStep[] | undefined,
  prev: UitestStep[] | undefined,
  block: string,
): UitestStep[] | undefined {
  return steps === undefined ? undefined : backfillSteps(steps, prev, block);
}

/** 回填块内步骤：与既有用例的对应块按块内步序号逐位配对；全没换就返回入参本身 */
function backfillSteps(
  steps: UitestStep[],
  prev: UitestStep[] | undefined,
  block: string,
): UitestStep[] {
  return rewriteAll(steps, (step, index) =>
    backfillStep(step, prev?.[index], stepWhere(block, index)),
  );
}

/**
 * 保存时的回填：把 next 里的哨兵文件按同位步、同文件序号从 existing 取回
 * content 与 contentBase64（块内同样）。next 里没有哨兵时原样返回 next
 * （同一引用）。对不上抛 Error，指明哪一步、哪个文件、为什么。
 */
export function backfillOmittedUploads(
  next: UitestStep[],
  existing: UitestStep[],
): UitestStep[] {
  return backfillSteps(next, existing, "");
}

// ---- 保全 ----

/** 新步骤同位文件是否逐字保留了既有文件：content 相同，且 contentBase64
 * 的布尔语义相同（true 与「不是 true」视为不同——同位交回逐字相同的
 * content 却丢了 true 会放行，落库后 base64 文本会被当正文上传；PA 批 4b
 * 终审修复波）。name 不比：要保的是内容 */
function fileKept(
  prev: UitestUploadFile,
  next: UitestUploadFile | undefined,
): boolean {
  return (
    next !== undefined &&
    next.content === prev.content &&
    (next.contentBase64 === true) === (prev.contentBase64 === true)
  );
}

/** 保全一个既有文件：被省略过的（content 超过阈值）须在 next 的同位逐字存在 */
function assertFileKept(
  prev: UitestUploadFile,
  next: UitestStep | undefined,
  where: string,
  index: number,
): void {
  if (!isLongContent(prev.content)) return;
  if (!fileKept(prev, sourceFileAt(next, index))) {
    throw new Error(
      `上传内容保全校验失败：既有用例${where}的第 ${index + 1} 个上传文件「${prev.name}」的内容较长、在修复 prompt 里被省略过，保存时须原样保留（content 写 ${UPLOAD_CONTENT_OMITTED}，由保存时回填）；要删除或改动它请在用例编辑器里操作`,
    );
  }
}

/** 保全一步：既有 upload 步的每个长内容文件逐个核对；复合步的各块按块内
 *  步序号递归 */
function assertStepKept(
  prev: UitestStep,
  next: UitestStep | undefined,
  where: string,
): void {
  if (isUploadStep(prev)) {
    for (const [index, file] of (prev.files ?? []).entries()) {
      assertFileKept(file, next, where, index);
    }
  }
  assertBlocksKept(prev, next, where);
}

/** 保全复合步的各块：next 同位步不是同种块时，块内步骤在新步骤里没有对应位置 */
function assertBlocksKept(
  prev: UitestStep,
  next: UitestStep | undefined,
  where: string,
): void {
  const nextBlocks = next?.kind === prev.kind ? childBlocks(next, where) : [];
  for (const [index, block] of childBlocks(prev, where).entries()) {
    assertStepsKept(block.steps, nextBlocks[index]?.steps, block.block);
  }
}

/** 保全块内步骤：与 next 的对应块按块内步序号逐位配对 */
function assertStepsKept(
  prev: UitestStep[] | undefined,
  next: UitestStep[] | undefined,
  block: string,
): void {
  for (const [index, step] of (prev ?? []).entries()) {
    assertStepKept(step, next?.[index], stepWhere(block, index));
  }
}

/**
 * 内容保全校验：existing 里每个被省略过的上传文件（content 超过
 * HEAL_UPLOAD_CONTENT_LIMIT）须在 next 的同一位置逐字存在，否则抛 Error
 * 指明文件与出路。看的是回填之后的结果——哨兵没先回填，这里会当作内容
 * 被改写。
 */
export function assertOmittedUploadsKept(
  next: UitestStep[],
  existing: UitestStep[],
): void {
  assertStepsKept(existing, next, "");
}
