// PA 批 4b Task 3：修复 prompt 的省略与保存时的回填（成对测试）。
import { describe, expect, it } from "vitest";
import { HEAL_UPLOAD_CONTENT_LIMIT, UPLOAD_CONTENT_OMITTED } from "./upload";
import {
  assertOmittedUploadsKept,
  backfillOmittedUploads,
  hasLongUploadContent,
  omitUploadContents,
  omittedUploadAt,
} from "./upload-omit";
import type { UitestUploadFile } from "./upload";
import { parseSteps, serializeSteps, type UitestStep } from "./schema";

const LONG = "L".repeat(HEAL_UPLOAD_CONTENT_LIMIT + 1);
const SHORT = "s".repeat(HEAL_UPLOAD_CONTENT_LIMIT);
const css = (selector: string) => [{ by: "css" as const, selector }];
const upload = (files: UitestUploadFile[]): UitestStep => ({
  kind: "act",
  action: "upload",
  locators: css("#files"),
  files,
});
const goto: UitestStep = { kind: "goto", url: "/" };
const sentinel = (name: string): UitestUploadFile => ({
  name,
  content: UPLOAD_CONTENT_OMITTED,
});
/** 取 upload 步的文件列表（取值断言用；不是带文件的 upload 步就让用例红在这里） */
const filesOf = (step: UitestStep): UitestUploadFile[] => {
  if (
    step.kind !== "act" ||
    step.action !== "upload" ||
    step.files === undefined
  ) {
    throw new Error("不是带文件的 upload 步");
  }
  return step.files;
};

// 另一份长内容与超过阈值的 base64 内容——都和 LONG 区分开，省略或回填
// 错位（换成别的文件的内容）时才看得出
const LONG2 = "M".repeat(HEAL_UPLOAD_CONTENT_LIMIT + 1);
const B64_LONG = "QUJD".repeat(60);
const click: UitestStep = {
  kind: "act",
  action: "click",
  locators: css("#go"),
};
const condition = { left: "x", op: "eq" as const, right: "1" };
const loop = (steps: UitestStep[]): UitestStep => ({
  kind: "loop",
  count: 1,
  steps,
});
/** branch 步；else 不给时整个键都不落（与既有用例的常见形态一致） */
const branch = (then: UitestStep[], els?: UitestStep[]): UitestStep =>
  els === undefined
    ? { kind: "branch", condition, then }
    : { kind: "branch", condition, then, else: els };
/** 回填失败文案的后半句（出路）——与位置、原因拼接后整句比对 */
const BACKFILL_HINT =
  "——修复 prompt 里被省略的上传内容只能按原步序号、原文件序号回填；若在它之前增删了步骤或文件，请恢复原位后再保存";

describe("省略：omitUploadContents / hasLongUploadContent / omittedUploadAt", () => {
  it("超过 200 字符的 content 换成哨兵；不超过的与其余键不动；入参不被改写", () => {
    const csv: UitestUploadFile = {
      name: "a.csv",
      mimeType: "text/csv",
      content: LONG,
    };
    const txt: UitestUploadFile = { name: "b.txt", content: SHORT };
    const png: UitestUploadFile = {
      name: "p.png",
      mimeType: "image/png",
      content: B64_LONG,
      contentBase64: true,
    };
    const steps = [upload([csv, txt, png])];
    const out = omitUploadContents(steps);
    expect(out).not.toBe(steps);
    // toStrictEqual：除逐键等值外，还钉住「哨兵没有 contentBase64 键」
    // （不是 false，也不是值为 undefined 的键）
    expect(out).toStrictEqual([
      upload([
        {
          name: "a.csv",
          mimeType: "text/csv",
          content: UPLOAD_CONTENT_OMITTED,
        },
        { name: "b.txt", content: SHORT },
        {
          name: "p.png",
          mimeType: "image/png",
          content: UPLOAD_CONTENT_OMITTED,
        },
      ]),
    ]);
    // 哨兵一律是纯文本形态，键序照 schema 登记序（name, mimeType, content）
    expect(Object.keys(filesOf(out[0])[2])).toEqual([
      "name",
      "mimeType",
      "content",
    ]);
    // 入参不被改写：原文件对象仍是原内容
    expect(csv.content).toBe(LONG);
    expect(png.content).toBe(B64_LONG);
    expect(hasLongUploadContent(steps)).toBe(true);
    expect(omittedUploadAt(out)).toBe("第 1 步的第 1 个文件");
  });

  it("省略产物过得了步骤校验：base64 文件省略后不带 contentBase64，parseSteps 往返逐键等值", () => {
    const longPng: UitestUploadFile = {
      name: "p.png",
      mimeType: "image/png",
      content: B64_LONG,
      contentBase64: true,
    };
    const shortPng: UitestUploadFile = {
      name: "s.png",
      content: "QUJD",
      contentBase64: true,
    };
    const steps = [
      goto,
      upload([shortPng, longPng]),
      loop([branch([upload([longPng])])]),
    ];
    const omitted = omitUploadContents(steps);
    // 不超过阈值的 base64 文件不动，仍是 base64 形态
    expect(filesOf(omitted[1])[0]).toStrictEqual(shortPng);
    // 省略产物原样交给 parseSteps（uitest_save_case 保存的第一步）：不抛
    expect(() => parseSteps(serializeSteps(omitted))).not.toThrow();
    expect(parseSteps(serializeSteps(omitted))).toStrictEqual(omitted);
  });

  it("没有可省略内容时返回入参的同一引用", () => {
    const steps = [goto, upload([{ name: "a", content: SHORT }])];
    expect(omitUploadContents(steps)).toBe(steps);
    expect(hasLongUploadContent(steps)).toBe(false);
    // 块里也只有短内容：逐层都没换，顶层仍是入参本身
    const nested = [
      goto,
      loop([branch([upload([{ name: "a", content: SHORT }])])]),
    ];
    expect(omitUploadContents(nested)).toBe(nested);
    expect(hasLongUploadContent(nested)).toBe(false);
  });

  it("loop / branch 块内的上传步同样省略；位置说明带块名", () => {
    const steps: UitestStep[] = [
      {
        kind: "loop",
        count: 2,
        steps: [upload([{ name: "a.csv", content: LONG }])],
      },
      {
        kind: "branch",
        condition,
        then: [],
        else: [upload([{ name: "b.csv", content: LONG2 }])],
      },
    ];
    const out = omitUploadContents(steps);
    expect(out).toEqual([
      {
        kind: "loop",
        count: 2,
        steps: [upload([{ name: "a.csv", content: UPLOAD_CONTENT_OMITTED }])],
      },
      {
        kind: "branch",
        condition,
        then: [],
        else: [upload([{ name: "b.csv", content: UPLOAD_CONTENT_OMITTED }])],
      },
    ]);
    expect(hasLongUploadContent(steps)).toBe(true);
    expect(omittedUploadAt(out)).toBe("第 1 步的循环体第 1 步的第 1 个文件");
    expect(omittedUploadAt(steps)).toBeNull();
    // then / else 两块的块名
    const thenOnly = branch([upload([{ name: "a.csv", content: LONG }])]);
    const elseOnly = branch([], [upload([{ name: "a.csv", content: LONG }])]);
    expect(omittedUploadAt(omitUploadContents([thenOnly]))).toBe(
      "第 1 步的 then 块第 1 步的第 1 个文件",
    );
    expect(omittedUploadAt(omitUploadContents([elseOnly]))).toBe(
      "第 1 步的 else 块第 1 步的第 1 个文件",
    );
    // 块内再嵌一层：步序号与文件序号都按块内算、层层拼接
    const nested = [
      goto,
      branch([
        goto,
        loop([
          goto,
          upload([
            { name: "s.txt", content: SHORT },
            { name: "a.csv", content: LONG },
          ]),
        ]),
      ]),
    ];
    expect(omittedUploadAt(omitUploadContents(nested))).toBe(
      "第 2 步的 then 块第 2 步的循环体第 2 步的第 2 个文件",
    );
  });
});

describe("回填：backfillOmittedUploads", () => {
  it("哨兵按同位步、同文件序号回填 content 与 contentBase64；非哨兵文件不动；没有哨兵时返回同一引用", () => {
    const existing = [
      goto,
      upload([
        { name: "a.csv", mimeType: "text/csv", content: LONG },
        { name: "b.txt", content: "hi" },
        { name: "p.png", content: "QUJD", contentBase64: true },
      ]),
    ];
    const a = sentinel("a.csv");
    const p: UitestUploadFile = { ...sentinel("p.png"), mimeType: "image/png" };
    const next = [
      goto,
      upload([a, { name: "b.txt", content: "改过的短内容" }, p]),
    ];
    const out = backfillOmittedUploads(next, existing);
    expect(out).toEqual([
      goto,
      upload([
        { name: "a.csv", mimeType: "text/csv", content: LONG },
        { name: "b.txt", content: "改过的短内容" },
        {
          name: "p.png",
          mimeType: "image/png",
          content: "QUJD",
          contentBase64: true,
        },
      ]),
    ]);
    // 入参不被改写：next 里的哨兵文件还是哨兵
    expect(a.content).toBe(UPLOAD_CONTENT_OMITTED);
    expect(p.content).toBe(UPLOAD_CONTENT_OMITTED);
    // 没有哨兵时返回入参的同一引用——与既有用例相同或不同都一样
    expect(backfillOmittedUploads(existing, existing)).toBe(existing);
    const plain = [goto, upload([{ name: "b.txt", content: "改过的短内容" }])];
    expect(backfillOmittedUploads(plain, existing)).toBe(plain);
  });

  it("成对：省略之后再回填，与原步骤逐键等值（顶层与块内各一）", () => {
    const steps: UitestStep[] = [
      upload([
        { name: "a.csv", mimeType: "text/csv", content: LONG },
        { name: "b.txt", content: "hi" },
        {
          name: "p.png",
          mimeType: "image/png",
          content: B64_LONG,
          contentBase64: true,
        },
      ]),
      loop([
        branch(
          [upload([{ name: "c.csv", content: LONG2 }])],
          [goto, upload([{ name: "d.csv", content: LONG }])],
        ),
      ]),
      branch([
        goto,
        upload([{ name: "e.csv", content: B64_LONG, contentBase64: true }]),
      ]),
    ];
    const omitted = omitUploadContents(steps);
    expect(omitted).not.toBe(steps);
    // toStrictEqual：除逐键等值外，还钉住「没被凭空补上值为 undefined 的键」
    expect(backfillOmittedUploads(omitted, steps)).toStrictEqual(steps);
  });

  it("步序号平移 → 抛，文案指明位置与原因", () => {
    const existing = [goto, upload([{ name: "a.csv", content: LONG }])];
    // 失败步前多了一步：哨兵落到了既有的 goto 上
    const shifted = [upload([sentinel("a.csv")]), goto];
    expect(() => backfillOmittedUploads(shifted, existing)).toThrow(
      "上传内容回填失败：第 1 步的第 1 个上传文件对不上既有用例（既有用例的同一位置不是 upload 步）" +
        BACKFILL_HINT,
    );
    // 失败步前少了一步：既有用例里没有这个位置
    const dropped = [goto, goto, upload([sentinel("a.csv")])];
    expect(() => backfillOmittedUploads(dropped, existing)).toThrow(
      "上传内容回填失败：第 3 步的第 1 个上传文件对不上既有用例（既有用例的同一位置不是 upload 步）",
    );
  });

  it("文件序号越界 / 文件名不一致 / 既有内容为空 → 各自的原因", () => {
    const single = [upload([{ name: "a.csv", content: LONG }])];
    // 文件序号越界：既有用例同位只有一个文件
    expect(() =>
      backfillOmittedUploads(
        [upload([sentinel("a.csv"), sentinel("c.csv")])],
        single,
      ),
    ).toThrow(
      "上传内容回填失败：第 1 步的第 2 个上传文件对不上既有用例（既有用例的同一位置没有这个文件）",
    );
    // 文件名不一致：步序号、文件序号都对上，但不是同一个文件
    expect(() =>
      backfillOmittedUploads([upload([sentinel("x.csv")])], single),
    ).toThrow(
      "上传内容回填失败：第 1 步的第 1 个上传文件对不上既有用例（文件名与既有用例的「a.csv」不一致）",
    );
    // 既有内容为空（录制占位）：没有可回填的内容
    const placeholder = [upload([{ name: "a.csv", content: "" }])];
    expect(() =>
      backfillOmittedUploads([upload([sentinel("a.csv")])], placeholder),
    ).toThrow(
      "上传内容回填失败：第 1 步的第 1 个上传文件对不上既有用例（既有用例的这个文件没有内容）",
    );
  });

  it("块内同位回填；块类型对不上 → 抛且位置带块名", () => {
    const existing = [
      goto,
      branch(
        [goto, upload([{ name: "a.csv", content: LONG }])],
        [upload([{ name: "b.csv", content: LONG2 }])],
      ),
    ];
    const next = [
      goto,
      branch(
        [goto, upload([sentinel("a.csv")])],
        [upload([sentinel("b.csv"), { name: "c.txt", content: "hi" }])],
      ),
    ];
    expect(backfillOmittedUploads(next, existing)).toStrictEqual([
      goto,
      branch(
        [goto, upload([{ name: "a.csv", content: LONG }])],
        [
          upload([
            { name: "b.csv", content: LONG2 },
            { name: "c.txt", content: "hi" },
          ]),
        ],
      ),
    ]);
    // 既有用例同位是 branch，next 换成了 loop：块内第 1 步在既有用例里没有对应位置
    const retyped = [goto, loop([upload([sentinel("a.csv")])])];
    expect(() => backfillOmittedUploads(retyped, existing)).toThrow(
      "上传内容回填失败：第 2 步的循环体第 1 步的第 1 个上传文件对不上既有用例（既有用例的同一位置不是 upload 步）",
    );
    // then / else 两块不互通：模型把两个块写反了，then 里的哨兵只拿既有用例
    // then 块的同位文件来对——对不上文件名，不会从 else 块回填
    const crossed = [
      goto,
      branch(
        [upload([{ name: "b.csv", content: LONG2 }])],
        [upload([{ name: "a.csv", content: LONG }])],
      ),
    ];
    const blocksSwapped = [
      goto,
      branch([upload([sentinel("a.csv")])], [upload([sentinel("b.csv")])]),
    ];
    expect(() => backfillOmittedUploads(blocksSwapped, crossed)).toThrow(
      "上传内容回填失败：第 2 步的 then 块第 1 步的第 1 个上传文件对不上既有用例（文件名与既有用例的「b.csv」不一致）",
    );
  });

  // PA 批 4b 终审修复波：回填产物按登记序重建
  it("既有文件没有 mimeType 而模型给哨兵补了 mimeType → 回填产物的键序是登记序", () => {
    const existing = [
      upload([{ name: "p.png", content: B64_LONG, contentBase64: true }]),
    ];
    const next = [upload([{ ...sentinel("p.png"), mimeType: "image/png" }])];
    const out = backfillOmittedUploads(next, existing);
    expect(out).toStrictEqual([
      upload([
        {
          name: "p.png",
          mimeType: "image/png",
          content: B64_LONG,
          contentBase64: true,
        },
      ]),
    ]);
    // 此前 mimeType 被追加在末尾（name, content, contentBase64, mimeType）
    expect(Object.keys(filesOf(out[0])[0])).toEqual([
      "name",
      "mimeType",
      "content",
      "contentBase64",
    ]);
    // 两边都不带 mimeType：产物与既有文件逐键同序（name, content, contentBase64）
    const plain = [
      upload([{ name: "q.bin", content: B64_LONG, contentBase64: true }]),
    ];
    const kept = backfillOmittedUploads([upload([sentinel("q.bin")])], plain);
    expect(Object.keys(filesOf(kept[0])[0])).toEqual([
      "name",
      "content",
      "contentBase64",
    ]);
    // 既有文件自带 mimeType、模型照抄时没带：取既有用例的，键序不动
    const typed = [
      upload([
        {
          name: "r.csv",
          mimeType: "text/csv",
          content: LONG,
        },
      ]),
    ];
    const restoredType = backfillOmittedUploads(
      [upload([sentinel("r.csv")])],
      typed,
    );
    expect(Object.keys(filesOf(restoredType[0])[0])).toEqual([
      "name",
      "mimeType",
      "content",
    ]);
  });
});

describe("保全：assertOmittedUploadsKept", () => {
  it("既有长内容在新步骤同位逐字保留 → 通过（含经哨兵回填后保留）", () => {
    const existing = [
      goto,
      upload([
        { name: "a.csv", content: LONG },
        { name: "b.txt", content: "hi" },
      ]),
    ];
    // 直接逐字保留：长内容一字不差；短内容改写、后面追加步骤都不拦
    const kept = [
      goto,
      upload([
        { name: "a.csv", content: LONG },
        { name: "b.txt", content: "改过的短内容" },
      ]),
      click,
    ];
    expect(() => assertOmittedUploadsKept(kept, existing)).not.toThrow();
    // 经哨兵回填后保留：模型照抄哨兵（另给了 mimeType），回填出的内容与既有用例逐字相同
    const next = [
      goto,
      upload([
        { ...sentinel("a.csv"), mimeType: "text/csv" },
        { name: "b.txt", content: "改过的短内容" },
      ]),
    ];
    const restored = backfillOmittedUploads(next, existing);
    expect(restored).toEqual([
      goto,
      upload([
        { name: "a.csv", mimeType: "text/csv", content: LONG },
        { name: "b.txt", content: "改过的短内容" },
      ]),
    ]);
    expect(() => assertOmittedUploadsKept(restored, existing)).not.toThrow();
    // 块内同样：省略 → 回填 → 保全，全链走一遍
    const nested = [
      goto,
      loop([branch([upload([{ name: "c.csv", content: LONG2 }])])]),
    ];
    const roundTrip = backfillOmittedUploads(
      omitUploadContents(nested),
      nested,
    );
    expect(() => assertOmittedUploadsKept(roundTrip, nested)).not.toThrow();
  });

  it("既有长内容被改写 → 抛，文案指明文件与出路", () => {
    const existing = [goto, upload([{ name: "a.csv", content: LONG }])];
    const fabricated = [
      goto,
      upload([{ name: "a.csv", content: "编造的内容" }]),
    ];
    expect(() => assertOmittedUploadsKept(fabricated, existing)).toThrow(
      "上传内容保全校验失败：既有用例第 2 步的第 1 个上传文件「a.csv」的内容较长、在修复 prompt 里被省略过，保存时须原样保留（content 写 <<content-omitted>>，由保存时回填）；要删除或改动它请在用例编辑器里操作",
    );
  });

  // PA 批 4b 终审修复波：逐字保留的钉子——同位换成另一份长内容同样被拦
  it("同位换成另一份长内容 → 抛（逐字保留，不是「够长就放行」）", () => {
    const existing = [goto, upload([{ name: "a.csv", content: LONG }])];
    const swapped = [goto, upload([{ name: "a.csv", content: LONG2 }])];
    expect(() => assertOmittedUploadsKept(swapped, existing)).toThrow(
      "上传内容保全校验失败：既有用例第 2 步的第 1 个上传文件「a.csv」的内容较长、",
    );
  });

  // PA 批 4b 终审修复波：保全校验也比对 contentBase64（布尔语义）
  it("同位 content 相同但 contentBase64 不一致 → 抛；标志一致（含显式 false 与缺省等价）→ 通过", () => {
    // 既有用例的长内容是 base64 文件：丢了 true，落库后 base64 文本会被当正文上传
    const png: UitestUploadFile = {
      name: "p.png",
      content: B64_LONG,
      contentBase64: true,
    };
    const b64 = [goto, upload([png])];
    const flagDropped = [goto, upload([{ name: "p.png", content: B64_LONG }])];
    expect(() => assertOmittedUploadsKept(flagDropped, b64)).toThrow(
      "上传内容保全校验失败：既有用例第 2 步的第 1 个上传文件「p.png」的内容较长、",
    );
    // 反向：既有用例不带标志、新步骤补了 true——同样视为不同
    const plain = [goto, upload([{ name: "a.csv", content: LONG }])];
    const flagAdded = [
      goto,
      upload([{ name: "a.csv", content: LONG, contentBase64: true }]),
    ];
    expect(() => assertOmittedUploadsKept(flagAdded, plain)).toThrow(
      "上传内容保全校验失败：既有用例第 2 步的第 1 个上传文件「a.csv」的内容较长、",
    );
    // 对照组：标志一致照常通过——都带 true（模型照抄哨兵经回填恢复）
    const restored = backfillOmittedUploads(
      [goto, upload([{ ...sentinel("p.png"), mimeType: "image/png" }])],
      b64,
    );
    expect(() => assertOmittedUploadsKept(restored, b64)).not.toThrow();
    // 都不带；布尔语义——显式 false 与缺省等价（都不是 true）
    expect(() => assertOmittedUploadsKept(plain, plain)).not.toThrow();
    const explicitFalse = [
      goto,
      upload([{ name: "a.csv", content: LONG, contentBase64: false }]),
    ];
    expect(() => assertOmittedUploadsKept(plain, explicitFalse)).not.toThrow();
    expect(() => assertOmittedUploadsKept(explicitFalse, plain)).not.toThrow();
  });

  it("上传步被删 / 步序号平移 / 文件被删 / 所在块被换成普通步 → 抛", () => {
    const csv: UitestUploadFile = { name: "a.csv", content: LONG };
    const txt: UitestUploadFile = { name: "b.txt", content: "hi" };
    const existing = [goto, upload([csv, txt])];
    const message =
      "上传内容保全校验失败：既有用例第 2 步的第 1 个上传文件「a.csv」的内容较长、";
    // 上传步被删
    expect(() => assertOmittedUploadsKept([goto], existing)).toThrow(message);
    // 步序号平移：内容还在，但不在原来的位置
    const shifted = [upload([csv, txt]), goto];
    expect(() => assertOmittedUploadsKept(shifted, existing)).toThrow(message);
    // 文件被删：长内容本身没了，后面的文件顶上来，对不上
    const truncated = [goto, upload([txt])];
    expect(() => assertOmittedUploadsKept(truncated, existing)).toThrow(
      message,
    );
    // 长内容前多出一个文件：内容还在，但被顶到下一位，同样对不上
    const pushed = [
      goto,
      upload([
        { name: "0.txt", content: "yo" },
        { name: "a.csv", content: LONG },
        txt,
      ]),
    ];
    expect(() => assertOmittedUploadsKept(pushed, existing)).toThrow(message);
    // 所在块被换成普通步：块内位置在新步骤里不存在
    const nested = [goto, loop([upload([csv])])];
    expect(() => assertOmittedUploadsKept([goto, click], nested)).toThrow(
      "上传内容保全校验失败：既有用例第 2 步的循环体第 1 步的第 1 个上传文件「a.csv」",
    );
  });

  it("短内容文件被改写或删除 → 不拦（修复 prompt 里有原文）", () => {
    const shortOnly = upload([{ name: "d.txt", content: "hey" }]);
    const existing = [
      goto,
      upload([
        { name: "a.csv", content: LONG },
        { name: "b.txt", content: "hi" },
        { name: "c.txt", content: "yo" },
      ]),
      shortOnly,
    ];
    // 改写
    const rewritten = [
      goto,
      upload([
        { name: "a.csv", content: LONG },
        { name: "b.txt", content: "改过的短内容" },
        { name: "c.txt", content: "yo" },
      ]),
      shortOnly,
    ];
    expect(() => assertOmittedUploadsKept(rewritten, existing)).not.toThrow();
    // 删除：长内容之后的短文件、整步只有短内容的上传步
    const trimmed = [goto, upload([{ name: "a.csv", content: LONG }])];
    expect(() => assertOmittedUploadsKept(trimmed, existing)).not.toThrow();
  });

  it("既有步骤为空数组或没有上传步 → 通过", () => {
    expect(() => assertOmittedUploadsKept([], [])).not.toThrow();
    expect(() => assertOmittedUploadsKept([goto], [])).not.toThrow();
    expect(() => assertOmittedUploadsKept([], [goto, click])).not.toThrow();
    const nested = [
      loop([branch([upload([{ name: "a.csv", content: "hi" }])])]),
    ];
    expect(() => assertOmittedUploadsKept([goto], nested)).not.toThrow();
    // 既有用例只有短内容的上传步：新步骤里整步删掉也不拦
    const shortOnly = [goto, upload([{ name: "a.csv", content: "hi" }])];
    expect(() => assertOmittedUploadsKept([goto], shortOnly)).not.toThrow();
  });

  it("哨兵没先回填就做保全校验 → 抛（保全校验看的是回填后的结果）", () => {
    const existing = [goto, upload([{ name: "a.csv", content: LONG }])];
    const next = [goto, upload([sentinel("a.csv")])];
    expect(() => assertOmittedUploadsKept(next, existing)).toThrow(
      "上传内容保全校验失败：既有用例第 2 步的第 1 个上传文件「a.csv」的内容较长、",
    );
    expect(() =>
      assertOmittedUploadsKept(
        backfillOmittedUploads(next, existing),
        existing,
      ),
    ).not.toThrow();
  });
});
