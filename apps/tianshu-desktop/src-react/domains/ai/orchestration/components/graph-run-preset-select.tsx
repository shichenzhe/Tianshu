// src-react/domains/ai/orchestration/components/graph-run-preset-select.tsx
/**
 * 运行抽屉左栏的输入记忆下拉（工作流列表第 3 批，设计 §6）：第一项「上次输入」（有才出）、
 * 下面是各预设、末尾两个动作——「存为预设…」打开命名对话框、「删除当前预设」打开确认框
 * （删掉用户花时间存的预设，先问一句）。规则（带出 / 载入 / 动过即清、存与删）全在
 * hooks/use-run-input-memory，这里只做组装：
 * - 下拉是受控的（值是 memory.activeKey）。选动作项不改变选中项，所以关下来触发器上
 *   还是原来的那一项。
 * - 两个对话框是从菜单项里打开的：关框后焦点回到下拉的触发器要显式给
 *   （hooks/use-return-focus 头注释——菜单项选中那一刻聚焦的是即将卸载的菜单项）。
 * - 不可用（远程主机 / 读取失败）时什么都不出，抽屉照常可运行。
 */
import {
  useId,
  useRef,
  useState,
  type Dispatch,
  type FormEvent,
  type JSX,
  type RefObject,
  type SetStateAction,
} from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  HOVER_CLASS,
  POPOVER_CLASS,
} from "@/domains/ai/uitest/components/ui-classes";
import { useReturnFocus } from "@/domains/ai/uitest/hooks/use-return-focus";
import {
  LAST_INPUT_KEY,
  PRESET_DELETE_ACTION,
  PRESET_SAVE_ACTION,
  type RunInputMemory,
} from "../hooks/use-run-input-memory";
import { PRESET_LIMIT, PRESET_NAME_LIMIT } from "../lib/run-presets";

interface GraphRunPresetSelectProps {
  memory: RunInputMemory;
}

/** 下拉触发器的引用：两个对话框关框后焦点回到它 */
type TriggerRef = RefObject<HTMLButtonElement | null>;

export function GraphRunPresetSelect({
  memory,
}: GraphRunPresetSelectProps): JSX.Element | null {
  if (!memory.visible) {
    return null;
  }
  return <VisiblePresetSelect memory={memory} />;
}

/** 可用时的样子：标签 + 下拉、满额时一行上限提示、两个对话框 */
function VisiblePresetSelect({
  memory,
}: GraphRunPresetSelectProps): JSX.Element {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <div className="flex flex-col gap-1">
      <PresetSelect id={id} triggerRef={triggerRef} memory={memory} />
      {memory.limitReached && <LimitHint />}
      <SavePresetDialog memory={memory} returnFocusTo={triggerRef} />
      <DeletePresetDialog memory={memory} returnFocusTo={triggerRef} />
    </div>
  );
}

// ---- 下拉 ----

interface PresetSelectProps extends GraphRunPresetSelectProps {
  id: string;
  triggerRef: TriggerRef;
}

/** 标签 + 下拉：受控的，值是 memory.activeKey，选一项交给 memory.pick */
function PresetSelect({
  id,
  triggerRef,
  memory,
}: PresetSelectProps): JSX.Element {
  return (
    <>
      <PresetLabel id={id} />
      <Select value={memory.activeKey} onValueChange={memory.pick}>
        <PresetTrigger id={id} triggerRef={triggerRef} />
        <SelectContent className={POPOVER_CLASS}>
          <PresetOptions memory={memory} />
        </SelectContent>
      </Select>
    </>
  );
}

/** 「常用输入」小标签：经 htmlFor 指向触发器（触发器有可访问名） */
function PresetLabel({ id }: { id: string }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <Label htmlFor={id} className="text-xs">
      {t("chat:orchestration.drawer.presetLabel")}
    </Label>
  );
}

/** 触发器：显示选中项的名称，没选中显示占位 */
function PresetTrigger({
  id,
  triggerRef,
}: Pick<PresetSelectProps, "id" | "triggerRef">): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <SelectTrigger
      id={id}
      ref={triggerRef}
      data-testid="run-preset-select"
      className="h-8 w-full"
    >
      <SelectValue
        placeholder={t("chat:orchestration.drawer.presetPlaceholder")}
      />
    </SelectTrigger>
  );
}

/** 选项自上而下：「上次输入」与各预设、分隔线、两个动作 */
function PresetOptions({ memory }: GraphRunPresetSelectProps): JSX.Element {
  return (
    <>
      <InputItems hasLastInput={memory.hasLastInput} presets={memory.presets} />
      <SelectSeparator />
      <ActionItems memory={memory} />
    </>
  );
}

type InputItemsProps = Pick<RunInputMemory, "hasLastInput" | "presets">;

/** 输入项：「上次输入」（有才出）在先，各预设在后 */
function InputItems(props: InputItemsProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <>
      {props.hasLastInput && (
        <SelectItem value={LAST_INPUT_KEY}>
          {t("chat:orchestration.drawer.presetLastInput")}
        </SelectItem>
      )}
      {props.presets.map((preset) => (
        <SelectItem key={preset.id} value={preset.id}>
          {preset.name}
        </SelectItem>
      ))}
    </>
  );
}

/** 两个动作项：满了不能存；选中的不是预设就不能删 */
function ActionItems({ memory }: GraphRunPresetSelectProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const activeIsPreset = memory.presets.some((p) => p.id === memory.activeKey);
  return (
    <>
      <SelectItem value={PRESET_SAVE_ACTION} disabled={memory.limitReached}>
        {t("chat:orchestration.drawer.presetSave")}
      </SelectItem>
      <SelectItem value={PRESET_DELETE_ACTION} disabled={!activeIsPreset}>
        {t("chat:orchestration.drawer.presetDelete")}
      </SelectItem>
    </>
  );
}

function LimitHint(): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <p className="text-xs text-muted-foreground">
      {t("chat:orchestration.drawer.presetLimitHint", { limit: PRESET_LIMIT })}
    </p>
  );
}

// ---- 两个对话框 ----

interface PresetDialogProps extends GraphRunPresetSelectProps {
  returnFocusTo: TriggerRef;
}

/** 两个对话框共用的一组属性：根上的 open / onOpenChange 与内容层的样式 / 还焦点 */
interface PresetDialogParts {
  root: { open: boolean; onOpenChange: (open: boolean) => void };
  content: { className: string; onCloseAutoFocus: (event: Event) => void };
}

/** 关框只认关（开框只经下拉的动作项）；关框后焦点回到下拉的触发器 */
function usePresetDialogProps(
  open: boolean,
  memory: RunInputMemory,
  returnFocusTo: TriggerRef,
): PresetDialogParts {
  const onCloseAutoFocus = useReturnFocus(open, {
    returnFocusTo: () => returnFocusTo.current,
  });
  return {
    root: { open, onOpenChange: onDialogOpenChange(memory) },
    content: { className: POPOVER_CLASS, onCloseAutoFocus },
  };
}

function onDialogOpenChange(memory: RunInputMemory) {
  return (open: boolean) => {
    if (!open) {
      memory.closeDialog();
    }
  };
}

/** 「存为预设」命名对话框；开着才挂表单（名称随之重置） */
function SavePresetDialog({
  memory,
  returnFocusTo,
}: PresetDialogProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  const title = t("chat:orchestration.drawer.presetSaveTitle");
  const open = memory.dialog === "save";
  const parts = usePresetDialogProps(open, memory, returnFocusTo);
  return (
    <Dialog {...parts.root}>
      <DialogContent {...parts.content}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {open && <PresetNameForm memory={memory} />}
      </DialogContent>
    </Dialog>
  );
}

/** 「删除当前预设」确认框：说明里写着删的是哪一个 */
function DeletePresetDialog({
  memory,
  returnFocusTo,
}: PresetDialogProps): JSX.Element {
  const parts = usePresetDialogProps(
    memory.dialog === "delete",
    memory,
    returnFocusTo,
  );
  return (
    <AlertDialog {...parts.root}>
      <AlertDialogContent {...parts.content}>
        <DeletePresetText name={activePresetName(memory)} />
        <DeletePresetFooter memory={memory} />
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** 选中项是哪个预设的名称；选中的不是预设（没选、上次输入）给空串 */
function activePresetName(memory: RunInputMemory): string {
  return memory.presets.find((p) => p.id === memory.activeKey)?.name ?? "";
}

function DeletePresetText({ name }: { name: string }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <AlertDialogHeader>
      <AlertDialogTitle>
        {t("chat:orchestration.drawer.presetDeleteTitle")}
      </AlertDialogTitle>
      <AlertDialogDescription>
        {t("chat:orchestration.drawer.presetDeleteDesc", { name })}
      </AlertDialogDescription>
    </AlertDialogHeader>
  );
}

/** 「取消」与「删除」：点「删除」调 deleteActive——点了就关框，没删成的提示由 hook 出。
 *  「删除」是危险动作，照 GraphListView 的删除确认框用破坏性的底色 */
const DELETE_ACTION_CLASS =
  "bg-destructive text-destructive-foreground hover:bg-destructive/90";

function DeletePresetFooter({
  memory,
}: GraphRunPresetSelectProps): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <AlertDialogFooter>
      <AlertDialogCancel>{t("common:cancel")}</AlertDialogCancel>
      <AlertDialogAction
        className={DELETE_ACTION_CLASS}
        onClick={() => void memory.deleteActive()}
      >
        {t("common:delete")}
      </AlertDialogAction>
    </AlertDialogFooter>
  );
}

// ---- 命名表单 ----

/** 名称、提交中、可否提交、提交：名称去首尾空白后交给 savePreset，存上了才关框
 *  （没存上的提示由 hook 出，对话框留着） */
function usePresetNameForm(memory: RunInputMemory) {
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const trimmed = name.trim();
  const canSubmit = !submitting && trimmed !== "";
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (canSubmit) {
      void submitPresetName(trimmed, memory, setSubmitting);
    }
  };
  return { name, setName, submitting, canSubmit, submit };
}

async function submitPresetName(
  name: string,
  memory: RunInputMemory,
  setSubmitting: Dispatch<SetStateAction<boolean>>,
): Promise<void> {
  setSubmitting(true);
  try {
    if (await memory.savePreset(name)) {
      memory.closeDialog();
    }
  } finally {
    setSubmitting(false);
  }
}

/** 名称 state 放在这里：随对话框内容挂载 / 卸载，每次打开是空的 */
function PresetNameForm({ memory }: GraphRunPresetSelectProps): JSX.Element {
  const form = usePresetNameForm(memory);
  const inputId = useId();
  return (
    <form className="flex flex-col gap-4" onSubmit={form.submit}>
      <PresetNameInput id={inputId} value={form.name} onChange={form.setName} />
      <PresetNameButtons
        submitting={form.submitting}
        canSubmit={form.canSubmit}
        onCancel={memory.closeDialog}
      />
    </form>
  );
}

interface PresetNameInputProps {
  id: string;
  value: string;
  onChange: (next: string) => void;
}

/** 名称输入框：标签 + 单行框（长度上限与主进程同值） */
function PresetNameInput({
  id,
  value,
  onChange,
}: PresetNameInputProps): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <div className="space-y-1.5">
      <PresetNameLabel id={id} />
      <Input
        id={id}
        value={value}
        maxLength={PRESET_NAME_LIMIT}
        placeholder={t("chat:orchestration.drawer.presetNamePlaceholder")}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/** 「名称」标签：经 htmlFor 指向输入框（输入框有可访问名） */
function PresetNameLabel({ id }: { id: string }): JSX.Element {
  const { t } = useTranslation(["chat"]);
  return (
    <Label htmlFor={id}>{t("chat:orchestration.drawer.presetNameLabel")}</Label>
  );
}

interface PresetNameButtonsProps {
  submitting: boolean;
  canSubmit: boolean;
  onCancel: () => void;
}

/** 「取消」与「保存」：提交进行中都禁用；名称去空白后为空时「保存」禁用 */
function PresetNameButtons(props: PresetNameButtonsProps): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <DialogFooter>
      <CancelButton disabled={props.submitting} onCancel={props.onCancel} />
      <Button type="submit" disabled={!props.canSubmit}>
        {t("common:save")}
      </Button>
    </DialogFooter>
  );
}

/** 「取消」：次级按钮（悬停效果走规范那一串） */
function CancelButton(props: {
  disabled: boolean;
  onCancel: () => void;
}): JSX.Element {
  const { t } = useTranslation(["common"]);
  return (
    <Button
      type="button"
      variant="outline"
      disabled={props.disabled}
      className={HOVER_CLASS}
      onClick={props.onCancel}
    >
      {t("common:cancel")}
    </Button>
  );
}
