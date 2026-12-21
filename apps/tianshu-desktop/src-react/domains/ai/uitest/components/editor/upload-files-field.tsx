// src-react/domains/ai/uitest/components/editor/upload-files-field.tsx
/**
 * upload 步的上传文件列表区块（PA 批 4b Task 8）：仅 ActForm 对 upload 步
 * 渲染——文件行（文件名 / MIME 输入 + 内容 + 「移除」）与两个入口（「添加
 * 文件」手写一条空文件、「选取本机文件」经主进程对话框读入后并入）。
 * - 内容两态（计划层裁定 2）：选取通道恒写 base64（contentBase64 为 true）
 *   ——这种行不出内容文本框，出一行只读摘要（128,000 字符的 base64 既不
 *   值得编辑、手改也只会改出解不开的内容）；手写内容的行是纯文本框。要给
 *   选取来的文件手写内容：移除后用「添加文件」重添；
 * - 每步的个数与合计两个上限在 lib/upload-files（fitPickedFiles）收口，
 *   被拒的与放不下的逐条 toast 指名（被拒原因 tooLarge / empty /
 *   unreadable——0 字节文件由选取通道显式拒收，PA 批 4b 终审修复波起）。
 *   满 UPLOAD_MAX_FILES 个不再出「添加文件」（FramePathEditor 先例），
 *   「选取本机文件」保留——放不下走 toast；
 * - 完整度单源 uploadFilesReason，由 step-forms 的 stepIncompleteReason 并入
 *   act 分支。
 * 受控无内部列表状态：任何变更即 onChange 整步新对象（不可变）。与
 * step-forms 的边界：StepSink / withOptionalKey 是那边的模块私有，这里不引
 * （step-forms import 本模块，反向引会成环）——写等价的函数类型与删键写法。
 */
import {
  useLayoutEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { FolderOpen, Plus } from "lucide-react";
import { toast } from "sonner";
import {
  UPLOAD_CONTENT_OMITTED,
  UPLOAD_FILE_MAX_BYTES,
  UPLOAD_MAX_FILES,
  UPLOAD_STEP_CONTENT_MAX,
  type UitestUploadFile,
  type UitestUploadPickResult,
} from "@tianshu/core/uitest/upload";
import type { UitestStep } from "@tianshu/core/uitest/schema";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { UitestApi } from "../../api/uitest.api";
import { fitPickedFiles } from "../../lib/upload-files";

/** act 步（step-forms 的同名类型是那边的模块私有——此处等价重声明） */
type ActStep = Extract<UitestStep, { kind: "act" }>;

/**
 * upload 的文件列表完整度（PA 批 4b；非 upload 恒 null）——返回 i18n key
 * 后缀（卡片层 `` t(`uitest:editor.${reason}`) `` 渲染）：files 缺省或空 →
 * reasonUploadFiles；有文件名 trim 后为空 → reasonUploadFileName；有
 * content 为空 → reasonUploadFileContent（录制占位没补；判据与驱动的快速
 * 失败一致——length 为 0，不 trim）；有 content 恰为哨兵串
 * UPLOAD_CONTENT_OMITTED → reasonUploadFileOmitted（终审修复波：手工把修复
 * 提示里的步骤 JSON 粘进编辑器时，哨兵会被当成 19 字符的文件内容落库、
 * 重放时被当正文上传——驱动不拒收，故在保存闸拦）；否则 null。全体先查
 * 文件名、再查内容、最后查哨兵（一次只报一条原因）。文案不带序号——
 * 卡片层的 {{index}} 不插值（台账 P3-6）。
 */
export function uploadFilesReason(step: ActStep): string | null {
  if (step.action !== "upload") return null;
  const files = step.files ?? [];
  if (files.length === 0) return "reasonUploadFiles";
  if (files.some((file) => file.name.trim().length === 0)) {
    return "reasonUploadFileName";
  }
  if (files.some((file) => file.content.length === 0)) {
    return "reasonUploadFileContent";
  }
  if (files.some((file) => file.content === UPLOAD_CONTENT_OMITTED)) {
    return "reasonUploadFileOmitted";
  }
  return null;
}

/** 文件键的登记序（zod 登记序 name → mimeType → content → contentBase64）：
 *  可选键缺省时不写（产出文件不留 undefined 值键） */
function orderedUploadFile(file: UitestUploadFile): UitestUploadFile {
  const { name, mimeType, content, contentBase64 } = file;
  return {
    name,
    ...(mimeType === undefined ? {} : { mimeType }),
    content,
    ...(contentBase64 === undefined ? {} : { contentBase64 }),
  };
}

/** MIME 类型可选键的不可变更新：空串=剔除键（产出文件不留 mimeType: ""
 *  ——step-forms withOptionalKey 的同款语义，那边是模块私有故不引）；产物
 *  按登记序重建（终审修复波：此前 mimeType 被挪到末尾） */
function withMimeType(
  file: UitestUploadFile,
  mimeType: string,
): UitestUploadFile {
  const { mimeType: _omit, ...rest } = file;
  return orderedUploadFile(mimeType === "" ? rest : { ...rest, mimeType });
}

/** outline 小按钮的悬停类（Global Constraints） */
const OUTLINE_HOVER =
  "hover:bg-primary-subtle hover:text-primary hover:border-primary/30";

/** 本文件的 outline 小按钮（「添加文件」「选取本机文件」带图标，「移除」
 *  不带——三处同构） */
function OutlineButton({
  icon,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: ReactNode }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={OUTLINE_HOVER}
      {...rest}
    >
      {icon}
      {children}
    </Button>
  );
}

interface UploadFileInputProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}

/** 行内文本输入（文件名 / MIME）：Label 关联 + Input */
function UploadFileInput({ id, label, value, onChange }: UploadFileInputProps) {
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/** base64 行的内容只读摘要（字符数千分位显示） */
function UploadBase64Summary({ content }: { content: string }) {
  const { t } = useTranslation(["uitest"]);
  return (
    <p className="text-sm text-muted-foreground">
      {t("uitest:editor.uploadBase64Summary", {
        chars: content.length.toLocaleString("en-US"),
      })}
    </p>
  );
}

interface UploadContentFieldProps {
  id: string;
  content: string;
  onChange: (content: string) => void;
}

/** 手写内容的内容文本框（3 行） */
function UploadContentField({
  id,
  content,
  onChange,
}: UploadContentFieldProps) {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{t("uitest:editor.fieldUploadContent")}</Label>
      <Textarea
        id={id}
        rows={3}
        value={content}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

interface UploadFileRowProps {
  file: UitestUploadFile;
  onChange: (next: UitestUploadFile) => void;
  onRemove: () => void;
}

/** 单个上传文件行：文件名 / MIME 两个输入 + 内容（base64 行是只读摘要，
 *  否则是文本框）+「移除」 */
function UploadFileRow({ file, onChange, onRemove }: UploadFileRowProps) {
  const { t } = useTranslation(["uitest"]);
  const uid = useId();
  return (
    <div
      data-testid="upload-file-row"
      className="space-y-2 rounded-lg border border-border/50 p-2"
    >
      <div className="grid grid-cols-2 gap-3">
        <UploadFileInput
          id={`${uid}-name`}
          label={t("uitest:editor.fieldUploadName")}
          value={file.name}
          onChange={(name) => onChange({ ...file, name })}
        />
        <UploadFileInput
          id={`${uid}-mime`}
          label={t("uitest:editor.fieldUploadMime")}
          value={file.mimeType ?? ""}
          onChange={(mimeType) => onChange(withMimeType(file, mimeType))}
        />
      </div>
      {file.contentBase64 === true ? (
        <UploadBase64Summary content={file.content} />
      ) : (
        <UploadContentField
          id={`${uid}-content`}
          content={file.content}
          onChange={(content) => onChange({ ...file, content })}
        />
      )}
      <div className="flex justify-end">
        <OutlineButton onClick={onRemove}>
          {t("uitest:editor.removeUploadFile")}
        </OutlineButton>
      </div>
    </div>
  );
}

/** 单条被拒记录的 toast 文案（tooLarge / empty / unreadable 各一条，指名
 *  文件；上限数字取 core 常量，千分位显示——96,000 而非 96000） */
function rejectedMessage(
  t: TFunction,
  item: UitestUploadPickResult["rejected"][number],
): string {
  if (item.reason === "tooLarge") {
    return t("uitest:editor.uploadRejectedTooLarge", {
      name: item.name,
      maxBytes: UPLOAD_FILE_MAX_BYTES.toLocaleString("en-US"),
    });
  }
  if (item.reason === "empty") {
    return t("uitest:editor.uploadRejectedEmpty", { name: item.name });
  }
  return t("uitest:editor.uploadRejectedUnreadable", { name: item.name });
}

/** 放不进这一步的文件的 toast 文案（两个上限数字取 core 常量，千分位
 *  显示） */
function stepFullMessage(t: TFunction, file: UitestUploadFile): string {
  return t("uitest:editor.uploadRejectedStepFull", {
    name: file.name,
    maxFiles: UPLOAD_MAX_FILES.toLocaleString("en-US"),
    maxChars: UPLOAD_STEP_CONTENT_MAX.toLocaleString("en-US"),
  });
}

/** 选取结果的 toast 文案：被拒的（tooLarge / empty / unreadable）与放不进
 *  这一步的各一条、逐个指名文件 */
function rejectionMessages(
  t: TFunction,
  result: UitestUploadPickResult,
  overflow: UitestUploadFile[],
): string[] {
  return [
    ...result.rejected.map((item) => rejectedMessage(t, item)),
    ...overflow.map((file) => stepFullMessage(t, file)),
  ];
}

/** 写回目标：区块挂载期间最新的 step 与 onChange（卸载后为 null） */
type PickTarget = {
  step: ActStep;
  onChange: (next: UitestStep) => void;
};

/** 选取结果落地：放得下的并入最新列表，被拒的与放不下的逐条 toast 指名 */
function applyPickedFiles(
  target: PickTarget,
  result: UitestUploadPickResult,
  t: TFunction,
): void {
  const existing = target.step.files ?? [];
  const { added, overflow } = fitPickedFiles(existing, result.files);
  if (added.length > 0) {
    target.onChange({ ...target.step, files: [...existing, ...added] });
  }
  for (const message of rejectionMessages(t, result, overflow)) {
    toast.error(message);
  }
}

/**
 * 「选取本机文件」的在途态与处理（PA 批 4b）。对话框不挂父窗口、是非模态的
 * （Task 7）——等待期间用户仍能操作表单，由此两条规则：
 * - 进行中按钮禁用：再点会叠开第二个对话框，两次调用各自落定；
 * - 落定时经 ref 取最新的 step 与 onChange：并入最新列表（等待期间的改名 /
 *   删文件不被点击时的旧闭包覆盖，放不放得下也按最新列表算）；区块已卸载
 *   （切走动作 / 收起卡片 / 删步）则整份结果丢弃，不写回也不 toast——父层
 *   按下标写回，卸载后再写会盖到别的步上（详情页录制编排
 *   hooks/use-case-recorder 的拾取回填「步骤越界 → 空补丁」同款守卫）。代价：
 *   等待期间离开这一步，这次选取静默作废。
 * ref 在布局期同步更新：落定链是微任务，提交与 effect 之间不留窗口。
 * 失败分支同一个守卫（终审修复波）：卸载后 IPC 失败不 toast——否则用户
 * 切走动作后会看到一条莫名的「选取文件失败」。
 */
function useLiveTarget(step: ActStep, onChange: PickTarget["onChange"]) {
  const liveTarget = useRef<PickTarget | null>(null);
  useLayoutEffect(() => {
    liveTarget.current = { step, onChange };
    return () => {
      liveTarget.current = null;
    };
  }, [step, onChange]);
  return liveTarget;
}

/** IPC 失败的 toast：区块仍在才报（卸载后静默，见 useUploadPick） */
function reportPickFailure(t: TFunction, e: unknown, live: boolean): void {
  if (!live) return;
  toast.error(t("uitest:editor.uploadPickFailed", { message: mapIpcError(e) }));
}

function useUploadPick(step: ActStep, onChange: PickTarget["onChange"]) {
  const { t } = useTranslation(["uitest"]);
  const [picking, setPicking] = useState(false);
  const liveTarget = useLiveTarget(step, onChange);
  const pick = async () => {
    setPicking(true);
    try {
      const result = await UitestApi.pickUploadFiles();
      if (liveTarget.current !== null) {
        applyPickedFiles(liveTarget.current, result, t);
      }
    } catch (e) {
      reportPickFailure(t, e, liveTarget.current !== null);
    } finally {
      setPicking(false);
    }
  };
  return { picking, pick };
}

/** 两个入口按钮：满 UPLOAD_MAX_FILES 个不再出「添加文件」（FramePathEditor
 *  先例）；「选取本机文件」进行中禁用（防重入，见 useUploadPick） */
function UploadEntryButtons({
  count,
  picking,
  onAdd,
  onPick,
}: {
  count: number;
  picking: boolean;
  onAdd: () => void;
  onPick: () => void;
}) {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="flex flex-wrap gap-2">
      {count < UPLOAD_MAX_FILES && (
        <OutlineButton icon={<Plus className="h-3.5 w-3.5" />} onClick={onAdd}>
          {t("uitest:editor.uploadAddFile")}
        </OutlineButton>
      )}
      <OutlineButton
        icon={<FolderOpen className="h-3.5 w-3.5" />}
        disabled={picking}
        onClick={onPick}
      >
        {t("uitest:editor.uploadPickFiles")}
      </OutlineButton>
    </div>
  );
}

export interface UploadFilesFieldProps {
  step: ActStep;
  /** 表单产出汇（整步新对象上抛；StepSink 是 step-forms 的模块私有，这里写
   *  等价的函数类型） */
  onChange: (next: UitestStep) => void;
}

/** 上传文件列表区块（受控：空列表出提示、不静默空白；任何变更即 onChange
 *  整步新对象） */
export function UploadFilesField({ step, onChange }: UploadFilesFieldProps) {
  const { t } = useTranslation(["uitest"]);
  const files = step.files ?? [];
  const { picking, pick } = useUploadPick(step, onChange);
  const withFiles = (next: UitestUploadFile[]) =>
    onChange({ ...step, files: next });
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">
        {t("uitest:editor.fieldUploadFiles")}
      </p>
      {files.length === 0 && (
        <p className="text-xs text-muted-foreground">
          {t("uitest:editor.uploadNoFiles")}
        </p>
      )}
      {files.map((file, index) => (
        <UploadFileRow
          key={index}
          file={file}
          onChange={(next) =>
            withFiles(files.map((item, i) => (i === index ? next : item)))
          }
          onRemove={() => withFiles(files.filter((_item, i) => i !== index))}
        />
      ))}
      <UploadEntryButtons
        count={files.length}
        picking={picking}
        onAdd={() => withFiles([...files, { name: "", content: "" }])}
        onPick={pick}
      />
    </div>
  );
}
