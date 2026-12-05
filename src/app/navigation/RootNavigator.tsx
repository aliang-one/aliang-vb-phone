import React, { useEffect, useRef } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import {
  createNativeStackNavigator,
  NativeStackNavigationProp,
} from '@react-navigation/native-stack';
import { RouteProp, useNavigation, useRoute } from '@react-navigation/native';
import { RootStackParamList } from './types';
import { MainTabNavigator } from './MainTabNavigator';
import { LoginScreen } from '../../screens/auth/LoginScreen';
import { DeviceCameraScannerScreen } from '../../screens/devices/DeviceCameraScannerScreen';
import { DeviceDetailScreen } from '../../screens/devices/DeviceDetailScreen';
import { PortMappingsScreen } from '../../screens/devices/PortMappingsScreen';
import { DeviceTerminalScreen } from '../../screens/devices/DeviceTerminalScreen';
import { ProjectScanScreen } from '../../screens/devices/ProjectScanScreen';
import { ProjectDetailScreen } from '../../screens/projects/ProjectDetailScreen';
import { ProjectPortsScreen } from '../../screens/projects/ProjectPortsScreen';
import { ProjectSettingsScreen } from '../../screens/projects/ProjectSettingsScreen';
import { FileBrowserScreen } from '../../screens/projects/FileBrowserScreen';
import { FileEditorScreen } from '../../screens/projects/FileEditorScreen';
import { ChangeReviewScreen } from '../../screens/projects/ChangeReviewScreen';
import { CreateVibeCodingScreen } from '../../screens/vibecoding/CreateVibeCodingScreen';
import { AgentSessionsScreen } from '../../screens/vibecoding/AgentSessionsScreen';
import { VibeCodingSessionScreen } from '../../screens/vibecoding/VibeCodingSessionScreen';
import { DrawingScreen } from '../../screens/DrawingScreen';
import { AsciiScreen } from '../../screens/AsciiScreen';
import { GoalDetailScreen } from '../../screens/vibecoding/GoalDetailScreen';
import { SessionSettingsScreen } from '../../screens/vibecoding/SessionSettingsScreen';
import { ApprovalCenterScreen } from '../../screens/operations/ApprovalCenterScreen';
import { EventStreamScreen } from '../../screens/operations/EventStreamScreen';
import { NotificationCenterScreen } from '../../screens/operations/NotificationCenterScreen';
import { ListenerPanelScreen } from '../../screens/operations/ListenerPanelScreen';
import { PreviewScreen } from '../../screens/preview/PreviewScreen';
import { AboutScreen } from '../../screens/settings/AboutScreen';
import { useControlCenterStore } from '../../store/controlCenterStore';
import type { TerminalCommandHistoryItem, TerminalSession } from '../../store/types';
import { useTheme } from '../../theme/useTheme';
import { useSessionStore } from '../../../stores/useSettingsStore';
import { usePresenceHeartbeat } from '../../hooks/usePresenceHeartbeat';
import { useIdleSessionDemoter } from '../../hooks/useIdleSessionDemoter';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';
import { SideRail } from '../../components/layout/SideRail';
import { navigationRef } from './navigationRef';
import { topRouteNameOf } from './navigationUiState';
import { useActiveTabStore } from './activeTabStore';
import type { MainTabName } from './tabMeta';
import type { NavigationState } from '@react-navigation/native';
import { isSessionInvalidError } from '../../api/sessionAuth';
import {
  FIRST_ONLINE_DEVICE_TARGET,
  type DebugDeviceTerminalTarget,
} from '../debugInitialProps';

const Stack = createNativeStackNavigator<RootStackParamList>();
type Navigation = NativeStackNavigationProp<RootStackParamList>;
type DebugDeviceTerminalRoute = RouteProp<
  RootStackParamList,
  'DebugDeviceTerminalBootstrap'
>;

// Immersive full-window screens that must not share the window with the rail
// (camera, canvas editors). Everything else keeps the rail on medium/wide.
const RAIL_HIDDEN_ROUTES: ReadonlySet<string> = new Set([
  'DeviceCameraScanner',
  'Drawing',
  'Ascii',
]);

type RootNavigatorProps = {
  debugDeviceTerminal?: DebugDeviceTerminalTarget;
};

const directoryFromCommand = (command?: string) => {
  const trimmed = command?.trim();
  return trimmed?.startsWith('cd ') ? trimmed.slice(3).trim() : undefined;
};

const targetDirectory = ({
  target,
  terminal,
  commandHint,
  authorizedDirectories,
}: {
  target: DebugDeviceTerminalTarget;
  terminal?: TerminalSession;
  commandHint?: TerminalCommandHistoryItem;
  authorizedDirectories: string[];
}) =>
  target.directory ??
  terminal?.directory ??
  directoryFromCommand(commandHint?.command) ??
  authorizedDirectories[0] ??
  '~';

const DebugDeviceTerminalBootstrap: React.FC = () => {
  const { theme } = useTheme();
  const navigation = useNavigation<Navigation>();
  const route = useRoute<DebugDeviceTerminalRoute>();
  const devices = useControlCenterStore(state => state.devices);
  const terminalSessions = useControlCenterStore(
    state => state.terminalSessions,
  );
  const terminalCommandHistory = useControlCenterStore(
    state => state.terminalCommandHistory,
  );
  const createTerminalSession = useControlCenterStore(
    state => state.createTerminalSession,
  );
  const serverMode = useControlCenterStore(state => state.serverMode);
  const target = route.params.target;
  const hasNavigatedRef = useRef(false);

  useEffect(() => {
    if (hasNavigatedRef.current || !serverMode) return;

    const device =
      target.deviceId === FIRST_ONLINE_DEVICE_TARGET || !target.deviceId
        ? devices.find(item => item.status === 'online') ?? devices[0]
        : devices.find(item => item.id === target.deviceId);

    if (!device) return;

    const targetTerminal = target.terminalId
      ? terminalSessions.find(
          item => item.id === target.terminalId && item.deviceId === device.id,
        )
      : undefined;
    const runningTerminal =
      targetTerminal ??
      terminalSessions.find(
        item => item.deviceId === device.id && item.status === 'running',
      );
    const commandHint = terminalCommandHistory[`device:${device.id}`]?.[0];
    const directory = targetDirectory({
      target,
      terminal: runningTerminal,
      commandHint,
      authorizedDirectories: device.authorizedDirectories,
    });

    if (!runningTerminal) {
      hasNavigatedRef.current = true;
      createTerminalSession(device.id, directory)
        .then(terminalId => {
          navigation.replace('DeviceTerminal', {
            deviceId: device.id,
            directory,
            terminalId,
          });
        })
        .catch(error => {
          console.warn('[navigation] Debug terminal bootstrap failed:', error);
          navigation.replace('DeviceDetail', { deviceId: device.id });
        });
      return;
    }

    hasNavigatedRef.current = true;
    navigation.replace('DeviceTerminal', {
      deviceId: device.id,
      directory,
      terminalId: runningTerminal.id,
    });
  }, [
    devices,
    createTerminalSession,
    navigation,
    terminalCommandHistory,
    serverMode,
    target,
    target.deviceId,
    target.directory,
    target.terminalId,
    terminalSessions,
  ]);

  return (
    <View style={[styles.loading, { backgroundColor: theme.colors.background }]}>
      <ActivityIndicator color={theme.colors.primary} />
    </View>
  );
};

export const RootNavigator = ({ debugDeviceTerminal }: RootNavigatorProps) => {
  const { theme } = useTheme();
  const hasHydrated = useSessionStore(state => state.hasHydrated);
  const token = useSessionStore(state => state.token);
  const restoreUser = useSessionStore(state => state.restoreUser);
  const serverMode = useControlCenterStore(state => state.serverMode);
  const initializeFromServer = useControlCenterStore(
    state => state.initializeFromServer,
  );
  const syncingRef = useRef(false);
  // iPad / wide-window shell: a side rail replaces the bottom tab bar and
  // stays visible across pushed detail screens (see SideRail). The rail is
  // composed through the navigator's `layout` prop so it gets the live root
  // state without a hook (useNavigationState only works inside a navigator).
  // The highlighted tab comes from the tab navigator itself (activeTabStore):
  // the root state's nested snapshot goes stale when tabs switch while a
  // detail screen is pushed on top.
  const { hasRail } = useResponsiveLayout();
  const activeTab = useActiveTabStore(store => store.activeTab);
  const handleRailSelect = (tab: MainTabName) => {
    if (!navigationRef.isReady()) {
      return;
    }
    const state = navigationRef.getRootState() as NavigationState | undefined;
    const onMainTabs = state?.routes[state.index]?.name === 'MainTabs';
    if (activeTab === tab && onMainTabs) {
      return;
    }
    navigationRef.navigate('MainTabs', { screen: tab });
  };
  // Foreground re-sync safety net. WS has no replay buffer and React Native
  // keeps the socket "connected" across a background suspension (no onclose/
  // onopen), so a backend restart while the app was backgrounded leaves the
  // phone on a stale snapshot — device shows offline forever even though the
  // agent reconnected (admin shows online). On every background→foreground hop
  // this pulls a fresh snapshot (device online) and re-establishes presence.
  // Self-guards on serverMode, so it's safe to mount unconditionally at the root.
  usePresenceHeartbeat();
  // Bounds resident AI-session memory: demotes sessions the user isn't viewing
  // when the app backgrounds and on a coarse interval. Self-guards on serverMode.
  useIdleSessionDemoter();
  const initialRouteName =
    token && debugDeviceTerminal
      ? 'DebugDeviceTerminalBootstrap'
      : token
      ? 'MainTabs'
      : 'Login';

  useEffect(() => {
    if (!hasHydrated || !token || serverMode || syncingRef.current) return;

    syncingRef.current = true;
    // Retry the snapshot/WS init a few times on transient failure. A single
    // failed initializeFromServer used to strand the app "logged in but no
    // data" until the user killed the app or re-logged in — common right
    // after a reinstall/rebuild when the platform service was mid-restart.
    // Auth failures propagate immediately (the session is torn down centrally
    // → token clears → this effect re-runs and renders Login).
    const MAX_INIT_ATTEMPTS = 3;
    const INIT_BACKOFF_MS = 2000;
    const runInitWithRetry = (attempt: number): Promise<void> =>
      initializeFromServer(token).catch(error => {
        if (isSessionInvalidError(error)) throw error;
        if (attempt < MAX_INIT_ATTEMPTS) {
          return new Promise<void>(resolve => {
            setTimeout(() => resolve(), INIT_BACKOFF_MS);
          }).then(() => runInitWithRetry(attempt + 1));
        }
        throw error;
      });

    restoreUser()
      .then(() => runInitWithRetry(1))
      .catch(error => {
        // A dead/expired session is already torn down centrally (token cleared →
        // this effect re-runs and renders Login). Don't log it as a scary
        // failure. Only transient errors (network/server) are worth a warning.
        if (isSessionInvalidError(error)) {
          return;
        }
        console.warn('[navigation] Platform auto-connect failed:', error);
      })
      .finally(() => {
        syncingRef.current = false;
      });
  }, [hasHydrated, initializeFromServer, restoreUser, serverMode, token]);

  if (!hasHydrated) {
    return (
      <View style={[styles.loading, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator color={theme.colors.primary} />
      </View>
    );
  }

  return (
    <Stack.Navigator
      screenOptions={{ headerShown: false, freezeOnBlur: true }}
      initialRouteName={initialRouteName}
      // Render prop (not a component definition): recomposes the navigator's
      // own children with the side rail, using the live root state it receives.
      // eslint-disable-next-line react/no-unstable-nested-components
      layout={({ state, children }) => {
        const showRail =
          Boolean(token) &&
          hasRail &&
          !RAIL_HIDDEN_ROUTES.has(topRouteNameOf(state) ?? '');
        return (
          <View style={styles.shell}>
            {showRail ? (
              <SideRail activeTab={activeTab} onSelect={handleRailSelect} />
            ) : null}
            <View style={styles.shellContent}>{children}</View>
          </View>
        );
      }}>
      {!token ? (
        <Stack.Screen name="Login" component={LoginScreen} />
      ) : (
        <>
          {debugDeviceTerminal ? (
            <Stack.Screen
              name="DebugDeviceTerminalBootstrap"
              component={DebugDeviceTerminalBootstrap}
              initialParams={{ target: debugDeviceTerminal }}
            />
          ) : null}
          <Stack.Screen name="MainTabs" component={MainTabNavigator} />
          <Stack.Screen name="DeviceCameraScanner" component={DeviceCameraScannerScreen} />
          <Stack.Screen name="DeviceDetail" component={DeviceDetailScreen} />
          <Stack.Screen name="PortMappings" component={PortMappingsScreen} />
          <Stack.Screen name="DeviceTerminal" component={DeviceTerminalScreen} />
          <Stack.Screen name="ProjectScan" component={ProjectScanScreen} />
          <Stack.Screen name="ProjectDetail" component={ProjectDetailScreen} />
          <Stack.Screen name="ProjectPorts" component={ProjectPortsScreen} />
          <Stack.Screen name="ProjectSettings" component={ProjectSettingsScreen} />
          <Stack.Screen name="FileBrowser" component={FileBrowserScreen} />
          <Stack.Screen name="FileEditor" component={FileEditorScreen} />
          <Stack.Screen name="ChangeReview" component={ChangeReviewScreen} />
          <Stack.Screen name="CreateVibeCoding" component={CreateVibeCodingScreen} />
          <Stack.Screen name="AgentSessions" component={AgentSessionsScreen} />
          <Stack.Screen name="VibeCodingSession" component={VibeCodingSessionScreen} />
          <Stack.Screen name="Drawing" component={DrawingScreen} />
          <Stack.Screen name="Ascii" component={AsciiScreen} />
          <Stack.Screen name="GoalDetail" component={GoalDetailScreen} />
          <Stack.Screen name="SessionSettings" component={SessionSettingsScreen} />
          <Stack.Screen name="EventStream" component={EventStreamScreen} />
          <Stack.Screen name="ApprovalCenter" component={ApprovalCenterScreen} />
          <Stack.Screen name="NotificationCenter" component={NotificationCenterScreen} />
          <Stack.Screen name="ListenerPanel" component={ListenerPanelScreen} />
          <Stack.Screen name="Preview" component={PreviewScreen} />
          <Stack.Screen name="About" component={AboutScreen} />
        </>
      )}
    </Stack.Navigator>
  );
};

const styles = StyleSheet.create({
  shell: {
    flex: 1,
    flexDirection: 'row',
  },
  shellContent: {
    flex: 1,
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
