import type { IconName } from '../../components/visual/IconBadge';
import type { MainTabParamList } from './types';

export type MainTabName = keyof MainTabParamList;

export const MAIN_TABS: readonly MainTabName[] = [
  'Dashboard',
  'Devices',
  'VibeCoding',
  'Account',
] as const;

export const tabIcons: Record<MainTabName, IconName> = {
  Dashboard: 'home',
  Devices: 'device',
  VibeCoding: 'agent',
  Account: 'user',
};

export const tabLabels: Record<MainTabName, string> = {
  Dashboard: 'HOME',
  Devices: 'DEVICES',
  VibeCoding: 'VIBE',
  Account: 'ME',
};
