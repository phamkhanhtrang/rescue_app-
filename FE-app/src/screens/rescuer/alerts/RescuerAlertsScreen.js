/**
 * src/screens/rescuer/alerts/RescuerAlertsScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Màn hình Thông báo & Chi viện Đội ngũ (Tab 4: ĐỘI NGŨ).
 * Tối ưu hóa:
 *  - Cảnh báo chi viện đồng đội khẩn cấp (Hero Banner khi có đội cần hỗ trợ).
 *  - Thanh chuyển phân loại hoạt động cứu hộ mượt mà với số lượng đếm thực tế.
 *  - Thiết kế thẻ hiện đại, phân định rõ Cảnh báo đỏ, Yêu cầu vật tư, Bản tin chỉ huy.
 *  - Thao tác 1-chạm: Tiếp nhận chi viện và dẫn vào ActiveMission ngay lập tức.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView,
  TouchableOpacity,
  ActivityIndicator, RefreshControl,
} from 'react-native';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import { readableContent } from '../../../constants/layout';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import RescuerHeader from '../../../components/rescuer/common/RescuerHeader';
import CustomModal from '../../../components/common/CustomModal';
import {
  RCOLORS, RFONTS, RSPACING, RRADIUS, RSHADOWS, RLAYOUT,
} from '../../../constants/rescuer/theme';
import API from '../../../services/api';
import { isEmergencyAlert } from '../../../services/alertPolicy';
import { useAuth } from '../../../context/AuthContext';
import Ico from '../../../components/common/Ico';
import { P } from '../../../constants/palette';

const timeAgo = (dateStr) => {
  if (!dateStr) return '';
  const diff = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
  if (diff < 60) return `${diff} giây trước`;
  if (diff < 3600) return `${Math.floor(diff / 60)} phút trước`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} giờ trước`;
  return `${Math.floor(diff / 86400)} ngày trước`;
};

const categories = [
  { id: 'URGENT', label: 'Cảnh báo', icon: 'alert-octagon', color: RCOLORS.primary, background: RCOLORS.primary },
  { id: 'REQUESTS', label: 'Chi viện', icon: 'account-multiple-plus-outline', color: RCOLORS.bgBlue, background: RCOLORS.bgBlue },
  { id: 'SYSTEM', label: 'Hệ thống', icon: 'bell-outline', color: RCOLORS.textSecondary, background: RCOLORS.bgNavy },
];

const RescuerAlertsScreen = ({ navigation, notifications }) => {
  const { userInfo } = useAuth();
  const {
    urgentAlerts, systemAlerts, teamRequests, readRequests, markRequestRead,
    categoryBadgeCounts, openCategory, loading, error, refresh,
  } = notifications;

  const [refreshing, setRefreshing] = useState(false);
  const [accepted, setAccepted] = useState({});
  const [activeTab, setActiveTab] = useState('URGENT'); // 'URGENT' | 'REQUESTS' | 'SYSTEM'

  const selectCategory = category => {
    setActiveTab(category);
    openCategory(category);
  };

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await refresh();
    } finally {
      setRefreshing(false);
    }
  };

  const [modalConfig, setModalConfig] = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
  });

  const handleAccept = async (requestId) => {
    if (!userInfo?.id) {
      setModalConfig({
        visible: true,
        type: 'error',
        title: 'Lỗi',
        message: 'Không tìm thấy thông tin định danh của bạn.',
      });
      return;
    }
    try {
      const mission = await API.missions.acceptSupport(requestId);
      markRequestRead(requestId);
      setAccepted(prev => ({ ...prev, [requestId]: true }));
      navigation.navigate('MissionsTab', { screen: 'ActiveMissionScreen', params: { missionId: mission.id } });
    } catch (err) {
      setModalConfig({
        visible: true,
        type: 'error',
        title: 'Không thể tiếp nhận',
        message: err.message || 'Yêu cầu có thể đã được một đội khác tiếp nhận.',
      });
    }
  };

  if (loading) {
    return (
      <ScreenSafeArea style={styles.safe}>
        <RescuerHeader />
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={RCOLORS.action} />
          <Text style={styles.loadingText}>Đang tải thông báo...</Text>
        </View>
      </ScreenSafeArea>
    );
  }

  return (
    <ScreenSafeArea style={styles.safe}>
      <RescuerHeader />

      {/* ─── 1. THANH CHUYỂN PHÂN LOẠI HOẠT ĐỘNG CỨU HỘ ───────────────────────── */}
      <View style={styles.tabBarWrapper}>
        <View style={[styles.segmentedContainer, readableContent]}>
          {categories.map(({ id, label, icon, color, background }) => {
            const selected = activeTab === id;
            const count = categoryBadgeCounts[id];
            return (
              <TouchableOpacity
                key={id}
                style={[styles.segmentBtn, selected && styles.segmentBtnActive, selected && { backgroundColor: background }]}
                onPress={() => selectCategory(id)}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                accessibilityLabel={count ? `${label}, ${count} tin mới` : label}
              >
                <MaterialCommunityIcons name={icon} size={16} color={selected ? P.white : color} />
                <Text
                  style={[styles.segmentText, selected && styles.segmentTextActive]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {label}
                </Text>
                {count > 0 && (
                  <View style={styles.segmentBadge}>
                    <Text style={styles.segmentBadgeText}>{count > 99 ? '99+' : count}</Text>
                  </View>
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[styles.content, readableContent]}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[RCOLORS.action]} />}
      >
        {/* Banner khẩn cấp nếu có đồng đội kêu gọi chi viện */}
        {teamRequests.length > 0 && activeTab !== 'REQUESTS' && (
          <TouchableOpacity
            style={styles.heroSupportCallout}
            onPress={() => selectCategory('REQUESTS')}
          >
            <View style={styles.heroSupportIcon}>
              <MaterialCommunityIcons name="alert-decagram" size={24} color={P.white} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.heroSupportTitle}>
                Có {teamRequests.length} yêu cầu chi viện từ đồng đội
              </Text>
              <Text style={styles.heroSupportSub}>
                Chạm vào đây để xem chi tiết và tham gia ứng cứu ngay.
              </Text>
            </View>
            <MaterialCommunityIcons name="chevron-right" size={22} color={P.white} />
          </TouchableOpacity>
        )}

        {!!error && (
          <TouchableOpacity style={styles.errorCard} onPress={refresh}>
            <Text style={styles.errorText}>{error}</Text>
            <Text style={styles.retryText}>Chạm để tải lại</Text>
          </TouchableOpacity>
        )}

        {/* ─── 2. TAB: CẢNH BÁO & CHỈ ĐẠO ──────────────────────────────── */}
        {activeTab === 'URGENT' && (
          <>
            <View style={styles.sectionHeader}>
              <MaterialCommunityIcons name="alert-octagon-outline" size={20} color={RCOLORS.primary} />
              <Text style={styles.sectionTitle}>Cảnh báo & chỉ đạo từ Ban Chỉ huy</Text>
            </View>

            {urgentAlerts.length === 0 ? (
              <View style={styles.emptyCard}>
                <MaterialCommunityIcons name="shield-check" size={48} color={RCOLORS.statusGreen} />
                <Text style={styles.emptyTitle}>Chưa có cảnh báo & chỉ đạo</Text>
                <Text style={styles.emptyText}>Hiện không có cảnh báo khẩn cấp hay thông báo chỉ đạo nào từ Ban Chỉ Huy.</Text>
              </View>
            ) : urgentAlerts.map(alertItem => {
                const emergency = isEmergencyAlert(alertItem);
                return (
                <View key={alertItem.id} style={[styles.urgentCard, !emergency && styles.directiveCard, !alertItem.is_read && styles.unreadCard]}>
                  <View style={styles.urgentHeader}>
                    <View style={styles.badgeRow}>
                      <View style={[styles.alertTag, !emergency && styles.directiveTag]}>
                        <Text style={[styles.alertTagText, !emergency && styles.directiveTagText]}>
                          {emergency ? 'Khẩn cấp' : 'Chỉ đạo'}
                        </Text>
                      </View>
                      <View style={styles.zoneTag}>
                        <Text style={styles.zoneTagText}>{alertItem.zone_name || 'Toàn địa bàn'}</Text>
                      </View>
                    </View>
                    <Text style={styles.urgentTime}>{timeAgo(alertItem.created_at)}</Text>
                  </View>

                  <Text style={[styles.urgentTitle, !alertItem.is_read && styles.unreadText]}>{alertItem.title}</Text>
                  <Text style={styles.urgentDesc}>{alertItem.description}</Text>

                  <View style={styles.urgentFooter}>
                    <Text style={[styles.readStatusText, !alertItem.is_read && styles.unreadText]}>
                      {alertItem.is_read ? 'Đã ghi nhận' : 'Tin mới chưa xem'}
                    </Text>
                    <TouchableOpacity
                      style={[styles.urgentAction, !emergency && styles.directiveAction]}
                      onPress={() => navigation.navigate('AlertDetail', { alertId: alertItem.id })}
                    >
                      <Text style={styles.urgentActionText}>Xem chi tiết</Text>
                      <MaterialCommunityIcons name="arrow-right" size={14} color={P.white} />
                    </TouchableOpacity>
                  </View>
                </View>
                );
              })}
          </>
        )}

        {/* ─── 3. TAB: YÊU CẦU CHI VIỆN TỪ CÁC ĐỘI ──────────────────────── */}
        {activeTab === 'REQUESTS' && (
          <>
            <View style={styles.sectionHeader}>
              <MaterialCommunityIcons name="account-group-outline" size={20} color={RCOLORS.bgBlue} />
              <Text style={styles.sectionTitle}>Danh sách đội bạn cần chi viện</Text>
            </View>

            {teamRequests.length === 0 ? (
              <View style={styles.emptyCard}>
                <MaterialCommunityIcons name="checkbox-marked-circle-outline" size={48} color={RCOLORS.statusGreen} />
                <Text style={styles.emptyTitle}>Chưa có yêu cầu chi viện</Text>
                <Text style={styles.emptyText}>Các đội khác hiện đang kiểm soát tốt địa bàn.</Text>
              </View>
            ) : teamRequests.map(req => (
              <View key={req.id} style={[styles.requestCard, !readRequests.has(req.id) && styles.unreadCard]}>
                <View style={styles.requestHeader}>
                  <View style={styles.requestIconBox}>
                    <MaterialCommunityIcons name="shield-alert" size={22} color={RCOLORS.primary} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[styles.requestFrom, !readRequests.has(req.id) && styles.unreadText]}>
                      {req.rescuer_name || req.requester_name || 'Đội Cứu Hộ'}
                    </Text>
                    <Text style={styles.requestZone}><Ico name="map-marker-outline" /> Khu vực: {req.zone_name || 'Hiện trường sự cố'}</Text>
                  </View>
                  <Text style={styles.requestTime}>{timeAgo(req.created_at || req.joined_at)}</Text>
                </View>
                {!readRequests.has(req.id) && <Text style={[styles.readStatusText, styles.unreadText]}>Chưa đọc</Text>}

                <View style={styles.requestNeedsBox}>
                  <Text style={styles.requestNeedsTitle}>Yêu cầu nguồn lực:</Text>
                  <Text style={styles.requestNeedsContent}>
                    {req.resource_type || 'Thiết bị cứu hộ'} · Số lượng: {req.quantity || 1}
                  </Text>
                  {!!req.note && (
                    <Text style={styles.requestNote}><Ico name="message-text-outline" /> "{req.note}"</Text>
                  )}
                </View>

                <View style={styles.requestActionRow}>
                  <TouchableOpacity
                    style={[styles.acceptBtn, accepted[req.id] && styles.acceptedBtn]}
                    disabled={!!accepted[req.id]}
                    onPress={() => handleAccept(req.id)}
                  >
                    <MaterialCommunityIcons
                      name={accepted[req.id] ? 'check-bold' : 'hand-heart'}
                      size={18}
                      color={P.white}
                    />
                    <Text style={styles.acceptBtnText}>
                      {accepted[req.id] ? 'Đã tiếp nhận' : 'Chấp nhận chi viện'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.detailBtn}
                    onPress={() => {
                      markRequestRead(req.id);
                      navigation.navigate('MissionsTab', {
                        screen: 'ZoneDetailScreen',
                        params: { zoneId: req.zone },
                      });
                    }}
                  >
                    <Text style={styles.detailBtnText}>Chi tiết vùng</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}
          </>
        )}

        {/* ─── 4. TAB: THÔNG BÁO HỆ THỐNG ───────────────────────────────── */}
        {activeTab === 'SYSTEM' && (
          <>
            <View style={styles.sectionHeader}>
              <MaterialCommunityIcons name="information-outline" size={20} color={RCOLORS.textSecondary} />
              <Text style={styles.sectionTitle}>Thông báo từ hệ thống</Text>
            </View>

            {systemAlerts.length === 0 ? (
              <View style={styles.emptyCard}>
                <MaterialCommunityIcons name="bell-sleep-outline" size={48} color={RCOLORS.textHint} />
                <Text style={styles.emptyTitle}>Không có tin mới</Text>
                <Text style={styles.emptyText}>Hiện chưa có thông báo kỹ thuật hoặc điều phối từ hệ thống.</Text>
              </View>
            ) : systemAlerts.map(sa => (
              <TouchableOpacity
                key={sa.id}
                style={styles.systemCard}
                onPress={() => navigation.navigate('AlertDetail', { alertId: sa.id })}
              >
                <View style={styles.systemHeader}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <View style={styles.systemTitleRow}>
                      {!sa.is_read && <View style={styles.systemUnreadDot} />}
                      <Text style={[styles.systemTitle, !sa.is_read && styles.systemTitleUnread]}>{sa.title}</Text>
                    </View>
                    <Text style={styles.systemMeta}>{sa.zone_name || 'Toàn hệ thống'} · {timeAgo(sa.created_at)}</Text>
                  </View>
                  <MaterialCommunityIcons name="chevron-right" size={20} color={RCOLORS.textSecondary} />
                </View>
                <Text style={styles.systemDesc} numberOfLines={2}>{sa.description}</Text>
              </TouchableOpacity>
            ))}
          </>
        )}
      </ScrollView>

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
  safe: { flex: 1, backgroundColor: RCOLORS.bgApp },
  loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  loadingText: { fontSize: RFONTS.sm, color: RCOLORS.textSecondary, fontWeight: '500' },
  content: { padding: RLAYOUT.screenPadding, paddingBottom: 40, gap: RSPACING.md },

  // Segmented Bar
  tabBarWrapper: { backgroundColor: RCOLORS.bgWhite, paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: P.slate200, ...RSHADOWS.card },
  segmentedContainer: { flexDirection: 'row', backgroundColor: P.slate100, borderRadius: RRADIUS.md, padding: 3, gap: 4 },
  segmentBtn: { flex: 1, height: 38, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: RRADIUS.sm },
  segmentBtnActive: { ...RSHADOWS.card },
  segmentBadge: { position: 'absolute', top: -4, right: -2, minWidth: 17, height: 17, paddingHorizontal: 3, borderRadius: 9, borderWidth: 1, borderColor: P.white, backgroundColor: RCOLORS.primary, alignItems: 'center', justifyContent: 'center', zIndex: 1 },
  segmentBadgeText: { color: P.white, fontSize: 11, fontWeight: '800', includeFontPadding: false },
  segmentText: { flexShrink: 1, fontSize: 12, fontWeight: '600', color: RCOLORS.textSecondary },
  segmentTextActive: { color: P.white, fontWeight: '800' },

  // Hero Support Callout
  heroSupportCallout: { backgroundColor: RCOLORS.primary, borderRadius: RRADIUS.md, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, ...RSHADOWS.card },
  heroSupportIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' },
  heroSupportTitle: { color: P.white, fontSize: 12, fontWeight: '800' },
  heroSupportSub: { color: 'rgba(255,255,255,0.85)', fontSize: RFONTS.xs },

  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  sectionTitle: { fontSize: 12, fontWeight: '800', color: RCOLORS.textSecondary },

  // Urgent / Directive Card
  urgentCard: { backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.lg, padding: RSPACING.base, gap: 10, borderLeftWidth: 4, borderLeftColor: P.slate200, ...RSHADOWS.card },
  directiveCard: { borderLeftColor: RCOLORS.bgBlue },
  unreadCard: { backgroundColor: P.red50, borderColor: RCOLORS.primary },
  unreadText: { color: RCOLORS.primary },
  urgentHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  badgeRow: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  alertTag: { backgroundColor: P.red50, paddingHorizontal: 8, paddingVertical: 3, borderRadius: RRADIUS.sm },
  alertTagText: { color: RCOLORS.primary, fontSize: 12, fontWeight: '800' },
  directiveTag: { backgroundColor: P.blue50 },
  directiveTagText: { color: RCOLORS.bgBlue },
  zoneTag: { backgroundColor: P.slate100, paddingHorizontal: 8, paddingVertical: 3, borderRadius: RRADIUS.sm },
  zoneTagText: { color: RCOLORS.textSecondary, fontSize: 12, fontWeight: '600' },
  urgentTime: { fontSize: RFONTS.xs, color: RCOLORS.textHint },
  urgentTitle: { fontSize: RFONTS.base, fontWeight: '800', color: RCOLORS.textPrimary, lineHeight: 22 },
  urgentDesc: { fontSize: RFONTS.sm, color: RCOLORS.textSecondary, lineHeight: 20 },
  urgentFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 6, borderTopWidth: 1, borderTopColor: P.slate100 },
  readStatusText: { fontSize: RFONTS.xs, color: RCOLORS.textHint },
  urgentAction: { backgroundColor: RCOLORS.primary, paddingHorizontal: 12, paddingVertical: 7, borderRadius: RRADIUS.sm, flexDirection: 'row', alignItems: 'center', gap: 4 },
  directiveAction: { backgroundColor: RCOLORS.bgBlue },
  urgentActionText: { color: P.white, fontSize: 12, fontWeight: '800' },

  // Request Card
  requestCard: { backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.lg, padding: RSPACING.base, gap: 12, ...RSHADOWS.card, borderWidth: 1, borderColor: P.slate200 },
  requestHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  requestIconBox: { width: 38, height: 38, borderRadius: 19, backgroundColor: P.red50, alignItems: 'center', justifyContent: 'center' },
  requestFrom: { fontSize: RFONTS.sm, fontWeight: '800', color: RCOLORS.textPrimary },
  requestZone: { fontSize: RFONTS.xs, color: RCOLORS.textSecondary },
  requestTime: { fontSize: RFONTS.xs, color: RCOLORS.textHint },
  requestNeedsBox: { backgroundColor: P.slate50, borderRadius: RRADIUS.sm, padding: 10, gap: 4, borderWidth: 1, borderColor: P.slate200 },
  requestNeedsTitle: { fontSize: 12, fontWeight: '800', color: RCOLORS.textSecondary },
  requestNeedsContent: { fontSize: RFONTS.sm, fontWeight: '700', color: RCOLORS.textPrimary },
  requestNote: { fontSize: RFONTS.xs, color: RCOLORS.textSecondary, fontStyle: 'italic', marginTop: 2 },
  requestActionRow: { flexDirection: 'row', gap: 8 },
  acceptBtn: { flex: 1, height: 44, backgroundColor: RCOLORS.action, borderRadius: RRADIUS.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  acceptedBtn: { backgroundColor: RCOLORS.statusGreen },
  acceptBtnText: { color: P.white, fontSize: RFONTS.xs, fontWeight: '800' },
  detailBtn: { height: 44, paddingHorizontal: 14, borderRadius: RRADIUS.md, borderWidth: 1, borderColor: P.slate300, alignItems: 'center', justifyContent: 'center' },
  detailBtnText: { color: RCOLORS.textSecondary, fontSize: RFONTS.xs, fontWeight: '700' },

  // System Card
  systemCard: { backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.md, padding: 14, gap: 6, ...RSHADOWS.card },
  systemHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  systemTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  systemUnreadDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: P.blue700 },
  systemTitle: { flexShrink: 1, fontSize: RFONTS.sm, fontWeight: '400', color: RCOLORS.textPrimary },
  systemTitleUnread: { fontWeight: '800' },
  systemMeta: { fontSize: RFONTS.xs, color: RCOLORS.textHint },
  systemDesc: { fontSize: RFONTS.xs, color: RCOLORS.textSecondary, lineHeight: 18 },

  emptyCard: { padding: 40, alignItems: 'center', gap: 10, backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.lg },
  emptyTitle: { fontSize: RFONTS.base, fontWeight: '700', color: RCOLORS.textPrimary },
  emptyText: { color: RCOLORS.textSecondary, fontSize: RFONTS.sm, textAlign: 'center', lineHeight: 20 },
  errorCard: { backgroundColor: P.red50, padding: 16, borderRadius: RRADIUS.md, alignItems: 'center', gap: 6, borderWidth: 1, borderColor: P.red300 },
  errorText: { color: RCOLORS.primary, fontSize: RFONTS.sm, textAlign: 'center' },
  retryText: { color: RCOLORS.action, fontSize: RFONTS.xs, fontWeight: '800' },
});

export default RescuerAlertsScreen;
