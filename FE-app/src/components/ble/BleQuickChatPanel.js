/**
 * src/components/ble/BleQuickChatPanel.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Khung nhắn tin nhanh 2 chiều qua BLE Advertising (0xGP):
 * - Phân luồng trái/phải chuẩn chat app (tin của mình bên phải, đối phương bên trái).
 * - Hỗ trợ cả tin nhắn mẫu 1 chạm lẫn nhập chữ tự do (tối đa TEXT_MAX_BYTES, khoảng 10-14 từ).
 * - Hiển thị thanh tiến trình phát sóng BLE khi gửi tin.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  Animated,
  TextInput,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { TEXT_CHUNK_PAYLOAD_BYTES, TEXT_MAX_BYTES, utf8ToBytes } from '../../services/bleProtocol';
import { formatChatTime } from '../../utils/chatTime';
import { P } from '../../constants/palette';

const TX_DURATION_MS = 6000;

const CODE_ICONS = {
  1: 'home-floor-2',
  2: 'door-closed-lock',
  3: 'thermometer-alert',
  4: 'water-off',
  5: 'shield-check',
  6: 'home-roof',
  7: 'waves-arrow-up',
  8: 'medical-bag',
  101: 'ferry',
  102: 'flashlight',
  103: 'compass-outline',
  104: 'lifebuoy',
  105: 'hand-heart',
};

const BleQuickChatPanel = ({
  role = 'CITIZEN',
  presets = [],
  messages = [],
  onSend,
  onSendText,
  disabled = false,
  disabledHint = 'Bật phao để gửi tin nhắn.',
  targetLabel = null,
}) => {
  const [sendingTag, setSendingTag] = useState(null);
  const [txLabel, setTxLabel] = useState('Đang gửi...');
  const [draftText, setDraftText] = useState('');
  const txProgress = useRef(new Animated.Value(0)).current;
  const scrollRef = useRef(null);

  const orderedMessages = [...messages].reverse();
  const draftBytes = utf8ToBytes(draftText.trim()).length;
  const overLimit = draftBytes > TEXT_MAX_BYTES;

  useEffect(() => {
    if (orderedMessages.length > 0 && scrollRef.current) {
      setTimeout(() => {
        scrollRef.current?.scrollToEnd?.({ animated: true });
      }, 80);
    }
  }, [orderedMessages.length]);

  const animRef = useRef(null);

  const beginTx = (tag, label, fallbackDurationMs) => {
    setSendingTag(tag);
    setTxLabel(label);
    txProgress.setValue(0);
    let started = false;
    let finish;
    const finished = new Promise((resolve) => { finish = resolve; });
    const runAnim = (ms) => {
      if (started) return;
      started = true;
      animRef.current?.stop?.();
      animRef.current = Animated.timing(txProgress, {
        toValue: 1,
        duration: ms || fallbackDurationMs,
        useNativeDriver: false,
      });
      animRef.current.start();
    };
    return {
      onStart: (actualMs) => runAnim(actualMs),
      onFinish: () => finish(),
      // Lệnh gửi trả về ngay khi bắt đầu phát, nên phải chờ phát xong mới ẩn thanh tiến trình.
      waitUntilSent: async () => {
        if (!started) return;
        await Promise.race([finished, new Promise((resolve) => setTimeout(resolve, fallbackDurationMs + 3000))]);
      },
      end: () => {
        animRef.current?.stop?.();
        setSendingTag(null);
        txProgress.setValue(0);
      },
    };
  };

  const handlePressPreset = async (code) => {
    if (disabled || sendingTag !== null) return;
    const tx = beginTx(`preset-${code}`, 'Đang gửi, mất khoảng 6 giây...', TX_DURATION_MS);
    try {
      await onSend?.(code, { onStart: tx.onStart, onFinish: tx.onFinish });
      await tx.waitUntilSent();
    } catch {
      // Lỗi đã được màn hình cha xử lý
    } finally {
      tx.end();
    }
  };

  const handleSendFreeText = async () => {
    const trimmed = draftText.trim();
    if (disabled || sendingTag !== null || !trimmed || overLimit || !onSendText) return;
    const chunks = Math.max(1, Math.ceil(draftBytes / TEXT_CHUNK_PAYLOAD_BYTES));
    const rounds = chunks > 1 ? 2 : 1;
    const estMs = chunks * rounds * (chunks > 1 ? 1200 : 2000);
    setDraftText('');
    const tx = beginTx(
      'freetext',
      `Đang gửi, mất khoảng ${Math.ceil(estMs / 1000)} giây...`,
      estMs
    );
    try {
      await onSendText(trimmed, { onStart: tx.onStart, onFinish: tx.onFinish });
      await tx.waitUntilSent();
    } catch {
      // Lỗi đã được màn hình cha xử lý
    } finally {
      tx.end();
    }
  };

  const progressWidth = txProgress.interpolate({
    inputRange: [0, 1],
    outputRange: ['0%', '100%'],
  });

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.title}>Nhắn tin nhanh</Text>
        {targetLabel ? (
          <Text style={styles.targetSub} numberOfLines={1}>
            Đang gửi tới: <Text style={styles.targetHighlight}>{targetLabel}</Text>
          </Text>
        ) : (
          <Text style={styles.targetSub}>Chọn tin mẫu hoặc gõ tin ngắn</Text>
        )}
      </View>

      {/* Khung hội thoại 2 chiều */}
      <View style={styles.threadBox}>
        {orderedMessages.length === 0 ? (
          <View style={styles.emptyState}>
            <Text style={styles.emptyText}>
              Chưa có tin nhắn nào. Chọn mẫu nhanh hoặc nhập tin ngắn bên dưới.
            </Text>
          </View>
        ) : (
          <ScrollView
            ref={scrollRef}
            style={styles.threadScroll}
            contentContainerStyle={styles.threadContent}
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
          >
            {orderedMessages.map((m) => {
              const isMine = typeof m.mine === 'boolean' ? m.mine : m.senderRole === role;
              const broadcastTag = m.sosId == null ? ' · Chung' : '';
              const senderLabel = isMine
                ? `Bạn${broadcastTag}`
                : m.senderRole === 'RESCUER'
                ? `Đội cứu hộ${broadcastTag}`
                : `Người dân${m.sosId ? ` #${String(m.sosId).slice(-4)}` : ''}`;

              return (
                <View
                  key={m.id}
                  style={[
                    styles.bubbleRow,
                    isMine ? styles.bubbleRowRight : styles.bubbleRowLeft,
                  ]}
                >
                  <View
                    style={[
                      styles.bubble,
                      isMine ? styles.bubbleMine : styles.bubbleOther,
                    ]}
                  >
                    <View style={styles.bubbleMeta}>
                      <Text style={[styles.senderName, isMine && styles.senderNameMine]}>
                        {senderLabel}
                      </Text>
                      <Text style={[styles.timeText, isMine && styles.timeTextMine]}>
                        {formatChatTime(m)}
                      </Text>
                    </View>
                    <Text style={styles.msgText}>{m.text}</Text>
                  </View>
                </View>
              );
            })}
          </ScrollView>
        )}
      </View>

      {/* Thanh trạng thái đang phát tin */}
      {sendingTag !== null && (
        <View style={styles.txBanner}>
          <View style={styles.txRow}>
            <MaterialCommunityIcons name="broadcast" size={18} color={P.sky300} />
            <Text style={styles.txText}>{txLabel}</Text>
          </View>
          <View style={styles.txTrack}>
            <Animated.View style={[styles.txFill, { width: progressWidth }]} />
          </View>
        </View>
      )}

      {/* Ô nhập tin nhắn tự do có giới hạn độ dài */}
      {onSendText && (
        <View style={styles.inputSection}>
          <View style={[styles.inputRow, disabled && styles.inputRowDisabled, overLimit && styles.inputRowError]}>
            <TextInput
              style={styles.textInput}
              value={draftText}
              onChangeText={setDraftText}
              placeholder={disabled ? 'Bật phao để nhắn tin' : 'Nhắn ngắn, khoảng 10 từ'}
              placeholderTextColor={P.slate400}
              editable={!disabled && sendingTag === null}
              maxLength={64}
              returnKeyType="send"
              onSubmitEditing={handleSendFreeText}
            />
            <View style={styles.inputActions}>
              {draftBytes >= TEXT_MAX_BYTES * 0.75 && (
                <Text style={[styles.byteCounter, { color: overLimit ? P.red400 : P.amber400 }]}>
                  {overLimit ? 'Quá dài' : 'Sắp hết chỗ'}
                </Text>
              )}
              <TouchableOpacity
                style={[
                  styles.sendBtn,
                  (disabled || sendingTag !== null || !draftText.trim() || overLimit) && styles.sendBtnDisabled,
                ]}
                onPress={handleSendFreeText}
                disabled={disabled || sendingTag !== null || !draftText.trim() || overLimit}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Gửi tin nhắn"
              >
                <MaterialCommunityIcons name="send" size={20} color={P.white} />
              </TouchableOpacity>
            </View>
          </View>
          {overLimit && (
            <Text style={styles.limitWarning}>
              Tin quá dài nên chưa gửi được. Hãy viết ngắn lại hoặc gõ không dấu.
            </Text>
          )}
        </View>
      )}

      {/* Danh sách tin nhắn mẫu 1-chạm */}
      <View style={styles.presetsSection}>
        <Text style={styles.presetsLabel}>
          {disabled ? disabledHint : 'Hoặc chạm để gửi nhanh:'}
        </Text>
        <View style={styles.presetsGrid}>
          {presets.map((p) => {
            const isSendingThis = sendingTag === `preset-${p.code}`;
            const iconName = CODE_ICONS[p.code] || 'message-text-outline';
            return (
              <TouchableOpacity
                key={p.code}
                style={[
                  styles.presetBtn,
                  disabled && styles.presetBtnDisabled,
                  isSendingThis && styles.presetBtnActive,
                ]}
                onPress={() => handlePressPreset(p.code)}
                disabled={disabled || sendingTag !== null}
                activeOpacity={0.8}
              >
                <MaterialCommunityIcons
                  name={iconName}
                  size={18}
                  color={isSendingThis ? P.white : P.sky300}
                />
                <Text style={styles.presetText}>{p.text}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: { backgroundColor: P.slate800, borderRadius: 14, padding: 14, gap: 12 },
  header: { gap: 2 },
  title: { fontSize: 16, fontWeight: '700', color: P.white },
  targetSub: { fontSize: 14, color: P.slate300 },
  targetHighlight: { color: P.white, fontWeight: '700' },

  threadBox: {
    backgroundColor: P.slate900,
    borderRadius: 12,
    minHeight: 100,
    maxHeight: 260,
    overflow: 'hidden',
  },
  emptyState: { flexGrow: 1, padding: 20, alignItems: 'center', justifyContent: 'center' },
  emptyText: { fontSize: 14, color: P.slate300, textAlign: 'center', lineHeight: 20 },
  threadScroll: { maxHeight: 260 },
  threadContent: {
    padding: 10,
    gap: 8,
  },
  bubbleRow: {
    flexDirection: 'row',
    width: '100%',
  },
  bubbleRowRight: {
    justifyContent: 'flex-end',
  },
  bubbleRowLeft: {
    justifyContent: 'flex-start',
  },
  bubble: { maxWidth: '84%', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 14, gap: 3 },
  bubbleMine: {
    backgroundColor: P.blue700,
    borderBottomRightRadius: 4,
  },
  bubbleOther: { backgroundColor: P.slate700, borderBottomLeftRadius: 4 },
  bubbleMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  senderName: { fontSize: 13, fontWeight: '700', color: P.slate200 },
  senderNameMine: {
    color: P.blue200,
  },
  timeText: { fontSize: 13, color: P.slate300 },
  timeTextMine: { color: P.blue200 },
  msgText: { fontSize: 15, color: P.white, lineHeight: 21 },

  txBanner: { gap: 6 },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  txText: { flexShrink: 1, fontSize: 14, color: P.slate200, fontWeight: '600' },
  txTrack: {
    height: 4,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 2,
    overflow: 'hidden',
  },
  txFill: {
    height: '100%',
    backgroundColor: P.sky400,
  },

  inputSection: {
    gap: 4,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: P.slate900,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: P.slate500,
    paddingLeft: 12,
    paddingRight: 4,
    paddingVertical: 4,
    gap: 8,
  },
  inputRowDisabled: {
    opacity: 0.5,
  },
  inputRowError: { borderColor: P.red400 },
  textInput: { flex: 1, minWidth: 0, fontSize: 16, color: P.white, paddingVertical: 6 },
  inputActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  byteCounter: { fontSize: 13, fontWeight: '700' },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 10,
    backgroundColor: P.blue700,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    backgroundColor: P.slate700,
    opacity: 0.6,
  },
  limitWarning: { fontSize: 14, lineHeight: 20, color: P.red300 },

  presetsSection: {
    gap: 8,
  },
  presetsLabel: { fontSize: 14, color: P.slate300 },
  presetsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetBtn: {
    minHeight: 44,
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: P.slate700,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
  },
  presetBtnDisabled: {
    opacity: 0.45,
  },
  presetBtnActive: { backgroundColor: P.blue700 },
  presetText: { flexShrink: 1, fontSize: 14, color: P.white, fontWeight: '600' },
});

export default BleQuickChatPanel;
