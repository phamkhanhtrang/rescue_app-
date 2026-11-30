/**
 * src/screens/auth/WelcomeScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Màn hình Chào mừng — Tối giản 3 tầng rõ ràng:
 *  1. Nhận diện thương hiệu & trạng thái tổng đài gọn nhẹ
 *  2. Khối khẩn cấp: 1 nút SOS Hero + 2 nút phụ (Phao BLE Offline / Tra cứu SOS)
 *  3. Đăng nhập: 1 nút chính Người dân + liên kết tinh tế cho Đội cứu hộ
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
  SafeAreaView, Animated, StatusBar,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useNetworkStatus } from '../../context/NetworkContext';

const C = {
  bg: '#0B1220',
  surface: '#131F33',
  surfaceBorder: 'rgba(255,255,255,0.09)',
  primary: '#B7131A',
  primaryBorder: '#DC2626',
  blue: '#1D4ED8',
  sky: '#38BDF8',
  green: '#22C55E',
  white: '#FFFFFF',
  textDim: 'rgba(255,255,255,0.62)',
  textMuted: 'rgba(255,255,255,0.4)',
};

const WelcomeScreen = ({ navigation }) => {
  const { isOffline } = useNetworkStatus();
  const logoScale = useRef(new Animated.Value(0.85)).current;
  const logoOpacity = useRef(new Animated.Value(0)).current;
  const contentY = useRef(new Animated.Value(28)).current;
  const contentOpacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.parallel([
        Animated.spring(logoScale, { toValue: 1, useNativeDriver: true, tension: 70, friction: 9 }),
        Animated.timing(logoOpacity, { toValue: 1, duration: 350, useNativeDriver: true }),
      ]),
      Animated.parallel([
        Animated.spring(contentY, { toValue: 0, useNativeDriver: true, tension: 85, friction: 11 }),
        Animated.timing(contentOpacity, { toValue: 1, duration: 300, useNativeDriver: true }),
      ]),
    ]).start();
  }, []);

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />

      <View style={styles.bgCircle1} />
      <View style={styles.bgCircle2} />

      {/* ── Tầng 1: Thương hiệu & Trạng thái ───────────────────────────── */}
      <Animated.View
        style={[
          styles.heroHeader,
          { opacity: logoOpacity, transform: [{ scale: logoScale }] },
        ]}
      >
        <TouchableOpacity
          style={styles.shieldOuter}
          onLongPress={__DEV__ ? () => navigation.navigate('RescuerOfflineScreen', { testBypass: true }) : undefined}
          delayLongPress={600}
          activeOpacity={0.85}
          accessibilityLabel={__DEV__ ? 'Nhấn giữ để mở nhanh Radar Bluetooth (Test)' : 'Biểu tượng Cứu trợ 24/7'}
        >
          <View style={styles.shieldInner}>
            <MaterialCommunityIcons name="shield-check" size={32} color={C.white} />
          </View>
        </TouchableOpacity>
        <Text style={styles.brandName}>CỨU TRỢ 24/7</Text>
        <Text style={styles.tagline}>Hỗ trợ khẩn cấp bão lũ & thiên tai</Text>

        <View style={[styles.livePill, isOffline && styles.offlinePill]}>
          <View style={[styles.liveDot, isOffline && { backgroundColor: C.sky }]} />
          <Text style={[styles.liveText, isOffline && { color: C.sky }]}>
            {isOffline ? 'Mất mạng · Sẵn sàng Phao Bluetooth' : 'Tổng đài cứu hộ sẵn sàng'}
          </Text>
        </View>
      </Animated.View>

      {/* ── Tầng 2 & 3: Khẩn cấp + Đăng nhập ───────────────────────────── */}
      <Animated.View
        style={[
          styles.mainSection,
          { opacity: contentOpacity, transform: [{ translateY: contentY }] },
        ]}
      >
        {/* Nút SOS chính (Không cần đăng nhập) */}
        <TouchableOpacity
          style={styles.sosHeroBtn}
          onPress={() => navigation.navigate('AnonymousSOSScreen')}
          activeOpacity={0.88}
          accessibilityLabel="Gửi SOS khẩn cấp không cần đăng nhập"
        >
          <View style={styles.sosHeroIcon}>
            <MaterialCommunityIcons name="bell-ring" size={26} color={C.white} />
          </View>
          <View style={styles.flex1}>
            <Text style={styles.sosHeroTitle}>GỬI SOS KHẨN CẤP</Text>
            <Text style={styles.sosHeroDesc}>
              Không cần đăng nhập · Gửi GPS tới tổng đài ngay
            </Text>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={24} color="#FECACA" />
        </TouchableOpacity>

        {/* 2 nút phụ gọn nhẹ: Phao BLE Offline & Tra cứu SOS */}
        <View style={styles.quickRow}>
          <TouchableOpacity
            style={[styles.quickBtn, isOffline && styles.quickBtnHighlight]}
            onPress={() => navigation.navigate('OfflineModeScreen')}
            activeOpacity={0.85}
            accessibilityLabel="Phao cứu sinh Bluetooth khi mất mạng"
          >
            <View style={[styles.quickIconBox, { backgroundColor: 'rgba(56,189,248,0.14)' }]}>
              <MaterialCommunityIcons name="bluetooth-audio" size={20} color={C.sky} />
            </View>
            <View style={styles.flex1}>
              <Text style={styles.quickTitle}>Phao Bluetooth</Text>
              <Text style={styles.quickSub}>Khi mất 4G / Wi-Fi</Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.quickBtn}
            onPress={() => navigation.navigate('SOSRequestsScreen')}
            activeOpacity={0.85}
            accessibilityLabel="Tra cứu các yêu cầu SOS đã gửi"
          >
            <View style={[styles.quickIconBox, { backgroundColor: 'rgba(255,255,255,0.08)' }]}>
              <MaterialCommunityIcons name="history" size={20} color={C.white} />
            </View>
            <View style={styles.flex1}>
              <Text style={styles.quickTitle}>Tra cứu SOS</Text>
              <Text style={styles.quickSub}>Yêu cầu đã gửi</Text>
            </View>
          </TouchableOpacity>
        </View>

        {/* Đường phân cách Đăng nhập */}
        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerLabel}>ĐĂNG NHẬP TÀI KHOẢN</Text>
          <View style={styles.dividerLine} />
        </View>

        {/* Nút Đăng nhập Người dân */}
        <TouchableOpacity
          style={styles.citizenBtn}
          onPress={() => navigation.navigate('CitizenLogin')}
          activeOpacity={0.88}
          accessibilityLabel="Đăng nhập với vai trò Người dân"
        >
          <View style={styles.citizenIconBox}>
            <MaterialCommunityIcons name="account-outline" size={22} color={C.blue} />
          </View>
          <View style={styles.flex1}>
            <Text style={styles.citizenTitle}>Đăng nhập Người dân</Text>
            <Text style={styles.citizenSub}>Theo dõi cảnh báo & hồ sơ y tế</Text>
          </View>
          <MaterialCommunityIcons name="chevron-right" size={22} color="#64748B" />
        </TouchableOpacity>

        {/* Liên kết tinh tế cho Đội cứu hộ */}
        <TouchableOpacity
          style={styles.rescuerLinkBtn}
          onPress={() => navigation.navigate('RescuerLogin')}
          activeOpacity={0.75}
          accessibilityLabel="Đăng nhập với vai trò Đội cứu hộ"
        >
          <MaterialCommunityIcons name="shield-account-outline" size={16} color={C.textDim} />
          <Text style={styles.rescuerLinkText}>
            Bạn là Lực lượng Cứu hộ? <Text style={styles.rescuerLinkHighlight}>Đăng nhập tại đây ›</Text>
          </Text>
        </TouchableOpacity>
      </Animated.View>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: C.bg,
    justifyContent: 'space-between',
  },
  flex1: { flex: 1 },
  bgCircle1: {
    position: 'absolute',
    width: 340,
    height: 340,
    borderRadius: 170,
    backgroundColor: 'rgba(183,19,26,0.08)',
    top: -110,
    right: -90,
  },
  bgCircle2: {
    position: 'absolute',
    width: 280,
    height: 280,
    borderRadius: 140,
    backgroundColor: 'rgba(29,78,216,0.07)',
    bottom: 20,
    left: -90,
  },

  // Tầng 1
  heroHeader: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingTop: 16,
    gap: 8,
  },
  shieldOuter: {
    width: 82,
    height: 82,
    borderRadius: 24,
    backgroundColor: 'rgba(183,19,26,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(183,19,26,0.35)',
    marginBottom: 4,
  },
  shieldInner: {
    width: 60,
    height: 60,
    borderRadius: 16,
    backgroundColor: C.primary,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: C.primary,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.45,
    shadowRadius: 12,
    elevation: 10,
  },
  brandName: {
    fontSize: 30,
    fontWeight: '900',
    color: C.white,
    letterSpacing: 3,
  },
  tagline: {
    fontSize: 14,
    color: C.textDim,
    textAlign: 'center',
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 6,
    backgroundColor: 'rgba(34,197,94,0.12)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: 'rgba(34,197,94,0.28)',
  },
  offlinePill: {
    backgroundColor: 'rgba(56,189,248,0.14)',
    borderColor: 'rgba(56,189,248,0.38)',
  },
  liveDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: C.green,
  },
  liveText: {
    color: '#4ADE80',
    fontSize: 12,
    fontWeight: '600',
  },

  // Tầng 2 & 3
  mainSection: {
    paddingHorizontal: 20,
    paddingBottom: 72,
    gap: 12,
  },
  sosHeroBtn: {
    backgroundColor: C.primary,
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 18,
    gap: 14,
    borderWidth: 1,
    borderColor: C.primaryBorder,
    shadowColor: C.primary,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.42,
    shadowRadius: 16,
    elevation: 10,
  },
  sosHeroIcon: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sosHeroTitle: {
    fontSize: 17,
    fontWeight: '900',
    color: C.white,
    letterSpacing: 0.4,
  },
  sosHeroDesc: {
    fontSize: 12.5,
    color: '#FEE2E2',
    marginTop: 3,
  },

  quickRow: {
    flexDirection: 'row',
    gap: 10,
  },
  quickBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: C.surface,
    borderRadius: 14,
    padding: 12,
    borderWidth: 1,
    borderColor: C.surfaceBorder,
  },
  quickBtnHighlight: {
    borderColor: '#38BDF8',
    backgroundColor: 'rgba(2,132,199,0.22)',
  },
  quickIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: C.white,
  },
  quickSub: {
    fontSize: 11,
    color: C.textMuted,
    marginTop: 1,
  },

  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 6,
    marginBottom: 2,
    gap: 12,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  dividerLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: C.textMuted,
    letterSpacing: 1.2,
  },

  citizenBtn: {
    backgroundColor: C.white,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    paddingHorizontal: 16,
    gap: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 10,
    elevation: 4,
  },
  citizenIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  citizenTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: '#0F172A',
  },
  citizenSub: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },

  rescuerLinkBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
  },
  rescuerLinkText: {
    fontSize: 13,
    color: C.textDim,
  },
  rescuerLinkHighlight: {
    color: '#FCA5A5',
    fontWeight: '700',
  },
});

export default WelcomeScreen;
