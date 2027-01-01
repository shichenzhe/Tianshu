// src-react/domains/ai/uitest/components/case-detail/config-tab.tsx
/**
 * 用例详情页「配置」标签页 ConfigTab（DR 批3 Task 11；规格 DR45、DR73，裁定
 * B3-12）：Task 8 的草稿 CaseConfigDraft 之上的受控表单——编辑态下才可改（页面
 * 传 readOnly: false），是草稿的一部分，随那一次「保存」一起写入（保存链在
 * Task 13：校验闸门 + configJsonToWire）；这里只照 props 画，不留副本。
 * - 七个分组各带标题：前五个分组的控件在 config-form.tsx，HAR 组与 AI 判定
 *   组（批 4，AJ27——reviewEnabled 开关 + 复核模型 / AI 断言模型两个下拉，
 *   控件本体在 config-form）在这里——开关「录制网络到 HAR」加已录文件（时间、大小、「回放并运行」、「删除」与列表上方
 *   的「清空全部」，清欠批 2026-12-28；确认框在页面层）。harFiles 为
 *   null 表示没开录制，只出开关；onReplayHar 不传就不出回放（编辑态不传；查看态
 *   随标题行「运行 ▾」——团队只读行照常，回放是运行，DR46）。文件列表的取数
 *   在途 / 失败经 harStatus 交进来（终审修复波 C-04，DR81 四态）：那两种状态下
 *   页面给的 harFiles 是空数组——出「正在读取」/「读取失败」+「重试」，只有 ready
 *   且空才出「还没有录制的文件」（取数失败折成空态是与事实相反的话）。
 * - 两个出口（表单盖不住的键还有路可走）：「查看 JSON」是对话框里的只读文本
 *   configDraftToJson(value)，与保存进库的是同一份；查看态页面另交 rawJson（库内
 *   原文，终审修复波 C-05）时显示它——草稿往返文本会丢排版、抹掉显式写的缺省键
 *   与数据集的空行；「粘贴 JSON 导入」只读时
 *   不出，提交时先 configDraftFromJson(text)——brokenRaw 非空就留在对话框里
 *   显示原因（core parseCaseConfig 的报错文案，经 mapIpcError），不往 onChange
 *   发坏草稿（控制器裁定：坏草稿只可能来自库内值）。extra 里有键时出一句
 *   「另有 N 个键…保存时原样保留」。
 * - 配置解析不了（Review Focus 2）：brokenRaw 非空时不出表单，出「配置无法
 *   解析：原因」与原文；可编辑时仍有「粘贴 JSON 导入」整体替换（没有「查看
 *   JSON」——此时 configDraftToJson 给的是空草稿的 {}，不是库里的原文）；只读
 *   时只有说明与原文。
 * - 两个对话框关框后焦点还给各自的按钮（DR 批4 Task 9，裁定 B4-22 / 台账
 *   P3-90）：经 hooks/use-return-focus 接 onCloseAutoFocus（没有 trigger 的受控
 *   对话框，Radix 关框时不还焦点）。
 */
import { useId, useState, type ReactNode } from "react";
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { parseCaseConfig } from "@tianshu/core/uitest/schema";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { formatDateTime } from "@/domains/ai/automation/lib/run-display";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { formatBytes } from "@/domains/app-settings/model/storage-display";
import type { UitestHarFile } from "../../api/uitest.api";
import {
  configDraftFromJson,
  configDraftToJson,
  type CaseConfigDraft,
  type ConfigIssue,
} from "../../lib/case-config";
import { useReturnFocus } from "../../hooks/use-return-focus";
import {
  AiGroup,
  BrowserGroup,
  DatasetsGroup,
  NetMocksGroup,
  RunGroup,
  SwitchField,
  VarsGroup,
  type ConfigGroupProps,
} from "./config-form";
import { HOVER_CLASS, POPOVER_CLASS } from "../ui-classes";

export interface ConfigTabProps {
  value: CaseConfigDraft;
  /** 只读（查看态、团队只读行）：控件禁用，不出「粘贴 JSON 导入」 */
  readOnly: boolean;
  onChange: (next: CaseConfigDraft) => void;
  /** 保存被拦后带进来：出问题的行 aria-invalid="true" */
  issues?: readonly ConfigIssue[];
  /** 用例的 HAR 文件；没开 HAR 录制时 null（HAR 组只出开关） */
  harFiles: readonly UitestHarFile[] | null;
  /** HAR 文件列表的取数状态（终审修复波 C-04）：loading / error 时文件区出状态
   *  文案而不是「还没有录制的文件」；不给或 ready 照 harFiles 画 */
  harStatus?: "loading" | "error" | "ready";
  /** HAR 文件列表读取失败时的「重试」；不传就不出按钮 */
  onRetryHar?: () => void;
  /** 「回放并运行」；不传就不出（编辑态不传；查看态随标题行「运行 ▾」，团队只读行照常） */
  onReplayHar?: (name: string) => void;
  /** 删一份 HAR 录制（清欠批 2026-12-28）；不传就不出删除按钮。删除本身带
   *  确认框（页面层），这里只是回调 */
  onDeleteHar?: (name: string) => void;
  /** 清空该用例全部 HAR 录制；不传就不出「清空全部」 */
  onClearHar?: () => void;
  /** 「查看 JSON」显示的库内原文（终审修复波 C-05）：查看态页面传 row.configJson；
   *  不传 / null / 空串时显示 configDraftToJson(value)（编辑态——显示将要保存的
   *  文本；空串与 {} 等价，复审补修 S-8） */
  rawJson?: string | null;
}

export function ConfigTab({
  value,
  readOnly,
  onChange,
  issues,
  harFiles,
  harStatus,
  onRetryHar,
  onReplayHar,
  onDeleteHar,
  onClearHar,
  rawJson,
}: ConfigTabProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const idPrefix = useId();
  if (value.brokenRaw !== null) {
    return (
      <BrokenConfig
        raw={value.brokenRaw}
        readOnly={readOnly}
        onChange={onChange}
      />
    );
  }
  const group: ConfigGroupProps = {
    value,
    readOnly,
    onChange,
    issues: issues ?? [],
    idPrefix,
  };
  return (
    <div data-testid="case-config-tab" className="space-y-6">
      <ConfigSection title={t("uitest:config.title.run")}>
        <RunGroup {...group} />
      </ConfigSection>
      <ConfigSection title={t("uitest:config.title.browser")}>
        <BrowserGroup {...group} />
      </ConfigSection>
      <ConfigSection title={t("uitest:config.title.vars")}>
        <VarsGroup {...group} />
      </ConfigSection>
      <ConfigSection title={t("uitest:config.title.datasets")}>
        <DatasetsGroup {...group} />
      </ConfigSection>
      <ConfigSection title={t("uitest:config.title.netMocks")}>
        <NetMocksGroup {...group} />
      </ConfigSection>
      <ConfigSection title={t("uitest:config.title.har")}>
        <HarGroup
          {...group}
          harFiles={harFiles}
          harStatus={harStatus}
          onRetryHar={onRetryHar}
          onReplayHar={onReplayHar}
          onDeleteHar={onDeleteHar}
          onClearHar={onClearHar}
        />
      </ConfigSection>
      {/* AI 判定组（批 4，AJ27）：排第七——模型下拉的取数在该组内部
          （useQuery / ModelApi.listAll），别的组照旧零取数 */}
      <ConfigSection title={t("uitest:config.title.ai")}>
        <AiGroup {...group} />
      </ConfigSection>
      <ConfigExits
        value={value}
        readOnly={readOnly}
        onChange={onChange}
        rawJson={rawJson}
      />
    </div>
  );
}

/** 一个分组：标题 + 控件 */
function ConfigSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}): JSX.Element {
  return (
    <section className="space-y-3">
      <h3 className="text-sm font-medium text-foreground">{title}</h3>
      {children}
    </section>
  );
}

// —— HAR 组 ——

function HarGroup({
  value,
  readOnly,
  onChange,
  idPrefix,
  harFiles,
  harStatus,
  onRetryHar,
  onReplayHar,
  onDeleteHar,
  onClearHar,
}: ConfigGroupProps & {
  harFiles: readonly UitestHarFile[] | null;
  harStatus?: "loading" | "error" | "ready";
  onRetryHar?: () => void;
  onReplayHar?: (name: string) => void;
  onDeleteHar?: (name: string) => void;
  onClearHar?: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="space-y-3">
      <SwitchField
        id={`${idPrefix}-har`}
        label={t("uitest:config.harRecord")}
        hint={t("uitest:config.harRecordHint")}
        checked={value.harReplay}
        disabled={readOnly}
        onCheckedChange={(harReplay) => onChange({ ...value, harReplay })}
      />
      {harFiles !== null &&
        (harStatus === "loading" || harStatus === "error" ? (
          <HarStatus status={harStatus} onRetry={onRetryHar} />
        ) : (
          <HarFileList
            files={harFiles}
            onReplayHar={onReplayHar}
            onDeleteHar={onDeleteHar}
            onClearHar={onClearHar}
          />
        ))}
    </div>
  );
}

/** 文件列表取数中 / 失败（终审修复波 C-04）：这两种状态下页面的 harFiles 是
 *  空数组——说「正在读取」/「读取失败」+「重试」，不说成「还没有录制的文件」 */
function HarStatus({
  status,
  onRetry,
}: {
  status: "loading" | "error";
  onRetry?: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  return (
    <div
      data-testid="config-har-status"
      className="space-y-2 text-sm text-muted-foreground"
    >
      <p>
        {t(
          status === "loading"
            ? "uitest:config.harLoading"
            : "uitest:config.harLoadError",
        )}
      </p>
      {status === "error" && onRetry !== undefined && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={`h-7 ${HOVER_CLASS}`}
          onClick={onRetry}
        >
          {t("common:retry")}
        </Button>
      )}
    </div>
  );
}

/** 已录的 HAR 文件：一行一个（文件名、录制时间、大小、「回放并运行」、「删除」），
 *  有文件时列表上方出「清空全部」；一个都没有时一句说明 */
function HarFileList({
  files,
  onReplayHar,
  onDeleteHar,
  onClearHar,
}: {
  files: readonly UitestHarFile[];
  onReplayHar?: (name: string) => void;
  onDeleteHar?: (name: string) => void;
  onClearHar?: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  if (files.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("uitest:config.harEmpty")}
      </p>
    );
  }
  return (
    <div className="space-y-1.5">
      {onClearHar !== undefined && (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            data-testid="config-har-clear"
            className={`h-7 text-destructive hover:text-destructive ${HOVER_CLASS}`}
            onClick={onClearHar}
          >
            {t("uitest:config.harClear")}
          </Button>
        </div>
      )}
      <ul
        data-testid="config-har-files"
        className="divide-y divide-border/50 rounded-md border border-border/50"
      >
        {files.map((file) => (
          <li
            key={file.name}
            data-testid="config-har-file"
            className="flex items-center gap-3 px-3 py-2 text-sm"
          >
            <span
              className="min-w-0 flex-1 truncate font-mono text-xs"
              title={file.name}
            >
              {file.name}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {formatDateTime(file.recordedAt)}
            </span>
            <span className="shrink-0 text-xs text-muted-foreground">
              {formatBytes(file.size)}
            </span>
            {onReplayHar !== undefined && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={`h-7 ${HOVER_CLASS}`}
                onClick={() => onReplayHar(file.name)}
              >
                {t("uitest:config.harReplayRun")}
              </Button>
            )}
            {onDeleteHar !== undefined && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="config-har-delete"
                aria-label={`${t("uitest:config.harDelete")} ${file.name}`}
                className={`h-7 text-destructive hover:text-destructive ${HOVER_CLASS}`}
                onClick={() => onDeleteHar(file.name)}
              >
                {t("uitest:config.harDelete")}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// —— 两个出口 ——

/** 「查看 JSON」显示的文本：查看态给的库内原文（终审修复波 C-05）；空串按 null
 *  算——库里 configJson 为 "" 与 {} 等价（渲染层不发它，但别的写径能落库），
 *  回落到草稿往返文本（空草稿是 {}），不留一个空白框（复审补修 S-8） */
function jsonToShow(
  value: CaseConfigDraft,
  rawJson: string | null | undefined,
): string {
  return rawJson === undefined || rawJson === null || rawJson === ""
    ? configDraftToJson(value)
    : rawJson;
}

/** 表单盖不住的键那一句 + 「查看 JSON」「粘贴 JSON 导入」（只读不出后者）。
 *  查看态给了 rawJson 时「查看 JSON」显示它（库内原文，终审修复波 C-05） */
function ConfigExits({
  value,
  readOnly,
  onChange,
  rawJson,
}: {
  value: CaseConfigDraft;
  readOnly: boolean;
  onChange: (next: CaseConfigDraft) => void;
  rawJson?: string | null;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const extraKeys = Object.keys(value.extra);
  return (
    <div className="space-y-3 border-t border-border/50 pt-4">
      {extraKeys.length > 0 && (
        <p
          data-testid="config-extra-keys"
          className="text-xs text-muted-foreground"
        >
          {t("uitest:config.extraKeys", {
            count: extraKeys.length,
            keys: extraKeys.join(", "),
          })}
        </p>
      )}
      <div className="flex items-center gap-2">
        <ViewJsonEntry json={jsonToShow(value, rawJson)} />
        {!readOnly && <ImportJsonEntry onChange={onChange} />}
      </div>
    </div>
  );
}

/** 两个对话框共用的壳：没有说明文字，aria-describedby 显式清掉（Radix 对没有
 *  Description 的内容会告警）；wide 给「查看 JSON」（文本长） */
function JsonDialog({
  open,
  onOpenChange,
  title,
  wide = false,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  wide?: boolean;
  children: ReactNode;
}): JSX.Element {
  const onCloseAutoFocus = useReturnFocus(open);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        className={cn(POPOVER_CLASS, wide && "sm:max-w-2xl")}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** 「查看 JSON」：按钮 + 只读对话框（文本由调用方给：编辑态是 configDraftToJson(value)
 *  ——与保存进库的是同一份，不是归一后的；查看态是库内原文） */
function ViewJsonEntry({ json }: { json: string }): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={HOVER_CLASS}
        data-testid="config-view-json"
        onClick={() => setOpen(true)}
      >
        {t("uitest:config.viewJson")}
      </Button>
      <JsonDialog
        open={open}
        onOpenChange={setOpen}
        title={t("uitest:config.viewJson")}
        wide
      >
        <Textarea
          data-testid="config-json-text"
          aria-label={t("uitest:config.viewJson")}
          className="max-h-96 min-h-48 font-mono text-xs"
          readOnly
          value={json}
        />
      </JsonDialog>
    </>
  );
}

/** 「粘贴 JSON 导入」：按钮 + 对话框；关着就不挂载表单，每次打开文本与出错
 *  原因都是空的 */
function ImportJsonEntry({
  onChange,
}: {
  onChange: (next: CaseConfigDraft) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={HOVER_CLASS}
        data-testid="config-import-json"
        onClick={() => setOpen(true)}
      >
        {t("uitest:config.importJson")}
      </Button>
      <JsonDialog
        open={open}
        onOpenChange={setOpen}
        title={t("uitest:config.importJson")}
      >
        {open && (
          <ImportJsonForm onChange={onChange} onDone={() => setOpen(false)} />
        )}
      </JsonDialog>
    </>
  );
}

/** 文本为什么解析不了：core parseCaseConfig 的报错文案（经 mapIpcError）；
 *  解析得了回 null */
function configParseError(text: string): string | null {
  try {
    parseCaseConfig(text);
    return null;
  } catch (error) {
    return mapIpcError(error);
  }
}

function ImportJsonForm({
  onChange,
  onDone,
}: {
  onChange: (next: CaseConfigDraft) => void;
  onDone: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest", "common"]);
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState<string | null>(null);
  const submit = () => {
    const draft = configDraftFromJson(text);
    if (draft.brokenRaw !== null) {
      // 坏文本留在框里、说明原因，不往 onChange 发坏草稿
      setInvalid(configParseError(text) ?? draft.brokenRaw);
      return;
    }
    onChange(draft);
    onDone();
  };
  return (
    <div className="space-y-3">
      <Textarea
        data-testid="config-import-text"
        aria-label={t("uitest:config.importJson")}
        className="max-h-96 min-h-48 font-mono text-xs"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {invalid !== null && (
        <p
          role="alert"
          data-testid="config-import-invalid"
          className="text-sm text-destructive"
        >
          {t("uitest:config.importInvalid", { message: invalid })}
        </p>
      )}
      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          className={HOVER_CLASS}
          onClick={onDone}
        >
          {t("common:cancel")}
        </Button>
        <Button
          type="button"
          data-testid="config-import-submit"
          disabled={text.trim() === ""}
          onClick={submit}
        >
          {t("uitest:config.importAction")}
        </Button>
      </DialogFooter>
    </div>
  );
}

// —— 配置解析不了 ——

/** brokenRaw 非空（只可能来自库内值）：说明 + 原文；可编辑时给「粘贴 JSON
 *  导入」整体替换，只读时什么都不给 */
function BrokenConfig({
  raw,
  readOnly,
  onChange,
}: {
  raw: string;
  readOnly: boolean;
  onChange: (next: CaseConfigDraft) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div data-testid="config-broken" className="space-y-3">
      <p
        data-testid="config-broken-message"
        className="text-sm text-destructive"
      >
        {t("uitest:config.broken", { message: configParseError(raw) ?? raw })}
      </p>
      <pre
        data-testid="config-broken-raw"
        className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md bg-primary-subtle/40 p-3 font-mono text-xs"
      >
        {raw}
      </pre>
      {!readOnly && (
        <div className="flex items-center gap-3">
          <ImportJsonEntry onChange={onChange} />
          <span className="text-xs text-muted-foreground">
            {t("uitest:config.brokenHint")}
          </span>
        </div>
      )}
    </div>
  );
}
