// 从 SessionTreePanel.tsx 拆出（OM-S2 纯搬家，组件内部代码未改）。
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Archive, ChevronDown, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";

import { type SessionRecord } from "../../api/session.api";

import { ArchivedSessionRow } from "./SessionTreeArchivedSessionRow";

interface ArchivedGroupProps {
  sessions: SessionRecord[];
  selectedSessionId: number | null;
  onSelect: (sessionId: number) => void;
  onUnarchive: (sessionId: number) => void;
}

/** 已归档分组：默认收起（state 本地），grid-rows 折叠动画与空间/项目组同款 */
export function ArchivedGroup({
  sessions,
  selectedSessionId,
  onSelect,
  onUnarchive,
}: ArchivedGroupProps) {
  const { t } = useTranslation(["chat"]);
  const [open, setOpen] = useState(false);
  return (
    <div className="group/archived mt-2 border-t border-border/50 pt-1">
      <button
        type="button"
        className="sidebar-sticky-header flex w-full items-center gap-1 rounded-md px-1 py-1 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-controls="archived-group"
      >
        {open ? (
          <ChevronDown size={14} className="shrink-0" />
        ) : (
          <ChevronRight size={14} className="shrink-0" />
        )}
        <Archive className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">
          {t("chat:sidebar.archivedGroup")} ({sessions.length})
        </span>
      </button>
      <div
        id="archived-group"
        aria-hidden={!open}
        className={cn(
          "ml-2 grid transition-[grid-template-rows] duration-[280ms] ease-[cubic-bezier(0.33,1,0.68,1)]",
          !open && "invisible",
        )}
        style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
      >
        <div className="min-h-0 overflow-hidden">
          {sessions.map((session) => (
            <ArchivedSessionRow
              key={session.id}
              session={session}
              selected={session.id === selectedSessionId}
              onSelect={onSelect}
              onUnarchive={onUnarchive}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

/** 归档行：标题+时间，点击进会话（只读查看），hover 恢复钮（memo+稳定签名） */
