import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/useTheme';
import { RAIL_WIDTH } from '../../theme/layout';
import { IconBadge } from '../visual/IconBadge';
import { tabIcons, tabLabels, type MainTabName } from '../../app/navigation/tabMeta';

interface SideRailProps {
  activeTab: MainTabName | null;
  onSelect: (tab: MainTabName) => void;
}

/**
 * Vertical tab rail that replaces the bottom tab bar on medium/wide layouts
 * (iPad, wide windows). Mounted at the root so it persists across pushed
 * detail screens; the active tab is derived from the navigation state.
 */
export const SideRail: React.FC<SideRailProps> = ({ activeTab, onSelect }) => {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.rail,
        {
          width: RAIL_WIDTH,
          paddingTop: insets.top + 8,
          paddingBottom: Math.max(insets.bottom, 12),
          backgroundColor: theme.colors.surface,
          borderRightColor: theme.colors.outlineVariant,
        },
      ]}>
      {(Object.keys(tabIcons) as MainTabName[]).map(name => {
        const focused = activeTab === name;
        return (
          <TouchableOpacity
            key={name}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={tabLabels[name]}
            activeOpacity={0.7}
            onPress={() => onSelect(name)}
            style={[
              styles.item,
              focused ? { backgroundColor: `${theme.colors.primary}1A` } : null,
            ]}>
            <IconBadge
              name={tabIcons[name]}
              tone={focused ? 'primary' : 'neutral'}
              size={34}
              iconSize={18}
              filled={focused}
            />
            <Text
              style={[
                theme.typography.labelCaps,
                styles.label,
                { color: focused ? theme.colors.primary : theme.colors.onSurfaceVariant },
              ]}
              numberOfLines={1}>
              {tabLabels[name]}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  rail: {
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  item: {
    height: 64,
    marginHorizontal: 8,
    marginTop: 4,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  label: {
    fontSize: 10,
    opacity: 0.75,
  },
});
