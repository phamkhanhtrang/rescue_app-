import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNetworkStatus } from '../../context/NetworkContext';
import { P } from '../../constants/palette';

/** Biểu tượng trên header, chỉ hiện khi máy thật sự mất mạng. */
export default function OfflineIndicator() {
  const { isOffline } = useNetworkStatus();
  if (!isOffline) return null;
  return (
    <View style={styles.wrap} accessible accessibilityLabel="Đang mất kết nối mạng">
      <Ionicons name="cloud-offline" size={20} color={P.amber600} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center' },
});
