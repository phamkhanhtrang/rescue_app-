/**
 * src/screens/citizen/sos/SOSTrackingScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Màn hình Theo Dõi Trực Tiếp Yêu Cầu SOS.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useState } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  TextInput, ActivityIndicator, Linking, Platform, AppState,
} from 'react-native';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import MapView, { Marker, PROVIDER_GOOGLE } from '../../../components/common/AppMap';
import * as ImagePicker from 'expo-image-picker';

import SentinelHeader from '../../../components/citizen/common/SentinelHeader';
import CustomModal from '../../../components/common/CustomModal';
import ActionLoading from '../../../components/common/ActionLoading';
import usePendingAction from '../../../hooks/usePendingAction';
import API from '../../../services/api';
import { EMERGENCY_TYPE, getSosVerification, SOS_STATUS } from '../../../constants/symbols';
import { COLORS, FONTS, SPACING, RADIUS, SHADOWS, LAYOUT } from '../../../constants/citizen/theme';
import Ico from '../../../components/common/Ico';
import { getEmergencyIconName } from '../../../constants/icons';
import { P } from '../../../constants/palette';
import { calculateDistanceKm, formatTimeAgo } from '../../../utils/rescuerFormatters';

const CANCEL_REASONS = ['Tôi đã an toàn', 'Đã có người giúp', 'Bấm nhầm'];

const formatKm = (km) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1).replace('.', ',')} km`);

const parseSosNote = (data) => {
  const rawNote = String(data?.note || '').trim();
  let name = data?.contact_name || data?.citizen_name || '';
  let phone = data?.contact_phone || '';
  let address = data?.address || '';
  let content = rawNote;

  if (rawNote) {
    const bracketMatch = rawNote.match(/^\s*\[([^\]]+)\]\s*(.*)$/s);
    if (bracketMatch) {
      const metaParts = bracketMatch[1].split('|').map((s) => s.trim());
      metaParts.forEach((part) => {
        const idx = part.indexOf(':');
        if (idx === -1) return;
        const key = part.slice(0, idx).trim().toLowerCase();
        const val = part.slice(idx + 1).trim();
        if (!val) return;
        if (key.includes('tên') || key === 'name') name = name || val;
        else if (key.includes('sđt') || key.includes('sdt') || key.includes('điện thoại') || key === 'phone') phone = phone || val;
        else if (key.includes('địa chỉ') || key === 'address') address = address || val;
      });
      content = bracketMatch[2].trim();
    } else {
      const remaining = [];
      rawNote.split(/\r?\n/).forEach((line) => {
        const trimmed = line.trim();
        const match = trimmed.match(/^(tên|họ tên|name|sđt|sdt|số điện thoại|phone|địa chỉ|address|nội dung|ghi chú|nd)\s*:\s*(.+)$/i);
        if (match) {
          const key = match[1].toLowerCase();
          const val = match[2].trim();
          if (key === 'tên' || key === 'họ tên' || key === 'name') name = name || val;
          else if (key === 'sđt' || key === 'sdt' || key === 'số điện thoại' || key === 'phone') phone = phone || val;
          else if (key === 'địa chỉ' || key === 'address') address = address || val;
          else remaining.push(val);
        } else if (trimmed) {
          remaining.push(trimmed);
        }
      });
      content = remaining.join('\n').trim();
    }
  }

  return { name, phone, address, content };
};

export default function SOSTrackingScreen({ navigation, route }) {
  const sosId = route?.params?.sosId;
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const { busy, run: runSosAction } = usePendingAction();
  const [message, setMessage] = useState('');
  const [cancelVisible, setCancelVisible] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  // Custom Modal State
  const [modalConfig, setModalConfig] = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
    onConfirm: null,
  });

  const showModal = (type, title, message, onConfirm = null) => {
    setModalConfig({
      visible: true,
      type,
      title,
      message,
      onConfirm: () => {
        setModalConfig(prev => ({ ...prev, visible: false }));
        if (onConfirm) onConfirm();
      },
    });
  };

  const load = async () => {
    if (!sosId) return setError('Thiếu mã yêu cầu SOS.');
    try {
      setData(await API.sos.getDetails(sosId));
      setError('');
    } catch (e) {
      setError(e.message || 'Không thể tải thông tin yêu cầu.');
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') load();
    }, 15000);
    return () => clearInterval(timer);
  }, [sosId]);

  const act = (action) => {
    if (action !== 'confirmed' && !message.trim()) {
      showModal('warning', 'Cần nội dung', 'Vui lòng nhập ghi chú hoặc lý do trước khi gửi cập nhật.');
      return;
    }
    return runSosAction(async () => {
      try {
        setData(await API.sos.action(sosId, action, message.trim()));
        setMessage('');
        showModal('success', 'Đã cập nhật', 'Thông tin bổ sung của bạn đã được chuyển tới trung tâm.');
      } catch (e) {
        showModal('error', 'Chưa cập nhật được', e.message || 'Đã xảy ra lỗi.');
      }
    });
  };

  const openCancel = () => {
    setCancelReason('');
    setCancelVisible(true);
  };

  const confirmCancel = () => {
    setCancelVisible(false);
    return runSosAction(async () => {
      try {
        // Máy chủ luôn lưu lý do vào nhật ký nên vẫn gửi một câu khi người dùng bỏ qua.
        setData(await API.sos.action(sosId, 'cancel', cancelReason || 'Người gửi không nêu lý do'));
        setMessage('');
        showModal('success', 'Đã hủy yêu cầu SOS', 'Nếu cần giúp lại, bạn có thể gửi SOS mới bất cứ lúc nào.');
      } catch (e) {
        showModal('error', 'Chưa hủy được', e.message || 'Đã xảy ra lỗi.');
      }
    });
  };

  const upload = () => runSosAction(async () => {
    try {
      const choice = await ImagePicker.launchImageLibraryAsync({ quality: 0.65 });
      if (choice.canceled) return;
      const photo = choice.assets[0];
      const form = new FormData();
      if (Platform.OS === 'web') form.append('image', await (await fetch(photo.uri)).blob(), 'scene.jpg');
      else form.append('image', { uri: photo.uri, name: photo.fileName || 'scene.jpg', type: photo.mimeType || 'image/jpeg' });
      await API.sos.uploadImages(sosId, form);
      await load();
      showModal('success', 'Tải ảnh thành công', 'Ảnh hiện trường đã được đính kèm.');
    } catch (e) {
      showModal('error', 'Chưa tải được ảnh', e.message);
    }
  });

  let status = SOS_STATUS[data?.status]?.label || 'Đang tải...';
  if (!['RESOLVED', 'CANCELLED'].includes(data?.status)) {
    if (data?.mission_status === 'PENDING_ACCEPTANCE') status = 'Chờ đội xác nhận nhiệm vụ';
    if (data?.mission_status === 'ON_MY_WAY') status = 'Đội cứu hộ đang cơ động tới vị trí';
  }

  const lat = Number(data?.location_lat);
  const lng = Number(data?.location_lng);
  const valid = Boolean(lat && lng); // SOS từ phao Bluetooth có thể chưa có vị trí

  // Máy chủ chỉ trả vị trí đội khi nhiệm vụ đang chạy.
  const team = data?.assigned_rescuer;
  const teamDistanceKm = valid && data?.status !== 'RESOLVED' && data?.status !== 'CANCELLED'
    ? calculateDistanceKm(lat, lng, team?.lat, team?.lng)
    : null;
  const teamCoord = teamDistanceKm === null ? null : { latitude: Number(team.lat), longitude: Number(team.lng) };
  const mapRegion = teamCoord ? {
    latitude: (lat + teamCoord.latitude) / 2,
    longitude: (lng + teamCoord.longitude) / 2,
    latitudeDelta: Math.max(0.01, Math.abs(lat - teamCoord.latitude) * 1.8),
    longitudeDelta: Math.max(0.01, Math.abs(lng - teamCoord.longitude) * 1.4),
  } : { latitude: lat, longitude: lng, latitudeDelta: 0.01, longitudeDelta: 0.01 };

  return (
    <ScreenSafeArea style={styles.safe}>
      <SentinelHeader
        showBack onBack={() => navigation.goBack()}
        title="Theo dõi yêu cầu SOS"
        right={(
          <TouchableOpacity onPress={load} hitSlop={10} accessibilityRole="button" accessibilityLabel="Tải lại">
            <Ico name="refresh" size={22} color={COLORS.textPrimary} />
          </TouchableOpacity>
        )}
      />
      {busy && <ActionLoading />}

      <ScrollView
        contentContainerStyle={styles.content}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {!!error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}><Ico name="alert-outline" /> {error}</Text>
          </View>
        )}

        {data ? (
          <>
            {/* Status Card */}
            <View style={styles.statusCard}>
              <View
                style={[
                  styles.statusStripe,
                  { backgroundColor: getSosVerification(data.verification_status).color },
                ]}
              />
              <View style={styles.statusBody}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  <View
                    style={[
                      styles.badge,
                      { backgroundColor: `${getSosVerification(data.verification_status).color}18` },
                    ]}
                  >
                    <Text
                      style={[
                        styles.badgeText,
                        { color: getSosVerification(data.verification_status).color },
                      ]}
                    >
                      {getSosVerification(data.verification_status).label}
                      {data.verification_method === 'AUTO' && data.verification_status === 'VERIFIED' ? ' (Tự động)' : ''}
                    </Text>
                  </View>
                  {!!data.emergency_type && (
                    <View style={[styles.badge, { backgroundColor: P.slate100 }]}>
                      <Text style={[styles.badgeText, { color: P.slate700 }]}>
                        <Ico name={getEmergencyIconName(data.emergency_type)} size={14} /> {EMERGENCY_TYPE[data.emergency_type]?.label || data.emergency_type}
                      </Text>
                    </View>
                  )}
                </View>

                {data.verification_status === 'CHECKING' && (
                  <View style={{ marginTop: 10, padding: 12, borderRadius: 10, backgroundColor: P.amber50, borderWidth: 1, borderColor: P.amber200 }}>
                    <Text style={{ color: P.orange600, fontWeight: '700', fontSize: 13, marginBottom: 4 }}>
                      Yêu cầu đang được kiểm tra lại
                    </Text>
                    <Text style={{ color: P.amber700, fontSize: 12, lineHeight: 18 }}>
                      Thông tin hiện tại chưa đủ rõ hoặc cần đối chiếu thêm. Nếu đây là tình huống khẩn cấp, vui lòng cập nhật mô tả chi tiết bên dưới để được hỗ trợ nhanh hơn.
                    </Text>
                  </View>
                )}

                {data.verification_status === 'INCORRECT' && (() => {
                  const flags = data.ai_analysis?.verification?.flags || [];
                  const reasonText = flags.map(f => f.text).filter(Boolean).join(' ')
                    || 'Thông tin gửi lên có dấu hiệu chưa hợp lệ hoặc là tin thử nghiệm.';
                  return (
                    <View style={{ marginTop: 10, padding: 12, borderRadius: 10, backgroundColor: P.red50, borderWidth: 1, borderColor: P.red200 }}>
                      <Text style={{ color: P.red600, fontWeight: '700', fontSize: 13, marginBottom: 4 }}>
                        Yêu cầu SOS không được chấp nhận
                      </Text>
                      <Text style={{ color: P.red700, fontSize: 12, lineHeight: 18 }}>
                        {reasonText}
                      </Text>
                      <TouchableOpacity
                        style={{ marginTop: 8, backgroundColor: P.red600, paddingVertical: 8, paddingHorizontal: 12, borderRadius: 8, alignSelf: 'flex-start' }}
                        onPress={() => navigation.replace('SOSScreen')}
                      >
                        <Text style={{ color: P.white, fontWeight: '700', fontSize: 12 }}>Gửi lại SOS mới</Text>
                      </TouchableOpacity>
                    </View>
                  );
                })()}

                <Text style={styles.statusTitle}>
                  {data.status === 'CANCELLED' && data.verification_status === 'INCORRECT'
                    ? 'Yêu cầu bị hủy (không hợp lệ)'
                    : status}
                </Text>
                <Text style={styles.mutedText}>
                  Cập nhật: {new Date(data.updated_at || data.sent_at).toLocaleString('vi-VN')}
                </Text>

                <View style={styles.lineDivider} />

                <Text style={styles.metaLabel}>Mã theo dõi SOS</Text>
                <Text selectable style={styles.metaValue}>
                  #{String(data.id || '').slice(0, 8).toUpperCase()}
                </Text>
                <Text style={styles.infoText}><Ico name="account-group-outline" /> Số người cần trợ giúp: {data.people_count} người</Text>
                {!!data.note && <Text style={styles.infoText}><Ico name="text" /> Ghi chú:</Text>}

                {(() => {
                  const parsed = parseSosNote(data);
                  return (
                    <View style={styles.noteDetailsBox}>
                      {!!parsed.name && (
                        <Text style={styles.infoText}>
                          <Text style={styles.infoLabel}>Tên: </Text>
                          {parsed.name}
                        </Text>
                      )}
                      {!!parsed.phone && (
                        <Text style={styles.infoText}>
                          <Text style={styles.infoLabel}>SĐT: </Text>
                          {parsed.phone}
                        </Text>
                      )}
                      {!!parsed.address && (
                        <Text style={styles.infoText}>
                          <Text style={styles.infoLabel}>Địa chỉ: </Text>
                          {parsed.address}
                        </Text>
                      )}
                      {!!parsed.content && (
                        <Text style={styles.infoText}>
                          <Text style={styles.infoLabel}>Nội dung: </Text>
                          {parsed.content}
                        </Text>
                      )}
                    </View>
                  );
                })()}
              </View>
            </View>

            {/* Map view */}
            {valid && (
              <View style={styles.mapWrap}>
                <MapView
                  provider={PROVIDER_GOOGLE}
                  style={StyleSheet.absoluteFillObject}
                  region={mapRegion}
                  scrollEnabled={false}
                >
                  <Marker coordinate={{ latitude: lat, longitude: lng }} title="Vị trí cần cứu" />
                  {teamCoord && (
                    <Marker coordinate={teamCoord} pinColor="blue" title="Đội cứu hộ" description={team.name} />
                  )}
                </MapView>
                <View style={styles.mapLabel}>
                  <Text style={styles.mapLabelText}><Ico name="map-marker-outline" /> {data.address || `${lat.toFixed(5)}, ${lng.toFixed(5)}`}</Text>
                </View>
              </View>
            )}

            {/* Rescuer Card */}
            {data.assigned_rescuer && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Đội phụ trách cứu hộ</Text>
                <Text style={styles.rescuerName}><Ico name="fire-truck" /> {data.assigned_rescuer.name}</Text>
                {teamCoord && (
                  <Text style={styles.infoText}>
                    <Ico name="map-marker-distance" /> Cách khoảng {formatKm(teamDistanceKm)} (đường chim bay){team.location_updated_at ? ` · vị trí gửi ${formatTimeAgo(team.location_updated_at).toLowerCase()}` : ''}
                  </Text>
                )}
                {!!data.assigned_rescuer.phone && (
                  <TouchableOpacity
                    style={styles.callBtn}
                    onPress={() => Linking.openURL(`tel:${data.assigned_rescuer.phone}`)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.callBtnText}><Ico name="phone" /> Gọi đội phụ trách ({data.assigned_rescuer.phone})</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* Event History Timeline */}
            {data.status !== 'CANCELLED' && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Nhật ký xử lý hệ thống</Text>
                {!data.events?.length && <Text style={styles.mutedText}>Chưa có cập nhật mới.</Text>}
                {data.events?.map((e, i) => (
                  <View key={e.id || i} style={styles.eventRow}>
                    <View
                      style={[
                        styles.eventDot,
                        i === (data.events.length - 1) && { backgroundColor: COLORS.action },
                      ]}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.eventTime}>
                        {new Date(e.created_at).toLocaleString('vi-VN')}
                      </Text>
                      <Text style={styles.eventMessage}>
                        {String(e.message || '').replace(/\s*\(Điểm[^)]*\/100\)/gi, '')}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            )}

            {/* Citizen Feedback Form */}
            {data.status !== 'CANCELLED' && (
              <View style={styles.card}>
                <Text style={styles.cardTitle}>Cập nhật thông tin từ người gửi</Text>
                <TextInput
                  style={styles.input}
                  value={message}
                  onChangeText={setMessage}
                  multiline
                  placeholder="Bổ sung thông tin hiện trường, diễn biến nước dâng hoặc phản hồi..."
                  placeholderTextColor={COLORS.textHint}
                />

                {!['RESOLVED', 'CANCELLED'].includes(data.status) && (
                  <>
                    <TouchableOpacity
                      style={styles.primaryBtn}
                      disabled={busy}
                      onPress={() => act('update')}
                      activeOpacity={0.8}
                    >
                      <Text style={styles.primaryBtnText}>Gửi thông tin bổ sung</Text>
                    </TouchableOpacity>

                    <View style={styles.btnRow}>
                      <TouchableOpacity
                        style={[styles.secondaryBtn, { flex: 1 }]}
                        onPress={upload}
                        disabled={busy}
                      >
                        <Text style={styles.secondaryBtnText}><Ico name="camera-outline" /> Thêm ảnh</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[styles.dangerOutlineBtn, { flex: 1 }]}
                        onPress={() => act('worsened')}
                        disabled={busy}
                      >
                        <Text style={styles.dangerBtnText}><Ico name="alarm-light-outline" /> Khẩn cấp hơn</Text>
                      </TouchableOpacity>
                    </View>

                    <TouchableOpacity
                      style={styles.secondaryBtn}
                      onPress={openCancel}
                      disabled={busy}
                    >
                      <Text style={styles.secondaryBtnText}>Hủy yêu cầu (không cần giúp nữa)</Text>
                    </TouchableOpacity>
                  </>
                )}

                {data.status === 'RESOLVED' && (
                  <View style={styles.btnRow}>
                    <TouchableOpacity
                      style={[styles.primaryBtn, { flex: 1 }]}
                      disabled={busy}
                      onPress={() => act('confirmed')}
                    >
                      <Text style={styles.primaryBtnText}><Ico name="check" /> Đã được hỗ trợ</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      style={[styles.dangerOutlineBtn, { flex: 1 }]}
                      disabled={busy}
                      onPress={() => act('still_need_help')}
                    >
                      <Text style={styles.dangerBtnText}><Ico name="alert-outline" /> Vẫn cần giúp</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            )}
          </>
        ) : (
          <ActivityIndicator size="large" color={COLORS.action} style={{ marginVertical: 30 }} />
        )}
      </ScrollView>

      <CustomModal
        visible={cancelVisible}
        type="danger"
        title="Hủy yêu cầu SOS?"
        message="Đội cứu hộ sẽ không đến nữa. Chỉ hủy khi bạn không còn cần giúp."
        confirmText="Hủy yêu cầu"
        cancelText="Giữ lại"
        onConfirm={confirmCancel}
        onCancel={() => setCancelVisible(false)}
      >
        <View style={styles.reasonBox}>
          <Text style={styles.reasonLabel}>Lý do (không bắt buộc)</Text>
          {CANCEL_REASONS.map(reason => {
            const selected = cancelReason === reason;
            return (
              <TouchableOpacity
                key={reason}
                style={[styles.reasonChip, selected && styles.reasonChipActive]}
                onPress={() => setCancelReason(selected ? '' : reason)}
                activeOpacity={0.8}
                accessibilityState={{ selected }}
              >
                <Text style={[styles.reasonText, selected && styles.reasonTextActive]}>{reason}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </CustomModal>

      {/* Custom Alert Modal */}
      <CustomModal
        visible={modalConfig.visible}
        type={modalConfig.type}
        title={modalConfig.title}
        message={modalConfig.message}
        onConfirm={modalConfig.onConfirm}
      />
    </ScreenSafeArea>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.bgLight },
  content: { padding: LAYOUT.screenPadding, paddingBottom: 36, gap: SPACING.md },

  errorBox: { padding: 12, borderRadius: RADIUS.md, backgroundColor: P.red50 },
  errorText: { color: COLORS.primary, fontSize: 13 },

  statusCard: {
    backgroundColor: COLORS.bgWhite,
    borderRadius: 16,
    overflow: 'hidden',
    flexDirection: 'row',
    ...SHADOWS.card,
  },
  statusStripe: { width: 6 },
  statusBody: { padding: 16, flex: 1, gap: 8 },
  badge: {
    alignSelf: 'flex-start',
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: { fontSize: 12, fontWeight: '800' },
  statusTitle: { fontSize: 20, fontWeight: '900', color: COLORS.textPrimary },
  mutedText: { fontSize: 12, color: COLORS.textHint },
  lineDivider: { height: 1, backgroundColor: COLORS.border, marginVertical: 4 },
  metaLabel: { fontSize: 12, fontWeight: '800', color: COLORS.textHint },
  metaValue: { fontSize: 14, fontWeight: '700', color: COLORS.textPrimary },
  infoText: { fontSize: 13, color: COLORS.textSecondary, lineHeight: 19 },
  infoLabel: { fontWeight: '700', color: COLORS.textPrimary },
  noteDetailsBox: { gap: 4, marginTop: 2 },

  mapWrap: { height: 160, borderRadius: 16, overflow: 'hidden', ...SHADOWS.card },
  mapLabel: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    backgroundColor: 'rgba(13,20,33,0.85)',
    padding: 8,
    borderRadius: 8,
  },
  mapLabelText: { color: P.white, fontSize: 12, fontWeight: '600' },

  card: {
    backgroundColor: COLORS.bgWhite,
    borderRadius: 16,
    padding: 16,
    gap: 10,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOWS.card,
  },
  cardTitle: { fontSize: 16, fontWeight: '900', color: COLORS.textPrimary },
  rescuerName: { fontSize: 15, fontWeight: '700', color: COLORS.textPrimary },
  callBtn: {
    backgroundColor: P.blue700,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 4,
  },
  callBtnText: { color: P.white, fontWeight: '800', fontSize: 13 },

  eventRow: { flexDirection: 'row', gap: 10, paddingVertical: 4 },
  eventDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.border, marginTop: 5 },
  eventTime: { fontSize: 12, fontWeight: '700', color: COLORS.textHint },
  eventMessage: { fontSize: 13, color: COLORS.textSecondary, marginTop: 2 },

  input: {
    minHeight: 80,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderRadius: 12,
    padding: 12,
    textAlignVertical: 'top',
    fontSize: 14,
    color: COLORS.textPrimary,
  },
  primaryBtn: {
    height: 48,
    borderRadius: 12,
    backgroundColor: COLORS.action,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: P.white, fontSize: 12, fontWeight: '700' },
  secondaryBtn: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: P.slate50,
  },
  secondaryBtnText: { color: COLORS.textSecondary, fontSize: 12, fontWeight: '700' },
  dangerOutlineBtn: {
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerBtnText: { color: COLORS.primary, fontSize: 12, fontWeight: '700' },
  btnRow: { flexDirection: 'row', gap: 8 },

  reasonBox: { alignSelf: 'stretch', gap: 8, marginBottom: 16 },
  reasonLabel: { fontSize: 13, color: COLORS.textSecondary },
  reasonChip: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bgWhite,
  },
  reasonChipActive: { borderColor: COLORS.action, backgroundColor: P.blue50 },
  reasonText: { fontSize: 14, color: COLORS.textPrimary },
  reasonTextActive: { color: COLORS.action, fontWeight: '700' },
});
