/**
 * src/screens/auth/rescuer/RescuerRegisterScreen.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Đăng ký — Đội cứu hộ.
 *
 * Design: TỐI (Navy/Dark + Red) — chuyên nghiệp.
 *
 * Bố cục (multi-step 3 bước):
 *  Bước 1 - THÔNG TIN CÁ NHÂN:
 *    - Họ và tên
 *    - Số điện thoại
 *    - Email
 *  Bước 2 - THÔNG TIN ĐỘI:
 *    - Đội / Nhóm cứu hộ / Tổ chức
 *    - Số hiệu đội
 *    - Tỉnh/Thành phố
 *    - Chuyên môn (Multi-select: Tìm kiếm/Y tế/Hậu cần)
 *  Bước 3 - XÁC THỰC & BẢO MẬT:
 *    - Số chứng chỉ cứu hộ (ID)
 *    - Mật khẩu + Xác nhận
 *    - Điều khoản
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { useState, useRef } from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity, TextInput,
  SafeAreaView, ScrollView, ActivityIndicator,
  StatusBar, Animated, KeyboardAvoidingView, Platform, Alert,
} from 'react-native';
import { useAuth } from '../../../context/AuthContext';
import API from '../../../services/api';
import CustomModal from '../../../components/common/CustomModal';
import Ico from '../../../components/common/Ico';
import { P } from '../../../constants/palette';
import { PROVINCES } from '../../../constants/provinces';

const C = {
  bg:           P.night,
  bgCard:       P.slate900,
  bgInput:      P.slate900,
  primary:      P.blue700,
  primaryDark:  P.blue800,
  primaryGlow:  'rgba(29,78,216,0.2)',
  link:         P.sky400,
  blue:         P.blue700,
  teal:         P.green700,
  white:        P.white,
  textWhite:    'rgba(255,255,255,0.95)',
  textDim:      'rgba(255,255,255,0.55)',
  textHint:     'rgba(255,255,255,0.3)',
  border:       'rgba(255,255,255,0.10)',
  borderFocus:  P.sky400,
  error:        P.red400,
  green:        P.green600,
  greenGlow:    'rgba(67,160,71,0.2)',
};

const SPECIALTY_LABELS = { SEARCH_RESCUE: 'Tìm kiếm & cứu nạn', MEDICAL: 'Y tế & Sơ cứu', LOGISTICS: 'Hậu cần & Tiếp tế' };
const SPECIALTIES = Object.keys(SPECIALTY_LABELS);
const TOTAL_STEPS = 3;

// ── Step Progress Bar ──────────────────────────────────────────────────────────
const StepBar = ({ current }) => (
  <View style={spStyles.container}>
    {[1, 2, 3].map(s => (
      <React.Fragment key={s}>
        <View style={[spStyles.dot, s <= current && spStyles.dotActive, s === current && spStyles.dotCurrent]}>
          {s < current
            ? <Text style={spStyles.check}><Ico name="check" size={13} /></Text>
            : <Text style={[spStyles.num, s === current && { color: C.link }]}>{s}</Text>
          }
        </View>
        {s < 3 && <View style={[spStyles.line, s < current && spStyles.lineActive]} />}
      </React.Fragment>
    ))}
  </View>
);

const spStyles = StyleSheet.create({
  container: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 0 },
  dot: { width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.08)', alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: C.border },
  dotActive: { backgroundColor: 'rgba(56,189,248,0.15)', borderColor: C.primary },
  dotCurrent: { shadowColor: P.black, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 3 },
  num: { color: C.textDim, fontSize: 12, fontWeight: '700' },
  check: { color: C.link, fontSize: 13, fontWeight: '900' },
  line: { flex: 1, height: 2, backgroundColor: C.border, maxWidth: 50 },
  lineActive: { backgroundColor: C.primary },
});

// ── DarkField ─────────────────────────────────────────────────────────────────
const DarkField = ({ label, icon, placeholder, value, onChange, keyboard, secure, suffix, focused, onFocus, onBlur, hint }) => (
  <View style={dfStyles.group}>
    <Text style={dfStyles.label}>{label}</Text>
    <View style={[dfStyles.wrap, focused && dfStyles.wrapFocus]}>
      {icon && <Ico name={icon} size={18} color={C.textDim} />}
      <TextInput
        style={dfStyles.input}
        placeholder={placeholder}
        placeholderTextColor={C.textHint}
        value={value}
        onChangeText={onChange}
        keyboardType={keyboard || 'default'}
        secureTextEntry={secure}
        autoCapitalize="none"
        onFocus={onFocus}
        onBlur={onBlur}
      />
      {suffix}
    </View>
    {hint && <Text style={dfStyles.hint}>{hint}</Text>}
  </View>
);

const dfStyles = StyleSheet.create({
  group: { gap: 6 },
  label: { fontSize: 12, fontWeight: '800', color: C.textDim },
  wrap: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.bgInput, borderRadius: 12, borderWidth: 1.5, borderColor: C.border, paddingHorizontal: 14, gap: 8, height: 52 },
  wrapFocus: { borderColor: C.borderFocus },
  input: { flex: 1, fontSize: 14, color: C.textWhite },
  hint: { fontSize: 12, color: C.textHint },
});

// ── RescuerRegisterScreen ─────────────────────────────────────────────────────
export default function RescuerRegisterScreen({ navigation }) {
  const { signIn } = useAuth();
  const [step, setStep] = useState(1);

  // Step 1 — Personal
  const [name,    setName]    = useState('');
  const [phone,   setPhone]   = useState('');
  const [email,   setEmail]   = useState('');

  // Step 2 — Team
  const [unit,      setUnit]      = useState('');
  const [teamId,    setTeamId]    = useState('');
  const [province,  setProvince]  = useState('');
  const [showProv,  setShowProv]  = useState(false);
  const [specs,     setSpecs]     = useState([]);

  // Step 3 — Security
  const [certId,    setCertId]    = useState('');
  const [password,  setPassword]  = useState('');
  const [confirm,   setConfirm]   = useState('');
  const [showPass,  setShowPass]  = useState(false);
  const [showConf,  setShowConf]  = useState(false);
  const [agreed,    setAgreed]    = useState(false);
  const [rank, setRank] = useState('');

  const [loading,   setLoading]   = useState(false);
  const [error,     setError]     = useState('');
  const [focused,   setFocused]   = useState(null);
  const [modalConfig, setModalConfig] = useState({
    visible: false,
    type: 'info',
    title: '',
    message: '',
    confirmText: 'Đồng ý',
    onConfirm: null,
  });


  const slideAnim = useRef(new Animated.Value(0)).current;
  const shakeAnim = useRef(new Animated.Value(0)).current;

  const shake = () => Animated.sequence([
    Animated.timing(shakeAnim, { toValue: 10, duration: 60, useNativeDriver: true }),
    Animated.timing(shakeAnim, { toValue: -10, duration: 60, useNativeDriver: true }),
    Animated.timing(shakeAnim, { toValue: 0, duration: 60, useNativeDriver: true }),
  ]).start();

  const slideToNextStep = () => {
    Animated.sequence([
      Animated.timing(slideAnim, { toValue: -30, duration: 150, useNativeDriver: true }),
      Animated.timing(slideAnim, { toValue: 0, duration: 200, useNativeDriver: true }),
    ]).start();
  };

  const validateStep = () => {
    setError('');
    if (step === 1) {
      if (!name.trim())  { setError('Vui lòng nhập họ và tên.'); shake(); return false; }
      if (!phone.trim()) { setError('Vui lòng nhập số điện thoại.'); shake(); return false; }
    }
    if (step === 2) {
      if (!unit.trim())     { setError('Vui lòng nhập đội / nhóm cứu hộ.'); shake(); return false; }
      if (!province)        { setError('Vui lòng chọn tỉnh/thành phố.'); shake(); return false; }
      if (specs.length < 1) { setError('Chọn ít nhất 1 chuyên môn.'); shake(); return false; }
    }
    if (step === 3) {
      if (!password)            { setError('Vui lòng nhập mật khẩu.'); shake(); return false; }
      if (password.length < 8)  { setError('Mật khẩu phải có ít nhất 8 ký tự.'); shake(); return false; }
      if (password !== confirm)  { setError('Mật khẩu xác nhận không khớp.'); shake(); return false; }
      if (!agreed)              { setError('Vui lòng đồng ý điều khoản.'); shake(); return false; }
    }
    return true;
  };

  const handleNext = async () => {
    if (!validateStep()) return;
    if (step < TOTAL_STEPS) {
      slideToNextStep();
      setStep(s => s + 1);
      return;
    }
    // Step 3: Submit
    setLoading(true);
    setError('');
    try {
      const registerData = {
        full_name: name.trim(),
        phone: phone.trim(),
        email: email.trim() || undefined,
        unit_name: unit,
        rank: rank,
        specialty: specs[0],
        team_code: teamId.trim(),
        password: password,
        address: province,
      };



      const response = await API.rescuers.create(registerData);


      setModalConfig({
        visible: true,
        type: 'success',
        title: 'Đăng ký thành công',
        message: 'Tài khoản của bạn đã được gửi. Vui lòng chờ quản trị viên phê duyệt trước khi đăng nhập.',
        confirmText: 'Đồng ý',
        onConfirm: () => {
          setModalConfig(prev => ({ ...prev, visible: false }));
          navigation.navigate('RescuerLogin');
        },
      });
    } catch (e) {
      console.error("❌ Lỗi đăng ký cứu hộ:", e);
      const msg = e.data?.error || e.message || 'Đăng ký thất bại. Vui lòng thử lại.';
      setError(msg);
      shake();
    } finally {
      setLoading(false);
    }
  };

  const toggleSpec = (s) => setSpecs([s]);
  const f = (key) => ({ focused: focused === key, onFocus: () => setFocused(key), onBlur: () => setFocused(null) });

  const STEP_LABELS = ['Thông tin cá nhân', 'Thông tin đội', 'Xác thực & bảo mật'];

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" backgroundColor={C.bg} />

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">

          {/* ── Header ─────────────────────────────────────────────────────── */}
          <View style={styles.header}>
            <TouchableOpacity style={styles.backBtn} onPress={() => step > 1 ? setStep(s => s - 1) : navigation.goBack()}>
              <Text style={styles.backIcon}><Ico name="arrow-left" size={18} /></Text>
            </TouchableOpacity>
            <View style={styles.headerCenter}>
              <Text style={styles.headerTitle}>Đăng ký đội cứu hộ</Text>
              <Text style={styles.headerSub}>{STEP_LABELS[step - 1]}</Text>
            </View>
            <View style={styles.stepCounter}>
              <Text style={styles.stepCounterText}>{step}/{TOTAL_STEPS}</Text>
            </View>
          </View>

          {/* ── Step bar ───────────────────────────────────────────────────── */}
          <StepBar current={step} />

          {/* ── Form ───────────────────────────────────────────────────────── */}
          <Animated.View style={[styles.formCard, { transform: [{ translateX: shakeAnim }, { translateY: slideAnim }] }]}>

            {/* BƯỚC 1: Cá nhân */}
            {step === 1 && (
              <>
                <View style={styles.stepHeading}>
                  <Text style={styles.stepHeadingIcon}><Ico name="account-hard-hat" size={32} /></Text>
                  <View>
                    <Text style={styles.stepTitle}>Thông tin cá nhân</Text>
                    <Text style={styles.stepDesc}>Để xác minh danh tính của bạn trong đội</Text>
                  </View>
                </View>
                <DarkField label="Họ và tên đầy đủ" icon="account-outline" placeholder="Nguyễn Văn A" value={name} onChange={setName} {...f('name')} />
                <DarkField label="Số điện thoại" icon="cellphone" placeholder="0901 234 567" value={phone} onChange={setPhone} keyboard="phone-pad" {...f('phone')} />
                <DarkField label="Email (tùy chọn)" icon="email-outline" placeholder="email@rescue.gov.vn" value={email} onChange={setEmail} keyboard="email-address" {...f('email')} />
              </>
            )}

            {/* BƯỚC 2: Đội */}
            {step === 2 && (
              <>
                <View style={styles.stepHeading}>
                  <Text style={styles.stepHeadingIcon}><Ico name="fire-truck" size={32} /></Text>
                  <View>
                    <Text style={styles.stepTitle}>Thông tin đội cứu hộ</Text>
                    <Text style={styles.stepDesc}>Để Ban Chỉ Huy phân công nhiệm vụ phù hợp</Text>
                  </View>
                </View>

                <DarkField label="Đơn vị / tổ chức" icon="office-building-outline" placeholder="PCCC Q1 / UBND TP.HCM / ..." value={unit} onChange={setUnit} {...f('unit')} hint="Tên cơ quan chủ quản của đội bạn" />
                <DarkField label="Số hiệu đội (tùy chọn)" icon="tag-outline" placeholder="TEAM-01" value={teamId} onChange={setTeamId} hint="Thông tin tự khai, không tự cấp quyền vào đội" {...f('tid')} keyboard="default" autoCapitalize="characters" />

                {/* Province picker */}
                <View style={dfStyles.group}>
                  <Text style={dfStyles.label}>Tỉnh / thành phố hoạt động</Text>
                  <TouchableOpacity
                    style={[dfStyles.wrap, focused === 'prov' && dfStyles.wrapFocus]}
                    onPress={() => { setShowProv(s => !s); setFocused('prov'); }}
                  >
                    <Ico name="map-marker-outline" size={18} color={C.textDim} />
                    <Text style={[dfStyles.input, !province && { color: C.textHint }]}>
                      {province || 'Chọn địa bàn hoạt động...'}
                    </Text>
                    <Ico name={showProv ? 'chevron-up' : 'chevron-down'} size={18} color={C.textHint} />
                  </TouchableOpacity>
                  {showProv && (
                    <ScrollView style={styles.dropdown} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                      {PROVINCES.map(p => (
                        <TouchableOpacity key={p} style={[styles.dropItem, province === p && styles.dropItemActive]} onPress={() => { setProvince(p); setShowProv(false); }}>
                          <Text style={[styles.dropText, province === p && styles.dropTextActive]}>{p}</Text>
                        </TouchableOpacity>
                      ))}
                    </ScrollView>
                  )}
                </View>

                {/* Specialty multi-select */}
                <View style={dfStyles.group}>
                  <Text style={dfStyles.label}>Chuyên môn chính (chọn một)</Text>
                  <View style={styles.specGrid}>
                    {SPECIALTIES.map(s => (
                      <TouchableOpacity
                        key={s}
                        style={[styles.specChip, specs.includes(s) && styles.specChipActive]}
                        onPress={() => toggleSpec(s)}
                      >
                        <Text style={[styles.specText, specs.includes(s) && styles.specTextActive]}>{SPECIALTY_LABELS[s]}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              </>
            )}

            {/* BƯỚC 3: Bảo mật */}
            {step === 3 && (
              <>
                <View style={styles.stepHeading}>
                  <Text style={styles.stepHeadingIcon}><Ico name="lock-check-outline" size={32} /></Text>
                  <View>
                    <Text style={styles.stepTitle}>Xác thực & Bảo mật</Text>
                    <Text style={styles.stepDesc}>Mọi thông tin được lưu trữ bảo mật</Text>
                  </View>
                </View>

                <DarkField
                  label="Vai trò trong nhóm "
                  icon="school-outline"
                  placeholder="Nhập cấp bậc trong nhóm ( chỉ áp dụng cho đội trưởng hoặc đội phó) "
                  value={rank}
                  onChange={setRank}
                  hint="Cấp bậc của bạn"
                  {...f('cert')}
                />

                <DarkField
                  label="Mật khẩu"
                  icon="lock-outline"
                  placeholder="Tối thiểu 8 ký tự"
                  value={password}
                  onChange={setPassword}
                  secure={!showPass}
                  suffix={
                    <TouchableOpacity onPress={() => setShowPass(s => !s)}>
                      <Text style={{ color: C.textDim }}><Ico name={showPass ? 'eye-off-outline' : 'eye-outline'} size={18} /></Text>
                    </TouchableOpacity>
                  }
                  {...f('pass')}
                />

                {password.length > 0 && (
                  <View style={styles.strengthRow}>
                    <Text style={styles.strengthLabel}>Độ mạnh: </Text>
                    {[1,2,3,4].map(i => (
                      <View key={i} style={[styles.sBar, { backgroundColor: password.length >= i * 3 ? (password.length >= 10 ? C.green : C.primary) : C.border }]} />
                    ))}
                  </View>
                )}

                <DarkField
                  label="Xác nhận mật khẩu"
                  icon="lock-check-outline"
                  placeholder="Nhập lại mật khẩu"
                  value={confirm}
                  onChange={setConfirm}
                  secure={!showConf}
                  suffix={
                    <TouchableOpacity onPress={() => setShowConf(s => !s)}>
                      <Text style={{ color: C.textDim }}><Ico name={showConf ? 'eye-off-outline' : 'eye-outline'} size={18} /></Text>
                    </TouchableOpacity>
                  }
                  {...f('conf')}
                />

{/* Terms */}
                <TouchableOpacity style={styles.termsRow} onPress={() => setAgreed(a => !a)}>
                  <View style={[styles.checkbox, agreed && styles.checkboxActive]}>
                    {agreed && <Text style={styles.checkmark}><Ico name="check" size={12} /></Text>}
                  </View>
                  <Text style={styles.termsText}>
                    Tôi xác nhận thông tin là chính xác và đồng ý với{' '}
                    <Text style={styles.termsLink}>Quy chế Hoạt động Đội Cứu Nạn</Text>
                  </Text>
                </TouchableOpacity>
              </>
            )}

            {/* Error */}
            {error ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorIcon}><Ico name="alert-outline" size={12} /></Text>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            ) : null}

            {/* CTA */}
            <TouchableOpacity
              style={[styles.nextButton, loading && styles.nextButtonLoading]}
              onPress={handleNext}
              disabled={loading}
              activeOpacity={0.85}
            >
              {loading
                ? <ActivityIndicator color={P.white} size="small" />
                : (
                  <Text style={styles.nextButtonText}>
                    {step < TOTAL_STEPS ? `Tiếp theo (bước ${step + 1}/${TOTAL_STEPS})` : 'Xác nhận đăng ký'}
                  </Text>
                )
              }
            </TouchableOpacity>

          </Animated.View>

          {/* ── Link to Login ─────────────────────────────────────────────── */}
          <TouchableOpacity style={styles.loginRow} onPress={() => navigation.navigate('RescuerLogin')}>
            <Text style={styles.loginText}>Đã có tài khoản? </Text>
            <Text style={styles.loginLink}>Đăng nhập</Text>
          </TouchableOpacity>

        </ScrollView>
      </KeyboardAvoidingView>
      <CustomModal
        visible={modalConfig.visible}
        type={modalConfig.type}
        title={modalConfig.title}
        message={modalConfig.message}
        confirmText={modalConfig.confirmText}
        onConfirm={modalConfig.onConfirm || (() => setModalConfig(prev => ({ ...prev, visible: false })))}
        onCancel={() => setModalConfig(prev => ({ ...prev, visible: false }))}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: C.bg,
    paddingTop: Platform.OS === 'android' ? (StatusBar.currentHeight || 28) : 0,
  },
  scroll: { padding: 20, paddingTop: 12, paddingBottom: 40, gap: 20 },

  // Header
  header: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  backBtn: { width: 40, height: 40, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.07)', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: C.border },
  backIcon: { fontSize: 18, color: C.white, fontWeight: '700' },
  headerCenter: { flex: 1 },
  headerTitle: { fontSize: 12, fontWeight: '800', color: C.textDim },
  headerSub: { fontSize: 14, fontWeight: '700', color: C.textWhite, marginTop: 1 },
  stepCounter: { backgroundColor: 'rgba(56,189,248,0.15)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 99, borderWidth: 1, borderColor: 'rgba(56,189,248,0.3)' },
  stepCounterText: { fontSize: 12, fontWeight: '800', color: C.link },

  // Form
  formCard: { backgroundColor: C.bgCard, borderRadius: 20, padding: 20, gap: 16, borderWidth: 1, borderColor: C.border },
  stepHeading: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingBottom: 4 },
  stepHeadingIcon: { fontSize: 32, color: C.link },
  stepTitle: { fontSize: 17, fontWeight: '800', color: C.textWhite },
  stepDesc: { fontSize: 12, color: C.textDim, marginTop: 2 },

  // Province dropdown
  dropdown: { maxHeight: 260, backgroundColor: P.slate900, borderRadius: 10, overflow: 'hidden', borderWidth: 1, borderColor: C.border, marginTop: 4 },
  dropItem: { padding: 13, borderBottomWidth: 1, borderBottomColor: C.border },
  dropItemActive: { backgroundColor: 'rgba(56,189,248,0.12)' },
  dropText: { fontSize: 14, color: C.textWhite },
  dropTextActive: { color: C.link, fontWeight: '700' },

  // Specialty
  specGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  specChip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1.5, borderColor: C.border, backgroundColor: 'rgba(255,255,255,0.04)' },
  specChipActive: { backgroundColor: 'rgba(56,189,248,0.15)', borderColor: C.primary },
  specText: { fontSize: 12, fontWeight: '600', color: C.textDim },
  specTextActive: { color: C.link },

  // Strength bar
  strengthRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  strengthLabel: { fontSize: 12, color: C.textDim },
  sBar: { flex: 1, height: 4, borderRadius: 2 },

  // Terms
  termsRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  checkbox: { width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: C.border, alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  checkboxActive: { backgroundColor: C.primary, borderColor: C.primary },
  checkmark: { color: P.white, fontSize: 12, fontWeight: '900' },
  termsText: { flex: 1, fontSize: 12, color: C.textDim, lineHeight: 18 },
  termsLink: { color: C.link, fontWeight: '700' },

  // Error
  errorBox: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, backgroundColor: 'rgba(255,82,82,0.1)', padding: 12, borderRadius: 10, borderWidth: 1, borderColor: 'rgba(255,82,82,0.25)' },
  errorIcon: { fontSize: 12, marginTop: 1 },
  errorText: { flex: 1, fontSize: 12, color: C.error, fontWeight: '600', lineHeight: 18 },

  // Button
  nextButton: { backgroundColor: C.primary, borderRadius: 14, height: 56, alignItems: 'center', justifyContent: 'center', shadowColor: P.black, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 6, elevation: 3 },
  nextButtonLoading: { backgroundColor: C.primaryDark },
  nextButtonText: { color: P.white, fontSize: 14, fontWeight: '900' },

  // Login link
  loginRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  loginText: { fontSize: 14, color: C.textDim },
  loginLink: { fontSize: 14, color: C.link, fontWeight: '700' },
});
