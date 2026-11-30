/**
 * src/context/NetworkContext.js
 * ─────────────────────────────────────────────────────────────────────────────
 * Theo dõi trạng thái kết nối Internet toàn cục bằng @react-native-community/netinfo.
 * Có debounce 1.8 giây khi mất mạng để tránh báo nhầm lúc chuyển vùng Wi-Fi ↔ 4G.
 * ─────────────────────────────────────────────────────────────────────────────
 */

import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import NetInfo from '@react-native-community/netinfo';

const NetworkContext = createContext({
  isConnected: true,
  isInternetReachable: true,
  isOffline: false,
  justReconnected: false,
  isChecking: false,
  checkNow: async () => true,
});

const evaluateOffline = (state) => {
  if (!state) return false;
  if (state.isConnected === false) return true;
  if (state.isInternetReachable === false) return true;
  return false;
};

export const NetworkProvider = ({ children }) => {
  const [isConnected, setIsConnected] = useState(true);
  const [isInternetReachable, setIsInternetReachable] = useState(true);
  const [isOffline, setIsOffline] = useState(false);
  const [justReconnected, setJustReconnected] = useState(false);
  const [isChecking, setIsChecking] = useState(false);

  const offlineTimerRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const prevOfflineRef = useRef(false);

  const applyNetworkState = useCallback((state) => {
    const connected = state?.isConnected !== false;
    const reachable = state?.isInternetReachable !== false;
    setIsConnected(connected);
    setIsInternetReachable(reachable);

    const nextOffline = evaluateOffline(state);

    if (offlineTimerRef.current) {
      clearTimeout(offlineTimerRef.current);
      offlineTimerRef.current = null;
    }

    if (nextOffline) {
      // Debounce 1.8s trước khi xác nhận mất mạng thật sự
      offlineTimerRef.current = setTimeout(() => {
        prevOfflineRef.current = true;
        setIsOffline(true);
        setJustReconnected(false);
      }, 1800);
    } else {
      const wasOffline = prevOfflineRef.current;
      prevOfflineRef.current = false;
      setIsOffline(false);

      if (wasOffline) {
        setJustReconnected(true);
        if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = setTimeout(() => {
          setJustReconnected(false);
        }, 2500);
      }
    }
  }, []);

  useEffect(() => {
    NetInfo.fetch().then(applyNetworkState).catch(() => {});
    const unsubscribe = NetInfo.addEventListener(applyNetworkState);

    return () => {
      if (unsubscribe) unsubscribe();
      if (offlineTimerRef.current) clearTimeout(offlineTimerRef.current);
      if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
    };
  }, [applyNetworkState]);

  const checkNow = useCallback(async () => {
    setIsChecking(true);
    try {
      const state = await NetInfo.fetch();
      const nextOffline = evaluateOffline(state);
      setIsConnected(state?.isConnected !== false);
      setIsInternetReachable(state?.isInternetReachable !== false);

      if (!nextOffline) {
        const wasOffline = prevOfflineRef.current;
        prevOfflineRef.current = false;
        setIsOffline(false);
        if (wasOffline) {
          setJustReconnected(true);
          if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = setTimeout(() => setJustReconnected(false), 2500);
        }
      } else {
        prevOfflineRef.current = true;
        setIsOffline(true);
      }
      return !nextOffline;
    } catch {
      return false;
    } finally {
      setIsChecking(false);
    }
  }, []);

  return (
    <NetworkContext.Provider
      value={{
        isConnected,
        isInternetReachable,
        isOffline,
        justReconnected,
        isChecking,
        checkNow,
      }}
    >
      {children}
    </NetworkContext.Provider>
  );
};

export const useNetworkStatus = () => useContext(NetworkContext);
export default NetworkContext;
