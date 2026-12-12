/**
 * src/components/common/OfflinePromptModal.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Modal thông báo khi mất kết nối Internet hoàn toàn, gợi ý 1 chạm chuyển sang
 * Phao Bluetooth (hoặc Radar BLE cho Đội cứu hộ), thử lại hoặc xem tiếp dữ liệu.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React from 'react';
import {
  Modal, View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, ScrollView,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';

const OfflinePromptModal = ({
  visible,
  isRescuer = false,
  isChecking = false,
  onSwitchToOfflineMode,
  onRetry,
  onDismiss,
}) => {
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onDismiss}
    >
      <View style={styles.overlay}>
        <ScrollView style={styles.card} contentContainerStyle={styles.cardContent}>
          <View style={styles.iconCircle}>
            <MaterialCommunityIcons name="wifi-off" size={32} color="#0284C7" />
          </View>

          <Text style={styles.title}>Mất kết nối Internet</Text>
          <Text style={styles.desc}>
            {isRescuer
              ? 'Không có sóng 4G/Wi-Fi. Bạn vẫn có thể bật Radar Bluetooth để quét tín hiệu SOS của nạn nhân trong phạm vi 10–30m.'
              : 'Không có sóng 4G/Wi-Fi. Bạn vẫn có thể bật Phao cứu sinh Bluetooth để phát tín hiệu cầu cứu tới đội cứu hộ trong 10–30m.'}
          </Text>

          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={onSwitchToOfflineMode}
            activeOpacity={0.88}
          >
            <MaterialCommunityIcons name="bluetooth-audio" size={20} color="#FFFFFF" />
            <Text style={styles.primaryBtnText}>
              {isRescuer ? 'Mở Radar Bluetooth (Offline)' : 'Chuyển sang Phao Bluetooth'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.retryBtn}
            onPress={onRetry}
            disabled={isChecking}
            activeOpacity={0.8}
          >
            {isChecking ? (
              <ActivityIndicator size="small" color="#0F172A" />
            ) : (
              <MaterialCommunityIcons name="refresh" size={18} color="#0F172A" />
            )}
            <Text style={styles.retryBtnText}>
              {isChecking ? 'Đang kiểm tra mạng...' : 'Thử kết nối lại'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.dismissBtn}
            onPress={onDismiss}
            activeOpacity={0.7}
          >
            <Text style={styles.dismissText}>Tiếp tục xem dữ liệu đã lưu</Text>
          </TouchableOpacity>
        </ScrollView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    maxHeight: '100%',
    flexGrow: 0,
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 14,
  },
  cardContent: { padding: 22, alignItems: 'center' },
  iconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: '#E0F2FE',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
    marginBottom: 8,
    textAlign: 'center',
  },
  desc: {
    fontSize: 13.5,
    color: '#475569',
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 20,
  },
  primaryBtn: {
    width: '100%',
    backgroundColor: '#0284C7',
    borderRadius: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 10,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontSize: 14.5,
    fontWeight: '800',
  },
  retryBtn: {
    width: '100%',
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  retryBtnText: {
    color: '#0F172A',
    fontSize: 14,
    fontWeight: '700',
  },
  dismissBtn: {
    marginTop: 14,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  dismissText: {
    color: '#64748B',
    fontSize: 13,
    fontWeight: '600',
  },
});

export default OfflinePromptModal;
