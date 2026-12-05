import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { CONTENT_MAX_WIDTH } from '../../theme/layout';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';

interface ContentColumnProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Overrides the tier default (CONTENT_MAX_WIDTH) for this column. */
  maxWidth?: number;
}

/**
 * Single readable content column. On phones it is a plain View (the phone
 * layout is unchanged); on medium/wide an outer box centres itself and caps
 * its width, and the caller's style (padding, margins) applies to an inner
 * view so horizontal margins can never push the box past the cap.
 */
export const ContentColumn: React.FC<ContentColumnProps> = ({
  children,
  style,
  maxWidth,
}) => {
  const { tier } = useResponsiveLayout();
  if (tier === 'compact') {
    return <View style={style}>{children}</View>;
  }
  const defaultMaxWidth =
    tier === 'wide' ? CONTENT_MAX_WIDTH.wide : CONTENT_MAX_WIDTH.medium;
  return (
    <View style={[styles.column, { maxWidth: maxWidth ?? defaultMaxWidth }]}>
      <View style={style}>{children}</View>
    </View>
  );
};

const styles = StyleSheet.create({
  column: {
    width: '100%',
    alignSelf: 'center',
  },
});
