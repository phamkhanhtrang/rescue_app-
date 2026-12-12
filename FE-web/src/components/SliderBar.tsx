import { useEffect, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import {
  LayoutDashboard,
  Map,
  MapPinned,
  Users,
  UserCog,
  Bell,
  FileText,
  AlertTriangle,
  LogOut,
} from "lucide-react";

import { api, apiClient, clearSession } from "../services/api";
import { useSosRealtime } from "../hooks/useSosRealtime";

const menuItems = [
  { name: "Trang chủ", path: "/dashboard", icon: LayoutDashboard },
  { name: "Bản đồ", path: "/map", icon: Map },
  { name: "Tất cả SOS", path: "/sos", icon: AlertTriangle },
  { name: "Khu vực", path: "/rescue-zone-management", icon: MapPinned },
  { name: "Đội cứu hộ", path: "/follow-the-rescue-team", icon: Users },
  { name: "AI Tìm tin", path: "/ai-crawler", icon: FileText },
  { name: "Tất cả tài khoản", path: "/account", icon: UserCog },
  { name: "Phát tin", path: "/notification-broadcast", icon: Bell },
  { name: "Báo cáo", path: "/report", icon: FileText },
];

interface SliderBarProps {
  sosUnreadRevision?: number;
  accountUnreadRevision?: number;
  zoneUnreadRevision?: number;
}

function useUnreadCount(
  getUnreadCount: (signal: AbortSignal) => Promise<{ data: { count: number } }>,
  revision?: number,
) {
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let request: AbortController | undefined;
    const refresh = () => {
      if (document.hidden) return;
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      getUnreadCount(signal)
        .then(({ data }) => {
          if (!signal.aborted) setCount(data.count);
        })
        .catch(() => {
          // Keep the last confirmed count until the next refresh.
        });
    };

    refresh();
    const timer = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      request?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [getUnreadCount, revision]);

  return count;
}

const SEEN_BASELINE_KEY = "admin_sidebar_seen_baseline";

function readSeenBaseline(): Record<string, number> {
  try {
    const raw = localStorage.getItem(SEEN_BASELINE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export default function SliderBar({ sosUnreadRevision, accountUnreadRevision, zoneUnreadRevision }: SliderBarProps) {
  const navigate = useNavigate();
  const location = useLocation();

  const [unreadCount, setUnreadCount] = useState<number | null>(null);
  const [realtimeRevision, setRealtimeRevision] = useState(0);
  const accountUnreadCount = useUnreadCount(api.accounts.getUnreadCount, accountUnreadRevision);
  const zoneUnreadCount = useUnreadCount(api.zones.getUnreadCount, zoneUnreadRevision);
  const [seenBaseline, setSeenBaseline] = useState<Record<string, number>>(readSeenBaseline);

  useSosRealtime(() => setRealtimeRevision((revision) => revision + 1));

  useEffect(() => {
    let active = true;
    api.sos.getUnreadCount()
      .then(({ data }) => {
        if (active) setUnreadCount(data.count);
      })
      .catch(() => {
        // Keep the last confirmed count until the next refresh.
      });
    return () => { active = false; };
  }, [sosUnreadRevision, realtimeRevision]);

  const rawCounts: Record<string, number | null> = {
    "/sos": unreadCount,
    "/rescue-zone-management": zoneUnreadCount,
    "/account": accountUnreadCount,
  };

  // Khi đang ở trang nào hoặc khi tổng số chưa đọc giảm xuống dưới mốc cũ thì cập nhật mốc đã xem
  useEffect(() => {
    setSeenBaseline((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const path of ["/sos", "/rescue-zone-management", "/account"]) {
        const current = rawCounts[path];
        if (current === null || current === undefined) continue;
        const isCurrentPage =
          location.pathname === path || location.pathname.startsWith(path + "/");
        if (isCurrentPage) {
          if (next[path] !== current) {
            next[path] = current;
            changed = true;
          }
        } else if (typeof next[path] === "number" && current < next[path]) {
          next[path] = current;
          changed = true;
        }
      }
      if (changed) {
        try {
          localStorage.setItem(SEEN_BASELINE_KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      }
      return prev;
    });
  }, [location.pathname, unreadCount, zoneUnreadCount, accountUnreadCount]);

  const displayCount = (path: string) => {
    const current = rawCounts[path];
    if (current === null || current === undefined) return 0;
    const base = typeof seenBaseline[path] === "number" ? seenBaseline[path] : 0;
    return Math.max(0, current - base);
  };

  const sosBadge = displayCount("/sos");
  const zoneBadge = displayCount("/rescue-zone-management");
  const accountBadge = displayCount("/account");

  const handleNavClick = (path: string) => {
    const current = rawCounts[path];
    if (typeof current === "number") {
      setSeenBaseline((prev) => {
        const next = { ...prev, [path]: current };
        try {
          localStorage.setItem(SEEN_BASELINE_KEY, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
    }
    navigate(path);
  };

  const handleLogout = async () => {
    const refresh = localStorage.getItem("refresh_token");
    try {
      if (refresh) await apiClient.post("/accounts/logout/", { refresh });
    } catch {
      /* Clear local session even offline. */
    }
    clearSession();
    navigate("/");
  };

  return (
    <div className="flex flex-col h-screen w-[240px] bg-slate-900 py-5 shrink-0">
      {/* Logo */}
      <div className="flex items-center gap-3 px-5 pb-6">
        <div className="w-9 h-9 bg-brand rounded-btn flex items-center justify-center">
          <span className="text-white text-lg">🆘</span>
        </div>
        <div className="flex flex-col">
          <span className="text-white text-sm font-bold leading-tight">
            CỨU NẠN KHẨN CẤP
          </span>
          <span className="text-slate-400 text-xs">Ban Chỉ Huy & Điều Phối</span>
        </div>
      </div>

      {/* Divider */}
      <div className="mx-5 h-px bg-slate-700/50 mb-3" />

      {/* Navigation */}
      <nav className="flex flex-col gap-0.5 px-3 flex-1 overflow-y-auto">
        {menuItems.map((item) => {
          const isActive =
            location.pathname === item.path ||
            (item.path !== "/" && location.pathname.startsWith(item.path + "/"));
          const Icon = item.icon;

          return (
            <button
              key={item.path}
              onClick={() => handleNavClick(item.path)}
              className={`flex items-center w-full gap-3 px-3 py-2.5 rounded-btn text-left transition-colors ${isActive
                  ? "bg-white/10 text-white"
                  : "text-slate-400 hover:bg-white/5 hover:text-slate-200"
                }`}
            >
              <Icon size={18} className="shrink-0" />
              <span className="text-sm font-medium truncate">{item.name}</span>
              {item.path === "/sos" && sosBadge > 0 && (
                <span
                  className="ml-auto shrink-0 rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white"
                  aria-label={`${sosBadge} SOS mới`}
                >
                  {sosBadge}
                </span>
              )}
              {item.path === "/rescue-zone-management" && zoneBadge > 0 && (
                <span
                  className="ml-auto shrink-0 rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white"
                  aria-label={`${zoneBadge} khu vực mới`}
                >
                  {zoneBadge}
                </span>
              )}
              {item.path === "/account" && accountBadge > 0 && (
                <span
                  className="ml-auto shrink-0 rounded-full bg-blue-600 px-2 py-0.5 text-xs font-bold text-white"
                  aria-label={`${accountBadge} tài khoản mới`}
                >
                  {accountBadge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="px-5 pt-4 space-y-3 shrink-0">
        <div className="flex items-center gap-2 px-2 py-1.5 rounded-btn bg-emerald-500/10">
          <div className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
          <span className="text-emerald-400 text-xs font-medium">
            Hệ thống hoạt động
          </span>
        </div>

        <button
          onClick={handleLogout}
          className="flex items-center gap-2 w-full px-2 py-2 text-slate-400 hover:text-red-400 hover:bg-white/5 rounded-btn transition-colors"
        >
          <LogOut size={16} />
          <span className="text-sm">Đăng xuất</span>
        </button>
      </div>
    </div>
  );
}