// src-react/domains/ai/uitest/components/editor/frame-path-editor.tsx
/**
 * 所在框架区块（PA 批 3 Task 7）：FramePath 受控编辑——自外向内，每层一条
 * 定位链指向一个 iframe 元素；空数组 = 主页面（无层时只剩标题、说明与
 * 「添加框架层」按钮，不静默空白）。
 * - 层级增删：添加追加一层空 css hint（emptyHintOf 分母板），满
 *   FRAME_PATH_MAX_DEPTH 层（core schema 单源）不再出按钮；删到最后一层
 *   onChange(undefined)——调用方据此删 frames 键；
 * - 层内定位链复用 LocatorChainEditor（零改动），回写只动该层；不传
 *   onPick——frame 内拾取要录制器的 frame 上下文，属批 5。
 * 受控无内部状态：任何变更即 onChange 新路径（不可变）。
 */
import { useTranslation } from "react-i18next";
import { Plus, Trash2 } from "lucide-react";
import {
  FRAME_PATH_MAX_DEPTH,
  type FramePath,
  type LocatorChain,
} from "@tianshu/core/uitest/schema";
import { Button } from "@/components/ui/button";
import { emptyHintOf, LocatorChainEditor } from "./locator-chain-editor";

export interface FramePathEditorProps {
  frames: FramePath;
  /** 删到最后一层上抛 undefined（调用方据此删 frames 键） */
  onChange: (next: FramePath | undefined) => void;
}

interface FrameLevelRowProps {
  chain: LocatorChain;
  /** 层序（0 基；层号文案取 1 基——第 1 层最外） */
  index: number;
  onChange: (next: LocatorChain) => void;
  onRemove: () => void;
}

/** 单层框架行：层号 + 移除按钮 + 该层定位链（不带拾取——见文件头） */
function FrameLevelRow({
  chain,
  index,
  onChange,
  onRemove,
}: FrameLevelRowProps) {
  const { t } = useTranslation(["uitest"]);
  return (
    <div
      data-testid="frame-level"
      className="space-y-2 rounded-lg border border-border/50 p-2"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground">
          {t("uitest:editor.frameLevel", { index: index + 1 })}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="shrink-0 hover:bg-primary-subtle hover:text-primary"
          aria-label={t("uitest:editor.removeFrameLevel")}
          data-testid="frame-level-remove"
          onClick={onRemove}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
      <LocatorChainEditor chain={chain} onChange={onChange} />
    </div>
  );
}

/** 「添加框架层」按钮（满 FRAME_PATH_MAX_DEPTH 层时调用方不渲染） */
function FrameLevelAddButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation(["uitest"]);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="hover:bg-primary-subtle hover:text-primary hover:border-primary/30"
      data-testid="frame-level-add"
      onClick={onClick}
    >
      <Plus className="h-3.5 w-3.5" />
      {t("uitest:editor.addFrameLevel")}
    </Button>
  );
}

/** 所在框架区块受控编辑器（空路径 = 主页面：标题与说明常驻，层级后随） */
export function FramePathEditor({ frames, onChange }: FramePathEditorProps) {
  const { t } = useTranslation(["uitest"]);
  const updateAt = (index: number, next: LocatorChain) => {
    onChange(frames.map((chain, i) => (i === index ? next : chain)));
  };
  const removeAt = (index: number) => {
    const next = frames.filter((_chain, i) => i !== index);
    onChange(next.length === 0 ? undefined : next);
  };
  return (
    <div
      data-testid="frame-path-editor"
      className="space-y-2 rounded-lg border border-border/50 p-3"
    >
      <p className="text-xs font-medium text-muted-foreground">
        {t("uitest:editor.frameSection")}
      </p>
      <p className="text-xs text-muted-foreground">
        {t("uitest:editor.frameTip")}
      </p>
      {frames.map((chain, index) => (
        <FrameLevelRow
          key={index}
          chain={chain}
          index={index}
          onChange={(next) => updateAt(index, next)}
          onRemove={() => removeAt(index)}
        />
      ))}
      {frames.length < FRAME_PATH_MAX_DEPTH && (
        <FrameLevelAddButton
          onClick={() => onChange([...frames, [emptyHintOf("css")]])}
        />
      )}
    </div>
  );
}
