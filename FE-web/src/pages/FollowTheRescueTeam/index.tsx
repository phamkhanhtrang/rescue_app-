import React, { useEffect, useState, useRef, useMemo, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import AdminLayout from "../../components/AdminLayout";
import TeamDetailModal from "../../components/TeamDetailModal";
import ActionMenu, { ActionMenuItem } from "../../components/ActionMenu";
import { api } from "../../services/api";
import { confirmDialog, toast } from "../../utils/feedback";
import { TEAM } from "../../constants/symbols";
import MapLayout from "../../components/MapCluster";
import type { MapPoint } from "../../utils/mapLayout";
import DataNotice from "../../components/DataNotice";
import { apiErrorMessage } from "../../utils/apiError";
import { useRescuerRealtime } from "../../hooks/useRescuerRealtime";
import { useZoneRealtime } from "../../hooks/useZoneRealtime";
import { useRescueRealtime } from "../../hooks/useRescueRealtime";
import { useSosRealtime } from "../../hooks/useSosRealtime";
import { useAutoRefresh } from "../../hooks/useAutoRefresh";
import { useResourceRealtime } from "../../hooks/useResourceRealtime";
import { useAnomalyRealtime } from "../../hooks/useAnomalyRealtime";

const FOLLOW_DATA_SOURCES = {
  rescuers: () => api.rescuers.getAll(),
  zones: () => api.zones.getAll(),
  missions: () => api.missions.getAll(),
  sos: () => api.sos.getAll(),
  resources: () => api.resources.getAll().catch(() => ({ data: { results: [] } })),
  anomalies: () => api.anomalies.getAll({ is_resolved: "false" }).catch(() => ({ data: { results: [] } })),
} as const;

const peekFollowData = (): Record<FollowDataKey, any> => ({
  rescuers: api.rescuers.getAll.peek(),
  zones: api.zones.getAll.peek(),
  missions: api.missions.getAll.peek(),
  sos: api.sos.getAll.peek(),
  resources: api.resources.getAll.peek(),
  anomalies: api.anomalies.getAll.peek({ is_resolved: "false" }),
});

type FollowDataKey = keyof typeof FOLLOW_DATA_SOURCES;
const ALL_FOLLOW_KEYS = Object.keys(FOLLOW_DATA_SOURCES) as FollowDataKey[];
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Circle,
  useMap,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import AIAssignment from "../AIAssignment";
import {
  Users,
  Phone,
  Search,
  Filter,
  RefreshCw,
  AlertTriangle,
  Shield,
  CheckCircle2,
  Navigation,
  Radio,
  Flame,
  Crosshair,
  X,
  Clock,
  Maximize2,
  Minimize2,
  UserPlus,
  Zap,
  ExternalLink,
  Eye,
  Mail,
  Truck,
  Award,
  Info,
  Check,
  Copy,
  MapPin,
  AlertCircle,
  Package,
  Activity,
} from "lucide-react";

// Fix Leaflet default icon issues
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
});

// Hàm tính khoảng cách Haversine giữa 2 tọa độ GPS (trả về km)
function calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number) {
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
}

// Controller bản đồ hỗ trợ FlyTo và FitBounds
function MapController({
  center,
  zoom,
  bounds,
}: {
  center: [number, number] | null;
  zoom?: number;
  bounds?: [number, number][] | null;
}) {
  const map = useMap();

  useEffect(() => {
    if (center) {
      map.flyTo(center, zoom || 15, { duration: 1.2 });
    }
  }, [center, zoom, map]);

  useEffect(() => {
    if (bounds && bounds.length > 0) {
      const b = L.latLngBounds(bounds);
      map.fitBounds(b, { padding: [50, 50], maxZoom: 15 });
    }
  }, [bounds, map]);

  return null;
}

// Hàm tạo Leaflet DivIcon tùy biến cao cho Đội cứu hộ
// Đội luôn là 🛟 nền xanh dương; chấm ở góc thể hiện trạng thái hoạt động cứu hộ.
const createRescuerDivIcon = (status: string, unitName?: string) => {
  let bgColor = "#16A34A"; // Sẵn sàng (Green)
  let pinColor = TEAM.hex;
  let isPulse = false;

  if (status === "Cần hỗ trợ") {
    bgColor = "#DC2626"; // Red
    isPulse = true;
  } else if (status === "Đang cứu hộ") {
    bgColor = "#EA580C"; // Amber/Orange
  } else if (status === "Chờ phản hồi") {
    bgColor = "#D97706"; // Amber
  } else if (status === "Đang di chuyển") {
    bgColor = "#2563EB"; // Blue
  } else if (status === "Tạm dừng" || status === "Tạm ngừng hỗ trợ") {
    bgColor = "#64748B"; // Slate Gray
    pinColor = TEAM.offDutyHex;
  }

  const shortName = (unitName || "Đội").slice(0, 10);

  return L.divIcon({
    className: "custom-rescuer-marker",
    html: `
      <div style="position: relative; display: flex; flex-direction: column; align-items: center; cursor: pointer;">
        <div style="position: relative; width: 38px; height: 38px; display: flex; align-items: center; justify-content: center;">
          ${isPulse
        ? `<span style="position: absolute; width: 100%; height: 100%; border-radius: 50%; background-color: ${bgColor}; opacity: 0.5;" class="animate-ping"></span>`
        : ""
      }
          <div style="width: 32px; height: 32px; border-radius: 50%; background-color: ${pinColor}; border: 2.5px solid #FFFFFF; display: flex; align-items: center; justify-content: center; font-size: 15px; box-shadow: 0 4px 10px rgba(0,0,0,0.35);">
            ${TEAM.icon}
          </div>
          <span style="position: absolute; top: 0; right: 0; width: 13px; height: 13px; border-radius: 50%; background-color: ${bgColor}; border: 2px solid #FFFFFF;"></span>
        </div>
        <span style="background: rgba(15, 23, 42, 0.85); color: #FFFFFF; font-size: 9px; font-weight: 700; padding: 1px 5px; border-radius: 4px; margin-top: -2px; white-space: nowrap; box-shadow: 0 1px 3px rgba(0,0,0,0.3); max-width: 80px; overflow: hidden; text-overflow: ellipsis;">
          ${shortName}
        </span>
      </div>
    `,
    iconSize: [40, 50],
    iconAnchor: [20, 25],
    popupAnchor: [0, -25],
  });
};

// DivIcon cho tín hiệu SOS
const createSosDivIcon = () => {
  return L.divIcon({
    className: "custom-sos-marker",
    html: `
      <div style="position: relative; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; cursor: pointer;">
        <div style="width: 24px; height: 24px; border-radius: 50%; background-color: #DC2626; border: 2px solid #FFFFFF; display: flex; align-items: center; justify-content: center; color: #FFFFFF; font-size: 9px; font-weight: 900; box-shadow: 0 2px 8px rgba(0,0,0,0.35);">
          SOS
        </div>
      </div>
    `,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -15],
  });
};

const SPECIALTY_LABELS: Record<string, string> = {
  SEARCH_RESCUE: "Tìm kiếm & Cứu nạn",
  MEDICAL: "Y tế cấp cứu",
  LOGISTICS: "Hậu cần & Tiếp tế",
  COMMAND: "Chỉ huy hoạt động cứu hộ",
};

export default function FollowTheRescueTeamPage() {
  const navigate = useNavigate();
  const [rescuers, setRescuers] = useState<any[]>([]);
  const [zones, setZones] = useState<any[]>([]);
  const [, setMissions] = useState<any[]>([]);
  const [sosSignals, setSosSignals] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date>(new Date());
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState("");
  const loadPending = useRef(false);
  const queuedKeys = useRef<Set<FollowDataKey>>(new Set());
  const lastData = useRef<Record<FollowDataKey, any[]>>({
    rescuers: [],
    zones: [],
    missions: [],
    sos: [],
    resources: [],
    anomalies: [],
  });
  const mounted = useRef(false);
  const fittedInitialBounds = useRef(false);

  // Bản đồ controls
  const [mapCenter, setMapCenter] = useState<[number, number] | null>([16.0544, 108.2022]); // Mặc định miền Trung (Đà Nẵng)
  const [mapZoom, setMapZoom] = useState<number>(10);
  const [mapBounds, setMapBounds] = useState<[number, number][] | null>(null);
  const [mapExpanded, setMapExpanded] = useState<boolean>(false);
  const [searchMapQuery, setSearchMapQuery] = useState("");
  const [searchMapLoading, setSearchMapLoading] = useState(false);

  // Bộ lọc danh sách đội
  const [showFilterBar, setShowFilterBar] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [specialtyFilter, setSpecialtyFilter] = useState("ALL");

  // Cảnh báo & Gợi ý
  const [anomalies, setAnomalies] = useState<any[]>([]);
  const [dismissedAnomalyIds, setDismissedAnomalyIds] = useState<Set<string>>(new Set());
  const [resolvingAnomalyId, setResolvingAnomalyId] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<any[]>([]);

  // Modals
  const [showAIAssignment, setShowAIAssignment] = useState(false);
  const [assigningTeam, setAssigningTeam] = useState<any | null>(null);
  const [assignZoneId, setAssignZoneId] = useState<string>("");
  const [assignNotes, setAssignNotes] = useState<string>("");
  const [submittingAssign, setSubmittingAssign] = useState(false);
  const [selectedDetailTeam, setSelectedDetailTeam] = useState<any | null>(null);

  // Ref lưu lịch sử vị trí để phát hiện đứng yên thời gian thực (> 5 phút)
  const movementHistoryRef = useRef<Record<string, { lat: number; lng: number; lastMovedAt: number }>>({});

  // ── Xử lý dữ liệu từ cache cục bộ ────────────────────────────────
  const applyData = useCallback(() => {
    if (!mounted.current) return;

    const fetchedZones = lastData.current.zones;
    const fetchedRescuers = lastData.current.rescuers;
    const fetchedMissions = lastData.current.missions;
    const fetchedSos = lastData.current.sos;
    const fetchedResources = lastData.current.resources;
    const fetchedAnomalies = lastData.current.anomalies;

    setZones(fetchedZones);
    setMissions(fetchedMissions);
    setSosSignals(
      fetchedSos.filter(
        (s: any) => s.status === "PENDING" || s.status === "ACKNOWLEDGED"
      )
    );

    const now = Date.now();
    const detectedAnomalies: any[] = [];
    const validCoordinates: [number, number][] = [];

    // Xử lý từng đội cứu hộ
    const processed = fetchedRescuers.map((team: any) => {
      const profile = team.rescuer_profile || {};
      const rawLat = parseFloat(profile.current_lat);
      const rawLng = parseFloat(profile.current_lng);
      const hasGps = !isNaN(rawLat) && !isNaN(rawLng) && rawLat !== 0 && rawLng !== 0;

      const lat = hasGps ? rawLat : null;
      const lng = hasGps ? rawLng : null;

      if (hasGps && lat !== null && lng !== null) {
        validCoordinates.push([lat, lng]);
      }

      // Tìm mission đang hoạt động của đội
      const activeMission = fetchedMissions.find(
        (m: any) =>
          m.rescuer === team.id &&
          ["PENDING_ACCEPTANCE", "ACCEPTED", "ON_MY_WAY", "ACTIVE", "NEEDS_HELP"].includes(m.status)
      );

      // Xác định vùng gần nhất nếu có GPS
      let closestZone: any = null;
      let minDistance = Infinity;

      if (hasGps && lat !== null && lng !== null) {
        fetchedZones.forEach((z: any) => {
          const zLat = parseFloat(z.location_lat);
          const zLng = parseFloat(z.location_lng);
          if (!isNaN(zLat) && !isNaN(zLng)) {
            const dist = calculateDistance(lat, lng, zLat, zLng);
            if (dist < minDistance) {
              minDistance = dist;
              closestZone = z;
            }
          }
        });
      }

      // Đang trong phạm vi vùng (bán kính tối thiểu 3km hoặc theo radius_meters của vùng)
      const zoneRadiusKm = Math.max(3, (Number(closestZone?.radius_meters) || 0) / 1000);
      const isInZone = hasGps && minDistance <= zoneRadiusKm && closestZone !== null;
      const currentZone = isInZone ? closestZone : null;
      const assignedZoneName = activeMission ? activeMission.zone_name : null;
      const assignedZoneId = activeMission ? (typeof activeMission.zone === "object" ? activeMission.zone?.id : activeMission.zone) : null;

      // Xác định trạng thái nghiệp vụ chuẩn xác
      let computedStatus = "Tạm dừng";
      if (activeMission) {
        if (activeMission.status === "NEEDS_HELP") {
          computedStatus = "Cần hỗ trợ";
        } else if (activeMission.status === "PENDING_ACCEPTANCE") {
          computedStatus = "Chờ phản hồi";
        } else if (activeMission.status === "ACTIVE" || isInZone) {
          computedStatus = "Đang cứu hộ";
        } else if (activeMission.status === "ON_MY_WAY" || activeMission.status === "ACCEPTED") {
          computedStatus = "Đang di chuyển";
        } else {
          computedStatus = "Chờ phản hồi";
        }
      } else {
        if (profile.is_on_duty) {
          computedStatus = "Sẵn sàng";
        } else {
          computedStatus = "Tạm ngừng hỗ trợ";
        }
      }

      // ── Logic phát hiện bất thường hợp lý ──
      const teamAnomalies: string[] = [];

      // 1. Cảnh báo đội gặp nguy hiểm
      if (computedStatus === "Cần hỗ trợ") {
        teamAnomalies.push("Yêu cầu chi viện");
        detectedAnomalies.push({
          id: `sos-${team.id}`,
          type: "danger",
          title: "Đội phát tín hiệu cần hỗ trợ",
          desc: `Đội ${profile.unit_name || team.full_name} đang gặp nguy hiểm hoặc quá tải tại khu vực ${assignedZoneName || "chưa rõ"}.`,
          teamId: team.id,
        });
      }

      // 2. Cảnh báo không di chuyển (> 5 phút)
      if (hasGps && lat !== null && lng !== null) {
        const history = movementHistoryRef.current[team.id];
        if (!history) {
          movementHistoryRef.current[team.id] = { lat, lng, lastMovedAt: now };
        } else {
          const distMoved = calculateDistance(history.lat, history.lng, lat, lng);
          if (distMoved > 0.05) {
            // Đã di chuyển hơn 50 mét
            movementHistoryRef.current[team.id] = { lat, lng, lastMovedAt: now };
          } else {
            const stationaryDurationMs = now - history.lastMovedAt;
            // Nếu đang có trạng thái DI CHUYỂN mà đứng yên hơn 5 phút
            if (computedStatus === "Đang di chuyển" && stationaryDurationMs > 5 * 60 * 1000) {
              const minutes = Math.floor(stationaryDurationMs / 60000);
              teamAnomalies.push(`Đứng yên (${minutes}p)`);
              detectedAnomalies.push({
                id: `stationary-${team.id}`,
                type: "warning",
                title: "Đứng yên bất thường",
                desc: `Đội ${profile.unit_name || team.full_name} đang nhận nhiệm vụ di chuyển nhưng không thay đổi vị trí trong ${minutes} phút.`,
                teamId: team.id,
              });
            }
          }
        }
      }

      // 3. Cảnh báo sai vùng phân công (chỉ khi đang ở trạng thái CỨU HỘ)
      if (
        computedStatus === "Đang cứu hộ" &&
        currentZone &&
        assignedZoneName &&
        currentZone.name !== assignedZoneName
      ) {
        teamAnomalies.push("Đội đang ngoài vùng dự kiến");
        detectedAnomalies.push({
          id: `wrong-zone-${team.id}`,
          type: "danger",
          title: "Đội đang ngoài vùng dự kiến",
          desc: `Đội ${profile.unit_name || team.full_name} đang cứu hộ tại ${currentZone.name} nhưng nhiệm vụ được phân công là ở ${assignedZoneName}.`,
          teamId: team.id,
        });
      }

      // 4. Dấu hiệu bất thường từ Backend (lưu lịch sử & bằng chứng)
      const backendAnomalies = fetchedAnomalies.filter((a: any) => String(a.rescuer_id) === String(team.id));
      const ANOMALY_BADGES: Record<string, string> = {
        GPS_SPOOF: "Tín hiệu vị trí bất thường",
        WRONG_ZONE: "Đội đang ngoài vùng dự kiến",
        ABANDONED_MISSION: "Đội đã ngừng tham gia",
        ACCEPTANCE_TIMEOUT: "Quá hạn nhận NV",
        LOW_ACCEPTANCE: "Ít xác nhận NV",
      };
      backendAnomalies.forEach((a: any) => {
        const badge = ANOMALY_BADGES[a.anomaly_type] || a.anomaly_type;
        if (!teamAnomalies.includes(badge)) {
          teamAnomalies.push(badge);
        }
        if (a.severity === "HIGH" || a.severity === "MEDIUM") {
          detectedAnomalies.push({
            id: `backend-${a.id}`,
            logId: a.id,
            type: a.severity === "HIGH" ? "danger" : "warning",
            title: `${badge}: ${profile.unit_name || team.full_name}`,
            desc: a.description,
            teamId: team.id,
          });
        }
      });

      // Gắn tài nguyên (nếu có)
      const teamResource = fetchedResources.find(
        (r: any) => r.rescuer === team.id || r.rescuer?.id === team.id
      );

      return {
        ...team,
        computed: {
          hasGps,
          lat,
          lng,
          minDistance: hasGps ? minDistance : null,
          status: computedStatus,
          currentZone,
          assignedZoneName,
          assignedZoneId,
          activeMission,
          anomalies: teamAnomalies,
          resource: teamResource || null,
        },
      };
    });

    setRescuers(processed);
    setSelectedDetailTeam((prev: any) => (prev ? processed.find((t: any) => t.id === prev.id) || prev : null));
    setAnomalies(detectedAnomalies);
    // Cảnh báo đã hết thì bỏ dấu "ẩn", để lần xảy ra sau vẫn hiện lại.
    setDismissedAnomalyIds((prev) => {
      const current = new Set(detectedAnomalies.map((a) => a.id));
      const kept = [...prev].filter((id) => current.has(id));
      return kept.length === prev.size ? prev : new Set(kept);
    });

    // Gợi ý phân bổ thông minh
    const newSuggestions: any[] = [];
    fetchedZones.forEach((z: any) => {
      if (z.status === "ACTIVE") {
        const activeTeams = fetchedMissions.filter((m: any) => {
          const zId = typeof m.zone === "object" ? m.zone?.id : m.zone;
          return zId === z.id && !["COMPLETED", "CANCELLED"].includes(m.status);
        }).length;

        if (z.severity === "CRITICAL" && activeTeams < 2) {
          newSuggestions.push({
            id: `sug-crit-${z.id}`,
            type: "danger",
            title: `Vùng nguy cấp thiếu quân`,
            desc: `Vùng ${z.name} mức độ Nguy cấp nhưng chỉ có ${activeTeams} đội phụ trách. Đề xuất bổ sung gấp.`,
          });
        } else if ((z.people_affected || 0) > 30 && activeTeams < 2) {
          newSuggestions.push({
            id: `sug-peo-${z.id}`,
            type: "warning",
            title: `Cần tăng cường nhân lực`,
            desc: `Vùng ${z.name} có ${z.people_affected} người bị nạn nhưng chỉ có ${activeTeams} đội hoạt động.`,
          });
        }
      }
    });
    setSuggestions(newSuggestions);

    // Tự động căn khung hình (FitBounds) nếu chưa có thao tác tay
    if (validCoordinates.length > 0 && !fittedInitialBounds.current) {
      fittedInitialBounds.current = true;
      setMapBounds(validCoordinates);
    }
  }, []);

  // ── Lấy dữ liệu (toàn bộ khi mở/làm mới, hoặc chỉ phần thay đổi theo realtime) ──
  const fetchRescuers = useCallback(async (keys: FollowDataKey[] = ALL_FOLLOW_KEYS, isManual = false) => {
    if (loadPending.current) {
      keys.forEach((key) => queuedKeys.current.add(key));
      return;
    }
    loadPending.current = true;
    if (isManual) setIsRefreshing(true);
    try {
      await Promise.all(
        keys.map(async (key) => {
          const res = await FOLLOW_DATA_SOURCES[key]();
          const rows = res?.data?.results || res?.data || [];
          if (Array.isArray(rows)) {
            lastData.current[key] = rows;
          }
        })
      );
      if (!mounted.current) return;

      applyData();
      setLastUpdated(new Date());
      setLoadError("");
    } catch (error) {
      console.error("Lỗi cập nhật dữ liệu đội cứu trợ:", error);
      if (mounted.current) setLoadError(apiErrorMessage(error));
    } finally {
      loadPending.current = false;
      if (mounted.current) { setLoading(false); setIsRefreshing(false); }
      if (mounted.current && queuedKeys.current.size > 0) {
        const nextKeys = [...queuedKeys.current];
        queuedKeys.current.clear();
        void fetchRescuers(nextKeys);
      }
    }
  }, [applyData]);

  useEffect(() => {
    mounted.current = true;
    const cached = peekFollowData();
    const hasCached = ALL_FOLLOW_KEYS.every((key) => cached[key]);
    if (hasCached) {
      ALL_FOLLOW_KEYS.forEach((key) => { lastData.current[key] = cached[key].results || []; });
      applyData();
      setLoading(false);
    }
    void fetchRescuers(ALL_FOLLOW_KEYS, hasCached);
    return () => { mounted.current = false; };
  }, [applyData, fetchRescuers]);

  useRescuerRealtime(() => {
    void fetchRescuers(["rescuers"]);
  });

  useZoneRealtime(() => {
    void fetchRescuers(["zones"]);
  });

  useRescueRealtime(() => {
    void fetchRescuers(["missions"]);
  });

  useAutoRefresh(() => fetchRescuers());

  useSosRealtime(() => {
    void fetchRescuers(["sos"]);
  });

  useResourceRealtime(() => {
    void fetchRescuers(["resources"]);
  });

  useAnomalyRealtime(() => {
    void fetchRescuers(["anomalies"]);
  });

  // Căn bản đồ bao quát tất cả
  const handleFitBoundsAll = () => {
    const coords: [number, number][] = [];
    rescuers.forEach((r) => {
      if (r.computed.hasGps && r.computed.lat && r.computed.lng) {
        coords.push([r.computed.lat, r.computed.lng]);
      }
    });
    zones.forEach((z) => {
      const zLat = parseFloat(z.location_lat);
      const zLng = parseFloat(z.location_lng);
      if (!isNaN(zLat) && !isNaN(zLng)) {
        coords.push([zLat, zLng]);
      }
    });

    if (coords.length > 0) {
      setMapBounds([...coords]);
    } else {
      toast.info("Không có tọa độ nào để định vị bao quát.");
    }
  };

  // Định vị tới một đội cụ thể
  const handleLocateTeam = (team: any) => {
    if (!team.computed.hasGps) {
      toast.info(`Đội "${team.rescuer_profile?.unit_name || team.full_name}" chưa kích hoạt hoặc chưa gửi tín hiệu GPS!`);
      return;
    }
    setMapCenter([team.computed.lat, team.computed.lng]);
    setMapZoom(16);
    window.scrollTo({ top: 180, behavior: "smooth" });
  };

  // Tìm kiếm địa điểm trên bản đồ
  const handleSearchMap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchMapQuery.trim()) return;
    setSearchMapLoading(true);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
          searchMapQuery
        )}&countrycodes=vn&limit=1`
      );
      const data = await res.json();
      if (data && data.length > 0) {
        const lat = parseFloat(data[0].lat);
        const lon = parseFloat(data[0].lon);
        setMapCenter([lat, lon]);
        setMapZoom(13);
      } else {
        toast.info("Không tìm thấy địa điểm này trong lãnh thổ Việt Nam!");
      }
    } catch (err) {
      console.error("Lỗi tìm địa điểm:", err);
      toast.error("Không thể kết nối dịch vụ bản đồ.");
    } finally {
      setSearchMapLoading(false);
    }
  };

  // Xử lý gán nhiệm vụ nhanh
  const handleQuickAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assigningTeam || !assignZoneId) {
      toast.info("Vui lòng chọn Vùng sự cố cần phân công!");
      return;
    }

    setSubmittingAssign(true);
    try {
      await api.missions.create({
        rescuer: assigningTeam.id,
        zone: assignZoneId,
        notes: assignNotes || "Phân công trực tiếp từ Trung tâm Chỉ huy Admin.",
      });
      toast.success(`Đã gán nhiệm vụ thành công cho ${assigningTeam.rescuer_profile?.unit_name || assigningTeam.full_name}!`);
      setAssigningTeam(null);
      setAssignZoneId("");
      setAssignNotes("");
      void fetchRescuers(["missions", "zones"]);
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || err?.response?.data?.error || "Lỗi khi gán nhiệm vụ.");
    } finally {
      setSubmittingAssign(false);
    }
  };

  // Cảnh báo do web tự tính không có bản ghi trên server nên chỉ ẩn được trong phiên này.
  const hideAnomaly = (id: string) => {
    setDismissedAnomalyIds((prev) => new Set(prev).add(id));
  };

  const handleResolveAnomaly = async (anomaly: any) => {
    const accepted = await confirmDialog({
      title: "Đánh dấu cảnh báo đã xử lý?",
      message: "Cảnh báo sẽ không hiện lại. Đội cứu hộ sẽ nhận một thông báo nhắc nhở từ chỉ huy về việc này.",
      details: [
        { label: "Cảnh báo", value: anomaly.title },
        { label: "Nội dung", value: anomaly.desc },
      ],
      confirmLabel: "Đã xử lý",
    });
    if (!accepted) return;
    setResolvingAnomalyId(anomaly.id);
    try {
      await api.anomalies.resolve(anomaly.logId);
      hideAnomaly(anomaly.id);
      toast.success("Đã đánh dấu xử lý và gửi nhắc nhở cho đội.");
      void fetchRescuers(["anomalies"]);
    } catch (error) {
      toast.error(`Chưa lưu được. ${apiErrorMessage(error)}`);
    } finally {
      setResolvingAnomalyId(null);
    }
  };

  // Thống kê đếm quân số
  const counts = useMemo(() => {
    return {
      total: rescuers.length,
      ready: rescuers.filter((r) => r.computed.status === "Sẵn sàng").length,
      moving: rescuers.filter((r) => r.computed.status === "Đang di chuyển").length,
      rescuing: rescuers.filter((r) => r.computed.status === "Đang cứu hộ").length,
      needsHelp: rescuers.filter((r) => r.computed.status === "Cần hỗ trợ").length,
      offDuty: rescuers.filter((r) => r.computed.status === "Tạm ngừng hỗ trợ" || r.computed.status === "Tạm dừng").length,
    };
  }, [rescuers]);

  // Lọc danh sách đội hiển thị
  const filteredRescuers = useMemo(() => {
    return rescuers.filter((team) => {
      const profile = team.rescuer_profile || {};
      const unitName = (profile.unit_name || "").toLowerCase();
      const leaderName = (team.full_name || "").toLowerCase();
      const phone = (team.phone || "").toLowerCase();
      const assignedZone = (team.computed.assignedZoneName || "").toLowerCase();
      const q = searchQuery.toLowerCase().trim();

      const matchSearch =
        !q ||
        unitName.includes(q) ||
        leaderName.includes(q) ||
        phone.includes(q) ||
        assignedZone.includes(q);

      const matchStatus =
        statusFilter === "ALL" ||
        (statusFilter === "READY" && team.computed.status === "Sẵn sàng") ||
        (statusFilter === "MOVING" && team.computed.status === "Đang di chuyển") ||
        (statusFilter === "RESCUING" && team.computed.status === "Đang cứu hộ") ||
        (statusFilter === "NEEDS_HELP" && team.computed.status === "Cần hỗ trợ") ||
        (statusFilter === "OFF_DUTY" && (team.computed.status === "Tạm ngừng hỗ trợ" || team.computed.status === "Tạm dừng"));

      const matchSpecialty =
        specialtyFilter === "ALL" || profile.specialty === specialtyFilter;

      return matchSearch && matchStatus && matchSpecialty;
    });
  }, [rescuers, searchQuery, statusFilter, specialtyFilter]);

  const activeAnomalies = useMemo(() => {
    return anomalies.filter((a) => !dismissedAnomalyIds.has(a.id));
  }, [anomalies, dismissedAnomalyIds]);

  const teamPoints = useMemo<MapPoint[]>(
    () => rescuers
      .filter((team) => team.computed.hasGps && team.computed.lat && team.computed.lng)
      .map((team) => {
        const offDuty = team.computed.status === "Tạm dừng" || team.computed.status === "Tạm ngừng hỗ trợ";
        return {
          id: String(team.id), kind: "team", icon: TEAM.icon,
          lat: Number(team.computed.lat), lng: Number(team.computed.lng),
          color: offDuty ? TEAM.offDutyHex : TEAM.hex, rank: offDuty ? 0 : 1,
          width: 60, height: 52,
          alwaysSingle: team.computed.status === "Cần hỗ trợ", // luôn hiện rõ đội đang cần chi viện
        };
      }),
    [rescuers]
  );

  return (
    <AdminLayout>
      <div className="space-y-6">
        <DataNotice loading={loading} error={loadError} onRetry={() => void fetchRescuers(ALL_FOLLOW_KEYS, true)} hasData={rescuers.length > 0 || zones.length > 0} />
        {/* Header Action Bar */}
        <div className="flex justify-end">
          <div className="flex flex-wrap items-center gap-2.5 w-full xl:w-auto">
            <div className="flex items-center gap-2 text-xs text-slate-500 bg-white px-3 py-2 rounded-btn border border-slate-200 shadow-xs mr-auto xl:mr-0">
              <Clock size={14} className="text-slate-400" />
              <span>Cập nhật: {lastUpdated.toLocaleTimeString("vi-VN")}</span>
              <button
                onClick={() => void fetchRescuers(ALL_FOLLOW_KEYS, true)}
                disabled={isRefreshing}
                title="Làm mới ngay"
                className="ml-1 text-blue-600 hover:text-blue-800 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw size={14} className={isRefreshing ? "animate-spin" : ""} />
              </button>
            </div>

            <button
              onClick={() => setShowFilterBar(!showFilterBar)}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-btn font-medium text-xs transition border cursor-pointer ${showFilterBar
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                }`}
            >
              <Filter size={14} />
              Lọc đội {statusFilter !== "ALL" || specialtyFilter !== "ALL" ? "(1+)" : ""}
            </button>

            <button
              onClick={() => navigate("/notification-broadcast")}
              className="btn-secondary flex items-center gap-1.5 text-xs !py-2 cursor-pointer"
            >
              <Radio size={14} />
              Thông báo khẩn
            </button>

            <button
              onClick={() => setShowAIAssignment(true)}
              className="btn-primary flex items-center gap-1.5 text-xs !py-2 cursor-pointer"
            >
              <Zap size={14} />
              Gợi ý phân công
            </button>
          </div>
        </div>

        {/* ── KPI Thống kê Quân số (Đưa lên đầu trang) ── */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3.5">
          <div className="stat-card">
            <span className="text-xs font-semibold text-slate-500 block mb-1">
              Tổng quân số
            </span>
            <p className="text-2xl font-bold text-slate-900">{counts.total} <span className="text-xs text-slate-400 font-medium">Đội</span></p>
          </div>

          <div className="stat-card">
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-slate-500">
                Sẵn sàng / Rảnh
              </span>
            </div>
            <p className="text-2xl font-bold text-slate-900">{counts.ready} <span className="text-xs text-slate-400 font-medium">Đội</span></p>
          </div>

          <div className="stat-card">
            <span className="text-xs font-semibold text-slate-500 block mb-1">
              Đang di chuyển
            </span>
            <p className="text-2xl font-bold text-slate-900">{counts.moving} <span className="text-xs text-slate-400 font-medium">Đội</span></p>
          </div>

          <div className="stat-card">
            <span className="text-xs font-semibold text-slate-500 block mb-1">
              Đang cứu hộ
            </span>
            <p className="text-2xl font-bold text-slate-900">{counts.rescuing} <span className="text-xs text-slate-400 font-medium">Đội</span></p>
          </div>

          <div className={`stat-card ${counts.needsHelp > 0 ? "!border-red-300 bg-red-50" : ""}`}>
            <div className="flex items-center justify-between mb-1">
              <span className="text-xs font-semibold text-slate-500">
                Cần hỗ trợ gấp
              </span>
              {counts.needsHelp > 0 && <span className="w-2 h-2 rounded-full bg-brand"></span>}
            </div>
            <p className={`text-2xl font-bold ${counts.needsHelp > 0 ? "text-red-700" : "text-slate-900"}`}>{counts.needsHelp} <span className="text-xs text-slate-400 font-medium">Đội</span></p>
          </div>

          <div className="stat-card">
            <span className="text-xs font-semibold text-slate-500 block mb-1">
              Tạm dừng / Nghỉ
            </span>
            <p className="text-2xl font-bold text-slate-900">{counts.offDuty} <span className="text-xs text-slate-400 font-medium">Đội</span></p>
          </div>
        </div>

        {/* ── Thanh bộ lọc mở rộng (Khi ấn nút LỌC ĐỘI) ── */}
        {showFilterBar && (
          <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-wrap items-center gap-4 animate-in fade-in slide-in-from-top-2">
            <div className="flex-1 min-w-[240px]">
              <label className="text-xs font-bold text-slate-500 block mb-1.5">
                Tìm kiếm đội
              </label>
              <div className="relative">
                <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  placeholder="Tìm theo tên đội, đội trưởng, SĐT, vùng..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 border border-slate-200 rounded-xl text-sm focus:outline-none focus:border-blue-500 bg-slate-50 focus:bg-white transition"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery("")}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>
            </div>

            <div className="w-full sm:w-auto min-w-[180px]">
              <label className="text-xs font-bold text-slate-500 block mb-1.5">
                Trạng thái
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="ALL">Tất cả trạng thái</option>
                <option value="READY">Sẵn sàng / Rảnh</option>
                <option value="MOVING">Đang di chuyển</option>
                <option value="RESCUING">Đang cứu hộ</option>
                <option value="NEEDS_HELP">Cần hỗ trợ khẩn</option>
                <option value="OFF_DUTY">Tạm dừng / Tạm ngừng hỗ trợ</option>
              </select>
            </div>

            <div className="w-full sm:w-auto min-w-[180px]">
              <label className="text-xs font-bold text-slate-500 block mb-1.5">
                Chuyên môn
              </label>
              <select
                value={specialtyFilter}
                onChange={(e) => setSpecialtyFilter(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-semibold text-slate-700 bg-slate-50 focus:bg-white focus:outline-none focus:border-blue-500 cursor-pointer"
              >
                <option value="ALL">Tất cả chuyên môn</option>
                <option value="SEARCH_RESCUE">Tìm kiếm & Cứu nạn</option>
                <option value="MEDICAL">Y tế cấp cứu</option>
                <option value="LOGISTICS">Hậu cần & Tiếp tế</option>
                <option value="COMMAND">Chỉ huy hoạt động cứu hộ</option>
              </select>
            </div>

            {(searchQuery || statusFilter !== "ALL" || specialtyFilter !== "ALL") && (
              <button
                onClick={() => {
                  setSearchQuery("");
                  setStatusFilter("ALL");
                  setSpecialtyFilter("ALL");
                }}
                className="mt-auto px-3 py-2 text-xs font-bold text-red-600 hover:bg-red-50 rounded-xl transition"
              >
                Đặt lại lọc
              </button>
            )}
          </div>
        )}

        {/* ── KHU VỰC BẢN ĐỒ HOẠT ĐỘNG CỨU HỘ & CẢNH BÁO ── */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
          {/* Bản đồ định vị GPS */}
          <div
            className={`bg-white rounded-card shadow-sm border border-slate-200 overflow-hidden flex flex-col transition-all duration-300 ${mapExpanded ? "lg:col-span-3 h-[700px]" : "lg:col-span-2 h-[560px]"
              }`}
          >
            {/* Header điều khiển bản đồ */}
            <div className="p-4 border-b border-slate-100 flex items-center justify-between bg-white flex-wrap gap-3">
              <div className="flex items-center gap-2">
                <div className="w-2.5 h-2.5 rounded-full bg-brand"></div>
                <h2 className="font-bold text-slate-900 text-sm">
                  Bản đồ Vị trí trực tiếp
                </h2>
                <span className="text-xs text-slate-400">
                  ({rescuers.filter((r) => r.computed.hasGps).length}/{rescuers.length} đội phát GPS)
                </span>
              </div>

              <div className="flex items-center gap-2 flex-1 max-w-md justify-end">
                {/* Ô tìm kiếm địa điểm bản đồ */}
                <form onSubmit={handleSearchMap} className="flex flex-1 max-w-xs">
                  <input
                    type="text"
                    placeholder="Tìm địa điểm (Đà Nẵng, Huế...)..."
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-l-xl text-xs outline-none focus:border-blue-500"
                    value={searchMapQuery}
                    onChange={(e) => setSearchMapQuery(e.target.value)}
                  />
                  <button
                    type="submit"
                    disabled={searchMapLoading}
                    className="bg-slate-800 text-white px-3 py-1.5 rounded-r-xl text-xs font-bold hover:bg-slate-900 disabled:opacity-50"
                  >
                    {searchMapLoading ? "..." : "Tìm"}
                  </button>
                </form>

                {/* Nút FitBounds */}
                <button
                  onClick={handleFitBoundsAll}
                  title="Căn bản đồ bao quát tất cả lực lượng"
                  className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition text-xs font-bold flex items-center gap-1 shrink-0"
                >
                  <Crosshair size={15} />
                  <span className="hidden sm:inline">Bao quát</span>
                </button>

                {/* Nút Mở rộng bản đồ */}
                <button
                  onClick={() => setMapExpanded(!mapExpanded)}
                  title={mapExpanded ? "Thu gọn bản đồ" : "Mở rộng bản đồ"}
                  className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition shrink-0"
                >
                  {mapExpanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>
              </div>
            </div>

            {/* Khung bản đồ Leaflet */}
            <div className="flex-1 w-full relative isolate">
              <MapContainer
                center={mapCenter || [16.0544, 108.2022]}
                zoom={mapZoom}
                style={{ height: "100%", width: "100%", position: "absolute", inset: 0 }}
              >
                <MapController center={mapCenter} zoom={mapZoom} bounds={mapBounds} />
                <TileLayer
                  attribution='&copy; <a href="https://maps.google.com">Google Maps</a>'
                  url="https://{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}"
                  subdomains={['mt0', 'mt1', 'mt2', 'mt3']}
                  maxZoom={20}
                />

                {/* Vòng tròn các Vùng sự cố (Zones) */}
                {/* {zones.map((z) => {
                  const lat = parseFloat(z.location_lat);
                  const lng = parseFloat(z.location_lng);
                  if (isNaN(lat) || isNaN(lng)) return null;

                  const isCritical = z.severity === "CRITICAL";
                  const strokeColor = isCritical ? "#DC2626" : z.status === "ACTIVE" ? "#EA580C" : "#2563EB";

                  return (
                    <Circle
                      key={`zone-${z.id}`}
                      center={[lat, lng]}
                      radius={Number(z.radius_meters || z.radius) || 300}
                      pathOptions={{
                        color: strokeColor,
                        fillColor: strokeColor,
                        fillOpacity: 0.12,
                        weight: 2,
                      }}
                    >
                      <Popup>
                        <div className="p-1 max-w-[220px]">
                          <span className="text-xs font-bold text-slate-400">
                            Khu vực sự cố
                          </span>
                          <h4 className="font-bold text-slate-900 text-sm mt-0.5">{z.name}</h4>
                          <div className="flex items-center gap-2 mt-2 text-xs">
                            <span className={`px-2 py-0.5 rounded font-bold ${isCritical ? "bg-red-100 text-red-700" : "bg-orange-100 text-orange-700"}`}>
                              {z.severity}
                            </span>
                            <span className="text-slate-600">Nạn nhân: <b>{z.people_affected || 0}</b></span>
                          </div>
                        </div>
                      </Popup>
                    </Circle>
                  );
                })} */}

                {/* Marker Tín hiệu SOS */}
                {/* {sosSignals.map((sos) => {
                  const sLat = parseFloat(sos.location_lat);
                  const sLng = parseFloat(sos.location_lng);
                  if (isNaN(sLat) || isNaN(sLng)) return null;

                  return (
                    <Marker
                      key={`sos-${sos.id}`}
                      position={[sLat, sLng]}
                      icon={createSosDivIcon()}
                    >
                      <Popup>
                        <div className="p-1 max-w-[240px]">
                          <div className="flex items-center gap-1.5 text-red-600 font-bold text-xs mb-1">
                            <Flame size={14} /> Tín hiệu SOS
                          </div>
                          <h4 className="font-bold text-slate-900 text-sm">
                            {sos.emergency_type || "Cứu nạn khẩn cấp"}
                          </h4>
                          <p className="text-xs text-slate-600 mt-1">
                            Người gửi: <b>{sos.citizen_name || "Người dân"}</b> ({sos.phone_number || "Không có SĐT"})
                          </p>
                          <p className="text-xs text-slate-500 mt-1 bg-slate-50 p-1.5 rounded">
                            {sos.note || "Không có ghi chú thêm."}
                          </p>
                        </div>
                      </Popup>
                    </Marker>
                  );
                })} */}

                {/* Marker Các Đội cứu hộ */}
                <MapLayout points={teamPoints} labels={{ team: "đội cứu hộ" }}>
                  {(singles) => rescuers.map((team) => {
                    const pin = singles.get(`team:${team.id}`);
                    if (!pin) return null;
                    const profile = team.rescuer_profile || {};

                    return (
                      <Marker
                        key={`team-${team.id}`}
                        position={[pin.lat, pin.lng]}
                        icon={createRescuerDivIcon(
                          team.computed.status,
                          profile.unit_name || team.full_name
                        )}
                      >
                        <Popup>
                          <div className="p-2 min-w-[240px]">
                            <div className="flex items-center justify-between gap-2 border-b pb-2 mb-2">
                              <div>
                                <h3 className="font-bold text-slate-900 text-sm">
                                  {profile.unit_name || team.full_name}
                                </h3>
                                <p className="text-xs text-slate-500">
                                  Chỉ huy: {team.full_name}
                                </p>
                              </div>
                              <span
                                className={`text-xs font-bold px-2 py-0.5 rounded-full ${team.computed.status === "Cần hỗ trợ"
                                  ? "bg-red-100 text-red-700"
                                  : team.computed.status === "Đang cứu hộ"
                                    ? "bg-amber-100 text-amber-700"
                                    : team.computed.status === "Đang di chuyển"
                                      ? "bg-blue-100 text-blue-700"
                                      : team.computed.status === "Chờ phản hồi"
                                        ? "bg-yellow-100 text-yellow-800"
                                        : "bg-green-100 text-green-700"
                                  }`}
                              >
                                {team.computed.status}
                              </span>
                            </div>

                            <div className="space-y-1 text-xs text-slate-600">
                              <p>
                                Chuyên môn: <b>{SPECIALTY_LABELS[profile.specialty] || "Cứu hộ tổng hợp"}</b>
                              </p>
                              <p>
                                Vùng phụ trách: <b>{team.computed.assignedZoneName ? `Vùng ${team.computed.assignedZoneName}` : "Chưa có"}</b>
                              </p>
                              <p>
                                Số điện thoại: <b>{team.phone || "Chưa cập nhật"}</b>
                              </p>
                              {team.computed.anomalies?.length > 0 && (
                                <p className="text-red-600 font-bold bg-red-50 p-1.5 rounded mt-2">
                                  {team.computed.anomalies.join(", ")}
                                </p>
                              )}
                            </div>

                            {/* Nút thao tác từ popup */}
                            <div className="mt-3 flex items-center gap-2">
                              <button
                                onClick={() => setSelectedDetailTeam(team)}
                                className="flex-1 bg-slate-800 hover:bg-slate-900 text-white py-1.5 px-2 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1 shadow-sm cursor-pointer"
                              >
                                <Eye size={13} />
                                <span>Chi tiết đội</span>
                              </button>
                              {team.computed.status === "Sẵn sàng" && (
                                <button
                                  onClick={() => setAssigningTeam(team)}
                                  className="flex-1 bg-blue-600 hover:bg-blue-700 text-white py-1.5 px-2 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1 shadow-sm cursor-pointer"
                                >
                                  <UserPlus size={13} />
                                  <span>Mời hỗ trợ</span>
                                </button>
                              )}
                            </div>
                          </div>
                        </Popup>
                      </Marker>
                    );
                  })}
                </MapLayout>

                {/* Chú giải trạng thái trên bản đồ - đặt trong MapContainer để popup (z-1000) đè lên trên */}
                <div
                  onMouseDown={(e) => e.stopPropagation()}
                  className="absolute bottom-4 left-4 z-[450] bg-white/95 backdrop-blur-sm p-3 rounded-2xl border border-slate-200 shadow-lg text-xs font-semibold space-y-1.5 pointer-events-auto"
                >
                  <div className="font-bold text-slate-900">{TEAM.icon} Đội cứu hộ, chấm ở góc là trạng thái</div>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full bg-green-600"></span>
                    <span>Sẵn sàng / Rảnh</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full bg-blue-600"></span>
                    <span>Đang di chuyển</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full bg-amber-600"></span>
                    <span>Đang cứu hộ</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full bg-red-600"></span>
                    <span>Cần hỗ trợ khẩn</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-3 h-3 rounded-full bg-slate-500"></span>
                    <span>Tạm dừng / Tạm ngừng hỗ trợ</span>
                  </div>
                </div>
              </MapContainer>
            </div>
          </div>

          {/* Cột Cảnh báo Hoạt động cứu hộ & Gợi ý Điều phối */}
          {!mapExpanded && (
            <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm flex flex-col h-[560px]">
              <div className="flex items-center justify-between mb-4 border-b border-slate-100 pb-3">
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <AlertTriangle className="shrink-0 text-amber-500" size={20} />
                  Cảnh báo & Điều phối
                </h2>
                <span className="shrink-0 text-xs font-bold bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full">
                  {activeAnomalies.length} cảnh báo
                </span>
              </div>

              <div className="space-y-4 flex-1 overflow-y-auto pr-1">
                {/* Bất thường GPS / Hoạt động cứu hộ */}
                <div>
                  <p className="text-xs font-bold text-slate-400 mb-2">
                    Bất thường phát hiện
                  </p>
                  {activeAnomalies.length > 0 ? (
                    <div className="space-y-2.5">
                      {activeAnomalies.map((a) => (
                        <div
                          key={a.id}
                          className={`p-3.5 rounded-2xl border transition relative ${a.type === "danger"
                            ? "bg-red-50/80 border-red-200 text-red-900"
                            : "bg-amber-50/80 border-amber-200 text-amber-900"
                            }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="text-xs font-bold">
                              {a.title}
                            </span>
                            <button
                              type="button"
                              disabled={resolvingAnomalyId === a.id}
                              onClick={() => (a.logId ? void handleResolveAnomaly(a) : hideAnomaly(a.id))}
                              title={a.logId ? "Lưu là đã xử lý và nhắc đội" : "Ẩn cảnh báo này, không lưu lên hệ thống"}
                              className="shrink-0 rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                            >
                              {a.logId ? "Đã xử lý" : "Ẩn tạm"}
                            </button>
                          </div>
                          <p className="text-xs mt-1 font-medium leading-relaxed opacity-90">
                            {a.desc}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="bg-slate-50 border border-slate-100 rounded-2xl p-4 text-center">
                      <CheckCircle2 size={24} className="text-green-500 mx-auto mb-1.5" />
                      <p className="text-xs font-semibold text-slate-600">
                        Không có cảnh báo cần xác minh nào.
                      </p>
                    </div>
                  )}
                </div>

                {/* Gợi ý cân bằng nguồn lực */}
                <div className="pt-2">
                  <p className="text-xs font-bold text-slate-400 mb-2">
                    Gợi ý phân bổ lực lượng
                  </p>
                  {suggestions.length > 0 ? (
                    <div className="space-y-2.5">
                      {suggestions.map((s) => (
                        <div
                          key={s.id}
                          className={`p-3.5 rounded-2xl border ${s.type === "danger"
                            ? "bg-red-50/60 border-red-200 text-red-900"
                            : "bg-blue-50/60 border-blue-200 text-blue-900"
                            }`}
                        >
                          <span className="text-xs font-bold block">
                            {s.title}
                          </span>
                          <p className="text-xs mt-1 font-medium leading-relaxed opacity-90">
                            {s.desc}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="bg-slate-50 border border-slate-100 rounded-2xl p-3 text-center">
                      <p className="text-xs text-slate-500 italic">
                        Nguồn lực tại các vùng đang được cân đối tốt.
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ── DANH SÁCH CÁC ĐỘI CỨU TRỢ ── */}
        <div className="space-y-4 pt-4">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <h2 className="text-2xl font-bold text-slate-900">
                Danh sách Lực lượng Cứu trợ
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Hiển thị {filteredRescuers.length} / {rescuers.length} đội theo bộ lọc
              </p>
            </div>
          </div>

          {loading ? (
            <div className="bg-white p-12 rounded-3xl border border-slate-200 text-center">
              <RefreshCw size={28} className="animate-spin text-blue-600 mx-auto mb-3" />
              <p className="text-sm font-bold text-slate-600">Đang tải dữ liệu lực lượng cứu trợ...</p>
            </div>
          ) : filteredRescuers.length === 0 ? (
            <div className="bg-white p-12 rounded-3xl border border-slate-200 text-center">
              <Users size={36} className="text-slate-300 mx-auto mb-3" />
              <h3 className="text-base font-bold text-slate-700">Không tìm thấy đội cứu trợ nào</h3>
              <p className="text-xs text-slate-400 mt-1">
                Hãy thử thay đổi từ khóa tìm kiếm hoặc đặt lại bộ lọc.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredRescuers.map((team) => (
                <TeamCard
                  key={team.id}
                  team={team}
                  onLocate={() => handleLocateTeam(team)}
                  onQuickAssign={() => setAssigningTeam(team)}
                  onViewDetail={() => setSelectedDetailTeam(team)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ── MODAL MỜI THAM GIA HỖ TRỢ TRỰC TIẾP ── */}
      {assigningTeam && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 animate-in fade-in">
          <div className="bg-white rounded-modal w-full max-w-lg shadow-xl p-6 border border-slate-100">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-5">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Mời tham gia hỗ trợ Cứu hộ
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Phân công cho: <b>{assigningTeam.rescuer_profile?.unit_name || assigningTeam.full_name}</b>
                </p>
              </div>
              <button
                onClick={() => setAssigningTeam(null)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-500"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleQuickAssignSubmit} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">
                  Chọn Vùng sự cố mục tiêu *
                </label>
                <select
                  required
                  value={assignZoneId}
                  onChange={(e) => setAssignZoneId(e.target.value)}
                  className="w-full px-3 py-2.5 border border-slate-300 rounded-xl text-sm font-semibold focus:outline-none focus:border-blue-600 bg-white"
                >
                  <option value="">-- Chọn khu vực cần cứu trợ --</option>
                  {zones
                    .filter((z) => z.status === "ACTIVE")
                    .map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.name} ({z.severity} - {z.people_affected || 0} nạn nhân)
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 block mb-1.5">
                  Ghi chú & Mệnh lệnh chỉ huy
                </label>
                <textarea
                  rows={3}
                  value={assignNotes}
                  onChange={(e) => setAssignNotes(e.target.value)}
                  placeholder="Ghi chú chi tiết mục tiêu, điểm tập kết hoặc lưu ý an toàn..."
                  className="w-full p-3 border border-slate-300 rounded-xl text-sm focus:outline-none focus:border-blue-600"
                ></textarea>
              </div>

              <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setAssigningTeam(null)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition"
                >
                  Hủy bỏ
                </button>
                <button
                  type="submit"
                  disabled={submittingAssign}
                  className="px-5 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-sm transition disabled:opacity-50"
                >
                  {submittingAssign ? "Đang gửi..." : "Gửi lời mời hỗ trợ "}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── MODAL AI TỰ ĐỘNG ĐIỀU PHỐI ── */}
      {showAIAssignment && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in">
          <div className="bg-white rounded-modal w-full max-w-6xl h-[90vh] overflow-hidden flex flex-col relative shadow-2xl">
            <div className="absolute top-0 left-0 w-full flex justify-end p-4 z-10 pointer-events-none">
              <button
                onClick={() => setShowAIAssignment(false)}
                className="w-10 h-10 rounded-full bg-white shadow-md border border-gray-200 flex items-center justify-center hover:bg-gray-100 text-gray-700 pointer-events-auto transition"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto bg-gray-50">
              <AIAssignment
                isModal={true}
                onAssigned={() => {
                  void fetchRescuers(["missions", "rescuers", "zones"]);
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL CHI TIẾT ĐỘI CỨU HỘ ── */}
      <TeamDetailModal
        isOpen={Boolean(selectedDetailTeam)}
        team={selectedDetailTeam}
        onClose={() => setSelectedDetailTeam(null)}
        onLocate={(t) => {
          handleLocateTeam(t || selectedDetailTeam);
          setSelectedDetailTeam(null);
        }}
        onAssign={(t) => {
          setAssigningTeam(t || selectedDetailTeam);
          setSelectedDetailTeam(null);
        }}
      />
    </AdminLayout>
  );
}

// Cache địa chỉ reverse-geocode từ tọa độ GPS để tránh gọi trùng khi danh sách tự refresh
const gpsAddressCache = new Map<string, string>();
const gpsInFlight = new Map<string, Promise<string>>();

function formatBigDataCloudAddress(data: any): string {
  const parts = [
    data?.locality,
    data?.city,
    data?.principalSubdivision,
  ]
    .filter(Boolean)
    .map((value) => String(value).trim());

  const unique = [...new Set(parts)];

  return unique.join(", ");
}

// Hàng đợi tuần tự cho Nominatim (tối đa ~1 req/s theo policy, tránh lỗi 429 khi nhiều đội cùng lúc)
let nominatimQueue: Promise<any> = Promise.resolve();
function fetchNominatimSequential(lat: number, lng: number): Promise<string> {
  const task = nominatimQueue.then(async () => {
    await new Promise((r) => setTimeout(r, 1100));
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lng}&format=jsonv2&accept-language=vi`
    );
    if (!res.ok) return "";
    const data = await res.json();
    const addr = data?.address || {};
    const parts = [
      [addr.house_number, addr.road].filter(Boolean).join(" "),
      addr.suburb || addr.quarter || addr.village || addr.town,
      addr.city_district || addr.district || addr.county,
      addr.city || addr.state,
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(", ") : data?.display_name || "";
  });
  nominatimQueue = task.catch(() => "");
  return task;
}

function resolveGpsAddress(lat: number, lng: number): Promise<string> {
  const key = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const cached = gpsAddressCache.get(key);
  if (cached) return Promise.resolve(cached);

  const pending = gpsInFlight.get(key);
  if (pending) return pending;

  const req = (async () => {
    try {
      // Ưu tiên BigDataCloud client reverse-geocode (CORS đầy đủ, không chặn nhiều req song song)
      const res = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=vi`
      );
      if (res.ok) {
        const data = await res.json();
        const formatted = formatBigDataCloudAddress(data);
        if (formatted) {
          gpsAddressCache.set(key, formatted);
          return formatted;
        }
      }
    } catch {
      // Fallback sang Nominatim tuần tự bên dưới
    }

    try {
      const nomAddr = await fetchNominatimSequential(lat, lng);
      if (nomAddr) {
        gpsAddressCache.set(key, nomAddr);
        return nomAddr;
      }
    } catch {
      // Bỏ qua nếu offline
    }

    return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
  })().finally(() => {
    gpsInFlight.delete(key);
  });

  gpsInFlight.set(key, req);
  return req;
}

// ── COMPONENT THẺ TỪNG ĐỘI CỨU TRỢ (TeamCard) ─────────────────────────
interface TeamCardProps {
  team: any;
  onLocate: () => void;
  onQuickAssign: () => void;
  onViewDetail: () => void;
}

function TeamCard({ team, onLocate, onQuickAssign, onViewDetail }: TeamCardProps) {
  const navigate = useNavigate();
  const profile = team.rescuer_profile || {};
  const computed = team.computed || {};

  const [showHistory, setShowHistory] = useState(false);
  const [history, setHistory] = useState<any[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [gpsAddress, setGpsAddress] = useState<string>("");

  useEffect(() => {
    if (!computed.hasGps || computed.lat === null || computed.lng === null) {
      setGpsAddress("");
      return;
    }
    let cancelled = false;
    resolveGpsAddress(computed.lat, computed.lng).then((addr) => {
      if (!cancelled) setGpsAddress(addr);
    });
    return () => {
      cancelled = true;
    };
  }, [computed.hasGps, computed.lat, computed.lng]);

  const fetchHistory = async () => {
    setHistoryLoading(true);
    try {
      const resp = await api.missions.getHistory(team.id);
      const data = resp?.data ?? resp;
      setHistory(data.results || []);
    } catch (err) {
      console.error("Lỗi lấy lịch sử cứu hộ:", err);
      setHistory([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleOpenHistory = () => {
    setShowHistory(true);
    fetchHistory();
  };

  const handleCopyPhone = () => {
    if (!team.phone) return;
    navigator.clipboard.writeText(team.phone);
    setCopiedPhone(true);
    setTimeout(() => setCopiedPhone(false), 2000);
  };

  const isNeedsHelp = computed.status === "Cần hỗ trợ";

  return (
    <>
      <div
        className={`bg-white rounded-2xl shadow-sm border p-5 flex flex-col xl:flex-row items-start xl:items-center justify-between gap-6 transition-all hover:shadow-md ${isNeedsHelp
          ? "border-red-400 bg-red-50/20 shadow-red-100 ring-2 ring-red-400/30"
          : computed.anomalies?.length > 0
            ? "border-amber-300 bg-amber-50/10"
            : "border-slate-200"
          }`}
      >
        {/* Nhóm thông tin cốt lõi */}
        <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 w-full">
          {/* Đơn vị & Tên */}
          <div className="lg:col-span-2">
            <div className="flex items-center gap-2 mb-1">
              <span
                className={`text-xs font-bold px-2 py-0.5 rounded ${computed.status === "Cần hỗ trợ"
                  ? "bg-red-600 text-white animate-pulse"
                  : computed.status === "Đang cứu hộ"
                    ? "bg-amber-100 text-amber-800"
                    : computed.status === "Đang di chuyển"
                      ? "bg-blue-100 text-blue-800"
                      : computed.status === "Chờ phản hồi"
                        ? "bg-yellow-100 text-yellow-800"
                        : computed.status === "Sẵn sàng"
                          ? "bg-green-100 text-green-800"
                          : "bg-slate-100 text-slate-600"
                  }`}
              >
                {computed.status}
              </span>
              <span className="text-xs font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                {SPECIALTY_LABELS[profile.specialty] || profile.specialty || "Cứu hộ"}
              </span>
            </div>

            <h3
              onClick={onViewDetail}
              className="text-base font-bold text-slate-900 leading-snug cursor-pointer hover:text-blue-600 transition flex items-center gap-1.5 group"
              title="Nhấp để xem chi tiết đội cứu hộ"
            >
              <span>{profile.unit_name || team.full_name}</span>
              <Eye size={14} className="opacity-0 group-hover:opacity-100 text-blue-600 transition shrink-0" />
            </h3>
            <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-2">
              <span>Đội trưởng: <b>{team.full_name}</b></span>
              {team.phone && (
                <button
                  onClick={handleCopyPhone}
                  className="inline-flex items-center gap-1 text-slate-600 hover:text-blue-600 text-xs font-semibold"
                  title="Sao chép số điện thoại"
                >
                  <Phone size={12} />
                  <span>{team.phone}</span>
                  {copiedPhone && <span className="text-xs text-green-600 font-bold">Đã sao chép</span>}
                </button>
              )}
            </p>
          </div>

          {/* Vùng phụ trách */}
          <div>
            <span className="text-xs font-bold text-slate-400 block mb-0.5">
              Vùng phụ trách
            </span>
            <p className="text-sm font-bold text-slate-800">
              {computed.assignedZoneName ? `Vùng ${computed.assignedZoneName}` : <span className="text-slate-400 italic">Chưa có nhiệm vụ</span>}
            </p>
            {computed.currentZone && (
              <span className="text-xs text-slate-500 block mt-0.5">
                Có mặt tại: <b>{computed.currentZone.name}</b>
              </span>
            )}
          </div>

          {/* Tọa độ GPS */}
          <div>
            <span className="text-xs font-bold text-slate-400 block mb-0.5">
              Tín hiệu GPS
            </span>
            {computed.hasGps ? (
              <div className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                <span className="w-2 h-2 rounded-full bg-green-500 shrink-0"></span>
                <span>{computed.lat.toFixed(4)}, {computed.lng.toFixed(4)}</span>
                <button
                  type="button"
                  onClick={onLocate}
                  title="Xem vị trí trên bản đồ"
                  className="p-1 rounded-md text-blue-600 hover:bg-blue-50 hover:text-blue-700 transition cursor-pointer"
                >
                  <Crosshair size={14} />
                </button>
              </div>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded">
                Chưa có GPS
              </span>
            )}
            <p className="text-xs text-slate-500 mt-1 flex items-start gap-1 leading-snug">
              <MapPin size={11} className="text-slate-400 shrink-0 mt-0.5" />
              <span>
                {computed.hasGps
                  ? gpsAddress || "Đang xác định địa chỉ từ GPS..."
                  : "Chưa có vị trí GPS"}
              </span>
            </p>
          </div>

          {/* Cấp bậc & Cảnh báo */}
          <div>
            <span className="text-xs font-bold text-slate-400 block mb-0.5">
              Cấp bậc / trực
            </span>
            <p className="text-xs font-bold text-slate-700">
              {profile.rank || "Hạng 1"} • {profile.is_on_duty ? "Sẵn sàng hỗ trợ" : "Tạm ngừng hỗ trợ"}
            </p>
            {computed.anomalies?.length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1">
                <span className="text-xs font-bold bg-red-100 text-red-700 px-1.5 py-0.5 rounded">
                  Phát hiện bất thường
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Menu thao tác 3 chấm */}
        <div className="flex items-center shrink-0 w-full xl:w-auto justify-end border-t xl:border-t-0 pt-3 xl:pt-0 border-slate-100">
          <ActionMenu
            menuWidthClass="w-44"
            items={[
              {
                key: "detail",
                label: "Chi tiết",
                icon: <Eye size={14} />,
                onClick: onViewDetail,
                className: "text-[#005FAF] hover:bg-blue-50",
              },
              ...(computed.hasGps
                ? [
                  {
                    key: "locate",
                    label: "Định vị",
                    icon: <Navigation size={14} />,
                    onClick: onLocate,
                    className: "text-blue-700 hover:bg-blue-50",
                  },
                ]
                : []),
              ...(computed.status === "Sẵn sàng"
                ? [
                  {
                    key: "assign",
                    label: "Mời hỗ trợ",
                    icon: <UserPlus size={14} />,
                    onClick: onQuickAssign,
                    className: "text-emerald-700 hover:bg-emerald-50",
                  },
                ]
                : []),
              {
                key: "history",
                label: "Lịch sử",
                icon: <Clock size={14} />,
                onClick: handleOpenHistory,
                dividerBefore: true,
                className: "text-slate-700 hover:bg-slate-50",
              },
            ] as ActionMenuItem[]}
          />
        </div>
      </div>

      {/* ── MODAL LỊCH SỬ NHIỆM VỤ CỦA ĐỘI ── */}
      {showHistory && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/40 backdrop-blur-sm p-4 animate-in fade-in">
          <div className="w-full max-w-2xl bg-white rounded-3xl shadow-2xl p-6 border border-slate-100">
            <div className="flex items-center justify-between mb-5 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Lịch sử Nhiệm vụ Hoạt động cứu hộ
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Đội: <b>{profile.unit_name || team.full_name}</b> ({team.phone || "Không SĐT"})
                </p>
              </div>
              <button
                onClick={() => setShowHistory(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 flex items-center justify-center text-slate-600"
              >
                <X size={16} />
              </button>
            </div>

            {historyLoading ? (
              <div className="py-12 text-center">
                <RefreshCw size={24} className="animate-spin text-blue-600 mx-auto mb-2" />
                <p className="text-xs text-slate-500">Đang tải lịch sử nhiệm vụ...</p>
              </div>
            ) : history.length === 0 ? (
              <div className="py-12 text-center bg-slate-50 rounded-2xl">
                <Shield size={32} className="text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-bold text-slate-700">Chưa có lịch sử nhiệm vụ nào</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Đội chưa được phân công hoặc chưa hoàn thành nhiệm vụ nào.
                </p>
              </div>
            ) : (
              <div className="max-h-[380px] overflow-y-auto border border-slate-100 rounded-2xl">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-xs font-bold text-slate-500 sticky top-0">
                    <tr>
                      <th className="p-3.5">Khu vực</th>
                      <th className="p-3.5">Vai trò</th>
                      <th className="p-3.5">Trạng thái</th>
                      <th className="p-3.5">Thời gian</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {history.map((item: any, idx: number) => {
                      const isComplete = item.status === "COMPLETED";
                      const isCancelled = item.status === "CANCELLED";

                      return (
                        <tr key={idx} className="hover:bg-slate-50 transition">
                          <td className="p-3.5 font-bold">
                            {(() => {
                              const zoneId = typeof item.zone === "object" ? item.zone?.id : item.zone;
                              return zoneId ? (
                                <button
                                  type="button"
                                  onClick={() => navigate(`/details-rescue-zone/${zoneId}`)}
                                  className="inline-flex items-center gap-1.5 text-blue-600 hover:text-blue-800 hover:underline font-bold text-left transition cursor-pointer group"
                                  title="Xem chi tiết khu vực cứu hộ này"
                                >
                                  <span>Vùng {item.zone_name || item.zone || "N/A"}</span>
                                  <ExternalLink size={12} className="opacity-70 group-hover:opacity-100 transition shrink-0" />
                                </button>
                              ) : (
                                <span className="text-slate-900">Vùng {item.zone_name || item.zone || "N/A"}</span>
                              );
                            })()}
                          </td>
                          <td className="p-3.5 text-slate-600">
                            {item.role || "Cứu hộ"}
                          </td>
                          <td className="p-3.5">
                            <span
                              className={`px-2 py-0.5 rounded text-xs font-bold ${isComplete
                                ? "bg-green-100 text-green-700"
                                : isCancelled
                                  ? "bg-slate-100 text-slate-600"
                                  : "bg-blue-100 text-blue-700"
                                }`}
                            >
                              {item.status || "Đang xử lý"}
                            </span>
                          </td>
                          <td className="p-3.5 text-slate-500">
                            {item.completed_at
                              ? new Date(item.completed_at).toLocaleString("vi-VN")
                              : item.joined_at
                                ? `Bắt đầu: ${new Date(item.joined_at).toLocaleDateString("vi-VN")}`
                                : "N/A"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex justify-end mt-5 pt-3 border-t border-slate-100">
              <button
                onClick={() => setShowHistory(false)}
                className="px-4 py-2 bg-slate-900 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition"
              >
                Đóng lại
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
