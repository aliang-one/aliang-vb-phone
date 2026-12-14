/**
 * 双栏(iPad 横屏)主列表的「选中」高亮契约(2026-12-05 iPad 适配审查 P3)。
 *
 * 卡片新增 `selected`:为 true 时用主题色(primary 蓝)描边 + 淡底色标出「右侧
 * 详情面板正在显示这个会话」,并向辅助功能声明 selected。未传/false 时卡片与
 * 适配前逐字节一致(其余三个调用方都不传该 prop)。
 *
 * 关键不变量:VibeSessionCard 用的是自定义 React.memo 比较器,新 prop 不进
 * 比较器就永远不会触发重渲染——所以这里必须用「同一个 session 引用、只翻
 * selected」的 update() 来证明比较器放行了选中变化。
 */
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { VibeSessionCard } from '../src/components/vibecoding/VibeSessionCard';
import { GlassPanel } from '../src/components/shared/GlassPanel';
import { useControlCenterStore } from '../src/store/controlCenterStore';
import type { VibeCodingRun } from '../src/data/platformModels';
import { ThemeContext } from '../src/theme/ThemeContext';
import { utilityMinimalist } from '../src/theme/themes/utilityMinimalist';
import { darkTheme } from '../src/theme/themes/darkTheme';
import { __setMockReduceMotion } from '../src/hooks/useReduceMotion';

// 阻断 useReduceMotion 的异步原生查询(它在测试外 resolve 会触发 act 警告)。
__setMockReduceMotion(false);

const mockNavigate = jest.fn();

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: mockNavigate,
  }),
}));

const theme = utilityMinimalist;
// 模块级常量:context value 引用稳定,memo 才不会被 context 变更绕过。
const darkThemeValue = {
  theme: darkTheme,
  mode: 'dark' as const,
  setMode: jest.fn(),
  isDark: true,
};
const themeValue = {
  theme,
  mode: 'light' as const,
  setMode: jest.fn(),
  isDark: false,
};

const run: VibeCodingRun = {
  id: 'session-A',
  title: 'title',
  deviceId: 'device-1',
  projectId: 'project-1',
  directory: '~/proj',
  status: 'idle',
  objective: '',
  model: 'Claude Code',
  risk: 'low',
  currentStep: '',
  branch: 'main',
  lastActivityMs: 1000,
  updatedAt: '',
  suggestions: [],
  transcript: [],
  events: [],
  structuredEvents: [],
};

describe('VibeSessionCard 选中态(双栏详情面板)', () => {
  let renderer: ReactTestRenderer.ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockNavigate.mockClear();
    useControlCenterStore.setState({
      devices: [],
      projects: [],
      approvals: [],
      vibeRuns: [],
      startAgentSession: jest.fn(),
      deleteAgentSession: jest.fn().mockResolvedValue(undefined),
      updateAgentSession: jest.fn().mockResolvedValue(undefined),
      generateAgentSessionTitle: jest.fn().mockResolvedValue('t'),
    });
  });

  afterEach(() => {
    act(() => {
      renderer?.unmount();
    });
    renderer = undefined;
  });

  const renderCard = (
    selected?: boolean,
    value: React.ContextType<typeof ThemeContext> = themeValue,
  ) => {
    act(() => {
      renderer = ReactTestRenderer.create(
        <ThemeContext.Provider value={value}>
          <VibeSessionCard session={run} selected={selected} />
        </ThemeContext.Provider>,
      );
    });
    return renderer!;
  };

  /** GlassPanel 内层宿主 View 的合并样式(调用方 style 排在最后,覆盖面板默认值)。 */
  const panelStyle = (r: ReactTestRenderer.ReactTestRenderer) =>
    StyleSheet.flatten(r.root.findByType(GlassPanel).findByType(View).props.style);

  const a11yState = (r: ReactTestRenderer.ReactTestRenderer) =>
    r.root.findByType(TouchableOpacity).props.accessibilityState;

  const renderCardWithPress = (onPress?: (session: VibeCodingRun) => void) => {
    act(() => {
      renderer = ReactTestRenderer.create(
        <ThemeContext.Provider value={themeValue}>
          <VibeSessionCard session={run} onPress={onPress} />
        </ThemeContext.Provider>,
      );
    });
    return renderer!;
  };
  const tap = (r: ReactTestRenderer.ReactTestRenderer) => {
    act(() => {
      r.root.findByType(TouchableOpacity).props.onPress();
    });
  };

  it('未选中时保持面板默认描边/底色,且不声明 selected', () => {
    const style = panelStyle(renderCard());
    expect(style.borderColor).toBe(theme.colors.outlineVariant);
    expect(style.backgroundColor).toBe(theme.colors.surfaceContainerLow);
    expect(a11yState(renderer!)).toBeUndefined();
  });

  it('selected 用主题色描边 + 淡底色标出,并向辅助功能声明 selected', () => {
    const style = panelStyle(renderCard(true));
    expect(style.borderColor).toBe(theme.colors.primary);
    expect(style.backgroundColor).toBe(`${theme.colors.primary}1A`);
    // 描边宽度不变 → 选中与否卡片尺寸一致,不产生布局跳动。
    expect(style.borderWidth).toBe(1);
    expect(a11yState(renderer!)).toEqual({ selected: true });
  });

  it('深色主题下底色加浓:暗底上 10% 的主题色几乎看不出,选中不能只靠 1pt 描边', () => {
    // 未选中时 GlassPanel 的深色填充是 4% 白;选中色若仍用 10% 主题色,合成的
    // 结果与它亮度几乎相等(每通道只差几个色阶),选中态就只剩一圈细描边。
    renderCard(false, darkThemeValue);
    expect(panelStyle(renderer!).backgroundColor).toBe(
      'rgba(255, 255, 255, 0.04)',
    );
    act(() => {
      renderer!.unmount();
    });

    const style = panelStyle(renderCard(true, darkThemeValue));
    expect(style.borderColor).toBe(darkTheme.colors.primary);
    expect(style.backgroundColor).toBe(`${darkTheme.colors.primary}3D`);
  });

  it('同一个 session 引用下翻转 selected 会穿过自定义 memo 比较器重渲染', () => {
    renderCard();
    expect(panelStyle(renderer!).borderColor).toBe(theme.colors.outlineVariant);

    act(() => {
      renderer!.update(
        <ThemeContext.Provider value={themeValue}>
          <VibeSessionCard session={run} selected />
        </ThemeContext.Provider>,
      );
    });
    expect(panelStyle(renderer!).borderColor).toBe(theme.colors.primary);
    expect(a11yState(renderer!)).toEqual({ selected: true });

    act(() => {
      renderer!.update(
        <ThemeContext.Provider value={themeValue}>
          <VibeSessionCard session={run} selected={false} />
        </ThemeContext.Provider>,
      );
    });
    expect(panelStyle(renderer!).borderColor).toBe(theme.colors.outlineVariant);
    expect(a11yState(renderer!)).toBeUndefined();
  });

  it('onPress 变更同样穿过比较器:过期的宽档 handler 不得吞掉点击', () => {
    // 宽档:点击 = 打开右侧面板;缩回窄档后列表改传 undefined(默认导航)。
    // 同一个 session 引用下,卡片必须拿到新的 onPress,否则点击仍去设置面板 id。
    const openPane = jest.fn();
    renderCardWithPress(openPane);
    tap(renderer!);
    expect(openPane).toHaveBeenCalledTimes(1);
    expect(openPane).toHaveBeenCalledWith(run);
    expect(mockNavigate).not.toHaveBeenCalled();

    act(() => {
      renderer!.update(
        <ThemeContext.Provider value={themeValue}>
          <VibeSessionCard session={run} onPress={undefined} />
        </ThemeContext.Provider>,
      );
    });
    tap(renderer!);
    expect(openPane).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('VibeCodingSession', {
      sessionId: 'session-A',
    });
  });
});
