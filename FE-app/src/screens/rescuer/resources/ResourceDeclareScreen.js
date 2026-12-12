/**
 * src/screens/rescuer/resources/ResourceDeclareScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Màn hình Khai báo Nguồn lực.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useEffect } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, TextInput,
} from 'react-native';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import MapView, { Marker, PROVIDER_GOOGLE } from '../../../components/common/AppMap';
import * as Location from 'expo-location';

import RescuerHeader from '../../../components/rescuer/common/RescuerHeader';
import CustomModal from '../../../components/common/CustomModal';
import { RCOLORS, RFONTS, RSPACING, RRADIUS, RSHADOWS, RLAYOUT } from '../../../constants/rescuer/theme';
import API from '../../../services/api';
import { useAuth } from '../../../context/AuthContext';
import { MaterialCommunityIcons } from '@expo/vector-icons';

const VEHICLES = ['Xe tải', 'Thuyền', 'Cano', 'Khác'];
const TYPES = [
  { code: 'RESCUE', label: 'Cứu hộ' },
  { code: 'FOOD', label: 'Thực phẩm' },
  { code: 'MEDICAL', label: 'Y tế' }
];
const SPECIALTY_SUPPLIES = {
  RESCUE: [
    { id: 'life_jacket', label: 'Áo phao' },
    { id: 'rescue_rope', label: 'Phao / Dây cứu sinh' },
    { id: 'flashlight', label: 'Đèn pin / Bộ đàm' },
  ],
  FOOD: [
    { id: 'water', label: 'Nước uống' },
    { id: 'food', label: 'Thực phẩm / Mì gói' },
    { id: 'rice', label: 'Lương khô / Gạo' },
  ],
  MEDICAL: [
    { id: 'medicine', label: 'Thuốc men cơ bản' },
    { id: 'first_aid', label: 'Bộ sơ cứu / Băng gạc' },
    { id: 'oxygen', label: 'Bình oxy / Thiết bị cấp cứu' },
  ],
};

const ALL_PRESET_SUPPLY_IDS = new Set(
  Object.values(SPECIALTY_SUPPLIES).flat().map(item => item.id)
);

const getSuppliesForSpecialties = (specialties) => {
  const seen = new Set();
  const list = [];
  for (const code of specialties || []) {
    for (const item of SPECIALTY_SUPPLIES[code] || []) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        list.push(item);
      }
    }
  }
  return list;
};

const normalizeSupplySelection = (rawSupplies) => {
  if (Array.isArray(rawSupplies)) {
    return rawSupplies.filter((item) => typeof item === 'string');
  }
  if (rawSupplies && typeof rawSupplies === 'object') {
    return Object.entries(rawSupplies)
      .filter(([, qty]) => Number(qty) > 0)
      .map(([key]) => key);
  }
  return [];
};

const ResourceDeclareScreen = ({ navigation }) => {
  const [selectedVehicle, setSelectedVehicle] = useState('Xe tải');
  const [selectedTypes, setSelectedTypes] = useState([]);
  const [initialSpecialties, setInitialSpecialties] = useState([]);
  const [selectedSupplies, setSelectedSupplies] = useState([]);
  const [customSupplyInput, setCustomSupplyInput] = useState('');
  const [location, setLocation] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);
  const [numberStaff, setNumberStaff] = useState(1);
  const [loading, setLoading] = useState(false);
  const [vehicleCount, setVehicleCount] = useState(0);
  const [available, setAvailable] = useState(true);
  const [resourceState, setResourceState] = useState(null);

  const [modalConfig, setModalConfig] = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
    onConfirm: null,
  });

  const { userInfo } = useAuth();

  useEffect(() => {
    // 1. Tải thông tin tài nguyên hiện tại
    API.resources.current()
      .then((state) => {
        setResourceState(state);
        if (state.resource) {
          const r = state.resource;
          setSelectedVehicle(r.vehicle_type || 'Xe tải');
          setVehicleCount(r.vehicle_count ?? 0);
          setNumberStaff(r.number_staff || 1);
          setSelectedTypes(r.specialties || []);
          setInitialSpecialties(r.specialties || []);
          setSelectedSupplies(normalizeSupplySelection(r.supplies));
          setAvailable(r.is_available);
        }
      })
      .catch((e) => {
        setErrorMsg(e.message);
      });

    // 2. Lấy tọa độ GPS tức thì từ bộ đệm (0.05s) cho bản đồ
    (async () => {
      let { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setErrorMsg('Quyền truy cập vị trí bị từ chối');
        return;
      }

      const lastKnown = await Location.getLastKnownPositionAsync().catch(() => null);
      if (lastKnown) {
        setLocation(lastKnown.coords);
      }

      const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
      if (loc) {
        setLocation(loc.coords);
      }
    })();
  }, []);

  const setTypeSelected = (t, enabled) => {
    if (!enabled && resourceState?.reserved && initialSpecialties.includes(t)) {
      return;
    }
    setSelectedTypes(prev =>
      enabled
        ? (prev.includes(t) ? prev : [...prev, t])
        : prev.filter(x => x !== t)
    );
  };

  const setSupplySelected = (id, enabled) =>
    setSelectedSupplies(prev =>
      enabled
        ? (prev.includes(id) ? prev : [...prev, id])
        : prev.filter(x => x !== id)
    );

  const visiblePresetSupplies = getSuppliesForSpecialties(selectedTypes);
  const visiblePresetIds = new Set(visiblePresetSupplies.map(item => item.id));
  const customSupplies = selectedSupplies.filter(item => !ALL_PRESET_SUPPLY_IDS.has(item));

  const handleAddCustomSupply = () => {
    const trimmed = customSupplyInput.trim().slice(0, 80);
    if (!trimmed) return;
    setSelectedSupplies(prev => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setCustomSupplyInput('');
  };

  const handleConfirm = async () => {
    if (!userInfo?.id) {
      setModalConfig({
        visible: true,
        type: 'error',
        title: 'Lỗi',
        message: 'Không tìm thấy thông tin cứu hộ viên.',
      });
      return;
    }

    const filteredSupplies = selectedSupplies.filter(
      item => visiblePresetIds.has(item) || !ALL_PRESET_SUPPLY_IDS.has(item)
    );

    setLoading(true);
    try {
      const payload = resourceState?.reserved
        ? {
          specialties: selectedTypes,
          supplies: filteredSupplies,
        }
        : {
          vehicle_type: selectedVehicle,
          vehicle_count: vehicleCount,
          number_staff: numberStaff,
          specialties: selectedTypes,
          supplies: filteredSupplies,
          is_available: available,
        };

      await API.resources.save(payload);
      navigation.goBack();
    } catch (error) {
      setModalConfig({
        visible: true,
        type: 'error',
        title: 'Lỗi',
        message: error.message || 'Không thể ghi nhận nguồn lực',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScreenSafeArea style={styles.safe}>
      <RescuerHeader showBack onBack={() => navigation.goBack()} />

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.pageTitle}>Khai báo nguồn lực</Text>
        <Text style={styles.pageDesc}>
          Chỉ khai báo nguồn lực có thể triển khai ngay. Thông tin sẽ được trung tâm dùng khi điều phối nhiệm vụ.
        </Text>
        {resourceState?.reserved && (
          <View style={styles.integrityCard}>
            <Text style={styles.integrityTitle}>ĐỘI ĐANG TRONG NHIỆM VỤ</Text>
            <Text style={styles.integrityDesc}>
              Bạn vẫn có thể cập nhật hàng hóa / vật tư tiếp tế và thêm vật tư khác, nhưng không thể xóa bớt chuyên môn hoặc đổi phương tiện/nhân sự.
            </Text>
          </View>
        )}
        {!!errorMsg && (
          <View style={styles.warningCard}>
            <Text style={styles.warningText}>{errorMsg}</Text>
          </View>
        )}

        {/* ── 01. Phương tiện ──────────────────────────────────────────────── */}
        <SectionLabel index="01" label="PHƯƠNG TIỆN VẬN CHUYỂN" />
        <View style={styles.chipRow}>
          {VEHICLES.map(v => (
            <TouchableOpacity
              disabled={resourceState?.reserved}
              key={v}
              activeOpacity={0.8}
              style={[styles.chip, selectedVehicle === v && styles.chipActive]}
              onPress={() => setSelectedVehicle(v)}
            >
              <Text style={[styles.chipText, selectedVehicle === v && styles.chipTextActive]}>{v}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <View style={styles.staffCard}>
          <Text style={styles.staffLabel}>Số phương tiện sẵn sàng</Text>
          <View style={styles.counter}>
            <TouchableOpacity
              accessibilityLabel="Giảm số lượng xe"
              disabled={resourceState?.reserved || vehicleCount === 0}
              style={styles.counterBtn}
              onPress={() => setVehicleCount(count => Math.max(0, count - 1))}
            >
              <Text style={styles.counterBtnText}>−</Text>
            </TouchableOpacity>
            <Text style={styles.counterValue}>{vehicleCount}</Text>
            <TouchableOpacity
              accessibilityLabel="Tăng số lượng xe"
              disabled={resourceState?.reserved || vehicleCount === 1000}
              style={[styles.counterBtn, styles.counterBtnPlus]}
              onPress={() => setVehicleCount(count => Math.min(1000, count + 1))}
            >
              <Text style={[styles.counterBtnText, { color: RCOLORS.textWhite }]}>+</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* ── 02. Chuyên môn ─────────────────────────────────────────── */}
        <SectionLabel index="02" label="CHUYÊN MÔN CỦA ĐỘI" />
        <View style={styles.typeList}>
          {TYPES.map(t => {
            const sel = selectedTypes.includes(t.code);
            const lockedOff = !!resourceState?.reserved && initialSpecialties.includes(t.code);
            return (
              <View key={t.code} style={styles.yesNoRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.yesNoLabel}>{t.label}</Text>
                  {lockedOff && (
                    <Text style={styles.staffSubLabel}>Không thể xóa khi đang làm nhiệm vụ</Text>
                  )}
                </View>
                <YesNoToggle
                  value={sel}
                  disableNo={lockedOff}
                  onChange={(val) => setTypeSelected(t.code, val)}
                />
              </View>
            );
          })}
        </View>

        {/* ── 03. Thành viên ─────────────────────────────────────────────────── */}
        <SectionLabel index="03" label="SỐ LƯỢNG THÀNH VIÊN TRONG NHÓM" />
        <View style={styles.staffCard}>
          <View style={styles.staffInfo}>
            <MaterialCommunityIcons name="account-group-outline" size={24} color="#666" />
            <View>
              <Text style={styles.staffLabel}>Nhân sự đi cùng</Text>
              <Text style={styles.staffSubLabel}>Bao gồm cả đội trưởng</Text>
            </View>
          </View>
          <View style={styles.counter}>
            <TouchableOpacity
              disabled={resourceState?.reserved}
              style={styles.counterBtn}
              onPress={() => setNumberStaff(prev => Math.max(1, prev - 1))}
            >
              <Text style={styles.counterBtnText}>−</Text>
            </TouchableOpacity>
            <Text style={styles.counterValue}>{numberStaff}</Text>
            <TouchableOpacity
              disabled={resourceState?.reserved}
              style={[styles.counterBtn, styles.counterBtnPlus]}
              onPress={() => setNumberStaff(prev => prev + 1)}
            >
              <Text style={[styles.counterBtnText, { color: RCOLORS.textWhite }]}>+</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* ── 04. Hàng hóa ─────────────────────────────────────────────────── */}
        <SectionLabel index="04" label="HÀNG HÓA VÀ TIẾP TẾ" />
        <View style={styles.typeList}>
          {visiblePresetSupplies.length === 0 ? (
            <View style={styles.emptySupplyHint}>
              <Text style={styles.emptySupplyHintText}>
                Chọn chuyên môn ở mục 02 (Cứu hộ / Thực phẩm / Y tế) để hiện danh sách vật tư tương ứng, hoặc tự thêm hàng hóa khác bên dưới.
              </Text>
            </View>
          ) : (
            visiblePresetSupplies.map(item => {
              const sel = selectedSupplies.includes(item.id);
              return (
                <View key={item.id} style={styles.yesNoRow}>
                  <Text style={styles.yesNoLabel}>{item.label}</Text>
                  <YesNoToggle
                    value={sel}
                    onChange={(val) => setSupplySelected(item.id, val)}
                  />
                </View>
              );
            })
          )}

          {/* Thêm hàng hóa / vật tư khác */}
          <View style={styles.customSupplyBox}>
            <Text style={styles.customSupplyTitle}>Thêm hàng hóa / vật tư khác</Text>
            <View style={styles.customSupplyInputRow}>
              <TextInput
                style={styles.customSupplyInput}
                value={customSupplyInput}
                onChangeText={setCustomSupplyInput}
                placeholder="VD: Sữa trẻ em, Chăn ấm, Bếp gas mini..."
                placeholderTextColor={RCOLORS.textHint}
                maxLength={80}
                returnKeyType="done"
                onSubmitEditing={handleAddCustomSupply}
              />
              <TouchableOpacity
                activeOpacity={0.8}
                style={[styles.customAddBtn, !customSupplyInput.trim() && styles.customAddBtnDisabled]}
                disabled={!customSupplyInput.trim()}
                onPress={handleAddCustomSupply}
              >
                <Text style={styles.customAddBtnText}>+ Thêm</Text>
              </TouchableOpacity>
            </View>

            {customSupplies.length > 0 && (
              <View style={styles.customChipList}>
                {customSupplies.map(item => (
                  <View key={item} style={styles.customChip}>
                    <Text style={styles.customChipText}>{item}</Text>
                    <TouchableOpacity
                      onPress={() => setSupplySelected(item, false)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Text style={styles.customChipRemove}>✕</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}
          </View>
        </View>

        <View style={styles.staffCard}>
          <View style={{ flex: 1 }}>
            <Text style={styles.staffLabel}>Sẵn sàng nhận nhiệm vụ</Text>
            <Text style={styles.staffSubLabel}>Chọn Không khi đội chưa thể triển khai</Text>
          </View>
          <YesNoToggle
            value={available}
            disabled={!!resourceState?.reserved}
            onChange={setAvailable}
          />
        </View>

        {/* ── Map preview ──────────────────────────────────────────────────── */}
        <View style={styles.mapPreview}>
          <View style={styles.mapContainer}>
            {location ? (
              <MapView
                provider={PROVIDER_GOOGLE}
                style={styles.map}
                initialRegion={{
                  latitude: location.latitude,
                  longitude: location.longitude,
                  latitudeDelta: 0.005,
                  longitudeDelta: 0.005,
                }}
                scrollEnabled={false}
                zoomEnabled={false}
              >
                <Marker
                  coordinate={{
                    latitude: location.latitude,
                    longitude: location.longitude,
                  }}
                  title="Vị trí của bạn"
                />
              </MapView>
            ) : (
              <View style={styles.mapLoading}>
                <ActivityIndicator color={RCOLORS.primary} />
                <Text style={styles.mapLoadingText}>Đang xác định vị trí...</Text>
              </View>
            )}
            <View style={styles.mapOverlay}>
              <Text style={styles.mapZoneLabel}>
                {location
                  ? `Vị trí hiện tại: ${location.latitude.toFixed(4)}, ${location.longitude.toFixed(4)}`
                  : 'Đang tìm kiếm...'}
              </Text>
            </View>
          </View>
          <View style={styles.mapLiveRow}>
            <View style={styles.mapLiveDot} />
            <Text style={styles.mapLiveText}>VỊ TRÍ THỰC TẾ (GPS)</Text>
          </View>
        </View>

        {/* ── Submit ───────────────────────────────────────────────────────── */}
        <TouchableOpacity
          style={[styles.submitButton, loading && styles.submitButtonDisabled]}
          onPress={handleConfirm}
          disabled={loading}
        >
          {loading ? (
            <ActivityIndicator color={RCOLORS.textWhite} />
          ) : (
            <Text style={styles.submitText}>Xác nhận nguồn lực  →</Text>
          )}
        </TouchableOpacity>
      </ScrollView>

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

const YesNoToggle = ({ value, onChange, disabled, disableYes, disableNo }) => (
  <View style={styles.yesNoGroup}>
    <TouchableOpacity
      activeOpacity={0.8}
      disabled={disabled || disableYes}
      style={[
        styles.yesNoBtn,
        value && styles.yesNoBtnYesActive,
        (disabled || disableYes) && styles.yesNoBtnDisabled,
      ]}
      onPress={() => onChange(true)}
    >
      <Text style={[styles.yesNoBtnText, value && styles.yesNoBtnTextActive]}>Có</Text>
    </TouchableOpacity>
    <TouchableOpacity
      activeOpacity={0.8}
      disabled={disabled || disableNo}
      style={[
        styles.yesNoBtn,
        !value && styles.yesNoBtnNoActive,
        (disabled || disableNo) && styles.yesNoBtnDisabled,
      ]}
      onPress={() => onChange(false)}
    >
      <Text style={[styles.yesNoBtnText, !value && styles.yesNoBtnNoTextActive]}>Không</Text>
    </TouchableOpacity>
  </View>
);

const SectionLabel = ({ index, label }) => (
  <View style={slStyles.row}>
    <Text style={slStyles.index}>{index}.</Text>
    <Text style={slStyles.label}>{label}</Text>
  </View>
);

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RCOLORS.bgApp },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', padding: RLAYOUT.screenPadding, paddingBottom: 40, gap: RSPACING.md },
  pageTitle: { fontSize: RFONTS.xl, fontWeight: RFONTS.black, color: RCOLORS.textPrimary },
  pageDesc: { fontSize: RFONTS.sm, color: RCOLORS.textSecondary, lineHeight: 18 },

  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: RSPACING.sm },
  chip: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: RRADIUS.md, borderWidth: 1.5, borderColor: RCOLORS.border, backgroundColor: RCOLORS.bgWhite },
  chipActive: { borderColor: RCOLORS.bgBlue, backgroundColor: RCOLORS.bgBlue },
  chipText: { fontSize: RFONTS.sm, fontWeight: RFONTS.semiBold, color: RCOLORS.textPrimary },
  chipTextActive: { color: RCOLORS.textWhite },

  typeList: { gap: RSPACING.sm },
  typeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.md, padding: RSPACING.base, borderWidth: 1.5, borderColor: RCOLORS.border },
  typeRowActive: { borderColor: RCOLORS.primary, backgroundColor: RCOLORS.primaryLight },
  typeText: { fontSize: RFONTS.base, fontWeight: RFONTS.medium, color: RCOLORS.textPrimary },
  typeTextActive: { color: RCOLORS.primary, fontWeight: RFONTS.bold },
  typeCheck: { fontSize: 16, color: RCOLORS.primary },
  yesNoRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.md, paddingHorizontal: RSPACING.base, paddingVertical: 12, borderWidth: 1.5, borderColor: RCOLORS.border, gap: RSPACING.sm },
  yesNoLabel: { flex: 1, fontSize: RFONTS.base, fontWeight: RFONTS.semiBold, color: RCOLORS.textPrimary },
  yesNoGroup: { flexDirection: 'row', backgroundColor: '#F1F5F9', borderRadius: RRADIUS.sm, padding: 3, gap: 4 },
  yesNoBtn: { minWidth: 58, paddingHorizontal: 12, paddingVertical: 7, borderRadius: RRADIUS.sm - 2, alignItems: 'center', justifyContent: 'center' },
  yesNoBtnYesActive: { backgroundColor: RCOLORS.statusGreen },
  yesNoBtnNoActive: { backgroundColor: '#E2E8F0' },
  yesNoBtnText: { fontSize: RFONTS.xs, fontWeight: RFONTS.bold, color: RCOLORS.textSecondary },
  yesNoBtnTextActive: { color: RCOLORS.textWhite },
  yesNoBtnNoTextActive: { color: RCOLORS.textPrimary },
  yesNoBtnDisabled: { opacity: 0.45 },
  emptySupplyHint: { backgroundColor: '#F8FAFC', borderRadius: RRADIUS.md, padding: RSPACING.base, borderWidth: 1, borderColor: RCOLORS.border },
  emptySupplyHintText: { fontSize: RFONTS.sm, color: RCOLORS.textSecondary, lineHeight: 19 },
  customSupplyBox: { backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.md, padding: RSPACING.base, borderWidth: 1.5, borderColor: RCOLORS.border, gap: RSPACING.sm },
  customSupplyTitle: { fontSize: RFONTS.sm, fontWeight: RFONTS.bold, color: RCOLORS.textPrimary },
  customSupplyInputRow: { flexDirection: 'row', gap: RSPACING.sm, alignItems: 'center' },
  customSupplyInput: { flex: 1, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: RCOLORS.border, borderRadius: RRADIUS.sm, paddingHorizontal: 12, paddingVertical: 9, fontSize: RFONTS.sm, color: RCOLORS.textPrimary },
  customAddBtn: { backgroundColor: RCOLORS.bgBlue, borderRadius: RRADIUS.sm, paddingHorizontal: 14, paddingVertical: 10, alignItems: 'center', justifyContent: 'center' },
  customAddBtnDisabled: { backgroundColor: RCOLORS.textHint },
  customAddBtnText: { color: RCOLORS.textWhite, fontSize: RFONTS.xs, fontWeight: RFONTS.bold },
  customChipList: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingTop: 2 },
  customChip: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  customChipText: { fontSize: RFONTS.xs, fontWeight: RFONTS.semiBold, color: RCOLORS.bgBlue },
  customChipRemove: { fontSize: 12, fontWeight: RFONTS.bold, color: '#DC2626' },

  supplyList: { backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.md, overflow: 'hidden', ...RSHADOWS.card },
  supplyRow: { flexDirection: 'row', alignItems: 'center', padding: RSPACING.base, borderBottomWidth: 1, borderBottomColor: RCOLORS.border, gap: RSPACING.sm },
  supplyLabel: { flex: 1, fontSize: RFONTS.base, fontWeight: RFONTS.medium, color: RCOLORS.textPrimary },
  counter: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  counterBtn: { width: 40, height: 40, borderRadius: 20, borderWidth: 1.5, borderColor: '#CBD5E1', alignItems: 'center', justifyContent: 'center', backgroundColor: '#F8FAFC' },
  counterBtnPlus: { backgroundColor: RCOLORS.primary, borderColor: RCOLORS.primary },
  counterBtnText: { fontSize: 20, fontWeight: '800', color: RCOLORS.textPrimary },
  counterValue: { fontSize: 16, fontWeight: '800', color: RCOLORS.textPrimary, minWidth: 32, textAlign: 'center' },

  mapPreview: { backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.md, overflow: 'hidden', ...RSHADOWS.card },
  mapContainer: { height: 160, position: 'relative', backgroundColor: '#F3F4F6' },
  map: { ...StyleSheet.absoluteFillObject },
  mapLoading: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  mapLoadingText: { fontSize: RFONTS.xs, color: RCOLORS.textSecondary, fontWeight: RFONTS.medium },
  mapOverlay: { position: 'absolute', bottom: RSPACING.sm, left: RSPACING.sm, right: RSPACING.sm },
  mapZoneLabel: { color: RCOLORS.textWhite, fontSize: 10, fontWeight: RFONTS.bold, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 8, paddingVertical: 4, borderRadius: RRADIUS.sm, alignSelf: 'flex-start' },
  mapLiveRow: { flexDirection: 'row', alignItems: 'center', padding: RSPACING.sm, gap: 6 },
  mapLiveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: RCOLORS.statusGreen },
  mapLiveText: { fontSize: RFONTS.xs, fontWeight: RFONTS.bold, color: RCOLORS.statusGreen, letterSpacing: 1 },

  integrityCard: { backgroundColor: '#F0F4FF', borderRadius: RRADIUS.md, padding: RSPACING.base, gap: RSPACING.sm, borderWidth: 1, borderColor: '#DBEAFE' },
  warningCard: { backgroundColor: '#FFF3E0', borderRadius: RRADIUS.md, padding: RSPACING.md, borderWidth: 1, borderColor: '#FFE0B2' },
  warningText: { color: '#A45100', fontSize: RFONTS.sm, lineHeight: 18 },
  integrityTitle: { fontSize: RFONTS.xs, fontWeight: RFONTS.bold, color: RCOLORS.bgBlue, letterSpacing: 1 },
  integrityDesc: { fontSize: RFONTS.sm, color: RCOLORS.textSecondary, lineHeight: 18 },

  submitButton: { backgroundColor: RCOLORS.primary, borderRadius: RRADIUS.md, paddingVertical: RSPACING.base + 2, alignItems: 'center', ...RSHADOWS.redGlow },
  submitButtonDisabled: { backgroundColor: RCOLORS.textHint, shadowOpacity: 0 },
  submitText: { color: RCOLORS.textWhite, fontSize: RFONTS.lg, fontWeight: RFONTS.bold },

  staffCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: RSPACING.sm,
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: RCOLORS.bgWhite,
    borderRadius: RRADIUS.md,
    padding: RSPACING.base,
    ...RSHADOWS.card,
  },
  staffInfo: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  staffLabel: { fontSize: RFONTS.base, fontWeight: RFONTS.bold, color: RCOLORS.textPrimary },
  staffSubLabel: { fontSize: 10, color: RCOLORS.textHint, fontWeight: RFONTS.medium },
});

const slStyles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  index: { fontSize: RFONTS.xs, fontWeight: RFONTS.bold, color: RCOLORS.primary },
  label: { fontSize: RFONTS.xs, fontWeight: RFONTS.bold, color: RCOLORS.textSecondary, letterSpacing: 1 },
});

export default ResourceDeclareScreen;
