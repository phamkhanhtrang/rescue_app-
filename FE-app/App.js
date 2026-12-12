/**
 * App.js — Entry point của ứng dụng Cứu hộ
 * ---------------------------------------------------------------------------
 * Bọc toàn bộ ứng dụng trong NetworkProvider & AuthProvider và render RootNavigator.
 * ---------------------------------------------------------------------------
 */

import React from 'react';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';

import { NetworkProvider } from './src/context/NetworkContext';
import { AuthProvider } from './src/context/AuthContext';
import RootNavigator from './src/navigation/RootNavigator';

export default function App() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <NetworkProvider>
        <AuthProvider>
          <RootNavigator />
        </AuthProvider>
      </NetworkProvider>
    </SafeAreaProvider>
  );
}
