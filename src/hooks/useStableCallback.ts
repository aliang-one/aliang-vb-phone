import { useCallback, useRef } from 'react';

/**
 * 引用恒定的回调:每次调用都转给「最近一次渲染」的函数体。
 *
 * 用途:父组件把内联函数传给 React.memo 的子组件时,内联函数每次渲染都是新
 * 引用,memo 从不命中。依赖数组写法在 handler 依赖面很大时容易漏项(漏了就是
 * 闭包过期读到旧值),这里用 ref 兜底——零依赖、无过期闭包风险。
 */
export function useStableCallback<Args extends unknown[], Result>(
  handler: (...args: Args) => Result,
): (...args: Args) => Result {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  return useCallback(
    (...args: Args) => handlerRef.current(...args),
    [],
  );
}
