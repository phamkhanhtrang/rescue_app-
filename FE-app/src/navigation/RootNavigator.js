/**
 * RootNavigator.js
 * ---------------------------------------------------------------------------
 * Navigator gốc — Điểm điều hướng trung tâm của ứng dụng.
 *
 * Logic phân quyền:
 *   userRole === null      → AuthStack  (Chưa đăng nhập)
 *   userRole === 'CITIZEN' → CitizenStack (Người dân)
 *   userRole === 'RESCUER' → RescuerStack (Đội cứu hộ)
 *
 * Tích hợp OfflineBanner & OfflinePromptModal toàn cục dựa trên NetworkContext.
 * ---------------------------------------------------------------------------
 */

import React, { useState, useEffect, useCallback } from 'react';
import { View, ActivityIndicator, StyleSheet } from 'react-native';
import { NavigationContainer, useNavigationContainerRef } from '@react-navigation/native';
import usePushNotifications from '../hooks/usePushNotifications';

import { useAuth } from '../context/AuthContext';
import { useNetworkStatus } from '../context/NetworkContext';
import { syncOfflineQueueToBackend } from '../services/bleGridService';
import OfflineBanner from '../components/common/OfflineBanner';
import OfflinePromptModal from '../components/common/OfflinePromptModal';
import AuthStack from './AuthStack';
import CitizenStack from './CitizenStack';
import RescuerStack from './RescuerStack';

const LoadingScreen = () => (
  <View style={styles.loadingContainer}>
    <ActivityIndicator size="large" color="#B7131A" />
  </View>
);

const OFFLINE_SCREEN_NAMES = new Set(['OfflineModeScreen', 'RescuerOfflineScreen']);

const RootNavigator = () => {
  const { userRole, userInfo, isLoading } = useAuth();
  const { isOffline, justReconnected, isChecking, checkNow } = useNetworkStatus();
  const navigationRef = useNavigationContainerRef();
  const onReady = usePushNotifications(userInfo ? { ...userInfo, role: userRole } : null, navigationRef);

  const [promptDismissed, setPromptDismissed] = useState(false);

  // Reset trạng thái đóng modal & tự động đồng bộ hàng đợi BLE mỗi khi có mạng
  useEffect(() => {
    if (!isOffline) {
      setPromptDismissed(false);
      syncOfflineQueueToBackend();
    }
  }, [isOffline]);

  const navigateToOfflineMode = useCallback(() => {
    setPromptDismissed(true);
    if (!navigationRef.isReady()) return;

    if (userRole === 'RESCUER') {
      navigationRef.navigate('RescuerOfflineScreen');
    } else if (userRole === 'CITIZEN') {
      navigationRef.navigate('CitizenTabs', {
        screen: 'AlertsTab',
        params: { screen: 'OfflineModeScreen' },
      });
    } else {
      navigationRef.navigate('OfflineModeScreen');
    }
  }, [navigationRef, userRole]);

  if (isLoading) {
    return <LoadingScreen />;
  }

  const currentRouteName = navigationRef.isReady()
    ? navigationRef.getCurrentRoute()?.name
    : null;
  const alreadyOnOfflineScreen = OFFLINE_SCREEN_NAMES.has(currentRouteName);
  const showOfflineModal = isOffline && !promptDismissed && !alreadyOnOfflineScreen;

  return (
    <View style={styles.root}>
      <OfflineBanner
        isOffline={isOffline}
        justReconnected={justReconnected}
        onOpenOfflineMode={alreadyOnOfflineScreen ? undefined : navigateToOfflineMode}
      />

      <View style={styles.navContainer}>
        <NavigationContainer ref={navigationRef} onReady={onReady}>
          {userRole === 'CITIZEN' && <CitizenStack />}
          {userRole === 'RESCUER' && <RescuerStack />}
          {!['CITIZEN', 'RESCUER'].includes(userRole) && <AuthStack />}
        </NavigationContainer>
      </View>

      <OfflinePromptModal
        visible={showOfflineModal}
        isRescuer={userRole === 'RESCUER'}
        isChecking={isChecking}
        onSwitchToOfflineMode={navigateToOfflineMode}
        onRetry={checkNow}
        onDismiss={() => setPromptDismissed(true)}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  navContainer: {
    flex: 1,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },
});

export default RootNavigator;
