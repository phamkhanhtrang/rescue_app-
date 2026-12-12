/**
 * src/screens/citizen/sos/SOSRequestsScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Lịch sử các yêu cầu SOS đã gửi.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useCallback, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity, Image,
  ActivityIndicator, RefreshControl,
} from 'react-native';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import SentinelHeader from '../../../components/citizen/common/SentinelHeader';
import { COLORS, FONTS, SPACING, RADIUS, SHADOWS, LAYOUT } from '../../../constants/citizen/theme';
import { records, getDraft, remember, clearDraft, forget, trackingKey } from '../../../services/sosStorage';
import { apiClient, BASE_URL } from '../../../services/apiClient';
import API from '../../../services/api';
import { useAuth } from '../../../context/AuthContext';

const cleanAddress = (addr) => {
  if (!addr) return '';
  let res = String(addr).replace(/Zone\s*AI\s*/gi, 'Khu vực Cứu hộ ');
  res = res.replace(/\(\d+\s*SOS\)/gi, '').trim();
  return res;
};

const STATUS = {
  PENDING: 'CHỜ PHÂN CÔNG',
  ACKNOWLEDGED: 'ĐÃ TIẾP NHẬN',
  IN_PROGRESS: 'ĐANG HỖ TRỢ',
  RESOLVED: 'HOÀN THÀNH',
  CANCELLED: 'ĐÃ HỦY',
};

const STATUS_COLOR = {
  PENDING: '#FB8C00',
  ACKNOWLEDGED: '#1565C0',
  IN_PROGRESS: '#0288D1',
  RESOLVED: '#43A047',
  CANCELLED: '#64748B',
  REJECTED: '#C62828',
};

const EMERGENCY_LABEL = {
  RESCUE: '🚨 Cứu hộ / Sơ tán',
  EVACUATION: '🚨 Cứu hộ / Sơ tán',
  MEDICAL: '🏥 Y tế / Cấp cứu',
  FOOD: '🍽️ Lương thực / Tiếp tế',
  SUPPLY: '🍽️ Lương thực / Tiếp tế',
  FIRE: '🔥 Hỏa hoạn',
  OTHER: '… Khác',
};

const isSystemRejected = (item) =>
  item?.verification_status === 'INCORRECT' || item?.trust_tier === 'AUTO_REJECTED';

const isCancelledOrRejected = (item) =>
  item?.status === 'CANCELLED' || isSystemRejected(item);

export default function SOSRequestsScreen({ navigation }) {
  const { userInfo } = useAuth();
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filterTab, setFilterTab] = useState('ALL'); // 'ALL' | 'ACTIVE' | 'RESOLVED' | 'CANCELLED'

  const load = useCallback(async () => {
    setError('');
    const local = await records();
    try {
      const draft = await getDraft();
      if (draft) {
        const recovered = await apiClient('/rescue_operations/sos/draft/', { headers: { 'X-SOS-Key': draft } });
        if (recovered.sos) {
          await remember(recovered.sos, draft);
          await clearDraft();
        }
      }

      if (userInfo?.id) {
        // Đã đăng nhập: lấy chuẩn từ Database để đồng bộ khi xóa/sửa bản ghi
        const response = await API.sos.getAll({ citizen: userInfo.id });
        const serverRows = response.results || [];
        const serverIds = new Set(serverRows.map(item => item.id));
        const staleLocalIds = local.filter(item => !serverIds.has(item.id)).map(item => item.id);
        if (staleLocalIds.length > 0) {
          await forget(staleLocalIds);
        }
        setItems(
          [...serverRows].sort(
            (a, b) => new Date(b.sent_at || b.created_at || 0) - new Date(a.sent_at || a.created_at || 0)
          )
        );
      } else {
        // Khách chưa đăng nhập: đối chiếu với server theo trackingKey, dọn bản ghi 404 đã bị xóa
        const currentLocal = await records();
        const verified = [];
        const deletedIds = [];
        for (const item of currentLocal) {
          try {
            const key = await trackingKey(item.id);
            if (!key) {
              verified.push(item);
              continue;
            }
            const detail = await apiClient(`/rescue_operations/sos/${item.id}/`, {
              headers: { 'X-SOS-Key': key },
            });
            verified.push(detail);
          } catch (err) {
            if (err?.status === 404 || err?.status === 403) {
              deletedIds.push(item.id);
            } else {
              verified.push(item);
            }
          }
        }
        if (deletedIds.length > 0) {
          await forget(deletedIds);
        }
        setItems(
          verified.sort(
            (a, b) => new Date(b.sent_at || b.created_at || 0) - new Date(a.sent_at || a.created_at || 0)
          )
        );
      }
    } catch (e) {
      // Mất mạng / lỗi kết nối: tạm hiển thị dữ liệu lưu cục bộ trên máy
      setItems(
        [...local].sort(
          (a, b) => new Date(b.sent_at || b.created_at || 0) - new Date(a.sent_at || a.created_at || 0)
        )
      );
      setError(e.message || 'Không thể tải danh sách yêu cầu.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userInfo?.id]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const filteredItems = items.filter(item => {
    if (filterTab === 'ACTIVE') return !isCancelledOrRejected(item) && item.status !== 'RESOLVED';
    if (filterTab === 'RESOLVED') return item.status === 'RESOLVED' && !isSystemRejected(item);
    if (filterTab === 'CANCELLED') return isCancelledOrRejected(item);
    return true;
  });

  return (
    <ScreenSafeArea style={styles.safe}>
      <SentinelHeader showBack onBack={() => navigation.goBack()} />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              load();
            }}
            colors={[COLORS.primary]}
          />
        }
      >
        {/* Title Header */}
        <View style={styles.headerRow}>
          <View style={styles.headerIconBox}>
            <Text style={styles.headerIcon}>📋</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.kicker}>NHẬT KÝ CỨU HỘ</Text>
            <Text style={styles.title}>Lịch Sử Yêu Cầu SOS</Text>
          </View>
        </View>

        <Text style={styles.subtitle}>
          Theo dõi tiến độ, trao đổi thông tin với trung tâm điều phối và cập nhật trạng thái khẩn cấp.
        </Text>

        {/* Filter Tabs */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.tabRow}
        >
          <TouchableOpacity
            style={[styles.tabBtn, filterTab === 'ALL' && styles.tabBtnActive]}
            onPress={() => setFilterTab('ALL')}
          >
            <Text style={[styles.tabText, filterTab === 'ALL' && styles.tabTextActive]}>
              Tất cả ({items.length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabBtn, filterTab === 'ACTIVE' && styles.tabBtnActive]}
            onPress={() => setFilterTab('ACTIVE')}
          >
            <Text style={[styles.tabText, filterTab === 'ACTIVE' && styles.tabTextActive]}>
              Đang xử lý ({items.filter(i => !isCancelledOrRejected(i) && i.status !== 'RESOLVED').length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabBtn, filterTab === 'RESOLVED' && styles.tabBtnActive]}
            onPress={() => setFilterTab('RESOLVED')}
          >
            <Text style={[styles.tabText, filterTab === 'RESOLVED' && styles.tabTextActive]}>
              Hoàn thành ({items.filter(i => i.status === 'RESOLVED' && !isSystemRejected(i)).length})
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.tabBtn, filterTab === 'CANCELLED' && styles.tabBtnActive]}
            onPress={() => setFilterTab('CANCELLED')}
          >
            <Text style={[styles.tabText, filterTab === 'CANCELLED' && styles.tabTextActive]}>
              Đã / Bị hủy ({items.filter(i => isCancelledOrRejected(i)).length})
            </Text>
          </TouchableOpacity>
        </ScrollView>

        {!!error && (
          <TouchableOpacity style={styles.errorCard} onPress={load}>
            <Text style={styles.errorText}>⚠️ {error}</Text>
            <Text style={styles.retryText}>Chạm để thử lại ↻</Text>
          </TouchableOpacity>
        )}

        {loading && <ActivityIndicator size="large" color={COLORS.primary} style={{ marginVertical: 20 }} />}

        {!loading && !filteredItems.length && (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyIcon}>🚨</Text>
            <Text style={styles.emptyTitle}>Không có yêu cầu nào</Text>
            <Text style={styles.emptyText}>
              {filterTab === 'ALL'
                ? 'Bạn chưa gửi yêu cầu SOS nào. Tín hiệu SOS khi gửi sẽ xuất hiện ở đây.'
                : 'Không có yêu cầu phù hợp với bộ lọc đã chọn.'}
            </Text>
          </View>
        )}

        {filteredItems.map(item => {
          const rejected = isSystemRejected(item);
          const color = rejected ? STATUS_COLOR.REJECTED : (STATUS_COLOR[item.status] || STATUS_COLOR.PENDING);
          const statusLabel = rejected
            ? 'BỊ HỦY'
            : (item.status === 'CANCELLED' ? 'ĐÃ HỦY' : (STATUS[item.status] || 'SOS ĐÃ GỬI'));
          const emergencyLabel = EMERGENCY_LABEL[String(item.emergency_type || '').toUpperCase()] || item.emergency_type || 'Yêu cầu cứu trợ khẩn cấp';
          const shortCode = item.id ? `#${String(item.id).slice(0, 8).toUpperCase()}` : '';
          return (
            <TouchableOpacity
              key={item.id}
              style={styles.requestCard}
              activeOpacity={0.88}
              onPress={() => navigation.navigate('SOSTrackingScreen', { sosId: item.id })}
            >
              <View style={[styles.cardStripe, { backgroundColor: color }]} />
              <View style={styles.cardBody}>
                <View style={styles.cardHeader}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <View style={[styles.statusBadge, { backgroundColor: `${color}18` }]}>
                      <View style={[styles.badgeDot, { backgroundColor: color }]} />
                      <Text style={[styles.badgeText, { color }]}>{statusLabel}</Text>
                    </View>
                    {!!shortCode && (
                      <Text style={{ fontSize: 11, fontWeight: '700', color: '#475569' }}>{shortCode}</Text>
                    )}
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={COLORS.textHint} />
                </View>

                <View style={styles.titleRow}>
                  <Text style={styles.requestTitle} numberOfLines={2}>
                    {emergencyLabel}
                  </Text>
                  <View style={styles.timeInline}>
                    <Ionicons name="time-outline" size={13} color={COLORS.textHint} />
                    <Text style={styles.metaText}>
                      {new Date(item.sent_at || item.created_at).toLocaleString('vi-VN')}
                    </Text>
                  </View>
                </View>

                {!!item.address && (
                  <View style={styles.infoRow}>
                    <Ionicons name="location-outline" size={14} color={COLORS.primary} style={styles.infoIcon} />
                    <Text numberOfLines={2} style={styles.addressText}>
                      {cleanAddress(item.address)}
                    </Text>
                  </View>
                )}

                {item.people_count > 0 && (
                  <View style={styles.infoRow}>
                    <Ionicons name="people-outline" size={14} color={COLORS.textPrimary} />
                    <Text style={styles.peopleText}>Số người cần giúp: {item.people_count} người</Text>
                  </View>
                )}

                {/* Ảnh hiện trường đính kèm */}
                {Array.isArray(item.images) && item.images.length > 0 && (
                  <View style={styles.imageWrap}>
                    <View style={styles.infoRow}>
                      <Ionicons name="camera-outline" size={13} color={COLORS.textSecondary} />
                      <Text style={styles.imageLabel}>Ảnh hiện trường gửi kèm:</Text>
                    </View>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.imageRow}>
                      {item.images.map((img, idx) => {
                        const raw = typeof img === 'string' ? img : (img.image || img.url || '');
                        if (!raw) return null;
                        const imgUrl = raw.startsWith('http') ? raw : `${BASE_URL}${raw}`;
                        return (
                          <Image
                            key={idx}
                            source={{ uri: imgUrl }}
                            style={styles.evidenceImage}
                            resizeMode="cover"
                          />
                        );
                      })}
                    </ScrollView>
                  </View>
                )}

                {/* Thanh điều hướng theo dõi */}
                <View style={styles.trackingHintRow}>
                  <Text style={styles.trackingHintText}>Chạm để xem vị trí đội cứu hộ & lộ trình</Text>
                  <Ionicons name="arrow-forward" size={14} color="#1D4ED8" />
                </View>
              </View>
            </TouchableOpacity>
          );
        })}

        <TouchableOpacity
          style={styles.newSosBtn}
          onPress={() => navigation.navigate('AnonymousSOSScreen')}
          activeOpacity={0.85}
        >
          <Text style={styles.newSosText}>＋ GỬI YÊU CẦU SOS MỚI</Text>
        </TouchableOpacity>
      </ScrollView>
    </ScreenSafeArea>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bgLight },
  content: { padding: LAYOUT.screenPadding, paddingBottom: 36, gap: SPACING.md },

  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerIconBox: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: COLORS.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerIcon: { fontSize: 24 },
  kicker: { fontSize: 11, color: COLORS.primary, fontWeight: '800', letterSpacing: 1.2 },
  title: { fontSize: 22, color: COLORS.textPrimary, fontWeight: '900' },
  subtitle: { fontSize: 13, lineHeight: 19, color: COLORS.textSecondary },

  tabRow: {
    flexDirection: 'row',
    backgroundColor: '#E2E8F0',
    borderRadius: 12,
    padding: 4,
    gap: 4,
    minWidth: '100%',
  },
  tabBtn: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: 'center',
    borderRadius: 8,
  },
  tabBtnActive: {
    backgroundColor: '#FFFFFF',
    ...SHADOWS.card,
  },
  tabText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#64748B',
  },
  tabTextActive: {
    color: COLORS.textPrimary,
    fontWeight: '800',
  },

  errorCard: {
    backgroundColor: COLORS.primaryLight,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    borderWidth: 1,
    borderColor: '#FFCDD2',
    gap: 4,
  },
  errorText: { color: COLORS.primary, fontSize: 13 },
  retryText: { color: COLORS.primary, fontSize: 11, fontWeight: '800' },

  emptyCard: {
    backgroundColor: COLORS.bgWhite,
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    gap: 8,
    ...SHADOWS.card,
  },
  emptyIcon: { fontSize: 36 },
  emptyTitle: { fontSize: 16, color: COLORS.textPrimary, fontWeight: '800' },
  emptyText: { fontSize: 13, lineHeight: 18, color: COLORS.textSecondary, textAlign: 'center' },

  requestCard: {
    backgroundColor: COLORS.bgWhite,
    borderRadius: 16,
    overflow: 'hidden',
    flexDirection: 'row',
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOWS.card,
  },
  cardStripe: { width: 6 },
  cardBody: { flex: 1, padding: 14, gap: 6 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeDot: { width: 6, height: 6, borderRadius: 3 },
  badgeText: { fontSize: 11, fontWeight: '800', letterSpacing: 0.5 },
  cardArrow: { fontSize: 20, color: COLORS.textHint },

  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  requestTitle: { flex: 1, fontSize: 16, fontWeight: '800', color: COLORS.textPrimary },
  timeInline: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 },
  metaText: { fontSize: 11, color: COLORS.textHint },
  infoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6 },
  infoIcon: { marginTop: 2 },
  addressText: { flex: 1, fontSize: 13, color: COLORS.textSecondary, lineHeight: 18 },
  peopleText: { fontSize: 12, fontWeight: '700', color: COLORS.textPrimary },
  imageWrap: { marginTop: 4, gap: 4 },
  imageLabel: { fontSize: 11, fontWeight: '700', color: COLORS.textSecondary },
  imageRow: { gap: 8, paddingVertical: 2 },
  evidenceImage: { width: 72, height: 72, borderRadius: 8, backgroundColor: '#E2E8F0' },
  noteBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: 8,
    padding: 8,
    borderLeftWidth: 3,
    borderLeftColor: COLORS.primary,
    marginTop: 4,
    gap: 2,
  },
  noteLabel: { fontSize: 11, fontWeight: '700', color: COLORS.textSecondary },
  noteText: { fontSize: 12, color: COLORS.textPrimary, lineHeight: 16 },
  trackingHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 8,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  trackingHintText: { fontSize: 11, fontWeight: '700', color: '#1D4ED8' },
  trackingHintArrow: { fontSize: 13, fontWeight: '800', color: '#1D4ED8' },

  newSosBtn: {
    height: 52,
    backgroundColor: COLORS.primary,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    ...SHADOWS.sos,
  },
  newSosText: { color: COLORS.textWhite, fontWeight: '900', fontSize: 14, letterSpacing: 0.8 },
});
