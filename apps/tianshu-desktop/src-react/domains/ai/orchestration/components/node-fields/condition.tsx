/** ConditionNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
 * 内容逐字迁移零行为变化；共享小部件见同目录 shared.tsx */
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ConditionBranch, type ConditionNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import {
  CONDITION_NEED_VALUE,
  CONDITION_OPERATORS,
  Field,
  condOpKey,
} from "./shared";

export function ConditionNodeFields({
  node,
  onPatch,
}: {
  node: ConditionNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);

  function patchBranch(index: number, next: ConditionBranch) {
    onPatch({
      branches: node.branches.map((b, i) => (i === index ? next : b)),
    });
  }

  return (
    <>
      <Field
        label={t("chat:orchestration.editor.condBranches")}
        hint={t("chat:orchestration.editor.condHint")}
        className="col-span-full"
      >
        <div className="flex flex-col gap-2">
          {node.branches.map((branch, branchIndex) => (
            <div
              key={branchIndex}
              className="flex flex-col gap-1.5 rounded-lg border border-border/50 p-2"
            >
              <div className="flex items-center gap-1">
                {/* 同一字段里并排多个控件：显式名字让各框各念各的（Field 的
                    aria-labelledby 会盖掉占位符）。这几框的占位符是模板示例、
                    没有自己的键，借语义最近的既有键——分支名借分支选项的
                    「分支标签」，条件行照 iterate 终止条件的「条件来源」
                    「比较值」 */}
                <Input
                  className="h-7 flex-1 text-xs"
                  aria-label={t("chat:orchestration.editor.branchPlaceholder")}
                  value={branch.name}
                  onChange={(e) =>
                    patchBranch(branchIndex, {
                      ...branch,
                      name: e.target.value,
                    })
                  }
                />
                <button
                  type="button"
                  aria-label={t("chat:orchestration.editor.condRemoveBranch")}
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={() =>
                    onPatch({
                      branches: node.branches.filter(
                        (_, i) => i !== branchIndex,
                      ),
                    })
                  }
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              {branch.conditions.map((cond, condIndex) => (
                <div key={condIndex} className="flex items-center gap-1">
                  <Input
                    className="h-7 flex-[2] font-mono text-xs"
                    aria-label={t(
                      "chat:orchestration.editor.iterateBreakSource",
                    )}
                    placeholder="{{nodes.x.output}}"
                    value={cond.source}
                    onChange={(e) =>
                      patchBranch(branchIndex, {
                        ...branch,
                        conditions: branch.conditions.map((c, i) =>
                          i === condIndex
                            ? { ...c, source: e.target.value }
                            : c,
                        ),
                      })
                    }
                  />
                  <Select
                    value={cond.operator}
                    onValueChange={(value) =>
                      patchBranch(branchIndex, {
                        ...branch,
                        conditions: branch.conditions.map((c, i) =>
                          i === condIndex
                            ? {
                                ...c,
                                operator:
                                  value as ConditionBranch["conditions"][number]["operator"],
                              }
                            : c,
                        ),
                      })
                    }
                  >
                    <SelectTrigger
                      className="h-7 w-[110px] shrink-0 text-xs"
                      // 原先靠自身文字（选中的运算符）当名字，接上字段的
                      // aria-labelledby 后念成「分支」——专用键
                      aria-label={t("chat:orchestration.editor.condOperator")}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-lg border border-border/50 shadow-lg">
                      {CONDITION_OPERATORS.map((op) => (
                        <SelectItem key={op} value={op} className="text-xs">
                          {t(condOpKey(op))}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {CONDITION_NEED_VALUE.has(cond.operator) ? (
                    <Input
                      className="h-7 flex-[2] font-mono text-xs"
                      aria-label={t(
                        "chat:orchestration.editor.iterateBreakValue",
                      )}
                      placeholder="{{input.threshold}}"
                      value={cond.value ?? ""}
                      onChange={(e) =>
                        patchBranch(branchIndex, {
                          ...branch,
                          conditions: branch.conditions.map((c, i) =>
                            i === condIndex
                              ? {
                                  ...c,
                                  value:
                                    e.target.value === ""
                                      ? undefined
                                      : e.target.value,
                                }
                              : c,
                          ),
                        })
                      }
                    />
                  ) : null}
                  <button
                    type="button"
                    aria-label={t("chat:orchestration.editor.condRemoveCond")}
                    className="shrink-0 text-muted-foreground hover:text-destructive"
                    onClick={() =>
                      patchBranch(branchIndex, {
                        ...branch,
                        conditions: branch.conditions.filter(
                          (_, i) => i !== condIndex,
                        ),
                      })
                    }
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
              <Button
                variant="outline"
                size="sm"
                className="h-6 w-fit gap-1 px-2 text-xs hover:border-primary/30 hover:bg-primary-subtle hover:text-primary"
                onClick={() =>
                  patchBranch(branchIndex, {
                    ...branch,
                    conditions: [
                      ...branch.conditions,
                      { source: "", operator: "notEmpty", value: undefined },
                    ],
                  })
                }
              >
                {t("chat:orchestration.editor.condAddCond")}
              </Button>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="h-7 w-fit gap-1 px-2 text-xs hover:border-primary/30 hover:bg-primary-subtle hover:text-primary"
            onClick={() =>
              onPatch({
                branches: [
                  ...node.branches,
                  { name: `分支${node.branches.length + 1}`, conditions: [] },
                ],
              })
            }
          >
            {t("chat:orchestration.editor.condAddBranch")}
          </Button>
        </div>
      </Field>
      <Field
        label={t("chat:orchestration.editor.condFallback")}
        hint={t("chat:orchestration.editor.condFallbackHint")}
        className="col-span-full"
      >
        <Input
          className="h-8 text-xs"
          placeholder="其他"
          value={node.fallback ?? ""}
          onChange={(e) =>
            onPatch({
              fallback: e.target.value === "" ? undefined : e.target.value,
            })
          }
        />
      </Field>
    </>
  );
}

/** 文件写入节点字段区：路径 + 追加/覆盖 + 内容（{{}} 占位） */
