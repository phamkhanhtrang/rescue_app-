import React, { useState, useEffect, useMemo, useCallback, Component } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../services/api";
import { apiErrorMessage } from "../utils/apiError";
import { confirmDialog, toast } from "../utils/feedback";
import {
  X,
  Phone,
  MapPin,
  Users,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Shield,
  Navigation,
  UserPlus,
  ExternalLink,
  Mail,
  Truck,
  Check,
  Copy,
  Activity,
  RefreshCw, LifeBuoy,
} from "lucide-react";

export interface TeamDetailModalProps {
  isOpen: boolean;
  teamId?: string | null;
  team?: any | null;
  onClose: () => void;
  onLocate?: (team: any) => void;
  onAssign?: (team: any) => void;
}

const MISSION_STATUS_LABELS: Record<string, string> = {
  PENDING_ACCEPTANCE: "Chờ đội tiếp nhận",
  ACCEPTED: "Đã nhận nhiệm vụ",
  ON_MY_WAY: "Đang di chuyển",
  ACTIVE: "Đang hoạt động cứu hộ",
  NEEDS_HELP: "Cần chi viện",
};

const SPECIALTY_LABELS: Record<string, string> = {
  SEARCH_RESCUE: "Tìm kiếm & Cứu nạn",
  MEDICAL: "Y tế cấp cứu",
  LOGISTICS: "Hậu cần & Tiếp tế",
  COMMAND: "Chỉ huy hoạt động cứu hộ",
};

// Hàm tính khoảng cách Haversine giữa 2 tọa độ GPS (trả về km)
const calculateDistanceKm = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    0.5 -
    Math.cos(dLat) / 2 +
    (Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      (1 - Math.cos(dLon))) /
    2;
  return R * 2 * Math.asin(Math.sqrt(a));
};

type SupplyKey = "water" | "medicine" | "rice" | "food" | "life_jacket";

interface SupplyMeta {
  id: SupplyKey;
  label: string;
  unit: string;
  initial: number;
}

const SUPPLIES: Record<SupplyKey, SupplyMeta> = {
  water: { id: "water", label: "Nước uống", unit: "thùng", initial: 0 },
  medicine: { id: "medicine", label: "Thuốc men", unit: "hộp", initial: 0 },
  rice: { id: "rice", label: "Lúa gạo/muối", unit: "bao", initial: 0 },
  food: { id: "food", label: "Thực phẩm/mì", unit: "thùng", initial: 0 },
  life_jacket: { id: "life_jacket", label: "Áo phao", unit: "cái", initial: 0 },
};

// Dùng khi cần render danh sách form chọn/nhập số lượng (map / select)
const SUPPLIES_LIST: SupplyMeta[] = Object.values(SUPPLIES);

// ── Helper phòng vệ dữ liệu an toàn ───────────────────────────────────────
const toSafeString = (val: any, fallback = ""): string => {
  if (val === null || val === undefined) return fallback;
  if (typeof val === "string") return val;
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  if (typeof val === "object") {
    return val.name || val.title || val.label || val.unit_name || val.full_name || fallback;
  }
  return String(val);
};

type WrongZoneEvidenceData = {
  assigned_zone_name?: unknown;
  actual_zone_name?: unknown;
  distance_to_actual_km?: unknown;
  distance_to_assigned_km?: unknown;
  lat?: unknown;
  lng?: unknown;
};

const evidenceNumber = (value: unknown): number | null => {
  if (typeof value !== "number" && (typeof value !== "string" || !value.trim())) {
    return null;
  }
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

const evidenceDistanceFormat = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 2 });

const formatEvidenceDistance = (value: unknown): string => {
  const distance = evidenceNumber(value);
  return distance !== null && distance >= 0
    ? `${evidenceDistanceFormat.format(distance)} km`
    : "Chưa có dữ liệu";
};

const formatEvidenceZoneName = (value: unknown): string =>
  (typeof value === "string" && value.trim()) || "Chưa có dữ liệu";

function WrongZoneEvidence({ evidence }: { evidence?: WrongZoneEvidenceData | null }) {
  const lat = evidenceNumber(evidence?.lat);
  const lng = evidenceNumber(evidence?.lng);
  const coordinates = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { lat, lng }
    : null;
  const rows = [
    { label: "Vùng được phân công", value: formatEvidenceZoneName(evidence?.assigned_zone_name) },
    { label: "Vùng ghi nhận thực tế", value: formatEvidenceZoneName(evidence?.actual_zone_name) },
    { label: "Khoảng cách đến vùng thực tế", value: formatEvidenceDistance(evidence?.distance_to_actual_km) },
    { label: "Khoảng cách đến vùng phân công", value: formatEvidenceDistance(evidence?.distance_to_assigned_km) },
  ];

  return (
    <div className="mt-2 rounded-lg border border-slate-200/70 bg-white/70 px-3 py-2.5 text-xs">
      <p className="mb-2 font-bold text-slate-800">Bằng chứng</p>
      <dl className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
        {rows.map(({ label, value }) => (
          <div key={label} className="min-w-0">
            <dt className="text-slate-500">{label}</dt>
            <dd className="mt-0.5 break-words font-semibold text-slate-800">{value}</dd>
          </div>
        ))}
        <div className="mt-1 border-t border-slate-200 pt-2 sm:col-span-2">
          <dt className="text-slate-500">Tọa độ GPS</dt>
          <dd className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
            {coordinates ? (
              <>
                <span className="font-mono text-slate-800">
                  {coordinates.lat.toFixed(6)}, {coordinates.lng.toFixed(6)}
                </span>
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${coordinates.lat},${coordinates.lng}`)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 font-semibold text-blue-700 hover:bg-blue-100"
                >
                  <MapPin size={13} aria-hidden="true" />
                  Xem bản đồ
                </a>
              </>
            ) : (
              <span className="text-slate-600">Chưa có tọa độ</span>
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}

const formatEvidenceDuration = (value: unknown): string => {
  const seconds = evidenceNumber(value);
  if (seconds === null || seconds < 0) return "Chưa có dữ liệu";
  const rounded = Math.round(seconds);
  if (rounded < 60) return `${rounded} giây`;
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return secs > 0 ? `${mins} phút ${secs} giây` : `${mins} phút`;
};

const formatEvidenceSpeed = (value: unknown): string => {
  const speed = evidenceNumber(value);
  return speed !== null && speed >= 0
    ? `${evidenceDistanceFormat.format(speed)} km/h`
    : "Chưa có dữ liệu";
};

function EvidenceCoordsRow({ label, latVal, lngVal }: { label: string; latVal: unknown; lngVal: unknown }) {
  const lat = evidenceNumber(latVal);
  const lng = evidenceNumber(lngVal);
  const coords = lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { lat, lng }
    : null;
  return (
    <div className="mt-1 border-t border-slate-200 pt-2 sm:col-span-2">
      <dt className="text-slate-500">{label}</dt>
      <dd className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
        {coords ? (
          <>
            <span className="font-mono text-slate-800">
              {coords.lat.toFixed(6)}, {coords.lng.toFixed(6)}
            </span>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${coords.lat},${coords.lng}`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 font-semibold text-blue-700 hover:bg-blue-100"
            >
              <MapPin size={13} aria-hidden="true" />
              Xem bản đồ
            </a>
          </>
        ) : (
          <span className="text-slate-600">Chưa có tọa độ</span>
        )}
      </dd>
    </div>
  );
}

function AnomalyEvidence({ type, evidence }: { type: string; evidence?: Record<string, any> | null }) {
  if (type === "WRONG_ZONE") {
    return <WrongZoneEvidence evidence={evidence} />;
  }

  const ev = evidence || {};
  let rows: { label: string; value: string; fullWidth?: boolean }[] = [];
  let extraContent: React.ReactNode = null;

  if (type === "GPS_SPOOF") {
    rows = [
      { label: "Quãng đường di chuyển", value: formatEvidenceDistance(ev.distance_km) },
      { label: "Thời gian chênh lệch", value: formatEvidenceDuration(ev.delta_seconds) },
      { label: "Tốc độ ước tính", value: formatEvidenceSpeed(ev.speed_kmh) },
      { label: "Ngưỡng cảnh báo", value: formatEvidenceSpeed(ev.threshold_kmh) },
    ];
    extraContent = (
      <>
        <EvidenceCoordsRow label="Tọa độ cũ" latVal={ev.prev_lat} lngVal={ev.prev_lng} />
        <EvidenceCoordsRow label="Tọa độ mới" latVal={ev.new_lat} lngVal={ev.new_lng} />
      </>
    );
  } else if (type === "ABANDONED_MISSION") {
    const prevStatus = typeof ev.previous_status === "string"
      ? (MISSION_STATUS_LABELS[ev.previous_status] || ev.previous_status)
      : "Chưa có dữ liệu";
    rows = [
      { label: "Vùng nhiệm vụ", value: formatEvidenceZoneName(ev.zone_name) },
      { label: "Trạng thái trước khi rút", value: prevStatus },
      ...(ev.reason ? [{ label: "Lý do rút lui / bàn giao", value: String(ev.reason), fullWidth: true }] : []),
    ];
  } else if (type === "ACCEPTANCE_TIMEOUT") {
    rows = [
      { label: "Vùng nhiệm vụ", value: formatEvidenceZoneName(ev.zone_name) },
      { label: "Trạng thái trực", value: ev.is_on_duty === true ? "Đang bật trực" : ev.is_on_duty === false ? "Không trực" : "Chưa có dữ liệu" },
      { label: "Thời gian đã chờ", value: formatEvidenceDuration(ev.waited_seconds) },
      { label: "Thời gian quy định", value: formatEvidenceDuration(ev.timeout_seconds) },
    ];
  } else if (type === "LOW_ACCEPTANCE") {
    const count = evidenceNumber(ev.consecutive_timeouts);
    const threshold = evidenceNumber(ev.threshold);
    rows = [
      { label: "Số lần quá hạn liên tiếp", value: count !== null ? `${count} lần` : "Chưa có dữ liệu" },
      { label: "Ngưỡng gắn cờ cảnh báo", value: threshold !== null ? `${threshold} lần liên tiếp` : "Chưa có dữ liệu" },
    ];
  } else {
    rows = Object.entries(ev).map(([key, val]) => ({
      label: key,
      value: val === null || val === undefined ? "Chưa có dữ liệu" : typeof val === "object" ? JSON.stringify(val) : String(val),
    }));
  }

  return (
    <div className="mt-2 rounded-lg border border-slate-200/70 bg-white/70 px-3 py-2.5 text-xs">
      <p className="mb-2 font-bold text-slate-800">Bằng chứng</p>
      <dl className="grid grid-cols-1 gap-x-3 gap-y-2 sm:grid-cols-2">
        {rows.map(({ label, value, fullWidth }) => (
          <div key={label} className={fullWidth ? "min-w-0 sm:col-span-2" : "min-w-0"}>
            <dt className="text-slate-500">{label}</dt>
            <dd className="mt-0.5 break-words font-semibold text-slate-800">{value}</dd>
          </div>
        ))}
        {extraContent}
      </dl>
    </div>
  );
}

const toSafeDateString = (val: any, includeTime = false): string => {
  if (!val) return "N/A";
  try {
    const d = new Date(val);
    if (isNaN(d.getTime())) return "N/A";
    return includeTime
      ? d.toLocaleString("vi-VN", {
        hour: "2-digit",
        minute: "2-digit",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      })
      : d.toLocaleDateString("vi-VN", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
  } catch {
    return "N/A";
  }
};

// ── Error Boundary bảo vệ Modal chống crash toàn ứng dụng ─────────────────
interface ErrorBoundaryState {
  hasError: boolean;
}

class TeamDetailErrorBoundary extends Component<
  { children: React.ReactNode; onClose: () => void },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: any, errorInfo: any) {
    console.error("TeamDetailModal caught an error:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in">
          <div className="bg-white rounded-3xl p-6 max-w-md w-full text-center shadow-2xl border border-red-200 space-y-4">
            <div className="w-12 h-12 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto text-2xl">
              <AlertTriangle size={24} aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Không thể hiển thị chi tiết đội này
              </h3>
              <p className="text-xs text-slate-500 mt-1">
                Dữ liệu của đội cứu hộ này chưa đồng bộ đủ trường hoặc gặp sự cố định dạng. Hệ thống đã bảo vệ ứng dụng không bị gián đoạn.
              </p>
            </div>
            <div className="pt-2">
              <button
                onClick={this.props.onClose}
                className="px-5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer"
              >
                Đóng lại
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function TeamDetailModalContent({
  isOpen,
  teamId,
  team: initialTeam,
  onClose,
  onLocate,
  onAssign,
}: TeamDetailModalProps) {
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState<"profile" | "history">("profile");
  const [loading, setLoading] = useState(false);
  const [teamData, setTeamData] = useState<any>(initialTeam || null);
  const [resourceData, setResourceData] = useState<any>(null);
  const [activeMission, setActiveMission] = useState<any>(null);
  const [zonesList, setZonesList] = useState<any[]>([]);

  // Lịch sử nhiệm vụ
  const [history, setHistory] = useState<any[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);

  // Lịch sử dấu hiệu bất thường & khóa tài khoản
  const [anomalyLogs, setAnomalyLogs] = useState<any[]>([]);
  const [banReason, setBanReason] = useState("");
  const [showBanBox, setShowBanBox] = useState(false);
  const [banSubmitting, setBanSubmitting] = useState(false);

  // Copy feedback
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);

  const targetId = useMemo(() => {
    const raw = teamId ?? initialTeam?.id ?? initialTeam?.rescuer ?? null;
    return raw !== null && raw !== undefined ? String(raw).trim() : null;
  }, [teamId, initialTeam]);

  // Load đầy đủ thông tin đội khi mở modal
  const fetchFullData = useCallback(async (signal: AbortSignal) => {
    if (!targetId) return;
    setLoading(true);
    try {
      const [rescuersRes, resourcesRes, missionsRes, zonesRes, anomaliesRes] = await Promise.all([
        api.rescuers.getAll().catch(() => ({ data: [] })),
        api.resources.getAll().catch(() => ({ data: [] })),
        api.missions.getAll({ rescuer_id: targetId, active: true }).catch(() => ({ data: [] })),
        api.zones.getAll().catch(() => ({ data: [] })),
        api.anomalies.getAll({ rescuer_id: targetId }).catch(() => ({ data: { results: [] } })),
      ]);

      if (signal.aborted) return;
      const fetchedAnomalies = Array.isArray(anomaliesRes?.data?.results) ? anomaliesRes.data.results : [];
      setAnomalyLogs(fetchedAnomalies);

      const rescuers = Array.isArray(rescuersRes?.data?.results)
        ? rescuersRes.data.results
        : Array.isArray(rescuersRes?.data)
          ? rescuersRes.data
          : [];
      const resources = Array.isArray(resourcesRes?.data?.results)
        ? resourcesRes.data.results
        : Array.isArray(resourcesRes?.data)
          ? resourcesRes.data
          : [];
      const missions = Array.isArray(missionsRes?.data?.results)
        ? missionsRes.data.results
        : Array.isArray(missionsRes?.data)
          ? missionsRes.data
          : [];
      const zones = Array.isArray(zonesRes?.data?.results)
        ? zonesRes.data.results
        : Array.isArray(zonesRes?.data)
          ? zonesRes.data
          : [];

      setZonesList(zones);

      // Tìm thông tin Rescuer theo ID
      const foundRescuer = rescuers.find(
        (r: any) =>
          String(r.id) === targetId ||
          String(r.rescuer) === targetId ||
          (r.user && String(r.user) === targetId)
      );

      // Nếu đã có initialTeam và có profile thì gộp lại (giữ lại computed nếu có)
      const mergedTeam = foundRescuer
        ? { ...(initialTeam || {}), ...foundRescuer, computed: initialTeam?.computed }
        : initialTeam || { id: targetId };
      setTeamData(mergedTeam);

      // Tìm Resource tương ứng
      const foundResource = resources.find((res: any) => {
        const resRescuerId =
          typeof res.rescuer === "object" ? String(res.rescuer?.id) : String(res.rescuer);
        return (
          resRescuerId === targetId ||
          (mergedTeam?.id && resRescuerId === String(mergedTeam.id))
        );
      });
      setResourceData(foundResource || initialTeam?.computed?.resource || null);

      // Tìm Active Mission
      const foundActiveMission = missions.find((m: any) => {
        const mRescuerId =
          typeof m.rescuer === "object" ? String(m.rescuer?.id) : String(m.rescuer);
        return (
          mRescuerId === targetId &&
          ["PENDING_ACCEPTANCE", "ACCEPTED", "ON_MY_WAY", "ACTIVE", "NEEDS_HELP"].includes(
            m.status
          )
        );
      });
      const mission = foundActiveMission || initialTeam?.computed?.activeMission || null;
      const detail = mission?.id ? await api.missions.getDetail(String(mission.id), signal).catch(() => null) : null;
      if (!signal.aborted) {
        const currentMission = detail?.data || mission;
        setActiveMission(["COMPLETED", "CANCELLED"].includes(currentMission?.status) ? null : currentMission);
      }
    } catch (err) {
      if (!signal.aborted) console.error("Lỗi tải chi tiết đội cứu hộ:", err);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [targetId, initialTeam]);

  useEffect(() => {
    if (!isOpen) return;
    const controller = new AbortController();
    setActiveTab("profile");
    setHistoryLoaded(false);
    setHistory([]);
    if (initialTeam) {
      setTeamData(initialTeam);
      setResourceData(initialTeam.computed?.resource || null);
    }
    setActiveMission(initialTeam?.computed?.activeMission || null);
    void fetchFullData(controller.signal);
    return () => controller.abort();
  }, [isOpen, initialTeam, fetchFullData]);

  // Tải lịch sử nhiệm vụ khi chuyển tab
  useEffect(() => {
    if (isOpen && activeTab === "history" && !historyLoaded && targetId) {
      setHistoryLoading(true);
      api.missions
        .getHistory(targetId)
        .then((resp) => {
          const data = resp?.data ?? resp;
          const list = Array.isArray(data)
            ? data
            : Array.isArray(data?.results)
              ? data.results
              : [];
          setHistory(list);
          setHistoryLoaded(true);
        })
        .catch((err) => {
          console.error("Lỗi tải lịch sử cứu hộ:", err);
          setHistory([]);
        })
        .finally(() => setHistoryLoading(false));
    }
  }, [isOpen, activeTab, historyLoaded, targetId]);

  if (!isOpen) return null;

  // Dữ liệu an toàn tuyệt đối
  const profile = teamData?.rescuer_profile || {};
  const computed = teamData?.computed || {};
  const resource = resourceData || computed?.resource || null;
  const emergencySupportNote = toSafeString(activeMission?.outcome_note)
    .replace(/^\[CẦN CHI VIỆN KHẨN CẤP\]:\s*/, "").trim();
  const supportRequests = Array.isArray(activeMission?.support_requests) ? activeMission.support_requests : [];

  const rawFullName = teamData?.full_name || teamData?.rescuer_name || profile?.full_name;
  const fullName = toSafeString(rawFullName, "Cứu hộ viên");

  const rawUnitName = profile?.unit_name || teamData?.name || fullName;
  const unitName = toSafeString(rawUnitName, fullName || "Đội Cứu Hộ");

  const specialty = toSafeString(profile?.specialty || teamData?.type, "SEARCH_RESCUE");
  const specialtyLabel = SPECIALTY_LABELS[specialty] || specialty || "Cứu hộ tổng hợp";

  const rawPhone = teamData?.phone || profile?.phone || teamData?.rescuer_phone;
  const phone = toSafeString(rawPhone, "");

  const email = toSafeString(teamData?.email, "");
  const idNumber = toSafeString(profile?.id_number || teamData?.id_number, "Chưa cập nhật");
  const rank = toSafeString(profile?.rank, "Hạng 1");
  const isOnDuty = Boolean(profile?.is_on_duty);
  const isActive = teamData?.is_active !== false;

  // GPS an toàn
  const rawLat = Number(computed?.lat ?? profile?.current_lat ?? teamData?.current_lat);
  const rawLng = Number(computed?.lng ?? profile?.current_lng ?? teamData?.current_lng);
  const hasGps = !isNaN(rawLat) && !isNaN(rawLng) && rawLat !== 0 && rawLng !== 0;

  // Trạng thái hoạt động cứu hộ
  let computedStatus = toSafeString(computed?.status, "");
  if (!computedStatus) {
    if (activeMission) {
      if (activeMission.status === "NEEDS_HELP") computedStatus = "Cần hỗ trợ";
      else if (activeMission.status === "ACTIVE") computedStatus = "Đang cứu hộ";
      else computedStatus = "Đang di chuyển";
    } else {
      computedStatus = isOnDuty ? "Sẵn sàng" : "Tạm ngừng hỗ trợ";
    }
  }

  // Vùng phân công an toàn
  const rawAssignedZone =
    computed?.assignedZoneName ||
    activeMission?.zone_name ||
    (teamData?.zone && teamData.zone !== "—" ? teamData.zone : null);
  const assignedZoneName = toSafeString(rawAssignedZone, "");

  const rawAssignedZoneId =
    computed?.assignedZoneId ||
    (typeof activeMission?.zone === "object" ? activeMission?.zone?.id : activeMission?.zone);
  const assignedZoneId =
    typeof rawAssignedZoneId === "object" ? rawAssignedZoneId?.id : rawAssignedZoneId;

  // Vùng hiện tại (tự tính từ zonesList + GPS, fallback về computed.currentZone)
  let computedCurrentZone: any = computed?.currentZone || null;
  let computedMinDistance = Number(computed?.minDistance);

  if (hasGps && zonesList.length > 0) {
    let closest: any = null;
    let bestDist = Infinity;
    zonesList.forEach((z: any) => {
      const zLat = parseFloat(z.location_lat);
      const zLng = parseFloat(z.location_lng);
      if (!isNaN(zLat) && !isNaN(zLng)) {
        const dist = calculateDistanceKm(rawLat, rawLng, zLat, zLng);
        if (dist < bestDist) {
          bestDist = dist;
          closest = z;
        }
      }
    });
    if (closest) {
      const zoneRadiusKm = Math.max(3, (Number(closest.radius_meters) || 0) / 1000);
      computedCurrentZone = bestDist <= zoneRadiusKm ? closest : null;
      computedMinDistance = bestDist;
    }
  }

  const rawCurrentZone = computedCurrentZone?.name || computedCurrentZone;
  const currentZoneName = toSafeString(rawCurrentZone, "");
  const minDistance = computedMinDistance;

  // Cảnh báo an toàn
  const anomalies: any[] = Array.isArray(computed?.anomalies) ? computed.anomalies : [];

  const handleResolveAnomaly = async (anomaly: any) => {
    const anomalyId = anomaly.id;
    const accepted = await confirmDialog({
      title: "Đánh dấu cảnh báo đã xử lý?",
      message: "Đội cứu hộ sẽ nhận một thông báo nhắc nhở từ chỉ huy về việc này.",
      details: [
        { label: "Cảnh báo", value: toSafeString(anomaly.anomaly_type_display || anomaly.anomaly_type) },
        { label: "Nội dung", value: toSafeString(anomaly.description) },
      ],
      confirmLabel: "Đã xử lý",
    });
    if (!accepted) return;
    try {
      await api.anomalies.resolve(anomalyId, "Admin đã xác minh trên chi tiết đội");
      setAnomalyLogs((prev) =>
        prev.map((a) => (a.id === anomalyId ? { ...a, is_resolved: true } : a))
      );
    } catch (err) {
      toast.error(`Chưa lưu được. ${apiErrorMessage(err)}`);
    }
  };

  const handleBanAccount = async () => {
    if (!targetId || !banReason.trim()) return;
    setBanSubmitting(true);
    try {
      await api.accounts.ban(targetId, banReason.trim());
      setTeamData((prev: any) => (prev ? { ...prev, is_active: false } : prev));
      setShowBanBox(false);
      setBanReason("");
    } catch (err) {
      console.error("Lỗi khóa tài khoản:", err);
    } finally {
      setBanSubmitting(false);
    }
  };

  const handleCopyPhone = () => {
    if (!phone) return;
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(phone);
      setCopiedPhone(true);
      setTimeout(() => setCopiedPhone(false), 2000);
    }
  };

  const handleCopyEmail = () => {
    if (!email) return;
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(email);
      setCopiedEmail(true);
      setTimeout(() => setCopiedEmail(false), 2000);
    }
  };

  const renderStatusBadge = (status: string) => {
    let bg = "bg-slate-100 text-slate-700 border-slate-200";
    let dot = "bg-slate-400";
    let pulse = false;

    if (status === "Cần hỗ trợ") {
      bg = "bg-red-50 text-red-700 border-red-200";
      dot = "bg-red-600";
      pulse = true;
    } else if (status === "Đang cứu hộ") {
      bg = "bg-amber-50 text-amber-700 border-amber-200";
      dot = "bg-amber-500";
    } else if (status === "Đang di chuyển" || status === "MOVING") {
      bg = "bg-blue-50 text-blue-700 border-blue-200";
      dot = "bg-blue-600";
    } else if (status === "Sẵn sàng" || status === "AVAILABLE") {
      bg = "bg-emerald-50 text-emerald-700 border-emerald-200";
      dot = "bg-emerald-500";
    }

    return (
      <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold border ${bg}`}>
        <span className={`w-2 h-2 rounded-full ${dot} ${pulse ? "animate-pulse" : ""}`}></span>
        <span>{status}</span>
      </span>
    );
  };

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto animate-in fade-in">
      <div className="w-full max-w-4xl bg-white rounded-3xl shadow-2xl border border-slate-100 overflow-hidden my-6 flex flex-col max-h-[90vh]">
        {/* Header Modal */}
        <div className="p-6 bg-slate-900 text-white relative shrink-0">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-white/10 backdrop-blur border border-white/20 flex items-center justify-center text-2xl shadow-inner shrink-0">
                <LifeBuoy size={24} aria-hidden="true" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-xl font-bold tracking-tight text-white">
                    {unitName}
                  </h3>
                  <span className="bg-blue-500/20 text-blue-300 border border-blue-400/30 text-xs font-bold px-2 py-0.5 rounded-full">
                    {specialtyLabel}
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1 flex items-center gap-2">
                  <span>Chỉ huy: <b className="text-white">{fullName}</b></span>
                  <span>•</span>
                  <span>Cấp bậc: <b className="text-white">{rank}</b></span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="hidden sm:block">
                {renderStatusBadge(computedStatus)}
              </div>
              <button
                onClick={onClose}
                className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition cursor-pointer"
                title="Đóng"
              >
                <X size={18} />
              </button>
            </div>
          </div>

          <div className="sm:hidden mt-3">
            {renderStatusBadge(computedStatus)}
          </div>

          {/* Tab Navigation */}
          <div className="flex gap-2 mt-5 border-t border-white/10 pt-3">
            <button
              onClick={() => setActiveTab("profile")}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${activeTab === "profile"
                ? "bg-white text-slate-900 shadow-sm"
                : "bg-white/5 hover:bg-white/10 text-slate-300"
                }`}
            >
              <Shield size={14} />
              <span>Hồ sơ & Năng lực Hoạt động cứu hộ</span>
            </button>
            <button
              onClick={() => setActiveTab("history")}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-2 cursor-pointer ${activeTab === "history"
                ? "bg-white text-slate-900 shadow-sm"
                : "bg-white/5 hover:bg-white/10 text-slate-300"
                }`}
            >
              <Clock size={14} />
              <span>Lịch sử Nhiệm vụ</span>
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 bg-[#F8FAFC]">
          {loading && !teamData ? (
            <div className="py-16 text-center">
              <RefreshCw size={28} className="animate-spin text-blue-600 mx-auto mb-2" />
              <p className="text-xs font-semibold text-slate-500">Đang tải hồ sơ dữ liệu đội...</p>
            </div>
          ) : activeTab === "profile" ? (
            <>
              {/* Cảnh báo hoạt động cứu hộ nếu có */}
              {anomalies.length > 0 && (
                <div className="bg-red-50 border border-red-200 p-4 rounded-2xl animate-in fade-in">
                  <div className="flex items-center gap-2 text-red-800 font-bold text-sm">
                    <AlertTriangle size={18} className="text-red-600 shrink-0" />
                    <span>Phát hiện bất thường hoạt động cứu hộ</span>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {anomalies.map((anom: any, i: number) => {
                        const text =
                          typeof anom === "object"
                            ? anom.title || anom.desc || anom.label || anom.name || JSON.stringify(anom)
                            : String(anom);
                        return (
                          <span
                            key={i}
                            className="px-2.5 py-1 rounded-lg bg-red-100 text-red-800 font-bold text-xs border border-red-200"
                          >
                            {text}
                          </span>
                        );
                      })}
                    </div>
                  </div>

                </div>
              )}

              {/* 4 Khối thông tin */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {/* Khối 1: Thông tin Chỉ huy & Tài khoản */}
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
                  <div className="flex items-center gap-2 pb-3 mb-3 border-b border-slate-100 text-slate-800 font-bold text-xs">
                    <Users size={16} className="text-blue-600" />
                    <span>Chỉ huy & Tài khoản</span>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 font-semibold">Chỉ huy trưởng:</span>
                      <span className="font-bold text-slate-800">{fullName}</span>
                    </div>

                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 font-semibold">Số điện thoại:</span>
                      {phone ? (
                        <div className="flex items-center gap-2">
                          <a
                            href={`tel:${phone}`}
                            className="font-bold text-blue-600 hover:underline flex items-center gap-1"
                          >
                            <Phone size={12} />
                            <span>{phone}</span>
                          </a>
                          <button
                            onClick={handleCopyPhone}
                            className="text-slate-400 hover:text-slate-700 p-1 rounded hover:bg-slate-100 transition cursor-pointer"
                            title="Sao chép SĐT"
                          >
                            {copiedPhone ? <Check size={12} className="text-green-600" /> : <Copy size={12} />}
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-400 italic">Chưa cập nhật</span>
                      )}
                    </div>

                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 font-semibold">Email:</span>
                      {email ? (
                        <div className="flex items-center gap-2">
                          <a
                            href={`mailto:${email}`}
                            className="font-bold text-slate-700 hover:text-blue-600 truncate max-w-[180px]"
                            title={email}
                          >
                            {email}
                          </a>
                          <button
                            onClick={handleCopyEmail}
                            className="text-slate-400 hover:text-slate-700 p-1 rounded hover:bg-slate-100 transition cursor-pointer"
                            title="Sao chép Email"
                          >
                            {copiedEmail ? <Check size={12} className="text-green-600" /> : <Copy size={12} />}
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-400 italic">Chưa có</span>
                      )}
                    </div>

                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 font-semibold">Số CCCD / CMND:</span>
                      <span className="font-bold text-slate-800 font-mono">
                        {idNumber}
                      </span>
                    </div>

                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 font-semibold">Trực ban hoạt động cứu hộ:</span>
                      <span className={`font-bold px-2 py-0.5 rounded text-xs ${isOnDuty ? "bg-green-100 text-green-700" : "bg-slate-100 text-slate-600"
                        }`}>
                        {isOnDuty ? "Sẵn sàng hỗ trợ" : "Tạm ngừng hỗ trợ"}
                      </span>
                    </div>

                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 font-semibold">Trạng thái tài khoản:</span>
                      <span className="font-bold text-emerald-600 flex items-center gap-1">
                        <CheckCircle2 size={13} />
                        <span>{isActive ? "Hoạt động bình thường" : "Tạm khóa"}</span>
                      </span>
                    </div>

                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 font-semibold">Ngày tham gia:</span>
                      <span className="text-slate-600">
                        {toSafeDateString(teamData?.created_at, false)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Khối 2: Năng lực Nguồn lực & Phương tiện */}
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
                  <div className="flex items-center gap-2 pb-3 mb-3 border-b border-slate-100 text-slate-800 font-bold text-xs">
                    <Truck size={16} className="text-emerald-600" />
                    <span>Năng lực & Nguồn lực Đội</span>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 font-semibold">Quân số thành viên:</span>
                      <span className="font-bold text-slate-800">
                        {resource?.number_staff ? `${resource.number_staff} cán bộ / chiến sĩ` : <span className="text-slate-400 italic">Chưa khai báo</span>}
                      </span>
                    </div>

                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 font-semibold">Phương tiện cơ động:</span>
                      <span className="font-bold text-slate-800">
                        {resource?.vehicle_type ? (
                          `${resource.vehicle_count || 1} x ${toSafeString(resource.vehicle_type)}`
                        ) : (
                          <span className="text-slate-400 italic">Chưa cập nhật phương tiện</span>
                        )}
                      </span>
                    </div>

                    <div>
                      <span className="text-slate-400 font-semibold block mb-1">Vật tư & Trang thiết bị cứu trợ:</span>
                      <div className="bg-slate-50 p-2.5 rounded-xl text-slate-700 font-medium leading-relaxed border border-slate-100">
                        {(() => {
                          const supplies = resource?.supplies;
                          if (!supplies) return "Chưa cập nhật danh mục vật tư chi tiết.";
                          if (typeof supplies === "string") return supplies;
                          if (Array.isArray(supplies)) {
                            return supplies
                              .map((s: any) => {
                                if (typeof s === "object" && s !== null) {
                                  if (s.label && s.quantity !== undefined) {
                                    return `${s.label}: ${s.quantity}${s.unit ? ` ${s.unit}` : ""}`;
                                  }
                                  return s.name || s.item || s.title || JSON.stringify(s);
                                }
                                const meta = SUPPLIES[s as SupplyKey];
                                return meta ? meta.label : String(s);
                              })
                              .join(", ");
                          }
                          if (typeof supplies === "object") {
                            const items = Object.entries(supplies)
                              .filter(([, qty]) => typeof qty === "number" && qty > 0)
                              .map(([key, qty]) => {
                                const meta = SUPPLIES[key as SupplyKey];
                                return meta ? `${meta.label}: ${qty} ${meta.unit}` : `${key}: ${qty}`;
                              });

                            return items.length > 0 ? items.join(", ") : "Chưa cập nhật danh mục vật tư chi tiết.";
                          }
                          return String(supplies);
                        })()}
                      </div>
                    </div>

                    <div className="flex justify-between items-center pt-1">
                      <span className="text-slate-400 font-semibold">Thẩm định nguồn lực:</span>
                      <span className={`font-bold px-2 py-0.5 rounded text-xs ${resource?.verification_status === "VERIFIED"
                        ? "bg-emerald-100 text-emerald-700"
                        : resource?.verification_status === "REJECTED"
                          ? "bg-red-100 text-red-700"
                          : "bg-amber-100 text-amber-700"
                        }`}>
                        {resource?.verification_status === "VERIFIED"
                          ? "Đã thẩm định đạt chuẩn"
                          : resource?.verification_status === "REJECTED"
                            ? "Chưa đạt thẩm định"
                            : "Chờ thẩm định"}
                      </span>
                    </div>

                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 font-semibold">Tình trạng sẵn sàng:</span>
                      <span className={`font-bold ${resource?.is_available !== false ? "text-green-600" : "text-slate-500"
                        }`}>
                        {resource?.is_available !== false ? "Sẵn sàng xuất kích" : "Tạm ngưng / Bảo dưỡng"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Khối 3: Trạng thái Thực địa & GPS */}
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
                  <div className="flex items-center gap-2 pb-3 mb-3 border-b border-slate-100 text-slate-800 font-bold text-xs">
                    <MapPin size={16} className="text-red-500" />
                    <span>Giám sát Thực địa & GPS</span>
                  </div>

                  <div className="space-y-3 text-xs">
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400 font-semibold">Tọa độ GPS trực tiếp:</span>
                      {hasGps ? (
                        <span className="font-bold text-slate-800 font-mono flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-green-500"></span>
                          <span>{rawLat.toFixed(5)}, {rawLng.toFixed(5)}</span>
                        </span>
                      ) : (
                        <span className="text-slate-400 italic">Chưa phát tín hiệu GPS</span>
                      )}
                    </div>

                    <div className="flex justify-between items-start">
                      <span className="text-slate-400 font-semibold">Vị trí hiện tại:</span>
                      <div className="text-right">
                        {currentZoneName ? (
                          <>
                            <span className="font-bold text-slate-800 block">{currentZoneName}</span>
                            {!isNaN(minDistance) && isFinite(minDistance) && (
                              <span className="text-xs text-slate-500">
                                (Cách tâm vùng ~{minDistance.toFixed(1)} km)
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-500 font-medium">Ngoài các vùng sự cố chính</span>
                        )}
                      </div>
                    </div>

                    <div className="flex justify-between items-start">
                      <span className="text-slate-400 font-semibold">Vùng được phân công:</span>
                      <div className="text-right">
                        {assignedZoneName ? (
                          assignedZoneId ? (
                            <button
                              type="button"
                              onClick={() => {
                                onClose();
                                navigate(`/details-rescue-zone/${assignedZoneId}`);
                              }}
                              className="font-bold text-blue-600 hover:text-blue-800 hover:underline inline-flex items-center gap-1 cursor-pointer"
                              title="Xem chi tiết khu vực này"
                            >
                              <span>Vùng {assignedZoneName}</span>
                              <ExternalLink size={12} />
                            </button>
                          ) : (
                            <span className="font-bold text-slate-800">Vùng {assignedZoneName}</span>
                          )
                        ) : (
                          <span className="text-slate-400 italic">Chưa giao khu vực</span>
                        )}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                      <span className="text-slate-400 font-semibold">Tình trạng thực địa:</span>
                      <span className={`font-bold ${computedStatus === "Cần hỗ trợ" ? "text-red-600" : "text-emerald-600"
                        }`}>
                        {computedStatus === "Cần hỗ trợ" ? "Cần hỗ trợ khẩn cấp" : "Đang hoạt động ổn định"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Khối 4: Nhiệm vụ Hiện tại */}
                <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
                  <div className="flex items-center gap-2 pb-3 mb-3 border-b border-slate-100 text-slate-800 font-bold text-xs">
                    <Activity size={16} className="text-amber-500" />
                    <span>Nhiệm vụ Hoạt động cứu hộ Hiện tại</span>
                  </div>

                  {activeMission ? (
                    <div className="space-y-3 text-xs">
                      <div className="flex justify-between items-center">
                        <span className="text-slate-400 font-semibold">Mục tiêu cứu trợ:</span>
                        <span className="font-bold text-slate-900">
                          {activeMission.zone_name ? `Vùng ${toSafeString(activeMission.zone_name)}` : "Vùng sự cố"}
                        </span>
                      </div>

                      <div className="flex justify-between items-center">
                        <span className="text-slate-400 font-semibold">Trạng thái:</span>
                        <span className={`font-bold px-2 py-0.5 rounded text-xs ${activeMission.status === "NEEDS_HELP"
                          ? "bg-red-100 text-red-700 font-bold"
                          : "bg-blue-100 text-blue-800"
                          }`}>
                          {MISSION_STATUS_LABELS[activeMission.status] || "Đang tiến hành"}
                        </span>
                      </div>

                      {activeMission.status === "NEEDS_HELP" && (
                        <div className="bg-red-50 border border-red-300 p-3 rounded-xl text-red-900 shadow-sm">
                          <p className="font-bold text-xs flex items-center gap-1.5 text-red-700">
                            Tín hiệu cần chi viện khẩn cấp
                          </p>
                          <p className="mt-1 whitespace-pre-wrap break-words text-xs font-semibold leading-relaxed text-red-800">
                            {emergencySupportNote || "Đội đang gặp khó khăn và cần chi viện tại thực địa."}
                          </p>
                        </div>
                      )}

                      {supportRequests.length > 0 && (
                        <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3">
                          <p className="text-xs font-bold text-amber-900">Yêu cầu chi viện vật tư</p>
                          <ul className="space-y-2">
                            {supportRequests.map((request: { id: string; resource_type: string; quantity: number; note: string }) => (
                              <li key={request.id} className="rounded-lg bg-white px-2.5 py-2 text-xs text-slate-700">
                                <p className="font-semibold">{request.quantity} {request.resource_type}</p>
                                {request.note && <p className="mt-1 whitespace-pre-wrap break-words">{request.note}</p>}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div className="flex justify-between items-center">
                        <span className="text-slate-400 font-semibold">Vai trò phụ trách:</span>
                        <span className="font-bold text-slate-700">
                          {toSafeString(activeMission.role, "Cứu nạn cứu hộ")}
                        </span>
                      </div>

                      <div className="flex justify-between items-center">
                        <span className="text-slate-400 font-semibold">Thời điểm nhận nhiệm vụ:</span>
                        <span className="text-slate-600">
                          {toSafeDateString(activeMission.joined_at || activeMission.created_at, true)}
                        </span>
                      </div>

                      {activeMission.status !== "NEEDS_HELP" && (
                        <div>
                          <span className="text-slate-400 font-semibold block mb-1">Mệnh lệnh & Ghi chú chỉ huy:</span>
                          <div className="bg-slate-50 p-2.5 rounded-xl text-slate-700 font-medium leading-relaxed border border-slate-100 italic">
                            "{toSafeString("Không có ghi chú thêm từ chỉ huy.")}"
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="py-6 text-center bg-slate-50 rounded-2xl">
                      <CheckCircle2 size={28} className="text-green-500 mx-auto mb-2" />
                      <p className="text-sm font-bold text-slate-700">Đang sẵn sàng nhận nhiệm vụ mới</p>
                      <p className="text-xs text-slate-400 mt-1 max-w-xs mx-auto">
                        Đội hiện không phụ trách nhiệm vụ nào và có thể nhận phân công hoạt động cứu hộ ngay lập tức.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Lịch sử dấu hiệu bất thường & Bằng chứng (Hỗ trợ Admin xác minh) */}
              <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-100">
                  <div className="flex items-center gap-2 text-slate-800 font-bold text-xs">
                    <AlertTriangle size={16} className="text-red-500" />
                    <span>Lịch sử Dấu hiệu Bất thường &amp; Bằng chứng ({anomalyLogs.length})</span>
                  </div>
                  {isActive && anomalyLogs.some((a) => !a.is_resolved) && (
                    <button
                      type="button"
                      onClick={() => setShowBanBox((v) => !v)}
                      className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition cursor-pointer"
                    >
                      Khóa tài khoản đội
                    </button>
                  )}
                </div>

                {showBanBox && (
                  <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 space-y-2">
                    <p className="text-xs font-bold text-red-800">Nhập lý do khóa tài khoản đội cứu hộ:</p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={banReason}
                        onChange={(e) => setBanReason(e.target.value)}
                        placeholder="VD: Giả mạo GPS / Quá hạn xác nhận nhiệm vụ nhiều lần..."
                        className="flex-1 px-3 py-1.5 text-xs rounded-lg border border-red-300 bg-white focus:outline-none focus:ring-2 focus:ring-red-400"
                      />
                      <button
                        type="button"
                        disabled={banSubmitting || !banReason.trim()}
                        onClick={handleBanAccount}
                        className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                      >
                        {banSubmitting ? "Đang khóa..." : "Xác nhận khóa"}
                      </button>
                    </div>
                  </div>
                )}

                {anomalyLogs.length === 0 ? (
                  <p className="text-xs text-slate-400 italic">
                    Chưa ghi nhận dấu hiệu bất thường nào trong lịch sử backend.
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                    {anomalyLogs.map((a) => (
                      <div
                        key={a.id}
                        className={`p-3 rounded-xl border text-xs ${a.is_resolved
                          ? "bg-slate-50 border-slate-200 opacity-75"
                          : a.severity === "HIGH"
                            ? "bg-red-50 border-red-200"
                            : "bg-amber-50 border-amber-200"
                          }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-800">
                              {toSafeString(a.anomaly_type_display || a.anomaly_type)}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-xs font-bold ${a.severity === "HIGH"
                                ? "bg-red-600 text-white"
                                : a.severity === "MEDIUM"
                                  ? "bg-amber-500 text-white"
                                  : "bg-slate-600 text-white"
                                }`}
                            >
                              {a.severity}
                            </span>
                            {a.is_resolved && (
                              <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700">
                                Đã xác minh
                              </span>
                            )}
                          </div>
                          <span className="text-xs text-slate-500">
                            {toSafeDateString(a.created_at, true)}
                          </span>
                        </div>
                        <p className="text-slate-700 mt-1 leading-relaxed">{toSafeString(a.description)}</p>
                        {a.evidence && Object.keys(a.evidence).length > 0 && (
                          <details className="mt-2">
                            <summary className="w-fit cursor-pointer rounded-md text-xs font-semibold text-blue-700 hover:text-blue-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">
                              Chi tiết
                            </summary>
                            <AnomalyEvidence type={a.anomaly_type} evidence={a.evidence} />
                          </details>
                        )}
                        {!a.is_resolved && (
                          <div className="mt-2 flex justify-end">
                            <button
                              type="button"
                              onClick={() => handleResolveAnomaly(a)}
                              className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold transition cursor-pointer"
                            >
                              Đã xử lý
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          ) : (
            /* Tab 2: Lịch sử nhiệm vụ */
            <div className="space-y-4">
              {historyLoading ? (
                <div className="py-16 text-center bg-white rounded-2xl border border-slate-200">
                  <RefreshCw size={28} className="animate-spin text-blue-600 mx-auto mb-2" />
                  <p className="text-xs font-semibold text-slate-500">Đang tải lịch sử nhiệm vụ hoạt động cứu hộ...</p>
                </div>
              ) : history.length === 0 ? (
                <div className="py-16 text-center bg-white rounded-2xl border border-slate-200">
                  <Shield size={36} className="text-slate-300 mx-auto mb-2" />
                  <p className="text-sm font-bold text-slate-700">Chưa có lịch sử nhiệm vụ nào</p>
                  <p className="text-xs text-slate-400 mt-1">Đội chưa được phân công hoặc hoàn thành nhiệm vụ nào.</p>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 text-xs font-bold text-slate-500 border-b border-slate-100">
                      <tr>
                        <th className="p-3.5">Khu vực</th>
                        <th className="p-3.5">Vai trò</th>
                        <th className="p-3.5">Trạng thái</th>
                        <th className="p-3.5">Thời gian thực hiện</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {history.map((item: any, idx: number) => {
                        const isComplete = item.status === "COMPLETED";
                        const isCancelled = item.status === "CANCELLED";
                        const zoneId = typeof item.zone === "object" ? item.zone?.id || null : item.zone;
                        const zoneNameText = toSafeString(
                          item.zone_name || (typeof item.zone === "object" ? item.zone?.name : item.zone),
                          "N/A"
                        );

                        return (
                          <tr key={idx} className="hover:bg-slate-50/80 transition">
                            <td className="p-3.5 font-bold">
                              {zoneId ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    onClose();
                                    navigate(`/details-rescue-zone/${zoneId}`);
                                  }}
                                  className="inline-flex items-center gap-1.5 text-blue-600 hover:text-blue-800 hover:underline font-bold text-left transition cursor-pointer group"
                                  title="Xem chi tiết khu vực này"
                                >
                                  <span>Vùng {zoneNameText}</span>
                                  <ExternalLink size={12} className="opacity-70 group-hover:opacity-100 transition shrink-0" />
                                </button>
                              ) : (
                                <span className="text-slate-900">Vùng {zoneNameText}</span>
                              )}
                            </td>
                            <td className="p-3.5 text-slate-600">{toSafeString(item.role, "Cứu hộ")}</td>
                            <td className="p-3.5">
                              <span
                                className={`px-2 py-0.5 rounded text-xs font-bold ${isComplete
                                  ? "bg-green-100 text-green-700"
                                  : isCancelled
                                    ? "bg-slate-100 text-slate-600"
                                    : "bg-blue-100 text-blue-700"
                                  }`}
                              >
                                {toSafeString(item.status, "Đang xử lý")}
                              </span>
                            </td>
                            <td className="p-3.5 text-slate-500">
                              {item.completed_at
                                ? `Hoàn thành: ${toSafeDateString(item.completed_at, true)}`
                                : item.joined_at
                                  ? `Bắt đầu: ${toSafeDateString(item.joined_at, true)}`
                                  : "N/A"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 bg-white border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            {phone && (
              <a
                href={`tel:${phone}`}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                <Phone size={13} />
                <span>Gọi điện ({phone})</span>
              </a>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {hasGps && onLocate && (
              <button
                onClick={() => onLocate(teamData)}
                className="flex items-center gap-1.5 px-4 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-xl text-xs font-bold transition cursor-pointer"
              >
                <Navigation size={14} />
                <span>Định vị bản đồ</span>
              </button>
            )}

            {(computedStatus === "Sẵn sàng" || computedStatus === "AVAILABLE") && onAssign && (
              <button
                onClick={() => onAssign(teamData)}
                className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition shadow-sm cursor-pointer"
              >
                <UserPlus size={14} />
                <span>Mời hỗ trợ ngay</span>
              </button>
            )}

            <button
              onClick={onClose}
              className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold transition cursor-pointer"
            >
              Đóng lại
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Export bọc Error Boundary bảo vệ toàn diện ──────────────────────────────
export default function TeamDetailModal(props: TeamDetailModalProps) {
  if (!props.isOpen) return null;
  return (
    <TeamDetailErrorBoundary onClose={props.onClose}>
      <TeamDetailModalContent {...props} />
    </TeamDetailErrorBoundary>
  );
}
