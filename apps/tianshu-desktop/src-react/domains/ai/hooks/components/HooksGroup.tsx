/**
 * 设置 → Hook 页（HK 批，spec 2026-12-19 §5.10）：总开关、三处配置入口、解析
 * 错误条、按作用域分组的 Hook 列表（审阅态与操作、内容变化对照）、近期运行表。
 * 批准 / 拒绝是审阅的唯一入口。远程主机态（HK 批 3，裁定 R86）：同一列表与
 * 审阅面走 server:hooks* 直通——无总开关（服务端恒开）、无「打开配置」入口
 * （无头端没有可打开文件的界面）；缺 hooks 能力的旧端提示不支持；成员账号
 * （owner 专属端点 403）整页提示仅 owner 可审阅。
 * 修复轮 1：reload 过期响应守卫（请求序号）、首载完成前不渲染开关、批准 /
 * 拒绝按指纹在途禁用；审阅条目以实际执行的命令 / URL 为主行（裁定 R66）。
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";

import WorkspaceApi, {
  type WorkspaceRecord,
} from "@/domains/ai/api/workspace.api";
import { mapIpcError } from "@/domains/ai/chat/lib/error-message";
import { useHostStore } from "@/domains/ai/host-routing/host.store";
import { SettingsApi } from "@/domains/app-settings/api/settings.api";
import SettingSwitchRow from "@/domains/app-settings/components/SettingSwitchRow";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

import {
  HooksApi,
  isHooksForbidden,
  type HookApproval,
  type HookConfigFile,
  type HookConfigIssue,
  type HookListItem,
  type HookRunRecord,
  type HooksListView,
  type HookScope,
} from "../api/hooks.api";

const HOOKS_ENABLED_KEY = "hooksEnabled";
const SCOPE_ORDER: HookScope[] = ["user", "workspace", "workspaceLocal"];
const HOVER_CLASS =
  "hover:bg-primary-subtle hover:text-primary hover:border-primary/30";
const EMPTY_VIEW: HooksListView = {
  enabled: true,
  files: [],
  hooks: [],
  pendingCount: 0,
};
const RECENT_TABLE_ROWS = 50;
const RUN_COLUMNS = [
  "time",
  "event",
  "source",
  "outcome",
  "duration",
  "detail",
] as const;

export default function HooksGroup() {
  const { t } = useTranslation(["settings", "common"]);
  const remote = useHostStore((s) => s.activeHost.kind === "remote");
  // 远程主机是否上报 hooks 能力（本地恒全集）
  const hooksCapable = useHostStore((s) => s.caps.hooks);
  const [view, setView] = useState<HooksListView>(EMPTY_VIEW);
  const [runs, setRuns] = useState<HookRunRecord[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [workspaceId, setWorkspaceId] = useState<number | null>(null);
  // 首载门（Mi-3）：首个 hooks:list 返回前不渲染开关——否则按 EMPTY_VIEW 的
  // 缺省开渲染，用户先点关会被带着旧值回来的 setView 拨回「开」
  const [loaded, setLoaded] = useState(false);
  // 请求序号（Mi-2）：快速切换工作空间 / 批准在途时先发后到的旧响应不落地
  const reloadSeq = useRef(0);
  // 批准 / 拒绝在途指纹集合（Mi-4）：双击不落两条 hooks.approved 审计行
  const [deciding, setDeciding] = useState<ReadonlySet<string>>(new Set());
  // 远程成员账号访问 owner 专属端点（403）——整页换成 owner-only 提示
  const [forbidden, setForbidden] = useState(false);

  const reload = useCallback(async (id: number | null) => {
    const seq = ++reloadSeq.current;
    const [next, recent] = await Promise.all([
      HooksApi.list(id),
      HooksApi.recentRuns(),
    ]);
    if (seq !== reloadSeq.current) {
      return;
    }
    setView(next);
    setRuns(recent);
  }, []);

  // 工作空间清单：缺省选第一个已绑定目录的（未选时只看用户级配置）；远程
  // 主机为该主机的清单（WorkspaceApi.list 已主机路由化）
  useEffect(() => {
    void WorkspaceApi.list()
      .then((all) => {
        const bound = all.filter((workspace) => workspace.directoryPath);
        setWorkspaces(bound);
        setWorkspaceId((current) => current ?? bound[0]?.id ?? null);
      })
      .catch((e) => toast.error(mapIpcError(e)));
  }, [remote]);

  useEffect(() => {
    if (remote && !hooksCapable) {
      return;
    }
    setForbidden(false);
    void reload(workspaceId)
      .catch((e) => {
        if (isHooksForbidden(e)) {
          setForbidden(true);
          return;
        }
        toast.error(mapIpcError(e));
      })
      .finally(() => setLoaded(true));
  }, [remote, hooksCapable, workspaceId, reload]);

  if (remote && !hooksCapable) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("settings:hooks.remoteUnsupported")}
      </p>
    );
  }

  // 首载完成前整页 loading（StorageGroup 先例）：开关不渲染、空列表不闪
  if (!loaded) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        {t("common:loading")}
      </div>
    );
  }

  if (forbidden) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("settings:hooks.remoteOwnerOnly")}
      </p>
    );
  }

  /** 总开关：乐观更新，失败回滚 */
  const setEnabled = (next: boolean): void => {
    setView((current) => ({ ...current, enabled: next }));
    SettingsApi.set(HOOKS_ENABLED_KEY, String(next)).catch((e) => {
      setView((current) => ({ ...current, enabled: !next }));
      toast.error(mapIpcError(e));
    });
  };

  const decide = async (
    fingerprint: string,
    action: "approve" | "reject",
  ): Promise<void> => {
    if (deciding.has(fingerprint)) {
      return;
    }
    setDeciding((current) => new Set(current).add(fingerprint));
    try {
      const call = action === "approve" ? HooksApi.approve : HooksApi.reject;
      await call(fingerprint, workspaceId);
      await reload(workspaceId);
    } catch (e) {
      toast.error(mapIpcError(e));
    } finally {
      setDeciding((current) => {
        const next = new Set(current);
        next.delete(fingerprint);
        return next;
      });
    }
  };

  const open = async (target: HookScope): Promise<void> => {
    try {
      await HooksApi.openConfig(target, target === "user" ? null : workspaceId);
    } catch (e) {
      toast.error(mapIpcError(e));
    }
  };

  return (
    <div className="space-y-8">
      {!remote && (
        <SettingSwitchRow
          label="settings:hooks.enabled"
          description="settings:hooks.enabledDesc"
          checked={view.enabled}
          onCheckedChange={setEnabled}
        />
      )}
      <ConfigFiles
        files={view.files}
        workspaces={workspaces}
        workspaceId={workspaceId}
        onWorkspace={setWorkspaceId}
        onOpen={(target) => void open(target)}
        canOpen={!remote}
      />
      <HookList
        hooks={view.hooks}
        deciding={deciding}
        onDecide={(fingerprint, action) => void decide(fingerprint, action)}
      />
      <RecentRuns runs={runs} />
    </div>
  );
}

function SectionTitle({ children }: { children: string }) {
  return (
    <h3 className="text-sm font-medium text-muted-foreground">{children}</h3>
  );
}

/** 三处配置入口 + 各文件状态与解析错误条 */
function ConfigFiles(props: {
  files: HookConfigFile[];
  workspaces: WorkspaceRecord[];
  workspaceId: number | null;
  onWorkspace: (id: number | null) => void;
  onOpen: (target: HookScope) => void;
  canOpen: boolean;
}) {
  const { t } = useTranslation(["settings"]);
  return (
    <section className="space-y-3">
      <SectionTitle>{t("settings:hooks.configTitle")}</SectionTitle>
      <div className="space-y-3 rounded-lg border border-border/50 bg-card p-4">
        <p className="text-xs text-muted-foreground">
          {t("settings:hooks.configHint")}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {props.canOpen && (
            <Button
              variant="outline"
              size="sm"
              className={HOVER_CLASS}
              onClick={() => props.onOpen("user")}
            >
              {t("settings:hooks.openUser")}
            </Button>
          )}
          <Select
            value={props.workspaceId === null ? "" : String(props.workspaceId)}
            onValueChange={(value) =>
              props.onWorkspace(value === "" ? null : Number(value))
            }
            disabled={props.workspaces.length === 0}
          >
            <SelectTrigger
              className="w-56"
              aria-label={t("settings:hooks.workspaceLabel")}
            >
              <SelectValue placeholder={t("settings:hooks.noWorkspace")} />
            </SelectTrigger>
            <SelectContent>
              {props.workspaces.map((workspace) => (
                <SelectItem key={workspace.id} value={String(workspace.id)}>
                  {workspace.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {props.canOpen && (
            <>
              <Button
                variant="outline"
                size="sm"
                className={HOVER_CLASS}
                disabled={props.workspaceId === null}
                onClick={() => props.onOpen("workspace")}
              >
                {t("settings:hooks.openWorkspace")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className={HOVER_CLASS}
                disabled={props.workspaceId === null}
                onClick={() => props.onOpen("workspaceLocal")}
              >
                {t("settings:hooks.openWorkspaceLocal")}
              </Button>
            </>
          )}
        </div>
        {props.files.map((file) => (
          <FileState key={file.path} file={file} canOpen={props.canOpen} />
        ))}
      </div>
    </section>
  );
}

/** 解析错误 / 警告条目行（错误条与警告条共用——DRY） */
function IssueLine({ issue }: { issue: HookConfigIssue }) {
  const { t } = useTranslation(["settings"]);
  return (
    <li>
      <span className="font-mono">{issue.path || "<>"}</span>{" "}
      {t(`settings:hooks.errors.${issue.code}`, {
        path: issue.path,
        detail: issue.detail ?? "",
      })}
    </li>
  );
}

function FileState({
  file,
  canOpen,
}: {
  file: HookConfigFile;
  canOpen: boolean;
}) {
  const { t } = useTranslation(["settings"]);
  // 远程态没有「创建」入口：缺席文案不指向按钮
  const stateKey =
    !canOpen && file.state === "missing"
      ? "settings:hooks.fileState.missingRemote"
      : `settings:hooks.fileState.${file.state}`;
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">
        <span className="font-mono break-all">{file.path}</span>
        {" — "}
        {t(stateKey)}
      </p>
      {file.state === "error" && (
        <ul className="space-y-1 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
          {file.errors.map((issue, index) => (
            <IssueLine key={`${issue.path}-${index}`} issue={issue} />
          ))}
        </ul>
      )}
      {file.warnings.length > 0 && (
        <ul className="space-y-1 text-xs text-muted-foreground">
          {file.warnings.map((issue, index) => (
            <IssueLine key={`${issue.path}-${index}`} issue={issue} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** 按作用域分组的 Hook 列表 */
function HookList(props: {
  hooks: HookListItem[];
  deciding: ReadonlySet<string>;
  onDecide: (fingerprint: string, action: "approve" | "reject") => void;
}) {
  const { t } = useTranslation(["settings"]);
  return (
    <section className="space-y-3">
      <SectionTitle>{t("settings:hooks.listTitle")}</SectionTitle>
      {props.hooks.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("settings:hooks.listEmpty")}
        </p>
      ) : (
        SCOPE_ORDER.map((scope) => {
          const group = props.hooks.filter((hook) => hook.scope === scope);
          if (group.length === 0) {
            return null;
          }
          return (
            <div key={scope} className="space-y-2">
              <p className="text-xs font-medium text-muted-foreground">
                {t(`settings:hooks.scope.${scope}`)}
              </p>
              {group.map((hook) => (
                <HookRow
                  key={hook.fingerprint}
                  hook={hook}
                  deciding={props.deciding.has(hook.fingerprint)}
                  onDecide={props.onDecide}
                />
              ))}
            </div>
          );
        })
      )}
    </section>
  );
}

function HookRow(props: {
  hook: HookListItem;
  deciding: boolean;
  onDecide: (fingerprint: string, action: "approve" | "reject") => void;
}) {
  const { t } = useTranslation(["settings"]);
  const { hook } = props;
  const pending = hook.approval === "pending";
  return (
    <div className="space-y-2 rounded-lg border border-border/50 bg-card p-3">
      {/* description 是不可信文本（可能来自克隆来的配置、不进指纹，R24）——
          次要色辅示；主行 = 实际执行的命令 / URL（裁定 R66） */}
      {hook.description && (
        <p className="text-xs text-muted-foreground break-all">
          {hook.description}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm break-all">{hook.target}</span>
        <Badge variant="secondary">{hook.event}</Badge>
        {hook.matcher !== null && (
          <Badge variant="outline">
            {t("settings:hooks.matcher")}: {hook.matcher}
          </Badge>
        )}
        {hook.async && (
          <Badge variant="outline">{t("settings:hooks.asyncBadge")}</Badge>
        )}
        <StatusBadge approval={hook.approval} />
      </div>
      {/* http hook 的请求头逐行展示：用户批准的是「URL + 头」整体（裁定 R31） */}
      {hook.headers !== null &&
        Object.entries(hook.headers).map(([name, value]) => (
          <p
            key={name}
            className="font-mono text-xs text-muted-foreground break-all"
          >
            {`${name}: ${value}`}
          </p>
        ))}
      <p className="text-xs text-muted-foreground">
        {t(`settings:hooks.scope.${hook.scope}`)} · {hook.type} ·{" "}
        {hook.timeoutSec}s ·{" "}
        <span className="font-mono break-all">{hook.cwd}</span>
      </p>
      {pending && hook.previous && (
        <p className="text-xs text-destructive">
          {t("settings:hooks.changed")} — {t("settings:hooks.previous")}:{" "}
          <span className="font-mono break-all">{hook.previous.target}</span>
        </p>
      )}
      {pending && (
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={props.deciding}
            onClick={() => props.onDecide(hook.fingerprint, "approve")}
          >
            {t("settings:hooks.approve")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className={HOVER_CLASS}
            disabled={props.deciding}
            onClick={() => props.onDecide(hook.fingerprint, "reject")}
          >
            {t("settings:hooks.reject")}
          </Button>
        </div>
      )}
    </div>
  );
}

function StatusBadge({ approval }: { approval: HookApproval }) {
  const { t } = useTranslation(["settings"]);
  const variant =
    approval === "pending"
      ? "default"
      : approval === "approved"
        ? "secondary"
        : "outline";
  return (
    <Badge variant={variant}>{t(`settings:hooks.status.${approval}`)}</Badge>
  );
}

/** 近期运行表（最近 50 条，新的在前） */
function RecentRuns({ runs }: { runs: HookRunRecord[] }) {
  const { t } = useTranslation(["settings"]);
  return (
    <section className="space-y-3">
      <SectionTitle>{t("settings:hooks.recentTitle")}</SectionTitle>
      {runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("settings:hooks.recentEmpty")}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              {RUN_COLUMNS.map((column) => (
                <TableHead key={column}>
                  {t(`settings:hooks.col.${column}`)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs
              .slice(-RECENT_TABLE_ROWS)
              .reverse()
              .map((run, index) => (
                <TableRow key={`${run.at}-${index}`}>
                  <TableCell className="whitespace-nowrap text-xs">
                    {new Date(run.at).toLocaleTimeString()}
                  </TableCell>
                  <TableCell className="text-xs">{run.event}</TableCell>
                  <TableCell className="text-xs">
                    {t(`settings:hooks.scope.${run.scope}`)}
                  </TableCell>
                  <TableCell className="text-xs">
                    {t(`settings:hooks.outcome.${run.outcome}`)}
                  </TableCell>
                  <TableCell className="text-xs">{run.durationMs} ms</TableCell>
                  <TableCell
                    className="max-w-md truncate text-xs text-muted-foreground"
                    title={run.summary}
                  >
                    {run.decision ? `${run.decision}: ` : ""}
                    {run.summary}
                  </TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
}
