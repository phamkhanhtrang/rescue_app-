import { useFocusEffect } from '@react-navigation/native';
/**
 * src/screens/rescuer/profile/RescuerProfileEdit.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Màn hình chỉnh sửa hồ sơ Cứu hộ viên (Light Theme đồng bộ).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView,
  TextInput, ActivityIndicator, Keyboard, Modal,
} from 'react-native';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import { readableContent } from '../../../constants/layout';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useAuth } from '../../../context/AuthContext';
import API from '../../../services/api';
import RescuerHeader from '../../../components/rescuer/common/RescuerHeader';
import CustomModal from '../../../components/common/CustomModal';
import { RCOLORS, RSPACING, RRADIUS } from '../../../constants/rescuer/theme';

const PROVINCES = [
  'An Giang', 'Bắc Ninh', 'Cà Mau', 'Cần Thơ', 'Cao Bằng', 'Đà Nẵng', 'Đắk Lắk',
  'Điện Biên', 'Đồng Nai', 'Đồng Tháp', 'Gia Lai', 'Hà Nội', 'Hà Tĩnh', 'Hải Phòng',
  'Huế', 'Hưng Yên', 'Khánh Hòa', 'Lai Châu', 'Lâm Đồng', 'Lạng Sơn', 'Lào Cai',
  'Nghệ An', 'Ninh Bình', 'Phú Thọ', 'Quảng Ngãi', 'Quảng Ninh', 'Quảng Trị',
  'Sơn La', 'Tây Ninh', 'Thái Nguyên', 'Thanh Hóa', 'TP. Hồ Chí Minh', 'Tuyên Quang',
  'Vĩnh Long',
];

const RescuerProfileEdit = ({ navigation }) => {
  const { userInfo, updateUserInfo } = useAuth();
  const [loading, setLoading] = useState(false);
  const [profileReady, setProfileReady] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [retry, setRetry] = useState(0);
  const [modalConfig, setModalConfig] = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
    onConfirm: null,
  });

  // State cho các trường thông tin
  const [fullName, setFullName] = useState(userInfo?.full_name || userInfo?.name || '');
  const [idNumber, setIdNumber] = useState(userInfo?.profile?.id_number || '');
  const [idNumberLocked, setIdNumberLocked] = useState(false);
  const [unitName, setUnitName] = useState(userInfo?.profile?.unit_name || '');
  const [teamCode, setTeamCode] = useState('');
  const [phone, setPhone] = useState(userInfo?.phone || '');
  const [address, setAddress] = useState(userInfo?.address || '');
  const [selectedProvince, setSelectedProvince] = useState('');
  const [showProvinceMenu, setShowProvinceMenu] = useState(false);
  const [rank, setRank] = useState(userInfo?.profile?.rank || '');
  const [specialty, setSpecialty] = useState(userInfo?.profile?.specialty || '');

  useFocusEffect(
    React.useCallback(() => {
      if (!userInfo?.id) return;
      let alive = true;
      setProfileReady(false);
      setProfileError('');

      const fetchProfile = async () => {
        try {
          const profileData = await API.rescuers.getProfile(userInfo.id);
          if (profileData && alive) {
            setProfileReady(true);
            setFullName(profileData.full_name || '');
            setIdNumber(profileData.id_number || '');
            setIdNumberLocked(Boolean(profileData.id_number));
            setUnitName(profileData.unit_name || '');
            setRank(profileData.rank || '');
            setTeamCode(profileData.team_code || '');
            setPhone(profileData.phone || '');
            setAddress(profileData.address || '');
            setSelectedProvince('');
            setSpecialty(profileData.specialty || '');
          }
        } catch (error) {
          if (alive) setProfileError(error?.message || 'Không tải được hồ sơ.');
        }
      };

      fetchProfile();
      return () => {
        alive = false;
      };
    }, [userInfo?.id, retry])
  );

  const handleSave = async () => {
    if (!profileReady || loading) return;

    if (!userInfo?.id) {
      setModalConfig({
        visible: true,
        type: 'error',
        title: 'Lỗi',
        message: 'Không tìm thấy thông tin định danh người dùng.',
      });
      return;
    }

    setLoading(true);
    try {
      const payload = {
        full_name: fullName,
        ...(!idNumberLocked && idNumber.trim() ? { id_number: idNumber.trim() } : {}),
        unit_name: unitName,
        rank: rank,
        team_code: teamCode,
        phone,
        ...(selectedProvince ? { address: selectedProvince } : {}),
        specialty: specialty,
      };

      const response = await API.rescuers.updateProfile(userInfo.id, payload);

      if (response) {
        if (updateUserInfo) {
          const updatedUser = {
            ...userInfo,
            full_name: response.full_name,
            phone: response.phone,
            address: response.address,
            profile: { ...(userInfo.profile || {}), ...response },
            rescuer_profile: { ...(userInfo.rescuer_profile || {}), ...response },
          };
          await updateUserInfo(updatedUser);
        }
        navigation.goBack();
      }
    } catch (error) {
      console.error('Lỗi cập nhật hồ sơ:', error);
      setModalConfig({
        visible: true,
        type: 'error',
        title: 'Lỗi',
        message: error?.message || 'Không thể cập nhật hồ sơ. Vui lòng thử lại.',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScreenSafeArea style={styles.safe}>
      <RescuerHeader showBack onBack={() => navigation.goBack()} title="CHỈNH SỬA HỒ SƠ" />

      <ScrollView
        contentContainerStyle={[styles.content, readableContent]}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {!profileReady && (
          <Text style={{ color: RCOLORS.primary, padding: 8, fontSize: 13, fontWeight: '600' }}>
            {profileError || 'Đang tải thông tin hồ sơ...'}
          </Text>
        )}
        {!!profileError && (
          <TouchableOpacity onPress={() => setRetry(v => v + 1)}>
            <Text style={{ color: '#1D4ED8', padding: 8, fontWeight: '700' }}>Thử tải lại hồ sơ</Text>
          </TouchableOpacity>
        )}

        <View style={styles.formCard}>
          <Text style={styles.sectionTitle}>THÔNG TIN CƠ BẢN</Text>

          <InputGroup
            label="HỌ VÀ TÊN"
            value={fullName}
            onChangeText={setFullName}
            placeholder="Nhập họ tên đầy đủ"
          />

          <InputGroup
            label="SỐ CCCD"
            value={idNumber}
            onChangeText={setIdNumber}
            placeholder="Nhập số CCCD"
            keyboardType="numeric"
            editable={profileReady && !idNumberLocked}
            helperText={idNumberLocked ? 'Số CCCD chỉ được nhập một lần.' : undefined}
          />

          <InputGroup
            label="TỔ CHỨC / ĐƠN VỊ"
            value={unitName}
            onChangeText={setUnitName}
            placeholder="Ví dụ: Đội cứu hộ Đà Nẵng"
          />

          {/* <InputGroup
            label="CẤP BẬC"
            value={rank}
            onChangeText={setRank}
            placeholder="Ví dụ: Đội trưởng, Thành viên..."
          /> */}

          <InputGroup
            label="SỐ ĐIỆN THOẠI"
            value={phone}
            onChangeText={setPhone}
            placeholder="Nhập số điện thoại"
            keyboardType="phone-pad"
          />

          <View style={styles.fieldGroup}>
            <Text style={styles.fieldLabel}>ĐỊA CHỈ</Text>
            <TouchableOpacity
              style={[styles.input, styles.provinceTrigger]}
              accessibilityRole="button"
              accessibilityLabel={`Tỉnh hoặc thành phố, ${selectedProvince || address || 'chưa chọn'}`}
              accessibilityState={{ expanded: showProvinceMenu }}
              disabled={!profileReady || loading}
              onPress={() => {
                Keyboard.dismiss();
                setShowProvinceMenu(true);
              }}
            >
              <Text style={[styles.provinceValue, !selectedProvince && !address && styles.provincePlaceholder]} numberOfLines={1}>
                {selectedProvince || address || 'Chọn tỉnh/thành phố'}
              </Text>
              <MaterialCommunityIcons name="chevron-down" size={20} color="#475569" />
            </TouchableOpacity>
          </View>

          {/* <InputGroup
            label="SỐ HIỆU ĐỘI (TỰ KHAI)"
            value={teamCode}
            onChangeText={setTeamCode}
            placeholder="Mã đội hoặc số hiệu cano/xuồng"
          /> */}

          <Text style={styles.fieldLabel}>CHUYÊN MÔN CHÍNH</Text>
          <View style={styles.specialtyContainer}>
            {Object.entries({
              SEARCH_RESCUE: 'Tìm kiếm & cứu nạn',
              MEDICAL: 'Y tế & Sơ cứu',
              LOGISTICS: 'Hậu cần & Tiếp tế',
            }).map(([key, label]) => {
              const active = specialty === key;
              return (
                <TouchableOpacity
                  key={key}
                  onPress={() => setSpecialty(key)}
                  style={[styles.specialtyItem, active && styles.specialtyItemActive]}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.specialtyText, active && styles.specialtyTextActive]}>
                    {active ? '● ' : '○ '}
                    {label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        <TouchableOpacity
          style={[styles.saveButton, (loading || !profileReady) && styles.disabledButton]}
          onPress={handleSave}
          disabled={loading || !profileReady}
          activeOpacity={0.85}
        >
          {loading ? (
            <ActivityIndicator color="#FFF" />
          ) : (
            <Text style={styles.saveButtonText}>LƯU THAY ĐỔI</Text>
          )}
        </TouchableOpacity>
      </ScrollView>

      <Modal
        visible={showProvinceMenu}
        transparent
        animationType="fade"
        onRequestClose={() => setShowProvinceMenu(false)}
      >
        <View style={styles.provinceBackdrop}>
          <View style={styles.provinceMenu} accessibilityViewIsModal>
            <View style={styles.provinceMenuHeader}>
              <Text style={styles.provinceMenuTitle}>Chọn tỉnh/thành phố</Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Đóng danh sách tỉnh/thành phố"
                hitSlop={8}
                onPress={() => setShowProvinceMenu(false)}
              >
                <MaterialCommunityIcons name="close" size={24} color="#475569" />
              </TouchableOpacity>
            </View>
            <ScrollView style={styles.provinceList}>
              {PROVINCES.map(province => {
                const selected = province === (selectedProvince || address);
                return (
                  <TouchableOpacity
                    key={province}
                    style={[styles.provinceOption, selected && styles.provinceOptionSelected]}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      setSelectedProvince(province);
                      setShowProvinceMenu(false);
                    }}
                  >
                    <Text style={styles.provinceValue}>{province}</Text>
                    {selected && <MaterialCommunityIcons name="check" size={20} color={RCOLORS.primary} />}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <CustomModal
        visible={modalConfig.visible}
        type={modalConfig.type}
        title={modalConfig.title}
        message={modalConfig.message}
        onConfirm={modalConfig.onConfirm || (() => setModalConfig(prev => ({ ...prev, visible: false })))}
        onCancel={() => setModalConfig(prev => ({ ...prev, visible: false }))}
      />
    </ScreenSafeArea>
  );
};

const InputGroup = ({ label, value, onChangeText, placeholder, keyboardType, multiline, editable = true, helperText }) => (
  <View style={styles.fieldGroup}>
    <Text style={styles.fieldLabel}>{label}</Text>
    <TextInput
      style={[styles.input, multiline && styles.inputMultiline, !editable && styles.inputReadOnly]}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor="#94A3B8"
      keyboardType={keyboardType}
      multiline={multiline}
      editable={editable}
    />
    {helperText && <Text style={styles.fieldHint}>{helperText}</Text>}
  </View>
);

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F8FAFC' },
  content: { padding: RSPACING.base, paddingBottom: 40, gap: RSPACING.lg },

  formCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: RRADIUS.md,
    padding: RSPACING.base,
    gap: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    elevation: 2,
    shadowColor: '#000',
    shadowOpacity: 0.04,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: '900',
    color: RCOLORS.primary,
    letterSpacing: 1,
    marginBottom: 4,
  },

  fieldGroup: { gap: 6 },
  fieldLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#475569',
    letterSpacing: 0.5,
  },
  input: {
    backgroundColor: '#F8FAFC',
    borderRadius: RRADIUS.sm,
    height: 48,
    paddingHorizontal: 14,
    color: '#0F172A',
    fontSize: 14,
    borderWidth: 1,
    borderColor: '#CBD5E1',
  },
  inputMultiline: {
    height: 80,
    paddingTop: 12,
    textAlignVertical: 'top',
  },
  inputReadOnly: { backgroundColor: '#F1F5F9', color: '#475569' },
  fieldHint: { fontSize: 12, color: '#475569' },
  provinceTrigger: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  provinceValue: { flex: 1, color: '#0F172A', fontSize: 14 },
  provincePlaceholder: { color: '#64748B' },
  provinceBackdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: 'rgba(15,23,42,0.45)' },
  provinceMenu: { width: '100%', maxWidth: 440, maxHeight: '80%', backgroundColor: '#FFF', borderRadius: RRADIUS.md, overflow: 'hidden' },
  provinceMenuHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', padding: 16, borderBottomWidth: 1, borderBottomColor: '#E2E8F0' },
  provinceMenuTitle: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  provinceList: { flexGrow: 0 },
  provinceOption: { minHeight: 48, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  provinceOptionSelected: { backgroundColor: '#FFF1F2' },

  specialtyContainer: { gap: 8 },
  specialtyItem: {
    height: 44,
    paddingHorizontal: 14,
    borderRadius: RRADIUS.sm,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    justifyContent: 'center',
  },
  specialtyItemActive: {
    backgroundColor: '#EFF6FF',
    borderColor: '#1D4ED8',
  },
  specialtyText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#475569',
  },
  specialtyTextActive: {
    color: '#1D4ED8',
    fontWeight: '800',
  },

  saveButton: {
    backgroundColor: RCOLORS.primary,
    height: 52,
    borderRadius: RRADIUS.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    elevation: 3,
    shadowColor: RCOLORS.primary,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
  },
  disabledButton: { opacity: 0.6 },
  saveButtonText: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
});

export default RescuerProfileEdit;
