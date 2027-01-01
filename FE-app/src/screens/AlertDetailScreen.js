import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, ActivityIndicator, Linking,
  Modal, TextInput, Pressable, KeyboardAvoidingView, Platform, StyleSheet,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import API from '../services/api';
import useLiveRefresh from '../hooks/useLiveRefresh';
import { alertLocationParams, isEmergencyAlert } from '../services/alertPolicy';
import { useAuth } from '../context/AuthContext';
import { contentParts } from '../services/contentLinks';
import { formatZoneDisplayName } from '../utils/rescuerFormatters';
import CustomModal from '../components/common/CustomModal';
import Ico from '../components/common/Ico';
import { P } from '../constants/palette';

const ACCEPTANCE_TIMEOUT_MINUTES = 120;

export default function AlertDetailScreen({ route, navigation }) {
  const { alertId } = route.params || {};
  const { userRole, userInfo } = useAuth();
  const [item, setItem] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [pendingMission, setPendingMission] = useState(null);
  const [zoneDetail, setZoneDetail] = useState(null);
  const [showDeclineModal, setShowDeclineModal] = useState(false);
  const [declineReason, setDeclineReason] = useState('');
  const [declining, setDeclining] = useState(false);
  const [feedback, setFeedback] = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
  });

  useEffect(() => {
    setItem(null);
    setError('');
    setPendingMission(null);
    setZoneDetail(null);
    setLoading(true);
  }, [alertId]);

  const load = useCallback(async isCurrent => {
    try {
      const params = alertLocationParams();
      const data = await API.alerts.getDetails(alertId, params);
      if (!isCurrent()) return;
      setItem(data);
      setError('');

      // Opening this actual detail is the only action that acknowledges reading.
      if (!data.is_read) {
        await API.alerts.markRead(alertId, data.publication, params);
        if (isCurrent()) setItem({ ...data, is_read: true });
      }

      if (userRole === 'RESCUER' && data.category === 'team_assigned' && userInfo?.id) {
        const missionsRes = await API.missions.getAll({ rescuer_id: userInfo.id }).catch(() => ({ results: [] }));
        if (!isCurrent()) return;
        const rows = missionsRes.results || [];
        const matched = rows.find(m =>
          m.status === 'PENDING_ACCEPTANCE' &&
          (!data.zone || String(m.zone) === String(data.zone))
        ) || null;
        setPendingMission(matched);

        const targetZoneId = matched?.zone || data.zone;
        if (targetZoneId) {
          const z = await API.zones.getDetails(targetZoneId).catch(() => null);
          if (isCurrent()) setZoneDetail(z);
        } else {
          setZoneDetail(null);
        }
      } else {
        setPendingMission(null);
        setZoneDetail(null);
      }
    } catch (e) {
      if (!isCurrent()) return;
      setItem(null);
      setError(e.status === 404 ? 'Bản tin đã thu hồi, hết hạn hoặc không thuộc phạm vi của bạn.' : e.message || 'Không tải được bản tin.');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [alertId, userRole, userInfo?.id]);

  const refresh = useLiveRefresh(load);

  const handleDecline = async () => {
    if (!pendingMission || declining) return;
    setDeclining(true);
    try {
      const payload = declineReason.trim() ? { message: declineReason.trim() } : {};
      await API.missions.action(pendingMission.id, 'decline', payload);
      setShowDeclineModal(false);
      setDeclineReason('');
      setPendingMission(null);
      setFeedback({
        visible: true,
        type: 'success',
        title: 'Đã hủy đề nghị hỗ trợ',
        message: 'Bạn đã từ chối đề nghị hỗ trợ. Hệ thống sẽ điều phối đội khác.',
      });
    } catch (e) {
      setShowDeclineModal(false);
      setFeedback({
        visible: true,
        type: 'error',
        title: 'Không thể hủy đề nghị',
        message: e?.message || 'Vui lòng thử lại sau.',
      });
    } finally {
      setDeclining(false);
    }
  };

  const parts = contentParts(item?.description || '');
  const sourceUrl = parts.find(part => part.url)?.url;
  const openLink = url => Linking.openURL(url).catch(() => setError('Không mở được bài viết nguồn. Vui lòng kiểm tra trình duyệt hoặc kết nối mạng.'));

  const isTeamInvite = userRole === 'RESCUER' && item?.category === 'team_assigned';
  const targetZoneId = pendingMission?.zone || item?.zone;
  const displayZoneName = formatZoneDisplayName(
    zoneDetail?.name || pendingMission?.zone_name || item?.zone_name || 'Khu vực cần hỗ trợ',
    zoneDetail?.description,
    targetZoneId
  );
  const peopleCount = zoneDetail?.people_affected ?? null;
  const remainingMinutes = (() => {
    const startStr = pendingMission?.joined_at;
    if (!startStr) return null;
    const deadlineMs = new Date(startStr).getTime() + ACCEPTANCE_TIMEOUT_MINUTES * 60 * 1000;
    return Math.max(0, Math.ceil((deadlineMs - Date.now()) / 60000));
  })();

  const handleOpenZoneDetail = () => {
    if (!targetZoneId) return;
    navigation.navigate('RescuerTabs', {
      screen: 'MissionsTab',
      params: {
        screen: 'ZoneDetailScreen',
        params: { zoneId: targetZoneId, zoneName: displayZoneName },
      },
    });
  };

  return (
    <>
      <ScrollView contentContainerStyle={styles.container}>
        {loading && <ActivityIndicator />}
        {error ? (
          <View>
            <Text accessibilityRole="alert" style={{ color: P.red700 }}>{error}</Text>
            <TouchableOpacity onPress={refresh}>
              <Text style={{ paddingVertical: 16, color: P.blue700 }}>Thử lại</Text>
            </TouchableOpacity>
          </View>
        ) : null}

        {item && (
          <>
            <Text style={{ color: isEmergencyAlert(item) ? P.red700 : P.blue700, fontWeight: 'bold' }}>
              {isEmergencyAlert(item) ? 'Cảnh báo khẩn cấp' : 'Thông báo chỉ đạo'} · {item.is_read ? 'Đã đọc' : 'Mới'}
            </Text>
            <Text style={styles.title}>{item.title}</Text>
            <Text style={styles.meta}>
              <Ico name="map-marker-outline" /> {item.zone_name ? String(item.zone_name).replace(/Zone\s*AI\s*/gi, 'Khu vực ') : 'Toàn hệ thống'}
            </Text>
            <Text>{new Date(item.published_at || item.created_at).toLocaleString('vi-VN')}</Text>
            {item.expires_at && <Text>Hết hạn: {new Date(item.expires_at).toLocaleString('vi-VN')}</Text>}
            <Text style={styles.description}>
              {parts.map((part, index) => part.url
                ? (part.text.startsWith('http') ? null : (
                  <Text
                    key={index}
                    accessibilityRole="link"
                    style={styles.linkText}
                    onPress={() => openLink(part.url)}
                  >
                    {part.text}
                  </Text>
                ))
                : part.text)}
            </Text>

            {isTeamInvite && (targetZoneId || pendingMission) && (
              <View style={styles.zoneCard}>
                <Text style={styles.zoneCardTitle}>Thông tin chi tiết khu vực cần hỗ trợ</Text>

                <View style={styles.zoneInfoRow}>
                  <MaterialCommunityIcons name="map-marker-alert-outline" size={18} color={P.blue700} />
                  <Text style={styles.zoneInfoLabel}>Vị trí:</Text>
                  <Text style={styles.zoneInfoValue} numberOfLines={2}>{displayZoneName}</Text>
                </View>

                <View style={styles.zoneInfoRow}>
                  <MaterialCommunityIcons name="account-group-outline" size={18} color={P.red700} />
                  <Text style={styles.zoneInfoLabel}>Số người cần cứu:</Text>
                  <Text style={styles.zoneInfoValue}>
                    {peopleCount !== null ? `${peopleCount} người` : 'Đang cập nhật'}
                  </Text>
                </View>

                {pendingMission && remainingMinutes !== null && (
                  <View style={styles.zoneInfoRow}>
                    <MaterialCommunityIcons name="clock-outline" size={18} color={P.amber700} />
                    <Text style={styles.zoneInfoLabel}>Thời gian phản hồi:</Text>
                    <Text style={[styles.zoneInfoValue, { color: P.amber700 }]}>
                      Còn {remainingMinutes} phút
                    </Text>
                  </View>
                )}

                <View style={styles.zoneActionRow}>
                  {targetZoneId && (
                    <TouchableOpacity style={styles.zoneDetailBtn} onPress={handleOpenZoneDetail}>
                      <MaterialCommunityIcons name="map-search-outline" size={18} color={P.white} />
                      <Text style={styles.zoneDetailBtnText}>Xem chi tiết zone</Text>
                    </TouchableOpacity>
                  )}

                  {pendingMission && (
                    <TouchableOpacity
                      style={styles.declineBtn}
                      disabled={declining}
                      onPress={() => setShowDeclineModal(true)}
                    >
                      <MaterialCommunityIcons name="close-circle-outline" size={18} color={P.red700} />
                      <Text style={styles.declineBtnText}>Hủy đề nghị</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
            )}

            {sourceUrl && (
              <TouchableOpacity
                accessibilityRole="link"
                onPress={() => openLink(sourceUrl)}
                style={styles.sourceBtn}
              >
                <Text style={{ fontSize: 16 }}><Ico name="earth" size={16} /></Text>
                <Text style={styles.sourceBtnText}>Đọc toàn văn bài viết trên báo gốc <Ico name="open-in-new" /></Text>
              </TouchableOpacity>
            )}

            {userRole === 'CITIZEN' && item.source === 'COMMUNITY' && (
              <TouchableOpacity
                onPress={() => navigation.navigate('CitizenTabs', {
                  screen: 'AlertsTab',
                  params: { screen: 'CommunityVerifyScreen', params: { alertId: item.id, location: alertLocationParams() } },
                })}
              >
                <Text style={{ color: P.blue700 }}>Phản hồi hiện trường</Text>
              </TouchableOpacity>
            )}
          </>
        )}
      </ScrollView>

      <Modal
        visible={showDeclineModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowDeclineModal(false)}
      >
        <KeyboardAvoidingView style={styles.modalBackdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <View style={styles.modalCenter}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowDeclineModal(false)} />
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>Hủy đề nghị hỗ trợ</Text>
              <Text style={styles.modalSub}>Nhập lý do hủy nếu cần (tùy chọn):</Text>
              <TextInput
                style={styles.modalInput}
                value={declineReason}
                onChangeText={setDeclineReason}
                placeholder="Lý do hủy (tùy chọn)..."
                placeholderTextColor={P.slate400}
                multiline
              />
              <View style={styles.modalActions}>
                <TouchableOpacity
                  style={styles.modalCancelBtn}
                  disabled={declining}
                  onPress={() => setShowDeclineModal(false)}
                >
                  <Text style={styles.modalCancelText}>Đóng</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalConfirmBtn, declining && { opacity: 0.6 }]}
                  disabled={declining}
                  onPress={handleDecline}
                >
                  <Text style={styles.modalConfirmText}>{declining ? 'Đang hủy...' : 'Xác nhận hủy'}</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <CustomModal
        visible={feedback.visible}
        type={feedback.type}
        title={feedback.title}
        message={feedback.message}
        confirmText="Đóng"
        cancelText=""
        onConfirm={() => setFeedback(prev => ({ ...prev, visible: false }))}
        onCancel={() => setFeedback(prev => ({ ...prev, visible: false }))}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: { padding: 24, gap: 16, backgroundColor: P.white, flexGrow: 1 },
  title: { fontSize: 24, fontWeight: 'bold' },
  meta: { color: P.slate500, fontSize: 13, fontWeight: '600' },
  description: { fontSize: 16, lineHeight: 24, color: P.slate700 },
  linkText: { color: P.blue700, textDecorationLine: 'underline' },

  zoneCard: {
    backgroundColor: P.slate50,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: P.slate200,
    padding: 16,
    gap: 12,
  },
  zoneCardTitle: { fontSize: 14, fontWeight: '800', color: P.slate900 },
  zoneInfoRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  zoneInfoLabel: { fontSize: 13, fontWeight: '600', color: P.slate600 },
  zoneInfoValue: { flex: 1, fontSize: 13, fontWeight: '800', color: P.slate900 },
  zoneActionRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  zoneDetailBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: P.blue700,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  zoneDetailBtnText: { color: P.white, fontSize: 13, fontWeight: '800' },
  declineBtn: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: P.red50,
    borderWidth: 1,
    borderColor: P.red300,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  declineBtnText: { color: P.red700, fontSize: 13, fontWeight: '800' },

  sourceBtn: {
    backgroundColor: P.blue50,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: P.blue200,
    marginTop: 8,
    gap: 8,
  },
  sourceBtnText: { color: P.blue700, fontWeight: '700', fontSize: 14 },

  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.5)' },
  modalCenter: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 20 },
  modalCard: { width: '100%', maxWidth: 400, backgroundColor: P.white, borderRadius: 16, padding: 18, gap: 12 },
  modalTitle: { fontSize: 17, fontWeight: '800', color: P.slate900 },
  modalSub: { fontSize: 13, color: P.slate600 },
  modalInput: {
    height: 96,
    borderWidth: 1,
    borderColor: P.slate300,
    borderRadius: 10,
    padding: 12,
    textAlignVertical: 'top',
    fontSize: 14,
    color: P.slate900,
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 4 },
  modalCancelBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, backgroundColor: P.slate100 },
  modalCancelText: { fontSize: 13, fontWeight: '700', color: P.slate700 },
  modalConfirmBtn: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 8, backgroundColor: P.red700 },
  modalConfirmText: { fontSize: 13, fontWeight: '800', color: P.white },
});
