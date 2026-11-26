// src-react/domains/ai/uitest/components/CreateCaseDialog.tsx
/**
 * 新建用例弹窗（T11，CreateTaskDialog 先例风格）：name + baseUrl +
 * stepsJson JSON 文本框。stepsJson 前端经 @tianshu/core parseSteps 即时
 * 校验——失败显示带原因文案且不放行（后端 caseCreate 只收 name/baseUrl/
 * stepsJson 等用例字段，不掺步骤之外杂字段）；通过后原样文本落库
 * （保留用户排版，parseSteps 往返零改写）。
 */
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { parseSteps } from "@tianshu/core";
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
import { Textarea } from "@/components/ui/textarea";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { UitestApi } from "../api/uitest.api";

export interface CreateCaseDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 落库归属空间（列表页解析的当前工作空间） */
  workspaceId: number;
}

export function CreateCaseDialog({
  open,
  onOpenChange,
  workspaceId,
}: CreateCaseDialogProps) {
  const { t } = useTranslation(["uitest", "common"]);
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [stepsJson, setStepsJson] = useState("");
  const [saving, setSaving] = useState(false);

  /** parseSteps 即时校验：空文本不标错（未填态），填了才校验 */
  function stepsError(text: string): string | null {
    if (text.trim().length === 0) return null;
    try {
      parseSteps(text);
      return null;
    } catch (cause) {
      return cause instanceof Error ? cause.message : String(cause);
    }
  }

  const stepsErr = stepsError(stepsJson);
  const canSubmit =
    !saving &&
    name.trim().length > 0 &&
    stepsJson.trim().length > 0 &&
    stepsErr === null;

  async function handleSubmit() {
    if (!canSubmit) return;
    setSaving(true);
    try {
      await UitestApi.caseCreate({
        workspaceId,
        name: name.trim(),
        ...(baseUrl.trim().length > 0 ? { baseUrl: baseUrl.trim() } : {}),
        stepsJson,
      });
      toast.success(t("uitest:create.created"));
      await queryClient.invalidateQueries({
        queryKey: ["uitest", "cases"],
      });
      onOpenChange(false);
      setName("");
      setBaseUrl("");
      setStepsJson("");
    } catch (e) {
      toast.error(mapIpcError(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto border border-border/50 rounded-lg shadow-lg">
        <DialogHeader>
          <DialogTitle>{t("uitest:create.title")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>{t("uitest:create.name")}</Label>
            <Input
              value={name}
              placeholder={t("uitest:create.namePlaceholder")}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>{t("uitest:create.baseUrl")}</Label>
            <Input
              value={baseUrl}
              placeholder={t("uitest:create.baseUrlPlaceholder")}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>{t("uitest:create.steps")}</Label>
            <Textarea
              value={stepsJson}
              placeholder={t("uitest:create.stepsPlaceholder")}
              className="min-h-32 font-mono text-xs"
              onChange={(e) => setStepsJson(e.target.value)}
            />
            {stepsErr !== null && (
              <p className="text-sm text-destructive">
                {t("uitest:create.stepsInvalid", { message: stepsErr })}
              </p>
            )}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common:cancel")}
          </Button>
          <Button disabled={!canSubmit} onClick={() => void handleSubmit()}>
            {t("common:confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
