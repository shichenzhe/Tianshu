// 从 SessionTreePanel.tsx 拆出（OM-S2 纯搬家，组件内部代码未改）。
import { memo } from "react";
import { useTranslation } from "react-i18next";

import { formatDistanceToNow } from "date-fns";

import { Archive, ArchiveRestore } from "lucide-react";

import { getDateFnsLocale } from "@/i18n";
import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { type SessionRecord } from "../../api/session.api";

export const ArchivedSessionRow = memo(function ArchivedSessionRow({
  session,
  selected,
  onSelect,
  onUnarchive,
}: {
  session: SessionRecord;
  selected: boolean;
  onSelect: (sessionId: number) => void;
  onUnarchive: (sessionId: number) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const locale = getDateFnsLocale();
  const timeText = formatDistanceToNow(
    new Date(session.lastMessageAt ?? session.updatedAt),
    { addSuffix: true, locale },
  );
  return (
    <div
      className={cn(
        "group/archived-row relative mb-0.5 rounded-md",
        selected
          ? "bg-primary-subtle text-primary"
          : "hover:bg-primary-subtle/60",
      )}
    >
      <button
        type="button"
        className="block w-full py-1.5 pl-2 pr-20 text-left"
        onClick={() => onSelect(session.id)}
      >
        <span className="flex items-center gap-1">
          <Archive className="h-3 w-3 shrink-0 text-muted-foreground" />
          <span className="truncate text-sm" title={session.title}>
            {session.title}
          </span>
        </span>
        <span className="block text-xs text-muted-foreground">{timeText}</span>
      </button>
      <div className="absolute right-1 top-1.5 flex items-center opacity-0 transition-opacity group-hover/archived-row:opacity-100 focus-within:opacity-100">
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-6 w-6 p-0 text-muted-foreground hover:text-primary"
                onClick={() => onUnarchive(session.id)}
                aria-label={t("chat:task.restore")}
              >
                <ArchiveRestore className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">{t("chat:task.restore")}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </div>
  );
});
