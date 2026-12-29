import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { P } from '../../constants/palette';

const textColor = P.blue800;

export default function ActionLoading({ label = 'Đang xử lý…' }) {
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      style={styles.row}
    >
      <ActivityIndicator size="small" color={textColor} aria-hidden />
      <Text style={styles.label}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: P.blue50,
  },
  label: { color: textColor, fontSize: 13, fontWeight: '600' },
});
