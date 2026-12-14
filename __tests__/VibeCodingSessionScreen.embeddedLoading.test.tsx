/**
 * VibeCodingSessionScreen 的 LOADING 骨架必须遵守与已加载分支相同的外壳规则
 * (2026-12-05 iPad 适配审查 P3)。
 *
 * 嵌入式(iPad 双栏详情面板)会话屏位于宿主屏的安全区内、也不是栈屏幕:既不包
 * SafeAreaWrapper(否则面板顶上多出一截 insets.top 空白),也不带返回键。此前
 * `if (!session)` 早退只渲染了全屏形态,于是每次在面板里打开会话都会先闪出
 * 「多一层安全区 + 带返回箭头的第二层标题栏」,加载完才换成无箭头的。
 *
 * 夹具注意:必须传 onClose(否则 embedded 下 goBack 恒为 undefined,断言会假
 * 绿),必须 mock 掉会话详情/模型选项接口(否则真实请求留下的 TLSSocket 会让
 * jest 跑完不退出)。
 */
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import { VibeCodingSessionScreen } from '../src/screens/vibecoding/VibeCodingSessionScreen';
import { SafeAreaWrapper } from '../src/components/layout/SafeAreaWrapper';
import { TopAppBar } from '../src/components/layout/TopAppBar';
import { useControlCenterStore } from '../src/store/controlCenterStore';

const mockGoBack = jest.fn();
let mockRouteParams: { sessionId?: string } | undefined;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    goBack: mockGoBack,
    navigate: jest.fn(),
    setParams: jest.fn(),
    canGoBack: () => true,
    isFocused: () => true,
  }),
  useRoute: () => ({ params: mockRouteParams }),
  useFocusEffect: jest.fn(),
}));
jest.mock('../src/api/sessions', () => ({
  fetchAiSession: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../src/api/modelConfig', () => ({
  fetchModelOptions: jest.fn().mockResolvedValue({
    provider_catalog: [],
    presets: [],
    user_default: { provider: null, model: null, effort: null },
    server_default: { provider: null, model: null, effort: null },
  }),
}));

describe('VibeCodingSessionScreen LOADING 外壳(embedded / stacked)', () => {
  let screen: ReactTestRenderer.ReactTestRenderer | undefined;

  beforeEach(() => {
    jest.clearAllMocks();
    mockGoBack.mockClear();
    mockRouteParams = undefined;
    useControlCenterStore.setState({
      devices: [],
      projects: [],
      vibeRuns: [],
      approvals: [],
      loadAgentSessionDetail: jest.fn().mockResolvedValue(undefined),
    });
  });

  afterEach(() => {
    act(() => {
      screen?.unmount();
    });
    screen = undefined;
  });

  const renderLoading = async (embedded: boolean) => {
    await act(async () => {
      screen = ReactTestRenderer.create(
        embedded ? (
          <VibeCodingSessionScreen
            embedded
            sessionId="unknown-session"
            onClose={jest.fn()}
          />
        ) : (
          <VibeCodingSessionScreen />
        ),
      );
    });
    return screen!;
  };

  const appBar = (r: ReactTestRenderer.ReactTestRenderer) =>
    r.root.findByType(TopAppBar);
  const safeAreas = (r: ReactTestRenderer.ReactTestRenderer) =>
    r.root.findAllByType(SafeAreaWrapper).length;
  const texts = (r: ReactTestRenderer.ReactTestRenderer) =>
    r.root
      .findAllByType(Text)
      .map(node =>
        Array.isArray(node.props.children)
          ? node.props.children.join('')
          : String(node.props.children),
      );

  it('embedded:加载态不包安全区、不带返回键', async () => {
    const r = await renderLoading(true);

    expect(safeAreas(r)).toBe(0);
    expect(appBar(r).props.onBack).toBeUndefined();
    expect(texts(r)).toContain('LOADING');
    // 返回箭头('<')不得出现——面板不是栈屏幕,切换会话靠主列表。
    expect(texts(r)).not.toContain('<');
  });

  it('stacked:加载态保持全屏形态(安全区 + 返回键)', async () => {
    mockRouteParams = { sessionId: 'unknown-stacked' };
    const r = await renderLoading(false);

    expect(safeAreas(r)).toBe(1);
    expect(appBar(r).props.onBack).toBe(mockGoBack);
    expect(texts(r)).toContain('LOADING');
    expect(texts(r)).toContain('<');
  });
});
