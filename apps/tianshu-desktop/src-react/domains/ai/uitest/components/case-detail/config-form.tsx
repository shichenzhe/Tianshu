// src-react/domains/ai/uitest/components/case-detail/config-form.tsx
/**
 * 配置标签页的控件（DR 批3 Task 11；规格 DR45、DR73，裁定 B3-12）：RunGroup
 * 运行、BrowserGroup 浏览器、VarsGroup 变量、DatasetsGroup 数据集、
 * NetMocksGroup 网络模拟 + AiGroup AI 判定（批 4，AJ27——模型选项经
 * useQuery 取数，其余五组零取数）。分组标题、HAR 组、两个出口与「配置无法
 * 解析」的说明在 config-tab.tsx（壳）。
 * - 受控：值是 Task 8 的草稿 CaseConfigDraft，所有改动经 onChange(下一份草稿)，
 *   这里不留副本；readOnly（查看态、团队只读行）时控件一律禁用。
 * - 校验项（issues）由页面在保存被拦后带进来，这里只管呈现：出问题的控件
 *   aria-invalid="true" + aria-describedby 指向那条文案（t(issue.messageKey)）。
 *   落在哪个控件看 messageKey（FIELD_OF_ISSUE，键经 lib 的 ConfigIssueKey 绑定）：
 *   变量行至多一条、文案在行下；规则行按控件各标、文案在规则下；数据集的两条
 *   列级校验项没有行 id——重名的列头、有值却没起名的列头各自标、文案在表下；
 *   列名格式不对（终审修复波 C-03）的那条带 "column:<下标>"，按它标列头。
 * - 旁注（C-06）：视口组下、语言 / 时区下一行 text-xs text-muted-foreground 的说明
 *   （与「每步截图」的提示同款），不挂在控件上（不是 aria-describedby）。
 * - 新加的行一律 newRowId()，形态与 lib/case-config 的「空行」判定对齐（变量行
 *   values: [""]；规则行行为 respond、状态码缺省 "200"、其余空）——新加后不填
 *   就保存不拦、也不进 JSON。「再加一个值」把该行置成 isArray: true（写回才落
 *   数组，Task 8 报告 §6）；删到一个值不必改回。
 * - 数据集的格（控制器裁定）：表单里空着的格是 undefined（这一行不带这个变量，
 *   运行时沿用 vars），用户清空也是 undefined——表单从不往格里写 ""；"" 只来自
 *   库内原文，没被用户动过的格原样保留。输入框的受控值兜 ?? ""。
 * - Radix Select 触发器上显示的文字一律显式给（SelectValue 的 children）：Radix
 *   只在选项挂着时才注入，内容没展开过触发器是空的（info-bar.tsx 头注）。
 */
import { Fragment, useId, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import ModelApi, {
  modelDisplayName,
  type ModelRecord,
} from "@/domains/ai/api/model.api";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  newRowId,
  unnamedValueColumns,
  VIEWPORT_PRESETS,
  type CaseConfigDraft,
  type ConfigDatasetDraft,
  type ConfigIssue,
  type ConfigIssueKey,
  type ConfigMockMethod,
  type ConfigNetMockRow,
  type ConfigVarRow,
} from "../../lib/case-config";
import { FormField } from "../case-table/selects";
import { HOVER_CLASS, POPOVER_CLASS } from "../ui-classes";

/** 五个分组共用的入参：整份草稿、只读、回写、校验项与字段 id 的前缀（标签与
 *  控件经 id / htmlFor 关联；页面同时挂多份也不撞） */
export interface ConfigGroupProps {
  value: CaseConfigDraft;
  readOnly: boolean;
  onChange: (next: CaseConfigDraft) => void;
  issues: readonly ConfigIssue[];
  idPrefix: string;
}

const DEFAULT_PRESET = "default";
const CUSTOM_PRESET = "custom";
const RETRY_OPTIONS = ["0", "1", "2"] as const;
/** Radix Select 的 value 不许是空串项：规则的「任意方法」（method 不落键）用它 */
const ANY_METHOD = "any";
const MOCK_METHODS: readonly Exclude<ConfigMockMethod, "">[] = [
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
];
const MOCK_ABORTS: readonly ConfigNetMockRow["abortMode"][] = [
  "connectionrefused",
  "connectionreset",
  "notfound",
  "timeout",
];
const DATASET_COLUMN_DUPLICATE: ConfigIssueKey =
  "uitest:config.issue.datasetColumnDuplicate";
const DATASET_COLUMN_NAME_REQUIRED: ConfigIssueKey =
  "uitest:config.issue.datasetColumnNameRequired";
/** 列名格式不对（终审修复波 C-03）：lib 给的 rowId 是 "column:<下标>"——表单据此
 *  标列头（基准豁免在 lib 那边算过，这里不再按列名重算） */
const COLUMN_NAME_INVALID: ConfigIssueKey = "uitest:config.issue.nameInvalid";
const COLUMN_ID_PREFIX = "column:";

/** 校验项落在哪个控件上（键与 lib/case-config 的校验项同名、经 ConfigIssueKey
 *  绑定——lib 加键这里漏写会过不了类型，终审修复波 C-08）；数据集的两条列级
 *  校验项没有行 id，在 DatasetsGroup 里另算，这里的 "column" 不参与 issueOn */
const FIELD_OF_ISSUE: Readonly<Record<ConfigIssueKey, string>> = {
  "uitest:config.issue.varNameRequired": "name",
  "uitest:config.issue.varNameDuplicate": "name",
  "uitest:config.issue.varValueRequired": "value",
  "uitest:config.issue.nameInvalid": "name",
  "uitest:config.issue.datasetColumnDuplicate": "column",
  "uitest:config.issue.datasetColumnNameRequired": "column",
  "uitest:config.issue.mockUrlRequired": "url",
  "uitest:config.issue.mockStatusRange": "status",
  "uitest:config.issue.mockDelayInvalid": "delay",
  "uitest:config.issue.mockTimesInvalid": "times",
  "uitest:config.issue.viewportInvalid": "viewport",
  "uitest:config.issue.retryInvalid": "retry",
  // 批 4（AI 判定）：两个模型下拉各标各的
  "uitest:config.issue.aiReviewModelInvalid": "aiReviewModel",
  "uitest:config.issue.aiAssertModelInvalid": "aiAssertModel",
};

/** 落在某个控件上的校验项；给了 rowId 就只看那一行 */
function issueOn(
  issues: readonly ConfigIssue[],
  field: string,
  rowId?: string,
): ConfigIssue | undefined {
  return issues.find(
    (issue) =>
      FIELD_OF_ISSUE[issue.messageKey] === field &&
      (rowId === undefined || issue.rowId === rowId),
  );
}

/** aria-invalid 只在出错时落（不出 "false"）；aria-describedby 指向那条文案 */
function invalidAttrs(issue: ConfigIssue | undefined, issueId: string) {
  return issue === undefined
    ? {}
    : { "aria-invalid": true, "aria-describedby": issueId };
}

/** 一条校验文案（读屏经 aria-describedby 念给出问题的控件） */
export function IssueText({
  id,
  children,
}: {
  id: string;
  children: string;
}): JSX.Element {
  return (
    <p id={id} className="text-xs text-destructive">
      {children}
    </p>
  );
}

/** 行 / 列 / 值的「删除」（图标按钮；读屏名字与悬停提示取 config.remove） */
export function RemoveButton({
  onClick,
  disabled,
}: {
  onClick: () => void;
  disabled: boolean;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={`h-7 w-7 shrink-0 ${HOVER_CLASS}`}
      aria-label={t("uitest:config.remove")}
      title={t("uitest:config.remove")}
      disabled={disabled}
      onClick={onClick}
    >
      <X className="h-4 w-4" />
    </Button>
  );
}

/** 开关 + 右侧的标签与提示（「每步截图」「录制网络到 HAR」） */
export function SwitchField({
  id,
  label,
  hint,
  checked,
  disabled,
  onCheckedChange,
}: {
  id: string;
  label: string;
  /** 开关旁的提示（DR73 / DR45） */
  hint?: string;
  checked: boolean;
  disabled: boolean;
  onCheckedChange: (checked: boolean) => void;
}): JSX.Element {
  return (
    <div className="flex items-start gap-2">
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        className="mt-0.5"
        onCheckedChange={onCheckedChange}
      />
      <div className="space-y-0.5">
        <Label htmlFor={id}>{label}</Label>
        {hint !== undefined && (
          <p className="text-xs text-muted-foreground">{hint}</p>
        )}
      </div>
    </div>
  );
}

// —— 运行 ——

function retryLabel(t: TFunction, count: string): string {
  return count === "0"
    ? t("uitest:config.retryNone")
    : t("uitest:config.retryTimes", { count });
}

export function RunGroup({
  value,
  readOnly,
  onChange,
  issues,
  idPrefix,
}: ConfigGroupProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const retryIssue = issueOn(issues, "retry");
  const retryIssueId = `${idPrefix}-retry-issue`;
  return (
    <div className="space-y-4">
      <SwitchField
        id={`${idPrefix}-stop-on-failure`}
        label={t("uitest:config.stopOnFailure")}
        checked={value.stopOnFailure}
        disabled={readOnly}
        onCheckedChange={(stopOnFailure) =>
          onChange({ ...value, stopOnFailure })
        }
      />
      <FormField id={`${idPrefix}-retry`} label={t("uitest:config.retryCount")}>
        <Select
          // 空串按 "0"（lib 同一口径）
          value={value.retryCount === "" ? "0" : value.retryCount}
          disabled={readOnly}
          onValueChange={(retryCount) => onChange({ ...value, retryCount })}
        >
          <SelectTrigger
            id={`${idPrefix}-retry`}
            className="w-40"
            {...invalidAttrs(retryIssue, retryIssueId)}
          >
            <SelectValue>{retryLabel(t, value.retryCount)}</SelectValue>
          </SelectTrigger>
          <SelectContent className={POPOVER_CLASS}>
            {RETRY_OPTIONS.map((count) => (
              <SelectItem key={count} value={count}>
                {retryLabel(t, count)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {retryIssue !== undefined && (
          <IssueText id={retryIssueId}>{t(retryIssue.messageKey)}</IssueText>
        )}
      </FormField>
      <SwitchField
        id={`${idPrefix}-step-screenshots`}
        label={t("uitest:config.stepScreenshots")}
        hint={t("uitest:config.stepScreenshotsHint")}
        checked={value.stepScreenshots}
        disabled={readOnly}
        onCheckedChange={(stepScreenshots) =>
          onChange({ ...value, stepScreenshots })
        }
      />
    </div>
  );
}

// —— 浏览器 ——

function presetLabel(preset: { width: number; height: number }): string {
  return `${preset.width} × ${preset.height}`;
}

function viewportLabel(t: TFunction, preset: string): string {
  if (preset === DEFAULT_PRESET) return t("uitest:config.viewportDefault");
  if (preset === CUSTOM_PRESET) return t("uitest:config.viewportCustom");
  const size = VIEWPORT_PRESETS.find((item) => item.key === preset);
  return size === undefined ? preset : presetLabel(size);
}

/** 视口下拉换了选项：缺省与预设带上各自的尺寸（之后切到「自定义」时输入框
 *  里有现成的值），「自定义」沿用当前宽高 */
function viewportChoice(value: CaseConfigDraft, key: string): CaseConfigDraft {
  if (key === CUSTOM_PRESET) return { ...value, viewportPreset: key };
  // "default" 的运行时尺寸（1280 × 720）与预设表第一项等值
  const size =
    VIEWPORT_PRESETS.find((item) => item.key === key) ?? VIEWPORT_PRESETS[0];
  return {
    ...value,
    viewportPreset: key,
    viewportWidth: String(size.width),
    viewportHeight: String(size.height),
  };
}

export function BrowserGroup({
  value,
  readOnly,
  onChange,
  issues,
  idPrefix,
}: ConfigGroupProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const viewportIssue = issueOn(issues, "viewport");
  const viewportIssueId = `${idPrefix}-viewport-issue`;
  return (
    <div className="space-y-3">
      <FormField
        id={`${idPrefix}-viewport`}
        label={t("uitest:config.viewport")}
      >
        <Select
          value={value.viewportPreset}
          disabled={readOnly}
          onValueChange={(key) => onChange(viewportChoice(value, key))}
        >
          <SelectTrigger id={`${idPrefix}-viewport`} className="w-full sm:w-64">
            <SelectValue>{viewportLabel(t, value.viewportPreset)}</SelectValue>
          </SelectTrigger>
          <SelectContent className={POPOVER_CLASS}>
            <SelectItem value={DEFAULT_PRESET}>
              {t("uitest:config.viewportDefault")}
            </SelectItem>
            {VIEWPORT_PRESETS.map((preset) => (
              <SelectItem key={preset.key} value={preset.key}>
                {presetLabel(preset)}
              </SelectItem>
            ))}
            <SelectItem value={CUSTOM_PRESET}>
              {t("uitest:config.viewportCustom")}
            </SelectItem>
          </SelectContent>
        </Select>
      </FormField>
      {value.viewportPreset === CUSTOM_PRESET && (
        <div
          data-testid="config-viewport-custom"
          className="grid gap-3 sm:grid-cols-2"
        >
          <FormField
            id={`${idPrefix}-viewport-width`}
            label={t("uitest:config.width")}
          >
            <Input
              id={`${idPrefix}-viewport-width`}
              value={value.viewportWidth}
              disabled={readOnly}
              {...invalidAttrs(viewportIssue, viewportIssueId)}
              onChange={(event) =>
                onChange({ ...value, viewportWidth: event.target.value })
              }
            />
          </FormField>
          <FormField
            id={`${idPrefix}-viewport-height`}
            label={t("uitest:config.height")}
          >
            <Input
              id={`${idPrefix}-viewport-height`}
              value={value.viewportHeight}
              disabled={readOnly}
              {...invalidAttrs(viewportIssue, viewportIssueId)}
              onChange={(event) =>
                onChange({ ...value, viewportHeight: event.target.value })
              }
            />
          </FormField>
          {viewportIssue !== undefined && (
            <div className="sm:col-span-2">
              <IssueText id={viewportIssueId}>
                {t(viewportIssue.messageKey)}
              </IssueText>
            </div>
          )}
        </div>
      )}
      {/* 旁注（终审修复波 C-06）：基线文件名带视口尺寸，改了视口旧基线就对不上 */}
      <p className="text-xs text-muted-foreground">
        {t("uitest:config.viewportHint")}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField id={`${idPrefix}-locale`} label={t("uitest:config.locale")}>
          <Input
            id={`${idPrefix}-locale`}
            value={value.locale}
            disabled={readOnly}
            onChange={(event) =>
              onChange({ ...value, locale: event.target.value })
            }
          />
        </FormField>
        <FormField
          id={`${idPrefix}-timezone`}
          label={t("uitest:config.timezone")}
        >
          <Input
            id={`${idPrefix}-timezone`}
            value={value.timezone}
            disabled={readOnly}
            onChange={(event) =>
              onChange({ ...value, timezone: event.target.value })
            }
          />
        </FormField>
      </div>
      {/* 旁注（C-06）：语言留空回落设置里的「UI 测试浏览器语言」（uitest.locale），
          时区留空用浏览器默认——叫法与设置面板那一项（settings:general.uitestLocale）一致 */}
      <p className="text-xs text-muted-foreground">
        {t("uitest:config.localeHint")}
      </p>
    </div>
  );
}

// —— 变量 ——

/** 表单新加的变量行（lib 的「空行」同款形态） */
function newVarRow(): ConfigVarRow {
  return { id: newRowId(), name: "", values: [""], isArray: false };
}

function updateVar(
  value: CaseConfigDraft,
  rowId: string,
  update: (row: ConfigVarRow) => ConfigVarRow,
): CaseConfigDraft {
  return {
    ...value,
    vars: value.vars.map((row) => (row.id === rowId ? update(row) : row)),
  };
}

interface VarRowHandlers {
  rename: (rowId: string, name: string) => void;
  setValue: (rowId: string, index: number, text: string) => void;
  addValue: (rowId: string) => void;
  removeValue: (rowId: string, index: number) => void;
  remove: (rowId: string) => void;
}

/** 一行：名称框 + 第一个值框，每多一个值多一行输入框带「删除」；出错的控件
 *  标 aria-invalid，文案另起一行垫在行下 */
function VarRow({
  row,
  issue,
  readOnly,
  handlers,
}: {
  row: ConfigVarRow;
  /** 这一行上的校验项（变量行至多一条） */
  issue: ConfigIssue | undefined;
  readOnly: boolean;
  handlers: VarRowHandlers;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  // 文案的 id 用 React 生成的（终审修复波 C-10）：行 id 是 var:<名称>——拿它拼
  // id 会把变量名（空格、中文、符号）带进 aria-describedby 的引用里
  const base = useId();
  const issueId = `config-var-issue-${base}`;
  const faulty =
    issue === undefined ? undefined : FIELD_OF_ISSUE[issue.messageKey];
  return (
    <Fragment key={row.id}>
      <TableRow data-testid="config-var-row">
        <TableCell className="align-top">
          <Input
            aria-label={t("uitest:config.varName")}
            value={row.name}
            disabled={readOnly}
            {...invalidAttrs(faulty === "name" ? issue : undefined, issueId)}
            onChange={(event) => handlers.rename(row.id, event.target.value)}
          />
        </TableCell>
        <TableCell className="min-w-48">
          <div className="space-y-1.5">
            {row.values.map((val, index) => (
              <div key={index} className="flex items-center gap-1.5">
                <Input
                  aria-label={t("uitest:config.varValue")}
                  value={val}
                  disabled={readOnly}
                  {...invalidAttrs(
                    faulty === "value" ? issue : undefined,
                    issueId,
                  )}
                  onChange={(event) =>
                    handlers.setValue(row.id, index, event.target.value)
                  }
                />
                {index > 0 && (
                  <RemoveButton
                    disabled={readOnly}
                    onClick={() => handlers.removeValue(row.id, index)}
                  />
                )}
              </div>
            ))}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={`h-7 px-2 ${HOVER_CLASS}`}
              disabled={readOnly}
              onClick={() => handlers.addValue(row.id)}
            >
              {t("uitest:config.addValue")}
            </Button>
          </div>
        </TableCell>
        <TableCell className="w-10 align-top">
          <RemoveButton
            disabled={readOnly}
            onClick={() => handlers.remove(row.id)}
          />
        </TableCell>
      </TableRow>
      {issue !== undefined && (
        <TableRow
          className="hover:bg-transparent"
          data-testid="config-var-issue"
        >
          <TableCell colSpan={3} className="pt-0">
            <IssueText id={issueId}>{t(issue.messageKey)}</IssueText>
          </TableCell>
        </TableRow>
      )}
    </Fragment>
  );
}

export function VarsGroup({
  value,
  readOnly,
  onChange,
  issues,
}: ConfigGroupProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const handlers: VarRowHandlers = {
    rename: (rowId, name) =>
      onChange(updateVar(value, rowId, (row) => ({ ...row, name }))),
    setValue: (rowId, index, text) =>
      onChange(
        updateVar(value, rowId, (row) => ({
          ...row,
          values: row.values.map((val, i) => (i === index ? text : val)),
        })),
      ),
    // 「再加一个值」置 isArray：写回才落数组（core 只认数组才能 loop over）
    addValue: (rowId) =>
      onChange(
        updateVar(value, rowId, (row) => ({
          ...row,
          values: [...row.values, ""],
          isArray: true,
        })),
      ),
    removeValue: (rowId, index) =>
      onChange(
        updateVar(value, rowId, (row) => ({
          ...row,
          values: row.values.filter((_, i) => i !== index),
        })),
      ),
    remove: (rowId) =>
      onChange({
        ...value,
        vars: value.vars.filter((row) => row.id !== rowId),
      }),
  };
  return (
    <div className="space-y-2">
      <Table data-testid="config-var-table">
        <TableHeader>
          <TableRow>
            <TableHead scope="col" className="w-56">
              {t("uitest:config.varName")}
            </TableHead>
            <TableHead scope="col">{t("uitest:config.varValue")}</TableHead>
            <TableHead scope="col" className="w-10" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {value.vars.map((row) => (
            <VarRow
              key={row.id}
              row={row}
              issue={issues.find((issue) => issue.rowId === row.id)}
              readOnly={readOnly}
              handlers={handlers}
            />
          ))}
        </TableBody>
      </Table>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={HOVER_CLASS}
        disabled={readOnly}
        onClick={() =>
          onChange({ ...value, vars: [...value.vars, newVarRow()] })
        }
      >
        {t("uitest:config.addVar")}
      </Button>
    </div>
  );
}

// —— 数据集 ——

/** 格里的文本 → 草稿的格：空串是「这一行不带这个变量」（undefined） */
function cellValue(text: string): string | undefined {
  return text === "" ? undefined : text;
}

/** 重名的列名（只在校验项 datasetColumnDuplicate 在时用来标列头） */
function duplicatedColumns(columns: readonly string[]): Set<string> {
  const counts = new Map<string, number>();
  for (const name of columns) {
    if (name !== "") counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return new Set(
    [...counts].filter(([, count]) => count > 1).map(([name]) => name),
  );
}

/** 换掉草稿里的数据集部分（其余字段不动） */
function withDatasets(
  value: CaseConfigDraft,
  datasets: ConfigDatasetDraft,
): CaseConfigDraft {
  return { ...value, datasets };
}

/** 新列在最后，已有的行各补一个空格（undefined） */
function addColumn(value: CaseConfigDraft): CaseConfigDraft {
  const { columns, rows } = value.datasets;
  return withDatasets(value, {
    columns: [...columns, ""],
    rows: rows.map((cells) => [...cells, undefined]),
  });
}

function renameColumn(
  value: CaseConfigDraft,
  index: number,
  name: string,
): CaseConfigDraft {
  return withDatasets(value, {
    ...value.datasets,
    columns: value.datasets.columns.map((current, i) =>
      i === index ? name : current,
    ),
  });
}

/** 删列：每行里对应的格一起删 */
function removeColumn(value: CaseConfigDraft, index: number): CaseConfigDraft {
  const { columns, rows } = value.datasets;
  return withDatasets(value, {
    columns: columns.filter((_, i) => i !== index),
    rows: rows.map((cells) => cells.filter((_, i) => i !== index)),
  });
}

/** 新行在最后，每格是 undefined（这一行不带任何变量，运行时沿用 vars） */
function addRow(value: CaseConfigDraft): CaseConfigDraft {
  const { columns, rows } = value.datasets;
  return withDatasets(value, {
    columns,
    rows: [...rows, columns.map(() => undefined)],
  });
}

function removeRow(value: CaseConfigDraft, rowIndex: number): CaseConfigDraft {
  return withDatasets(value, {
    ...value.datasets,
    rows: value.datasets.rows.filter((_, r) => r !== rowIndex),
  });
}

function setCell(
  value: CaseConfigDraft,
  rowIndex: number,
  columnIndex: number,
  text: string,
): CaseConfigDraft {
  const { rows } = value.datasets;
  return withDatasets(value, {
    ...value.datasets,
    rows: rows.map((cells, r) =>
      r === rowIndex
        ? cells.map((cell, c) => (c === columnIndex ? cellValue(text) : cell))
        : cells,
    ),
  });
}

/** 格式不对的列的校验项（终审修复波 C-03）：lib 给的 rowId 是 "column:<下标>"
 *  （基准豁免在 lib 算过）——表单只按它标、不按列名重算 */
function columnFormatIssues(issues: readonly ConfigIssue[]): ConfigIssue[] {
  return issues.filter(
    (issue) =>
      issue.messageKey === COLUMN_NAME_INVALID &&
      issue.rowId?.startsWith(COLUMN_ID_PREFIX),
  );
}

/** 一条格式校验项指的列下标（rowId 是 "column:<下标>"） */
const columnIndexOf = (issue: ConfigIssue): number =>
  Number(issue.rowId!.slice(COLUMN_ID_PREFIX.length));

interface DatasetMarks {
  /** 重名的列头（列名） */
  duplicates: Set<string>;
  /** 格式不对的列头（下标）——formatIssues 的派生 */
  badlyNamed: Set<number>;
  /** 有值却没起名的列头（下标） */
  unnamed: Set<number>;
  /** 格式不对的列的校验项（文案与列头都按它） */
  formatIssues: readonly ConfigIssue[];
}

/** 列级校验项落在哪些列头上。重名 / 没起名两条没有行 id：只在对应的校验项
 *  带来时才标，判据与 lib 的 datasetIssues 同一份（duplicatedColumns /
 *  unnamedValueColumns）；格式不对的那条带 "column:<下标>"——直接取 lib 的校验
 *  项，不重算 */
function datasetMarks(
  issues: readonly ConfigIssue[],
  value: CaseConfigDraft,
): DatasetMarks {
  const has = (key: ConfigIssueKey) =>
    issues.some((issue) => issue.messageKey === key);
  const formatIssues = columnFormatIssues(issues);
  return {
    duplicates: has(DATASET_COLUMN_DUPLICATE)
      ? duplicatedColumns(value.datasets.columns)
      : new Set<string>(),
    badlyNamed: new Set(formatIssues.map(columnIndexOf)),
    unnamed: has(DATASET_COLUMN_NAME_REQUIRED)
      ? new Set(unnamedValueColumns(value.datasets))
      : new Set<number>(),
    formatIssues,
  };
}

export function DatasetsGroup({
  value,
  readOnly,
  onChange,
  issues,
  idPrefix,
}: ConfigGroupProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const { columns, rows } = value.datasets;
  const { duplicates, badlyNamed, unnamed, formatIssues } = datasetMarks(
    issues,
    value,
  );
  const duplicateIssue = issues.find(
    (issue) => issue.messageKey === DATASET_COLUMN_DUPLICATE,
  );
  const nameIssue = issues.find(
    (issue) => issue.messageKey === DATASET_COLUMN_NAME_REQUIRED,
  );
  const duplicateIssueId = `${idPrefix}-dataset-duplicate-issue`;
  const nameIssueId = `${idPrefix}-dataset-name-issue`;
  const formatIssueId = `${idPrefix}-dataset-format-issue`;
  const headerAttrs = (name: string, index: number) => {
    if (duplicates.has(name))
      return invalidAttrs(duplicateIssue, duplicateIssueId);
    if (badlyNamed.has(index))
      return invalidAttrs(formatIssues[0], formatIssueId);
    if (unnamed.has(index)) return invalidAttrs(nameIssue, nameIssueId);
    return {};
  };
  // 没起名的列头与格用序号称呼（占位也是它）；起了名的格按列名叫
  const columnName = (index: number) =>
    t("uitest:config.columnName", { index: index + 1 });
  return (
    <div className="space-y-2">
      <Table data-testid="config-dataset-table">
        <TableHeader>
          <TableRow>
            {columns.map((name, index) => (
              <TableHead key={index} scope="col" className="p-1">
                {/* th 里只放行内内容：包裹用 span（flex 布局不受影响），不放 div */}
                <span className="flex items-center gap-1">
                  <Input
                    aria-label={columnName(index)}
                    placeholder={columnName(index)}
                    value={name}
                    disabled={readOnly}
                    {...headerAttrs(name, index)}
                    onChange={(event) =>
                      onChange(renameColumn(value, index, event.target.value))
                    }
                  />
                  <RemoveButton
                    disabled={readOnly}
                    onClick={() => onChange(removeColumn(value, index))}
                  />
                </span>
              </TableHead>
            ))}
            <TableHead scope="col" className="w-10" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((cells, rowIndex) => (
            <TableRow key={rowIndex} data-testid="config-dataset-row">
              {columns.map((name, columnIndex) => (
                <TableCell key={columnIndex} className="p-1">
                  <Input
                    aria-label={name !== "" ? name : columnName(columnIndex)}
                    value={cells[columnIndex] ?? ""}
                    disabled={readOnly}
                    onChange={(event) =>
                      onChange(
                        setCell(
                          value,
                          rowIndex,
                          columnIndex,
                          event.target.value,
                        ),
                      )
                    }
                  />
                </TableCell>
              ))}
              <TableCell className="w-10 p-1">
                <RemoveButton
                  disabled={readOnly}
                  onClick={() => onChange(removeRow(value, rowIndex))}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={HOVER_CLASS}
          disabled={readOnly}
          onClick={() => onChange(addColumn(value))}
        >
          {t("uitest:config.addColumn")}
        </Button>
        {/* 没有列时行没有格子，先加列 */}
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={HOVER_CLASS}
          disabled={readOnly || columns.length === 0}
          onClick={() => onChange(addRow(value))}
        >
          {t("uitest:config.addRow")}
        </Button>
        {duplicateIssue !== undefined && (
          <IssueText id={duplicateIssueId}>
            {t(duplicateIssue.messageKey)}
          </IssueText>
        )}
        {formatIssues.length > 0 && (
          <IssueText id={formatIssueId}>{t(COLUMN_NAME_INVALID)}</IssueText>
        )}
        {nameIssue !== undefined && (
          <IssueText id={nameIssueId}>{t(nameIssue.messageKey)}</IssueText>
        )}
      </div>
    </div>
  );
}

// —— 网络模拟 ——

/** 表单「添加规则」的新行（lib 的「空行」同款形态：行为 respond、状态码 200） */
function newMockRow(): ConfigNetMockRow {
  return {
    id: newRowId(),
    urlPattern: "",
    method: "",
    mode: "respond",
    status: "200",
    body: "",
    delayMs: "",
    abortMode: "connectionrefused",
    times: "",
    extra: {},
  };
}

/** Radix Select 的字符串 → 方法；不认识的当「任意方法」 */
function toMethod(next: string): ConfigMockMethod {
  return MOCK_METHODS.find((method) => method === next) ?? "";
}

/** Radix Select 的字符串 → 中断方式；不认识的回到缺省 */
function toAbortMode(next: string): ConfigNetMockRow["abortMode"] {
  return MOCK_ABORTS.find((mode) => mode === next) ?? "connectionrefused";
}

function methodLabel(t: TFunction, method: ConfigMockMethod): string {
  return method === "" ? t("uitest:config.mockMethodAny") : method;
}

function modeLabel(t: TFunction, mode: ConfigNetMockRow["mode"]): string {
  return mode === "respond"
    ? t("uitest:config.mockRespond")
    : t("uitest:config.mockAbort");
}

/** 第二行（返回）：状态码、延时、次数、响应体 */
function MockRespondFields({
  row,
  base,
  attrs,
  readOnly,
  set,
}: {
  row: ConfigNetMockRow;
  base: string;
  attrs: (field: string) => ReturnType<typeof invalidAttrs>;
  readOnly: boolean;
  set: (patch: Partial<ConfigNetMockRow>) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="grid gap-3 sm:grid-cols-[7rem_9rem_7rem_minmax(0,1fr)]">
      <FormField id={`${base}-status`} label={t("uitest:config.mockStatus")}>
        <Input
          id={`${base}-status`}
          value={row.status}
          disabled={readOnly}
          {...attrs("status")}
          onChange={(event) => set({ status: event.target.value })}
        />
      </FormField>
      <FormField id={`${base}-delay`} label={t("uitest:config.mockDelay")}>
        <Input
          id={`${base}-delay`}
          value={row.delayMs}
          disabled={readOnly}
          {...attrs("delay")}
          onChange={(event) => set({ delayMs: event.target.value })}
        />
      </FormField>
      <FormField id={`${base}-times`} label={t("uitest:config.mockTimes")}>
        <Input
          id={`${base}-times`}
          value={row.times}
          disabled={readOnly}
          {...attrs("times")}
          onChange={(event) => set({ times: event.target.value })}
        />
      </FormField>
      <FormField id={`${base}-body`} label={t("uitest:config.mockBody")}>
        <Textarea
          id={`${base}-body`}
          className="min-h-9"
          value={row.body}
          disabled={readOnly}
          onChange={(event) => set({ body: event.target.value })}
        />
      </FormField>
    </div>
  );
}

/** 第二行（中断）：中断方式、次数 */
function MockAbortFields({
  row,
  base,
  attrs,
  readOnly,
  set,
}: {
  row: ConfigNetMockRow;
  base: string;
  attrs: (field: string) => ReturnType<typeof invalidAttrs>;
  readOnly: boolean;
  set: (patch: Partial<ConfigNetMockRow>) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="grid gap-3 sm:grid-cols-[12rem_7rem]">
      <FormField id={`${base}-abort`} label={t("uitest:config.mockAbort")}>
        <Select
          value={row.abortMode}
          disabled={readOnly}
          onValueChange={(next) => set({ abortMode: toAbortMode(next) })}
        >
          <SelectTrigger id={`${base}-abort`}>
            <SelectValue>
              {t(`uitest:config.abort.${row.abortMode}`)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent className={POPOVER_CLASS}>
            {MOCK_ABORTS.map((mode) => (
              <SelectItem key={mode} value={mode}>
                {t(`uitest:config.abort.${mode}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FormField>
      <FormField id={`${base}-times`} label={t("uitest:config.mockTimes")}>
        <Input
          id={`${base}-times`}
          value={row.times}
          disabled={readOnly}
          {...attrs("times")}
          onChange={(event) => set({ times: event.target.value })}
        />
      </FormField>
    </div>
  );
}

/** 一条规则：第一行方法 / 地址 / 行为（加「删除」），第二行按行为出状态码、
 *  延时、次数与响应体，或中断方式与次数；校验文案垫在规则下 */
function MockRule({
  row,
  issues,
  readOnly,
  onChange,
  onDelete,
}: {
  row: ConfigNetMockRow;
  issues: readonly ConfigIssue[];
  readOnly: boolean;
  onChange: (next: ConfigNetMockRow) => void;
  onDelete: () => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const base = useId();
  const rowIssues = issues.filter((issue) => issue.rowId === row.id);
  const issueId = (field: string) => `${base}-${field}-issue`;
  const attrs = (field: string) =>
    invalidAttrs(issueOn(rowIssues, field), issueId(field));
  const set = (patch: Partial<ConfigNetMockRow>) =>
    onChange({ ...row, ...patch });
  const secondLine = { row, base, attrs, readOnly, set };
  return (
    <div
      data-testid="config-mock-row"
      className="space-y-3 rounded-md border border-border/50 p-3"
    >
      <div className="grid gap-3 sm:grid-cols-[9rem_minmax(0,1fr)_9rem_auto] sm:items-end">
        <FormField id={`${base}-method`} label={t("uitest:config.mockMethod")}>
          <Select
            value={row.method === "" ? ANY_METHOD : row.method}
            disabled={readOnly}
            onValueChange={(next) => set({ method: toMethod(next) })}
          >
            <SelectTrigger id={`${base}-method`}>
              <SelectValue>{methodLabel(t, row.method)}</SelectValue>
            </SelectTrigger>
            <SelectContent className={POPOVER_CLASS}>
              <SelectItem value={ANY_METHOD}>
                {t("uitest:config.mockMethodAny")}
              </SelectItem>
              {MOCK_METHODS.map((method) => (
                <SelectItem key={method} value={method}>
                  {method}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </FormField>
        <FormField id={`${base}-url`} label={t("uitest:config.mockUrl")}>
          <Input
            id={`${base}-url`}
            placeholder={t("uitest:config.mockUrlPlaceholder")}
            value={row.urlPattern}
            disabled={readOnly}
            {...attrs("url")}
            onChange={(event) => set({ urlPattern: event.target.value })}
          />
        </FormField>
        <FormField id={`${base}-mode`} label={t("uitest:config.mockMode")}>
          <Select
            value={row.mode}
            disabled={readOnly}
            onValueChange={(mode) =>
              set({ mode: mode === "abort" ? "abort" : "respond" })
            }
          >
            <SelectTrigger id={`${base}-mode`}>
              <SelectValue>{modeLabel(t, row.mode)}</SelectValue>
            </SelectTrigger>
            <SelectContent className={POPOVER_CLASS}>
              <SelectItem value="respond">
                {t("uitest:config.mockRespond")}
              </SelectItem>
              <SelectItem value="abort">
                {t("uitest:config.mockAbort")}
              </SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <RemoveButton disabled={readOnly} onClick={onDelete} />
      </div>
      {row.mode === "respond" ? (
        <MockRespondFields {...secondLine} />
      ) : (
        <MockAbortFields {...secondLine} />
      )}
      {rowIssues.map((issue) => (
        <IssueText
          key={issue.messageKey}
          id={issueId(FIELD_OF_ISSUE[issue.messageKey])}
        >
          {t(issue.messageKey)}
        </IssueText>
      ))}
    </div>
  );
}

export function NetMocksGroup({
  value,
  readOnly,
  onChange,
  issues,
}: ConfigGroupProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <div className="space-y-2">
      {value.netMocks.map((row) => (
        <MockRule
          key={row.id}
          row={row}
          issues={issues}
          readOnly={readOnly}
          onChange={(next) =>
            onChange({
              ...value,
              netMocks: value.netMocks.map((item) =>
                item.id === row.id ? next : item,
              ),
            })
          }
          onDelete={() =>
            onChange({
              ...value,
              netMocks: value.netMocks.filter((item) => item.id !== row.id),
            })
          }
        />
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={HOVER_CLASS}
        disabled={readOnly}
        onClick={() =>
          onChange({ ...value, netMocks: [...value.netMocks, newMockRow()] })
        }
      >
        {t("uitest:config.addMock")}
      </Button>
    </div>
  );
}

// —— AI 判定（批 4，AJ1 编辑组 / AJ27）——

/** 模型下拉的「跟随全局默认」项：Radix Select 的 value 不许是空串项
 *  （ANY_METHOD 同款哨兵）；选中它 → 草稿写 null（写回不落键，与库内
 *  没配过等价） */
const AI_MODEL_DEFAULT = "default";

/** 下拉触发器上显示的模型名：modelId null 是「跟随全局默认」；模型表里有
 *  （id 命中）显示显示名（modelDisplayName——name 空白回退 modelId），
 *  没有（模型被删了）显示原 id——选中的值不丢 */
function aiModelLabel(
  models: readonly ModelRecord[],
  modelId: number | null,
  t: TFunction,
): string {
  if (modelId === null) return t("uitest:config.aiModelDefault");
  const model = models.find((item) => item.id === modelId);
  return model === undefined ? String(modelId) : modelDisplayName(model);
}

/** ai 段的两个模型下拉（复核模型 / AI 断言模型）共用：选项 = 跟随全局
 *  默认 + 启用中的模型（禁用的不进——run 侧选不中的模型不该还能在这选）；
 *  选中项经 onPick 上抛（字符串 value——null 的归一在调用方） */
function AiModelSelect({
  id,
  label,
  modelId,
  models,
  disabled,
  issue,
  issueId,
  onPick,
}: {
  id: string;
  label: string;
  modelId: number | null;
  models: readonly ModelRecord[];
  disabled: boolean;
  issue: ConfigIssue | undefined;
  issueId: string;
  onPick: (next: string) => void;
}): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  return (
    <FormField id={id} label={label}>
      <Select
        value={modelId === null ? AI_MODEL_DEFAULT : String(modelId)}
        disabled={disabled}
        onValueChange={onPick}
      >
        <SelectTrigger
          id={id}
          className="w-40"
          {...invalidAttrs(issue, issueId)}
        >
          <SelectValue>{aiModelLabel(models, modelId, t)}</SelectValue>
        </SelectTrigger>
        <SelectContent className={POPOVER_CLASS}>
          <SelectItem value={AI_MODEL_DEFAULT}>
            {t("uitest:config.aiModelDefault")}
          </SelectItem>
          {models.map((model) => (
            <SelectItem key={model.id} value={String(model.id)}>
              {modelDisplayName(model)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {issue !== undefined && (
        <IssueText id={issueId}>{t(issue.messageKey)}</IssueText>
      )}
    </FormField>
  );
}

/** AI 判定组（第七组）：AI 视觉复核开关（reviewEnabled——批 2 的复核
 *  走它开 / 关）+ 复核模型 / AI 断言模型两个下拉（modelId null = 跟随
 *  全局默认——断言模型给 ai 断言步、复核模型给视觉复核，都是 model 表
 *  行 id）。模型选项走 useQuery（ModelApi.listAll）——取数失败 / 未到
 *  不阻塞表单（默认项照常可选，当前值照常显示） */
export function AiGroup({
  value,
  readOnly,
  onChange,
  issues,
  idPrefix,
}: ConfigGroupProps): JSX.Element {
  const { t } = useTranslation(["uitest"]);
  const { data: models = [] } = useQuery({
    queryKey: ["uitest", "models"],
    queryFn: () => ModelApi.listAll(),
  });
  const enabled = models.filter((model) => model.enabled);
  const reviewIssue = issueOn(issues, "aiReviewModel");
  const reviewIssueId = `${idPrefix}-ai-review-model-issue`;
  const assertIssue = issueOn(issues, "aiAssertModel");
  const assertIssueId = `${idPrefix}-ai-assert-model-issue`;
  return (
    <div className="space-y-4">
      <SwitchField
        id={`${idPrefix}-ai-review`}
        label={t("uitest:config.aiReviewSwitch")}
        checked={value.ai.reviewEnabled}
        disabled={readOnly}
        onCheckedChange={(reviewEnabled) =>
          onChange({ ...value, ai: { ...value.ai, reviewEnabled } })
        }
      />
      <AiModelSelect
        id={`${idPrefix}-ai-review-model`}
        label={t("uitest:config.aiReviewModel")}
        modelId={value.ai.reviewModelId}
        models={enabled}
        disabled={readOnly}
        issue={reviewIssue}
        issueId={reviewIssueId}
        onPick={(next) =>
          onChange({
            ...value,
            ai: {
              ...value.ai,
              reviewModelId: next === AI_MODEL_DEFAULT ? null : Number(next),
            },
          })
        }
      />
      <AiModelSelect
        id={`${idPrefix}-ai-assert-model`}
        label={t("uitest:config.aiAssertModel")}
        modelId={value.ai.assertModelId}
        models={enabled}
        disabled={readOnly}
        issue={assertIssue}
        issueId={assertIssueId}
        onPick={(next) =>
          onChange({
            ...value,
            ai: {
              ...value.ai,
              assertModelId: next === AI_MODEL_DEFAULT ? null : Number(next),
            },
          })
        }
      />
    </div>
  );
}
