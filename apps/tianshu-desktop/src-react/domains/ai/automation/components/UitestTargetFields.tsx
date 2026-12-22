// src-react/domains/ai/automation/components/UitestTargetFields.tsx
/**
 * uitest 任务目标表单区（uitest 二期 spec §5）：用例多选（当前空间
 * testCase 列表 + tag 筛选辅助，勾选序固化为 caseIds 快照草稿）+
 * failFast / observe 开关。创建弹窗与任务详情页共用（useTaskForm 双
 * 消费面）。用例列表按任务工作空间拉取（testCase 归属空间，与用例库
 * 同源同键）；空态给用例库入口。accessMode/fullAccess 对该 kind 无意义
 * （spec §6 零 LLM 零工具）不在此渲染——调用方隐藏权限控件。
 */
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { FlaskConical } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import {
  UitestApi,
  type UitestCaseRow,
} from "@/domains/ai/uitest/api/uitest.api";
import { parseCaseTags } from "@/domains/ai/uitest/lib/display";
import type { UitestTarget } from "../api/automation.api";

export interface UitestTargetFieldsProps {
  /** 用例归属空间（testCase 列表按空间拉取；null=空间未选不拉取） */
  workspaceId: number | null;
  /** 目标草稿（caseIds 勾选序即快照序） */
  value: UitestTarget;
  onChange: (next: UitestTarget) => void;
}

/** 单用例行：勾选 + 名称 + 标签徽标（选中态由草稿 caseIds 决定）。
 * 停用行（enabled=false）降样 + 停用徽标提示恒 skipped（Minor 3），不禁选
 * ——聚合面可追溯「已跳过」，保持勾选灵活 */
function CasePickRow({
  row,
  checked,
  onToggle,
}: {
  row: UitestCaseRow;
  checked: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation(["chat"]);
  const tags = parseCaseTags(row.tagsJson);
  return (
    <label
      className={`flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 hover:bg-primary-subtle ${
        row.enabled ? "" : "opacity-60"
      }`}
    >
      <Checkbox
        checked={checked}
        onCheckedChange={onToggle}
        aria-label={row.name}
        onClick={(e) => e.stopPropagation()}
      />
      <span className="min-w-0 flex-1 truncate text-sm text-foreground">
        {row.name}
      </span>
      {tags.map((tag) => (
        <Badge
          key={tag}
          variant="outline"
          className="border-primary/30 px-1.5 py-0 font-medium text-primary"
        >
          {tag}
        </Badge>
      ))}
      {!row.enabled && (
        <Badge
          variant="outline"
          className="border-border/50 px-1.5 py-0 font-medium text-muted-foreground"
        >
          {t("chat:automation.create.uitestCaseDisabled")}
        </Badge>
      )}
    </label>
  );
}

export function UitestTargetFields({
  workspaceId,
  value,
  onChange,
}: UitestTargetFieldsProps) {
  const { t } = useTranslation(["chat"]);
  const navigate = useNavigate();
  // tag 筛选辅助（单选 pill，再点取消）：空=不过滤；空间切换即重置
  // （筛选态属空间维度，避免对换轨后列表失效残留——Review Important 1 连带）
  const [tagFilter, setTagFilter] = useState<string | null>(null);
  useEffect(() => {
    setTagFilter(null);
  }, [workspaceId]);
  const {
    data: cases = [],
    isError,
    error,
  } = useQuery({
    queryKey: ["uitest", "cases", workspaceId],
    queryFn: () => UitestApi.caseList(workspaceId!),
    enabled: workspaceId !== null,
  });
  // 全量去重标签（出现序）；过滤后仅显示含该标签的用例行
  const allTags = useMemo(
    () => [...new Set(cases.flatMap((row) => parseCaseTags(row.tagsJson)))],
    [cases],
  );
  const visibleCases = tagFilter
    ? cases.filter((row) => parseCaseTags(row.tagsJson).includes(tagFilter))
    : cases;

  /** 勾选切换：追加保勾选序（快照语义），再点移除 */
  function toggleCase(caseId: number) {
    onChange(
      value.caseIds.includes(caseId)
        ? {
            ...value,
            caseIds: value.caseIds.filter((id) => id !== caseId),
          }
        : { ...value, caseIds: [...value.caseIds, caseId] },
    );
  }

  return (
    <div className="space-y-2">
      <Label>{t("chat:automation.create.uitestCases")}</Label>
      {workspaceId === null ? (
        // 未选空间：用例列表按空间拉取，先引导选空间（Minor 2——空态文案
        // 在此语境误导）
        <p className="rounded-lg border border-dashed border-border/50 px-3 py-2 text-sm text-muted-foreground">
          {t("chat:automation.create.uitestPickWorkspace")}
        </p>
      ) : isError ? (
        <p className="text-sm text-destructive">
          {t("chat:automation.create.uitestLoadFailed", {
            message: mapIpcError(error),
          })}
        </p>
      ) : cases.length === 0 ? (
        <div className="flex items-center gap-2 rounded-lg border border-dashed border-border/50 px-3 py-2 text-sm text-muted-foreground">
          <FlaskConical className="h-4 w-4 shrink-0" />
          <span>{t("chat:automation.create.uitestCaseEmpty")}</span>
          <Button
            variant="link"
            size="sm"
            className="h-7 px-2"
            onClick={() => navigate("/module/ai/uitest/cases")}
          >
            {t("chat:automation.create.uitestGoCreate")}
          </Button>
        </div>
      ) : (
        <>
          {allTags.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {allTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={tagFilter === tag}
                  className={`rounded-full border px-2 py-0.5 text-xs transition-colors ${
                    tagFilter === tag
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border/50 text-muted-foreground hover:border-primary/30 hover:text-primary"
                  }`}
                  onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
                >
                  {tag}
                </button>
              ))}
            </div>
          )}
          <div className="max-h-48 space-y-0.5 overflow-y-auto rounded-lg border border-border/50 p-1.5">
            {visibleCases.map((row) => (
              <CasePickRow
                key={row.id}
                row={row}
                checked={value.caseIds.includes(row.id)}
                onToggle={() => toggleCase(row.id)}
              />
            ))}
          </div>
        </>
      )}

      {/* failFast（Review Focus 2 语义）：首失败后批内剩余用例跳过不执行 */}
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <Label>{t("chat:automation.create.uitestFailFast")}</Label>
          <p className="text-xs text-muted-foreground">
            {t("chat:automation.create.uitestFailFastHint")}
          </p>
        </div>
        <Switch
          checked={value.failFast}
          onCheckedChange={(next) => onChange({ ...value, failFast: next })}
          aria-label={t("chat:automation.create.uitestFailFast")}
        />
      </div>
      {/* observe（R18 缺省关省流）：执行时推 runId 维度实时观察帧 */}
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-0.5">
          <Label>{t("chat:automation.create.uitestObserve")}</Label>
          <p className="text-xs text-muted-foreground">
            {t("chat:automation.create.uitestObserveHint")}
          </p>
        </div>
        <Switch
          checked={value.observe}
          onCheckedChange={(next) => onChange({ ...value, observe: next })}
          aria-label={t("chat:automation.create.uitestObserve")}
        />
      </div>
    </div>
  );
}
