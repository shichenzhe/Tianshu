// src-react/domains/ai/uitest/components/case-table/publish-carry-dialog.tsx
/**
 * 登录态用例发布携带对话框（四期四线 T4，spec 2026-11-29 §4；DR 批1 Task 13
 * 从旧 CaseListView 的 CaseRow 原样抽出，逻辑不改）：
 * 「携带登录态到团队 vault」勾选默认开 + 团队名输入缺省本地凭据名
 * （credentialList 按 credentialId 查名）；不勾确认 → 维持拒发 toast
 * （R62 不携带不发）通道零调用；确认 → onPublish 携调用形状收口。
 * 关框后焦点还给打开它的入口（DR 批4 Task 9，裁定 B4-22 / 台账 P3-90）：经
 * hooks/use-return-focus 接 onCloseAutoFocus。两个入口都是菜单项（行菜单与详情页
 * 标题行的「发布到团队」）——入口马上卸载，调用方把「⋯」触发器经 returnFocusTo
 * 传进来（useCaseActions 的 publish 入参 → carryReturnFocusTo）。
 */
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { UitestApi, type UitestCaseRow } from "../../api/uitest.api";
import {
  useReturnFocus,
  type ReturnFocusTarget,
} from "../../hooks/use-return-focus";
import { POPOVER_CLASS } from "../ui-classes";

export interface PublishCarryDialogProps {
  row: UitestCaseRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 关框后焦点还给谁；不给就还给 open 变真的那一拍聚焦的元素（经菜单项打开时
   *  调用方要把触发器传进来——hooks/use-return-focus） */
  returnFocusTo?: ReturnFocusTarget;
  onPublish: (opts: {
    carryCredential: boolean;
    teamCredentialName?: string;
  }) => void;
}

export function PublishCarryDialog({
  row,
  open,
  onOpenChange,
  returnFocusTo,
  onPublish,
}: PublishCarryDialogProps) {
  const { t } = useTranslation(["uitest", "common"]);
  const onCloseAutoFocus = useReturnFocus(open, {
    returnFocusTo: () => returnFocusTo,
  });
  const [carry, setCarry] = useState(true);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  // 本地凭据名解析（团队名缺省源）：凭据列表面板面通道，对话框打开才查
  const credsQuery = useQuery({
    queryKey: ["uitest", "credentials"],
    queryFn: () => UitestApi.credentialList(),
    enabled: open,
  });

  // 打开重置（勾选每次默认开）；缺省名在凭据列表到手且用户未改过时回填
  useEffect(() => {
    if (open) {
      setCarry(true);
      setName("");
      setNameTouched(false);
    }
  }, [open]);
  useEffect(() => {
    if (open && !nameTouched && credsQuery.data) {
      const cred = credsQuery.data.find((c) => c.id === row.credentialId);
      setName(cred?.name ?? "");
    }
  }, [open, nameTouched, credsQuery.data, row.credentialId]);

  function handleConfirm() {
    if (!carry) {
      // R62 维持：不携带登录态的登录态用例不发（通道零调用）
      toast.error(t("uitest:list.publishBlockedCredential"));
      return;
    }
    onPublish({
      carryCredential: true,
      ...(name.trim().length > 0 ? { teamCredentialName: name.trim() } : {}),
    });
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={`max-w-md ${POPOVER_CLASS}`}
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle>{t("uitest:list.publishDialogTitle")}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">
          <label className="flex items-center gap-2 text-sm text-foreground">
            <Checkbox
              checked={carry}
              data-testid="publish-carry-checkbox"
              onCheckedChange={(v) => setCarry(v === true)}
            />
            {t("uitest:list.publishCarryLabel")}
          </label>
          {carry && (
            <div className="space-y-1.5">
              <Label>{t("uitest:list.publishNameLabel")}</Label>
              <Input
                value={name}
                data-testid="publish-team-name-input"
                aria-label={t("uitest:list.publishNameLabel")}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameTouched(true);
                }}
              />
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("common:cancel")}
          </Button>
          <Button onClick={handleConfirm}>
            {t("uitest:list.publishConfirmButton")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
