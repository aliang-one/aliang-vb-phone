import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

interface IncrementalListOptions<T> {
  initialCount?: number;
  step?: number;
  resetKey?: string | number | boolean;
  from?: 'start' | 'end';
  /**
   * 单次 commit 的挂载重量上限(须同时给 weightOf,否则不生效)。开启后:
   *  - 列表(每个 resetKey)首次出现条目的那一帧,初始窗口在 initialCount 之内再按
   *    「窗口内条目重量之和 ≤ maxMountWeight」收缩(至少 1 条);不足 initialCount
   *    的部分隔一拍(批间隔)后分批补齐到 initialCount。打开重会话时首帧不再同步
   *    挂载十几个回合的全部气泡(2026-12-15 冻屏 RCA)。
   *  - 分批揭示(showMoreGradually / revealThroughGradually)每批同时受条数与重量
   *    约束。用户主动揭示(showMore / showAll / revealThrough)不受限。
   */
  maxMountWeight?: number;
  weightOf?: (item: T) => number;
}

/** 首屏重量闸的裁决(按 resetKey 维度)。 */
interface MountGate {
  key: string | number | boolean | undefined;
  /** reset 前一帧的列表引用:与它不同即「新列表到达」。 */
  prevItems: unknown[] | null;
  /** 本 reset 已对首个非空列表做过裁决。 */
  decided: boolean;
  /** 裁决确实把首帧窗口压到了 initialCount 之下(重量超上限才是,列表短不算)。 */
  clamped: boolean;
  /** 首帧窗口不足 initialCount:需要分批补齐。 */
  reveal: boolean;
}

/** 首屏补齐的阶段:idle=无补齐;pending=首帧已落地、隔一拍起步;revealing=逐批补齐中。 */
type InitialRevealPhase = 'idle' | 'pending' | 'revealing';

export interface RevealGraduallyOptions {
  chunkSize?: number;
  gapMs?: number;
  /** 自然完成(最后一批挂载完)时回调;被顶掉/取消时**不**回调。 */
  onSettled?: () => void;
}

/** 揭示的收尾形态:superseded=true 表示这次揭示被更新的一次顶掉/被取消。 */
export interface RevealSettleResult {
  superseded: boolean;
}

// 分批揭示(浏览长历史防单帧巨挂载)。一次 setState 揭示过多条目会在单个
// React commit 里同步挂载全部内容(Fabric 一个 mount 事务),长历史上翻
// "加载更早"或 scrubber 跳转时把 JS 线程与主线程同时打满。拆成小批 +
// 宏任务间隔,给每批的 commit→mount→layout 留出呼吸窗口。
const DEFAULT_REVEAL_CHUNK_SIZE = 4;
const DEFAULT_REVEAL_CHUNK_GAP_MS = 32;

interface WeightOptions<T> {
  maxMountWeight: number | undefined;
  weightOf: ((item: T) => number) | undefined;
  from: 'start' | 'end';
}

/**
 * 从当前窗口边缘再纳入至多 countLimit 条时,本批实际纳入几条:给了重量上限就
 * 在「累计重量 ≤ maxMountWeight」内尽量多纳入(首条必纳入,保证推进);没给则
 * 原样返回 countLimit(行为与引入重量闸之前完全一致)。
 */
const chunkWithinWeight = <T,>(
  items: T[],
  currentCount: number,
  countLimit: number,
  options: WeightOptions<T>,
): number => {
  const { maxMountWeight, weightOf, from } = options;
  if (maxMountWeight === undefined || weightOf === undefined) {
    return countLimit;
  }
  const room = Math.min(countLimit, items.length - currentCount);
  if (room <= 0) return 0;
  const itemAt = (offset: number) =>
    from === 'end'
      ? items[items.length - currentCount - 1 - offset]
      : items[currentCount + offset];
  let weight = 0;
  let count = 0;
  while (count < room) {
    const next = Math.max(0, weightOf(itemAt(count)) || 0);
    if (count > 0 && weight + next > maxMountWeight) break;
    weight += next;
    count += 1;
  }
  return count;
};

export const useIncrementalList = <T,>(
  items: T[],
  {
    initialCount = 6,
    step = 10,
    resetKey,
    from = 'start',
    maxMountWeight,
    weightOf,
  }: IncrementalListOptions<T> = {},
) => {
  const [visibleCount, setVisibleCount] = useState(initialCount);
  const weightCapEnabled = maxMountWeight !== undefined && weightOf !== undefined;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  // 重量选项走 ref:分批揭示的回调必须保持引用恒定(调用方常传内联箭头)。
  const weightOptionsRef = useRef<WeightOptions<T>>({
    maxMountWeight,
    weightOf,
    from,
  });
  weightOptionsRef.current = { maxMountWeight, weightOf, from };
  // 分批揭示的批间定时器;窗口镜像 ref 供绝对式分批在调用时取起点。
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 在途揭示的 settle 集合:被顶掉/取消时以 {superseded:true} 决议,等待方
  // 据此跳过清理(revealHoldRef 由新一轮揭示接管)。这是 revealHold 竞态的
  // 根修:旧方案"cancel 不触发 onSettled"会让持有者永远挂起。
  const pendingSettlesRef = useRef<Set<(superseded: boolean) => void>>(
    new Set(),
  );
  const visibleCountRef = useRef(visibleCount);
  visibleCountRef.current = visibleCount;

  // 首屏重量闸(maxMountWeight):在 render 期判定并纠正窗口,保证受限窗口在
  // 首个 commit 之前就生效——放到 effect 里会先提交一帧满窗口(正是要消掉的
  // 巨挂载)。「新列表到达」= 列表非空且引用不同于 reset 前一帧的列表:reset
  // 时发布节流可能还挂着上一个会话的列表,不能拿它算重量。
  const prevItemsRef = useRef<T[] | null>(null);
  const [gate, setGate] = useState<MountGate>(() => ({
    key: resetKey,
    prevItems: null,
    decided: false,
    clamped: false,
    reveal: false,
  }));
  // 首屏补齐进行中:调用方(会话屏)据此在每批 prepend 后立即贴底,不走防抖。
  const [initialRevealPhase, setInitialRevealPhase] =
    useState<InitialRevealPhase>('idle');
  if (weightCapEnabled) {
    let nextGate = gate;
    if (!Object.is(gate.key, resetKey)) {
      nextGate = {
        key: resetKey,
        prevItems: prevItemsRef.current,
        decided: false,
        clamped: false,
        reveal: false,
      };
      setGate(nextGate);
    }
    if (!nextGate.decided && items.length > 0 && items !== nextGate.prevItems) {
      const cappedCount = chunkWithinWeight(items, 0, initialCount, {
        maxMountWeight,
        weightOf,
        from,
      });
      // 只有重量真的把窗口压到「无闸时的窗口」(initialCount 与列表长度取小)
      // 之下才算钳住;列表本来就短于 initialCount 时窗口保持 initialCount;
      // 否则窗口被钉在首帧长度,之后新进的回合把早期对话挤到「加载更早」后面。
      const clamped = cappedCount < Math.min(initialCount, items.length);
      setGate({
        key: resetKey,
        prevItems: nextGate.prevItems,
        decided: true,
        clamped,
        reveal: clamped,
      });
      if (clamped && cappedCount !== visibleCount) {
        setVisibleCount(cappedCount);
      }
    }
  }
  prevItemsRef.current = items;

  const cancelReveal = useCallback(() => {
    // 任何取消(用户揭示 / reset / 卸载)都终结首屏补齐阶段。
    setInitialRevealPhase(current => (current === 'idle' ? current : 'idle'));
    if (revealTimerRef.current !== null) {
      clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    if (pendingSettlesRef.current.size) {
      const pending = pendingSettlesRef.current;
      pendingSettlesRef.current = new Set();
      pending.forEach(resolve => resolve(true));
    }
  }, []);

  // 卸载与 resetKey 重置都必须取消在途批次,避免旧会话的批次写进新窗口。
  useEffect(() => cancelReveal, [cancelReveal]);

  useEffect(() => {
    cancelReveal();
    // 重量闸确实钳住了首帧窗口时(reset 与新列表同帧到达的形态),窗口值就是
    // 钳出来的,不能再用 initialCount 覆盖回去;没钳住则照常重置。
    if (weightCapEnabled && gate.clamped) return;
    setVisibleCount(initialCount);
  }, [initialCount, resetKey, cancelReveal, weightCapEnabled, gate.clamped]);

  const visibleItems = useMemo(
    () =>
      from === 'end'
        ? items.slice(Math.max(0, items.length - visibleCount))
        : items.slice(0, visibleCount),
    [from, items, visibleCount],
  );

  // Stable callbacks: the returned object is fresh every render, but consumers
  // destructure these into dependency arrays / memo boundaries (e.g. the
  // scrubber commit path), so per-render identities would defeat React.memo.
  const showMore = useCallback(
    () => setVisibleCount(current => current + step),
    [step],
  );
  // Mount every item at once. Used when a layout is needed for an arbitrary
  // off-screen element (e.g. jump-to-message from the conversation scrubber);
  // incremental showMore above would otherwise never reach the earliest items.
  const showAll = useCallback(
    () => setVisibleCount(items.length),
    [items.length],
  );
  // Widen the window just enough to cover a needed visible count (never
  // shrink). The scrubber commit path uses this to reveal a far-away turn
  // without paying showAll's full-list mount on long conversations.
  const revealThrough = useCallback(
    (neededVisibleCount: number) =>
      setVisibleCount(current => Math.max(current, neededVisibleCount)),
    [],
  );
  // 分批版 showMore:与 showMore 同义(+step),把 step 拆成 chunkSize 一批、
  // 批间 gapMs 揭示。每批函数式 setState 读最新窗口。返回 Promise:自然完成
  // 决议 {superseded:false};被新揭示/reset/卸载顶掉决议 {superseded:true}
  // ——调用方据此决定是否释放随揭示持有的状态(revealHoldRef),杜绝"顶掉
  // 后 onSettled 永不触发→持有者挂起"的竞态。onSettled 仅自然完成时回调
  // (与旧语义一致,同步调用方无感)。
  const showMoreGradually = useCallback(
    (options: RevealGraduallyOptions = {}): Promise<RevealSettleResult> => {
      const {
        chunkSize = DEFAULT_REVEAL_CHUNK_SIZE,
        gapMs = DEFAULT_REVEAL_CHUNK_GAP_MS,
        onSettled,
      } = options;
      cancelReveal();
      return new Promise(resolve => {
        let settled = false;
        const finish = (superseded: boolean) => {
          if (settled) return;
          settled = true;
          pendingSettlesRef.current.delete(finish);
          if (!superseded) onSettled?.();
          resolve({ superseded });
        };
        pendingSettlesRef.current.add(finish);
        let remaining = step;
        const tick = () => {
          const chunk = chunkWithinWeight(
            itemsRef.current,
            visibleCountRef.current,
            Math.min(chunkSize, remaining),
            weightOptionsRef.current,
          );
          remaining -= chunk;
          setVisibleCount(current => current + chunk);
          if (remaining > 0 && chunk > 0) {
            revealTimerRef.current = setTimeout(tick, gapMs);
          } else {
            revealTimerRef.current = null;
            finish(false);
          }
        };
        tick();
      });
    },
    [cancelReveal, step],
  );
  // 分批版 revealThrough(绝对目标、绝不回缩)。目标在调用时可同步算出时使用
  // (scrubber commit 无 await):以调用时窗口为起点分批走到目标;窗口已到达
  // 目标则直接 settle。批内用函数式 setState 钳到目标,并发扩窗不会回缩。
  // Promise 语义同 showMoreGradually。
  const revealThroughGradually = useCallback(
    (
      neededVisibleCount: number,
      options: RevealGraduallyOptions = {},
    ): Promise<RevealSettleResult> => {
      const {
        chunkSize = DEFAULT_REVEAL_CHUNK_SIZE,
        gapMs = DEFAULT_REVEAL_CHUNK_GAP_MS,
        onSettled,
      } = options;
      cancelReveal();
      const remaining = Math.max(
        neededVisibleCount - visibleCountRef.current,
        0,
      );
      return new Promise(resolve => {
        let settled = false;
        const finish = (superseded: boolean) => {
          if (settled) return;
          settled = true;
          pendingSettlesRef.current.delete(finish);
          if (!superseded) onSettled?.();
          resolve({ superseded });
        };
        pendingSettlesRef.current.add(finish);
        if (remaining === 0) {
          finish(false);
          return;
        }
        let done = 0;
        const tick = () => {
          const chunk = chunkWithinWeight(
            itemsRef.current,
            visibleCountRef.current,
            Math.min(chunkSize, remaining - done),
            weightOptionsRef.current,
          );
          done = Math.min(done + chunk, remaining);
          setVisibleCount(current =>
            Math.max(current, Math.min(current + chunk, neededVisibleCount)),
          );
          if (done < remaining && chunk > 0) {
            revealTimerRef.current = setTimeout(tick, gapMs);
          } else {
            revealTimerRef.current = null;
            finish(false);
          }
        };
        tick();
      });
    },
    [cancelReveal],
  );
  // 首帧窗口不足 initialCount:隔一拍再分批补齐,让受限的首帧先提交、挂载完。
  // 定时器挂在 revealTimerRef 上,reset / 卸载 / 用户发起的揭示都会经
  // cancelReveal() 把它清掉(补齐被用户动作顶掉时静默让位,窗口由用户动作接管)。
  useEffect(() => {
    if (!weightCapEnabled || !gate.reveal) return;
    cancelReveal();
    setInitialRevealPhase('pending');
    revealTimerRef.current = setTimeout(() => {
      revealTimerRef.current = null;
      // 起手 cancelReveal 会把阶段归 idle,随后切回 revealing(同批次后写者胜);
      // 自然收尾经 onSettled 归 idle,被顶掉则由顶掉方的 cancelReveal 归 idle。
      const done = revealThroughGradually(initialCount, {
        onSettled: () => setInitialRevealPhase('idle'),
      });
      setInitialRevealPhase('revealing');
      void done;
    }, DEFAULT_REVEAL_CHUNK_GAP_MS);
  }, [gate, initialCount, weightCapEnabled, cancelReveal, revealThroughGradually]);

  return {
    visibleItems,
    /** 首屏补齐进行中(仅重量闸开启且首帧被钳时会出现)。 */
    initialRevealActive: initialRevealPhase !== 'idle',
    visibleCount: Math.min(visibleCount, items.length),
    totalCount: items.length,
    hasMore: visibleCount < items.length,
    showMore,
    showAll,
    revealThrough,
    showMoreGradually,
    revealThroughGradually,
    cancelReveal,
  };
};
