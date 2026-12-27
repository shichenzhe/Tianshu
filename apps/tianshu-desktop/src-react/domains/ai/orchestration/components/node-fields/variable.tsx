/** VariableNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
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
import { VariableTransform, type VariableNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import { Field } from "./shared";

export function VariableNodeFields({
  node,
  onPatch,
}: {
  node: VariableNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const OP_TYPES: VariableTransform["type"][] = [
    "trim",
    "upper",
    "lower",
    "replace",
    "slice",
    "default",
    "append",
    "toNumber",
    "now",
    "dateAdd",
    "dateFormat",
  ];

  function patchAssignment(
    index: number,
    part: Partial<VariableNode["assignments"][number]>,
  ) {
    onPatch({
      assignments: node.assignments.map((item, i) =>
        i === index ? { ...item, ...part } : item,
      ),
    });
  }
  function patchOp(
    assignmentIndex: number,
    opIndex: number,
    next: VariableTransform,
  ) {
    patchAssignment(assignmentIndex, {
      ops: node.assignments[assignmentIndex].ops.map((op, i) =>
        i === opIndex ? next : op,
      ),
    });
  }

  return (
    <>
      <Field
        label={t("chat:orchestration.editor.varAssignments")}
        hint={t("chat:orchestration.editor.varAssignmentsHint")}
        className="col-span-full"
      >
        <div className="flex flex-col gap-2">
          {node.assignments.map((assignment, index) => (
            <div key={index} className="rounded-lg border border-border/50 p-2">
              <div className="flex items-center gap-1">
                {/* 同一字段里并排多个控件：显式名字让各框各念各的（Field 的
                    aria-labelledby 会盖掉占位符）。变量名 / 查找 / 替换为复用
                    占位符的键；来源框的占位符是模板示例、没有自己的键，借
                    语义最近的 jsonSource（「来源表达式」） */}
                <Input
                  className="h-7 w-28 shrink-0 font-mono text-xs"
                  aria-label={t("chat:orchestration.editor.varName")}
                  placeholder={t("chat:orchestration.editor.varName")}
                  value={assignment.name}
                  onChange={(e) =>
                    patchAssignment(index, { name: e.target.value })
                  }
                />
                <Input
                  className="h-7 min-w-0 flex-1 font-mono text-xs"
                  aria-label={t("chat:orchestration.editor.jsonSource")}
                  placeholder="{{input.x}}"
                  value={assignment.source}
                  onChange={(e) =>
                    patchAssignment(index, { source: e.target.value })
                  }
                />
                <button
                  type="button"
                  aria-label={t("chat:orchestration.editor.kvRemove")}
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={() =>
                    onPatch({
                      assignments: node.assignments.filter(
                        (_, i) => i !== index,
                      ),
                    })
                  }
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="mt-1.5 flex flex-col gap-1 pl-1">
                {assignment.ops.map((op, opIndex) => (
                  <div key={opIndex} className="flex items-center gap-1">
                    <Select
                      value={op.type}
                      onValueChange={(value) =>
                        patchOp(index, opIndex, {
                          type: value as VariableTransform["type"],
                        } as VariableTransform)
                      }
                    >
                      <SelectTrigger
                        className="h-7 w-[7.5rem] shrink-0 text-xs"
                        // 原先靠自身文字（选中的操作名）当名字，接上字段的
                        // aria-labelledby 后念成「变量赋值」——专用键
                        aria-label={t("chat:orchestration.editor.varOpType")}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="rounded-lg border border-border/50 shadow-lg">
                        {OP_TYPES.map((type) => (
                          <SelectItem
                            key={type}
                            value={type}
                            className="text-xs"
                          >
                            {t(`chat:orchestration.editor.varOp.${type}`)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    {op.type === "replace" && (
                      <>
                        <Input
                          className="h-7 w-24 font-mono text-xs"
                          aria-label={t("chat:orchestration.editor.varOpFind")}
                          placeholder={t("chat:orchestration.editor.varOpFind")}
                          value={op.find}
                          onChange={(e) =>
                            patchOp(index, opIndex, {
                              ...op,
                              find: e.target.value,
                            })
                          }
                        />
                        <Input
                          className="h-7 min-w-0 flex-1 font-mono text-xs"
                          aria-label={t(
                            "chat:orchestration.editor.varOpReplacement",
                          )}
                          placeholder={t(
                            "chat:orchestration.editor.varOpReplacement",
                          )}
                          value={op.replacement}
                          onChange={(e) =>
                            patchOp(index, opIndex, {
                              ...op,
                              replacement: e.target.value,
                            })
                          }
                        />
                      </>
                    )}
                    {op.type === "slice" && (
                      <>
                        <Input
                          className="h-7 w-16 text-xs"
                          type="number"
                          min={0}
                          value={op.start}
                          onChange={(e) =>
                            patchOp(index, opIndex, {
                              ...op,
                              start: Number(e.target.value) || 0,
                            })
                          }
                        />
                        <Input
                          className="h-7 w-16 text-xs"
                          type="number"
                          min={0}
                          placeholder="end"
                          value={op.end ?? ""}
                          onChange={(e) =>
                            patchOp(index, opIndex, {
                              ...op,
                              end:
                                e.target.value === ""
                                  ? undefined
                                  : Number(e.target.value),
                            })
                          }
                        />
                      </>
                    )}
                    {op.type === "dateFormat" && (
                      <Input
                        className="h-7 min-w-0 flex-1 font-mono text-xs"
                        placeholder="yyyy-MM-dd"
                        value={op.format}
                        onChange={(e) =>
                          patchOp(index, opIndex, {
                            ...op,
                            format: e.target.value,
                          })
                        }
                      />
                    )}
                    {op.type === "dateAdd" && (
                      <>
                        <Input
                          className="h-7 w-16 text-xs"
                          type="number"
                          value={op.amount}
                          onChange={(e) =>
                            patchOp(index, opIndex, {
                              ...op,
                              amount: Number(e.target.value) || 0,
                            })
                          }
                        />
                        <Select
                          value={op.unit}
                          onValueChange={(value) =>
                            patchOp(index, opIndex, {
                              ...op,
                              unit: value as typeof op.unit,
                            })
                          }
                        >
                          <SelectTrigger
                            className="h-7 w-[6.5rem] shrink-0 text-xs"
                            // 同操作类型下拉：原先靠自身文字（选中的单位名）当
                            // 名字，接上字段的 aria-labelledby 后念成「变量赋值」
                            aria-label={t(
                              "chat:orchestration.editor.varDateUnitLabel",
                            )}
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
                            {(
                              ["minutes", "hours", "days", "months"] as const
                            ).map((unit) => (
                              <SelectItem
                                key={unit}
                                value={unit}
                                className="text-xs"
                              >
                                {t(
                                  `chat:orchestration.editor.varDateUnit.${unit}`,
                                )}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </>
                    )}
                    {(op.type === "default" || op.type === "append") && (
                      <Input
                        className="h-7 min-w-0 flex-1 text-xs"
                        value={op.type === "default" ? op.value : op.text}
                        onChange={(e) =>
                          patchOp(index, opIndex, {
                            ...op,
                            ...(op.type === "default"
                              ? { value: e.target.value }
                              : { text: e.target.value }),
                          } as VariableTransform)
                        }
                      />
                    )}
                    <button
                      type="button"
                      aria-label={t("chat:orchestration.editor.kvRemove")}
                      className="shrink-0 text-muted-foreground hover:text-destructive"
                      onClick={() =>
                        patchAssignment(index, {
                          ops: assignment.ops.filter((_, i) => i !== opIndex),
                        })
                      }
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-fit gap-1 px-2 text-xs text-muted-foreground hover:text-primary"
                  onClick={() =>
                    patchAssignment(index, {
                      ops: [...assignment.ops, { type: "trim" }],
                    })
                  }
                >
                  {t("chat:orchestration.editor.varOpAdd")}
                </Button>
              </div>
            </div>
          ))}
          <Button
            variant="outline"
            size="sm"
            className="h-7 w-fit gap-1 px-2 text-xs hover:border-primary/30 hover:bg-primary-subtle hover:text-primary"
            onClick={() =>
              onPatch({
                assignments: [
                  ...node.assignments,
                  { name: "", source: "", ops: [] },
                ],
              })
            }
          >
            {t("chat:orchestration.editor.varAdd")}
          </Button>
        </div>
      </Field>
    </>
  );
}

/** 聚合统计字段区：来源 + 操作行（类型下拉 + 数值字段名可选） */
