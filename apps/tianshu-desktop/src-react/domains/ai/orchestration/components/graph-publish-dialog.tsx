// src-react/domains/ai/orchestration/components/graph-publish-dialog.tsx
/**
 * 发布确认对话框（工作流团队共享批 Task 7，设计 §6.6；裁定 P-10 / P-37）：发布闸列出的
 * 内嵌密钥字段，按图分组、每项一个默认不勾的复选框；有一项没勾「确认并发布」就禁用并出
 * 「以下密钥未确认——确认携带或先移除」；全部勾选才放行（确认 = 全部携带，没有「只带
 * 一部分」）。规则文案按 hit.rule 走 i18n（未知 rule 原样显示）。
 * 清单、勾选状态与放行逻辑自终审修复波起收在 graph-secret-confirm-dialog（同步闸的密钥
 * 确认共用，裁定 P-61）；这里只给它发布这一套文案（标题 / 勾选说明 / 「确认并发布」）。
 * 对话框受控、没有触发器：关框后还焦点由共用组件经 returnFocusTo 处理。
 */
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import type { ReturnFocusTarget } from "@/domains/ai/uitest/hooks/use-return-focus";
import type { GraphTeamSecretHit } from "../api/graph-team-library.api";
import GraphSecretConfirmDialog from "./graph-secret-confirm-dialog";
import { TEAM_KEYS } from "../lib/graph-team-messages";

export interface GraphPublishDialogProps {
  open: boolean;
  /** 发布闸列出的密钥字段（needSecretConfirm 原样） */
  hits: readonly GraphTeamSecretHit[];
  /** 有一个发布请求在途：确认按钮禁用并转圈 */
  publishing: boolean;
  onOpenChange: (open: boolean) => void;
  /** 「确认并发布」——全部勾选后才会调 */
  onConfirm: () => void;
  /** 关框后焦点还给谁（经菜单项打开的对话框要显式给「⋯」触发器） */
  returnFocusTo?: ReturnFocusTarget;
}

export default function GraphPublishDialog(
  props: GraphPublishDialogProps,
): JSX.Element {
  const { open, hits, publishing, onOpenChange, onConfirm, returnFocusTo } =
    props;
  const { t } = useTranslation(["chat"]);
  return (
    <GraphSecretConfirmDialog
      open={open}
      hits={hits}
      busy={publishing}
      title={t(`${TEAM_KEYS}.publish.title`)}
      explain={t(`${TEAM_KEYS}.publish.explain`)}
      confirmLabel={t(`${TEAM_KEYS}.publish.confirm`)}
      onOpenChange={onOpenChange}
      onConfirm={onConfirm}
      returnFocusTo={returnFocusTo}
    />
  );
}
