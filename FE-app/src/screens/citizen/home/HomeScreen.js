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

import SentinelHeader from '../../../components/citizen/common/SentinelHeader';
import { openBeacon } from '../../../utils/openBeacon';
import SOSButton from '../../../components/citizen/home/SOSButton';
import PermissionPromptModal from '../../../components/common/PermissionPromptModal';
import { COLORS, FONTS, SPACING, RADIUS, SHADOWS, LAYOUT } from '../../../constants/citizen/theme';
import API from '../../../services/api';
import { SEVERITY } from '../../../constants/symbols';
import { useNetworkStatus } from '../../../context/NetworkContext';
import useUserLocation from '../../../hooks/useUserLocation';
import {
  checkPermissionsBatch,
  isPermissionPromptInCooldown,
  markPermissionPromptCooldown,
} from '../../../services/permissionService';
import Ico from '../../../components/common/Ico';
import { P } from '../../../constants/palette';


const PLATFORM_LABEL = {
  VNEXPRESS: 'VnExpress',
  TUOITRE: 'Tuổi Trẻ',
  THANHNIEN: 'Thanh Niên',
  DANTRI: 'Dân Trí',
  GDACS: 'GDACS',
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

const SAFETY_TONES = {
  danger: { bg: P.red50, border: P.red200, iconBg: P.red200, color: P.red600, textColor: P.red700 },
  warning: { bg: P.amber50, border: P.amber200, iconBg: P.amber100, color: P.amber600, textColor: P.amber700 },
  neutral: { bg: P.slate100, border: P.slate300, iconBg: P.slate200, color: P.slate600, textColor: P.slate600 },
};

/**
 * Nội dung thẻ tình trạng khu vực. Không bao giờ khẳng định "an toàn": thiếu vị trí hoặc
 * thiếu dữ liệu thì nói rõ là chưa kiểm tra được, và chỉ cho người dùng cách xử lý.
 */
const getSafetyCard = ({ safetyStatus, safetyFailed, isOffline, locationStatus }) => {
  if (safetyStatus) {
    const isStale = isOffline || safetyFailed;
    const isDanger = safetyStatus.level === 'DANGER';
    const isWarning = safetyStatus.level === 'WARNING';
    const badge = isDanger ? 'Cảnh báo nguy hiểm · 1km' : isWarning ? 'Cần chú ý · 1km' : 'Khu vực quanh bạn · 1km';
    return {
      ...SAFETY_TONES[isDanger ? 'danger' : isWarning ? 'warning' : 'neutral'],
      icon: isDanger ? 'alert-circle' : isWarning ? 'warning' : 'information-circle',
      badge: isStale ? `${badge} · Dữ liệu cũ` : badge,
      title: safetyStatus.headline || 'Chưa ghi nhận nguy hiểm',
      subtitle: safetyStatus.subtitle || 'Dữ liệu có thể chưa đầy đủ, hãy quan sát thực tế.',
      action: 'OPEN',
    };
  }

  const base = { ...SAFETY_TONES.neutral, badge: 'Chưa kiểm tra được khu vực' };
  if (isOffline) {
    return {
      ...base,
      icon: 'cloud-offline',
      title: 'Chưa có kết nối Internet',
      subtitle: 'Không cập nhật được dữ liệu mới. Nếu cần cứu, chạm để bật Phao Bluetooth.',
      action: 'BEACON',
    };
  }
  if (locationStatus === 'denied') {
    return {
      ...base,
      icon: 'location-outline',
      title: 'Chưa bật vị trí',
      subtitle: 'Chạm để bật vị trí và xem cảnh báo quanh bạn.',
      action: 'LOCATE',
    };
  }
  if (locationStatus === 'unavailable') {
    return {
      ...base,
      icon: 'location-outline',
      title: 'Không lấy được vị trí',
      subtitle: 'Kiểm tra GPS của máy rồi chạm để thử lại.',
      action: 'LOCATE',
    };
  }
  if (safetyFailed) {
    return {
      ...base,
      icon: 'refresh',
      title: 'Không tải được cảnh báo',
      subtitle: 'Chạm để thử lại.',
      action: 'RETRY',
    };
  }
  return {
    ...base,
    icon: 'time-outline',
    badge: 'Đang kiểm tra khu vực',
    title: locationStatus === 'ready' ? 'Đang tải cảnh báo quanh bạn...' : 'Đang xác định vị trí của bạn...',
    subtitle: 'Chạm để xem bản đồ trong lúc chờ.',
    action: 'OPEN',
  };
};

const HomeScreen = ({ navigation }) => {
  const { isOffline } = useNetworkStatus();
  const { location: userLocation, status: locationStatus, enable: enableLocation } = useUserLocation();
  const [safetyStatus, setSafetyStatus] = useState(null);
  const [safetyFailed, setSafetyFailed] = useState(false);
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

  const fetchSafetyStatus = useCallback(async ({ latitude, longitude }) => {
    try {
      const res = await API.fieldReports.safetyCheck(latitude, longitude);
      if (!res?.level) throw new Error('Phản hồi thiếu mức cảnh báo');
      setSafetyStatus(res);
      setSafetyFailed(false);
    } catch (e) {
      console.log('Safety check error:', e);
      setSafetyFailed(true);
    }
  }, []);

  useEffect(() => {
    if (userLocation && !isOffline) fetchSafetyStatus(userLocation);
  }, [userLocation, isOffline, fetchSafetyStatus]);

  useEffect(() => {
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
      fetchSafetyStatus(userLocation);
    }
    fetchNews();
  }, [userLocation, fetchSafetyStatus]);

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
            colors={[COLORS.action]}
            tintColor={COLORS.action}
          />
        }
      >
        {/* ─── 1. Tình trạng khu vực bán kính 1km ───────────────────────── */}
        {(() => {
          const card = getSafetyCard({ safetyStatus, safetyFailed, isOffline, locationStatus });
          const handlePress = () => {
            if (card.action === 'LOCATE') return enableLocation();
            if (card.action === 'BEACON') return openBeacon(navigation, 'CITIZEN');
            if (card.action === 'RETRY') return fetchSafetyStatus(userLocation);
            if (safetyStatus?.closest_hazard?.type === 'FIELD_REPORT') {
              return navigation.navigate('CommunityVerifyScreen', { reportId: safetyStatus.closest_hazard.id });
            }
            return navigation.navigate('MapTab');
          };

          return (
            <TouchableOpacity
              style={[styles.safetyStatusCard, { backgroundColor: card.bg, borderColor: card.border }]}
              onPress={handlePress}
              activeOpacity={0.85}
            >
              <View style={[styles.safetyIconBox, { backgroundColor: card.iconBg }]}>
                <Ionicons name={card.icon} size={22} color={card.color} />
              </View>
              <View style={styles.safetyCardLeft}>
                <Text style={[styles.statusLiveText, { color: card.textColor }]}>{card.badge}</Text>
                <Text style={styles.safetyLocationText} numberOfLines={2}>{card.title}</Text>
                <Text style={styles.safetySubtitle} numberOfLines={3}>{card.subtitle}</Text>
              </View>
              <Ionicons name="chevron-forward" size={20} color={card.textColor} />
            </TouchableOpacity>
          );
        })()}

        {/* ─── 2. Hero SOS Section ────────────────────────────────────────── */}
        <View style={styles.heroSosSection}>
          <View style={styles.sosPromptWrap}>
            <Text style={styles.sosPromptTitle}>Bạn đang cần cứu trợ?</Text>
            <Text style={styles.sosPromptDesc}>
              Nhấn giữ nút tròn 2 giây để mở phiếu gửi SOS
            </Text>
          </View>

          <View style={styles.sosCircleContainer}>
            <SOSButton onPress={handleSOS} countdownSec={2} />
          </View>

          <View style={styles.sosTrustPill}>
            <Ionicons name="location-sharp" size={13} color={P.slate500} />
            <Text style={styles.sosTrustText}>Tự điền vị trí nếu bạn đã bật GPS</Text>
          </View>
        </View>

        <TouchableOpacity
          style={[styles.fieldReportCard, isOffline && { borderColor: COLORS.action, borderWidth: 2 }]}
          onPress={() => openBeacon(navigation, 'CITIZEN')}
          activeOpacity={0.85}
          accessibilityRole="button"
        >
          <View style={[styles.tileIconBox, { backgroundColor: P.blue50 }]}>
            <Ionicons name="bluetooth" size={21} color={P.blue700} />
          </View>
          <View style={styles.tileTextWrap}>
            <Text style={styles.fieldReportTitle}>Mất mạng? Bật Phao Bluetooth</Text>
            <Text style={styles.tileSub}>Đội cứu hộ ở gần dò thấy bạn mà không cần 4G hay Wi-Fi</Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={P.slate400} />
        </TouchableOpacity>

        {/* ─── 3. Hành động thiết thực (Không trùng Tab Bar) ─────────────── */}
        <View style={styles.quickSectionHeader}>
          <Text style={styles.sectionHeading}>Tiện ích khẩn cấp</Text>
        </View>

        <TouchableOpacity
          style={styles.fieldReportCard}
          onPress={() => navigation.navigate('FieldReportScreen')}
          activeOpacity={0.85}
        >
          <View style={[styles.tileIconBox, { backgroundColor: P.amber50 }]}>
            <Ionicons name="megaphone" size={21} color={P.orange600} />
          </View>
          <View style={styles.tileTextWrap}>
            <Text style={styles.fieldReportTitle}>Báo tình hình đường sá thực tế</Text>
            <Text style={styles.tileSub}>
              Báo đường ngập, cây đổ, sạt lở hoặc xác nhận nước đã rút
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={P.slate400} />
        </TouchableOpacity>

        <View style={styles.quickGridContainer}>
          <TouchableOpacity
            style={styles.quickTile}
            onPress={() => navigation.navigate('SOSRequestsScreen')}
            activeOpacity={0.82}
          >
            <View style={[styles.tileIconBox, { backgroundColor: P.red50 }]}>
              <Ionicons name="time" size={20} color={P.red700} />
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
            <View style={[styles.tileIconBox, { backgroundColor: P.green50 }]}>
              <Ionicons name="medical" size={20} color={P.green600} />
            </View>
            <View style={styles.tileTextWrap}>
              <Text style={styles.tileTitle}>Hồ sơ Y tế</Text>
              <Text style={styles.tileSub}>Bệnh nền & Người thân</Text>
            </View>
          </TouchableOpacity>
        </View>

        {/* ─── 4. Disaster & Relief News Feed ─────────────────────────── */}
        <View style={styles.newsHeaderRow}>
          <Text style={styles.sectionHeading}>Tin tức thiên tai mới nhất</Text>
        </View>

        {newsLoading && newsList.length === 0 ? (
          <View style={styles.newsLoadingBox}>
            <ActivityIndicator size="small" color={COLORS.action} />
            <Text style={styles.newsLoadingText}>Đang cập nhật tin tức báo chí...</Text>
          </View>
        ) : newsList.length === 0 ? (
          <View style={styles.newsEmptyCard}>
            <Ionicons name="newspaper-outline" size={28} color={P.slate400} style={{ marginBottom: 6 }} />
            <Text style={styles.newsEmptyTitle}>Chưa có bản tin mới</Text>
            <Text style={styles.newsEmptySub}>
              Tin tức cứu trợ và thiên tai chính thống từ báo chí sẽ hiển thị tại đây.
            </Text>
          </View>
        ) : (
          <View style={styles.newsList}>
            {newsList.map((item) => {
              const platformKey = (item.source_platform || '').toUpperCase();
              const platformLabel = PLATFORM_LABEL[platformKey] || item.source_platform || 'Báo chí';
              const sevKey = (item.severity || item.extracted_severity || 'LOW').toUpperCase();
              const sev = SEVERITY[sevKey] || SEVERITY.LOW;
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
                      {platformLabel} · {timeStr}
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
                    const platformLabel = PLATFORM_LABEL[pltKey] || selectedNews?.source_platform || 'Báo chí';
                    return (
                      <View style={[styles.newsSourceBadge, { backgroundColor: P.slate100, borderColor: P.slate200 }]}>
                        <Text style={[styles.newsSourceText, { color: P.slate700 }]}>{platformLabel}</Text>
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
                  <Text style={styles.modalCloseText}><Ico name="close" size={14} /></Text>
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
                        <Ico name="map-marker-outline" /> {selectedNews?.location || selectedNews?.extracted_location}
                      </Text>
                    </View>
                  ) : null}

                  {(selectedNews?.incident_type || selectedNews?.extracted_incident_type) ? (
                    <View style={styles.modalTagChip}>
                      <Text style={styles.modalTagChipText}>
                        <Ico name="waves" /> {selectedNews?.incident_type || selectedNews?.extracted_incident_type}
                      </Text>
                    </View>
                  ) : null}

                  {(() => {
                    const sKey = (selectedNews?.severity || selectedNews?.extracted_severity || 'LOW').toUpperCase();
                    const sev = SEVERITY[sKey] || SEVERITY.LOW;
                    return (
                      <View style={[styles.modalTagChip, { backgroundColor: sev.bg, borderColor: sev.border }]}>
                        <Text style={[styles.modalTagChipText, { color: sev.color, fontWeight: '700' }]}>
                          <Ico name={sev.icon} size={13} /> {sev.label}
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
                    <Text style={styles.modalOpenWebText}>Đọc trên báo gốc <Ico name="open-in-new" /></Text>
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
    fontSize: 12,
    fontWeight: '700',
  },
  safetyLocationText: {
    fontSize: 14,
    fontWeight: '800',
    color: P.slate900,
  },
  safetySubtitle: {
    fontSize: 12,
    color: P.slate600,
    lineHeight: 16,
  },

  // ── Hero SOS Section ───────────────────────────
  heroSosSection: {
    backgroundColor: P.white,
    borderRadius: 20,
    padding: SPACING.lg,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: P.slate200,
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
    color: P.red700,
  },
  sosPromptDesc: {
    fontSize: 12.5,
    color: P.slate500,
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
    backgroundColor: P.slate50,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 99,
    borderWidth: 1,
    borderColor: P.slate200,
  },
  sosTrustText: {
    fontSize: 12,
    color: P.slate500,
    fontWeight: '600',
  },

  // ── Quick Actions ──────────────────────────────
  quickSectionHeader: {
    marginTop: 2,
  },
  sectionHeading: {
    fontSize: 12,
    fontWeight: '800',
    color: COLORS.textSecondary,
  },
  fieldReportCard: {
    backgroundColor: P.white,
    borderRadius: 16,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: P.slate200,
    ...SHADOWS.card,
  },
  fieldReportTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: P.slate900,
  },
  quickGridContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  quickTile: {
    flexGrow: 1,
    flexBasis: 148,
    backgroundColor: P.white,
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: P.slate200,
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
    color: P.slate900,
  },
  tileSub: {
    fontSize: 12,
    color: P.slate500,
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
    fontSize: 12,
    fontWeight: '600',
    color: P.slate500,
  },
  newsSourceBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 6,
    borderWidth: 1,
  },
  newsSourceText: {
    fontSize: 12,
    fontWeight: '800',
  },
  newsSevBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  newsSevText: {
    fontSize: 12,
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
    borderTopColor: P.slate100,
    paddingTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  newsMetaLine: {
    flex: 1,
    fontSize: 12,
    color: P.slate500,
    fontWeight: '500',
  },
  newsReadDetailText: {
    fontSize: 12,
    fontWeight: '700',
    color: P.blue700,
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
    fontSize: 12,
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
    backgroundColor: P.white,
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
    borderBottomColor: P.slate100,
  },
  modalHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modalTimeText: {
    fontSize: 12,
    color: P.slate500,
    fontWeight: '500',
  },
  modalCloseBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: P.slate100,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalCloseText: {
    fontSize: 14,
    color: P.slate500,
    fontWeight: '700',
  },
  modalBodyScroll: {
    paddingHorizontal: 18,
    paddingVertical: 14,
  },
  modalArticleTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: P.slate900,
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
    backgroundColor: P.slate50,
    borderWidth: 1,
    borderColor: P.slate200,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  modalTagChipText: {
    fontSize: 12,
    color: P.slate700,
    fontWeight: '600',
  },
  modalDivider: {
    height: 1,
    backgroundColor: P.slate100,
    marginVertical: 14,
  },
  modalBodyText: {
    fontSize: 14,
    lineHeight: 23,
    color: P.slate700,
    fontWeight: '400',
  },
  modalSourceBox: {
    marginTop: 18,
    padding: 12,
    backgroundColor: P.slate50,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: P.slate200,
    gap: 4,
  },
  modalSourceLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: P.slate500,
  },
  modalSourceUrl: {
    fontSize: 12,
    color: P.blue700,
  },
  modalFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: P.slate100,
  },
  modalOpenWebBtn: {
    flex: 1,
    backgroundColor: P.blue700,
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
  },
  modalOpenWebText: {
    color: P.white,
    fontSize: 13,
    fontWeight: '700',
  },
  modalDismissBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: P.slate100,
  },
  modalDismissText: {
    color: P.slate600,
    fontSize: 13,
    fontWeight: '700',
  },
});

export default HomeScreen;
