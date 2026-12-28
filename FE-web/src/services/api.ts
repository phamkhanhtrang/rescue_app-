import axios from 'axios';
import type { AdminNotification } from './adminNotifications';
import { reportReachable, reportRequestError } from '../utils/connection';
import { applyWrite, cacheGeneration, clearResponses, peekResponse, saveResponse } from './responseCache';

// Set VITE_API_BASE_URL when the API is hosted separately from the web app.
export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL?.trim() ||
  (import.meta.env.DEV ? `${window.location.protocol}//${window.location.hostname}:8000` : window.location.origin)).replace(/\/$/, '');

export function clearSession() {
  clearResponses();
  ['access_token', 'refresh_token', 'user_role', 'user_name', 'user_username', 'user_email'].forEach(key => localStorage.removeItem(key));
}

let refreshPromise: Promise<string> | null = null;
let redirecting = false;
function endSession() {
  clearSession();
  if (!redirecting) {
    redirecting = true;
    window.location.replace('/login?expired=1');
  }
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Interceptor để thêm Token vào Header mỗi khi gọi API
apiClient.interceptors.request.use(
  (config) => {
    if (!Object.prototype.hasOwnProperty.call(config, '_sessionRefresh')) (config as any)._sessionRefresh = localStorage.getItem('refresh_token');
    const token = localStorage.getItem("access_token");
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Any write may change cached lists, even one whose response was lost.
const isWrite = (config: any) => Boolean(config) && !['get', 'head', 'options'].includes(String(config.method).toLowerCase());
apiClient.interceptors.response.use(
  response => {
    reportReachable();
    if (isWrite(response.config)) applyWrite(response.config.url);
    return response;
  },
  error => {
    reportRequestError(error);
    if (isWrite(error.config)) clearResponses();
    return Promise.reject(error);
  },
);

// Share one refresh across simultaneous dashboard requests; retry each only once.
apiClient.interceptors.response.use(response => response, async error => {
  const config = error.config;
  if (error.response?.status !== 401 || !config) return Promise.reject(error);
  if (config._sessionRefresh !== localStorage.getItem('refresh_token')) return Promise.reject(error);
  const current = localStorage.getItem('access_token');
  if (config._authRetried) {
    endSession();
    return Promise.reject(error);
  }
  config._authRetried = true;
  // A different request may already have refreshed this session.
  if (current && config.headers.Authorization !== `Bearer ${current}`) {
    config.headers.Authorization = `Bearer ${current}`;
    return apiClient(config);
  }
  const refresh = localStorage.getItem('refresh_token');
  if (!refresh) {
    endSession();
    return Promise.reject(error);
  }
  try {
    if (!refreshPromise) {
      refreshPromise = axios.post(`${API_BASE_URL}/accounts/token/refresh/`, { refresh }, { timeout: 15000 })
        .then(({ data }) => {
          if (!data.access) throw new Error('Không nhận được token mới.');
          // Do not restore a session that was logged out while refreshing.
          if (localStorage.getItem('refresh_token') !== refresh) throw new Error('Phiên đăng nhập đã thay đổi.');
          localStorage.setItem('access_token', data.access);
          if (data.refresh) localStorage.setItem('refresh_token', data.refresh);
          return data.access;
        }).finally(() => { refreshPromise = null; });
    }
    const access = await refreshPromise;
    config.headers.Authorization = `Bearer ${access}`;
    return apiClient(config);
  } catch (refreshError: any) {
    // Preserve the session on a temporary network/server failure.
    if (localStorage.getItem('refresh_token') === refresh && ([400, 401, 403].includes(refreshError.response?.status) || !refreshError.response && refreshError.message === 'Không nhận được token mới.')) endSession();
    return Promise.reject(refreshError);
  }
});

/** A GET that remembers its last response; `.peek()` with the same arguments returns it synchronously. */
function cacheable<A extends any[]>(build: (...args: A) => { url: string; params?: any; signal?: AbortSignal }) {
  const keyOf = ({ url, params }: { url: string; params?: any }) => axios.getUri({ url, params });
  const request = async (...args: A) => {
    const { url, params, signal } = build(...args);
    const startedIn = cacheGeneration();
    const response = await apiClient.get(url, { params, signal });
    saveResponse(keyOf({ url, params }), response.data, startedIn);
    return response;
  };
  return Object.assign(request, { peek: (...args: A) => peekResponse(keyOf(build(...args))) });
}

export const api = {
  notifications: {
    getAll: (signal: AbortSignal) =>
      apiClient.get<{ results: AdminNotification[] }>('/communications/notifications/', { signal }),
    getUnreadCount: (signal: AbortSignal) =>
      apiClient.get<{ count: number; latest_id: string | null }>('/communications/notifications/unread-count/', { signal }),
    markRead: (id: string) => apiClient.post(`/communications/notifications/${id}/read/`),
  },
  dashboard: {
    getStats: cacheable(() => ({ url: '/rescue_operations/dashboard/' })),
  },
  zones: {
    getUnreadCount: (signal: AbortSignal) =>
      apiClient.get<{ count: number }>('/rescue_operations/zones/unread-count/', { signal }),
    markSeen: (id: string) => apiClient.post(`/rescue_operations/zones/${id}/seen/`),
    getAll: cacheable((params?: any) => ({ url: '/rescue_operations/zones/', params: { limit: 500, ...(params || {}) } })),
    getDetail: (id: string) => apiClient.get(`/rescue_operations/zones/${id}/`),
    create: (data: any) => apiClient.post('/rescue_operations/zones/create/', data),
    update: (id: string, data: any) => apiClient.put(`/rescue_operations/zones/${id}/`, data),
    delete: (id: string) => apiClient.delete(`/rescue_operations/zones/${id}/`),
    manage: (data: any) => apiClient.post('/rescue_operations/zones/manage/', data),
  },
  sos: {
    getAll: cacheable((params?: any) => ({ url: '/rescue_operations/sos/', params: { include_images: 0, limit: 500, ...(params || {}) } })),
    getDetail: (id: string) => apiClient.get(`/rescue_operations/sos/${id}/`),
    getUnreadCount: (signal: AbortSignal) =>
      apiClient.get<{ count: number }>('/rescue_operations/sos/unread-count/', { signal }),
    markSeen: (id: string) => apiClient.post(`/rescue_operations/sos/${id}/seen/`),
    updateStatus: (id: string, status: string) => apiClient.patch(`/rescue_operations/sos/${id}/`, { status }),
    action: (id: string, data: { action: string; message?: string; verification_status?: string;[key: string]: any }) =>
      apiClient.post(`/rescue_operations/sos/${id}/`, data),
  },
  rescuers: {
    getAll: cacheable(() => ({ url: '/accounts/profiles/', params: { role: 'RESCUER' } })),
  },
  missions: {
    getAll: cacheable((params?: any) => ({ url: '/reporting/missions/', params })),
    getDetail: (id: string, signal: AbortSignal) => apiClient.get(`/reporting/missions/${id}/`, { signal }),
    getSupportRequests: cacheable((params?: any) => ({ url: '/reporting/support/', params })),
    acceptSupport: (id: string, rescuer: string) => apiClient.post('/reporting/support/', { id, rescuer }),
    updateStatus: (id: string, data: any) => apiClient.patch(`/reporting/missions/${id}/`, data),
    getHistory: (id: string) => apiClient.get(`/reporting/missions/${id}/history/`),
    create: (data: any) => apiClient.post('/reporting/missions/create/', data),
  },
  anomalies: {
    getAll: cacheable((params?: any) => ({ url: '/reporting/anomalies/', params })),
    resolve: (id: string, resolved_note?: string) =>
      apiClient.patch(`/reporting/anomalies/${id}/resolve/`, { resolved_note: resolved_note || '' }),
  },
  resources: {
    getAll: cacheable(() => ({ url: '/reporting/resources/' })),
  },
  alerts: {
    getAll: cacheable((params?: any) => ({ url: '/communications/alerts/', params })),
  },
  communications: {
    getAll: cacheable((params?: any) => ({ url: '/communications/alerts/', params })),
    createAlert: (data: any) => apiClient.post('/communications/alerts/create/', data),
    updateAlert: (id: string, data: any) => apiClient.put(`/communications/alerts/${id}/`, data),
    deleteAlert: (id: string) => apiClient.delete(`/communications/alerts/${id}/`),
  },
  accounts: {
    getAll: cacheable((params?: any, signal?: AbortSignal) => ({ url: '/accounts/profiles/', params, signal })),
    getUnreadCount: (signal: AbortSignal) =>
      apiClient.get<{ count: number }>('/accounts/profiles/unread-count/', { signal }),
    markSeen: (userId: string) => apiClient.post(`/accounts/profiles/${userId}/seen/`),
    getRescuers: () => apiClient.get('/accounts/profiles/', { params: { role: 'RESCUER' } }),
    getCitizens: () => apiClient.get('/accounts/profiles/', { params: { role: 'CITIZEN' } }),
    getSummary: () => apiClient.get('/accounts/summary/'),
    activate: (userId: string) => apiClient.post(`/accounts/profiles/${userId}/activate/`),
    ban: (userId: string, reason?: string) =>
      apiClient.post(`/accounts/profiles/${userId}/ban/`, reason ? { reason } : {}),
  },
  ai: {
    runPipeline: () => apiClient.post('/ai/run/'),
    getPriorityZones: (params?: any) => apiClient.get('/ai/priority-zones/', { params }),

    // AI Crawler Endpoints
    runCrawl: (data?: any) => apiClient.post('/ai/crawl/', data, { timeout: 180000 }),
    bulkRejectArticles: (ids: string[], reason: string) => apiClient.post('/ai/crawled/bulk-reject/', { ids, reason }),
    getSources: () => apiClient.get('/ai/sources/'),
    previewSource: (url: string) => apiClient.post('/ai/sources/preview/', { url }, { timeout: 60000 }),
    addSource: (data: { kind: string; url: string; name: string }) => apiClient.post('/ai/sources/', data, { timeout: 60000 }),
    setSourceEnabled: (id: number, enabled: boolean) => apiClient.patch(`/ai/sources/${id}/`, { enabled }),
    deleteSource: (id: number) => apiClient.delete(`/ai/sources/${id}/`),
    addManualPost: (data: { url: string; content: string; author: string; phone: string }) =>
      apiClient.post('/ai/crawled/manual/', data, { timeout: 180000 }),
    getCrawlSchedule: () => apiClient.get('/ai/crawl/schedule/'),
    setCrawlInterval: (interval_minutes: number) => apiClient.patch('/ai/crawl/schedule/', { interval_minutes }),
    runFacebookCrawl: (data?: { group_ids?: string[], lookback_hours?: number }) =>
      apiClient.post('/ai/crawl/facebook/', data, { timeout: 600000 }),
    getCrawledArticles: cacheable((params?: any) => ({ url: '/ai/crawled/', params })),
    /** Số bài chờ duyệt của cả hai nguồn Báo chí và Facebook. */
    getPendingArticleCount: async (signal: AbortSignal) => {
      const { data } = await apiClient.get('/ai/crawled/', { params: { limit: 1 }, signal });
      return { data: { count: Number(data?.summary?.pending) || 0 } };
    },
    getCrawledArticle: (id: string) => apiClient.get(`/ai/crawled/${id}/`),
    deleteCrawledArticle: (id: string) => apiClient.delete(`/ai/crawled/${id}/`),
    getPublishedNews: (params?: any) => apiClient.get('/ai/news/', { params }),
    setNewsPublication: (id: string, action: 'publish' | 'unpublish') => apiClient.post(`/ai/crawled/${id}/publication/`, { action }),
    createNewsAlert: (id: string, data: any) => apiClient.post(`/ai/crawled/${id}/alert/`, data),
    reviewCrawledArticle: (
      id: string,
      data: { action: 'approve' | 'reject'; reason?: string; create_alert?: boolean; corrections?: Record<string, unknown>; not_a_request?: boolean }
    ) => apiClient.post(`/ai/crawled/${id}/review/`, data),

    // AI Assignment Recommendation
    getRecommendations: (params?: { zone_ids?: string[], top_n?: number }) =>
      apiClient.get('/ai/recommend/', { params }),

    // PhoBERT Classification
    classifyText: (text: string) => apiClient.post('/ai/classify/', { text }),
    analyzeSOS: (text: string, mode: 'a' | 'b' | 'both') => apiClient.post('/ai/analyze-sos/', { text, mode }, { timeout: 180000 }),
    analyzeCrawledArticle: (id: string) => apiClient.post(`/ai/crawled/${id}/analyze/`, {}, { timeout: 180000 }),
  },
  fieldReports: {
    getAll: cacheable((params?: any) => ({ url: '/rescue_operations/field-reports/', params: { limit: 300, ...(params || {}) } })),
    getDetail: (id: string, signal?: AbortSignal) => apiClient.get(`/rescue_operations/field-reports/${id}/`, { signal }),
    previewRoad: (params?: { road_query?: string; lat?: number; lng?: number }) =>
      apiClient.get('/rescue_operations/field-reports/preview-road/', { params }),
    create: (data: any) => apiClient.post('/rescue_operations/field-reports/create/', data),
    update: (id: string, data: { is_hidden?: boolean; status?: string; extend_hours?: number }) =>
      apiClient.patch(`/rescue_operations/field-reports/${id}/`, data),
    delete: (id: string) => apiClient.delete(`/rescue_operations/field-reports/${id}/`),
    vote: (id: string, data: {
      verdict: 'CONFIRM_DANGER' | 'WORSENED' | 'RECEDING' | 'CLEARED' | 'FALSE_REPORT' | 'HIDE' | 'UNHIDE';
      note?: string;
      water_level_cm?: number | null;
      voter_name?: string;
      voter_role?: 'CITIZEN' | 'RESCUER' | 'ADMIN';
      voter_id?: string;
      mark_rejected?: boolean;
    }) => apiClient.post(`/rescue_operations/field-reports/${id}/vote/`, data),
  },
};

export default api;
