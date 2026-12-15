/**
 * usePublishedVibeRun — 聊天屏对"被查看会话"的订阅,带发布节流。
 *
 * 为什么需要:流式期间每个 100ms batch(aiStreamBatching)都给被查看会话
 * 一个新的 run 对象身份。若屏幕直接订阅原始 run(useVibeRun,Object.is 比较),
 * 屏幕组件体(5000 行)就随每次合批以 10Hz 全量重跑。
 *
 * 2026-12-15 修订——节流必须发生在订阅之外:旧实现内部调 useVibeRun,而这个
 * hook 是在屏幕组件里调用的,屏幕体早已随每次合批重跑,节流只节了往下游传的值
 * (注释宣称的「屏幕体不再 10Hz 重跑」并不成立;2026-12-15 冻屏 RCA)。现在本
 * hook 用 store.subscribe 自行订阅:订阅方(屏幕)只在"发布"时重渲染。
 *
 * - 会话活跃(queued/running/cancelling,见 isAuthoritativeRunLive)时,
 *   新 run 身份至多每 LIVE_SESSION_PUBLISH_MS 发布一次 → 屏幕体 ≤5Hz;
 * - 会话非活跃(settle 完成/失败/waiting_approval)时,0ms 门 → 状态翻面
 *   立即可见,不拖尾;
 * - 会话从活跃翻到非活跃的那次更新本身立即发布(门随值翻转,无需等窗口)。
 *
 * 语义与 useConversationTranscript 的 transcript 节流一致:发布的是最新值,
 * 只是合流频率;settled 后无任何额外延迟。
 */
import { useEffect, useRef, useState } from 'react';
import type { VibeCodingRun } from '../../data/platformModels';
import { useControlCenterStore } from '../../store/controlCenterStore';
import { isAuthoritativeRunLive } from '../../utils/sessionPhase';

export const LIVE_SESSION_PUBLISH_MS = 200;

const selectRun = (
  sessionId: string | undefined,
): VibeCodingRun | undefined =>
  sessionId
    ? useControlCenterStore.getState().vibeRuns.find(run => run.id === sessionId)
    : undefined;

const publishIntervalFor = (run: VibeCodingRun | undefined): number =>
  run &&
  isAuthoritativeRunLive(run.runStateVersion, run.runState, run.status)
    ? LIVE_SESSION_PUBLISH_MS
    : 0;

export function usePublishedVibeRun(
  sessionId: string | undefined,
): VibeCodingRun | undefined {
  // 发布值连同它所属的会话 id 一起存:切换会话时首帧就能给出新会话的 run
  // (不残留上一个会话的值),订阅在 effect 里按新 id 重挂。
  const [published, setPublished] = useState(() => ({
    id: sessionId,
    run: selectRun(sessionId),
  }));
  if (published.id !== sessionId) {
    // React 官方「随 props 变化调整 state」的写法:渲染期同步纠正,React 丢弃
    // 本次渲染输出立即重渲,不会把旧会话的值提交到屏幕上。
    setPublished({ id: sessionId, run: selectRun(sessionId) });
  }
  const current = published.id === sessionId ? published.run : selectRun(sessionId);

  // 渲染期给出的值,供 effect 判断「本次提交到订阅建立之间」是否已有更新。
  const currentRef = useRef(current);
  currentRef.current = current;

  useEffect(() => {
    let latest = selectRun(sessionId);
    let lastPublishedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const clearTimer = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const publish = () => {
      lastPublishedAt = Date.now();
      setPublished({ id: sessionId, run: latest });
    };
    const evaluate = () => {
      const intervalMs = publishIntervalFor(latest);
      if (intervalMs <= 0) {
        clearTimer();
        publish();
        return;
      }
      const elapsed = Date.now() - lastPublishedAt;
      if (elapsed >= intervalMs) {
        clearTimer();
        publish();
        return;
      }
      if (timer !== null) return;
      timer = setTimeout(() => {
        timer = null;
        publish();
      }, intervalMs - elapsed);
    };
    const unsubscribe = useControlCenterStore.subscribe(state => {
      const next = sessionId
        ? state.vibeRuns.find(run => run.id === sessionId)
        : undefined;
      if (Object.is(next, latest)) return;
      latest = next;
      evaluate();
    });
    // 本次提交到订阅建立之间已经发生的更新:同步追上。渲染期给出的就是当前
    // 值时什么都不做(不为同一个对象多渲染一次)。
    if (!Object.is(latest, currentRef.current)) {
      publish();
    }
    return () => {
      unsubscribe();
      clearTimer();
    };
  }, [sessionId]);

  return current;
}
