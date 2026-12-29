/**
 * Việc nền của phao cứu sinh (Android). Dịch vụ BeaconService chạy tác vụ này suốt thời gian phao bật:
 * còn tác vụ thì bộ đếm giờ JavaScript còn chạy khi tắt màn hình. Nếu Android đóng app rồi dựng lại
 * dịch vụ, tác vụ tự phát lại phao đã lưu dù chưa ai mở app.
 */
import { AppRegistry, Platform } from 'react-native';
import { getTransport } from './bleTransport';
import { restoreCitizenBeacon, subscribeToBeaconChange } from './bleGridService';

// Phải khớp TASK_NAME trong modules/gp-ble/.../BeaconService.kt.
const TASK_NAME = 'GpBeaconBackground';

export async function runBeaconBackground() {
  let unsubscribe = () => {};
  const stopped = new Promise((resolve) => {
    unsubscribe = subscribeToBeaconChange((state) => { if (!state.isActive) resolve(); });
  });
  try {
    const state = await restoreCitizenBeacon();
    if (state.isActive) await stopped;
    else await getTransport().stopBackground?.();
  } finally {
    unsubscribe();
  }
}

export function registerBeaconBackground() {
  if (Platform.OS === 'android') AppRegistry.registerHeadlessTask(TASK_NAME, () => runBeaconBackground);
}
