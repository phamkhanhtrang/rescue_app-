import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import React from 'react';
import {
  View, Text, StyleSheet, ScrollView,
  TouchableOpacity, RefreshControl
} from 'react-native';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import { readableContent } from '../../../constants/layout';
import * as Location from 'expo-location';
import { useFocusEffect } from '@react-navigation/native';

import SentinelHeader from '../../../components/citizen/common/SentinelHeader';
import AlertCard from '../../../components/citizen/alerts/AlertCard';
import CustomModal from '../../../components/common/CustomModal';
import { COLORS, FONTS, SPACING, RADIUS, SHADOWS, LAYOUT } from '../../../constants/citizen/theme';

import API from '../../../services/api';
import useLiveRefresh from '../../../hooks/useLiveRefresh';
import { isEmergencyAlert, isSystemNotification, activeAlerts, setAlertLocation } from '../../../services/alertPolicy';
import { registerPushDevice } from '../../../services/pushSession';

const AlertsScreen = ({ navigation }) => {
  const [activeTab, setActiveTab] = React.useState('official'); // 'official' | 'system'
  const [alerts, setAlerts] = React.useState([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState('');

  // Tọa độ GPS người dùng (null nếu chưa lấy được)
  const [userLocation, setUserLocation] = React.useState(null);

  // Phân loại: Cảnh báo & Chỉ đạo (từ Ban chỉ huy / Admin) vs Hệ thống (hoạt động cá nhân, SOS, cảnh báo tài khoản)
  const officialAlerts = alerts.filter((a) => !isSystemNotification(a));
  const unreadOfficialCount = officialAlerts.filter((a) => !a.is_read).length;
  const unreadOfficialEmergencyCount = officialAlerts.filter((a) => !a.is_read && isEmergencyAlert(a)).length;
  const systemAlerts = alerts.filter(isSystemNotification);
  const unreadSystemCount = systemAlerts.filter((a) => !a.is_read).length;
  const displayedAlerts = activeTab === 'official' ? officialAlerts : systemAlerts;

  // Lấy tọa độ GPS thật khi màn hình mount
  useFocusEffect(React.useCallback(() => {
    let mounted = true;
    let watcher;
    const update = loc => {
      if (!mounted) return;
      const location = { lat: loc.coords.latitude, lng: loc.coords.longitude };
      setUserLocation({ ...location, at: Date.now() });
      setAlertLocation(location);
      registerPushDevice().catch(() => { });
    };
    (async () => {
      try {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status === 'granted') {
          const last = await Location.getLastKnownPositionAsync().catch(() => null);
          if (last) update(last);
          const loc = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.Balanced,
          });
          update(loc);
          if (!mounted) return;
          watcher = await Location.watchPositionAsync({ accuracy: Location.Accuracy.Balanced, timeInterval: 60000, distanceInterval: 100 }, update);
          if (!mounted) watcher.remove();
        } else if (mounted) {
          setUserLocation(null);
          setAlertLocation(null);
        }
      } catch (e) {
        console.log('Không lấy được GPS:', e);
      }
    })();
    return () => { mounted = false; watcher?.remove(); };
  }, []));

  const loadAlerts = React.useCallback(async (isCurrent) => {
    try {
      const params = {
        tab: 'nearby', // Tự động lấy cả cảnh báo khu vực theo GPS/địa chỉ và thông báo toàn hệ thống
        is_active: 'true',
      };

      // Gửi tọa độ GPS lên backend nếu đã lấy được
      if (userLocation && Date.now() - userLocation.at < 15 * 60 * 1000) {
        params.lat = userLocation.lat;
        params.lng = userLocation.lng;
      }

      const data = await API.alerts.getAll(params);
      if (!isCurrent()) return;
      const list = activeAlerts(data.results || []);
      list.sort((a, b) => new Date(b.published_at || b.created_at || 0).getTime() - new Date(a.published_at || a.created_at || 0).getTime());
      setAlerts(list);
      setError('');
    } catch (error) {
      if (!isCurrent()) return;
      setAlerts([]);
      setError(error.message || 'Không tải được cảnh báo.');
    } finally {
      if (isCurrent()) { setLoading(false); setRefreshing(false); }
    }
  }, [userLocation]);
  const fetchAlerts = useLiveRefresh(loadAlerts);

  const [modalConfig, setModalConfig] = React.useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
  });

  return (
    <ScreenSafeArea style={styles.safe}>
      <SentinelHeader />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, readableContent]}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchAlerts(); }} />}
      >
        {error ? <Text accessibilityRole="alert" style={{ color: '#b91c1c' }}>{error} Kéo xuống để thử lại.</Text> : null}

        {/* ─── 1. Header section ──────────────────────────────────────────── */}
        <View style={styles.headerSection}>
          <Text style={styles.opLabel}>THÔNG TIN CHÍNH THỨC</Text>

          <View style={styles.titleRow}>
            <Text style={styles.pulseTitle}>Cảnh báo & Chỉ đạo</Text>
            <View style={styles.aiVerified}>
              <Text style={styles.aiVerifiedText}>BAN CHỈ HUY PCTT</Text>
            </View>
          </View>
        </View>

        {/* ─── 2. Status Banner ───────────────────────────────────────────── */}
        {!loading && !error && (activeTab === 'official' ? (
          unreadOfficialEmergencyCount > 0 ? (
            <View style={styles.threatBanner}>
              <Text style={styles.threatBannerIcon}>⚠</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.threatBannerLabel}>TÌNH TRẠNG NGUY HIỂM TỨC THỜI</Text>
                <Text style={styles.threatBannerCount}>
                  {unreadOfficialEmergencyCount} CẢNH BÁO NGUY CẤP CHƯA ĐỌC
                </Text>
              </View>
            </View>
          ) : unreadOfficialCount > 0 ? (
            <View style={styles.directiveBanner}>
              <MaterialCommunityIcons name="bullhorn" size={26} color="#4F46E5" />
              <View style={{ flex: 1 }}>
                <Text style={styles.directiveBannerLabel}>BAN CHỈ ĐẠO CỨU TRỢ</Text>
                <Text style={styles.directiveBannerText}>
                  {unreadOfficialCount} thông báo chỉ đạo chưa đọc
                </Text>
              </View>
            </View>
          ) : (
            <View style={styles.safeBanner}>
              <Text style={styles.safeBannerIcon}>🛡️</Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.safeBannerLabel}>
                  {officialAlerts.length > 0 ? 'ĐÃ XEM TẤT CẢ TIN BÁO' : 'CHƯA CÓ CẢNH BÁO'}
                </Text>
                <Text style={styles.safeBannerText}>
                  {officialAlerts.length > 0
                    ? `Không có cảnh báo hoặc chỉ đạo mới chưa đọc (${officialAlerts.length} tin đã đọc)`
                    : 'Không có cảnh báo hay chỉ đạo nào trong khu vực của bạn'}
                </Text>
              </View>
            </View>
          )
        ) : (
          <View style={styles.directiveBanner}>
            <MaterialCommunityIcons name="bell-ring-outline" size={26} color="#4F46E5" />
            <View style={{ flex: 1 }}>
              <Text style={styles.directiveBannerLabel}>THÔNG BÁO HỆ THỐNG</Text>
              <Text style={styles.directiveBannerText}>
                {unreadSystemCount > 0
                  ? `${unreadSystemCount} thông báo hệ thống chưa đọc`
                  : 'Hiện không có thông báo hệ thống mới chưa đọc'}
              </Text>
            </View>
          </View>
        ))}

        {/* ─── Tabs: 🚨 Cảnh báo & Chỉ đạo / 🔔 Hệ thống ─────────────────── */}
        <View style={styles.tabContainer}>
          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'official' && styles.tabActiveEmergency]}
            onPress={() => setActiveTab('official')}
            activeOpacity={0.8}
          >
            <Text style={[styles.tabText, activeTab === 'official' && styles.tabTextActiveEmergency]}>
              🚨 Cảnh báo & Chỉ đạo ({officialAlerts.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'system' && styles.tabActiveDirective]}
            onPress={() => setActiveTab('system')}
            activeOpacity={0.8}
          >
            <Text style={[styles.tabText, activeTab === 'system' && styles.tabTextActiveDirective]}>
              🔔 Hệ thống ({systemAlerts.length})
            </Text>
          </TouchableOpacity>
        </View>

        {/* ─── 3. Alert list ──────────────────────────────────────────────── */}
        <View style={styles.alertList}>
          {loading ? (
            <Text style={{ textAlign: 'center', color: COLORS.textSecondary, marginVertical: 40 }}>
              Đang tải dữ liệu thông báo...
            </Text>
          ) : error ? null : displayedAlerts.length === 0 ? (
            <View style={{ alignItems: 'center', paddingVertical: 40, backgroundColor: COLORS.bgWhite, borderRadius: RADIUS.md, ...SHADOWS.card, marginBottom: 20 }}>
              <Text style={{ fontSize: 36, marginBottom: 10 }}>
                {activeTab === 'official' ? '🛡️' : '🔔'}
              </Text>
              <Text style={{ fontSize: FONTS.base, fontWeight: FONTS.bold, color: COLORS.textPrimary, marginBottom: 4 }}>
                {activeTab === 'official' ? 'Không có cảnh báo & chỉ đạo' : 'Không có thông báo hệ thống'}
              </Text>
              <Text style={{ fontSize: FONTS.sm, color: COLORS.textSecondary, textAlign: 'center', paddingHorizontal: 20 }}>
                {activeTab === 'official'
                  ? 'Chưa có cảnh báo hoặc thông báo chỉ đạo phù hợp với vị trí hoặc địa chỉ hiện có của bạn.'
                  : 'Chưa có thông báo mới về trạng thái SOS, phân đội cứu hộ hay hoạt động của bạn.'}
              </Text>
            </View>
          ) : (
            displayedAlerts.map((alert, index) => (
              <AlertCard
                key={alert.id}
                alert={alert}
                grouped={true}
                isFirst={index === 0}
                isLast={index === displayedAlerts.length - 1}
                style={{ paddingTop: 12, paddingBottom: 0, borderRadius: 10 }}
                onPress={() => navigation.navigate('AlertDetail', { alertId: alert.id })}
                onRoute={() => navigation.navigate('MapTab')}
                onVoteSuccess={fetchAlerts}
              />
            ))
          )}
        </View>

        {/* ─── 4. Quick nav to History ────────────────────────────────────── */}
        <TouchableOpacity
          style={styles.historyLink}
          onPress={() => navigation.navigate('SOSRequestsScreen')}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Ionicons name="time-outline" size={20} color="#1D4ED8" />
            <Text style={styles.historyLinkText}>Yêu cầu cứu trợ của bạn</Text>
          </View>
          <Text style={styles.historyArrow}>›</Text>
        </TouchableOpacity>

        {/* ─── 5. Stats footer ────────────────────────────────────────────── */}
        {/* <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Text style={styles.statValue}>142</Text>
            <Text style={styles.statLabel}>NGƯỜI DÙNG LÂN CẬN</Text>
            <Text style={styles.statSub}>ĐÃ KẾT NỐI MESH</Text>
          </View>
          <View style={[styles.statCard, styles.statCardWarning]}>
            <Text style={[styles.statValue, { color: COLORS.statusOrange }]}>42%</Text>
            <Text style={styles.statLabel}>TRẠNG THÁI LƯỚI ĐIỆN</Text>
            <Text style={[styles.statSub, { color: COLORS.statusOrange }]}>ĐANG GIẢM SÚT</Text>
          </View>
        </View> */}

        {/* ─── 6. Offline Mode link (Phao Cứu Sinh BLE) ───────────────────── */}
        <TouchableOpacity
          style={styles.offlineLink}
          onPress={() => navigation.navigate('OfflineModeScreen')}
          activeOpacity={0.88}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 }}>
            <View style={styles.offlineIconBox}>
              <Ionicons name="bluetooth" size={22} color="#38BDF8" />
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={styles.offlineLinkText}>PHAO CỨU SINH BLUETOOTH</Text>
                <View style={styles.bleOfflineBadge}>
                  <Text style={styles.bleOfflineBadgeText}>OFFLINE</Text>
                </View>
              </View>
              <Text style={styles.offlineLinkSub}>
                Mất sóng 4G/Wi-Fi: Phát tín hiệu cứu nạn tầm gần, nhận còi Ping & nhắn tin 1-chạm với ca-nô.
              </Text>
            </View>
          </View>
          <Ionicons name="chevron-forward" size={20} color="#38BDF8" />
        </TouchableOpacity>

      </ScrollView>

      {/* ── Floating SOS ──────────────────────────────────────────────────── */}
      <TouchableOpacity
        style={styles.floatingSOS}
        onPress={() => navigation.navigate('SOSScreen')}
        activeOpacity={0.85}
      >
        <Text style={styles.floatingSOSText}>SOS</Text>
      </TouchableOpacity>

      <CustomModal
        visible={modalConfig.visible}
        type={modalConfig.type}
        title={modalConfig.title}
        message={modalConfig.message}
        onConfirm={() => setModalConfig(prev => ({ ...prev, visible: false }))}
        onCancel={() => setModalConfig(prev => ({ ...prev, visible: false }))}
      />
    </ScreenSafeArea>
  );
};

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.bgLight,
  },
  scroll: { flex: 1 },
  content: {
    padding: LAYOUT.screenPadding,
    paddingBottom: 160,
  },

  // ── Header section ─────────────────────────────
  headerSection: {
    marginBottom: SPACING.base,
    gap: SPACING.sm,
  },
  opLabel: {
    fontSize: FONTS.xs,
    fontWeight: FONTS.bold,
    color: COLORS.textSecondary,
    letterSpacing: 1.5,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  pulseTitle: {
    fontSize: FONTS.xl,
    fontWeight: FONTS.black,
    color: COLORS.textPrimary,
    flex: 1,
  },
  aiVerified: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#E8F5E9',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
  },
  aiIcon: { fontSize: 11 },
  aiVerifiedText: {
    fontSize: FONTS.xs,
    fontWeight: FONTS.bold,
    color: COLORS.statusGreen,
    letterSpacing: 0.5,
  },

  // ── Threat banner ──────────────────────────────
  threatBanner: {
    backgroundColor: COLORS.primary,
    borderRadius: RADIUS.md,
    padding: SPACING.base,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    marginBottom: SPACING.lg,
  },
  threatBannerIcon: {
    fontSize: 24,
    color: COLORS.textWhite,
  },
  threatBannerLabel: {
    fontSize: FONTS.xs,
    fontWeight: FONTS.bold,
    color: 'rgba(255,255,255,0.8)',
    letterSpacing: 0.5,
  },
  threatBannerCount: {
    fontSize: FONTS.base,
    fontWeight: FONTS.bold,
    color: COLORS.textWhite,
    marginTop: 2,
  },
  safeBanner: {
    backgroundColor: '#E8F5E9',
    borderRadius: RADIUS.md,
    padding: SPACING.base,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    marginBottom: SPACING.lg,
    borderWidth: 1,
    borderColor: '#C8E6C9',
  },
  safeBannerIcon: {
    fontSize: 24,
  },
  safeBannerLabel: {
    fontSize: FONTS.xs,
    fontWeight: FONTS.bold,
    color: '#2E7D32',
    letterSpacing: 0.5,
  },
  safeBannerText: {
    fontSize: FONTS.sm,
    fontWeight: FONTS.bold,
    color: '#1B5E20',
    marginTop: 2,
  },
  directiveBanner: {
    backgroundColor: '#EEF2FF',
    borderRadius: RADIUS.md,
    padding: SPACING.base,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    marginBottom: SPACING.lg,
    borderWidth: 1,
    borderColor: '#C7D2FE',
  },
  directiveBannerIcon: {
    fontSize: 24,
  },
  directiveBannerLabel: {
    fontSize: FONTS.xs,
    fontWeight: FONTS.bold,
    color: '#4F46E5',
    letterSpacing: 0.5,
  },
  directiveBannerText: {
    fontSize: FONTS.xs,
    color: '#3730A3',
    marginTop: 2,
    fontWeight: '600',
    lineHeight: 17,
  },

  // ── Tabs ───────────────────────────────────────
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: '#E2E8F0',
    borderRadius: RADIUS.full,
    padding: 4,
    marginBottom: SPACING.lg,
    gap: 4,
  },
  tabButton: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: RADIUS.full,
  },
  tabActiveEmergency: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1.5,
    borderColor: '#EF4444',
    ...SHADOWS.card,
  },
  tabActiveDirective: {
    backgroundColor: '#EEF2FF',
    borderWidth: 1.5,
    borderColor: '#6366F1',
    ...SHADOWS.card,
  },
  tabText: {
    fontSize: FONTS.sm,
    fontWeight: FONTS.bold,
    color: COLORS.textSecondary,
  },
  tabTextActiveEmergency: {
    color: '#DC2626',
    fontWeight: '800',
  },
  tabTextActiveDirective: {
    color: '#4F46E5',
    fontWeight: '800',
  },

  // ── Alert list ─────────────────────────────────
  alertList: {
    marginBottom: SPACING.sm,
  },

  // ── History link ───────────────────────────────
  historyLink: {
    backgroundColor: COLORS.bgWhite,
    borderRadius: RADIUS.md,
    padding: SPACING.base,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.base,
    ...SHADOWS.card,
  },
  historyLinkText: {
    fontSize: FONTS.base,
    color: COLORS.textPrimary,
    fontWeight: FONTS.medium,
  },
  historyArrow: {
    fontSize: FONTS.xl,
    color: COLORS.textHint,
  },

  // ── Stats ──────────────────────────────────────
  statsRow: {
    flexDirection: 'row',
    gap: SPACING.md,
    marginBottom: SPACING.md,
  },
  statCard: {
    flex: 1,
    backgroundColor: COLORS.bgWhite,
    borderRadius: RADIUS.md,
    padding: SPACING.base,
    alignItems: 'center',
    gap: 2,
    ...SHADOWS.card,
  },
  statCardWarning: {
    borderTopWidth: 3,
    borderTopColor: COLORS.statusOrange,
  },
  statValue: {
    fontSize: FONTS.xxl,
    fontWeight: FONTS.black,
    color: COLORS.textPrimary,
  },
  statLabel: {
    fontSize: FONTS.xs,
    fontWeight: FONTS.bold,
    color: COLORS.textSecondary,
    letterSpacing: 1,
  },
  statSub: {
    fontSize: FONTS.xs,
    color: COLORS.statusGreen,
    fontWeight: FONTS.semiBold,
  },

  // ── Offline link ───────────────────────────────
  offlineLink: {
    backgroundColor: '#0F172A',
    borderRadius: RADIUS.lg,
    padding: SPACING.base,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1.5,
    borderColor: '#0284C7',
    marginBottom: SPACING.md,
    ...SHADOWS.card,
  },
  offlineIconBox: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(2, 132, 199, 0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
  },
  offlineLinkText: {
    fontSize: 12,
    color: '#FFF',
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  bleOfflineBadge: {
    backgroundColor: '#0284C7',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  bleOfflineBadgeText: {
    fontSize: 9,
    fontWeight: '900',
    color: '#FFF',
  },
  offlineLinkSub: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 2,
    lineHeight: 14,
  },
  offlineArrow: {
    fontSize: FONTS.xl,
    color: '#38BDF8',
    fontWeight: 'bold',
    marginLeft: 8,
  },

  // ── Floating SOS ───────────────────────────────
  floatingSOS: {
    position: 'absolute',
    bottom: 80,
    right: LAYOUT.screenPadding,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOWS.sos,
  },
  floatingSOSText: {
    color: COLORS.textWhite,
    fontSize: FONTS.xs,
    fontWeight: FONTS.black,
    letterSpacing: 1,
  },
});

export default AlertsScreen;
