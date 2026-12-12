import { useCallback, useEffect, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import API from '../services/api';
import { activeAlerts, isEmergencyAlert, isSystemNotification } from '../services/alertPolicy';
import useLiveRefresh from './useLiveRefresh';

const alertKey = alert => `alert:${alert.id}:${alert.publication ?? 1}`;
const supportKey = request => `support:${request.id}`;

export default function useRescuerNotifications(userId) {
  const storageKey = `rescuer-notifications:${userId}`;
  const [alerts, setAlerts] = useState(null);
  const [requests, setRequests] = useState(null);
  const [seen, setSeen] = useState(() => new Set());
  const [seenInCategory, setSeenInCategory] = useState(() => new Set());
  const [readRequests, setReadRequests] = useState(() => new Set());
  const [storageReady, setStorageReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // A first visit may happen before one or both feeds have loaded.
  const seeFirstAlerts = useRef(false);
  const seeFirstRequests = useRef(false);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    AsyncStorage.getItem(storageKey)
      .then(value => {
        if (!active || !value) return;
        const saved = JSON.parse(value);
        setSeen(current => new Set([...current, ...(saved.seen || [])]));
        setSeenInCategory(current => new Set([...current, ...(saved.seenInCategory || [])]));
        setReadRequests(current => new Set([...current, ...(saved.readRequests || [])]));
      })
      .catch(err => console.warn('Không đọc được trạng thái thông báo:', err.message))
      .finally(() => { if (active) setStorageReady(true); });
    return () => { active = false; };
  }, [storageKey, userId]);

  useEffect(() => {
    if (!storageReady) return;
    AsyncStorage.setItem(storageKey, JSON.stringify({
      seen: [...seen],
      seenInCategory: [...seenInCategory],
      readRequests: [...readRequests],
    })).catch(err => console.warn('Không lưu được trạng thái thông báo:', err.message));
  }, [storageKey, storageReady, seen, seenInCategory, readRequests]);

  const load = useCallback(async isCurrent => {
    if (!userId) return;
    const [alertResult, requestResult] = await Promise.allSettled([
      API.alerts.getAll({ is_active: 'true' }),
      API.missions.support(),
    ]);
    if (!isCurrent()) return;

    if (alertResult.status === 'fulfilled') {
      const nextAlerts = activeAlerts(alertResult.value.results || []).filter(alert =>
        !isEmergencyAlert(alert) || (!alert.title?.includes('1112122323') && !alert.title?.includes('OANTOAN'))
      );
      if (seeFirstAlerts.current) {
        seeFirstAlerts.current = false;
        setSeen(current => new Set([...current, ...nextAlerts.map(alertKey)]));
      }
      setAlerts(nextAlerts);
    }
    if (requestResult.status === 'fulfilled') {
      const nextRequests = (requestResult.value.results || [])
        .filter(request => request.status === 'OPEN' && String(request.rescuer) !== String(userId));
      if (seeFirstRequests.current) {
        seeFirstRequests.current = false;
        setSeen(current => new Set([...current, ...nextRequests.map(supportKey)]));
      }
      setRequests(nextRequests);
    }
    setError([alertResult, requestResult]
      .filter(result => result.status === 'rejected')
      .map(result => result.reason?.message || 'Không tải được dữ liệu.').join('\n'));
    setLoading(false);
  }, [userId]);

  const refresh = useLiveRefresh(load);

  const openInbox = () => {
    seeFirstAlerts.current = alerts === null;
    seeFirstRequests.current = requests === null;
    setSeen(current => new Set([
      ...current,
      ...(alerts || []).map(alertKey),
      ...(requests || []).map(supportKey),
    ]));
    return refresh();
  };

  const markRequestRead = id => {
    setReadRequests(current => current.has(id) ? current : new Set([...current, id]));
  };

  const byNewestAlert = (a, b) =>
    new Date(b.published_at || b.created_at || 0).getTime() -
    new Date(a.published_at || a.created_at || 0).getTime();
  const byNewestRequest = (a, b) =>
    new Date(b.created_at || b.joined_at || 0).getTime() -
    new Date(a.created_at || a.joined_at || 0).getTime();

  const urgentAlerts = (alerts || []).filter(alert => !isSystemNotification(alert)).sort(byNewestAlert);
  const systemAlerts = (alerts || []).filter(isSystemNotification).sort(byNewestAlert);
  const teamRequests = [...(requests || [])].sort(byNewestRequest);
  const unseenInCategory = {
    URGENT: urgentAlerts.filter(alert => !alert.is_read).map(alertKey).filter(key => !seenInCategory.has(key)),
    REQUESTS: teamRequests.filter(request => !readRequests.has(request.id)).map(supportKey).filter(key => !seenInCategory.has(key)),
    SYSTEM: systemAlerts.filter(alert => !alert.is_read).map(alertKey).filter(key => !seenInCategory.has(key)),
  };
  const categoryBadgeCounts = {
    URGENT: storageReady ? unseenInCategory.URGENT.length : 0,
    REQUESTS: storageReady ? unseenInCategory.REQUESTS.length : 0,
    SYSTEM: storageReady ? unseenInCategory.SYSTEM.length : 0,
  };
  const badgeCount = storageReady
    ? Object.values(unseenInCategory).flat().filter(key => !seen.has(key)).length
    : 0;

  const openCategory = category => {
    const keys = unseenInCategory[category];
    if (keys.length) setSeenInCategory(current => new Set([...current, ...keys]));
  };

  return {
    urgentAlerts,
    systemAlerts,
    teamRequests,
    readRequests,
    markRequestRead,
    badgeCount,
    categoryBadgeCounts,
    openInbox,
    openCategory,
    loading,
    error,
    refresh,
  };
}
