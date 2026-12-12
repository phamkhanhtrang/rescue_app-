import React from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNetworkStatus } from '../../context/NetworkContext';

export function useScreenTopInset() {
  const { top } = useSafeAreaInsets();
  const { isOffline, justReconnected } = useNetworkStatus();

  // The global connection banner already occupies the top safe inset.
  return isOffline || justReconnected ? 0 : top;
}

export default function ScreenSafeArea({ style, ...props }) {
  const paddingTop = useScreenTopInset();
  return <View {...props} style={[style, { paddingTop }]} />;
}
