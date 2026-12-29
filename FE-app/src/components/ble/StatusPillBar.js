/**
 * src/components/ble/StatusPillBar.js
 * Trạng thái máy (vị trí, Bluetooth, đèn): mục ổn gộp vào một dòng chữ, mục lỗi tách thành
 * dòng riêng nổi bật và bấm được để xử lý.
 * tone: 'ok' | 'info' (gộp chung) | 'warn' | 'error' (tách riêng).
 */

import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { P } from '../../constants/palette';

const isProblem = (item) => item.tone === 'error' || item.tone === 'warn';

const StatusPillBar = ({ items = [] }) => {
  const problems = items.filter(isProblem);
  const fine = items.filter((item) => !isProblem(item));
  const allOk = problems.length === 0 && fine.every((item) => item.tone === 'ok');

  return (
    <View style={styles.wrap}>
      {problems.map((item) => {
        const color = item.tone === 'error' ? P.red300 : P.amber400;
        const Wrapper = item.onPress ? TouchableOpacity : View;
        return (
          <Wrapper
            key={item.key}
            style={styles.problemRow}
            onPress={item.onPress}
            activeOpacity={0.75}
            accessibilityRole={item.onPress ? 'button' : undefined}
          >
            <MaterialCommunityIcons name={item.icon} size={22} color={color} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.problemLabel, { color }]}>{item.label}</Text>
              {item.sub ? <Text style={styles.problemSub}>{item.sub}</Text> : null}
            </View>
            {item.onPress && <MaterialCommunityIcons name="chevron-right" size={22} color={P.slate300} />}
          </Wrapper>
        );
      })}

      {fine.length > 0 && (
        <View style={styles.fineRow}>
          {allOk && <MaterialCommunityIcons name="check" size={18} color={P.green400} />}
          <Text style={styles.fineText}>{fine.map((item) => item.label).join(' · ')}</Text>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: { gap: 8 },
  problemRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: P.slate800,
  },
  problemLabel: { fontSize: 15, fontWeight: '700' },
  problemSub: { fontSize: 13, lineHeight: 18, color: P.slate300 },
  fineRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  fineText: { flexShrink: 1, fontSize: 14, lineHeight: 20, color: P.slate300 },
});

export default StatusPillBar;
