/**
 * src/components/common/CustomModal.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Custom Alert & Dialog Component đồng bộ với Design System của app (Light & Dark).
 * Thay thế cho Alert.alert() mặc định của React Native.
 *
 * Props:
 *   visible        (boolean)   - Hiển thị modal
 *   type           (string)    - 'info' | 'success' | 'warning' | 'error' | 'confirm' | 'danger'
 *   theme          (string)    - 'light' (mặc định) | 'dark'
 *   title          (string)    - Tiêu đề thông báo
 *   message        (string)    - Nội dung thông báo
 *   badge          (string)    - Nhãn phụ nhỏ phía trên tiêu đề (tuỳ chọn)
 *   bullets        (string[])  - Danh sách gạch đầu dòng ngắn (tuỳ chọn)
 *   confirmText    (string)    - Nhãn nút xác nhận (default: "Đồng ý")
 *   cancelText     (string)    - Nhãn nút hủy (default: "Hủy")
 *   onConfirm      (func)      - Event khi nhấn nút đồng ý/xác nhận
 *   onCancel       (func)      - Event khi nhấn nút hủy / đóng modal
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useEffect, useRef } from 'react';
import {
  Modal,
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  TouchableWithoutFeedback,
  Animated,
} from 'react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';


const TYPE_CONFIG = {
  info: {
    icon: 'information-outline',
    color: '#2563EB',
    darkColor: '#38BDF8',
    lightBg: '#EFF6FF',
    darkBg: 'rgba(56, 189, 248, 0.16)',
    btnBg: '#0F172A',
    darkBtnBg: '#0284C7',
  },
  success: {
    icon: 'check-circle-outline',
    color: '#16A34A',
    darkColor: '#4ADE80',
    lightBg: '#DCFCE7',
    darkBg: 'rgba(34, 197, 94, 0.16)',
    btnBg: '#16A34A',
    darkBtnBg: '#16A34A',
  },
  warning: {
    icon: 'alert-outline',
    color: '#EA580C',
    darkColor: '#FBBF24',
    lightBg: '#FFEDD5',
    darkBg: 'rgba(245, 158, 11, 0.16)',
    btnBg: '#0F172A',
    darkBtnBg: '#D97706',
  },
  error: {
    icon: 'alert-octagon-outline',
    color: '#B7131A',
    darkColor: '#F87171',
    lightBg: '#FEE2E2',
    darkBg: 'rgba(239, 68, 68, 0.18)',
    btnBg: '#B7131A',
    darkBtnBg: '#DC2626',
  },
  danger: {
    icon: 'shield-alert-outline',
    color: '#B7131A',
    darkColor: '#F87171',
    lightBg: '#FEE2E2',
    darkBg: 'rgba(239, 68, 68, 0.18)',
    btnBg: '#B7131A',
    darkBtnBg: '#DC2626',
  },
  confirm: {
    icon: 'help-circle-outline',
    color: '#1D4ED8',
    darkColor: '#38BDF8',
    lightBg: '#EFF6FF',
    darkBg: 'rgba(56, 189, 248, 0.16)',
    btnBg: '#0F172A',
    darkBtnBg: '#0284C7',
  },
};

const CustomModal = ({
  visible = false,
  type = 'info',
  theme = 'light',
  title = '',
  message = '',
  badge = '',
  bullets = [],
  confirmText = 'Đồng ý',
  cancelText = 'Hủy',
  onConfirm,
  onCancel,
  children,
}) => {
  const config = TYPE_CONFIG[type] || TYPE_CONFIG.info;
  const isDark = theme === 'dark';
  const isConfirmMode = type === 'confirm' || type === 'danger';

  const scaleAnim = useRef(new Animated.Value(0.92)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      scaleAnim.setValue(0.92);
      opacityAnim.setValue(0);
      Animated.parallel([
        Animated.spring(scaleAnim, { toValue: 1, useNativeDriver: true, tension: 85, friction: 9 }),
        Animated.timing(opacityAnim, { toValue: 1, duration: 170, useNativeDriver: true }),
      ]).start();
    }
  }, [visible]);

  if (!visible) return null;

  const accentColor = isDark ? config.darkColor : config.color;
  const iconBg = isDark ? config.darkBg : config.lightBg;
  const primaryBtnBg = isDark ? config.darkBtnBg : config.btnBg;

  return (
    <Modal
      transparent
      animationType="none"
      visible={visible}
      onRequestClose={onCancel || onConfirm}
    >
      <TouchableWithoutFeedback onPress={onCancel || onConfirm}>
        <Animated.View
          style={[
            styles.overlay,
            {
              backgroundColor: isDark ? 'rgba(2, 6, 23, 0.78)' : 'rgba(13, 20, 33, 0.62)',
              opacity: opacityAnim,
            },
          ]}
        >
          <TouchableWithoutFeedback>
            <Animated.ScrollView
              contentContainerStyle={styles.cardContent}
              keyboardShouldPersistTaps="handled"
              style={[
                styles.cardContainer,
                {
                  backgroundColor: isDark ? '#111827' : '#FFFFFF',
                  borderColor: isDark ? `${accentColor}45` : '#E2E8F0',
                  transform: [{ scale: scaleAnim }],
                },
              ]}
            >
              {/* Icon Circle Header */}
              <View
                style={[
                  styles.iconContainer,
                  { backgroundColor: iconBg, borderColor: `${accentColor}40` },
                ]}
              >
                <MaterialCommunityIcons name={config.icon} size={30} color={accentColor} />
              </View>

              {!!badge && (
                <View style={[styles.badgePill, { backgroundColor: iconBg }]}>
                  <Text style={[styles.badgeText, { color: accentColor }]}>{badge}</Text>
                </View>
              )}

              {!!title && (
                <Text style={[styles.title, { color: isDark ? '#F8FAFC' : '#0F172A' }]}>
                  {title}
                </Text>
              )}

              {!!message && (
                <Text style={[styles.message, { color: isDark ? '#94A3B8' : '#475569' }]}>
                  {message}
                </Text>
              )}

              {Array.isArray(bullets) && bullets.length > 0 && (
                <View
                  style={[
                    styles.bulletsBox,
                    {
                      backgroundColor: isDark ? '#0B1120' : '#F8FAFC',
                      borderColor: isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0',
                    },
                  ]}
                >
                  {bullets.map((b, i) => (
                    <View key={i} style={styles.bulletRow}>
                      <MaterialCommunityIcons name="circle-small" size={18} color={accentColor} />
                      <Text style={[styles.bulletText, { color: isDark ? '#CBD5E1' : '#334155' }]}>
                        {b}
                      </Text>
                    </View>
                  ))}
                </View>
              )}

              {children}

              {/* Action Buttons */}
              <View style={styles.buttonRow}>
                {isConfirmMode && onCancel && (
                  <TouchableOpacity
                    style={[
                      styles.btn,
                      styles.btnCancel,
                      {
                        backgroundColor: isDark ? '#1E293B' : '#F1F5F9',
                        borderColor: isDark ? 'rgba(255,255,255,0.1)' : '#DDE3ED',
                      },
                    ]}
                    onPress={onCancel}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.btnCancelText, { color: isDark ? '#CBD5E1' : '#475569' }]}>
                      {cancelText}
                    </Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={[
                    styles.btn,
                    styles.btnConfirm,
                    { backgroundColor: primaryBtnBg },
                    isConfirmMode && onCancel ? { flex: 1 } : styles.btnFull,
                  ]}
                  onPress={onConfirm}
                  activeOpacity={0.82}
                >
                  <Text style={styles.btnConfirmText}>{confirmText}</Text>
                </TouchableOpacity>
              </View>
            </Animated.ScrollView>
          </TouchableWithoutFeedback>
        </Animated.View>
      </TouchableWithoutFeedback>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 16,
  },
  cardContainer: {
    width: '100%',
    maxWidth: 370,
    maxHeight: '100%',
    flexGrow: 0,
    borderRadius: 24,
    borderWidth: 1,
    elevation: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 18,
  },
  cardContent: { padding: 22, alignItems: 'center' },
  iconContainer: {
    width: 60,
    height: 60,
    borderRadius: 30,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 14,
  },
  badgePill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 99,
    marginBottom: 8,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
    marginBottom: 8,
  },
  message: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 18,
  },
  bulletsBox: {
    width: '100%',
    borderRadius: 12,
    borderWidth: 1,
    padding: 10,
    gap: 4,
    marginBottom: 18,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 2,
  },
  bulletText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
  },
  btn: {
    height: 46,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  btnCancel: {
    flex: 1,
    borderWidth: 1,
  },
  btnCancelText: {
    fontSize: 14,
    fontWeight: '700',
  },
  btnConfirm: {},
  btnFull: { width: '100%' },
  btnConfirmText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
});

export default CustomModal;
