import PasswordScreen from '../screens/auth/PasswordScreen';
import SOSRequestsScreen from '../screens/citizen/sos/SOSRequestsScreen';
/**
 * src/navigation/CitizenStack.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Navigator chính cho vai trò NGƯỜI DÂN (CITIZEN).
 *
 * Cấu trúc phân cấp:
 *
 *   CitizenStack (NativeStack)          ← Root stack
 *   ├── CitizenTabs (BottomTabs)        ← 4 tab chính
 *   │   ├── HomeTab    → HomeScreen
 *   │   ├── MapTab     → MapScreen
 *   │   ├── AlertsTab  → AlertsStack (NativeStack)
 *   │   │   ├── AlertsScreen            ← The Guardian Pulse
 *   │   │   ├── HistoryScreen           ← Signal History
 *   │   │   ├── CommunityVerifyScreen   ← Xác thực cộng đồng
 *   │   │   └── OfflineModeScreen       ← Chế độ offline
 *   │   └── ProfileTab → ProfileScreen
 *   │
 *   ├── SOSScreen        ← Modal slide-from-bottom (gửi SOS)
 *   └── SOSConfirmScreen ← Slide-from-right (xác nhận đã gửi)
 *
 * Lý do tách AlertsStack ra stack riêng:
 *   - CommunityVerify, History, Offline đều liên quan đến "alerts/news"
 *   - Giữ back navigation tự nhiên: Alerts → sub-screens → back → Alerts
 *   - Tránh xuất hiện tab bar khi đang ở SOSScreen (full-screen flow)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React from 'react';
import AlertDetailScreen from '../screens/AlertDetailScreen';
import NewsDetailScreen from '../screens/NewsDetailScreen';
import { View, Text, StyleSheet } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import renderRoleScreen from './RoleScreenLayout';

// ── Screens: Home ──────────────────────────────────────────────────────────
import HomeScreen           from '../screens/citizen/home/HomeScreen';

// ── Screens: SOS (full-screen flow, nằm trong root stack) ─────────────────
import SOSScreen            from '../screens/citizen/sos/SOSScreen';
import SOSConfirmScreen     from '../screens/citizen/sos/SOSConfirmScreen';
import SOSTrackingScreen    from '../screens/citizen/sos/SOSTrackingScreen';
import AnonymousSOSScreen   from '../screens/citizen/sos/AnonymousSOSScreen';

// ── Screens: Map ───────────────────────────────────────────────────────────
import MapScreen            from '../screens/citizen/map/MapScreen';

// ── Screens: Alerts & sub-screens ──────────────────────────────────────────
import AlertsScreen         from '../screens/citizen/alerts/AlertsScreen';
import CommunityVerifyScreen from '../screens/citizen/alerts/CommunityVerifyScreen';
import FieldReportScreen    from '../screens/citizen/alerts/FieldReportScreen';
import OfflineModeScreen    from '../screens/citizen/alerts/OfflineModeScreen';
import HistoryScreen        from '../screens/citizen/history/HistoryScreen';

// ── Screens: Profile ───────────────────────────────────────────────────────
import ProfileScreen        from '../screens/citizen/profile/ProfileScreen';

// ── Theme ──────────────────────────────────────────────────────────────────
import { COLORS, FONTS } from '../constants/citizen/theme';
import { P } from '../constants/palette';

// ─── Navigator factories ───────────────────────────────────────────────────────

const RootStack   = createNativeStackNavigator();
const Tab         = createBottomTabNavigator();
const AlertsStack = createNativeStackNavigator();

// ─── AlertsStack: Navigator con cho tab ALERTS ────────────────────────────────
// Bao gồm các màn hình liên quan đến cảnh báo, lịch sử, xác thực, offline.

const AlertsNavigator = () => (
  <AlertsStack.Navigator
    initialRouteName="AlertsScreen"
    screenOptions={{ headerShown: false }}
  >
    {/* Màn hình chính của tab ALERTS */}
    <AlertsStack.Screen name="AlertsScreen" component={AlertsScreen} />

    {/* Lịch sử tín hiệu SOS */}
    <AlertsStack.Screen name="HistoryScreen"         component={SOSRequestsScreen} />

    {/* Xác thực cộng đồng (navigate từ một AlertCard hoặc FieldReport) */}
    <AlertsStack.Screen
      name="CommunityVerifyScreen"
      component={CommunityVerifyScreen}
      options={{ animation: 'slide_from_right' }}
    />

    {/* Báo tình hình thực tế trên đường */}
    <AlertsStack.Screen
      name="FieldReportScreen"
      component={FieldReportScreen}
      options={{ animation: 'slide_from_right' }}
    />

    {/* Chế độ offline */}
    <AlertsStack.Screen
      name="OfflineModeScreen"
      component={OfflineModeScreen}
      options={{ animation: 'slide_from_right' }}
    />
  </AlertsStack.Navigator>
);

// ─── Tab Bar Icon (dùng emoji làm placeholder icon) ──────────────────────────
// TODO: Thay bằng @expo/vector-icons: MaterialIcons hoặc Ionicons

const TabIcon = ({ name, label, focused }) => (
  <View style={tabIconStyles.wrapper}>
    <MaterialCommunityIcons
      name={name}
      size={28}
      color={focused ? COLORS.action : COLORS.textSecondary}
      style={{ marginBottom: 0 }}
    />
    <Text
      style={[
        tabIconStyles.label,
        { color: focused ? COLORS.action : COLORS.textSecondary }
      ]}
      numberOfLines={1}
      ellipsizeMode="tail"
      adjustsFontSizeToFit
      minimumFontScale={0.85}
    >
      {label}
    </Text>
  </View>
);

const tabIconStyles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
    maxWidth: 80,
    paddingTop: 2,
    paddingBottom: 0,
    paddingHorizontal: 2,
  },
  label: {
    fontSize: FONTS.xs,
    fontWeight: FONTS.semiBold,
    maxWidth: 68,
    textAlign: 'center',
    includeFontPadding: false,
    lineHeight: 18,
  },
});

// ─── CitizenTabs: Bottom Tab Navigator ────────────────────────────────────────

const CitizenTabs = () => {
  const { bottom } = useSafeAreaInsets();
  return (
  <Tab.Navigator
    safeAreaInsets={{ left: 0, right: 0 }}
    screenOptions={{
      headerShown: false,
      tabBarShowLabel: false,
      tabBarIconStyle: { width: '100%', height: 46 },
      tabBarStyle: [tabBarStyles.bar, { height: 60 + bottom }],
      tabBarHideOnKeyboard: true,
    }}
  >
    <Tab.Screen
      name="HomeTab"
      component={HomeScreen}
      options={{
        tabBarIcon: ({ focused }) => (
          <TabIcon name="home-outline" label="Trang chủ" focused={focused} />
        ),
        tabBarAccessibilityLabel: 'Trang chủ',
      }}
    />
    <Tab.Screen
      name="MapTab"
      component={MapScreen}
      options={{
        tabBarIcon: ({ focused }) => (
          <TabIcon name="map-outline" label="Bản đồ" focused={focused} />
        ),
        tabBarAccessibilityLabel: 'Bản đồ',
      }}
    />
    <Tab.Screen
      name="AlertsTab"
      component={AlertsNavigator}
      options={{
        unmountOnBlur: true,
        tabBarIcon: ({ focused }) => (
          <TabIcon name="alert-circle-outline" label="Thông báo" focused={focused} />
        ),
        tabBarAccessibilityLabel: 'Thông báo',
      }}
    />
    <Tab.Screen
      name="ProfileTab"
      component={ProfileScreen}
      options={{
        tabBarIcon: ({ focused }) => (
          <TabIcon name="account-outline" label="Hồ sơ" focused={focused} />
        ),
        tabBarAccessibilityLabel: 'Hồ sơ',
      }}
    />
  </Tab.Navigator>
  );
};

// ─── Tab Bar Styles ───────────────────────────────────────────────────────────

const tabBarStyles = StyleSheet.create({
  bar: {
    backgroundColor: P.white, // Nền trắng
    borderTopWidth: 1,
    borderTopColor: P.slate200,
    // shadowColor: P.black, // Loại bỏ shadow cho tối giản
    // shadowOffset: { width: 0, height: -3 },
    // shadowOpacity: 0.06,
    // shadowRadius: 8,
    // elevation: 10,
  },
});

// ─── CitizenStack: Root Stack ─────────────────────────────────────────────────

const CitizenStack = () => (
  <RootStack.Navigator initialRouteName="CitizenTabs" screenOptions={{ headerShown: false }} screenLayout={renderRoleScreen}>

    {/* Tab navigator là màn hình mặc định */}
    <RootStack.Screen name="Password" component={PasswordScreen} options={{ headerShown: true, title: "Tài khoản & mật khẩu" }} />
    <RootStack.Screen name="SOSRequestsScreen" component={SOSRequestsScreen} />
    <RootStack.Screen name="CitizenTabs" component={CitizenTabs} />
    <RootStack.Screen name="AlertDetail" component={AlertDetailScreen} options={{ headerShown: true, title: 'Chi tiết thông báo' }} />
    <RootStack.Screen name="NewsDetail" component={NewsDetailScreen} options={{ headerShown: true, title: 'Chi tiết tin tức' }} />
    <RootStack.Screen name="FieldReportScreen" component={FieldReportScreen} options={{ animation: 'slide_from_right' }} />
    <RootStack.Screen name="CommunityVerifyScreen" component={CommunityVerifyScreen} options={{ animation: 'slide_from_right' }} />

    {/* ── SOS flow (full-screen, không có tab bar) ────────────────────────── */}
    <RootStack.Screen
      name="SOSScreen"
      component={SOSScreen}
      options={{
        animation: 'slide_from_bottom',
        presentation: 'modal',
        // gestureEnabled: true — cho phép swipe down để đóng
      }}
    />

    <RootStack.Screen
      name="SOSConfirmScreen"
      component={SOSConfirmScreen}
      options={{
        animation: 'slide_from_right',
        gestureEnabled: false,
      }}
    />

    <RootStack.Screen
      name="SOSTrackingScreen"
      component={SOSTrackingScreen}
      options={{ animation: 'slide_from_right' }}
    />

    <RootStack.Screen
      name="AnonymousSOSScreen"
      component={AnonymousSOSScreen}
      options={{ animation: 'slide_from_bottom' }}
    />

  </RootStack.Navigator>
);

export default CitizenStack;
