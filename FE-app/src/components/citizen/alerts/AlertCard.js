/**
 * src/components/citizen/alerts/AlertCard.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Card hiển thị một cảnh báo trong AlertsScreen (The Guardian Pulse).
 *
 * Props:
 *   severity    - 'critical' | 'warning' | 'info' | 'rescue'
 *   category    - Text loại cảnh báo (vd: "FLASH FLOOD")
 *   title       - Tiêu đề cảnh báo
 *   description - Mô tả ngắn
 *   timeAgo     - Thời gian (vd: "2m ago")
 *   hasRoute    - Có nút "GET ROUTE" không (default: false)
 *   onPress     - Callback khi nhấn card
 *   onRoute     - Callback khi nhấn GET ROUTE
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { COLORS, FONTS, SPACING, RADIUS, SHADOWS } from '../../../constants/citizen/theme';
import CustomModal from '../../common/CustomModal';

import API from '../../../services/api';
import { isEmergencyAlert } from '../../../services/alertPolicy';
import Ico from '../../common/Ico';
import { P } from '../../../constants/palette';

const SEVERITY_CONFIG = {
  emergency: {
    accent: COLORS.primary,
    badgeBg: P.red50,
    badgeText: COLORS.primary,
    label: 'Khẩn cấp',
    icon: 'alarm-light-outline',
  },
  critical: { // mapped from crawler
    accent: COLORS.statusBlue,
    badgeBg: P.blue50,
    badgeText: COLORS.statusBlue,
    label: 'Tin tức',
    icon: 'newspaper-variant-outline',
  },
  warning: {
    accent: COLORS.statusOrange,
    badgeBg: P.amber50,
    badgeText: COLORS.statusOrange,
    label: 'Cảnh báo',
    icon: 'alert-outline',
  },
  high: { // mapped from crawler
    accent: COLORS.statusBlue,
    badgeBg: P.blue50,
    badgeText: COLORS.statusBlue,
    label: 'Tin tức',
    icon: 'newspaper-variant-outline',
  },
  medium: { // mapped from crawler
    accent: COLORS.statusBlue,
    badgeBg: P.blue50,
    badgeText: COLORS.statusBlue,
    label: 'Tin tức',
    icon: 'newspaper-variant-outline',
  },
  low: { // mapped from crawler
    accent: COLORS.statusBlue,
    badgeBg: P.blue50,
    badgeText: COLORS.statusBlue,
    label: 'Tin tức',
    icon: 'newspaper-variant-outline',
  },
  notification: {
    accent: COLORS.statusBlue,
    badgeBg: P.blue50,
    badgeText: COLORS.statusBlue,
    label: 'Thông báo',
    icon: 'bell-outline',
  },
};


const cleanAlertText = (str) => {
  if (!str) return '';
  return String(str)
    .replace(/\bOAN TOÀN\b/gi, 'AN TOÀN')
    .replace(/Zone\s*AI\s*/gi, 'Khu vực ')
    .replace(/\(\d+\s*SOS\)/gi, '')
    .trim();
};

const AlertCard = ({
  alert,
  onPress,
  onRoute,
  onVoteSuccess,
  grouped = false,
  isFirst = false,
  isLast = false,
  style,
}) => {
  const [modalState, setModalState] = useState({ visible: false, type: 'info', title: '', message: '' });
  if (!alert) return null;
  const { id, severity = 'info', category, title, description, source, created_at, hasRoute, verified, zone_name } = alert;

  const isEmergency = isEmergencyAlert(alert);
  const cfg = isEmergency ? SEVERITY_CONFIG.emergency : SEVERITY_CONFIG.notification;
  const isRead = !!alert.is_read;
  const pastelBg = isEmergency ? P.red50 : P.blue50;

  // Format time (simple mockup)
  const timeStr = created_at ? new Date(created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Vừa xong';

  const handleVote = async (verdict) => {
    try {
      const payload = {
        user: 'd9b2d63d-a233-4123-8472-1234567890ab', // Mock UUID for now
        verdict: verdict
      };
      await API.alerts.vote(id, payload);
      setModalState({
        visible: true,
        type: 'success',
        title: 'Thành công',
        message: 'Đã ghi nhận phản hồi của bạn!',
      });
      if (onVoteSuccess) onVoteSuccess();
    } catch (err) {
      setModalState({
        visible: true,
        type: 'error',
        title: 'Không thể gửi phản hồi',
        message: err.message || 'Lỗi khi gửi đánh giá.',
      });
    }
  };

  const cardStyle = [
    styles.card,
    grouped && styles.cardGrouped,
    grouped && isFirst && styles.cardGroupedFirst,
    grouped && isLast && styles.cardGroupedLast,
    grouped && !isFirst && { marginTop: -1 },
    isRead
      ? {
        backgroundColor: COLORS.bgWhite,
        borderColor: P.slate300,
        borderWidth: 1,
      }
      : {
        backgroundColor: pastelBg,
        borderColor: cfg.accent,
        borderWidth: 1.5,
        zIndex: 1,
      },
    !grouped && { borderLeftWidth: 4, borderLeftColor: isRead ? P.slate300 : cfg.accent },
    style,
  ];

  return (
    <>
    <TouchableOpacity
      style={cardStyle}
      onPress={onPress}
      activeOpacity={0.85}
    >
      {/* Header row */}
      <View style={styles.headerRow}>
        <View style={styles.badgeRow}>
          <View style={[styles.badge, { backgroundColor: cfg.badgeBg }]}>
            <Ico name={cfg.icon} size={14} color={cfg.badgeText} />
            <Text style={[styles.badgeLabel, { color: cfg.badgeText }]}>
              {cfg.label}
            </Text>
          </View>
        </View>
        <Text style={styles.timeAgo}>{timeStr}</Text>
      </View>

      {/* Content */}
      <Text style={styles.title}>{cleanAlertText(title)}</Text>
      {zone_name ? (
        <View style={styles.zoneTag}>
          <Text style={styles.zoneText}><Ico name="map-marker-outline" /> Khu vực: {cleanAlertText(zone_name)}</Text>
        </View>
      ) : null}
      {description ? (
        <Text style={styles.description} numberOfLines={2}>
          {description.replace(/<[^>]+>/g, '').trim()}
        </Text>
      ) : null}

      {/* Footer actions */}
      <View style={styles.footerRow}>
        {(hasRoute || verified) && (
          <>
            {hasRoute && (
              <TouchableOpacity
                style={[styles.routeButton, { backgroundColor: cfg.accent }]}
                onPress={onRoute}
              >
                <Text style={styles.routeText}>Chỉ đường</Text>
              </TouchableOpacity>
            )}
            {verified && (
              <View style={styles.verifiedBadge}>
                <Text style={styles.verifiedText}><Ico name="check" /> Đã xác thực</Text>
              </View>
            )}
          </>
        )}

        {/* Voting Buttons */}
        {/* <View style={{ flexDirection: 'row', gap: SPACING.sm, marginLeft: 'auto' }}>
          <TouchableOpacity
            style={[styles.voteButton, { backgroundColor: COLORS.statusGreen }]}
            onPress={() => handleVote('RESCUED')}
          >
            <Text style={styles.voteText}>Đã tới</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.voteButton, { backgroundColor: COLORS.primary }]}
            onPress={() => handleVote('STILL_DANGER')}
          >
            <Text style={styles.voteText}>Còn nguy hiểm</Text>
          </TouchableOpacity>
        </View> */}
      </View>
    </TouchableOpacity>
    <CustomModal
      visible={modalState.visible}
      type={modalState.type}
      title={modalState.title}
      message={modalState.message}
      onConfirm={() => setModalState((p) => ({ ...p, visible: false }))}
      onCancel={() => setModalState((p) => ({ ...p, visible: false }))}
    />
    </>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.bgWhite,
    borderRadius: RADIUS.md,
    padding: SPACING.base,
    ...SHADOWS.card,
    marginBottom: SPACING.md,
  },
  cardGrouped: {
    borderRadius: 0,
    marginBottom: 0,
    shadowOpacity: 0,
    elevation: 0,
  },
  cardGroupedFirst: {
    borderTopLeftRadius: RADIUS.md,
    borderTopRightRadius: RADIUS.md,
  },
  cardGroupedLast: {
    borderBottomLeftRadius: RADIUS.md,
    borderBottomRightRadius: RADIUS.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.full,
    gap: 4,
  },
  badgeIcon: {
    fontSize: 12,
  },
  badgeLabel: {
    fontSize: FONTS.xs,
    fontWeight: FONTS.bold,
  },
  category: {
    fontSize: FONTS.xs,
    color: COLORS.textSecondary,
    fontWeight: FONTS.medium,
  },
  timeAgo: {
    fontSize: FONTS.xs,
    color: COLORS.textHint,
  },
  title: {
    fontSize: FONTS.base,
    fontWeight: FONTS.bold,
    color: COLORS.textPrimary,
    marginBottom: SPACING.xs,
  },
  description: {
    fontSize: FONTS.sm,
    color: COLORS.textSecondary,
    lineHeight: 18,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
  },
  routeButton: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
  },
  routeText: {
    color: COLORS.textWhite,
    fontSize: FONTS.xs,
    fontWeight: FONTS.bold,
  },
  verifiedBadge: {
    backgroundColor: P.green100,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
  },
  verifiedText: {
    fontSize: FONTS.xs,
    color: COLORS.statusGreen,
    fontWeight: FONTS.semiBold,
  },
  voteButton: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
  },
  voteText: {
    color: COLORS.textWhite,
    fontSize: 12,
    fontWeight: FONTS.bold,
  },
  zoneTag: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  zoneText: {
    fontSize: 12,
    color: P.blue700,
    fontWeight: '600',
  },
});

export default AlertCard;
