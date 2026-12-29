import React, { useRef, useState } from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native';
import API from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import { P } from '../../constants/palette';

export default function PasswordScreen({ route, navigation }) {
  const reset = route.params?.mode === 'reset';
  const { userInfo, updateUserInfo, signOut } = useAuth();
  const [email, setEmail] = useState(reset ? '' : userInfo?.email || '');
  const [code, setCode] = useState('');
  const [current, setCurrent] = useState('');
  const currentPasswordInput = useRef(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [sentAt, setSentAt] = useState(0);
  const run = async task => {
    if (busy) return;
    setBusy(true); setError(''); setMessage('');
    try { await task(); } catch (e) { setError(e?.message || 'Không thể xử lý. Vui lòng thử lại.'); }
    finally { setBusy(false); }
  };
  const requestCode = () => run(async () => {
    if (Date.now() - sentAt < 60000) throw new Error('Vui lòng chờ 60 giây trước khi gửi lại mã.');
    const result = await API.auth.requestReset({ email: email.trim() });
    setSentAt(Date.now()); setMessage(result.message);
  });
  const saveEmail = () => {
    if (!current) {
      setMessage('');
      setError('Nhập mật khẩu hiện tại để đổi email.');
      currentPasswordInput.current?.focus();
      return;
    }
    return run(async () => {
      const result = await API.auth.updateAccount(userInfo.id, { email: email.trim(), current_password: current });
      await updateUserInfo(result); setMessage('Đã lưu email khôi phục.'); setCurrent('');
    });
  };
  const savePassword = () => run(async () => {
    if (!reset && !current) throw new Error('Nhập mật khẩu hiện tại để đổi mật khẩu.');
    if (password.length < 8) throw new Error('Mật khẩu mới phải có ít nhất 8 ký tự.');
    if (password !== confirm) throw new Error('Mật khẩu xác nhận không khớp.');
    const result = reset
      ? await API.auth.confirmReset({ code: code.trim(), new_password: password })
      : await API.auth.changePassword({ current_password: current, new_password: password });
    setPassword(''); setConfirm(''); setCurrent(''); setCode(''); setMessage(result.message); setDone(true);
  });
  const field = (label, value, change, secure = false, keyboardType = 'default', inputRef) => <React.Fragment key={label}>
    <Text style={styles.label}>{label}</Text><TextInput ref={inputRef} accessibilityLabel={label} style={styles.input} value={value} onChangeText={change} secureTextEntry={secure} autoCapitalize="none" autoCorrect={false} keyboardType={keyboardType} editable={!busy} />
  </React.Fragment>;
  const button = (label, onPress, disabled = false) => (
    <TouchableOpacity disabled={busy || disabled} style={[styles.button, (busy || disabled) && styles.buttonDisabled]} onPress={onPress}>
      <Text style={styles.buttonText}>{busy ? 'Đang xử lý…' : label}</Text>
    </TouchableOpacity>
  );
  return <ScrollView contentContainerStyle={styles.content} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
    <Text style={styles.title}>{reset ? 'Khôi phục mật khẩu' : 'Email & mật khẩu'}</Text>
    <Text>{reset ? 'Nhập email đã lưu trong hồ sơ. Nếu chưa có email, bạn cần liên hệ quản trị viên để xác minh và bổ sung email trước.' : 'Email dùng để nhận mã khôi phục. Đổi email cần mật khẩu hiện tại. Đổi mật khẩu sẽ kết thúc phiên đăng nhập trên các thiết bị.'}</Text>
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {!!message && <Text accessibilityRole="alert" style={styles.message}>{message}</Text>}
    {done ? button('Về đăng nhập', async () => { if (reset) navigation.goBack(); else await signOut(); }) : <>
      {field('Email', email, setEmail, false, 'email-address')}
      {button(reset ? 'Gửi mã khôi phục' : 'Đổi email', reset ? requestCode : saveEmail)}
      {!reset && field('Mật khẩu hiện tại', current, setCurrent, true, 'default', currentPasswordInput)}
      {reset && field('Mã khôi phục từ email (dán toàn bộ mã)', code, setCode)}
      {field('Mật khẩu mới (ít nhất 8 ký tự)', password, setPassword, true)}
      {field('Nhập lại mật khẩu mới', confirm, setConfirm, true)}
      {button(reset ? 'Đặt lại mật khẩu' : 'Đổi mật khẩu', savePassword, !reset && !current)}
    </>}
  </ScrollView>;
}
const styles = StyleSheet.create({
  content: { padding: 24, gap: 14, backgroundColor: P.slate50, flexGrow: 1 },
  title: { fontSize: 24, fontWeight: '700', color: P.slate900 },
  label: { fontWeight: '600', marginTop: 6 },
  input: { borderWidth: 1, borderColor: P.slate300, borderRadius: 8, padding: 12, backgroundColor: P.white, color: P.slate900 },
  button: { backgroundColor: P.red700, padding: 14, borderRadius: 8 },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: P.white, textAlign: 'center', fontWeight: '700' },
  error: { color: P.red700 }, message: { color: P.green700 },
});
