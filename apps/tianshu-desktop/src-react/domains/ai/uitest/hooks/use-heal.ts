// src-react/domains/ai/uitest/hooks/use-heal.ts
/**
 * 「让 AI 修复」的共用出口（DR 批4 Task 7；规格 DR51；裁定 B4-19）：prompt 写
 * sessionStorage 后跳新建任务页 /module/ai/new（新建任务页挂载时读取一次即清，预填
 * 不自动发送）。DR 批2 Task 7 起这段在运行结果页 RunView 的 useHeal 里；概览「需要
 * 关注」的行也要同一个动作，原样搬到这里共用。组 prompt 的规则单份在 lib/heal-prompt
 * （buildHealPrompt），写入的 key 单份是 HEAL_PROMPT_STORAGE_KEY。
 * 用例不在无从修——入口由调用方按条件出，调用方自己再守一道（RunView 的 heal）。
 */
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import {
  buildHealPrompt,
  HEAL_PROMPT_STORAGE_KEY,
  type HealPromptBase,
} from "../lib/heal-prompt";

export function useHealLaunch(): (base: HealPromptBase) => void {
  const { t } = useTranslation(["uitest"]);
  const navigate = useNavigate();
  return (base) => {
    const prompt = buildHealPrompt(t, base);
    sessionStorage.setItem(HEAL_PROMPT_STORAGE_KEY, prompt);
    navigate("/module/ai/new");
  };
}
