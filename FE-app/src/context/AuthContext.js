import React, { createContext, useContext, useState, useMemo, useCallback, useEffect } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { AppState, Platform } from 'react-native';
import API from '../services/api';
import { apiClient, BASE_URL, setAuthSession, setAuthFailureHandler } from '../services/apiClient';
import { unregisterPushDevice, cancelPushRegistration } from '../services/pushSession';
import { setAlertLocation } from '../services/alertPolicy';
import { setBleAuthContext } from '../services/bleGridService';
import {
  buildOfflineSessionMeta,
  evaluateOfflineSession,
  canAccessRescuerRadar,
} from '../services/offlineSession';

const AuthContext = createContext(null);

const SECURE_KEYS = {
  REFRESH: 'gp_refresh_token_v1',
  OFFLINE_META: 'gp_offline_meta_v1',
  BLE_KEYS: 'gp_ble_keys_v1',
};

const ALL_ASYNC_KEYS = ['userToken', 'refreshToken', 'userData', 'userRole', 'guardian_sos_records_v1', SECURE_KEYS.OFFLINE_META, SECURE_KEYS.BLE_KEYS];

async function setSecureItem(key, value) {
  if (Platform.OS !== 'web') {
    try {
      if (value == null) await SecureStore.deleteItemAsync(key);
      else await SecureStore.setItemAsync(key, String(value));
      return;
    } catch {}
  }
  if (value == null) await AsyncStorage.removeItem(key).catch(() => {});
  else await AsyncStorage.setItem(key, String(value)).catch(() => {});
}

async function getSecureItem(key) {
  if (Platform.OS !== 'web') {
    try {
      const val = await SecureStore.getItemAsync(key);
      if (val != null) return val;
    } catch {}
  }
  try {
    return await AsyncStorage.getItem(key);
  } catch {
    return null;
  }
}

async function clearAllAuthStorage() {
  await Promise.all([
    AsyncStorage.multiRemove(ALL_ASYNC_KEYS).catch(() => {}),
    setSecureItem(SECURE_KEYS.REFRESH, null),
    setSecureItem(SECURE_KEYS.OFFLINE_META, null),
    setSecureItem(SECURE_KEYS.BLE_KEYS, null),
  ]);
}

export const AuthProvider = ({ children }) => {
  const [userRole, setUserRole] = useState(null); // null | 'CITIZEN' | 'RESCUER'
  const [userInfo, setUserInfo] = useState(null);
  const [userToken, setUserToken] = useState(null);
  const [offlineMeta, setOfflineMeta] = useState(null);
  const [bleKeys, setBleKeys] = useState({ signingKey: null, verifyKey: null });
  const [isOfflineSession, setIsOfflineSession] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  const applyBleContext = useCallback((role, info, meta, keys, offline) => {
    const accountStatus = info?.account_status || meta?.accountStatus || null;
    const rescuerStatus = info?.rescuer_profile?.status || meta?.rescuerStatus || null;
    setBleAuthContext({
      role,
      accountStatus,
      rescuerStatus,
      isOfflineSession: offline,
      refreshExp: meta?.refreshExp || null,
      signingKey: keys?.signingKey || null,
      verifyKey: keys?.verifyKey || null,
      userId: info?.id || null,
      userPhone: info?.phone || null,
    });
  }, []);

  useEffect(() => {
    applyBleContext(userRole, userInfo, offlineMeta, bleKeys, isOfflineSession);
  }, [userRole, userInfo, offlineMeta, bleKeys, isOfflineSession, applyBleContext]);

  useEffect(() => {
    const loadStorageData = async () => {
      try {
        let storedToken = await AsyncStorage.getItem('userToken');
        const storedRole = await AsyncStorage.getItem('userRole');
        const storedUserData = await AsyncStorage.getItem('userData');
        let storedRefresh = (await getSecureItem(SECURE_KEYS.REFRESH)) || (await AsyncStorage.getItem('refreshToken'));
        const rawMeta = await getSecureItem(SECURE_KEYS.OFFLINE_META);
        const rawBleKeys = await getSecureItem(SECURE_KEYS.BLE_KEYS);

        const storedInfo = storedUserData ? JSON.parse(storedUserData) : null;
        let parsedMeta = rawMeta ? JSON.parse(rawMeta) : null;
        const parsedBleKeys = rawBleKeys ? JSON.parse(rawBleKeys) : { signingKey: null, verifyKey: null };

        // Tương thích phiên cũ trước khi nâng cấp offlineMeta
        if (storedToken && storedRole && storedInfo?.id && !parsedMeta) {
          parsedMeta = buildOfflineSessionMeta({
            role: storedRole,
            userInfo: storedInfo,
            refreshToken: storedRefresh,
          });
        }

        const evalResult = evaluateOfflineSession({
          storedToken,
          storedRefresh,
          storedRole,
          storedInfo,
          offlineMeta: parsedMeta,
        });

        if (evalResult.status === 'INVALID' || evalResult.status === 'EXPIRED') {
          if (storedToken || storedRole || storedUserData) {
            throw new Error(evalResult.reason || 'Phiên đăng nhập không hợp lệ.');
          }
          return;
        }

        let offlineMode = false;
        if (evalResult.status === 'VALID_OFFLINE') {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 4000);
          try {
            const refreshResp = await fetch(`${BASE_URL}/accounts/token/refresh/`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ refresh: storedRefresh }),
              signal: controller.signal,
            });
            const refreshData = await refreshResp.json().catch(() => ({}));
            if (refreshResp.ok && refreshData.access) {
              storedToken = refreshData.access;
              if (refreshData.refresh) storedRefresh = refreshData.refresh;
              await AsyncStorage.setItem('userToken', storedToken);
              if (storedRefresh) {
                await setSecureItem(SECURE_KEYS.REFRESH, storedRefresh);
                await AsyncStorage.setItem('refreshToken', storedRefresh);
              }
              parsedMeta = buildOfflineSessionMeta({
                role: storedRole,
                userInfo: storedInfo,
                refreshToken: storedRefresh,
              });
              await setSecureItem(SECURE_KEYS.OFFLINE_META, JSON.stringify(parsedMeta));
            } else if (refreshResp.status === 401 || refreshResp.status === 403) {
              throw new Error('Phiên đăng nhập đã hết hạn hoặc bị thu hồi.');
            } else {
              offlineMode = true;
            }
          } catch (netErr) {
            if (netErr?.message?.includes('hết hạn') || netErr?.message?.includes('thu hồi')) {
              throw netErr;
            }
            // Mất mạng: giữ phiên ngoại tuyến vì refreshToken & tài khoản vẫn còn hạn hợp lệ
            offlineMode = true;
          } finally {
            clearTimeout(timer);
          }
        }

        setUserToken(storedToken);
        setUserRole(storedRole);
        setUserInfo(storedInfo);
        setOfflineMeta(parsedMeta);
        setBleKeys(parsedBleKeys);
        setIsOfflineSession(offlineMode);
        setAuthSession(storedToken, storedRefresh);
      } catch (e) {
        if (e.message?.includes('hết hạn') || e.message?.includes('thu hồi')) {
          console.log('ℹ️ Phiên đăng nhập cũ đã hết hạn, vui lòng đăng nhập lại.');
        } else {
          console.warn('Lỗi khi tải dữ liệu phiên:', e?.message || e);
        }
        setAuthSession(null, null);
        setUserInfo(null);
        setUserRole(null);
        setUserToken(null);
        setOfflineMeta(null);
        setBleKeys({ signingKey: null, verifyKey: null });
        setIsOfflineSession(false);
        await clearAllAuthStorage();
      } finally {
        setIsLoading(false);
      }
    };

    loadStorageData();
  }, []);

  useEffect(() => {
    setAuthFailureHandler(() => {
      cancelPushRegistration();
      setAlertLocation(null);
      setUserInfo(null);
      setUserRole(null);
      setUserToken(null);
      setOfflineMeta(null);
      setBleKeys({ signingKey: null, verifyKey: null });
      setIsOfflineSession(false);
      setIsLoading(false);
      clearAllAuthStorage().catch(() => {});
    });
    return () => setAuthFailureHandler(null);
  }, []);

  const signIn = useCallback(async (role, info = {}, token, refresh, keys = {}) => {
    setIsLoading(true);
    try {
      if (!token) throw new Error('Không nhận được phiên đăng nhập từ máy chủ.');
      const nextMeta = buildOfflineSessionMeta({
        role,
        userInfo: info,
        refreshToken: refresh,
      });
      const nextBleKeys = {
        signingKey: keys?.signingKey || info?.ble_signing_key || null,
        verifyKey: keys?.verifyKey || info?.ble_verify_key || null,
      };

      setUserInfo(info);
      setUserRole(role);
      setUserToken(token);
      setOfflineMeta(nextMeta);
      setBleKeys(nextBleKeys);
      setIsOfflineSession(false);
      setAuthSession(token, refresh);

      await AsyncStorage.setItem('userToken', token);
      await AsyncStorage.setItem('userData', JSON.stringify(info));
      await AsyncStorage.setItem('userRole', role);
      if (refresh) {
        await setSecureItem(SECURE_KEYS.REFRESH, refresh);
        await AsyncStorage.setItem('refreshToken', refresh);
      } else {
        await setSecureItem(SECURE_KEYS.REFRESH, null);
        await AsyncStorage.removeItem('refreshToken');
      }
      await setSecureItem(SECURE_KEYS.OFFLINE_META, JSON.stringify(nextMeta));
      await setSecureItem(SECURE_KEYS.BLE_KEYS, JSON.stringify(nextBleKeys));
    } catch (e) {
      console.error('Lỗi khi lưu thông tin đăng nhập:', e);
      setAuthSession(null, null);
      setUserInfo(null);
      setUserRole(null);
      setUserToken(null);
      setOfflineMeta(null);
      setBleKeys({ signingKey: null, verifyKey: null });
      setIsOfflineSession(false);
      await clearAllAuthStorage();
      throw e;
    } finally {
      setIsLoading(false);
    }
  }, []);

  const signOut = useCallback(async () => {
    setIsLoading(true);
    try {
      await unregisterPushDevice().catch(() =>
        console.warn('Chưa hủy được push do mất kết nối. Nội dung push không chứa chi tiết bản tin.')
      );
      const refresh = (await getSecureItem(SECURE_KEYS.REFRESH)) || (await AsyncStorage.getItem('refreshToken'));
      if (refresh) {
        await apiClient('/accounts/logout/', { method: 'POST', body: JSON.stringify({ refresh }) }).catch(() => {});
      }
    } catch (e) {
      console.error('Lỗi khi đăng xuất:', e);
    } finally {
      cancelPushRegistration();
      setAlertLocation(null);
      setAuthSession(null, null);
      setUserInfo(null);
      setUserRole(null);
      setUserToken(null);
      setOfflineMeta(null);
      setBleKeys({ signingKey: null, verifyKey: null });
      setIsOfflineSession(false);
      await clearAllAuthStorage();
      setIsLoading(false);
    }
  }, []);

  const updateUserInfo = useCallback(
    async (nextInfo) => {
      const value = typeof nextInfo === 'function' ? nextInfo(userInfo) : nextInfo;
      if (!value) return;
      setUserInfo(value);
      await AsyncStorage.setItem('userData', JSON.stringify(value));
    },
    [userInfo]
  );

  useEffect(() => {
    if (!userToken || isLoading) return;
    let alive = true;
    const sync = async () => {
      try {
        const fresh = await API.auth.me();
        if (!alive) return;
        const freshStatus = fresh?.account_status || (fresh?.is_active === false ? 'BANNED' : 'ACTIVE');
        if (!['CITIZEN', 'RESCUER'].includes(fresh.role) || freshStatus !== 'ACTIVE') {
          await signOut();
          return;
        }
        const storedRefresh = (await getSecureItem(SECURE_KEYS.REFRESH)) || (await AsyncStorage.getItem('refreshToken'));
        const nextMeta = buildOfflineSessionMeta({
          role: fresh.role,
          userInfo: fresh,
          refreshToken: storedRefresh,
        });
        const nextBleKeys = {
          signingKey: fresh.ble_signing_key || null,
          verifyKey: fresh.ble_verify_key || null,
        };
        setUserInfo(fresh);
        setUserRole(fresh.role);
        setOfflineMeta(nextMeta);
        setBleKeys(nextBleKeys);
        setIsOfflineSession(false);
        await AsyncStorage.multiSet([
          ['userData', JSON.stringify(fresh)],
          ['userRole', fresh.role],
        ]);
        await setSecureItem(SECURE_KEYS.OFFLINE_META, JSON.stringify(nextMeta));
        await setSecureItem(SECURE_KEYS.BLE_KEYS, JSON.stringify(nextBleKeys));
      } catch {
        // Mất mạng: giữ phiên ngoại tuyến hiện tại nếu vẫn còn hạn.
      }
    };
    sync();
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    return () => {
      alive = false;
      listener.remove();
    };
  }, [userToken, isLoading, signOut]);

  const canUseRescuerRadar = useMemo(
    () =>
      canAccessRescuerRadar({
        userRole,
        userInfo,
        offlineMeta,
        isOfflineSession,
      }),
    [userRole, userInfo, offlineMeta, isOfflineSession]
  );

  const value = useMemo(
    () => ({
      userRole,
      userInfo,
      userToken,
      offlineMeta,
      isOfflineSession,
      canUseRescuerRadar,
      isLoading,
      signIn,
      signOut,
      updateUserInfo,
      isCitizen: userRole === 'CITIZEN',
      isRescuer: userRole === 'RESCUER',
      isAuthenticated: userToken !== null,
    }),
    [
      userRole,
      userInfo,
      userToken,
      offlineMeta,
      isOfflineSession,
      canUseRescuerRadar,
      isLoading,
      signIn,
      signOut,
      updateUserInfo,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth() phải được dùng bên trong <AuthProvider>');
  }
  return context;
};

export default AuthContext;
