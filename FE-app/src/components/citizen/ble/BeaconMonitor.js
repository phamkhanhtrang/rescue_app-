/**
 * Theo dõi phao Bluetooth trên toàn app: khi người dùng đang ở màn khác vẫn thấy phao còn bật,
 * tắt được còi và trả lời được khi đội báo đã cứu.
 */

import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import CustomModal from '../../common/CustomModal';
import {
  answerRescueClaim,
  dismissCitizenPing,
  getCitizenBeaconState,
  restoreCitizenBeacon,
  subscribeToBeaconChange,
} from '../../../services/bleGridService';
import { P } from '../../../constants/palette';

const BeaconMonitor = ({ canRestore, hideBar, onOpen }) => {
  const insets = useSafeAreaInsets();
  const [beacon, setBeacon] = useState(getCitizenBeaconState);

  useEffect(() => subscribeToBeaconChange(setBeacon), []);

  // App bị đóng khi phao còn bật: phát lại ngay khi mở app, không chờ vào màn phao.
  useEffect(() => {
    if (canRestore) restoreCitizenBeacon();
  }, [canRestore]);

  const { ping, fault, rescueClaim } = beacon;
  const tone = ping ? styles.ping : fault ? styles.fault : styles.normal;
  const text = ping
    ? 'Cứu hộ đang ở rất gần bạn'
    : fault
      ? `Phao chưa phát được: ${fault}`
      : 'Phao Bluetooth đang phát';

  return (
    <>
      {beacon.isActive && !hideBar && (
        <View style={[styles.bar, tone, { paddingBottom: Math.max(insets.bottom, 10) }]}>
          <MaterialCommunityIcons name={ping ? 'bullhorn' : fault ? 'alert-outline' : 'broadcast'} size={20} color={P.white} />
          <Text style={styles.text} numberOfLines={2} accessibilityLiveRegion="polite">{text}</Text>
          {ping && (
            <TouchableOpacity style={styles.btn} onPress={dismissCitizenPing} accessibilityRole="button">
              <Text style={styles.btnText}>{ping.muted ? 'Đã biết' : 'Tắt còi'}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.btn} onPress={onOpen} accessibilityRole="button">
            <Text style={styles.btnText}>Mở phao</Text>
          </TouchableOpacity>
        </View>
      )}
      <CustomModal
        visible={!!rescueClaim}
        type="confirm"
        title="Bạn đã được cứu an toàn chưa?"
        message="Máy vừa nhận tín hiệu báo đội cứu hộ đã cứu bạn. Chỉ tắt phao khi bạn thật sự đã an toàn."
        confirmText="Đã an toàn, tắt phao"
        cancelText="Chưa, vẫn cần cứu"
        onConfirm={() => answerRescueClaim(true)}
        onCancel={() => answerRescueClaim(false)}
      />
    </>
  );
};

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  normal: { backgroundColor: P.slate800 },
  fault: { backgroundColor: P.amber700 },
  ping: { backgroundColor: P.red600 },
  text: { flex: 1, color: P.white, fontSize: 14, fontWeight: '600' },
  btn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 8,
    backgroundColor: 'rgba(0,0,0,0.25)',
  },
  btnText: { color: P.white, fontSize: 14, fontWeight: '700' },
});

export default BeaconMonitor;
