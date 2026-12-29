import { Ionicons } from '@expo/vector-icons';
/**
 * src/components/rescuer/common/RescuerHeader.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Header dùng chung cho RescuerStack.
 * Khác với CitizenStack: có avatar tròn bên phải để mở hồ sơ.
 *
 * Props:
 *   dark       - Nền tối (default: false)
 *   showBack   - Hiện nút back
 *   onBack     - Callback back
 *   title      - Tên trang, hiện cạnh nút back
 *   liveMode   - Hiện badge "LIVE FEED" (default: false)
 *   showAvatar - Hiện avatar rescuer (default: true)
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, StatusBar } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { RCOLORS, RFONTS, RSPACING } from '../../../constants/rescuer/theme';
import OfflineIndicator from '../../common/OfflineIndicator';
import Ico from '../../common/Ico';
import { P } from '../../../constants/palette';

const RescuerHeader = ({
  dark = false,
  showBack = false,
  onBack,
  title,
  liveMode = false,
  showAvatar = true,
}) => {
  const navigation = useNavigation();
  const bg        = dark ? RCOLORS.bgDark   : RCOLORS.bgWhite;
  const textColor = dark ? RCOLORS.textWhite: RCOLORS.textPrimary;

  return (
    <>
      <StatusBar barStyle={dark ? 'light-content' : 'dark-content'} />
      <View style={[styles.container, { backgroundColor: bg }]}>

        {/* Left slot */}
        <View style={styles.leftSlot}>
          {showBack ? (
            <View style={styles.backRow}>
              <TouchableOpacity onPress={onBack} hitSlop={{ top:8,bottom:8,left:8,right:8 }}>
                <Text style={[styles.back, { color: textColor }]}><Ico name="arrow-left" size={18} /></Text>
              </TouchableOpacity>
              {title ? (
                <Text accessibilityRole="header" style={[styles.headerTitle, { color: textColor }]} numberOfLines={1}>
                  {title}
                </Text>
              ) : null}
            </View>
          ) : (
            /* Shield logo */
            <View style={styles.logoRow}>
              <View style={styles.shieldWrap}>
                <View style={[styles.shield, { backgroundColor: RCOLORS.primary }]}>
                  <Ionicons name="shield-checkmark" size={18} color={P.white} />
                </View>
              </View>
              <Text numberOfLines={1} adjustsFontSizeToFit style={[styles.brand, { color: dark ? RCOLORS.textWhite : RCOLORS.primary, letterSpacing: 0.8 }]}>
                CỨU TRỢ 24/7
              </Text>
            </View>
          )}
        </View>

        {/* Center: LIVE badge (when liveMode) */}
        {liveMode && (
          <View style={styles.liveBadge}>
            <View style={styles.liveDot} />
            <Text style={styles.liveText}>Trực tiếp</Text>
          </View>
        )}

        {/* Right slot: báo mất mạng + avatar */}
        <View style={styles.rightSlot}>
          <OfflineIndicator />

          {/* Avatar circle */}
          {showAvatar && (
            <TouchableOpacity 
              style={styles.avatar}
              onPress={() => navigation.navigate('RescuerProfileScreen')}
              activeOpacity={0.7}
            >
              <Text style={styles.avatarText}>R</Text>
            </TouchableOpacity>
          )}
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
    paddingHorizontal: RSPACING.base,
    borderBottomWidth: 0,
  },

  leftSlot: {
    flex: 1,
    alignItems: 'flex-start',
  },
  backRow: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerTitle: {
    fontSize: RFONTS.md,
    fontWeight: RFONTS.bold,
    flexShrink: 1,
  },
  logoRow: {
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  shieldWrap: {
    width: 28, height: 28,
    borderRadius: 6,
    overflow: 'hidden',
  },
  shield: {
    width: 28, height: 28,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shieldTxt: { fontSize: 14 },
  brand: {
    flexShrink: 1,
    fontSize: RFONTS.sm,
    fontWeight: RFONTS.black,
    letterSpacing: 1.5,
  },
  back: {
    fontSize: RFONTS.lg,
    fontWeight: RFONTS.bold,
  },

  // Live badge
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: RCOLORS.primary,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 99,
  },
  liveDot: {
    width: 6, height: 6,
    borderRadius: 3,
    backgroundColor: P.white,
  },
  liveText: {
    color: P.white,
    fontSize: RFONTS.xs,
    fontWeight: RFONTS.black,
    letterSpacing: 0.8,
  },

  rightSlot: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: RSPACING.sm,
  },
  avatar: {
    width: 32, height: 32,
    borderRadius: 16,
    backgroundColor: RCOLORS.bgNavy,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: RCOLORS.textWhite,
    fontSize: RFONTS.sm,
    fontWeight: RFONTS.bold,
  },
});

export default RescuerHeader;
