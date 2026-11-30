/**
 * src/components/ble/BleQuickChatPanel.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Khung nhắn tin nhanh 2 chiều qua BLE Advertising (0xGP):
 * - Phân luồng trái/phải chuẩn chat app (tin của mình bên phải, đối phương bên trái).
 * - Hỗ trợ cả tin nhắn mẫu 1-chạm (20B) lẫn nhập chữ tự do giới hạn 48 bytes UTF-8 (~10-14 từ).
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

const TX_DURATION_MS = 6000;

const CODE_ICONS = {
  1: 'home-floor-2',
  2: 'door-closed-lock',
  3: 'thermometer-alert',
  4: 'water-off',
  5: 'shield-check',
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
  disabledHint = 'Kích hoạt phao cứu sinh để gửi tin nhắn.',
  targetLabel = null,
}) => {
  const [sendingTag, setSendingTag] = useState(null);
  const [txLabel, setTxLabel] = useState('Đang phát sóng tin nhắn qua BLE...');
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
      onFinish: () => {},
      ensureStarted: () => runAnim(fallbackDurationMs),
      end: () => {
        animRef.current?.stop?.();
        setSendingTag(null);
        txProgress.setValue(0);
      },
    };
  };

  const handlePressPreset = async (code) => {
    if (disabled || sendingTag !== null) return;
    const tx = beginTx(`preset-${code}`, 'Đang phát tin nhắn mẫu qua BLE (6 giây)...', TX_DURATION_MS);
    try {
      await onSend?.(code, { onStart: tx.onStart, onFinish: tx.onFinish });
      tx.ensureStarted();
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
      `Đang phát ${chunks} gói chữ tự do qua BLE (~${Math.ceil(estMs / 1000)}s)...`,
      estMs
    );
    try {
      await onSendText(trimmed, { onStart: tx.onStart, onFinish: tx.onFinish });
      tx.ensureStarted();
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
        <View style={styles.headerLeft}>
          <View style={styles.headerIconBox}>
            <MaterialCommunityIcons
              name={role === 'RESCUER' ? 'radio-handheld' : 'message-flash-outline'}
              size={18}
              color="#38BDF8"
            />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.title}>NHẮN TIN NHANH BLE</Text>
            {targetLabel ? (
              <Text style={styles.targetSub} numberOfLines={1}>
                Đang gửi tới: <Text style={styles.targetHighlight}>{targetLabel}</Text>
              </Text>
            ) : (
              <Text style={styles.targetSub}>Tin mẫu 1-chạm hoặc chữ ngắn tối đa {TEXT_MAX_BYTES} bytes</Text>
            )}
          </View>
        </View>
        <View style={styles.countPill}>
          <Text style={styles.countText}>{orderedMessages.length} tin</Text>
        </View>
      </View>

      {/* Khung hội thoại 2 chiều */}
      <View style={styles.threadBox}>
        {orderedMessages.length === 0 ? (
          <View style={styles.emptyState}>
            <MaterialCommunityIcons name="chat-sleep-outline" size={28} color="#475569" />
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
                        {m.sentAt}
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
            <MaterialCommunityIcons name="broadcast" size={14} color="#38BDF8" />
            <Text style={styles.txText}>{txLabel}</Text>
          </View>
          <View style={styles.txTrack}>
            <Animated.View style={[styles.txFill, { width: progressWidth }]} />
          </View>
        </View>
      )}

      {/* Ô nhập tin nhắn tự do giới hạn 48 bytes */}
      {onSendText && (
        <View style={styles.inputSection}>
          <View style={[styles.inputRow, disabled && styles.inputRowDisabled, overLimit && styles.inputRowError]}>
            <TextInput
              style={styles.textInput}
              value={draftText}
              onChangeText={setDraftText}
              placeholder={disabled ? 'Kích hoạt phao để nhập tin...' : 'Nhắn ngắn (VD: Nha ngap tang 1, co tre nho)'}
              placeholderTextColor="#64748B"
              editable={!disabled && sendingTag === null}
              maxLength={64}
              returnKeyType="send"
              onSubmitEditing={handleSendFreeText}
            />
            <View style={styles.inputActions}>
              <Text
                style={[
                  styles.byteCounter,
                  draftBytes >= 38 && !overLimit && { color: '#FBBF24' },
                  overLimit && { color: '#F87171' },
                ]}
              >
                {draftBytes}/{TEXT_MAX_BYTES}B
              </Text>
              <TouchableOpacity
                style={[
                  styles.sendBtn,
                  (disabled || sendingTag !== null || !draftText.trim() || overLimit) && styles.sendBtnDisabled,
                ]}
                onPress={handleSendFreeText}
                disabled={disabled || sendingTag !== null || !draftText.trim() || overLimit}
                activeOpacity={0.8}
              >
                <MaterialCommunityIcons name="send" size={16} color="#FFF" />
              </TouchableOpacity>
            </View>
          </View>
          {overLimit && (
            <Text style={styles.limitWarning}>
              Tin nhắn vượt quá {TEXT_MAX_BYTES} bytes UTF-8. Hãy rút gọn hoặc bỏ dấu để gửi nhanh hơn.
            </Text>
          )}
        </View>
      )}

      {/* Danh sách tin nhắn mẫu 1-chạm */}
      <View style={styles.presetsSection}>
        <Text style={styles.presetsLabel}>
          {disabled ? disabledHint : 'HOẶC CHẠM GỬI NHANH 1-CHẠM:'}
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
                  size={15}
                  color={isSendingThis ? '#FFF' : '#38BDF8'}
                />
                <Text
                  style={[
                    styles.presetText,
                    isSendingThis && styles.presetTextActive,
                  ]}
                >
                  {p.text}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    backgroundColor: '#111827',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.2)',
    gap: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(56, 189, 248, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
  },
  title: {
    fontSize: 12,
    fontWeight: '900',
    color: '#F8FAFC',
    letterSpacing: 0.6,
  },
  targetSub: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 1,
  },
  targetHighlight: {
    color: '#38BDF8',
    fontWeight: '700',
  },
  countPill: {
    backgroundColor: 'rgba(255,255,255,0.07)',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 99,
  },
  countText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#94A3B8',
  },

  threadBox: {
    backgroundColor: '#0B1120',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
    minHeight: 120,
    maxHeight: 220,
    overflow: 'hidden',
  },
  emptyState: {
    paddingVertical: 24,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  emptyText: {
    fontSize: 12,
    color: '#64748B',
    textAlign: 'center',
    lineHeight: 17,
  },
  threadScroll: {
    maxHeight: 220,
  },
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
  bubble: {
    maxWidth: '84%',
    paddingVertical: 8,
    paddingHorizontal: 11,
    borderRadius: 14,
    gap: 3,
  },
  bubbleMine: {
    backgroundColor: '#0369A1',
    borderBottomRightRadius: 4,
  },
  bubbleOther: {
    backgroundColor: '#1E293B',
    borderBottomLeftRadius: 4,
    borderWidth: 1,
    borderColor: 'rgba(34, 197, 94, 0.35)',
  },
  bubbleMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  senderName: {
    fontSize: 10,
    fontWeight: '800',
    color: '#4ADE80',
  },
  senderNameMine: {
    color: '#BAE6FD',
  },
  timeText: {
    fontSize: 9,
    color: '#94A3B8',
  },
  timeTextMine: {
    color: '#E0F2FE',
    opacity: 0.8,
  },
  msgText: {
    fontSize: 13,
    color: '#FFFFFF',
    lineHeight: 18,
    fontWeight: '500',
  },

  txBanner: {
    backgroundColor: 'rgba(2, 132, 199, 0.14)',
    borderRadius: 10,
    padding: 8,
    gap: 6,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  txText: {
    fontSize: 11,
    color: '#BAE6FD',
    fontWeight: '700',
  },
  txTrack: {
    height: 4,
    backgroundColor: 'rgba(255,255,255,0.12)',
    borderRadius: 2,
    overflow: 'hidden',
  },
  txFill: {
    height: '100%',
    backgroundColor: '#38BDF8',
  },

  inputSection: {
    gap: 4,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#0B1120',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
    paddingLeft: 12,
    paddingRight: 6,
    paddingVertical: 5,
    gap: 8,
  },
  inputRowDisabled: {
    opacity: 0.5,
  },
  inputRowError: {
    borderColor: '#EF4444',
  },
  textInput: {
    flex: 1,
    fontSize: 13,
    color: '#F8FAFC',
    paddingVertical: 6,
  },
  inputActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  byteCounter: {
    fontSize: 10,
    fontWeight: '800',
    color: '#64748B',
  },
  sendBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#0284C7',
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    backgroundColor: '#334155',
    opacity: 0.6,
  },
  limitWarning: {
    fontSize: 11,
    color: '#FCA5A5',
    paddingHorizontal: 4,
  },

  presetsSection: {
    gap: 8,
  },
  presetsLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: '#94A3B8',
    letterSpacing: 0.6,
  },
  presetsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  presetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(30, 41, 59, 0.9)',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
    paddingVertical: 8,
    paddingHorizontal: 11,
    borderRadius: 12,
  },
  presetBtnDisabled: {
    opacity: 0.45,
  },
  presetBtnActive: {
    backgroundColor: '#0284C7',
    borderColor: '#7DD3FC',
  },
  presetText: {
    fontSize: 12,
    color: '#E2E8F0',
    fontWeight: '600',
  },
  presetTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
});

export default BleQuickChatPanel;
