import { useState, useEffect, useSyncExternalStore } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { Menu, Settings, User, ShieldAlert, Volume2, VolumeX } from "lucide-react";
import { api } from "../services/api";
import NotificationBell from "./NotificationBell";
import { alertSoundStore, setAlertSound } from "../utils/alertSound";

interface HeaderProps {
  onOpenSidebar?: (open?: boolean) => void;
}

const PAGE_TITLES: Record<string, string> = {
  "/dashboard": "Trang chủ",
  "/map": "Bản đồ hoạt động cứu hộ",
  "/sos": "Tất cả SOS",
  "/rescue-zone-management": "Quản lý khu vực",
  "/follow-the-rescue-team": "Đội cứu hộ",
  "/ai-crawler": "Thu thập tin",
  "/account": "Quản lý tài khoản",
  "/notification": "Thông báo",
  "/notification-broadcast": "Phát tin cảnh báo",
  "/report": "Báo cáo",
  "/password": "Đổi mật khẩu",
};

export default function Header({ onOpenSidebar }: HeaderProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const userName = localStorage.getItem("user_username") || "Admin";
  const userRole = localStorage.getItem("user_role") || "ADMIN";
  const { enabled: soundOn } = useSyncExternalStore(alertSoundStore.subscribe, alertSoundStore.getSnapshot);
  const [needReviewCount, setNeedReviewCount] = useState<number>(0);

  useEffect(() => {
    let active = true;
    const fetchNeedReview = async () => {
      if (document.hidden) return;
      try {
        const res = await api.sos.getAll({ need_review: 1, include_images: 0, limit: 1 });
        if (active && typeof res.data?.count === "number") {
          setNeedReviewCount(res.data.count);
        }
      } catch {
        // Bỏ qua nếu chưa đăng nhập hoặc lỗi mạng tạm thời
      }
    };
    fetchNeedReview();
    const timer = setInterval(fetchNeedReview, 30000);
    window.addEventListener("focus", fetchNeedReview);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", fetchNeedReview);
    };
  }, []);

  const getPageTitle = () => {
    if (location.pathname.startsWith("/details-rescue-zone/")) return "Chi tiết khu vực";
    return PAGE_TITLES[location.pathname] || "Trung Tâm Chỉ Huy Cứu Hộ";
  };

  return (
    <header className="sticky top-0 z-40 bg-white border-b border-slate-200 px-4 md:px-6">
      <div className="flex items-center justify-between h-14">
        {/* Left side */}
        <div className="flex min-w-0 items-center gap-3">
          <button
            className="lg:hidden p-2 -ml-2 rounded-btn text-slate-500 hover:bg-slate-100 transition-colors"
            onClick={() => onOpenSidebar?.(true)}
            aria-label="Mở menu"
          >
            <Menu size={20} />
          </button>
          <h1 className="truncate text-base md:text-lg font-semibold text-slate-900">
            {getPageTitle()}
          </h1>
        </div>

        {/* Right side */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button
            onClick={() => navigate("/sos?verify=NEED_REVIEW")}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-btn text-xs font-semibold border transition-colors ${
              needReviewCount > 0
                ? "bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100"
                : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
            }`}
            title="Xem danh sách SOS cần Admin xác minh"
          >
            <ShieldAlert size={14} className={needReviewCount > 0 ? "text-amber-600" : "text-slate-400"} />
            <span className="hidden md:inline">Cần xác minh</span>
            <span className={`px-1.5 py-0.5 rounded-full text-xs font-bold leading-none ${
              needReviewCount > 0 ? "bg-amber-600 text-white" : "bg-slate-200 text-slate-600"
            }`}>
              {needReviewCount}
            </span>
          </button>

          <button
            onClick={() => navigate("/password?mode=change")}
            className="btn-ghost flex items-center gap-1.5 text-xs"
          >
            <Settings size={14} />
            <span className="hidden sm:inline">Cài đặt</span>
          </button>

          <button
            type="button"
            onClick={() => void setAlertSound(!soundOn)}
            className="btn-ghost flex items-center justify-center"
            aria-pressed={soundOn}
            aria-label="Âm báo SOS mới"
            title={soundOn ? "Âm báo SOS mới: đang bật" : "Âm báo SOS mới: đang tắt"}
          >
            {soundOn ? <Volume2 size={18} aria-hidden="true" /> : <VolumeX size={18} aria-hidden="true" />}
          </button>

          <NotificationBell />

          <div className="hidden sm:block h-6 w-px bg-slate-200 mx-1" />

          <div className="hidden sm:flex items-center gap-2 pl-1">
            <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center">
              <User size={16} className="text-slate-500" />
            </div>
            <div className="hidden sm:block">
              <p className="text-sm font-medium text-slate-900 leading-tight">
                {userName}
              </p>
              <p className="text-xs text-slate-500 leading-tight">
                {userRole === "ADMIN" ? "Quản trị viên" : userRole}
              </p>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
