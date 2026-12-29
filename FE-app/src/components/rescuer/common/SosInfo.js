import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Ico from '../../common/Ico';
import { RCOLORS, RFONTS } from '../../../constants/rescuer/theme';
import { P } from '../../../constants/palette';

/**
 * Phần thông tin của một thẻ SOS, dùng chung cho trang chính, chi tiết khu vực và nhiệm vụ.
 * Chỉ dùng chữ đậm nhạt để phân cấp; màu đỏ dành riêng cho cảnh báo tin giả.
 */
export default function SosInfo({ title, people, meta = [], address, note, noteLines, supplies, warning }) {
  const metaText = meta.filter(Boolean).join(' · ');
  return (
    <View style={styles.wrap}>
      <View style={styles.top}>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.people}>{people || 1} người</Text>
      </View>
      {!!metaText && <Text style={styles.meta}>{metaText}</Text>}
      {!!address && (
        <Text style={styles.body}><Ico name="map-marker-outline" color={P.slate500} /> {address}</Text>
      )}
      {!!note && <Text style={styles.note} numberOfLines={noteLines}>{note}</Text>}
      {!!supplies && <Text style={styles.note}>Cần tiếp tế: {supplies}</Text>}
      {!!warning && <Text style={styles.warning}><Ico name="alert-outline" /> {warning}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  top: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  title: { flex: 1, fontSize: 15, fontWeight: '700', color: RCOLORS.textPrimary },
  people: { fontSize: RFONTS.sm, fontWeight: '600', color: P.slate700, lineHeight: 20 },
  meta: { fontSize: RFONTS.xs, color: P.slate500, lineHeight: 18 },
  body: { fontSize: RFONTS.base, color: P.slate700, lineHeight: 20 },
  note: { fontSize: RFONTS.sm, color: P.slate600, lineHeight: 19 },
  warning: { fontSize: RFONTS.sm, fontWeight: '600', color: P.red700, lineHeight: 19 },
});
