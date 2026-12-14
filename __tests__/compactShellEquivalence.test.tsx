/**
 * 手机壳等价契约(2026-12-05 iPad 适配审查 P3:compact 等价此前没有任何测试)。
 *
 * iPad 适配的全部前提是「窗口 <700pt 时与适配前行为一致」。这里锁住其中最
 * 容易被无声打破的两条:
 *
 * 1. ContentColumn 在 compact 档必须是「裸透传」——不包外层、不加限宽,调用方
 *    的样式对象原样落在唯一的 View 上。一旦有人给 compact 也套上外层盒子,
 *    四个列表屏的布局都会跟着变。
 * 2. 交给 ContentColumn 的样式不得再声明底部内边距。ScrollView 的
 *    contentContainerStyle 已经承担了底部避让;2026-12-05 的 P1 回归正是
 *    styles.content 迁到嵌套的 ContentColumn 之后与容器 paddingBottom 叠加,
 *    iPhone 底部多出 40~92pt 死空间(此前它是被数组后项覆盖的死代码)。
 */
import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import * as fs from 'fs';
import * as path from 'path';
import {
  Dimensions,
  StyleSheet,
  Text,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { ContentColumn } from '../src/components/layout/ContentColumn';

// Dimensions.set 改写模块级全局(省略 screen 时会一并覆盖 screen):
// 先快照,卸载渲染器后再还原。
const INITIAL_DIMS = {
  window: Dimensions.get('window'),
  screen: Dimensions.get('screen'),
};

describe('ContentColumn 分档行为', () => {
  let tree: ReactTestRenderer.ReactTestRenderer | undefined;

  const setWindow = (width: number, height: number) => {
    act(() => {
      Dimensions.set({
        window: { width, height, scale: 2, fontScale: 1 },
        screen: { width, height, scale: 2, fontScale: 1 },
      });
    });
  };
  const render = (style: StyleProp<ViewStyle>, maxWidth?: number) => {
    act(() => {
      tree = ReactTestRenderer.create(
        <ContentColumn style={style} maxWidth={maxWidth}>
          <Text>child</Text>
        </ContentColumn>,
      );
    });
    return tree!;
  };
  /** 宿主 View(字符串 type);复合 View 与宿主共享 props,只数宿主。 */
  const hostViews = (t: ReactTestRenderer.ReactTestRenderer) =>
    t.root.findAll(node => (node.type as unknown) === 'View');

  afterEach(() => {
    act(() => {
      tree?.unmount();
    });
    tree = undefined;
    act(() => {
      Dimensions.set(INITIAL_DIMS);
    });
  });

  it('compact(iPhone)是裸透传:唯一的 View 原样携带调用方样式,不限宽、不居中', () => {
    setWindow(390, 844);
    const callerStyle = { paddingHorizontal: 16, paddingTop: 4 };
    const views = hostViews(render(callerStyle));

    expect(views).toHaveLength(1);
    expect(views[0].props.style).toBe(callerStyle);
    expect(views[0].props.maxWidth).toBeUndefined();
    expect(views[0].props.alignSelf).toBeUndefined();
  });

  it('medium/wide:外层限宽居中,内层承载调用方样式', () => {
    setWindow(820, 1180);
    const callerStyle: StyleProp<ViewStyle> = [
      { paddingHorizontal: 16 },
      { marginHorizontal: 24 },
    ];
    const views = hostViews(render(callerStyle));

    expect(views).toHaveLength(2);
    const [outer, inner] = views;
    expect(StyleSheet.flatten(outer.props.style)).toMatchObject({
      width: '100%',
      alignSelf: 'center',
      maxWidth: 720,
    });
    // 横向外边距只落在内层:外层盒子不会被顶出限宽。
    expect(
      StyleSheet.flatten(outer.props.style).marginHorizontal,
    ).toBeUndefined();
    expect(StyleSheet.flatten(inner.props.style)).toMatchObject({
      paddingHorizontal: 16,
      marginHorizontal: 24,
    });
  });

  it('maxWidth 覆盖分档默认值', () => {
    setWindow(820, 1180);
    hostViews(render({ paddingHorizontal: 8 }, 480));
    expect(StyleSheet.flatten(hostViews(tree!)[0].props.style).maxWidth).toBe(
      480,
    );
  });

  it('改窗/旋转时实时切换形态:compact 裸透传 ↔ wide 限宽 960', () => {
    setWindow(390, 844);
    const callerStyle = { paddingHorizontal: 16 };
    render(callerStyle);
    expect(hostViews(tree!)).toHaveLength(1);

    setWindow(1366, 1024);
    expect(hostViews(tree!)).toHaveLength(2);
    expect(
      StyleSheet.flatten(hostViews(tree!)[0].props.style).maxWidth,
    ).toBe(960);

    setWindow(390, 844);
    const views = hostViews(tree!);
    expect(views).toHaveLength(1);
    expect(views[0].props.style).toBe(callerStyle);
  });
});

describe('ScrollView 内的 ContentColumn 不得自带底部内边距(2026-12-05 P1 回归锚)', () => {
  const SCREENS = [
    'src/screens/settings/SettingsScreen.tsx',
    'src/screens/projects/CommandCenterScreen.tsx',
    'src/screens/terminals/TerminalListScreen.tsx',
    'src/screens/vibecoding/VibeCodingListScreen.tsx',
    'src/screens/auth/LoginScreen.tsx',
  ];

  /** 去掉块注释与行注释(保留 'https://…' 这类冒号前缀的 //)。 */
  const stripComments = (source: string): string =>
    source
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .map(line => line.replace(/(^|[^:'"`])\/\/.*$/, '$1'))
      .join('\n');

  /** 从 openIndex 起(该位置是开括号)找到配对的闭括号下标。 */
  const matchBalanced = (
    text: string,
    openIndex: number,
    open = '{',
    close = '}',
  ): number => {
    let depth = 0;
    for (let i = openIndex; i < text.length; i += 1) {
      if (text[i] === open) depth += 1;
      else if (text[i] === close) {
        depth -= 1;
        if (depth === 0) return i;
      }
    }
    return -1;
  };

  /** 起始标签的结束下标(跳过属性值花括号内的 '>');找不到返回 -1。 */
  const openingTagEnd = (text: string, start: number): number => {
    let depth = 0;
    for (let i = start; i < text.length; i += 1) {
      if (text[i] === '{') depth += 1;
      else if (text[i] === '}') depth -= 1;
      else if (text[i] === '>' && depth === 0) return i;
    }
    return -1;
  };

  // JSX 起始标签:<ScrollView 后面只能是空白、'/' 或 '>',且 '<' 前面只能是
  // 空白、行首或 '('——排除 useRef<ScrollView>(null) 这类泛型参数里的同形文本。
  const SCROLL_VIEW_OPEN = /(?<=^|[\s(])<ScrollView(?=[\s/>])/gm;

  /** position 之前最近的一个 <ScrollView 起始标签下标;没有返回 -1。 */
  const lastScrollViewOpenBefore = (text: string, position: number): number => {
    let last = -1;
    SCROLL_VIEW_OPEN.lastIndex = 0;
    let match = SCROLL_VIEW_OPEN.exec(text);
    while (match && match.index < position) {
      last = match.index;
      match = SCROLL_VIEW_OPEN.exec(text);
    }
    return last;
  };

  /** 该位置是否处在某个未闭合的 <ScrollView> 之内(跳过自闭合的)。 */
  const insideScrollView = (text: string, position: number): boolean => {
    let searchBefore = position;
    for (;;) {
      const open = lastScrollViewOpenBefore(text, searchBefore);
      if (open < 0) return false;
      // 离该位置更近的若是闭合标签,说明不在其内。
      if (text.lastIndexOf('</ScrollView>', searchBefore) > open) return false;
      const tagEnd = openingTagEnd(text, open);
      if (tagEnd > 0 && text.slice(tagEnd - 1, tagEnd + 1) === '/>') {
        searchBefore = open;
        continue;
      }
      return true;
    }
  };;

  interface ContentColumnTag {
    start: number;
    styleExpression: string | undefined;
  }

  /** 解析全部 <ContentColumn …> 起始标签,取出 style={…} 的表达式文本。 */
  const contentColumnTags = (text: string): ContentColumnTag[] => {
    const tags: ContentColumnTag[] = [];
    const opener = /<ContentColumn\b/g;
    let match = opener.exec(text);
    while (match) {
      const start = match.index;
      const tagEnd = openingTagEnd(text, start);
      expect(tagEnd).toBeGreaterThan(start);
      const attributes = text.slice(start, tagEnd);
      const styleIndex = attributes.search(/\bstyle=/);
      let styleExpression: string | undefined;
      if (styleIndex >= 0) {
        const braceIndex = attributes.indexOf('{', styleIndex);
        const closeIndex = matchBalanced(attributes, braceIndex);
        expect(closeIndex).toBeGreaterThan(braceIndex);
        styleExpression = attributes.slice(braceIndex + 1, closeIndex).trim();
      }
      tags.push({ start, styleExpression });
      match = opener.exec(text);
    }
    return tags;
  };

  /** 解析 styles.<name> 在 StyleSheet.create({…}) 里的对象字面量文本。 */
  const styleBlockOf = (text: string, name: string): string => {
    const createIndex = text.search(/StyleSheet\.create\(\s*\{/);
    expect(createIndex).toBeGreaterThanOrEqual(0);
    const sheetOpen = text.indexOf('{', createIndex);
    const sheetClose = matchBalanced(text, sheetOpen);
    const sheet = text.slice(sheetOpen, sheetClose);
    const blockMatch = new RegExp(`\\b${name}\\s*:\\s*\\{`).exec(sheet);
    expect(blockMatch).not.toBeNull();
    const blockOpen = sheetOpen + (blockMatch!.index + blockMatch![0].length - 1);
    return text.slice(blockOpen, matchBalanced(text, blockOpen));
  };

  it.each(SCREENS)('%s', relativePath => {
    const file = path.resolve(__dirname, '..', relativePath);
    const text = stripComments(fs.readFileSync(file, 'utf8'));
    let verified = 0;

    for (const tag of contentColumnTags(text)) {
      if (!tag.styleExpression || !insideScrollView(text, tag.start)) {
        continue;
      }
      const named = /^styles\.(\w+)$/.exec(tag.styleExpression);
      const source = named
        ? styleBlockOf(text, named[1])
        : tag.styleExpression.startsWith('{')
          ? tag.styleExpression
          : undefined;
      // 无法静态解析就不放行:换一种写法等于绕过本契约。
      expect(source).toBeDefined();
      verified += 1;
      expect({
        file: relativePath,
        style: tag.styleExpression,
        offending: source!.match(
          /\b(paddingBottom|paddingVertical|padding)\s*:[^,}]*/,
        )?.[0],
      }).toEqual({ file: relativePath, style: tag.styleExpression, offending: undefined });
    }

    // 每个文件至少验到一处,防止解析失灵后整体空转。
    expect(verified).toBeGreaterThan(0);
  });
});
