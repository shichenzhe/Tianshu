/** DatabaseNodeFields——自 GraphNodeEditor.tsx 按 kind 拆出（P1-8 拆分批 2026-12-02），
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
import { useTranslation } from "react-i18next";
import { type DatabaseNode } from "../../api/graph.schema";
import { type GraphNodePatch } from "../../lib/graph-editor-model";
import HighlightTextarea from "../HighlightTextarea";
import { Field, StringListInput, TOOLBAR_BUTTON_CLASS } from "./shared";

export function DatabaseNodeFields({
  node,
  onPatch,
}: {
  node: DatabaseNode;
  onPatch: (patch: GraphNodePatch) => void;
}) {
  const { t } = useTranslation(["chat"]);
  const DEFAULT_PORTS: Record<string, number> = {
    postgres: 5432,
    mysql: 3306,
    oracle: 1521,
    sqlserver: 1433,
  };
  return (
    <>
      <Field label={t("chat:orchestration.editor.dbEngine")}>
        <Select
          value={node.engine}
          onValueChange={(value) => {
            const engine = value as DatabaseNode["engine"];
            onPatch({
              engine,
              ...(DEFAULT_PORTS[engine] ? { port: DEFAULT_PORTS[engine] } : {}),
            });
          }}
        >
          <SelectTrigger className="h-8 w-full text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="rounded-lg border border-border/50 shadow-lg">
            {["sqlite", "postgres", "mysql", "oracle", "sqlserver"].map(
              (engine) => (
                <SelectItem key={engine} value={engine} className="text-xs">
                  {t(`chat:orchestration.editor.dbEngineName.${engine}`)}
                </SelectItem>
              ),
            )}
          </SelectContent>
        </Select>
      </Field>
      {node.engine === "sqlite" ? (
        <Field
          label={t("chat:orchestration.editor.dbSqlitePath")}
          hint={t("chat:orchestration.editor.dbSqliteHint")}
          className="col-span-full"
        >
          <Input
            className="h-8 font-mono text-xs"
            placeholder="data/app.db"
            value={node.sqlitePath}
            onChange={(e) => onPatch({ sqlitePath: e.target.value })}
          />
        </Field>
      ) : (
        <>
          <Field label={t("chat:orchestration.editor.dbHost")}>
            <Input
              className="h-8 font-mono text-xs"
              placeholder="{{input.dbHost}}"
              value={node.host}
              onChange={(e) => onPatch({ host: e.target.value })}
            />
          </Field>
          <Field label={t("chat:orchestration.editor.dbPort")}>
            <Input
              className="h-8"
              type="number"
              min={1}
              max={65535}
              value={node.port}
              onChange={(e) => {
                const value = Number(e.target.value);
                if (Number.isInteger(value) && value >= 1 && value <= 65535) {
                  onPatch({ port: value });
                }
              }}
            />
          </Field>
          <Field label={t("chat:orchestration.editor.dbName")}>
            <Input
              className="h-8 font-mono text-xs"
              value={node.database}
              onChange={(e) => onPatch({ database: e.target.value })}
            />
          </Field>
          <Field label={t("chat:orchestration.editor.dbUser")}>
            <Input
              className="h-8 font-mono text-xs"
              value={node.username}
              onChange={(e) => onPatch({ username: e.target.value })}
            />
          </Field>
          <Field
            label={t("chat:orchestration.editor.dbPassword")}
            className="col-span-full"
          >
            <Input
              className="h-8 font-mono text-xs"
              type="password"
              placeholder="{{input.dbPassword}}"
              value={node.password}
              onChange={(e) => onPatch({ password: e.target.value })}
            />
          </Field>
        </>
      )}
      <Field
        label={t("chat:orchestration.editor.dbSql")}
        hint={t("chat:orchestration.editor.dbSqlHint")}
        className="col-span-full"
      >
        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            className={TOOLBAR_BUTTON_CLASS}
            onClick={() => {
              onPatch({
                sql:
                  node.engine === "sqlite"
                    ? "SELECT * FROM users WHERE id = ?"
                    : node.engine === "postgres"
                      ? "SELECT * FROM users WHERE id = $1"
                      : node.engine === "oracle"
                        ? "SELECT * FROM users WHERE id = :1"
                        : "SELECT * FROM users WHERE id = @param",
              });
            }}
          >
            {t("chat:orchestration.editor.dbSqlExample")}
          </Button>
        </div>
        <HighlightTextarea
          value={node.sql}
          onChange={(next) => onPatch({ sql: next })}
          language="prompt"
          height={96}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.dbParams")}
        hint={t("chat:orchestration.editor.dbParamsHint")}
        className="col-span-full"
      >
        <StringListInput
          values={node.params}
          placeholder="{{input.userId}}"
          allowDuplicates
          onChange={(next) => onPatch({ params: next })}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.dbMaxRows")}
        hint={t("chat:orchestration.editor.dbMaxRowsHint")}
      >
        <Input
          className="h-8"
          type="number"
          min={1}
          max={100000}
          step={100}
          value={node.maxRows}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 1 && value <= 100000) {
              onPatch({ maxRows: value });
            }
          }}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.dbBatchSource")}
        hint={t("chat:orchestration.editor.dbBatchHint")}
        className="col-span-full"
      >
        <HighlightTextarea
          value={node.batchSource}
          onChange={(next) => onPatch({ batchSource: next })}
          language="prompt"
          height={72}
        />
      </Field>
      <Field
        label={t("chat:orchestration.editor.retriesLabel")}
        hint={t("chat:orchestration.editor.dbRetriesHint")}
      >
        <Input
          className="h-8"
          type="number"
          min={0}
          max={5}
          step={1}
          value={node.retries ?? 0}
          onChange={(e) => {
            const value = Number(e.target.value);
            if (Number.isInteger(value) && value >= 0 && value <= 5) {
              onPatch({ retries: value });
            }
          }}
        />
      </Field>
    </>
  );
}

/** Excel 读取节点字段区：文件路径 + sheet 名 */
