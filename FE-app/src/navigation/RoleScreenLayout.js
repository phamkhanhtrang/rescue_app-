import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { P } from '../constants/palette';

function RoleScreenLayout({ children, hasTabs }) {
  const insets = useSafeAreaInsets();

  return (
    <View style={[
      styles.screen,
      {
        paddingLeft: insets.left,
        paddingRight: insets.right,
        paddingBottom: hasTabs ? 0 : insets.bottom,
      },
    ]}>
      {children}
    </View>
  );
}

export default function renderRoleScreen({ children, route }) {
  const hasTabs = route.name === 'CitizenTabs' || route.name === 'RescuerTabs';
  return <RoleScreenLayout hasTabs={hasTabs}>{children}</RoleScreenLayout>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: P.slate50 },
});
