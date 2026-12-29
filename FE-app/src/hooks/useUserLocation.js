import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import { openAppSettings } from '../services/permissionService';

const GPS_TIMEOUT_MS = 20000;

/**
 * Vị trí hiện tại của người dùng, kèm trạng thái để màn hình không phải chờ vô hạn.
 *
 * status: 'checking'    - đang hỏi quyền
 *         'searching'   - đã có quyền, chưa có toạ độ
 *         'ready'       - có toạ độ
 *         'denied'      - người dùng chưa cho phép
 *         'unavailable' - có quyền nhưng không lấy được toạ độ
 */
export default function useUserLocation() {
  const [location, setLocation] = useState(null);
  const [status, setStatus] = useState('checking');
  const reading = useRef(false);
  const hasLocation = useRef(false);
  const mounted = useRef(true);

  const apply = useCallback((position) => {
    if (!position?.coords || !mounted.current) return;
    hasLocation.current = true;
    setLocation({ latitude: position.coords.latitude, longitude: position.coords.longitude });
    setStatus('ready');
  }, []);

  const read = useCallback(async () => {
    if (reading.current) return;
    reading.current = true;
    if (!hasLocation.current) setStatus('searching');
    const giveUp = () => {
      reading.current = false;
      if (mounted.current && !hasLocation.current) setStatus('unavailable');
    };
    const timer = setTimeout(giveUp, GPS_TIMEOUT_MS);
    try {
      apply(await Location.getLastKnownPositionAsync().catch(() => null));
      apply(await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
    } catch {
      // Xử lý chung ở giveUp: chưa có toạ độ nào thì báo 'unavailable'.
    } finally {
      clearTimeout(timer);
      giveUp();
    }
  }, [apply]);

  /** Bấm "Bật vị trí" / "Thử lại": hỏi quyền, hoặc mở Cài đặt nếu hệ thống không cho hỏi nữa. */
  const enable = useCallback(async () => {
    const permission = await Location.requestForegroundPermissionsAsync().catch(() => null);
    if (permission?.granted) return read();
    if (mounted.current && !hasLocation.current) setStatus('denied');
    if (permission?.canAskAgain === false) await openAppSettings();
  }, [read]);

  useEffect(() => {
    mounted.current = true;
    (async () => {
      const permission = await Location.requestForegroundPermissionsAsync().catch(() => null);
      if (permission?.granted) read();
      else if (mounted.current) setStatus('denied');
    })();

    // Người dùng vừa cấp quyền ở hộp thoại khác hoặc trong Cài đặt rồi quay lại app.
    const subscription = AppState.addEventListener('change', async (state) => {
      if (state !== 'active' || hasLocation.current) return;
      const permission = await Location.getForegroundPermissionsAsync().catch(() => null);
      if (permission?.granted) read();
    });
    return () => {
      mounted.current = false;
      subscription.remove();
    };
  }, [read]);

  return { location, status, enable };
}
