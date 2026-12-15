/**
 * useIncrementalList — 分批揭示原语(showMoreGradually / revealThroughGradually)。
 *
 * 背景:一次 setState 揭示过多条目会在单个 React commit 里同步挂载全部内容,
 * 长历史上翻"加载更早"/scrubber 跳转时把 JS 线程与主线程同时打满。这里锁
 * 分批行为本身:批大小、批间隔、取消(resetKey/卸载)、并发钳制。
 */
import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { useIncrementalList } from '../useIncrementalList';

type ListApi = ReturnType<typeof useIncrementalList<number>>;

const range = (n: number) => Array.from({ length: n }, (_, i) => i);

describe('useIncrementalList — 分批揭示', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('showMoreGradually 把 +step 拆成小批逐批揭示', () => {
    let api!: ListApi;
    const Harness: React.FC = () => {
      api = useIncrementalList(range(50), {
        initialCount: 12,
        step: 12,
        from: 'end',
      });
      return null;
    };
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    act(() => {
      renderer = TestRenderer.create(<Harness />);
    });

    let settled = 0;
    const onSettled = () => {
      settled += 1;
    };
    act(() => {
      api.showMoreGradually({ onSettled });
    });
    // 第一批(4)同步落窗。
    expect(api.visibleCount).toBe(16);
    act(() => {
      jest.advanceTimersByTime(32);
    });
    expect(api.visibleCount).toBe(20);
    act(() => {
      jest.advanceTimersByTime(32);
    });
    // step(12)用尽:12+12=24。
    expect(api.visibleCount).toBe(24);
    act(() => {
      jest.advanceTimersByTime(32 * 5);
    });
    expect(api.visibleCount).toBe(24);
    expect(settled).toBe(1);

    act(() => {
      renderer?.unmount();
    });
  });

  it('from:end 下分批揭示保持端锚定窗口', () => {
    let api!: ListApi;
    const Harness: React.FC = () => {
      api = useIncrementalList(range(50), {
        initialCount: 12,
        step: 12,
        from: 'end',
      });
      return null;
    };
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    act(() => {
      renderer = TestRenderer.create(<Harness />);
    });

    expect(api.visibleItems[0]).toBe(38);
    act(() => {
      api.showMoreGradually();
    });
    act(() => {
      jest.advanceTimersByTime(32 * 10);
    });
    // 窗口 = 末尾 24 条(26..49)。
    expect(api.visibleCount).toBe(24);
    expect(api.visibleItems[0]).toBe(26);
    expect(api.visibleItems[api.visibleItems.length - 1]).toBe(49);

    act(() => {
      renderer?.unmount();
    });
  });

  it('revealThroughGradually 分批走到绝对目标且不越过', () => {
    let api!: ListApi;
    const Harness: React.FC = () => {
      api = useIncrementalList(range(60), {
        initialCount: 12,
        step: 12,
        from: 'end',
      });
      return null;
    };
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    act(() => {
      renderer = TestRenderer.create(<Harness />);
    });

    let settled = 0;
    act(() => {
      api.revealThroughGradually(40, { onSettled: () => (settled += 1) });
    });
    expect(api.visibleCount).toBe(16);
    act(() => {
      jest.advanceTimersByTime(32 * 10);
    });
    expect(api.visibleCount).toBe(40);
    act(() => {
      jest.advanceTimersByTime(32 * 10);
    });
    expect(api.visibleCount).toBe(40);
    expect(settled).toBe(1);

    act(() => {
      renderer?.unmount();
    });
  });

  it('revealThroughGradually 目标不大于当前窗口时同步 settle 且不回缩', () => {
    let api!: ListApi;
    const Harness: React.FC = () => {
      api = useIncrementalList(range(60), {
        initialCount: 12,
        step: 12,
        from: 'end',
      });
      return null;
    };
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    act(() => {
      renderer = TestRenderer.create(<Harness />);
    });

    let settled = 0;
    act(() => {
      api.revealThroughGradually(8, { onSettled: () => (settled += 1) });
    });
    expect(api.visibleCount).toBe(12);
    expect(settled).toBe(1);
    act(() => {
      jest.advanceTimersByTime(32 * 10);
    });
    expect(api.visibleCount).toBe(12);

    act(() => {
      renderer?.unmount();
    });
  });

  it('resetKey 变化重置窗口并取消在途批次', () => {
    let api!: ListApi;
    const Harness: React.FC<{ resetKey?: string }> = props => {
      api = useIncrementalList(range(50), {
        initialCount: 12,
        step: 12,
        from: 'end',
        resetKey: props.resetKey,
      });
      return null;
    };
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    act(() => {
      renderer = TestRenderer.create(<Harness resetKey="a" />);
    });

    act(() => {
      api.showMoreGradually();
    });
    expect(api.visibleCount).toBe(16);

    act(() => {
      renderer!.update(<Harness resetKey="b" />);
    });
    // 重置回 initialCount;在途批次已取消,计时器推进也不再增长。
    expect(api.visibleCount).toBe(12);
    act(() => {
      jest.advanceTimersByTime(32 * 10);
    });
    expect(api.visibleCount).toBe(12);

    act(() => {
      renderer?.unmount();
    });
  });

  it('卸载取消在途批次:settled 不再触发、计时器推进无副作用', () => {
    let api!: ListApi;
    const Harness: React.FC = () => {
      api = useIncrementalList(range(50), {
        initialCount: 12,
        step: 12,
        from: 'end',
      });
      return null;
    };
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    act(() => {
      renderer = TestRenderer.create(<Harness />);
    });

    let settled = 0;
    act(() => {
      api.showMoreGradually({ onSettled: () => (settled += 1) });
    });
    expect(api.visibleCount).toBe(16);

    act(() => {
      renderer?.unmount();
    });
    act(() => {
      jest.advanceTimersByTime(32 * 10);
    });
    expect(settled).toBe(0);
  });

  describe('Promise 收尾契约(revealHold 竞态根修)', () => {
    it('自然完成:Promise 决议 {superseded:false},onSettled 照常触发', async () => {
      let api!: ListApi;
      const Harness: React.FC = () => {
        api = useIncrementalList(range(50), {
          initialCount: 12,
          step: 12,
          from: 'end',
        });
        return null;
      };
      let renderer: TestRenderer.ReactTestRenderer | undefined;
      act(() => {
        renderer = TestRenderer.create(<Harness />);
      });

      let settled = 0;
      let result!: { superseded: boolean };
      const revealPromise = act(() => {
        const p = api.showMoreGradually({ onSettled: () => (settled += 1) });
        p.then(r => {
          result = r;
        });
      });
      await act(async () => {
        jest.advanceTimersByTime(32 * 10);
        await revealPromise;
      });
      expect(result.superseded).toBe(false);
      expect(settled).toBe(1);

      act(() => {
        renderer?.unmount();
      });
    });

    it('被新揭示顶掉:旧 Promise 决议 {superseded:true} 且旧 onSettled 不触发,新揭示自然收尾', async () => {
      let api!: ListApi;
      const Harness: React.FC = () => {
        api = useIncrementalList(range(50), {
          initialCount: 12,
          step: 12,
          from: 'end',
        });
        return null;
      };
      let renderer: TestRenderer.ReactTestRenderer | undefined;
      act(() => {
        renderer = TestRenderer.create(<Harness />);
      });

      let oldSettled = 0;
      let newSettled = 0;
      let oldResult!: { superseded: boolean };
      let newResult!: { superseded: boolean };
      let oldPromise!: Promise<{ superseded: boolean }>;
      act(() => {
        oldPromise = api.showMoreGradually({
          onSettled: () => (oldSettled += 1),
        });
        oldPromise.then(r => {
          oldResult = r;
        });
      });
      expect(api.visibleCount).toBe(16);

      let newPromise!: Promise<{ superseded: boolean }>;
      act(() => {
        // scrubber 跳转顶掉在途揭示(revealHold 竞态的触发形态)
        newPromise = api.revealThroughGradually(40, {
          onSettled: () => (newSettled += 1),
        });
        newPromise.then(r => {
          newResult = r;
        });
      });
      await act(async () => {
        await oldPromise;
      });
      // 旧揭示立即以 superseded 决议(持有者可安全跳过清理),旧 onSettled
      // 不触发——竞态修复的核心断言。
      expect(oldResult.superseded).toBe(true);
      expect(oldSettled).toBe(0);

      await act(async () => {
        jest.advanceTimersByTime(32 * 10);
        await newPromise;
      });
      expect(api.visibleCount).toBe(40);
      expect(newResult.superseded).toBe(false);
      expect(newSettled).toBe(1);

      act(() => {
        renderer?.unmount();
      });
    });

    it('resetKey 变化:在途 Promise 以 {superseded:true} 决议', async () => {
      let api!: ListApi;
      const Harness: React.FC<{ resetKey?: string }> = props => {
        api = useIncrementalList(range(50), {
          initialCount: 12,
          step: 12,
          from: 'end',
          resetKey: props.resetKey,
        });
        return null;
      };
      let renderer: TestRenderer.ReactTestRenderer | undefined;
      act(() => {
        renderer = TestRenderer.create(<Harness resetKey="a" />);
      });

      let result!: { superseded: boolean };
      let revealPromise!: Promise<{ superseded: boolean }>;
      act(() => {
        revealPromise = api.showMoreGradually();
        revealPromise.then(r => {
          result = r;
        });
      });
      expect(api.visibleCount).toBe(16);

      await act(async () => {
        renderer!.update(<Harness resetKey="b" />);
      });
      // 先让 reset effect 落地(cancelReveal 决议在途 Promise),再 await——
      // 同一 act 内 await 会等 effect flush,互等死锁。
      await act(async () => {
        await revealPromise;
      });
      expect(result.superseded).toBe(true);
      expect(api.visibleCount).toBe(12);

      act(() => {
        renderer?.unmount();
      });
    });
  });
});

describe('useIncrementalList — 首屏重量闸(maxMountWeight)', () => {
  type Weighted = { id: number; weight: number };
  const weighted = (weights: number[]): Weighted[] =>
    weights.map((weight, id) => ({ id, weight }));
  const weightOf = (item: Weighted) => item.weight;
  /** 每条 40:上限 80 → 首帧 2 条;旧实现(无闸)首帧就是 initialCount 条。 */
  const heavy = (count: number) => weighted(Array.from({ length: count }, () => 40));
  const CAP = 80;
  type WeightedApi = ReturnType<typeof useIncrementalList<Weighted>>;
  const mount = (
    items: Weighted[],
    props: { resetKey?: string; from?: 'start' | 'end'; skipWeightOf?: boolean } = {},
  ) => {
    let api!: WeightedApi;
    const Harness: React.FC<{ items: Weighted[]; resetKey?: string }> = p => {
      api = useIncrementalList(p.items, {
        initialCount: 12,
        step: 12,
        from: props.from ?? 'end',
        resetKey: p.resetKey,
        maxMountWeight: CAP,
        ...(props.skipWeightOf ? {} : { weightOf }),
      });
      return null;
    };
    let renderer: TestRenderer.ReactTestRenderer | undefined;
    act(() => {
      renderer = TestRenderer.create(<Harness items={items} resetKey={props.resetKey} />);
    });
    const update = (nextItems: Weighted[], resetKey?: string) => {
      act(() => {
        renderer!.update(<Harness items={nextItems} resetKey={resetKey} />);
      });
    };
    const tick = (ms = 32) => {
      act(() => {
        jest.advanceTimersByTime(ms);
      });
    };
    const unmount = () => {
      act(() => {
        renderer?.unmount();
      });
    };
    return { get api() { return api; }, update, tick, unmount };
  };

  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('首帧只挂载重量上限内的末尾条目(旧实现:一口气 initialCount 条)', () => {
    const h = mount(heavy(30));
    expect(h.api.visibleCount).toBe(2);
    expect(h.api.visibleItems.map(item => item.id)).toEqual([28, 29]);
    h.unmount();
  });

  it('单个条目就超重时至少挂载 1 条', () => {
    const h = mount(weighted([...Array.from({ length: 29 }, () => 10), 500]));
    expect(h.api.visibleCount).toBe(1);
    expect(h.api.visibleItems.map(item => item.id)).toEqual([29]);
    h.unmount();
  });

  it('首屏之后隔一拍按重量分批补齐到 initialCount,每批挂载重量不超上限', () => {
    const h = mount(heavy(30));
    const steps = [h.api.visibleCount];
    for (let i = 0; i < 8; i += 1) {
      h.tick();
      steps.push(h.api.visibleCount);
    }
    // 首帧 2 条先落地;之后每拍最多再挂 80 重量(=2 条),走到 12 条为止。
    expect(steps).toEqual([2, 4, 6, 8, 10, 12, 12, 12, 12]);
    expect(h.api.visibleItems.map(item => item.id)).toEqual([18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29]);
    h.unmount();
  });

  it('重量没超上限的列表:首帧即 initialCount,不安排补齐', () => {
    const h = mount(weighted(Array.from({ length: 30 }, () => 3)));
    expect(h.api.visibleCount).toBe(12);
    h.tick(32 * 10);
    expect(h.api.visibleCount).toBe(12);
    h.unmount();
  });

  it('列表在 reset 之后才到达:首个非空帧即受限', () => {
    const h = mount([]);
    expect(h.api.visibleItems).toEqual([]);
    h.update(heavy(30));
    expect(h.api.visibleCount).toBe(2);
    h.tick(32 * 10);
    expect(h.api.visibleCount).toBe(12);
    h.unmount();
  });

  it('resetKey 变化且新列表同帧到达:同样受限', () => {
    const h = mount(heavy(30), { resetKey: 'a' });
    h.tick(32 * 10);
    expect(h.api.visibleCount).toBe(12);
    h.update(heavy(20), 'b');
    expect(h.api.visibleCount).toBe(2);
    expect(h.api.visibleItems.map(item => item.id)).toEqual([18, 19]);
    h.unmount();
  });

  it('resetKey 先变而旧列表还在:等新列表到达再受限,不拿旧列表算重量', () => {
    const a = heavy(30);
    const h = mount(a, { resetKey: 'a' });
    h.tick(32 * 10);
    expect(h.api.visibleCount).toBe(12);
    // 旧列表仍在(发布节流窗口内):只重置窗口,不按它钳。
    h.update(a, 'b');
    expect(h.api.visibleCount).toBe(12);
    // 新会话是轻列表:到达时窗口回到 initialCount,不被上一轮的钳残留压小。
    const lightB = weighted(Array.from({ length: 30 }, () => 3));
    h.update(lightB, 'b');
    expect(h.api.visibleCount).toBe(12);
    h.unmount();
  });

  it('首帧列表短于 initialCount(重量没超上限):窗口保持 initialCount,列表长到 initialCount 之内不藏旧条目', () => {
    const light = (count: number) => weighted(Array.from({ length: count }, () => 3));
    const h = mount(light(3));
    expect(h.api.visibleItems).toHaveLength(3);
    expect(h.api.hasMore).toBe(false);
    h.update(light(6));
    // 旧实现(闸把窗口钉在首帧长度 3):后 3 条被藏到「加载更早」后面。
    expect(h.api.visibleItems).toHaveLength(6);
    expect(h.api.hasMore).toBe(false);
    h.tick(32 * 10);
    expect(h.api.visibleItems).toHaveLength(6);
    h.unmount();
  });

  it('reset 后空列表,再到达短列表(草稿翻转形态):全部可见', () => {
    const light = (count: number) => weighted(Array.from({ length: count }, () => 3));
    const h = mount([], { resetKey: 'draft' });
    h.update(light(1), 'draft');
    expect(h.api.visibleItems).toHaveLength(1);
    h.update(light(2), 'draft');
    expect(h.api.visibleItems).toHaveLength(2);
    expect(h.api.hasMore).toBe(false);
    h.unmount();
  });

  it('initialRevealActive:补齐期间为 true(屏幕据此逐批立即贴底),补齐完成或被顶掉后为 false', () => {
    const h = mount(heavy(30));
    expect(h.api.initialRevealActive).toBe(true);
    h.tick();
    expect(h.api.initialRevealActive).toBe(true);
    h.tick(32 * 10);
    expect(h.api.initialRevealActive).toBe(false);
    h.unmount();

    const h2 = mount(heavy(30));
    act(() => {
      void h2.api.showMoreGradually();
    });
    expect(h2.api.initialRevealActive).toBe(false);
    h2.unmount();

    const h3 = mount(weighted(Array.from({ length: 30 }, () => 3)));
    expect(h3.api.initialRevealActive).toBe(false);
    h3.unmount();
  });

  it('用户主动揭示不受重量闸限制', () => {
    const h = mount(heavy(30));
    expect(h.api.visibleCount).toBe(2);
    act(() => {
      h.api.showMore();
    });
    expect(h.api.visibleCount).toBe(14);
    act(() => {
      h.api.showAll();
    });
    expect(h.api.visibleCount).toBe(30);
    h.unmount();
  });

  it('补齐揭示在途被「加载更早」顶掉:窗口按加载更早自己的步调增长,补齐不再插手', () => {
    const h = mount(heavy(30));
    h.tick();
    expect(h.api.visibleCount).toBe(4);
    act(() => {
      void h.api.showMoreGradually();
    });
    // 加载更早每批同样受重量约束(80 = 2 条):顶掉发生在补齐第一批之后,
    // 窗口从 4 起步,+step(12)= 6 批 → 16;之后补齐不再插手。
    h.tick(32 * 10);
    expect(h.api.visibleCount).toBe(16);
    h.tick(32 * 10);
    expect(h.api.visibleCount).toBe(16);
    h.unmount();
  });

  it('scrubber 远跳(revealThroughGradually)每批同样受重量约束', () => {
    const h = mount(heavy(30));
    let settled = 0;
    act(() => {
      void h.api.revealThroughGradually(30, { onSettled: () => (settled += 1) });
    });
    const steps = [h.api.visibleCount];
    for (let i = 0; i < 20; i += 1) {
      h.tick();
      steps.push(h.api.visibleCount);
    }
    // 每拍 +2(80 重量),不越过目标,自然收尾一次。
    expect(steps.filter((count, index) => index > 0 && count - steps[index - 1] > 2)).toEqual([]);
    expect(steps[steps.length - 1]).toBe(30);
    expect(settled).toBe(1);
    h.unmount();
  });

  it('首帧之后才卸载:补齐揭示的定时器被清掉,不报错', () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const h = mount(heavy(30));
    h.unmount();
    act(() => {
      jest.advanceTimersByTime(32 * 10);
    });
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('from:start 从头按重量截取', () => {
    const h = mount(heavy(30), { from: 'start' });
    expect(h.api.visibleCount).toBe(2);
    expect(h.api.visibleItems.map(item => item.id)).toEqual([0, 1]);
    h.unmount();
  });

  it('补齐完成后流式追加新条目:窗口保持 initialCount,不再触发闸', () => {
    const h = mount(heavy(30));
    h.tick(32 * 10);
    expect(h.api.visibleCount).toBe(12);
    h.update([...heavy(30), { id: 30, weight: 40 }]);
    expect(h.api.visibleCount).toBe(12);
    expect(h.api.visibleItems[h.api.visibleItems.length - 1].id).toBe(30);
    h.tick(32 * 10);
    expect(h.api.visibleCount).toBe(12);
    h.unmount();
  });

  it('只给 maxMountWeight 不给 weightOf:闸不生效,行为与原实现一致', () => {
    const h = mount(heavy(30), { skipWeightOf: true });
    expect(h.api.visibleCount).toBe(12);
    h.unmount();
  });
});
