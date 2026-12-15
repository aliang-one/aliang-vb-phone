import { useEffect, useRef, useState } from 'react';

/**
 * 节流发布:`value` 的变化至多每 `intervalMs` 发布一次(窗口内最后一次为准)。
 *
 * `resetKey`(可选):key 变化的那一帧渲染期即返回新值,不等 effect、不受上一个
 * key 的节流窗拖累,旧 key 的在途节流定时器作废。切换会话(params 原地合并、
 * 同一个屏实例)时若仍沿用节流,切换帧会拿着「新会话的 isSessionLive + 旧会话
 * 的转录」重建 memo,下游的首屏重量闸把它错判成新列表到达(2026-12-15 复审)。
 */
export function useThrottledValue<T>(value: T, intervalMs: number, resetKey?: unknown): T {
  const [state, setPublished] = useState(() => ({ key: resetKey, value }));
  if (!Object.is(state.key, resetKey)) {
    // React「随 props 变化调整 state」的写法:渲染期同步纠正,React 丢弃本次
    // 渲染输出立即重渲,旧 key 的值不会提交到界面上。
    setPublished({ key: resetKey, value });
  }
  const published = Object.is(state.key, resetKey) ? state.value : value;
  const latestRef = useRef(value);
  const lastPublishedAtRef = useRef(Date.now());
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keyRef = useRef(resetKey);
  latestRef.current = value;

  useEffect(() => {
    const clearTimer = () => {
      if (!timerRef.current) return;
      clearTimeout(timerRef.current);
      timerRef.current = null;
    };
    if (!Object.is(keyRef.current, resetKey)) {
      // 新 key:值已在渲染期切过去;作废旧 key 的在途定时器,节流窗重新计时。
      keyRef.current = resetKey;
      clearTimer();
      lastPublishedAtRef.current = Date.now();
      return;
    }
    if (intervalMs <= 0) {
      clearTimer();
      lastPublishedAtRef.current = Date.now();
      setPublished({ key: resetKey, value });
      return;
    }

    const elapsed = Date.now() - lastPublishedAtRef.current;
    if (elapsed >= intervalMs) {
      clearTimer();
      lastPublishedAtRef.current = Date.now();
      setPublished({ key: resetKey, value });
      return;
    }
    if (timerRef.current) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      lastPublishedAtRef.current = Date.now();
      setPublished({ key: resetKey, value: latestRef.current });
    }, intervalMs - elapsed);
  }, [intervalMs, value, resetKey]);

  useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );

  return published;
}
