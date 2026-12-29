import { Ionicons } from '@expo/vector-icons';
/**
 * src/components/citizen/common/SentinelHeader.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Header dùng chung cho mọi màn hình của người dân (CitizenStack).
 *
 * Props:
 *   dark           - Dùng theme tối (nền #0D1421, chữ trắng) — mặc định false
 *   showBack       - Hiển thị nút back (tùy chọn)
 *   onBack         - Callback khi nhấn back (tùy chọn)
 *   title          - Tên trang, hiện thay cho logo ở các trang con
 *   right          - Nút phụ bên phải (tùy chọn)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet,
  StatusBar,
} from 'react-native';
import { COLORS, FONTS, SPACING } from '../../../constants/citizen/theme';
import OfflineIndicator from '../../common/OfflineIndicator';
import Ico from '../../common/Ico';
import { P } from '../../../constants/palette';

const SentinelHeader = ({
  dark = false,
  showBack = false,
  onBack,
  title,
  right,
}) => {
  const bgColor = dark ? COLORS.bgDark   : COLORS.bgWhite;
  const textColor= dark ? COLORS.textWhite: COLORS.textPrimary;
  const logoRed  = COLORS.primary;

  return (
    <>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
      <View style={[styles.container, { backgroundColor: bgColor }]}>

        {/* Nút back hoặc khoảng trống */}
        <View style={styles.leftSlot}>
          {showBack && (
            <TouchableOpacity onPress={onBack} style={styles.backBtn} hitSlop={{ top:8,bottom:8,left:8,right:8 }}>
              <Text style={[styles.backArrow, { color: textColor }]}><Ico name="arrow-left" size={18} /></Text>
            </TouchableOpacity>
          )}
        </View>

        {title ? (
          <Text accessibilityRole="header" numberOfLines={1} style={[styles.title, { color: textColor }]}>{title}</Text>
        ) : (
        <View style={styles.logoRow}>
          {/* Shield icon */}
          <View style={styles.shieldContainer}>
            <View style={[styles.shield, { backgroundColor: logoRed }]}>
              <Ionicons name="shield-checkmark" size={18} color={P.white} />
            </View>
          </View>

          {/* Brand name */}
          <View style={styles.brandText}>
            <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.brandName, { color: dark ? COLORS.textWhite : COLORS.primary, letterSpacing: 1 }]}>
              CỨU TRỢ 24/7
            </Text>
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 12, fontWeight: '700', color: dark ? P.slate400 : P.slate500, letterSpacing: 0.5 }}>
              Hỗ trợ khẩn cấp thiên tai
            </Text>
          </View>
        </View>
        )}

        <View style={styles.rightSlot}>
          <OfflineIndicator />
          {right}
        </View>
      </View>
    </>
  );
};

const styles = StyleSheet.create({
  container: {
    minHeight: 56,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.base,
    borderBottomWidth: 0,
  },

  // ── Slots ──────────────────────────────────────
  leftSlot: {
    width: 40,
    alignItems: 'flex-start',
  },
  rightSlot: {
    minWidth: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 10,
  },

  title: {
    flex: 1,
    textAlign: 'center',
    fontSize: FONTS.md,
    fontWeight: FONTS.bold,
  },

  // ── Logo ───────────────────────────────────────
  logoRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  brandText: { flexShrink: 1, alignItems: 'flex-start' },
  shieldContainer: {
    width: 28,
    height: 28,
    borderRadius: 6,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  shield: {
    width: 28,
    height: 28,
    borderRadius: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
  shieldIcon: {
    fontSize: 14,
    color: P.white,
  },
  brandName: {
    fontSize: FONTS.base,
    fontWeight: FONTS.black,
    letterSpacing: 1.5,
  },

  // ── Back button ────────────────────────────────
  backBtn: {
    padding: 4,
  },
  backArrow: {
    fontSize: FONTS.lg,
    fontWeight: FONTS.bold,
  },
});

export default SentinelHeader;
