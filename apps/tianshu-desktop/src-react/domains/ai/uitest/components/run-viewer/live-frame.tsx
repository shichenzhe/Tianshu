// src-react/domains/ai/uitest/components/run-viewer/live-frame.tsx
/**
 * 重放实时画面区（DR 批2 Task 5；规格 DR33，裁定 R-21）：运行结果页右栏
 * 顶部。订阅在页面侧（hooks/use-run-observe 的 useRunFrames），这里只管
 * 显示——
 * - 既没有帧又不在运行 → 不渲染（历史 run 静默）；
 * - 有帧 → jpeg 的 img（载荷是裸 base64，data URL 前缀在这里拼）；帧到了
 *   就不显示任何文字；
 * - 运行中 → 顶上一行「运行中」（转圈）；
 * - 运行中且没有帧 → 进入这个状态起 3 秒内「等待帧…」，到点改口「这次
 *   运行没有实时画面」（R-21：录屏起不来或旧数据根下没有帧时不让人
 *   干等）。每次进入这个状态都重新起算——页面经 runStarted 切到新 run 时
 *   本组件可能不重挂，只是帧被清空（R-33）。
 * live 只管「运行中」徽标与等待文案：运行结束后这两样隐藏，末帧留着可
 * 看——与旧详情页的守卫（RunDetail.tsx 的 liveVisible）同口径；防的是
 * 「运行中」无限期滞留（runStarted 先于浏览器启动推送、启动失败时 run 落
 * terminal），不是藏画面。
 * 迁自 components/RunDetail.tsx 的观察区（旧详情页那份随旧页退场）。
 */
import { useEffect, useState, type JSX } from "react";
import { useTranslation } from "react-i18next";
import { Loader2 } from "lucide-react";

/** 进入「运行中且没有帧」这么久还没有帧，就改口「没有实时画面」 */
const WAIT_FOR_FRAME_MS = 3000;

export interface LiveFrameProps {
  /** 最新一帧（裸 jpeg base64）；null = 还没有帧 */
  frame: string | null;
  /** 运行中（run.status === "running"）：控制「运行中」徽标与等待文案；
   *  运行结束后末帧仍留着 */
  live: boolean;
}

/** 「运行中且没有帧」（idle）这段状态开始后是否还在等待窗口内；
 *  不在这段状态里恒 false。输入要带上 live：不在运行的那段时间不算在
 *  窗口里，新 run 开始、live 翻真才算进入 */
function useWaitingWindow(idle: boolean): boolean {
  const [state, setState] = useState({ idle, waiting: true });
  // 等待标记跟着「是否在这段状态里」走：一变就在渲染期复位（React 文档
  // 「随 prop 变化调整 state」的做法）——不等 effect，上一段等到期的结论
  // 不会在新一段开头的画面上闪一下
  if (state.idle !== idle) setState({ idle, waiting: true });

  useEffect(() => {
    if (!idle) return;
    const timer = window.setTimeout(
      () => setState({ idle, waiting: false }),
      WAIT_FOR_FRAME_MS,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [idle]);

  return idle && state.waiting;
}

export function LiveFrame({ frame, live }: LiveFrameProps): JSX.Element | null {
  const { t } = useTranslation(["uitest"]);
  const waiting = useWaitingWindow(live && frame === null);

  // 既没有帧又不在运行：不渲染
  if (frame === null && !live) return null;
  // 渲染得到而没有帧，必然在运行（否则上面已返回）：下面的 else 出等待文案

  return (
    <div
      data-testid="run-observe"
      className="space-y-1 rounded-lg border border-border/50 bg-muted/30 p-2"
    >
      {live && (
        <p
          data-testid="run-observe-live"
          className="flex items-center gap-1.5 text-xs font-medium text-primary"
        >
          <Loader2 className="h-3 w-3 animate-spin" />
          {t("uitest:observe.running")}
        </p>
      )}
      {frame !== null ? (
        <img
          data-testid="run-observe-frame"
          alt={t("uitest:observe.frameAlt")}
          className="max-h-64 w-full rounded-md object-contain"
          src={`data:image/jpeg;base64,${frame}`}
        />
      ) : (
        <p className="text-xs text-muted-foreground">
          {t(waiting ? "uitest:observe.waiting" : "uitest:observe.noFrame")}
        </p>
      )}
    </div>
  );
}
