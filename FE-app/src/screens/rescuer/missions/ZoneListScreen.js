/**
 * src/screens/rescuer/missions/ZoneListScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Danh sách Vùng Cứu Hộ Hoạt Động (Tab 3: KHU VỰC).
 * Tối ưu hóa tác chiến thực địa:
 *  - Bộ lọc thông minh: Tất cả, Nguy cấp, Thiếu quân số, Gần nhất.
 *  - Tính khoảng cách GPS thời gian thực (Haversine) sắp xếp gần -> xa.
 *  - Cảnh báo thiếu hụt nhân lực cứu hộ (Shortage badge).
 *  - Phím tắt 1-chạm Dẫn đường GPS đến toạ độ tâm vùng sự cố.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  ActivityIndicator, RefreshControl, TextInput, Modal,
} from 'react-native';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Location from 'expo-location';
import { MaterialCommunityIcons } from '@expo/vector-icons';

import RescuerHeader from '../../../components/rescuer/common/RescuerHeader';
import { useAuth } from '../../../context/AuthContext';
import {
  RCOLORS, RFONTS, RSPACING, RRADIUS, RSHADOWS, RLAYOUT,
} from '../../../constants/rescuer/theme';
import API from '../../../services/api';
import { formatZoneDisplayName, getSeverityMeta } from '../../../utils/rescuerFormatters';
import { SEVERITY } from '../../../constants/symbols';
import Ico from '../../../components/common/Ico';
import { P } from '../../../constants/palette';


function calculateDistance(lat1, lon1, lat2, lon2) {
  if (!lat1 || !lon1 || !lat2 || !lon2) return null;
  const R = 6371; // km
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

const SEVERITY_FILTERS = Object.entries(SEVERITY).map(([id, { label }]) => ({ id, label }));

const DISTANCE_FILTERS = [
  { id: 2, label: '≤ 2 km' },
  { id: 5, label: '≤ 5 km' },
  { id: 10, label: '≤ 10 km' },
  { id: 20, label: '≤ 20 km' },
];

const SPECIALTY_FILTERS = [
  { id: 'RESCUE', label: 'Cứu hộ / Sơ tán' },
  { id: 'MEDICAL', label: 'Y tế / Cấp cứu' },
  { id: 'FOOD', label: 'Lương thực / Tiếp tế' },
];

const ZoneListScreen = ({ navigation }) => {
  const { userInfo } = useAuth();
  const [zones, setZones] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);

  // Bộ lọc & tìm kiếm (hỗ trợ chọn nhiều filter cùng lúc)
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilterModal, setShowFilterModal] = useState(false);
  const [selectedSeverities, setSelectedSeverities] = useState([]);
  const [maxDistanceKm, setMaxDistanceKm] = useState(null);
  const [selectedSpecialties, setSelectedSpecialties] = useState([]);
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const [onlyShortage, setOnlyShortage] = useState(false);

  const fetchZones = async () => {
    try {
      const [zonesRes, sosRes, missionsRes] = await Promise.all([
        API.zones.getAll(),
        API.sos.getAll({ limit: 500 }),
        API.missions.getAll({ limit: 500 }).catch(() => ({ results: [] })),
      ]);
      let fetchedZones = zonesRes.results || zonesRes || [];
      const fetchedSos = sosRes.results || sosRes || [];
      const fetchedMissions = missionsRes.results || missionsRes || [];
      const ACTIVE_MISSION_STATUSES = new Set(['PENDING_ACCEPTANCE', 'ACCEPTED', 'ACTIVE', 'ON_MY_WAY', 'NEEDS_HELP']);

      // Lọc các SOS còn hoạt động
      const activeSos = fetchedSos.filter(s => ['PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS'].includes(s.status));

      // Lọc các vùng chưa hoàn tất và có SOS cần cứu trợ
      fetchedZones = fetchedZones.filter(z => {
        if (z.status === 'RESOLVED') return false;
        const hasActiveSOS = activeSos.some(s => {
          const zId = typeof s.zone === 'object' ? s.zone?.id : s.zone;
          return zId === z.id;
        });
        return hasActiveSOS;
      });

      // Lấy toạ độ GPS của lực lượng cứu nạn
      let rLat = parseFloat(userInfo?.rescuer_profile?.current_lat || userInfo?.profile?.current_lat || 0);
      let rLng = parseFloat(userInfo?.rescuer_profile?.current_lng || userInfo?.profile?.current_lng || 0);

      try {
        let { status } = await Location.requestForegroundPermissionsAsync();
        if (status === 'granted') {
          let location = await Location.getLastKnownPositionAsync({});
          if (!location) location = await Location.getCurrentPositionAsync({});
          if (location) {
            rLat = location.coords.latitude;
            rLng = location.coords.longitude;
          }
        }
      } catch (locErr) {
        // Fallback GPS vị trí mặc định từ tài khoản
      }

      fetchedZones = fetchedZones.map(z => {
        const zLat = parseFloat(z.location_lat || 0);
        const zLng = parseFloat(z.location_lng || 0);
        let dist = null;
        if (rLat && rLng && zLat && zLng) {
          dist = calculateDistance(rLat, rLng, zLat, zLng);
        }

        // Đếm số SOS thực tế trong vùng này
        const zoneSosList = activeSos.filter(s => {
          const zId = typeof s.zone === 'object' ? s.zone?.id : s.zone;
          return zId === z.id;
        });

        const activeCount = zoneSosList.length;
        const rescuersAssigned = fetchedMissions.filter(m => {
          const mZoneId = typeof m.zone === 'object' ? m.zone?.id : m.zone;
          return mZoneId === z.id && ACTIVE_MISSION_STATUSES.has(m.status);
        }).length;
        const rescuersNeeded = Number(z.rescuers_needed || 1);
        const isShortage = rescuersNeeded > rescuersAssigned;
        const zoneSpecialties = [...new Set([
          ...zoneSosList.map(s => (s.emergency_type || '').toUpperCase()).filter(Boolean),
          ...(z.incident_type ? [String(z.incident_type).toUpperCase()] : []),
        ])];

        return {
          ...z,
          displayName: formatZoneDisplayName(z.name, z.description, z.id),
          distance: dist,
          activeSosCount: activeCount,
          rescuers_count: rescuersAssigned,
          isShortage,
          shortageCount: Math.max(0, rescuersNeeded - rescuersAssigned),
          zoneSpecialties,
        };
      });

      // Mặc định sắp xếp theo khoảng cách (gần nhất lên đầu)
      fetchedZones.sort((a, b) => {
        if (a.distance === null) return 1;
        if (b.distance === null) return -1;
        return a.distance - b.distance;
      });

      setZones(fetchedZones);
      setError(null);
    } catch (err) {
      console.error('Fetch zones error:', err);
      setError('Không thể tải danh sách vùng sự cố.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    fetchZones();
  }, []);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    fetchZones();
  }, []);

  const toggleArrayFilter = (setter, value) => {
    setter(prev => (prev.includes(value) ? prev.filter(item => item !== value) : [...prev, value]));
  };

  const resetAllFilters = () => {
    setSelectedSeverities([]);
    setMaxDistanceKm(null);
    setSelectedSpecialties([]);
    setOnlyUnassigned(false);
    setOnlyShortage(false);
  };

  const activeFilterCount =
    selectedSeverities.length +
    (maxDistanceKm !== null ? 1 : 0) +
    selectedSpecialties.length +
    (onlyUnassigned ? 1 : 0) +
    (onlyShortage ? 1 : 0);

  // Áp dụng bộ lọc nhiều tiêu chí và tìm kiếm
  const filteredZones = useMemo(() => {
    return zones.filter(zone => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = (zone.displayName || zone.name || '').toLowerCase().includes(q);
        const matchDesc = (zone.description || '').toLowerCase().includes(q);
        if (!matchName && !matchDesc) return false;
      }

      if (selectedSeverities.length > 0 && !selectedSeverities.includes(zone.severity)) {
        return false;
      }

      if (maxDistanceKm !== null) {
        if (zone.distance === null || zone.distance > maxDistanceKm) return false;
      }

      if (selectedSpecialties.length > 0) {
        const specs = zone.zoneSpecialties || [];
        if (!selectedSpecialties.some(sp => specs.includes(sp))) return false;
      }

      if (onlyUnassigned && (zone.rescuers_count || 0) > 0) {
        return false;
      }

      if (onlyShortage && !zone.isShortage) {
        return false;
      }

      return true;
    });
  }, [zones, searchQuery, selectedSeverities, maxDistanceKm, selectedSpecialties, onlyUnassigned, onlyShortage]);

  const navigateToMap = (lat, lng, name) => {
    if (!lat || !lng) return;
    navigation.navigate('MapTab', {
      screen: 'MissionNavScreen',
      params: { targetLat: parseFloat(lat), targetLng: parseFloat(lng), zoneName: name },
    });
  };

  if (loading && !refreshing) {
    return (
      <ScreenSafeArea style={styles.safe}>
        <RescuerHeader />
        <View style={styles.center}>
          <ActivityIndicator size="large" color={RCOLORS.action} />
          <Text style={styles.loadingText}>Đang dò quét các vùng sự cố...</Text>
        </View>
      </ScreenSafeArea>
    );
  }

  return (
    <ScreenSafeArea style={styles.safe}>
      <RescuerHeader />
      <ScrollView
        contentContainerStyle={styles.content}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={RCOLORS.action} />
        }
      >
        {/* ─── 1. TIÊU ĐỀ & THANH TRẠNG THÁI ──────────────────────────── */}
        <View style={styles.headerBlock}>
          <View style={styles.liveBadge}>
            <View style={styles.liveDot} />
            <Text style={styles.liveText}>Tình hình trực tiếp</Text>
          </View>
          <Text style={styles.pageTitle}>Vùng cứu hộ đang hoạt động</Text>
          <Text style={styles.pageDesc}>
            Theo dõi phân bổ lực lượng và tình trạng khẩn cấp tại các điểm nóng thiên tai.
          </Text>
        </View>

        {/* ─── 2. TÌM KIẾM & NÚT LỌC ĐA TIÊU CHÍ ────────────────────── */}
        <View style={styles.searchRow}>
          <View style={styles.searchBar}>
            <MaterialCommunityIcons name="magnify" size={20} color={RCOLORS.textSecondary} />
            <TextInput
              style={styles.searchInput}
              placeholder="Tìm theo tên vùng, địa bàn, sự cố..."
              placeholderTextColor={RCOLORS.textHint}
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
            {!!searchQuery && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <MaterialCommunityIcons name="close-circle" size={18} color={RCOLORS.textSecondary} />
              </TouchableOpacity>
            )}
          </View>

          <TouchableOpacity
            style={[styles.filterBtn, activeFilterCount > 0 && styles.filterBtnActive]}
            activeOpacity={0.85}
            onPress={() => setShowFilterModal(true)}
          >
            <MaterialCommunityIcons
              name="filter-variant"
              size={20}
              color={activeFilterCount > 0 ? P.white : RCOLORS.textPrimary}
            />
            <Text style={[styles.filterBtnText, activeFilterCount > 0 && styles.filterBtnTextActive]}>
              Lọc
            </Text>
            {activeFilterCount > 0 && (
              <View style={styles.filterCountBadge}>
                <Text style={styles.filterCountBadgeText}>{activeFilterCount}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {/* Active Filter Chips */}
        {activeFilterCount > 0 && (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.activeChipsRow}>
            {selectedSeverities.map(sev => {
              const item = SEVERITY_FILTERS.find(s => s.id === sev);
              return (
                <TouchableOpacity
                  key={`sev-${sev}`}
                  style={styles.activeChip}
                  onPress={() => toggleArrayFilter(setSelectedSeverities, sev)}
                >
                  <Text style={styles.activeChipText}>{item?.label || sev} <Ico name="close" /></Text>
                </TouchableOpacity>
              );
            })}
            {maxDistanceKm !== null && (
              <TouchableOpacity style={styles.activeChip} onPress={() => setMaxDistanceKm(null)}>
                <Text style={styles.activeChipText}>≤ {maxDistanceKm} km <Ico name="close" /></Text>
              </TouchableOpacity>
            )}
            {selectedSpecialties.map(sp => {
              const item = SPECIALTY_FILTERS.find(s => s.id === sp);
              return (
                <TouchableOpacity
                  key={`sp-${sp}`}
                  style={styles.activeChip}
                  onPress={() => toggleArrayFilter(setSelectedSpecialties, sp)}
                >
                  <Text style={styles.activeChipText}>{item?.label || sp} <Ico name="close" /></Text>
                </TouchableOpacity>
              );
            })}
            {onlyUnassigned && (
              <TouchableOpacity style={styles.activeChip} onPress={() => setOnlyUnassigned(false)}>
                <Text style={styles.activeChipText}>Chưa có đội nào <Ico name="close" /></Text>
              </TouchableOpacity>
            )}
            {onlyShortage && (
              <TouchableOpacity style={styles.activeChip} onPress={() => setOnlyShortage(false)}>
                <Text style={styles.activeChipText}>Chưa đủ đội <Ico name="close" /></Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={styles.clearAllChip} onPress={resetAllFilters}>
              <Text style={styles.clearAllChipText}>Xóa hết</Text>
            </TouchableOpacity>
          </ScrollView>
        )}

        {error && (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{error}</Text>
            <TouchableOpacity style={styles.retryBtn} onPress={fetchZones}>
              <Text style={styles.retryText}>Thử lại</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* ─── 3. DANH SÁCH VÙNG SỰ CỐ ─────────────────────────────────── */}
        {filteredZones.length === 0 && !error && (
          <View style={styles.emptyCard}>
            <MaterialCommunityIcons name="shield-check" size={48} color={RCOLORS.statusGreen} />
            <Text style={styles.emptyTitle}>Không có vùng sự cố phù hợp</Text>
            <Text style={styles.emptyText}>
              {searchQuery ? 'Không tìm thấy vùng nào khớp với từ khóa tìm kiếm.' : 'Hiện không có vùng thiên tai nào cần tiếp ứng.'}
            </Text>
          </View>
        )}

        {filteredZones.map(zone => {
          const sev = getSeverityMeta(zone.severity);

          return (
            <View key={zone.id} style={styles.zoneCard}>
              {/* Thẻ trên: Tiêu đề + Mức độ + Khoảng cách */}
              <View style={styles.zoneTop}>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.zoneBadgeRow}>
                    <View style={[styles.severityBadge, { backgroundColor: sev.bg, borderColor: sev.border }]}>
                      <MaterialCommunityIcons name={sev.icon} size={13} color={sev.color} />
                      <Text style={[styles.severityText, { color: sev.color }]}>{sev.label}</Text>
                    </View>
                    {zone.distance !== null && (
                      <View style={styles.distBadge}>
                        <MaterialCommunityIcons name="crosshairs-gps" size={13} color={RCOLORS.bgBlue} />
                        <Text style={styles.distBadgeText}>
                          {zone.distance < 1 ? `${Math.round(zone.distance * 1000)} m` : `${zone.distance.toFixed(1)} km`}
                        </Text>
                      </View>
                    )}
                  </View>

                  <Text style={styles.zoneName} numberOfLines={2}>
                    {zone.displayName || zone.name || 'Vùng sự cố'}
                  </Text>
                </View>
              </View>

              {/* Tình trạng lực lượng & Nhu cầu cứu nạn */}
              <View style={styles.metricsRow}>
                <View style={styles.metricItem}>
                  <Text style={styles.metricVal}>{zone.activeSosCount ?? zone.rescuers_needed ?? 0}</Text>
                  <Text style={styles.metricLabel}>Điểm SOS</Text>
                </View>
                <View style={styles.metricDivider} />
                <View style={styles.metricItem}>
                  <Text style={styles.metricVal}>{zone.people_affected || 0}</Text>
                  <Text style={styles.metricLabel}>Người ảnh hưởng</Text>
                </View>
                <View style={styles.metricDivider} />
                <View style={styles.metricItem}>
                  <Text style={styles.metricVal}>{zone.rescuers_count || 0} đội</Text>
                  <Text style={styles.metricLabel}>Đang cứu hộ</Text>
                </View>
              </View>

              {/* Huy hiệu thiếu hụt quân số */}
              {zone.isShortage ? (
                <View style={styles.shortageBanner}>
                  <MaterialCommunityIcons name="account-alert" size={16} color={RCOLORS.primary} />
                  <Text style={styles.shortageText}>
                    Cần chi viện: thiếu khoảng {zone.shortageCount} đội cứu hộ tại vùng này
                  </Text>
                </View>
              ) : (
                <View style={styles.sufficientBanner}>
                  <MaterialCommunityIcons name="account-check" size={16} color={RCOLORS.statusGreen} />
                  <Text style={styles.sufficientText}>Lực lượng cứu nạn đang kiểm soát ổn định</Text>
                </View>
              )}

              {/* Cụm nút hành động */}
              <View style={styles.actionRow}>
                <TouchableOpacity
                  style={styles.detailBtn}
                  onPress={() => navigation.navigate('ZoneDetailScreen', { zoneId: zone.id, zoneName: zone.name })}
                >
                  <Text style={styles.detailBtnText}>Xem chi tiết & tiếp nhận</Text>
                </TouchableOpacity>

                {zone.location_lat && zone.location_lng && (
                  <TouchableOpacity
                    style={styles.navBtn}
                    onPress={() => navigateToMap(zone.location_lat, zone.location_lng, zone.name)}
                  >
                    <MaterialCommunityIcons name="navigation-variant" size={18} color={P.white} />
                    <Text style={styles.navBtnText}>Dẫn đường</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          );
        })}

      </ScrollView>

      <Modal
        visible={showFilterModal}
        animationType="slide"
        transparent
        onRequestClose={() => setShowFilterModal(false)}
      >
        <View style={styles.modalBackdrop}>
          <TouchableOpacity
            style={StyleSheet.absoluteFillObject}
            activeOpacity={1}
            onPress={() => setShowFilterModal(false)}
          />
          <SafeAreaView edges={['bottom']} style={styles.filterModalSheet}>
            <View style={styles.modalHandle} />
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Lọc vùng cứu hộ</Text>
              <TouchableOpacity onPress={() => setShowFilterModal(false)} style={styles.modalCloseBtn}>
                <MaterialCommunityIcons name="close" size={20} color={P.slate600} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalBody} contentContainerStyle={styles.modalBodyContent}>
              <Text style={styles.filterSectionLabel}>Mức độ khẩn cấp (chọn nhiều)</Text>
              <View style={styles.modalChipWrap}>
                {SEVERITY_FILTERS.map(opt => {
                  const selected = selectedSeverities.includes(opt.id);
                  return (
                    <TouchableOpacity
                      key={opt.id}
                      style={[styles.modalChip, selected && styles.modalChipActive]}
                      onPress={() => toggleArrayFilter(setSelectedSeverities, opt.id)}
                    >
                      <Text style={[styles.modalChipText, selected && styles.modalChipTextActive]}>{opt.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.filterSectionLabel}>Khoảng cách tối đa</Text>
              <View style={styles.modalChipWrap}>
                {DISTANCE_FILTERS.map(opt => {
                  const selected = maxDistanceKm === opt.id;
                  return (
                    <TouchableOpacity
                      key={opt.id}
                      style={[styles.modalChip, selected && styles.modalChipActive]}
                      onPress={() => setMaxDistanceKm(selected ? null : opt.id)}
                    >
                      <Text style={[styles.modalChipText, selected && styles.modalChipTextActive]}>{opt.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.filterSectionLabel}>Chuyên môn cần hỗ trợ (chọn nhiều)</Text>
              <View style={styles.modalChipWrap}>
                {SPECIALTY_FILTERS.map(opt => {
                  const selected = selectedSpecialties.includes(opt.id);
                  return (
                    <TouchableOpacity
                      key={opt.id}
                      style={[styles.modalChip, selected && styles.modalChipActive]}
                      onPress={() => toggleArrayFilter(setSelectedSpecialties, opt.id)}
                    >
                      <Text style={[styles.modalChipText, selected && styles.modalChipTextActive]}>{opt.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.filterSectionLabel}>Tình trạng lực lượng</Text>
              <View style={styles.modalChipWrap}>
                <TouchableOpacity
                  style={[styles.modalChip, onlyUnassigned && styles.modalChipActive]}
                  onPress={() => setOnlyUnassigned(v => !v)}
                >
                  <Text style={[styles.modalChipText, onlyUnassigned && styles.modalChipTextActive]}>
                    Chưa có đội nào (0 đội)
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.modalChip, onlyShortage && styles.modalChipActive]}
                  onPress={() => setOnlyShortage(v => !v)}
                >
                  <Text style={[styles.modalChipText, onlyShortage && styles.modalChipTextActive]}>
                    Chưa đủ đội yêu cầu
                  </Text>
                </TouchableOpacity>
              </View>
            </ScrollView>

            <View style={styles.modalFooter}>
              <TouchableOpacity style={styles.modalResetBtn} onPress={resetAllFilters}>
                <Text style={styles.modalResetText}>Đặt lại</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.modalApplyBtn} onPress={() => setShowFilterModal(false)}>
                <Text style={styles.modalApplyText}>Xem {filteredZones.length} vùng</Text>
              </TouchableOpacity>
            </View>
          </SafeAreaView>
        </View>
      </Modal>
    </ScreenSafeArea>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RCOLORS.bgApp },
  content: { padding: RLAYOUT.screenPadding, paddingBottom: 40, gap: RSPACING.md },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  loadingText: { fontSize: RFONTS.sm, color: RCOLORS.textSecondary, fontWeight: '500' },

  headerBlock: { gap: 6 },
  liveBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: P.green100, alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: RRADIUS.full },
  liveDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: RCOLORS.statusGreen },
  liveText: { fontSize: 12, fontWeight: '800', color: P.green700 },
  pageTitle: { fontSize: RFONTS.xl, fontWeight: '800', color: RCOLORS.textPrimary },
  pageDesc: { fontSize: RFONTS.sm, color: RCOLORS.textSecondary, lineHeight: 20 },

  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  searchBar: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.md, paddingHorizontal: 14, height: 46, borderWidth: 1, borderColor: P.slate200, ...RSHADOWS.card },
  searchInput: { flex: 1, fontSize: RFONTS.sm, color: RCOLORS.textPrimary },
  filterBtn: {
    height: 46,
    paddingHorizontal: 14,
    borderRadius: RRADIUS.md,
    backgroundColor: RCOLORS.bgWhite,
    borderWidth: 1,
    borderColor: P.slate200,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    ...RSHADOWS.card,
  },
  filterBtnActive: { backgroundColor: RCOLORS.bgNavy, borderColor: RCOLORS.bgNavy },
  filterBtnText: { fontSize: RFONTS.sm, fontWeight: '700', color: RCOLORS.textPrimary },
  filterBtnTextActive: { color: P.white },
  filterCountBadge: { minWidth: 18, height: 18, borderRadius: 9, backgroundColor: RCOLORS.action, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  filterCountBadgeText: { color: P.white, fontSize: 11, fontWeight: '800' },

  activeChipsRow: { flexDirection: 'row', gap: 8, paddingVertical: 2 },
  activeChip: { backgroundColor: P.blue50, borderWidth: 1, borderColor: P.blue200, borderRadius: RRADIUS.full, paddingHorizontal: 12, paddingVertical: 6 },
  activeChipText: { fontSize: 12, fontWeight: '700', color: RCOLORS.bgBlue },
  clearAllChip: { backgroundColor: P.red50, borderWidth: 1, borderColor: P.red300, borderRadius: RRADIUS.full, paddingHorizontal: 12, paddingVertical: 6 },
  clearAllChipText: { fontSize: 12, fontWeight: '700', color: RCOLORS.action },

  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.55)', justifyContent: 'flex-end' },
  filterModalSheet: { maxHeight: '82%', backgroundColor: P.white, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 8, overflow: 'hidden' },
  modalHandle: { width: 42, height: 4, borderRadius: 2, backgroundColor: P.slate300, alignSelf: 'center', marginBottom: 6 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: P.slate200 },
  modalTitle: { fontSize: 16, fontWeight: '800', color: RCOLORS.textPrimary },
  modalCloseBtn: { padding: 6, borderRadius: 999, backgroundColor: P.slate100 },
  modalBody: { flexGrow: 0 },
  modalBodyContent: { padding: 16, gap: 12 },
  filterSectionLabel: { fontSize: 12, fontWeight: '800', color: RCOLORS.textSecondary, marginTop: 4 },
  modalChipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  modalChip: { paddingHorizontal: 13, paddingVertical: 8, borderRadius: RRADIUS.full, backgroundColor: P.slate50, borderWidth: 1, borderColor: P.slate300 },
  modalChipActive: { backgroundColor: RCOLORS.bgNavy, borderColor: RCOLORS.bgNavy },
  modalChipText: { fontSize: 13, fontWeight: '600', color: RCOLORS.textPrimary },
  modalChipTextActive: { color: P.white, fontWeight: '700' },
  modalFooter: { flexDirection: 'row', gap: 10, padding: 16, borderTopWidth: 1, borderTopColor: P.slate200, backgroundColor: P.white },
  modalResetBtn: { height: 46, paddingHorizontal: 18, borderRadius: RRADIUS.md, borderWidth: 1, borderColor: P.slate300, alignItems: 'center', justifyContent: 'center' },
  modalResetText: { fontSize: 14, fontWeight: '700', color: RCOLORS.textSecondary },
  modalApplyBtn: { flex: 1, height: 46, borderRadius: RRADIUS.md, backgroundColor: RCOLORS.action, alignItems: 'center', justifyContent: 'center' },
  modalApplyText: { fontSize: 14, fontWeight: '800', color: P.white },

  zoneCard: { backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.lg, padding: RSPACING.base, gap: 14, ...RSHADOWS.card, borderWidth: 1, borderColor: P.slate200 },
  zoneTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  zoneBadgeRow: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  severityBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: RRADIUS.sm, borderWidth: 1 },
  severityText: { fontSize: 12, fontWeight: '700' },
  distBadge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: RRADIUS.sm, backgroundColor: P.blue50 },
  distBadgeText: { fontSize: 12, fontWeight: '700', color: RCOLORS.bgBlue },

  zoneName: { fontSize: RFONTS.md, fontWeight: '800', color: RCOLORS.textPrimary, lineHeight: 22, marginTop: 4 },

  metricsRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: P.slate50, borderRadius: RRADIUS.sm, paddingVertical: 10, borderWidth: 1, borderColor: P.slate200 },
  metricItem: { flex: 1, alignItems: 'center' },
  metricVal: { fontSize: RFONTS.base, fontWeight: '800', color: RCOLORS.textPrimary },
  metricLabel: { fontSize: 12, color: RCOLORS.textSecondary, marginTop: 2 },
  metricDivider: { width: 1, height: 24, backgroundColor: P.slate300 },

  shortageBanner: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: P.red50, paddingHorizontal: 10, paddingVertical: 6, borderRadius: RRADIUS.sm, borderWidth: 1, borderColor: P.red300 },
  shortageText: { fontSize: 12, fontWeight: '700', color: RCOLORS.primary, flex: 1 },
  sufficientBanner: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: P.green50, paddingHorizontal: 10, paddingVertical: 6, borderRadius: RRADIUS.sm },
  sufficientText: { fontSize: 12, fontWeight: '600', color: P.green700, flex: 1 },

  actionRow: { flexDirection: 'row', gap: 8 },
  detailBtn: { flex: 1, height: 44, backgroundColor: RCOLORS.action, borderRadius: RRADIUS.md, alignItems: 'center', justifyContent: 'center' },
  detailBtnText: { color: P.white, fontSize: RFONTS.xs, fontWeight: '800' },
  navBtn: { height: 44, paddingHorizontal: 14, backgroundColor: RCOLORS.bgNavy, borderRadius: RRADIUS.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  navBtnText: { color: P.white, fontSize: RFONTS.xs, fontWeight: '700' },

  aiCard: { backgroundColor: P.slate800, borderRadius: RRADIUS.lg, padding: RSPACING.base, gap: 10 },
  aiHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  aiIconBox: { width: 28, height: 28, borderRadius: 14, backgroundColor: RCOLORS.action, alignItems: 'center', justifyContent: 'center' },
  aiLabel: { fontSize: 12, fontWeight: '800', color: P.slate300 },
  aiTitle: { fontSize: RFONTS.base, fontWeight: '700', color: P.white },
  aiDesc: { fontSize: RFONTS.xs, color: P.slate400, lineHeight: 18 },

  errorCard: { backgroundColor: P.red50, padding: 16, borderRadius: RRADIUS.md, alignItems: 'center', gap: 8, borderWidth: 1, borderColor: P.red300 },
  errorText: { color: RCOLORS.primary, fontSize: RFONTS.sm, textAlign: 'center' },
  retryBtn: { backgroundColor: RCOLORS.action, paddingHorizontal: 16, paddingVertical: 8, borderRadius: RRADIUS.sm },
  retryText: { color: P.white, fontSize: RFONTS.xs, fontWeight: '700' },

  emptyCard: { padding: 40, alignItems: 'center', gap: 10, backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.lg },
  emptyTitle: { fontSize: RFONTS.base, fontWeight: '700', color: RCOLORS.textPrimary },
  emptyText: { color: RCOLORS.textSecondary, fontSize: RFONTS.sm, textAlign: 'center', lineHeight: 20 },
});

export default ZoneListScreen;
