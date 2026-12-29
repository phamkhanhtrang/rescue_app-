import BleBadge from "./BleBadge";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle, X } from "lucide-react";
import { api } from "../services/api";
import { getEmergencyTypeLabel } from "../constants/symbols";
import { useSosRealtime } from "../hooks/useSosRealtime";
import { alertSoundStore, listenForAudioUnlock, playAlertSound } from "../utils/alertSound";
import { toast } from "../utils/feedback";
import { detectNewSos, mergeAlerts, type SosBaseline } from "../utils/sosAlerts";
import { isCriticalSos } from "../utils/sosStats";
import SOSDetailModal from "./SOSDetailModal";
import { useRefreshUnread } from "./unreadContext";

const POLL_MS = 15_000;
const FETCH_LIMIT = 50;
const MAX_ROWS = 3;

/** Báo SOS mới ở mọi trang admin và mở chi tiết ngay tại chỗ, không rời trang đang làm. */
export default function SosAlertHost() {
  const navigate = useNavigate();
  const refreshUnread = useRefreshUnread();
  const sound = useSyncExternalStore(alertSoundStore.subscribe, alertSoundStore.getSnapshot);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [openSosId, setOpenSosId] = useState<string | null>(null);
  const [arrivals, setArrivals] = useState(0);
  const popup = useRef<HTMLElement>(null);
  const baseline = useRef<SosBaseline | null>(null);
  const check = useRef<() => void>(() => {});

  useEffect(() => listenForAudioUnlock(), []);

  useEffect(() => {
    let active = true;
    let running = false;
    let queued = false;

    // Vẫn chạy khi tab bị ẩn: đó là lúc admin cần âm báo nhất.
    const run = async () => {
      if (running) {
        queued = true;
        return;
      }
      running = true;
      try {
        const { data } = await api.sos.getAll({ limit: FETCH_LIMIT });
        if (!active || !Array.isArray(data?.results)) return;
        const result = detectNewSos(baseline.current, data.results);
        baseline.current = result.baseline;
        setAlerts((current) => (current.length || result.fresh.length ? mergeAlerts(current, result.fresh, data.results) : current));
        if (result.fresh.length) {
          playAlertSound();
          setArrivals((count) => count + 1);
          refreshUnread("sos");
        }
      } catch {
        // Mất mạng tạm thời: giữ nguyên, lần sau so lại với cùng mốc nên không sót tin.
      } finally {
        running = false;
        if (queued && active) {
          queued = false;
          void run();
        }
      }
    };

    check.current = () => void run();
    void run();
    const timer = window.setInterval(run, POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [refreshUnread]);

  // Popup nằm dưới các hộp thoại để không che nút của chúng; đang bị che thì báo thêm bằng toast.
  useEffect(() => {
    if (!arrivals || !popup.current) return;
    const { left, top, width, height } = popup.current.getBoundingClientRect();
    const onTop = document.elementFromPoint(left + width / 2, top + height / 2);
    if (!popup.current.contains(onTop)) toast.info("Có SOS mới. Đóng hộp thoại này để xem.");
  }, [arrivals]);

  useSosRealtime(() => check.current());

  const removeAlert = (id: string) => setAlerts((current) => current.filter((sos) => sos.id !== id));
  const view = (id: string) => {
    removeAlert(id);
    setOpenSosId(id);
  };

  return (
    <>
      {alerts.length > 0 && (
        <section
          ref={popup}
          role="alert"
          aria-label="SOS mới"
          className="fixed bottom-4 right-4 z-[9000] w-[calc(100vw-2rem)] max-w-sm overflow-hidden rounded-card border border-slate-200 border-l-4 border-l-red-600 bg-white shadow-xl"
        >
          <div className="flex items-center gap-2 px-4 pt-3">
            <AlertTriangle size={18} className="shrink-0 text-red-600" aria-hidden="true" />
            <h2 className="flex-1 text-sm font-bold text-slate-900">
              {alerts.length === 1 ? "SOS mới" : `${alerts.length} SOS mới`}
            </h2>
            <button
              type="button"
              aria-label="Đóng thông báo SOS mới"
              onClick={() => setAlerts([])}
              className="shrink-0 rounded p-1 text-slate-400 hover:text-slate-700"
            >
              <X size={16} />
            </button>
          </div>

          <ul className="divide-y divide-slate-100 px-4">
            {alerts.slice(0, MAX_ROWS).map((sos) => (
              <li key={sos.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1 text-sm">
                  <p className="truncate font-semibold text-slate-900">
                    <BleBadge sos={sos} />{sos.contact_name || sos.citizen_name || "Người dân ẩn danh"}
                  </p>
                  <p className="line-clamp-2 break-words text-slate-600">
                    {sos.address || "Chưa có địa chỉ, xem vị trí trong chi tiết"}
                  </p>
                  <p className="text-xs text-slate-500">
                    {isCriticalSos(sos) && <span className="font-semibold text-red-700">Khẩn cấp · </span>}
                    {sos.people_count || 1} người
                    {sos.emergency_type && ` · ${getEmergencyTypeLabel(sos.emergency_type)}`}
                  </p>
                </div>
                <button type="button" onClick={() => view(sos.id)} className="btn-primary shrink-0 whitespace-nowrap text-xs">
                  Xem ngay
                </button>
              </li>
            ))}
          </ul>

          {alerts.length > MAX_ROWS && (
            <button
              type="button"
              onClick={() => {
                setAlerts([]);
                navigate("/sos");
              }}
              className="w-full border-t border-slate-100 px-4 py-2.5 text-left text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Xem thêm {alerts.length - MAX_ROWS} SOS mới khác
            </button>
          )}
          {sound.enabled && !sound.unlocked && (
            <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
              Âm báo chưa phát được. Bấm vào trang một lần để bật tiếng.
            </p>
          )}
        </section>
      )}

      <SOSDetailModal
        sosId={openSosId}
        isOpen={Boolean(openSosId)}
        onClose={() => setOpenSosId(null)}
        onViewed={removeAlert}
      />
    </>
  );
}
