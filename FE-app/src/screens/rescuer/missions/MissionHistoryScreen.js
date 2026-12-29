/**
 * src/screens/rescuer/missions/MissionHistoryScreen.js
 * Lịch sử nhiệm vụ của đội: số liệu tóm tắt và danh sách nhiệm vụ, mới nhất ở trên.
 */

import React, { useCallback, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, RefreshControl } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import ScreenSafeArea from '../../../components/common/ScreenSafeArea';
import RescuerHeader from '../../../components/rescuer/common/RescuerHeader';
import { RCOLORS, RFONTS, RSPACING, RRADIUS, RSHADOWS, RLAYOUT } from '../../../constants/rescuer/theme';
import API from '../../../services/api';
import { useAuth } from '../../../context/AuthContext';
import { getMissionStatusText } from '../../../utils/rescuerFormatters';
import { P } from '../../../constants/palette';

const PAGE_SIZE = 10;
const STATUS_COLOR = { COMPLETED: P.green700, CANCELLED: P.slate500, NEEDS_HELP: RCOLORS.primary };

const MissionHistoryScreen = ({ navigation }) => {
  const { userInfo } = useAuth();
  const [missions, setMissions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const fetchHistory = useCallback(async () => {
    try {
      const res = await API.missions.getAll({ rescuer_id: userInfo?.id });
      setMissions(Array.isArray(res) ? res : (res?.results || []));
      setError('');
    } catch (err) {
      setError(err.message || 'Không tải được lịch sử nhiệm vụ.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [userInfo?.id]);

  useFocusEffect(useCallback(() => { fetchHistory(); }, [fetchHistory]));

  const completedCount = missions.filter(m => m.status === 'COMPLETED').length;

  const openMission = (mission) => navigation.navigate('RescuerTabs', {
    screen: 'MissionsTab',
    params: {
      screen: 'ActiveMissionScreen',
      initial: false,
      params: { missionId: mission.id, zoneId: mission.zone, zoneName: mission.zone_name },
    },
  });

  return (
    <ScreenSafeArea style={styles.safe}>
      <RescuerHeader showBack onBack={() => navigation.goBack()} title="Lịch sử nhiệm vụ" showAvatar={false} />
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={(
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { setRefreshing(true); fetchHistory(); }}
            colors={[RCOLORS.action]}
          />
        )}
      >
        {!!error && (
          <TouchableOpacity style={styles.errorCard} onPress={fetchHistory}>
            <Text style={styles.errorText}>{error} Chạm để thử lại.</Text>
          </TouchableOpacity>
        )}

        {loading ? (
          <ActivityIndicator size="large" color={RCOLORS.action} style={{ marginTop: 40 }} />
        ) : missions.length > 0 ? (
          <>
            <View style={styles.statsRow}>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>Đã nhận</Text>
                <Text style={styles.statValue}>{missions.length}</Text>
              </View>
              <View style={styles.statBox}>
                <Text style={styles.statLabel}>Hoàn thành</Text>
                <Text style={[styles.statValue, { color: P.green700 }]}>{completedCount}</Text>
              </View>
            </View>

            {missions.slice(0, visibleCount).map(mission => {
              const color = STATUS_COLOR[mission.status] || RCOLORS.action;
              return (
                <TouchableOpacity key={mission.id} style={styles.card} onPress={() => openMission(mission)} activeOpacity={0.8}>
                  <View style={styles.cardTop}>
                    <Text style={styles.zoneName} numberOfLines={2}>{mission.zone_name || 'SOS đơn lẻ'}</Text>
                    <View style={[styles.statusBadge, { backgroundColor: `${color}1A` }]}>
                      <Text style={[styles.statusText, { color }]}>{getMissionStatusText(mission.status)}</Text>
                    </View>
                  </View>
                  {!!mission.role && <Text style={styles.meta}>Vai trò: {mission.role}</Text>}
                  <Text style={styles.meta}>
                    Nhận ngày {new Date(mission.joined_at).toLocaleDateString('vi-VN')}
                    {mission.completed_at ? ` · Kết thúc ${new Date(mission.completed_at).toLocaleDateString('vi-VN')}` : ''}
                  </Text>
                </TouchableOpacity>
              );
            })}

            {missions.length > visibleCount && (
              <TouchableOpacity style={styles.moreButton} onPress={() => setVisibleCount(n => n + PAGE_SIZE)}>
                <Text style={styles.moreText}>Xem thêm ({missions.length - visibleCount})</Text>
              </TouchableOpacity>
            )}
          </>
        ) : !error && (
          <Text style={styles.empty}>Đội chưa tham gia nhiệm vụ nào.</Text>
        )}
      </ScrollView>
    </ScreenSafeArea>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: RCOLORS.bgApp },
  content: { padding: RLAYOUT.screenPadding, paddingBottom: 32, gap: RSPACING.md },
  errorCard: { padding: 12, borderRadius: RRADIUS.md, backgroundColor: P.red50 },
  errorText: { fontSize: RFONTS.sm, color: P.red700 },
  statsRow: { flexDirection: 'row', gap: RSPACING.md },
  statBox: { flex: 1, backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.md, padding: RSPACING.md, alignItems: 'center', gap: RSPACING.xs, ...RSHADOWS.card },
  statLabel: { fontSize: RFONTS.xs, fontWeight: RFONTS.bold, color: RCOLORS.textSecondary },
  statValue: { fontSize: RFONTS.xl, fontWeight: RFONTS.black, color: RCOLORS.textPrimary },
  card: { backgroundColor: RCOLORS.bgWhite, borderRadius: RRADIUS.lg, padding: RSPACING.base, gap: 6, ...RSHADOWS.card },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  zoneName: { flex: 1, fontSize: RFONTS.md, fontWeight: RFONTS.bold, color: RCOLORS.textPrimary },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: RRADIUS.full },
  statusText: { fontSize: RFONTS.xs, fontWeight: RFONTS.bold },
  meta: { fontSize: RFONTS.sm, color: RCOLORS.textSecondary },
  moreButton: { borderRadius: RRADIUS.md, borderWidth: 1, borderColor: RCOLORS.border, backgroundColor: RCOLORS.bgWhite, paddingVertical: 14, alignItems: 'center' },
  moreText: { color: RCOLORS.action, fontSize: RFONTS.sm, fontWeight: RFONTS.bold },
  empty: { padding: 40, textAlign: 'center', color: RCOLORS.textSecondary },
});

export default MissionHistoryScreen;
