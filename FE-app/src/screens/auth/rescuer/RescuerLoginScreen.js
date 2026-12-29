import { Ionicons } from '@expo/vector-icons';
/**
 * src/screens/auth/rescuer/RescuerLoginScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Đăng nhập — Đội cứu hộ (Theme tối).
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  ScrollView, ActivityIndicator,
  StatusBar, Animated, KeyboardAvoidingView, Platform, Alert,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../../../context/AuthContext';
import { useNetworkStatus } from '../../../context/NetworkContext';
import API from '../../../services/api';
import Ico from '../../../components/common/Ico';
import { P } from '../../../constants/palette';

const C = {
  bg: P.night,
  bgCard: P.slate900,
  bgInput: P.slate900,
  primary: P.blue700,
  primaryDark: P.blue800,
  primaryGlow: 'rgba(29,78,216,0.2)',
  link: P.sky400,
  blue: P.blue700,
  teal: P.green700,
  white: P.white,
  textWhite: 'rgba(255,255,255,0.95)',
  textDim: 'rgba(255,255,255,0.55)',
  textHint: 'rgba(255,255,255,0.3)',
  border: 'rgba(255,255,255,0.10)',
  borderFocus: P.sky400,
  error: P.red400,
};

const RescuerLoginScreen = ({ navigation }) => {
  const { signIn } = useAuth();
  const insets = useSafeAreaInsets();
  const { isOffline, justReconnected } = useNetworkStatus();
  // OfflineBanner đã chừa sẵn thanh trạng thái, không chừa thêm lần nữa.
  const statusBarHeight = Platform.OS === 'android' ? (StatusBar.currentHeight || 28) : insets.top;
  const topInset = isOffline || justReconnected ? 0 : statusBarHeight;

  const [loginInput, setLoginInput] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [focusedField, setFocusedField] = useState(null);

  const shakeAnim = useRef(new Animated.Value(0)).current;
  const shake = () => {
    Animated.sequence([
      Animated.timing(shakeAnim, { toValue: 10, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -10, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 8, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: -8, duration: 60, useNativeDriver: true }),
      Animated.timing(shakeAnim, { toValue: 0, duration: 60, useNativeDriver: true }),
    ]).start();
  };

  const handleLogin = async () => {
    setError('');
    if (!loginInput.trim()) {
      setError('Vui lòng nhập Số điện thoại hoặc Mã cứu hộ.');
      shake(); return;
    }
    if (!password) {
      setError('Vui lòng nhập mật khẩu.');
      shake(); return;
    }

    setLoading(true);
    try {
      const result = await API.auth.login({
        login_input: loginInput.trim(),
        password: password,
      });

      if (result && (result.access || result.token)) {
        const token = result.access || result.token;
        const user = result.user;

        if (user.role !== 'RESCUER') {
          setError('Tài khoản này không có quyền truy cập vào cổng Cứu hộ.');
          shake();
          return;
        }
        await signIn('RESCUER', user, token, result.refresh, {
          signingKey: result.ble_signing_key || null,
          verifyKey: result.ble_verify_key || null,
        });
      } else {
        const errorMsg = result.error || "Đăng nhập thất bại. Vui lòng kiểm tra lại.";
        setError(errorMsg);
        shake();
      }
    } catch (e) {
      const errorMsg = e?.message || e?.data?.error || 'Xác thực thất bại. Kiểm tra lại thông tin đội.';
      setError(errorMsg);
      shake();
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={[styles.safe, { paddingTop: topInset }]}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: 40 + insets.bottom }]} keyboardShouldPersistTaps="handled">

          {/* Header */}
          <View style={styles.header}>
            <TouchableOpacity style={styles.backBtn} hitSlop={8} accessibilityRole="button" accessibilityLabel="Quay lại" onPress={() => navigation.goBack()}>
              <Ico name="arrow-left" size={20} color={C.white} />
            </TouchableOpacity>
            <View style={styles.commandBadge}>
              <View style={styles.commandDot} />
              <Text style={styles.commandText}>Cổng đội cứu trợ</Text>
            </View>
          </View>

          {/* Hero */}
          <View style={styles.heroSection}>
            <View style={styles.shieldOuter}>
              <View style={styles.shieldInner}>
                <Ionicons name="shield-checkmark" size={32} color={P.white} />
              </View>
            </View>
            <Text style={styles.systemLabel}>Trung tâm điều phối</Text>
            <Text style={styles.pageTitle}>Đăng nhập Cứu hộ</Text>
          </View>

          {/* Form Card */}
          <Animated.View style={[styles.formCard, { transform: [{ translateX: shakeAnim }] }]}>

            {/* Login Input */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Số điện thoại / mã cứu hộ</Text>
              <View style={[styles.inputWrap, focusedField === 'login' && styles.inputWrapFocus]}>
                <Ionicons name="call-outline" size={18} color={P.slate400} />
                <TextInput
                  style={styles.input}
                  placeholder="Nhập SĐT hoặc Mã định danh"
                  placeholderTextColor={C.textHint}
                  value={loginInput}
                  onChangeText={setLoginInput}
                  autoCapitalize="none"
                  onFocus={() => setFocusedField('login')}
                  onBlur={() => setFocusedField(null)}
                />
              </View>
            </View>

            {/* Password Input */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Mật khẩu</Text>
              <View style={[styles.inputWrap, focusedField === 'pass' && styles.inputWrapFocus]}>
                <Ionicons name="lock-closed-outline" size={18} color={P.slate400} />
                <TextInput
                  style={styles.input}
                  placeholder="••••••••"
                  placeholderTextColor={C.textHint}
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPass}
                  onFocus={() => setFocusedField('pass')}
                  onBlur={() => setFocusedField(null)}
                  onSubmitEditing={handleLogin}
                />
                <TouchableOpacity onPress={() => setShowPass(s => !s)}>
                  <Text style={{ fontSize: 16, color: C.textDim }}><Ico name={showPass ? 'eye-off-outline' : 'eye-outline'} size={16} /></Text>
                </TouchableOpacity>
              </View>
            </View>

            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorIcon}><Ico name="alert-outline" size={13} /></Text>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            <TouchableOpacity
              style={[styles.loginButton, loading && styles.loginButtonLoading]}
              onPress={handleLogin}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading
                ? <ActivityIndicator color={P.white} size="small" />
                : <Text style={styles.loginButtonText}>Đăng nhập hệ thống</Text>
              }
            </TouchableOpacity>

            <TouchableOpacity style={styles.forgotRow} hitSlop={10} onPress={() => navigation.navigate('Password', { mode: 'reset' })}>
              <Text style={styles.forgotText}>Quên mật khẩu?</Text>
            </TouchableOpacity>

          </Animated.View>

          {/* Register Row */}
          <TouchableOpacity
            style={styles.registerRow}
            onPress={() => navigation.navigate('RescuerRegister')}
          >
            <Text style={styles.registerText}>Chưa có tài khoản? </Text>
            <Text style={styles.registerLink}>Đăng ký đội cứu hộ</Text>
          </TouchableOpacity>

        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
};

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: C.bg,
  },
  scroll: { padding: 20, paddingTop: 12, gap: 22 },

  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  backBtn: { width: 40, height: 40, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: C.border },
  commandBadge: { flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: 'rgba(56,189,248,0.12)', paddingHorizontal: 14, paddingVertical: 6, borderRadius: 99, borderWidth: 1, borderColor: 'rgba(56,189,248,0.3)' },
  commandDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: C.link },
  commandText: { fontSize: 12, fontWeight: '800', color: C.link },

  heroSection: { alignItems: 'center', gap: 10, paddingVertical: 8 },
  shieldOuter: { width: 88, height: 88, borderRadius: 24, backgroundColor: 'rgba(229,57,53,0.12)', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: 'rgba(229,57,53,0.3)' },
  shieldInner: { width: 64, height: 64, borderRadius: 16, backgroundColor: P.red700, alignItems: 'center', justifyContent: 'center', shadowColor: P.black, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 3 },
  shieldText: { fontSize: 32 },
  systemLabel: { fontSize: 12, fontWeight: '800', color: C.textDim },
  pageTitle: { fontSize: 28, fontWeight: '900', color: C.white, textAlign: 'center' },

  formCard: { backgroundColor: C.bgCard, borderRadius: 20, padding: 20, gap: 16, borderWidth: 1, borderColor: C.border },

  fieldGroup: { gap: 6 },
  fieldLabel: { fontSize: 12, fontWeight: '800', color: C.textDim },
  inputWrap: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.bgInput, borderRadius: 12, borderWidth: 1.5, borderColor: C.border, paddingHorizontal: 14, gap: 8, height: 52 },
  inputWrapFocus: { borderColor: C.borderFocus },
  inputPfx: { fontSize: 16 },
  input: { flex: 1, fontSize: 15, color: C.textWhite, height: '100%' },

  forgotRow: { alignSelf: 'center' },
  forgotText: { fontSize: 13, color: C.link, fontWeight: '600' },

  errorBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: 'rgba(255,82,82,0.1)', padding: 12, borderRadius: 10, borderWidth: 1, borderColor: 'rgba(255,82,82,0.25)' },
  errorIcon: { fontSize: 13, color: C.error, marginTop: 1 },
  errorText: { flex: 1, fontSize: 12, color: C.error, fontWeight: '600', lineHeight: 18 },

  loginButton: { backgroundColor: C.primary, borderRadius: 14, height: 56, alignItems: 'center', justifyContent: 'center', shadowColor: P.black, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 3 },
  loginButtonLoading: { backgroundColor: C.primaryDark },
  loginButtonText: { color: P.white, fontSize: 14, fontWeight: '900' },

  registerRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  registerText: { fontSize: 14, color: C.textDim },
  registerLink: { fontSize: 14, color: C.link, fontWeight: '700' },
});

export default RescuerLoginScreen;
