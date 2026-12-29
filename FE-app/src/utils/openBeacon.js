/** Mở màn Phao Bluetooth từ bất kỳ đâu. `initial: false` giữ danh sách cảnh báo làm gốc của tab. */
export function openBeacon(navigation, userRole) {
  if (userRole === 'CITIZEN') {
    navigation.navigate('CitizenTabs', {
      screen: 'AlertsTab',
      params: { screen: 'OfflineModeScreen', initial: false },
    });
  } else {
    navigation.navigate('OfflineModeScreen');
  }
}
