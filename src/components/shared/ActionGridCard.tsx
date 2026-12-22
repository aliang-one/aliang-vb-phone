import React from 'react';
import {
  TouchableOpacity,
  Text,
  StyleSheet,
  View,
} from 'react-native';
import { useTheme } from '../../theme/useTheme';
import { IconBadge, IconName } from '../visual/IconBadge';

interface ActionGridCardProps {
  icon: IconName;
  title: string;
  subtitle: string;
  onPress: () => void;
  disabled?: boolean;
  accent?: boolean;
  /** Small count chip pinned to the trailing edge (session/repo counts etc).
   * Counts belong in a badge, not in the subtitle — subtitles stay verbs. */
  badge?: string;
  test?: 'primary' | 'secondary' | 'tertiary';
}

export const ActionGridCard: React.FC<ActionGridCardProps> = ({
  icon,
  title,
  subtitle,
  onPress,
  disabled = false,
  accent = false,
  badge,
}) => {
  const { theme, isDark } = useTheme();

  const bg = disabled
    ? isDark
      ? 'rgba(255,255,255,0.03)'
      : theme.colors.surfaceContainerHigh
    : isDark
    ? 'rgba(255,255,255,0.06)'
    : theme.colors.surfaceContainer;

  const borderCol = accent
    ? theme.colors.primary
    : isDark
    ? 'rgba(255,255,255,0.08)'
    : theme.colors.outlineVariant;

  const titleCol = disabled
    ? theme.colors.onSurfaceVariant
    : theme.colors.onSurface;

  const subCol = disabled
    ? theme.colors.onSurfaceVariant
    : theme.colors.onSurfaceVariant;

  const iconTone = disabled ? 'neutral' : accent ? 'primary' : 'primary';
  const iconFilled = accent && !disabled;

  return (
    <TouchableOpacity
      style={[
        styles.card,
        {
          backgroundColor: bg,
          borderColor: borderCol,
          borderRadius: theme.borderRadius.lg,
        },
        disabled && styles.disabled,
      ]}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.7}>
      {/* Vertical stack: full card width for text (three-across grid cells are
          narrow — a trailing badge would truncate the verb subtitle). The
          count chip floats top-right so it never steals text width. */}
      {badge ? (
        <View
          style={[
            styles.badge,
            {
              backgroundColor: isDark
                ? 'rgba(255,255,255,0.10)'
                : theme.colors.surfaceContainerHigh,
            },
          ]}>
          <Text style={[theme.typography.labelSm, { color: theme.colors.onSurfaceVariant }]}>
            {badge}
          </Text>
        </View>
      ) : null}
      <IconBadge
        name={icon}
        tone={iconTone}
        size={30}
        iconSize={15}
        filled={iconFilled}
      />
      <Text
        numberOfLines={1}
        style={[theme.typography.labelMd, { color: titleCol }, styles.title]}>
        {title}
      </Text>
      <Text
        numberOfLines={2}
        style={[theme.typography.labelSm, { color: subCol }, styles.sub]}>
        {subtitle}
      </Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  card: {
    flex: 1,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderWidth: 1,
    gap: 6,
    minWidth: 0,
  },
  disabled: {
    opacity: 0.45,
  },
  badge: {
    position: 'absolute',
    top: 6,
    right: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  title: {
    fontWeight: '600',
    letterSpacing: 0.3,
    fontSize: 11,
  },
  sub: {
    fontSize: 10,
    lineHeight: 13,
  },
});
