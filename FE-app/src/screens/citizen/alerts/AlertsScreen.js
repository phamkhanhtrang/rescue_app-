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
import Ico from '../../../components/common/Ico';
import { P } from '../../../constants/palette';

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
        {error ? <Text accessibilityRole="alert" style={{ color: P.red700 }}>{error} Kéo xuống để thử lại.</Text> : null}

        {/* ─── 1. Header section ──────────────────────────────────────────── */}
        <View style={styles.headerSection}>
          <Text style={styles.opLabel}>Thông tin chính thức</Text>

          <View style={styles.titleRow}>
            <Text style={styles.pulseTitle}>Cảnh báo & Chỉ đạo</Text>
            <View style={styles.aiVerified}>
              <Text style={styles.aiVerifiedText}>Ban chỉ huy PCTT</Text>
            </View>
          </View>
        </View>

        {/* ─── 2. Status Banner ───────────────────────────────────────────── */}
        {!loading && !error && (activeTab === 'official' ? (
          unreadOfficialEmergencyCount > 0 ? (
            <View style={styles.threatBanner}>
              <Text style={styles.threatBannerIcon}><Ico name="alert-outline" size={24} /></Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.threatBannerLabel}>Tình trạng nguy hiểm tức thời</Text>
                <Text style={styles.threatBannerCount}>
                  {unreadOfficialEmergencyCount} cảnh báo nguy cấp chưa đọc
                </Text>
              </View>
            </View>
          ) : unreadOfficialCount > 0 ? (
            <View style={styles.directiveBanner}>
              <MaterialCommunityIcons name="bullhorn" size={26} color={P.blue700} />
              <View style={{ flex: 1 }}>
                <Text style={styles.directiveBannerLabel}>Ban chỉ đạo cứu trợ</Text>
                <Text style={styles.directiveBannerText}>
                  {unreadOfficialCount} thông báo chỉ đạo chưa đọc
                </Text>
              </View>
            </View>
          ) : (
            <View style={styles.safeBanner}>
              <Text style={styles.safeBannerIcon}><Ico name="shield-check-outline" size={24} /></Text>
              <View style={{ flex: 1 }}>
                <Text style={styles.safeBannerLabel}>
                  {officialAlerts.length > 0 ? 'Đã xem tất cả tin báo' : 'Chưa có cảnh báo'}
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
            <MaterialCommunityIcons name="bell-ring-outline" size={26} color={P.blue700} />
            <View style={{ flex: 1 }}>
              <Text style={styles.directiveBannerLabel}>Thông báo hệ thống</Text>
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
              <Ico name="alarm-light-outline" /> Cảnh báo & Chỉ đạo ({officialAlerts.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tabButton, activeTab === 'system' && styles.tabActiveDirective]}
            onPress={() => setActiveTab('system')}
            activeOpacity={0.8}
          >
            <Text style={[styles.tabText, activeTab === 'system' && styles.tabTextActiveDirective]}>
              <Ico name="bell-outline" /> Hệ thống ({systemAlerts.length})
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
              <Ico
                name={activeTab === 'official' ? 'shield-check-outline' : 'bell-outline'}
                size={36}
                color={COLORS.textHint}
                style={{ marginBottom: 10 }}
              />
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
            <Ionicons name="time-outline" size={20} color={P.blue700} />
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
              <Ionicons name="bluetooth" size={22} color={P.sky400} />
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Text style={styles.offlineLinkText}>Phao Bluetooth</Text>
              </View>
              <Text style={styles.offlineLinkSub}>
                Khi mất mạng: báo vị trí và nhắn tin cho đội cứu hộ ở gần.
              </Text>
            </View>
          </View>
          <Ionicons name="chevron-forward" size={20} color={P.sky400} />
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
    backgroundColor: P.green100,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.full,
  },
  aiIcon: { fontSize: 12 },
  aiVerifiedText: {
    fontSize: FONTS.xs,
    fontWeight: FONTS.bold,
    color: COLORS.statusGreen,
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
  },
  threatBannerCount: {
    fontSize: FONTS.base,
    fontWeight: FONTS.bold,
    color: COLORS.textWhite,
    marginTop: 2,
  },
  safeBanner: {
    backgroundColor: P.green100,
    borderRadius: RADIUS.md,
    padding: SPACING.base,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    marginBottom: SPACING.lg,
    borderWidth: 1,
    borderColor: P.green200,
  },
  safeBannerIcon: {
    fontSize: 24,
  },
  safeBannerLabel: {
    fontSize: FONTS.xs,
    fontWeight: FONTS.bold,
    color: P.green700,
  },
  safeBannerText: {
    fontSize: FONTS.sm,
    fontWeight: FONTS.bold,
    color: P.green700,
    marginTop: 2,
  },
  directiveBanner: {
    backgroundColor: P.blue50,
    borderRadius: RADIUS.md,
    padding: SPACING.base,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    marginBottom: SPACING.lg,
    borderWidth: 1,
    borderColor: P.blue200,
  },
  directiveBannerIcon: {
    fontSize: 24,
  },
  directiveBannerLabel: {
    fontSize: FONTS.xs,
    fontWeight: FONTS.bold,
    color: P.blue700,
  },
  directiveBannerText: {
    fontSize: FONTS.xs,
    color: P.blue700,
    marginTop: 2,
    fontWeight: '600',
    lineHeight: 17,
  },

  // ── Tabs ───────────────────────────────────────
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: P.slate200,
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
    backgroundColor: P.red50,
    borderWidth: 1.5,
    borderColor: P.red600,
    ...SHADOWS.card,
  },
  tabActiveDirective: {
    backgroundColor: P.blue50,
    borderWidth: 1.5,
    borderColor: P.blue700,
    ...SHADOWS.card,
  },
  tabText: {
    fontSize: FONTS.sm,
    fontWeight: FONTS.bold,
    color: COLORS.textSecondary,
  },
  tabTextActiveEmergency: {
    color: P.red600,
    fontWeight: '800',
  },
  tabTextActiveDirective: {
    color: P.blue700,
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
  },
  statSub: {
    fontSize: FONTS.xs,
    color: COLORS.statusGreen,
    fontWeight: FONTS.semiBold,
  },

  // ── Offline link ───────────────────────────────
  offlineLink: {
    backgroundColor: P.slate900,
    borderRadius: RADIUS.lg,
    padding: SPACING.base,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1.5,
    borderColor: P.blue700,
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
    color: P.white,
    fontWeight: '800',
  },
  bleOfflineBadge: {
    backgroundColor: P.blue700,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  bleOfflineBadgeText: {
    fontSize: 12,
    fontWeight: '900',
    color: P.white,
  },
  offlineLinkSub: {
    fontSize: 12,
    color: P.slate400,
    marginTop: 2,
    lineHeight: 14,
  },
  offlineArrow: {
    fontSize: FONTS.xl,
    color: P.sky400,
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
  },
});

export default AlertsScreen;
