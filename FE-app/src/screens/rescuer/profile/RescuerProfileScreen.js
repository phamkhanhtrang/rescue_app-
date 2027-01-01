/**
 * src/screens/rescuer/profile/RescuerProfileScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Hồ sơ và Cài đặt của Đội cứu trợ (Light Theme đồng bộ toàn hệ thống).
 * Tối ưu hóa:
 *  - Giao diện nền sáng rõ ràng, độ tương phản cao, đọc rõ ngoài trời nắng/mưa.
 *  - Thẻ Hotline khẩn cấp trực ban Ban Chỉ Huy (Gọi 114 / Trực ban khi mất 4G).
 *  - Phím tắt cập nhật khả năng hỗ trợ, chế độ ngoại tuyến, đổi mật khẩu.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useEffect } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  Linking, Switch, ActivityIndicator,
} from 'react-native';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import { readableContent } from '../../../constants/layout';
import { APP_VERSION } from '../../../constants/app';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import API from '../../../services/api';
import { useAuth } from '../../../context/AuthContext';
import RescuerHeader from '../../../components/rescuer/common/RescuerHeader';
import CustomModal from '../../../components/common/CustomModal';
import { RCOLORS, RFONTS, RSPACING, RRADIUS, RSHADOWS } from '../../../constants/rescuer/theme';
import { P } from '../../../constants/palette';

const RescuerProfileScreen = ({ navigation }) => {
  const { signOut, userInfo, updateUserInfo } = useAuth();
  const [idNumber, setIdNumber] = useState(userInfo?.profile?.id_number || '');
  const [unitName, setUnitName] = useState(userInfo?.profile?.unit_name || '');
  const [rank, setRank] = useState(userInfo?.profile?.rank || '');
  const [specialty, setSpecialty] = useState(userInfo?.profile?.specialty || '');
  const [isOnDuty, setIsOnDuty] = useState(
    Boolean(userInfo?.rescuer_profile?.is_on_duty ?? userInfo?.profile?.is_on_duty)
  );
  const [updatingDuty, setUpdatingDuty] = useState(false);

  useEffect(() => {
    if (!userInfo?.id) return;

    const fetchProfile = async () => {
      try {
        const profileData = await API.rescuers.getProfile(userInfo.id);
        if (profileData) {
          setIdNumber(profileData.id_number || '');
          setUnitName(profileData.unit_name || '');
          setRank(profileData.rank || '');
          setSpecialty(profileData.specialty_display || profileData.specialty || '');
          setIsOnDuty(Boolean(profileData.is_on_duty));
        }
      } catch (error) {
        console.error("Lỗi khi lấy profile:", error);
      }
    };

    fetchProfile();
  }, [userInfo?.id, userInfo?.rescuer_profile]);

  const [modalConfig, setModalConfig] = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
    confirmText: 'Đồng ý',
    cancelText: 'Hủy',
    onConfirm: null,
  });

  const handleLogout = () => {
    setModalConfig({
      visible: true,
      type: 'confirm',
      title: 'Xác nhận đăng xuất',
      message: 'Bạn có chắc chắn muốn đăng xuất khỏi Cứu trợ 24/7 không?',
      confirmText: 'Đăng xuất',
      cancelText: 'Hủy',
      onConfirm: async () => {
        setModalConfig(prev => ({ ...prev, visible: false }));
        await signOut();
      },
    });
  };

  const handleToggleOnDuty = async (nextValue) => {
    if (!userInfo?.id || updatingDuty) return;
    const prevValue = isOnDuty;
    setIsOnDuty(nextValue);
    setUpdatingDuty(true);
    try {
      const updated = await API.rescuers.updateProfile(userInfo.id, { is_on_duty: nextValue });
      const confirmed = Boolean(updated?.is_on_duty ?? nextValue);
      setIsOnDuty(confirmed);
      if (updateUserInfo) {
        await updateUserInfo((prev) =>
          prev
            ? {
              ...prev,
              rescuer_profile: {
                ...(prev.rescuer_profile || {}),
                is_on_duty: confirmed,
              },
            }
            : prev
        );
      }
      setModalConfig({
        visible: true,
        type: confirmed ? 'success' : 'info',
        title: confirmed ? 'Đã bật chia sẻ vị trí' : 'Đã hủy chia sẻ trạng thái',
        message: confirmed
          ? 'Bạn đã chia sẻ vị trí hiện tại cho admin.'
          : 'Bạn đã hủy chia sẻ trạng thái.',
        confirmText: 'Đóng',
        cancelText: '',
        onConfirm: () => setModalConfig(prev => ({ ...prev, visible: false })),
      });
    } catch (error) {
      setIsOnDuty(prevValue);
      setModalConfig({
        visible: true,
        type: 'error',
        title: 'Lỗi cập nhật trạng thái',
        message: error?.message || 'Không thể thay đổi trạng thái trực. Vui lòng thử lại.',
        confirmText: 'Đóng',
        cancelText: '',
        onConfirm: () => setModalConfig(prev => ({ ...prev, visible: false })),
      });
    } finally {
      setUpdatingDuty(false);
    }
  };

  const PROFILE_STATS = [
    {
      label: 'Trạng thái',
      value: isOnDuty ? 'Sẵn sàng' : 'Tạm nghỉ',
      icon: isOnDuty ? 'shield-check-outline' : 'shield-off-outline',
      color: isOnDuty ? P.green600 : P.slate500,
      bg: isOnDuty ? P.green50 : P.slate100,
    },
    { label: 'Chuyên môn', value: specialty ? specialty.slice(0, 10) : 'Chưa khai', icon: 'account-star-outline', color: P.blue700, bg: P.blue50 },
    { label: 'Số CCCD', value: idNumber ? 'Đã khai' : 'Chưa khai', icon: 'card-account-details-outline', color: P.amber600, bg: P.amber50 },
  ];

  return (
    <ScreenSafeArea style={styles.safe}>
      <RescuerHeader showBack onBack={() => navigation.goBack()} title="Hồ sơ đội cứu hộ" showAvatar={false} />

      <ScrollView contentContainerStyle={[styles.content, readableContent]} showsVerticalScrollIndicator={false}>
        {/* ── 1. Profile Header ─────────────────────────────────────────── */}
        <View style={styles.profileHeader}>
          <View style={styles.avatarWrap}>
            <View style={styles.avatarLarge}>
              <Text style={styles.avatarTextLarge}>
                {(userInfo?.full_name || userInfo?.name || 'R').charAt(0).toUpperCase()}
              </Text>
            </View>
            <TouchableOpacity
              style={styles.editBadge}
              onPress={() => navigation.navigate('RescuerProfileEdit')}
              activeOpacity={0.85}
            >
              <MaterialCommunityIcons name="pencil" size={16} color={P.white} />
            </TouchableOpacity>
          </View>

          <Text style={styles.userName}>{userInfo?.full_name || userInfo?.name || 'Cứu hộ viên'}</Text>
          <Text style={styles.userRole}>Tên đội: {unitName || 'Chưa cập nhật'}</Text>
        </View>

        {/* ── 2. Stats Grid ─────────────────────────────────────────────── */}
        <View style={styles.statsGrid}>
          {PROFILE_STATS.map((stat, i) => (
            <View key={i} style={[styles.statCard, { backgroundColor: stat.bg }]}>
              <MaterialCommunityIcons name={stat.icon} size={22} color={stat.color} />
              <Text style={[styles.statValue, { color: stat.color }]}>{stat.value}</Text>
              <Text style={styles.statLabel}>{stat.label}</Text>
            </View>
          ))}
        </View>

        {/* ── 2b. Toggle Trạng thái Đội cứu hộ (On / Off) ────────────────── */}
        <View style={[styles.dutyCard, isOnDuty ? styles.dutyCardOn : styles.dutyCardOff]}>
          <View style={styles.dutyLeft}>
            <View style={[styles.dutyIconWrap, { backgroundColor: isOnDuty ? P.green100 : P.slate200 }]}>
              <MaterialCommunityIcons
                name={isOnDuty ? 'radio-tower' : 'power-standby'}
                size={22}
                color={isOnDuty ? P.green600 : P.slate500}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.dutyTitle}>
                Trạng thái đội cứu hộ: {isOnDuty ? 'ON' : 'OFF'}
              </Text>
              <Text style={styles.dutySub}>
                {isOnDuty
                  ? 'Sẵn sàng hỗ trợ, sẵn sàng nhận điều phối'
                  : 'Đang tạm nghỉ — không nhận điều phối mới'}
              </Text>
            </View>
          </View>
          <View style={styles.dutyRight}>
            {updatingDuty && <ActivityIndicator size="small" color={P.green600} style={{ marginRight: 6 }} />}
            <Switch
              value={isOnDuty}
              onValueChange={handleToggleOnDuty}
              disabled={updatingDuty}
              trackColor={{ false: P.slate300, true: P.green200 }}
              thumbColor={isOnDuty ? P.green600 : P.slate50}
            />
          </View>
        </View>

        {/* ── 3. Gọi 114 khi mất Internet ───────────── */}
        <View style={styles.hotlineCard}>
          <View style={styles.hotlineHeader}>
            <MaterialCommunityIcons name="phone-alert" size={22} color={RCOLORS.primary} />
            <Text style={styles.hotlineTitle}>Gọi cứu nạn khẩn cấp</Text>
          </View>
          <Text style={styles.hotlineDesc}>
            Khi mất Internet hoặc cần tiếp ứng gấp, gọi 114 qua sóng điện thoại:
          </Text>
          <View style={styles.hotlineBtnRow}>
            <TouchableOpacity
              style={styles.hotlineBtn114}
              onPress={() => Linking.openURL('tel:114')}
              activeOpacity={0.85}
            >
              <MaterialCommunityIcons name="phone" size={18} color={P.white} />
              <Text style={styles.hotlineBtnText}>Gọi 114 (Cứu nạn)</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* ── 4. Rescuer Detailed Info ───────────────────────────────────── */}
        <View style={styles.infoSection}>
          <Text style={styles.sectionTitle}>Thông tin đội viên</Text>

          <View style={styles.infoCard}>
            <InfoRow label="Họ và tên" value={userInfo?.full_name || userInfo?.name || '---'} />
            <InfoRow label="Số CCCD" value={idNumber || 'Chưa cập nhật'} />
            <InfoRow label="Tổ chức" value={unitName || 'Chưa cập nhật'} />
            <InfoRow label="Cấp bậc" value={rank || 'Chưa cập nhật'} />
            <InfoRow label="Chuyên môn" value={specialty || 'Chưa cập nhật'} />
          </View>
        </View>

        {/* ── 5. Settings & Actions Menu ─────────────────────────────────── */}
        <View style={styles.menuSection}>
          <Text style={styles.sectionTitle}>Hệ thống & nhiệm vụ</Text>

          <MenuButton
            icon="account-circle-outline"
            label="Chỉnh sửa thông tin cá nhân"
            onPress={() => navigation.navigate('RescuerProfileEdit')}
          />

          <MenuButton
            icon="truck-cargo-container"
            label="Cập nhật khả năng hỗ trợ & phương tiện"
            onPress={() => navigation.navigate('ResourceDeclareScreen')}
          />

          <MenuButton
            icon="history"
            label="Lịch sử nhiệm vụ"
            onPress={() => navigation.navigate('MissionHistoryScreen')}
          />

          <MenuButton
            icon="radar"
            label="Radar Bluetooth"
            onPress={() => navigation.navigate('RescuerOfflineScreen')}
          />

          <MenuButton
            icon="key-outline"
            label="Tài khoản & Đổi mật khẩu"
            onPress={() => navigation.navigate('Password', { mode: 'change' })}
          />
        </View>

        {/* ── 6. Logout Button ─────────────────────────────────────────── */}
        <TouchableOpacity style={styles.logoutButton} onPress={handleLogout} activeOpacity={0.85}>
          <MaterialCommunityIcons name="logout" size={20} color={RCOLORS.primary} />
          <Text style={styles.logoutText}>Đăng xuất hệ thống</Text>
        </TouchableOpacity>

        <View style={styles.footer}>
          <Text style={styles.versionText}>Cứu trợ 24/7 · Phiên bản {APP_VERSION}</Text>
        </View>
      </ScrollView>

      <CustomModal
        visible={modalConfig.visible}
        type={modalConfig.type}
        title={modalConfig.title}
        message={modalConfig.message}
        confirmText={modalConfig.confirmText}
        cancelText={modalConfig.cancelText}
        onConfirm={modalConfig.onConfirm}
        onCancel={() => setModalConfig(prev => ({ ...prev, visible: false }))}
      />
    </ScreenSafeArea>
  );
};

const MenuButton = ({ icon, label, value, onPress }) => (
  <TouchableOpacity style={styles.menuItem} onPress={onPress} activeOpacity={0.7}>
    <View style={styles.menuLeft}>
      <MaterialCommunityIcons
        name={icon}
        size={22}
        color={RCOLORS.primary}
      />
      <Text style={styles.menuLabel}>{label}</Text>
    </View>
    <View style={styles.menuRight}>
      {value && <Text style={styles.menuValue}>{value}</Text>}
      <MaterialCommunityIcons name="chevron-right" size={20} color={P.slate400} />
    </View>
  </TouchableOpacity>
);

const InfoRow = ({ label, value }) => (
  <View style={styles.infoRow}>
    <Text style={styles.infoRowLabel}>{label}</Text>
    <Text style={styles.infoRowValue} numberOfLines={1}>{value}</Text>
  </View>
);

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: P.slate50 },
  content: { padding: RSPACING.base, paddingBottom: 40, gap: RSPACING.lg },

  profileHeader: { alignItems: 'center', gap: RSPACING.sm, paddingVertical: RSPACING.md },
  avatarWrap: { position: 'relative' },
  avatarLarge: {
    width: 86, height: 86,
    borderRadius: 43,
    backgroundColor: P.blue50,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: RCOLORS.action,
  },
  avatarTextLarge: { fontSize: 34, fontWeight: '900', color: RCOLORS.action },
  editBadge: {
    position: 'absolute', bottom: 0, right: 0,
    width: 28, height: 28, borderRadius: 14,
    backgroundColor: RCOLORS.action,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2, borderColor: P.white,
  },
  userName: { fontSize: RFONTS.xl, fontWeight: '800', color: P.slate900, marginTop: 4 },
  userRole: { fontSize: RFONTS.xs, fontWeight: '500', color: RCOLORS.action },

  statsGrid: { flexDirection: 'row', gap: 10 },
  statCard: {
    flex: 1,
    padding: 12, borderRadius: RRADIUS.md,
    alignItems: 'center', gap: 4, borderWidth: 1, borderColor: P.slate200,
  },
  statValue: { fontSize: 12, fontWeight: '800' },
  statLabel: { fontSize: 12, fontWeight: '700', color: P.slate500 },

  // Duty Toggle Card
  dutyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: P.white,
    borderRadius: RRADIUS.md,
    padding: 14,
    borderWidth: 1.5,
    elevation: 2,
    shadowColor: P.black,
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  dutyCardOn: { borderColor: P.green200, backgroundColor: P.green50 },
  dutyCardOff: { borderColor: P.slate200, backgroundColor: P.white },
  dutyLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1, paddingRight: 10 },
  dutyIconWrap: {
    width: 40, height: 40, borderRadius: 20,
    alignItems: 'center', justifyContent: 'center',
  },
  dutyTitle: { fontSize: 13, fontWeight: '800', color: P.slate900 },
  dutySub: { fontSize: 12, color: P.slate600, marginTop: 2 },
  dutyRight: { flexDirection: 'row', alignItems: 'center' },

  // Hotline Card
  hotlineCard: {
    backgroundColor: P.white,
    borderRadius: RRADIUS.md,
    padding: 16,
    gap: 10,
    borderWidth: 1.5,
    borderColor: P.red200,
    elevation: 2,
    shadowColor: P.black,
    shadowOpacity: 0.05,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  hotlineHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hotlineTitle: { color: RCOLORS.primary, fontSize: 12, fontWeight: '800' },
  hotlineDesc: { color: P.slate600, fontSize: 12, lineHeight: 18 },
  hotlineBtnRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  hotlineBtn114: {
    flex: 1, height: 44,
    backgroundColor: RCOLORS.primary,
    borderRadius: RRADIUS.sm,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
  },
  hotlineBtnText: { color: P.white, fontSize: 13, fontWeight: '700' },

  // Info Section
  infoSection: { gap: RSPACING.xs },
  sectionTitle: { fontSize: 12, fontWeight: '800', color: P.slate500, marginBottom: 4 },
  infoCard: {
    backgroundColor: P.white,
    borderRadius: RRADIUS.md,
    padding: RSPACING.base,
    gap: 12,
    borderWidth: 1,
    borderColor: P.slate200,
    elevation: 2,
    shadowColor: P.black,
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: P.slate100,
    paddingBottom: 10,
  },
  infoRowLabel: { fontSize: 12, fontWeight: '700', color: P.slate500 },
  infoRowValue: { fontSize: 13, fontWeight: '700', color: P.slate900, flex: 1, textAlign: 'right', marginLeft: 20 },

  menuSection: { gap: 8 },
  menuItem: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: P.white, padding: 14, borderRadius: RRADIUS.md,
    borderWidth: 1, borderColor: P.slate200,
    elevation: 1,
    shadowColor: P.black,
    shadowOpacity: 0.03,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 1 },
  },
  menuLeft: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  menuLabel: { fontSize: 13, fontWeight: '600', color: P.slate900 },
  menuRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  menuValue: { fontSize: 12, color: P.slate500 },

  logoutButton: {
    marginTop: 8,
    backgroundColor: P.red50,
    borderWidth: 1.5, borderColor: P.red300,
    borderRadius: RRADIUS.md, height: 48,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  logoutText: { color: RCOLORS.primary, fontSize: 13, fontWeight: '800' },

  footer: { alignItems: 'center', marginTop: 10 },
  versionText: { fontSize: 12, color: P.slate400, fontWeight: '600' },
});

export default RescuerProfileScreen;
