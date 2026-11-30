/**
 * src/components/ble/StatusPillBar.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Thanh trạng thái gọn cho GPS, Kênh truyền BLE/Mô phỏng và các cảm biến phụ.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';

const TONE_COLORS = {
  ok: { bg: 'rgba(34, 197, 94, 0.14)', border: 'rgba(34, 197, 94, 0.4)', text: '#4ADE80', dot: '#22C55E' },
  warn: { bg: 'rgba(245, 158, 11, 0.14)', border: 'rgba(245, 158, 11, 0.4)', text: '#FBBF24', dot: '#F59E0B' },
  error: { bg: 'rgba(239, 68, 68, 0.14)', border: 'rgba(239, 68, 68, 0.4)', text: '#FCA5A5', dot: '#EF4444' },
  info: { bg: 'rgba(56, 189, 248, 0.14)', border: 'rgba(56, 189, 248, 0.4)', text: '#7DD3FC', dot: '#38BDF8' },
};

const StatusPillBar = ({ items = [] }) => {
  return (
    <View style={styles.row}>
      {items.map((item, idx) => {
        const palette = TONE_COLORS[item.tone || 'info'] || TONE_COLORS.info;
        const Wrapper = item.onPress ? TouchableOpacity : View;
        return (
          <Wrapper
            key={item.key || idx}
            style={[
              styles.pill,
              { backgroundColor: palette.bg, borderColor: palette.border },
            ]}
            onPress={item.onPress}
            activeOpacity={0.75}
          >
            <MaterialCommunityIcons name={item.icon || 'circle'} size={14} color={palette.text} />
            <View style={{ flexShrink: 1 }}>
              <Text style={[styles.label, { color: palette.text }]} numberOfLines={1}>
                {item.label}
              </Text>
              {item.sub ? (
                <Text style={styles.sub} numberOfLines={1}>
                  {item.sub}
                </Text>
              ) : null}
            </View>
          </Wrapper>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  pill: {
    flexGrow: 1,
    flexBasis: '30%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  label: {
    fontSize: 11,
    fontWeight: '800',
  },
  sub: {
    fontSize: 10,
    color: '#94A3B8',
    marginTop: 1,
  },
});

export default StatusPillBar;
