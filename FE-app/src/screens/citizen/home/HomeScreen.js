import { Ionicons } from '@expo/vector-icons';
/**
 * src/screens/citizen/home/HomeScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Màn hình chính của Người dân (Tab HOME).
 *
 * Cải tiến UX/UI:
 *  1. Top Map Card: Bố cục đẹp mắt, tích hợp status live, nút mở bản đồ an toàn
 *  2. Nút SOS: Thiết kế nổi bật, hỗ trợ cả nhấn trực tiếp hoặc giữ 3s đếm ngược
 *  3. Thống kê & Quick Access: Trạm cứu hộ gần nhất, Cảnh báo mưa lũ
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView,
  TouchableOpacity, Platform,
  Linking, ActivityIndicator, Modal, RefreshControl
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import { readableContent } from '../../../constants/layout';
import MapView, { Marker, PROVIDER_GOOGLE } from '../../../components/common/AppMap';
import * as Location from 'expo-location';

import SentinelHeader from '../../../components/citizen/common/SentinelHeader';
import SOSButton from '../../../components/citizen/home/SOSButton';
import PermissionPromptModal from '../../../components/common/PermissionPromptModal';
import { COLORS, FONTS, SPACING, RADIUS, SHADOWS, LAYOUT } from '../../../constants/citizen/theme';
import API from '../../../services/api';
import { useNetworkStatus } from '../../../context/NetworkContext';
import {
  checkPermissionsBatch,
  isPermissionPromptInCooldown,
  markPermissionPromptCooldown,
} from '../../../services/permissionService';


const PLATFORM_CONFIG = {
  VNEXPRESS: { label: 'VnExpress', color: '#991B1B', bg: '#FEE2E2', border: '#FECACA' },
  TUOITRE: { label: 'Tuổi Trẻ', color: '#B91C1C', bg: '#FEE2E2', border: '#FECACA' },
  THANHNIEN: { label: 'Thanh Niên', color: '#1D4ED8', bg: '#DBEAFE', border: '#BFDBFE' },
  DANTRI: { label: 'Dân Trí', color: '#047857', bg: '#D1FAE5', border: '#A7F3D0' },
  GDACS: { label: 'GDACS', color: '#C2410C', bg: '#FFEDD5', border: '#FED7AA' },
};

const SEVERITY_CONFIG = {
  CRITICAL: { label: 'Khẩn cấp', color: '#DC2626', bg: '#FEF2F2', border: '#FECACA', icon: '🔴' },
  HIGH: { label: 'Nguy cơ cao', color: '#EA580C', bg: '#FFF7ED', border: '#FFEDD5', icon: '🟠' },
  MEDIUM: { label: 'Theo dõi', color: '#0284C7', bg: '#F0F9FF', border: '#BAE6FD', icon: '🔵' },
  LOW: { label: 'Thông tin', color: '#475569', bg: '#F8FAFC', border: '#E2E8F0', icon: '⚪' },
};

const cleanHtml = (str) => {
  if (!str) return '';
  return String(str)
    .replace(/<[^>]*>?/gm, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
};

const formatNewsTime = (dateStr) => {
  if (!dateStr) return 'Mới cập nhật';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return 'Mới cập nhật';
    return d.toLocaleDateString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return 'Mới cập nhật';
  }
};

const mapDarkStyle = [
  { "elementType": "geometry", "stylers": [{ "color": "#242f3e" }] },
  { "elementType": "labels.text.fill", "stylers": [{ "color": "#746855" }] },
  { "elementType": "labels.text.stroke", "stylers": [{ "color": "#242f3e" }] },
  { "featureType": "administrative.locality", "elementType": "labels.text.fill", "stylers": [{ "color": "#d59563" }] },
  { "featureType": "road", "elementType": "geometry", "stylers": [{ "color": "#38414e" }] },
  { "featureType": "water", "elementType": "geometry", "stylers": [{ "color": "#17263c" }] }
];

const HomeScreen = ({ navigation }) => {
  const { isOffline } = useNetworkStatus();
  const [userLocation, setUserLocation] = useState(null);
  const [safetyStatus, setSafetyStatus] = useState(null);
  const [newsList, setNewsList] = useState([]);
  const [newsLoading, setNewsLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedNews, setSelectedNews] = useState(null);
  const [permModal, setPermModal] = useState({ visible: false, list: [] });

  useEffect(() => {
    let timer = null;
    let cancelled = false;
    (async () => {
      const inCooldown = await isPermissionPromptInCooldown('home_auto');
      if (inCooldown || cancelled) return;
      timer = setTimeout(async () => {
        const { results, missing } = await checkPermissionsBatch(['location', 'notifications']);
        if (!cancelled && missing.length > 0) {
          setPermModal({ visible: true, list: results });
        }
      }, 800);
    })();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  const fetchSafetyStatus = async (lat, lng) => {
    if (!lat || !lng) return;
    try {
      const res = await API.fieldReports.safetyCheck(lat, lng);
      if (res && res.level) {
        setSafetyStatus(res);
      }
    } catch (e) {
      console.log('Safety check error:', e);
    }
  };

  useEffect(() => {
    (async () => {
      let { status } = await Location.requestForegroundPermissionsAsync();
      if (status === 'granted') {
        const lastKnown = await Location.getLastKnownPositionAsync().catch(() => null);
        if (lastKnown) {
          setUserLocation({
            latitude: lastKnown.coords.latitude,
            longitude: lastKnown.coords.longitude,
          });
          fetchSafetyStatus(lastKnown.coords.latitude, lastKnown.coords.longitude);
        }
        let loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
        if (loc) {
          setUserLocation({
            latitude: loc.coords.latitude,
            longitude: loc.coords.longitude,
          });
          fetchSafetyStatus(loc.coords.latitude, loc.coords.longitude);
        }
      }
    })();
    fetchNews();
  }, []);

  const fetchNews = async () => {
    try {
      setNewsLoading(true);
      const res = await API.news.getPublished({ limit: 20 });
      if (res && res.results) {
        setNewsList(res.results);
      }
    } catch (e) {
      console.log('Error fetching published news:', e);
    } finally {
      setNewsLoading(false);
      setRefreshing(false);
    }
  };

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    if (userLocation) {
      fetchSafetyStatus(userLocation.latitude, userLocation.longitude);
    }
    fetchNews();
  }, [userLocation]);

  const handleSOS = () => {
    navigation.navigate('SOSScreen');
  };


  return (
    <ScreenSafeArea style={styles.safe}>
      <SentinelHeader />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, readableContent]}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            colors={[COLORS.primary]}
            tintColor={COLORS.primary}
          />
        }
      >
        {/* ─── 1. Tình trạng khu vực bán kính 1km ───────────────────────── */}
        {(() => {
          const level = safetyStatus?.level || 'NO_DATA';
          const isDanger = level === 'DANGER';
          const isWarning = level === 'WARNING';
          const theme = isDanger
            ? {
              bg: '#FEF2F2',
              border: '#FECACA',
              iconBg: '#FEE2E2',
              iconColor: '#DC2626',
              iconName: 'alert-circle',
              badgeText: 'Cảnh báo nguy hiểm · 1km',
              badgeColor: '#B91C1C',
            }
            : isWarning
              ? {
                bg: '#FFFBEB',
                border: '#FDE68A',
                iconBg: '#FEF3C7',
                iconColor: '#D97706',
                iconName: 'warning',
                badgeText: 'Cần chú ý · 1km',
                badgeColor: '#B45309',
              }
              : isOffline && !safetyStatus
                ? {
                  bg: '#F1F5F9',
                  border: '#CBD5E1',
                  iconBg: '#E2E8F0',
                  iconColor: '#475569',
                  iconName: 'cloud-offline',
                  badgeText: 'Đang ngoại tuyến',
                  badgeColor: '#475569',
                }
                : {
                  bg: '#F0FDF4',
                  border: '#BBF7D0',
                  iconBg: '#DCFCE7',
                  iconColor: '#16A34A',
                  iconName: 'shield-checkmark',
                  badgeText: userLocation ? 'Khu vực quanh bạn · 1km' : 'Đang định vị GPS',
                  badgeColor: '#15803D',
                };

          return (
            <TouchableOpacity
              style={[styles.safetyStatusCard, { backgroundColor: theme.bg, borderColor: theme.border }]}
              onPress={() =>
                safetyStatus?.closest_hazard?.type === 'FIELD_REPORT'
                  ? navigation.navigate('CommunityVerifyScreen', { reportId: safetyStatus.closest_hazard.id })
                  : navigation.navigate('MapTab')
              }
              activeOpacity={0.85}
            >
              <View style={[styles.safetyIconBox, { backgroundColor: theme.iconBg }]}>
                <Ionicons name={theme.iconName} size={22} color={theme.iconColor} />
              </View>
              <View style={styles.safetyCardLeft}>
                <Text style={[styles.statusLiveText, { color: theme.badgeColor }]}>
                  {theme.badgeText}
                </Text>
                <Text style={styles.safetyLocationText} numberOfLines={1}>
                  {safetyStatus?.headline ||
                    (isOffline
                      ? 'Chưa có kết nối Internet'
                      : userLocation
                        ? 'Khu vực hiện tại ổn định'
                        : 'Đang xác định vị trí của bạn...')}
                </Text>
                <Text style={styles.safetySubtitle} numberOfLines={2}>
                  {safetyStatus?.subtitle ||
                    (isOffline
                      ? 'Không thể cập nhật dữ liệu mới. Hãy dùng Phao Bluetooth nếu cần cứu hộ.'
                      : 'Chưa ghi nhận ngập lụt hay sự cố quanh bạn. Chạm để xem bản đồ.')}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={theme.badgeColor} />
            </TouchableOpacity>
          );
        })()}

        {/* ─── 2. Hero SOS Section ────────────────────────────────────────── */}
        <View style={styles.heroSosSection}>
          <View style={styles.sosPromptWrap}>
            <Text style={styles.sosPromptTitle}>BẠN ĐANG CẦN CỨU TRỢ?</Text>
            <Text style={styles.sosPromptDesc}>
              Nhấn giữ nút tròn 2 giây để gửi tọa độ khẩn cấp tới Đội cứu hộ
            </Text>
          </View>

          <View style={styles.sosCircleContainer}>
            <SOSButton onPress={handleSOS} countdownSec={2} />
          </View>

          <View style={styles.sosTrustPill}>
            <Ionicons name="location-sharp" size={13} color="#64748B" />
            <Text style={styles.sosTrustText}>Tự động đính kèm GPS & Hồ sơ y tế</Text>
          </View>
        </View>

        {/* ─── 3. Hành động thiết thực (Không trùng Tab Bar) ─────────────── */}
        <View style={styles.quickSectionHeader}>
          <Text style={styles.sectionHeading}>TIỆN ÍCH KHẨN CẤP</Text>
        </View>

        <TouchableOpacity
          style={styles.fieldReportCard}
          onPress={() => navigation.navigate('FieldReportScreen')}
          activeOpacity={0.85}
        >
          <View style={[styles.tileIconBox, { backgroundColor: '#FFF7ED' }]}>
            <Ionicons name="megaphone" size={21} color="#EA580C" />
          </View>
          <View style={styles.tileTextWrap}>
            <Text style={styles.fieldReportTitle}>Báo tình hình đường sá thực tế</Text>
            <Text style={styles.tileSub}>
              Báo đường ngập, cây đổ, sạt lở hoặc xác nhận nước đã rút
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color="#94A3B8" />
        </TouchableOpacity>

        <View style={styles.quickGridContainer}>
          <TouchableOpacity
            style={styles.quickTile}
            onPress={() => navigation.navigate('SOSRequestsScreen')}
            activeOpacity={0.82}
          >
            <View style={[styles.tileIconBox, { backgroundColor: '#FEF2F2' }]}>
              <Ionicons name="time" size={20} color="#B7131A" />
            </View>
            <View style={styles.tileTextWrap}>
              <Text style={styles.tileTitle}>Yêu cầu SOS</Text>
              <Text style={styles.tileSub}>Theo dõi tiến độ</Text>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.quickTile}
            onPress={() => navigation.navigate('ProfileTab')}
            activeOpacity={0.82}
          >
            <View style={[styles.tileIconBox, { backgroundColor: '#F0FDF4' }]}>
              <Ionicons name="medical" size={20} color="#16A34A" />
            </View>
            <View style={styles.tileTextWrap}>
              <Text style={styles.tileTitle}>Hồ sơ Y tế</Text>
              <Text style={styles.tileSub}>Bệnh nền & Người thân</Text>
            </View>
          </TouchableOpacity>
        </View>

        {/* ─── 4. Disaster & Relief News Feed ─────────────────────────── */}
        <View style={styles.newsHeaderRow}>
          <Text style={styles.sectionHeading}>TIN TỨC THIÊN TAI MỚI NHẤT</Text>
        </View>

        {newsLoading && newsList.length === 0 ? (
          <View style={styles.newsLoadingBox}>
            <ActivityIndicator size="small" color={COLORS.primary} />
            <Text style={styles.newsLoadingText}>Đang cập nhật tin tức báo chí...</Text>
          </View>
        ) : newsList.length === 0 ? (
          <View style={styles.newsEmptyCard}>
            <Ionicons name="newspaper-outline" size={28} color="#94A3B8" style={{ marginBottom: 6 }} />
            <Text style={styles.newsEmptyTitle}>Chưa có bản tin mới</Text>
            <Text style={styles.newsEmptySub}>
              Tin tức cứu trợ và thiên tai chính thống từ báo chí sẽ hiển thị tại đây.
            </Text>
          </View>
        ) : (
          <View style={styles.newsList}>
            {newsList.map((item) => {
              const platformKey = (item.source_platform || '').toUpperCase();
              const plt = PLATFORM_CONFIG[platformKey] || { label: item.source_platform || 'Báo chí' };
              const sevKey = (item.severity || item.extracted_severity || 'LOW').toUpperCase();
              const sev = SEVERITY_CONFIG[sevKey] || SEVERITY_CONFIG.LOW;
              const title = item.title || item.raw_title || 'Bản tin thiên tai';
              const summary = item.summary || item.raw_content;
              const location = item.location || item.extracted_location;
              const incident = item.incident_type || item.extracted_incident_type;
              const timeStr = formatNewsTime(item.published_at || item.crawled_at);

              return (
                <TouchableOpacity
                  key={item.id}
                  style={styles.newsCard}
                  activeOpacity={0.85}
                  onPress={() => setSelectedNews(item)}
                >
                  <View style={styles.newsCardHeader}>
                    <Text style={styles.newsSourceLabel}>
                      {plt.label} · {timeStr}
                    </Text>
                    {sevKey !== 'LOW' && (
                      <View style={[styles.newsSevBadge, { backgroundColor: sev.bg, borderColor: sev.border }]}>
                        <Text style={[styles.newsSevText, { color: sev.color }]}>
                          {sev.label}
                        </Text>
                      </View>
                    )}
                  </View>

                  <Text style={styles.newsCardTitle} numberOfLines={2}>
                    {title}
                  </Text>

                  {summary ? (
                    <Text style={styles.newsCardSummary} numberOfLines={2}>
                      {cleanHtml(summary)}
                    </Text>
                  ) : null}

                  <View style={styles.newsCardFooter}>
                    <Text style={styles.newsMetaLine} numberOfLines={1}>
                      {[location, incident].filter(Boolean).join(' · ') || 'Thông tin thiên tai'}
                    </Text>
                    <Text style={styles.newsReadDetailText}>Đọc tiếp ›</Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* ─── Modal Đọc Toàn Văn Bài Báo (In-App Reader) ────────────────── */}
      <Modal
        visible={!!selectedNews}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setSelectedNews(null)}
      >
        <View style={styles.modalOverlay}>
          <SafeAreaView edges={['top', 'right', 'bottom', 'left']} style={styles.modalSafeContainer}>
            <View style={styles.modalCard}>
              {/* Modal Header */}
              <View style={styles.modalHeader}>
                <View style={styles.modalHeaderLeft}>
                  {(() => {
                    const pltKey = (selectedNews?.source_platform || '').toUpperCase();
                    const plt = PLATFORM_CONFIG[pltKey] || { label: selectedNews?.source_platform || 'BÁO CHÍ', color: '#4338CA', bg: '#EEF2FF', border: '#C7D2FE' };
                    return (
                      <View style={[styles.newsSourceBadge, { backgroundColor: plt.bg, borderColor: plt.border }]}>
                        <Text style={[styles.newsSourceText, { color: plt.color }]}>{plt.label}</Text>
                      </View>
                    );
                  })()}
                  <Text style={styles.modalTimeText}>
                    {formatNewsTime(selectedNews?.published_at || selectedNews?.crawled_at)}
                  </Text>
                </View>

                <TouchableOpacity
                  style={styles.modalCloseBtn}
                  onPress={() => setSelectedNews(null)}
                  activeOpacity={0.7}
                >
                  <Text style={styles.modalCloseText}>✕</Text>
                </TouchableOpacity>
              </View>

              {/* Modal Content Scroll */}
              <ScrollView style={styles.modalBodyScroll} showsVerticalScrollIndicator={true}>
                {/* Title */}
                <Text style={styles.modalArticleTitle}>
                  {selectedNews?.title || selectedNews?.raw_title || 'Bản tin thiên tai'}
                </Text>

                {/* Metadata Tags */}
                <View style={styles.modalTagsRow}>
                  {(selectedNews?.location || selectedNews?.extracted_location) ? (
                    <View style={styles.modalTagChip}>
                      <Text style={styles.modalTagChipText}>
                        📍 {selectedNews?.location || selectedNews?.extracted_location}
                      </Text>
                    </View>
                  ) : null}

                  {(selectedNews?.incident_type || selectedNews?.extracted_incident_type) ? (
                    <View style={styles.modalTagChip}>
                      <Text style={styles.modalTagChipText}>
                        🌊 {selectedNews?.incident_type || selectedNews?.extracted_incident_type}
                      </Text>
                    </View>
                  ) : null}

                  {(() => {
                    const sKey = (selectedNews?.severity || selectedNews?.extracted_severity || 'LOW').toUpperCase();
                    const sev = SEVERITY_CONFIG[sKey] || SEVERITY_CONFIG.LOW;
                    return (
                      <View style={[styles.modalTagChip, { backgroundColor: sev.bg, borderColor: sev.border }]}>
                        <Text style={[styles.modalTagChipText, { color: sev.color, fontWeight: '700' }]}>
                          {sev.icon} {sev.label}
                        </Text>
                      </View>
                    );
                  })()}
                </View>

                <View style={styles.modalDivider} />

                {/* Article Body Content */}
                <Text style={styles.modalBodyText}>
                  {selectedNews?.content || selectedNews?.raw_content || selectedNews?.summary || 'Không có nội dung mở rộng.'}
                </Text>

                {/* Source link info */}
                {(selectedNews?.source_url || selectedNews?.url) ? (
                  <View style={styles.modalSourceBox}>
                    <Text style={styles.modalSourceLabel}>Đường dẫn bài báo gốc:</Text>
                    <Text style={styles.modalSourceUrl} numberOfLines={1}>
                      {selectedNews?.source_url || selectedNews?.url}
                    </Text>
                  </View>
                ) : null}
              </ScrollView>

              {/* Modal Footer */}
              <View style={styles.modalFooter}>
                {(selectedNews?.source_url || selectedNews?.url) ? (
                  <TouchableOpacity
                    style={styles.modalOpenWebBtn}
                    onPress={() => {
                      const target = selectedNews?.source_url || selectedNews?.url;
                      if (target) Linking.openURL(target).catch(() => { });
                    }}
                    activeOpacity={0.85}
                  >
                    <Text style={styles.modalOpenWebText}>Đọc trên báo gốc ↗</Text>
                  </TouchableOpacity>
                ) : null}

                <TouchableOpacity
                  style={styles.modalDismissBtn}
                  onPress={() => setSelectedNews(null)}
                  activeOpacity={0.85}
                >
                  <Text style={styles.modalDismissText}>Đóng</Text>
                </TouchableOpacity>
              </View>
            </View>
          </SafeAreaView>
        </View>
      </Modal>

      <PermissionPromptModal
        visible={permModal.visible}
        theme="light"
        title="Sẵn sàng ứng cứu khẩn cấp"
        subtitle="Cấp quyền Vị trí và Thông báo để nhận cảnh báo thiên tai và định vị SOS chính xác:"
        permissions={permModal.list}
        onUpdatePermissions={(list) => setPermModal((p) => ({ ...p, list }))}
        onDismissLater={() => markPermissionPromptCooldown('home_auto')}
        onClose={() => setPermModal((p) => ({ ...p, visible: false }))}
      />
    </ScreenSafeArea>
  );
};

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.bgLight,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: LAYOUT.screenPadding,
    paddingBottom: 28,
    gap: SPACING.md,
  },

  // ── Safety Status Card ─────────────────────────
  safetyStatusCard: {
    borderRadius: 16,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    ...SHADOWS.card,
  },
  safetyIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  safetyCardLeft: {
    flex: 1,
    gap: 2,
  },
  statusLiveText: {
    fontSize: 11,
    fontWeight: '700',
  },
  safetyLocationText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  safetySubtitle: {
    fontSize: 12,
    color: '#475569',
    lineHeight: 16,
  },

  // ── Hero SOS Section ───────────────────────────
  heroSosSection: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: SPACING.lg,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...SHADOWS.card,
  },
  sosPromptWrap: {
    alignItems: 'center',
    gap: 4,
    marginBottom: SPACING.sm,
  },
  sosPromptTitle: {
    fontSize: 17,
    fontWeight: '900',
    color: '#B7131A',
    letterSpacing: 0.4,
  },
  sosPromptDesc: {
    fontSize: 12.5,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 18,
    paddingHorizontal: 8,
  },
  sosCircleContainer: {
    paddingVertical: 6,
  },
  sosTrustPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginTop: 6,
    backgroundColor: '#F8FAFC',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  sosTrustText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '600',
  },

  // ── Quick Actions ──────────────────────────────
  quickSectionHeader: {
    marginTop: 2,
  },
  sectionHeading: {
    fontSize: 11,
    fontWeight: '800',
    color: COLORS.textSecondary,
    letterSpacing: 1.1,
  },
  fieldReportCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...SHADOWS.card,
  },
  fieldReportTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0F172A',
  },
  quickGridContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  quickTile: {
    flexGrow: 1,
    flexBasis: 148,
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    ...SHADOWS.card,
  },
  tileIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileTextWrap: {
    flex: 1,
  },
  tileTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: '#0F172A',
  },
  tileSub: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },

  // ── News Feed ──────────────────────────────────
  newsHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: SPACING.xs,
  },
  newsList: {
    gap: 10,
  },
  newsCard: {
    backgroundColor: COLORS.bgWhite,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOWS.card,
    gap: 6,
  },
  newsCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  newsSourceLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: '#64748B',
  },
  newsSourceBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 6,
    borderWidth: 1,
  },
  newsSourceText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  newsSevBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  newsSevText: {
    fontSize: 10,
    fontWeight: '700',
  },
  newsCardTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: COLORS.textPrimary,
    lineHeight: 20,
  },
  newsCardSummary: {
    fontSize: 12.5,
    color: COLORS.textSecondary,
    lineHeight: 18,
  },
  newsCardFooter: {
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    paddingTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  newsMetaLine: {
    flex: 1,
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
  },
  newsReadDetailText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1D4ED8',
  },
  newsLoadingBox: {
    paddingVertical: 20,
    alignItems: 'center',
    gap: 8,
  },
  newsLoadingText: {
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  newsEmptyCard: {
    backgroundColor: COLORS.bgWhite,
    borderRadius: 16,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  newsEmptyTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  newsEmptySub: {
    fontSize: 11,
    color: COLORS.textSecondary,
    textAlign: 'center',
    marginTop: 4,
  },

  // ── News Detail Modal ──────────────────────────
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    justifyContent: 'flex-end',
  },
  modalSafeContainer: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
    minHeight: '60%',
    paddingBottom: Platform.OS === 'ios' ? 24 : 16,
    ...SHADOWS.card,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  modalHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modalTimeText: {
    fontSize: 11,
    color: '#64748B',
    fontWeight: '500',
  },
  modalCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#F1F5F9',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalCloseText: {
    fontSize: 14,
    color: '#64748B',
    fontWeight: '700',
  },
  modalBodyScroll: {
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  modalArticleTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: '#0F172A',
    lineHeight: 24,
  },
  modalTagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
    marginBottom: 8,
  },
  modalTagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  modalTagChipText: {
    fontSize: 11,
    color: '#334155',
    fontWeight: '600',
  },
  modalDivider: {
    height: 1,
    backgroundColor: '#F1F5F9',
    marginVertical: 14,
  },
  modalBodyText: {
    fontSize: 14,
    lineHeight: 23,
    color: '#334155',
    fontWeight: '400',
  },
  modalSourceBox: {
    marginTop: 18,
    padding: 12,
    backgroundColor: '#F8FAFC',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 4,
  },
  modalSourceLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
  },
  modalSourceUrl: {
    fontSize: 11,
    color: '#2563EB',
  },
  modalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  modalOpenWebBtn: {
    flex: 1,
    backgroundColor: '#2563EB',
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalOpenWebText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  modalDismissBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
  },
  modalDismissText: {
    color: '#475569',
    fontSize: 13,
    fontWeight: '700',
  },
});

export default HomeScreen;
