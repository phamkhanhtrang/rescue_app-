import React, { useEffect, useState, useMemo, useCallback, useRef } from "react";
import { useSosRealtime } from "../../hooks/useSosRealtime";
import { useAutoRefresh } from "../../hooks/useAutoRefresh";
import { useZoneRealtime } from "../../hooks/useZoneRealtime";
import { useRescueRealtime } from "../../hooks/useRescueRealtime";
import { useRescuerRealtime } from "../../hooks/useRescuerRealtime";
import { useFieldReportRealtime } from "../../hooks/useFieldReportRealtime";
import { useNavigate, useSearchParams } from "react-router-dom";
import AdminLayout from "../../components/AdminLayout";
import SOSDetailModal from "../../components/SOSDetailModal";
import TeamDetailModal from "../../components/TeamDetailModal";
import FieldReportDetailModal from "../../components/FieldReportDetailModal";
import {
  MapContainer,
  TileLayer,
  Circle,
  Marker,
  Popup,
  Tooltip,
  Polyline,
  useMap,
  useMapEvents,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";
import { api } from "../../services/api";
import { toast } from "../../utils/feedback";
import {
  EMERGENCY_TYPE,
  HAZARD_ICON,
  HAZARD_STATUS,
  SEVERITY,
  SOS_VERIFICATION,
  TEAM,
  ZONE,
  getSosVerification,
  getZoneSymbol,
} from "../../constants/symbols";
import { createSosDivIcon, createZonePinIcon } from "../../utils/mapIcons";
import { ClusterMarker } from "../../components/MapCluster";
import { layoutPoints, type MapPoint } from "../../utils/mapLayout";
import DataNotice from "../../components/DataNotice";
import { apiErrorMessage } from "../../utils/apiError";
import { getSosOriginMeta } from "../../utils/sosSource";

const getEmergencyTypeLabel = (type?: string | null) => {
  if (!type) return "Yêu cầu Cứu nạn SOS";
  return EMERGENCY_TYPE[type.toUpperCase()]?.label || type;
};
import {
  Phone,
  MapPin,
  Users,
  Radio,
  Eye,
  Layers,
  Search,
  RefreshCw,
  ChevronRight,
  ChevronLeft,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Navigation,
  ExternalLink,
  Droplets,
  Info,
  Map as MapIcon,
  MessageSquare,
} from "lucide-react";

// Fix default Leaflet icon assets
const DefaultIcon = L.icon({
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
  iconSize: [25, 41],
  iconAnchor: [12, 41],
  popupAnchor: [1, -34],
});
L.Marker.prototype.options.icon = DefaultIcon;

// Map tile styles
const MAP_TILES: Record<
  "streets" | "satellite" | "clean",
  { label: string; url: string; subdomains?: string[]; attribution: string }
> = {
  streets: {
    label: "Đường phố",
    url: "https://{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}",
    subdomains: ["mt0", "mt1", "mt2", "mt3"],
    attribution: '&copy; <a href="https://maps.google.com">Google Maps</a>',
  },
  satellite: {
    label: "Vệ tinh",
    url: "https://{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}",
    subdomains: ["mt0", "mt1", "mt2", "mt3"],
    attribution: '&copy; <a href="https://maps.google.com">Google Satellite</a>',
  },
  clean: {
    label: "Nền sáng rõ",
    url: "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
    subdomains: ["a", "b", "c", "d"],
    attribution: '&copy; <a href="https://carto.com/">CARTO</a>',
  },
};

// Custom Controller for flyTo, FitBounds & Zoom tracking
function MapController({
  center,
  zoom,
  fitBoundsData,
  onZoomChange,
}: {
  center: [number, number] | null;
  zoom?: number;
  fitBoundsData?: [number, number][] | null;
  onZoomChange: (z: number) => void;
}) {
  const map = useMap();

  useMapEvents({
    zoomend: () => {
      onZoomChange(map.getZoom());
    },
  });

  useEffect(() => {
    if (center) {
      map.flyTo(center, zoom || 15, { duration: 1.0 });
    }
  }, [center, zoom, map]);

  useEffect(() => {
    if (fitBoundsData && fitBoundsData.length > 0) {
      const bounds = L.latLngBounds(fitBoundsData);
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
    }
  }, [fitBoundsData, map]);

  return null;
}

// ============================================================================
// COMPACT ICONS (28px - Không dùng nhãn chữ dài cố định trên mặt bản đồ)
// ============================================================================

// 1. Rescuer Icon (Gọn 28px)
const createRescuerDivIcon = (isOnDuty: boolean) => {
  const bg = isOnDuty ? TEAM.hex : TEAM.offDutyHex;
  return L.divIcon({
    className: "custom-leaflet-div-icon",
    html: `
      <div style="position: relative; width: 28px; height: 28px; display: flex; align-items: center; justify-content: center;">
        <div style="width: 26px; height: 26px; border-radius: 50%; background-color: ${bg}; border: 2px solid #FFFFFF; display: flex; align-items: center; justify-content: center; color: #FFFFFF; font-size: 13px; box-shadow: 0 2px 6px rgba(0,0,0,0.3); cursor: pointer;">
          ${TEAM.icon}
        </div>
        ${isOnDuty
        ? '<span style="position: absolute; top: 0px; right: 0px; width: 8px; height: 8px; border-radius: 50%; background-color: #22C55E; border: 1.5px solid #FFFFFF;"></span>'
        : ""
      }
      </div>
    `,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
};

// 2. Citizen Field Report Icon (Tròn 28px chỉ chứa Icon sự cố — không dùng thanh chữ dài gây đè)
const createFieldReportDivIcon = (rep: any) => {
  const emoji = HAZARD_ICON[rep.hazard_type] || "⚠️";
  let bg = "#EA580C"; // PENDING cam
  let border = "#FFFFFF";
  if (rep.status === "VERIFIED") {
    bg = "#DC2626"; // Đã xác thực đỏ
  } else if (rep.status === "RECEDING") {
    bg = "#D97706"; // Nước đang rút vàng
    border = "#FEF08A";
  } else if (rep.status === "CLEARED") {
    bg = "#16A34A"; // Đã thông xanh
  }

  return L.divIcon({
    className: "custom-leaflet-div-icon",
    html: `
      <div style="position: relative; width: 30px; height: 30px; display: flex; align-items: center; justify-content: center;">
        <div style="width: 26px; height: 26px; border-radius: 50%; background-color: ${bg}; border: 2px solid ${border}; display: flex; align-items: center; justify-content: center; font-size: 13px; box-shadow: 0 2px 6px rgba(0,0,0,0.35); cursor: pointer;">
          ${emoji}
        </div>
        ${rep.is_verified && rep.status !== "CLEARED"
        ? '<span style="position: absolute; bottom: -1px; right: -1px; width: 11px; height: 11px; border-radius: 50%; background-color: #DC2626; color: #FFF; font-size: 8px; font-weight: 900; display: flex; align-items: center; justify-content: center; border: 1.5px solid #FFF;"></span>'
        : ""
      }
      </div>
    `,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
    popupAnchor: [0, -14],
  });
};

const CLUSTER_LABELS: Record<string, string> = {
  sos: "tín hiệu SOS",
  zone: "vùng sự cố",
  report: "báo cáo hiện trường",
  rescuer: "đội cứu hộ",
};
const VERIFICATION_RANK = ["INCORRECT", "VERIFIED", "CHECKING", "UNVERIFIED"];
const SEVERITY_RANK = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
const REPORT_RANK = ["CLEARED", "RECEDING", "PENDING", "VERIFIED"];

const LegendDots = ({ items }: { items: { label: string; hex: string }[] }) => (
  <div className="flex flex-wrap gap-x-3 gap-y-1">
    {items.map((item) => (
      <span key={item.label} className="flex items-center gap-1">
        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: item.hex }} />
        {item.label}
      </span>
    ))}
  </div>
);

const ACTIVE_MISSION_STATUSES = new Set([
  "PENDING_ACCEPTANCE",
  "ACCEPTED",
  "ACTIVE",
  "ON_MY_WAY",
  "NEEDS_HELP",
]);

export default function AdminMapPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // Trên điện thoại bảng che hết bản đồ nên mặc định thu gọn
  const [tacticalOpen, setTacticalOpen] = useState(() => window.innerWidth >= 768);
  const [showLegend, setShowLegend] = useState(() => window.innerWidth >= 768);
  const [mapStyle, setMapStyle] = useState<"streets" | "satellite" | "clean">("streets");
  const [currentZoom, setCurrentZoom] = useState<number>(12);

  // Data states
  const [zones, setZones] = useState<any[]>([]);
  const [rescuers, setRescuers] = useState<any[]>([]);
  const [sosSignals, setSosSignals] = useState<any[]>([]);
  const [missions, setMissions] = useState<any[]>([]);
  const [fieldReports, setFieldReports] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState("");
  const [loadError, setLoadError] = useState("");
  const requestInFlight = useRef(false);
  const queuedKeys = useRef<Set<"zones" | "rescuers" | "sos" | "missions" | "fieldReports">>(new Set());
  const hasLoadedOnce = useRef(false);
  const mounted = useRef(false);

  // Map viewport & targets
  const [targetCenter, setTargetCenter] = useState<[number, number] | null>(null);
  const [targetZoom, setTargetZoom] = useState<number>(13);
  const [fitBoundsPoints, setFitBoundsPoints] = useState<[number, number][] | null>(null);

  // Search & Layer Filter states
  const [searchQuery, setSearchQuery] = useState("");
  const [searchLoading, setSearchLoading] = useState(false);
  const [showZones, setShowZones] = useState(true);
  const [showRescuers, setShowRescuers] = useState(true);
  const [showSos, setShowSos] = useState(true);
  const [showFieldReports, setShowFieldReports] = useState(true);
  const [severityFilter] = useState<string>("ALL");
  const [sosStatusFilter, setSosStatusFilter] = useState<string>("ALL");
  const [fieldReportStatusFilter, setFieldReportStatusFilter] = useState<string>("ACTIVE");

  // Tactical sidebar tab
  const [activeTab, setActiveTab] = useState<"sos" | "reports" | "teams" | "zones">("sos");

  // Modals
  const [selectedSosId, setSelectedSosId] = useState<string | null>(null);
  const [selectedTeam, setSelectedTeam] = useState<any | null>(null);
  const [selectedReport, setSelectedReport] = useState<any | null>(null);
  const linkedReportId = searchParams.get("fieldReport");
  const activeReportId = linkedReportId || selectedReport?.id || null;

  const closeFieldReport = () => {
    setSelectedReport(null);
    if (linkedReportId) {
      setSearchParams((current) => {
        const next = new URLSearchParams(current);
        next.delete("fieldReport");
        return next;
      }, { replace: true });
    }
  };

  // State setters are stable, so the sources never change.
  const sources = useMemo(() => ({
    zones: {
      label: "vùng",
      request: api.zones.getAll,
      apply: (rows: any[]) => setZones(rows.filter((z: any) => z.status !== "RESOLVED")),
    },
    rescuers: {
      label: "đội cứu hộ",
      request: api.rescuers.getAll,
      apply: (rows: any[]) => setRescuers(rows.filter((team: any) => team.is_active)),
    },
    sos: {
      label: "SOS",
      request: api.sos.getAll,
      apply: (rows: any[]) =>
        setSosSignals(rows.filter((s: any) => s.status !== "RESOLVED" && s.status !== "CANCELLED")),
    },
    missions: {
      label: "nhiệm vụ",
      request: api.missions.getAll,
      apply: (rows: any[]) => setMissions(rows),
    },
    fieldReports: {
      label: "báo cáo hiện trường",
      request: api.fieldReports.getAll,
      apply: (rows: any[]) => setFieldReports(rows),
    },
  }), []);

  // Fetch map data (all sources on initial load/refresh, or only changed sources on realtime events)
  const fetchData = useCallback(
    async (keys: Array<"zones" | "rescuers" | "sos" | "missions" | "fieldReports"> = ["zones", "rescuers", "sos", "missions", "fieldReports"]) => {
      if (requestInFlight.current) {
        keys.forEach((key) => queuedKeys.current.add(key));
        return;
      }
      requestInFlight.current = true;
      if (!hasLoadedOnce.current) setLoading(true);
      try {
        const failures = new Map<string, string>();
        let anyUpdated = false;

        await Promise.all(
          keys.map(async (key) => {
            const source = sources[key];
            try {
              const response = await source.request();
              const rows = response?.data?.results || response?.data || [];
              if (!Array.isArray(rows)) throw new Error("Dữ liệu không đúng định dạng");
              if (!mounted.current) return;
              source.apply(rows);
              anyUpdated = true;
            } catch (error) {
              failures.set(key, `${source.label}: ${apiErrorMessage(error)}`);
            }
          })
        );

        if (mounted.current) {
          if (anyUpdated) {
            hasLoadedOnce.current = true;
            setLastUpdated(new Date().toLocaleTimeString("vi-VN"));
          }
          setLoadError(
            failures.size ? `Không cập nhật được ${[...failures.values()].join("; ")}.` : ""
          );
        }
      } catch (err) {
        console.error("Lỗi lấy dữ liệu bản đồ:", err);
        if (mounted.current) setLoadError(apiErrorMessage(err));
      } finally {
        requestInFlight.current = false;
        if (mounted.current) setLoading(false);
        if (mounted.current && queuedKeys.current.size > 0) {
          const nextKeys = [...queuedKeys.current];
          queuedKeys.current.clear();
          void fetchData(nextKeys);
        }
      }
    },
    [sources]
  );

  useEffect(() => {
    mounted.current = true;
    const cached = Object.values(sources).map((source) => ({ source, data: source.request.peek() }));
    if (cached.every(({ data }) => data)) {
      cached.forEach(({ source, data }) => source.apply(data.results || []));
      hasLoadedOnce.current = true;
    }
    void fetchData();
    return () => {
      mounted.current = false;
    };
  }, [fetchData, sources]);

  useAutoRefresh(() => fetchData());

  useSosRealtime(() => {
    void fetchData(["sos"]);
  });

  useZoneRealtime(() => {
    void fetchData(["zones"]);
  });

  useRescueRealtime(() => {
    void fetchData(["missions"]);
  });

  useRescuerRealtime(() => {
    void fetchData(["rescuers"]);
  });

  useFieldReportRealtime(() => {
    void fetchData(["fieldReports"]);
  });

  // Active mission counts & zone IDs
  const missionCountByZone = useMemo(() => {
    const counts: Record<string, number> = {};
    missions.forEach((m: any) => {
      if (ACTIVE_MISSION_STATUSES.has(m.status) && m.zone) {
        const zId = String(m.zone);
        counts[zId] = (counts[zId] || 0) + 1;
      }
    });
    return counts;
  }, [missions]);

  const activeMissionZoneIds = useMemo(
    () => new Set(Object.keys(missionCountByZone)),
    [missionCountByZone]
  );

  // Coordinate helpers
  const getZoneCoords = (z: any): [number, number] | null => {
    const lat = Number(z.location_lat);
    const lng = Number(z.location_lng);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180 &&
      lat !== 0
    ) {
      return [lat, lng];
    }
    return null;
  };

  const getSosCoords = (s: any): [number, number] | null => {
    const lat = Number(s.location_lat);
    const lng = Number(s.location_lng);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180 &&
      lat !== 0
    ) {
      return [lat, lng];
    }
    return null;
  };

  const getRescuerCoords = (r: any): [number, number] | null => {
    const lat = Number(r.rescuer_profile?.current_lat ?? r.current_lat);
    const lng = Number(r.rescuer_profile?.current_lng ?? r.current_lng);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180 &&
      lat !== 0
    ) {
      return [lat, lng];
    }
    return null;
  };

  const getReportCoords = (rep: any): [number, number] | null => {
    if (Array.isArray(rep?.road_geometry) && rep.road_geometry.length >= 2) {
      const mid = rep.road_geometry[Math.floor(rep.road_geometry.length / 2)];
      if (Array.isArray(mid) && mid.length >= 2) {
        const mLat = Number(mid[0]);
        const mLng = Number(mid[1]);
        if (
          Number.isFinite(mLat) &&
          Number.isFinite(mLng) &&
          Math.abs(mLat) <= 90 &&
          Math.abs(mLng) <= 180 &&
          mLat !== 0
        ) {
          return [mLat, mLng];
        }
      }
    }
    const lat = Number(rep.location_lat);
    const lng = Number(rep.location_lng);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      Math.abs(lat) <= 90 &&
      Math.abs(lng) <= 180 &&
      lat !== 0
    ) {
      return [lat, lng];
    }
    return null;
  };

  // Filtered lists
  const filteredZones = useMemo(() => {
    return zones.filter((z) => {
      if (severityFilter !== "ALL" && z.severity !== severityFilter) return false;
      return true;
    });
  }, [zones, severityFilter]);

  const filteredSos = useMemo(() => {
    return sosSignals.filter((s) => {
      if (sosStatusFilter === "UNVERIFIED") {
        return s.verification_status === "UNVERIFIED" || !s.verification_status;
      }
      if (sosStatusFilter === "CHECKING") {
        return s.verification_status === "CHECKING";
      }
      if (sosStatusFilter === "VERIFIED") {
        return s.verification_status === "VERIFIED";
      }
      return true;
    });
  }, [sosSignals, sosStatusFilter]);

  const filteredFieldReports = useMemo(() => {
    return fieldReports.filter((rep) => {
      if (fieldReportStatusFilter === "ACTIVE") {
        return ["PENDING", "VERIFIED", "RECEDING"].includes(rep.status);
      }
      if (fieldReportStatusFilter === "DANGER") {
        return ["PENDING", "VERIFIED"].includes(rep.status);
      }
      if (fieldReportStatusFilter === "RECEDING") {
        return rep.status === "RECEDING";
      }
      if (fieldReportStatusFilter === "CLEARED") {
        return rep.status === "CLEARED";
      }
      return true;
    });
  }, [fieldReports, fieldReportStatusFilter]);

  // ==========================================================================
  // GOM CỤM SOS KHI THU NHỎ (ZOOM <= 13) & TÁCH ĐIỂM TRÙNG KHI PHÓNG TO
  // ==========================================================================
  const { clusters, decollidedMap } = useMemo(() => {
    const points: MapPoint[] = [];
    const add = (coords: [number, number] | null, point: Omit<MapPoint, "lat" | "lng">) => {
      if (coords) points.push({ ...point, lat: coords[0], lng: coords[1] });
    };

    if (showSos) {
      filteredSos.forEach((s) => {
        const status = s.verification_status || "UNVERIFIED";
        add(getSosCoords(s), {
          id: String(s.id), kind: "sos", icon: "🆘",
          color: getSosVerification(status).hex, rank: VERIFICATION_RANK.indexOf(status),
        });
      });
    }
    if (showZones) {
      filteredZones.forEach((z) =>
        add(getZoneCoords(z), {
          id: String(z.id), kind: "zone", icon: ZONE.icon,
          color: getZoneSymbol(z, false).hex, rank: SEVERITY_RANK.indexOf(z.severity), anchored: true,
        })
      );
    }
    if (showFieldReports) {
      filteredFieldReports.forEach((rep) => {
        const color = rep.status === "CLEARED" ? "#16A34A"
          : rep.status === "RECEDING" ? "#D97706"
          : rep.status === "VERIFIED" ? "#DC2626" : "#EA580C";
        add(getReportCoords(rep), {
          id: String(rep.id), kind: "report", icon: HAZARD_ICON[rep.hazard_type] || "⚠️",
          color, rank: REPORT_RANK.indexOf(rep.status),
        });
      });
    }
    if (showRescuers) {
      rescuers.forEach((r) => {
        const onDuty = Boolean(r.rescuer_profile?.is_on_duty);
        add(getRescuerCoords(r), {
          id: String(r.id), kind: "rescuer", icon: TEAM.icon,
          color: onDuty ? TEAM.hex : TEAM.offDutyHex, rank: onDuty ? 1 : 0,
        });
      });
    }

    const placed = layoutPoints(points, currentZoom);
    return {
      clusters: placed.filter((p) => p.members.length > 1),
      decollidedMap: new Map(
        placed.filter((p) => p.members.length === 1).map((p) => [p.key, {
          origCoords: [p.origLat, p.origLng] as [number, number],
          displayCoords: [p.lat, p.lng] as [number, number],
          isOffset: p.isOffset,
        }])
      ),
    };
  }, [
    currentZoom,
    showSos,
    showFieldReports,
    showRescuers,
    showZones,
    filteredSos,
    filteredFieldReports,
    filteredZones,
    rescuers,
  ]);

  // Search via Nominatim
  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearchLoading(true);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
          searchQuery
        )}`
      );
      const data = await res.json();
      if (data && data.length > 0) {
        const lat = parseFloat(data[0].lat);
        const lon = parseFloat(data[0].lon);
        setTargetCenter([lat, lon]);
        setTargetZoom(14);
      } else {
        toast.info("Không tìm thấy địa điểm này. Vui lòng thử từ khóa khác!");
      }
    } catch (err) {
      console.error("Lỗi tìm kiếm:", err);
      toast.error("Lỗi kết nối dịch vụ tìm kiếm.");
    } finally {
      setSearchLoading(false);
    }
  };

  // Fit bounds to show all markers
  const handleFitAll = () => {
    const allPoints: [number, number][] = [];
    zones.forEach((z) => {
      const c = getZoneCoords(z);
      if (c) allPoints.push(c);
    });
    sosSignals.forEach((s) => {
      const c = getSosCoords(s);
      if (c) allPoints.push(c);
    });
    rescuers.forEach((r) => {
      const c = getRescuerCoords(r);
      if (c) allPoints.push(c);
    });
    filteredFieldReports.forEach((rep) => {
      const c = getReportCoords(rep);
      if (c) allPoints.push(c);
    });

    if (allPoints.length > 0) {
      setFitBoundsPoints(allPoints);
    } else {
      setTargetCenter([16.0544, 108.2022]);
      setTargetZoom(12);
    }
  };

  // Focus actions
  const focusOnSos = (s: any) => {
    const coords = getSosCoords(s);
    if (coords) {
      setTargetCenter(coords);
      setTargetZoom(17);
    } else {
      toast.info("Tín hiệu này chưa có tọa độ hợp lệ.");
    }
  };

  const focusOnRescuer = (r: any) => {
    const coords = getRescuerCoords(r);
    if (coords) {
      setTargetCenter(coords);
      setTargetZoom(16);
    } else {
      toast.info("Đội cứu hộ này chưa cập nhật định vị GPS.");
    }
  };

  const focusOnZone = (z: any) => {
    const coords = getZoneCoords(z);
    if (coords) {
      setTargetCenter(coords);
      setTargetZoom(15);
    } else {
      toast.info("Vùng này chưa có tọa độ hợp lệ.");
    }
  };

  const focusOnReport = (rep: any) => {
    const coords = getReportCoords(rep);
    if (coords) {
      setTargetCenter(coords);
      setTargetZoom(17);
    }
  };

  // Quick metrics
  const unverifiedSosCount = sosSignals.filter(
    (s) =>
      s.verification_status === "UNVERIFIED" ||
      !s.verification_status ||
      s.verification_status === "CHECKING"
  ).length;
  const onDutyTeamsCount = rescuers.filter((r) => r.rescuer_profile?.is_on_duty).length;
  const criticalZonesCount = zones.filter((z) => z.severity === "CRITICAL").length;
  const activeFieldReportsCount = fieldReports.filter((r) =>
    ["PENDING", "VERIFIED", "RECEDING"].includes(r.status)
  ).length;
  const verifiedFieldReportsCount = fieldReports.filter((r) => r.status === "VERIFIED").length;

  const currentTile = MAP_TILES[mapStyle];

  return (
    <AdminLayout fullWidth={true}>
      <style>{`
        .custom-leaflet-div-icon {
          background: transparent !important;
          border: none !important;
        }
      `}</style>

      <div className="px-4 pt-2">
        <DataNotice
          loading={loading}
          error={loadError}
          onRetry={() => void fetchData()}
          hasData={hasLoadedOnce.current}
        />
      </div>

      {/* Tactical Sub-Header */}
      <div className="bg-white border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shadow-xs shrink-0 z-20">
        <div className="flex items-center gap-2 sm:gap-3 overflow-x-auto text-xs py-0.5">
          <button
            onClick={() => {
              setTacticalOpen(true);
              setActiveTab("sos");
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 rounded-lg border border-red-200 font-semibold shrink-0 transition cursor-pointer"
          >
            <Radio className="w-3.5 h-3.5 text-red-600" />
            <span>
              SOS cần xử lý: <b>{sosSignals.length}</b>
            </span>
            {unverifiedSosCount > 0 && (
              <span className="bg-red-600 text-white px-1.5 py-0.2 rounded-full text-xs font-bold">
                {unverifiedSosCount} chưa xác minh
              </span>
            )}
          </button>

          <button
            onClick={() => {
              setTacticalOpen(true);
              setActiveTab("reports");
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-orange-50 hover:bg-orange-100 text-orange-800 rounded-lg border border-orange-200 font-semibold shrink-0 transition cursor-pointer"
          >
            <Droplets className="w-3.5 h-3.5 text-orange-600" />
            <span>
              Điểm ngập / Sự cố đường: <b>{activeFieldReportsCount}</b>
            </span>
            {verifiedFieldReportsCount > 0 && (
              <span className="bg-orange-600 text-white px-1.5 py-0.2 rounded-full text-xs font-bold">
                {verifiedFieldReportsCount} đã xác thực
              </span>
            )}
          </button>

          <button
            onClick={() => {
              setTacticalOpen(true);
              setActiveTab("teams");
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg border border-blue-200 font-medium shrink-0 transition cursor-pointer"
          >
            <Users className="w-3.5 h-3.5 text-blue-600" />
            <span>
              Đội trực chiến: <b>{onDutyTeamsCount}/{rescuers.length}</b>
            </span>
          </button>

          <button
            onClick={() => {
              setTacticalOpen(true);
              setActiveTab("zones");
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded-lg border border-amber-200 font-medium shrink-0 transition cursor-pointer"
          >
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
            <span>
              Vùng sự cố: <b>{criticalZonesCount} nguy cấp / {zones.length}</b>
            </span>
          </button>
        </div>

        {/* Quick Actions */}
        <div className="flex items-center gap-2 text-xs">
          <div className="hidden md:flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200">
            {(["streets", "satellite", "clean"] as const).map((st) => (
              <button
                key={st}
                onClick={() => setMapStyle(st)}
                className={`px-2 py-1 rounded-md text-xs font-bold transition cursor-pointer ${mapStyle === st
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
                  }`}
              >
                {MAP_TILES[st].label}
              </button>
            ))}
          </div>

          <button
            onClick={() => setShowLegend(!showLegend)}
            title="Bật/Tắt bảng chú thích ký hiệu"
            className={`px-2.5 py-1.5 border rounded-lg flex items-center gap-1 font-medium transition cursor-pointer ${showLegend
              ? "bg-blue-50 border-blue-300 text-blue-700"
              : "border-slate-300 text-slate-700 hover:bg-slate-50"
              }`}
          >
            <Info className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Ký hiệu</span>
          </button>

          <button
            onClick={handleFitAll}
            title="Thu phóng toàn cảnh"
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 flex items-center gap-1 font-medium transition cursor-pointer"
          >
            <Navigation className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Toàn cảnh</span>
          </button>

          <button
            onClick={() => void fetchData()}
            disabled={loading}
            title="Làm mới dữ liệu"
            className="px-2.5 py-1.5 border border-slate-300 rounded-lg text-slate-700 hover:bg-slate-50 flex items-center gap-1 font-medium transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin text-blue-600" : ""}`} />
            <span className="hidden sm:inline">Làm mới</span>
          </button>

          <button
            onClick={() => setTacticalOpen(!tacticalOpen)}
            className="px-3 py-1.5 bg-slate-800 text-white rounded-lg hover:bg-slate-900 flex items-center gap-1.5 font-semibold transition cursor-pointer shadow-xs"
          >
            {tacticalOpen ? (
              <ChevronRight className="w-3.5 h-3.5" />
            ) : (
              <ChevronLeft className="w-3.5 h-3.5" />
            )}
            <span>{tacticalOpen ? "Thu gọn bảng" : "Mở bảng tác chiến"}</span>
          </button>
        </div>
      </div>

      {/* Map Workspace */}
      <div className="flex-1 flex overflow-hidden relative">
        <div className="flex-1 h-full relative">
          <MapContainer
            center={[16.0544, 108.2022]}
            zoom={12}
            className="h-full w-full z-0 relative"
          >
            <MapController
              center={targetCenter}
              zoom={targetZoom}
              fitBoundsData={fitBoundsPoints}
              onZoomChange={setCurrentZoom}
            />

            {/* Floating Search & Layer Filter Bar */}
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className={`absolute top-3 left-14 z-[450] flex flex-col gap-2 max-w-[calc(100%-70px)] pointer-events-none transition-opacity ${selectedSosId || activeReportId ? "opacity-0 pointer-events-none" : ""
                }`}
            >
              <form
                onSubmit={handleSearch}
                className="flex items-center bg-white/95 backdrop-blur-md rounded-xl shadow-lg border border-slate-200 overflow-hidden pointer-events-auto w-72 sm:w-80"
              >
                <div className="pl-3 text-slate-400">
                  <Search className="w-4 h-4" />
                </div>
                <input
                  type="text"
                  placeholder="Tìm địa điểm (Đà Nẵng, Huế, Hà Nội...)"
                  className="w-full px-3 py-2 text-xs outline-none bg-transparent text-slate-800"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                <button
                  type="submit"
                  disabled={searchLoading}
                  className="px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shrink-0 transition cursor-pointer"
                >
                  {searchLoading ? "..." : "Tìm"}
                </button>
              </form>

              <div className="bg-white/95 backdrop-blur-md rounded-xl shadow-md border border-slate-200 p-2 flex flex-wrap items-center gap-1.5 text-xs pointer-events-auto">
                <span className="text-xs font-bold text-slate-500 flex items-center gap-1 pl-1 mr-1">
                  <Layers className="w-3 h-3 text-slate-600" /> Lớp:
                </span>

                <button
                  onClick={() => setShowZones(!showZones)}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${showZones
                    ? "bg-amber-100 border-amber-300 text-amber-900"
                    : "bg-slate-100 border-slate-200 text-slate-400"
                    }`}
                >
                  <span className="w-2.5 h-2.5 rounded-full border-2 border-red-600 bg-red-500/20" />
                  <span>Vùng sự cố ({filteredZones.length})</span>
                </button>

                <button
                  onClick={() => setShowSos(!showSos)}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${showSos
                    ? "bg-red-100 border-red-300 text-red-800"
                    : "bg-slate-100 border-slate-200 text-slate-400"
                    }`}
                >
                  <span>🆘</span>
                  <span>Tín hiệu SOS ({filteredSos.length})</span>
                </button>

                <button
                  onClick={() => setShowFieldReports(!showFieldReports)}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${showFieldReports
                    ? "bg-orange-100 border-orange-300 text-orange-900"
                    : "bg-slate-100 border-slate-200 text-slate-400"
                    }`}
                >
                  <span>🌊</span>
                  <span>Điểm ngập/Sự cố ({filteredFieldReports.length})</span>
                </button>

                <button
                  onClick={() => setShowRescuers(!showRescuers)}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${showRescuers
                    ? "bg-blue-100 border-blue-300 text-blue-800"
                    : "bg-slate-100 border-slate-200 text-slate-400"
                    }`}
                >
                  <span>{TEAM.icon}</span>
                  <span>Đội cứu hộ ({rescuers.length})</span>
                </button>
              </div>
            </div>

            {/* Interactive Visual Map Legend (Bottom Left) */}
            {showLegend && (
              <div
                onMouseDown={(e) => e.stopPropagation()}
                className="absolute bottom-11 left-3 z-[450] bg-white/95 backdrop-blur-md p-3 rounded-xl shadow-lg border border-slate-200 text-xs text-slate-700 w-64 space-y-2 pointer-events-auto"
              >
                <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                  <span className="font-bold text-slate-900 flex items-center gap-1">
                    <MapIcon className="w-3.5 h-3.5 text-blue-600" />
                    Chú thích ký hiệu
                  </span>
                  <button
                    onClick={() => setShowLegend(false)}
                    className="text-slate-400 hover:text-slate-700 font-bold px-1 cursor-pointer"
                  >
                    ✕
                  </button>
                </div>

                <div className="space-y-1.5">
                  <div className="font-bold text-slate-900">Điểm SOS của người dân</div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {[SOS_VERIFICATION.UNVERIFIED, SOS_VERIFICATION.CHECKING, SOS_VERIFICATION.VERIFIED].map((v) => (
                      <span key={v.label} className="flex items-center gap-1.5">
                        <span
                          className="w-3.5 h-3.5 rounded rotate-45 flex items-center justify-center shrink-0"
                          style={{ backgroundColor: v.hex }}
                        >
                          <span className="-rotate-45 text-white text-[5px] font-bold leading-none">{v.glyph}</span>
                        </span>
                        {v.label}
                      </span>
                    ))}
                  </div>

                  <div className="font-bold text-slate-900 pt-1">{ZONE.icon} Vùng sự cố (màu theo mức độ)</div>
                  <LegendDots items={Object.values(SEVERITY)} />
                  <div className="flex items-center gap-3">
                    <span className="flex items-center gap-1.5">
                      <span className="w-4 h-4 rounded-full border-2 border-slate-600 shrink-0" /> Chưa có đội
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="w-4 h-4 rounded-full border-2 border-dashed border-slate-600 shrink-0" /> Đã có đội
                    </span>
                  </div>

                  <div className="font-bold text-slate-900 pt-1">Báo cáo hiện trường</div>
                  <div>🌊 Ngập • 🌲 Cây đổ • ⛰️ Sạt lở • ⚡ Điện • 🚧 Chặn đường</div>
                  <LegendDots items={HAZARD_STATUS} />

                  <div className="flex items-center gap-2 pt-1">
                    <span
                      className="w-5 h-5 rounded-full flex items-center justify-center text-xs shrink-0"
                      style={{ backgroundColor: TEAM.hex }}
                    >
                      {TEAM.icon}
                    </span>
                    <span>Đội cứu hộ (chấm xanh: trực chiến, nền xám: nghỉ)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 rounded-full border-2 border-red-600 bg-white font-bold shrink-0">{ZONE.icon} 3</span>
                    <span>Cụm 3 điểm cùng loại, bấm để phóng to</span>
                  </div>
                </div>
              </div>
            )}

            {/* Map Status Timestamp */}
            <div
              onMouseDown={(e) => e.stopPropagation()}
              className="absolute bottom-3 left-3 z-[450] bg-white/90 backdrop-blur-xs px-2.5 py-1 rounded-lg shadow-sm border border-slate-200 text-xs text-slate-500 flex items-center gap-1.5 pointer-events-none"
            >
              <Clock className="w-3 h-3 text-slate-400" />
              <span>
                Cập nhật: <b>{lastUpdated || "Đang tải..."}</b> • Zoom: <b>{currentZoom}x</b>
              </span>
              <span className="w-1.5 h-1.5 rounded-full bg-green-500" />
            </div>

            <TileLayer
              key={mapStyle}
              attribution={currentTile.attribution}
              url={currentTile.url}
              subdomains={currentTile.subdomains}
              maxZoom={20}
            />

            {/* 1. Lớp Vùng sự cố (vòng tròn mờ + ghim tâm, ghim được tách khỏi các điểm trùng) */}
            {showZones &&
              filteredZones.map((zone) => {
                const coords = getZoneCoords(zone);
                if (!coords) return null;
                const cfg = SEVERITY[zone.severity] || SEVERITY.MEDIUM;
                const hasTeam = activeMissionZoneIds.has(String(zone.id));
                const symbol = getZoneSymbol(zone, hasTeam);
                const strokeColor = symbol.hex;
                const radius = Number(zone.radius_meters || zone.radius) || 300;

                const pin = decollidedMap.get(`zone:${zone.id}`);
                const zoneInfo = (
                  <>
                    <Tooltip sticky direction="top">
                      <div className="text-xs font-bold">
                        {symbol.icon} {zone.name} ({zone.sos_count || 0} SOS) —{" "}
                        {hasTeam ? "Đã có đội" : "Chưa có đội"}
                      </div>
                    </Tooltip>

                    <Popup>
                      <div className="p-1 min-w-[230px]">
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${cfg.badge}`}>
                            {cfg.label}
                          </span>
                          <span
                            className={`text-xs font-bold px-2 py-0.5 rounded-full ${hasTeam
                              ? "bg-blue-100 text-blue-800"
                              : "bg-slate-100 text-slate-700"
                              }`}
                          >
                            {hasTeam ? `${TEAM.icon} Đã có đội` : "Chưa có đội"}
                          </span>
                        </div>

                        <h3 className="font-bold text-sm text-slate-900 mb-1">{zone.name}</h3>
                        <div className="space-y-1 text-xs text-slate-600 border-t border-slate-100 pt-1.5 mb-3">
                          <p>
                            Nạn nhân ước tính: <b>{zone.people_affected || 0} người</b>
                          </p>
                          <p>
                            Số tin SOS trong vùng: <b>{zone.sos_count || 0}</b>
                          </p>
                          <p>
                            {TEAM.icon} Đội cứu hộ: <b>{missionCountByZone[String(zone.id)] || 0}/{zone.rescuers_needed || 0}</b>
                          </p>
                        </div>

                        <button
                          onClick={() => navigate(`/details-rescue-zone/${zone.id}`)}
                          className="w-full py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <span>Xem chi tiết & Điều phối</span>
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      </div>
                    </Popup>
                  </>
                );

                return (
                  <React.Fragment key={`zone-${zone.id}`}>
                    <Circle
                      center={coords}
                      radius={radius}
                      pathOptions={{
                        color: strokeColor,
                        fillColor: strokeColor,
                        fillOpacity: currentZoom >= 15 ? 0.07 : 0.12,
                        weight: hasTeam ? 2 : 2.5,
                        dashArray: symbol.dash,
                      }}
                    >
                      {zoneInfo}
                    </Circle>
                    {pin && (
                      <Marker
                        position={pin.displayCoords}
                        icon={createZonePinIcon(symbol.hex, symbol.icon)}
                      >
                        {zoneInfo}
                      </Marker>
                    )}
                  </React.Fragment>
                );
              })}

            {/* 2. Lớp Báo cáo đoạn đường sự cố (Vẽ Polyline bám sát mặt đường thực tế + Pin 28px ở điểm giữa) */}
            {showFieldReports &&
              filteredFieldReports.map((rep) => {
                const pos = decollidedMap.get(`report:${rep.id}`);
                if (!pos) return null;
                const { origCoords, displayCoords, isOffset } = pos;
                const isVer = rep.status === "VERIFIED";
                const isReceding = rep.status === "RECEDING";
                const isCleared = rep.status === "CLEARED";

                const roadColor = isCleared
                  ? "#16A34A"
                  : isReceding
                    ? "#D97706"
                    : isVer
                      ? "#DC2626"
                      : "#EA580C";

                const roadGeometry: [number, number][] =
                  Array.isArray(rep.road_geometry) && rep.road_geometry.length >= 2
                    ? rep.road_geometry.map((pt: number[]) => [Number(pt[0]), Number(pt[1])])
                    : [
                      [origCoords[0] - 0.00055, origCoords[1] - 0.00055],
                      origCoords,
                      [origCoords[0] + 0.00055, origCoords[1] + 0.00055],
                    ];

                const icon = createFieldReportDivIcon(rep);

                return (
                  <React.Fragment key={`field-rep-${rep.id}`}>
                    {/* Vẽ đoạn đường sự cố bám sát mặt đường thực tế (kiểu Google Maps Traffic) */}
                    <Polyline
                      positions={roadGeometry}
                      pathOptions={{
                        color: "#FFFFFF",
                        weight: currentZoom >= 15 ? 11 : 8,
                        opacity: 0.92,
                        lineCap: "round",
                        lineJoin: "round",
                      }}
                    />
                    <Polyline
                      positions={roadGeometry}
                      pathOptions={{
                        color: roadColor,
                        weight: currentZoom >= 15 ? 7 : 5,
                        opacity: isCleared ? 0.75 : 0.95,
                        dashArray: isReceding ? "8, 6" : isVer || isCleared ? undefined : "6, 6",
                        lineCap: "round",
                        lineJoin: "round",
                      }}
                      eventHandlers={{
                        click: () => setSelectedReport(rep),
                      }}
                    >
                      <Tooltip sticky direction="top">
                        <span className="font-bold text-xs">
                          Đoạn đường sự cố (~{rep.segment_length_m || 150}m):{" "}
                          {rep.hazard_display || rep.hazard_type}
                          {rep.water_level_cm > 0 ? ` (${rep.water_level_cm}cm)` : ""}
                        </span>
                      </Tooltip>
                    </Polyline>

                    {/* Đường chỉ mảnh nối từ tâm đoạn đường tới icon nếu đã tách trùng */}
                    {isOffset && (
                      <Polyline
                        positions={[origCoords, displayCoords]}
                        pathOptions={{
                          color: "#64748B",
                          weight: 1.5,
                          dashArray: "3, 3",
                          opacity: 0.75,
                        }}
                      />
                    )}

                    <Marker position={displayCoords} icon={icon}>
                      <Tooltip direction="top" offset={[0, -14]}>
                        <span className="font-bold text-xs">
                          {HAZARD_ICON[rep.hazard_type] || "⚠️"}{" "}
                          {rep.hazard_display || rep.hazard_type}
                          {rep.water_level_cm > 0 ? ` (${rep.water_level_cm}cm)` : ""} —{" "}
                          {isCleared
                            ? "Đường đã thông"
                            : isReceding
                              ? "Nước đang rút"
                              : isVer
                                ? `Đã xác thực (+${rep.report_count})`
                                : "Chờ xác thực"}
                        </span>
                      </Tooltip>

                      <Popup>
                        <div className="p-1 min-w-[250px] max-w-[290px]">
                          <div className="flex items-center justify-between gap-1 mb-1.5">
                            <span
                              className={`text-xs font-bold px-2 py-0.5 rounded-full ${isCleared
                                ? "bg-emerald-100 text-emerald-700"
                                : isReceding
                                  ? "bg-amber-100 text-amber-800"
                                  : isVer
                                    ? "bg-red-100 text-red-700"
                                    : "bg-orange-100 text-orange-800"
                                }`}
                            >
                              {isCleared
                                ? "Đường đã thông"
                                : isReceding
                                  ? "Nước đang rút (Còn ngập)"
                                  : isVer
                                    ? `Đã xác thực (+${rep.report_count})`
                                    : "Chờ xác thực"}
                            </span>

                            {rep.incident_wave > 1 && (
                              <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                Đợt #{rep.incident_wave}
                              </span>
                            )}
                          </div>

                          <h4 className="font-bold text-slate-900 text-sm">
                            {HAZARD_ICON[rep.hazard_type] || "⚠️"}{" "}
                            {rep.hazard_display || rep.hazard_type}
                            {rep.water_level_cm > 0 ? ` — Ngập ${rep.water_level_cm}cm` : ""}
                          </h4>

                          <div className="mt-1 space-y-1 text-xs text-slate-600">
                            <p>
                              <b>{rep.address || "Tọa độ GPS thực địa"}</b>
                            </p>
                            <p>
                              Người báo: <b>{rep.reporter_name || "Người dân"}</b>
                            </p>
                            {rep.description && (
                              <p className="text-slate-500 line-clamp-2 bg-slate-50 p-1.5 rounded border border-slate-100">
                                {rep.description}
                              </p>
                            )}
                            {rep.vote_summary && (
                              <div className="flex items-center gap-2 pt-1 text-xs font-semibold">
                                <span className="text-red-600">
                                  Nguy hiểm: {rep.vote_summary.confirm_count}
                                </span>
                                <span className="text-amber-600">
                                  Đang rút: {rep.vote_summary.receding_count || 0}
                                </span>
                                <span className="text-emerald-600">
                                  Đã thông: {rep.vote_summary.cleared_count}
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="mt-3 pt-2 border-t border-slate-100">
                            <button
                              onClick={() => setSelectedReport(rep)}
                              className="w-full py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>Xem ghi chú ({rep.votes?.length || 0}) & Duyệt nhanh</span>
                            </button>
                          </div>
                        </div>
                      </Popup>
                    </Marker>
                  </React.Fragment>
                );
              })}

            {/* 3A. Các cụm ký hiệu cùng loại khi thu nhỏ bản đồ */}
            {clusters.map((point) => (
              <ClusterMarker key={point.key} point={point} label={CLUSTER_LABELS[point.kind]} />
            ))}

            {/* 3B. Lớp Tín hiệu SOS đơn lẻ (Tự động tách vòng tròn khi trùng tọa độ) */}
            {showSos &&
              filteredSos.map((sos) => {
                const pos = decollidedMap.get(`sos:${sos.id}`);
                if (!pos) return null;
                const { origCoords, displayCoords, isOffset } = pos;
                const icon = createSosDivIcon(sos.verification_status);

                return (
                  <React.Fragment key={`sos-${sos.id}`}>
                    {isOffset && (
                      <Polyline
                        positions={[origCoords, displayCoords]}
                        pathOptions={{
                          color: "#EF4444",
                          weight: 1.5,
                          dashArray: "3, 3",
                          opacity: 0.7,
                        }}
                      />
                    )}

                    <Marker position={displayCoords} icon={icon}>
                      <Tooltip direction="top" offset={[0, -14]}>
                        <span className="font-bold text-xs">
                          {sos.contact_name || sos.citizen_name || "Người dân"} (
                          {sos.people_count || 1} người)
                        </span>
                      </Tooltip>

                      <Popup>
                        <div className="p-1 min-w-[250px] max-w-[280px]">
                          <div className="flex items-center justify-between gap-1 mb-1.5">
                            <span
                              className={`text-xs font-bold px-2 py-0.5 rounded-full border ${getSosVerification(sos.verification_status).badge}`}
                            >
                              {getSosVerification(sos.verification_status).label}
                            </span>

                            <span className="text-xs text-slate-400">
                              {new Date(sos.sent_at || sos.created_at).toLocaleTimeString(
                                "vi-VN",
                                {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                }
                              )}
                            </span>
                          </div>

                          <h4 className="font-bold text-slate-900 text-sm flex items-center justify-between gap-1 flex-wrap">
                            <span>{getEmergencyTypeLabel(sos.emergency_type)}</span>
                            <div className="flex items-center gap-1">
                              {(() => {
                                const origin = getSosOriginMeta(sos);
                                return (
                                  <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-bold ${origin.badgeClass}`}>
                                    {origin.shortLabel}
                                  </span>
                                );
                              })()}
                              {sos.location_source === 'BLE_OFFLINE' && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-bold bg-slate-100 text-slate-800 border border-slate-300">
                                  BLE OFFLINE
                                </span>
                              )}
                            </div>
                          </h4>

                          <div className="mt-1 space-y-1 text-xs text-slate-600">
                            <p>
                              Người gửi:{" "}
                              <b>{sos.contact_name || sos.citizen_name || "Ẩn danh"}</b> (
                              {sos.people_count || 1} người)
                            </p>
                            {sos.address && (
                              <p className="text-xs text-slate-500 line-clamp-2">
                                {sos.address}
                              </p>
                            )}
                            <p className="flex items-center gap-1 text-blue-600 font-semibold">
                              <Phone className="w-3 h-3" />
                              <a
                                href={`tel:${sos.contact_phone || sos.phone}`}
                                className="hover:underline"
                              >
                                {sos.contact_phone || sos.phone || "Chưa có SĐT"}
                              </a>
                            </p>
                            <p className="text-slate-500 line-clamp-2">
                              {sos.description || sos.note || "Không có mô tả chi tiết"}
                            </p>
                            {sos.fake_sos_warning && (
                              <p className="p-1.5 rounded bg-red-50 border border-red-300 text-xs font-bold text-red-800">
                                {sos.fake_sos_warning}
                              </p>
                            )}
                          </div>

                          <div className="mt-3 pt-2 border-t border-slate-100">
                            <button
                              onClick={() => setSelectedSosId(sos.id)}
                              className={`w-full py-1.5 text-white rounded text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer ${sos.verification_status === "VERIFIED"
                                ? "bg-emerald-600 hover:bg-emerald-700"
                                : sos.verification_status === "CHECKING"
                                  ? "bg-blue-600 hover:bg-blue-700"
                                  : "bg-amber-500 hover:bg-amber-600"
                                }`}
                            >
                              {sos.verification_status === "VERIFIED" ? (
                                <>
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Đã xác minh · Xem chi tiết</span>
                                </>
                              ) : (
                                <>
                                  <Phone className="w-3.5 h-3.5" />
                                  <span>Gọi điện & Xác minh ngay</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      </Popup>
                    </Marker>
                  </React.Fragment>
                );
              })}

            {/* 4. Lớp Đội cứu hộ (Rescue Teams) */}
            {showRescuers &&
              rescuers.map((team) => {
                const pos = decollidedMap.get(`rescuer:${team.id}`);
                if (!pos) return null;
                const { origCoords, displayCoords, isOffset } = pos;
                const isOnDuty = Boolean(team.rescuer_profile?.is_on_duty);
                const icon = createRescuerDivIcon(isOnDuty);

                return (
                  <React.Fragment key={`rescuer-${team.id}`}>
                    {isOffset && (
                      <Polyline
                        positions={[origCoords, displayCoords]}
                        pathOptions={{
                          color: "#2563EB",
                          weight: 1.5,
                          dashArray: "3, 3",
                          opacity: 0.7,
                        }}
                      />
                    )}
                    <Marker position={displayCoords} icon={icon}>
                      <Tooltip direction="top" offset={[0, -14]}>
                        <span className="font-bold text-xs">
                          {TEAM.icon} {team.rescuer_profile?.unit_name || team.full_name}
                        </span>
                      </Tooltip>
                      <Popup>
                        <div className="p-1 min-w-[210px]">
                          <div className="flex items-center justify-between mb-1">
                            <span
                              className={`text-xs font-bold px-2 py-0.5 rounded-full ${isOnDuty
                                ? "bg-green-100 text-green-700"
                                : "bg-slate-100 text-slate-500"
                                }`}
                            >
                              {isOnDuty ? "Đang trực chiến" : "Nghỉ ca"}
                            </span>
                            <span className="text-xs text-blue-700 font-bold">
                              {team.rescuer_profile?.specialty || "Cứu hộ"}
                            </span>
                          </div>

                          <h4 className="font-bold text-slate-900 text-sm">
                            {team.rescuer_profile?.unit_name || team.full_name || "Đội Cứu Hộ"}
                          </h4>

                          <div className="mt-1 space-y-1 text-xs text-slate-600 border-t border-slate-100 pt-1.5">
                            <p>
                              Đội trưởng: <b>{team.full_name}</b>
                            </p>
                            <p className="flex items-center gap-1 text-blue-600">
                              <Phone className="w-3 h-3" />
                              <a
                                href={`tel:${team.phone}`}
                                className="hover:underline font-semibold"
                              >
                                {team.phone || "Chưa có SĐT"}
                              </a>
                            </p>
                            <p className="text-slate-400 text-xs">
                              GPS: {origCoords[0].toFixed(4)}, {origCoords[1].toFixed(4)}
                            </p>
                          </div>

                          <div className="mt-2.5 pt-2 border-t border-slate-100">
                            <button
                              onClick={() => setSelectedTeam(team)}
                              className="w-full py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded text-xs font-bold transition flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Xem chi tiết đội</span>
                            </button>
                          </div>
                        </div>
                      </Popup>
                    </Marker>
                  </React.Fragment>
                );
              })}
          </MapContainer>
        </div>

        {/* Right Column: Tactical Feed Sidebar */}
        <div
          className={`
            ${tacticalOpen ? "w-full md:w-[400px]" : "w-0 hidden"}
            transition-all duration-300 bg-white border-l border-slate-200 flex flex-col h-full shrink-0 z-10 shadow-lg
          `}
        >
          <div className="p-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-1 shrink-0">
            <div className="flex items-center gap-1 overflow-x-auto">
              <button
                onClick={() => setActiveTab("sos")}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 shrink-0 cursor-pointer ${activeTab === "sos"
                  ? "bg-red-600 text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-200"
                  }`}
              >
                <Radio className="w-3 h-3" />
                <span>SOS ({sosSignals.length})</span>
              </button>

              <button
                onClick={() => setActiveTab("reports")}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 shrink-0 cursor-pointer ${activeTab === "reports"
                  ? "bg-orange-600 text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-200"
                  }`}
              >
                <Droplets className="w-3 h-3" />
                <span>Điểm ngập ({activeFieldReportsCount})</span>
              </button>

              <button
                onClick={() => setActiveTab("teams")}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 shrink-0 cursor-pointer ${activeTab === "teams"
                  ? "bg-blue-600 text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-200"
                  }`}
              >
                <Users className="w-3 h-3" />
                <span>Đội ({rescuers.length})</span>
              </button>

              <button
                onClick={() => setActiveTab("zones")}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition flex items-center gap-1 shrink-0 cursor-pointer ${activeTab === "zones"
                  ? "bg-amber-600 text-white shadow-xs"
                  : "text-slate-600 hover:bg-slate-200"
                  }`}
              >
                <AlertTriangle className="w-3 h-3" />
                <span>Vùng ({zones.length})</span>
              </button>
            </div>

            <button
              onClick={() => setTacticalOpen(false)}
              title="Đóng thanh tác chiến"
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition cursor-pointer shrink-0"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Tab 1: Live SOS Feed */}
          {activeTab === "sos" && (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-100 flex items-center justify-between gap-1 text-xs bg-white shrink-0">
                <span className="text-slate-400 font-medium">Lọc:</span>
                <div className="flex gap-1">
                  {[
                    { id: "ALL", label: "Tất cả" },
                    { id: "UNVERIFIED", label: "Chưa xác minh" },
                    { id: "CHECKING", label: "Đang xác minh" },
                    { id: "VERIFIED", label: "Đã xác minh" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      onClick={() => setSosStatusFilter(f.id)}
                      className={`px-2 py-0.5 rounded font-bold transition cursor-pointer ${sosStatusFilter === f.id
                        ? "bg-slate-800 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-100 p-2 space-y-2">
                {filteredSos.length === 0 ? (
                  <div className="p-8 text-center text-slate-400 text-xs">
                    Không có tin SOS nào trong bộ lọc này.
                  </div>
                ) : (
                  filteredSos.map((s) => {
                    const isChecking = s.verification_status === "CHECKING";

                    return (
                      <div
                        key={s.id}
                        className="p-3 bg-white hover:bg-slate-50 rounded-xl border border-slate-200 transition-all shadow-xs"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span
                            className={`text-xs font-bold px-2 py-0.5 rounded-full border ${getSosVerification(s.verification_status).badge}`}
                          >
                            {getSosVerification(s.verification_status).label}
                          </span>

                          <span className="text-xs text-slate-400">
                            {new Date(s.sent_at || s.created_at).toLocaleTimeString("vi-VN", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>

                        <h4 className="font-semibold text-slate-900 text-xs flex items-center justify-between gap-1 flex-wrap">
                          <span>Phân loại: {getEmergencyTypeLabel(s.emergency_type)}</span>
                          <div className="flex items-center gap-1">
                            {(() => {
                              const origin = getSosOriginMeta(s);
                              return (
                                <span className={`inline-flex items-center px-1.5 py-0.2 rounded text-xs font-bold ${origin.badgeClass}`}>
                                  {origin.shortLabel}
                                </span>
                              );
                            })()}
                            {s.location_source === 'BLE_OFFLINE' && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-xs font-bold bg-slate-50 text-slate-700 border border-slate-200">
                                Ngoại tuyến (BLE)
                              </span>
                            )}
                          </div>
                        </h4>

                        <p className="text-xs text-slate-600 font-medium mt-0.5">
                          {s.contact_name || s.citizen_name || "Người dân ẩn danh"} (
                          {s.people_count || 1} người)
                        </p>

                        <div className="flex items-center gap-1 text-xs text-blue-600 font-semibold mt-1">
                          <Phone className="w-3 h-3" />
                          <span>{s.contact_phone || s.phone || "Chưa có SĐT"}</span>
                        </div>

                        <p className="text-xs text-slate-500 line-clamp-2 mt-1.5 bg-slate-50 p-1.5 rounded">
                          {s.description || s.note || "Không có mô tả"}
                        </p>
                        {s.fake_sos_warning && (
                          <div className="mt-1.5 p-1.5 rounded bg-red-50 border border-red-300 text-xs font-bold text-red-800">
                            {s.fake_sos_warning}
                          </div>
                        )}

                        <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                          <button
                            onClick={() => focusOnSos(s)}
                            className="px-2.5 py-1 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition flex items-center gap-1 cursor-pointer"
                          >
                            <MapPin className="w-3 h-3 text-red-500" />
                            <span>Định vị</span>
                          </button>

                          <button
                            onClick={() => setSelectedSosId(s.id)}
                            className={`px-3 py-1 rounded text-xs font-bold transition flex items-center gap-1 cursor-pointer ${s.verification_status === "VERIFIED"
                              ? "bg-emerald-50 border border-emerald-300 text-emerald-700 hover:bg-emerald-100"
                              : isChecking
                                ? "bg-blue-50 border border-blue-300 text-blue-700 hover:bg-blue-100"
                                : "bg-amber-500 hover:bg-amber-600 text-white shadow-xs"
                              }`}
                          >
                            {s.verification_status === "VERIFIED" ? (
                              <>
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                <span>Xem chi tiết</span>
                              </>
                            ) : (
                              <>
                                <Phone className="w-3 h-3" />
                                <span>{isChecking ? "Đang gọi..." : "Gọi & Xác minh"}</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* Tab 2: Citizen Field Reports Feed */}
          {activeTab === "reports" && (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-100 flex items-center justify-between gap-1 text-xs bg-white shrink-0">
                <span className="text-slate-400 font-medium">Lọc:</span>
                <div className="flex gap-1 flex-wrap">
                  {[
                    { id: "ACTIVE", label: "Đang mở" },
                    { id: "DANGER", label: "Nguy hiểm" },
                    { id: "RECEDING", label: "Đang rút" },
                    { id: "CLEARED", label: "Đã thông" },
                    { id: "ALL", label: "Tất cả" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      onClick={() => setFieldReportStatusFilter(f.id)}
                      className={`px-2 py-0.5 rounded font-bold transition cursor-pointer ${fieldReportStatusFilter === f.id
                        ? "bg-orange-600 text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-slate-100 p-2 space-y-2">
                {filteredFieldReports.length === 0 ? (
                  <div className="p-8 text-center text-slate-400 text-xs">
                    Không có báo cáo hiện trường nào trong bộ lọc này.
                  </div>
                ) : (
                  filteredFieldReports.map((rep) => {
                    const isVer = rep.status === "VERIFIED";
                    const isReceding = rep.status === "RECEDING";
                    const isCleared = rep.status === "CLEARED";
                    const latestVote = rep.votes && rep.votes.length > 0 ? rep.votes[0] : null;

                    return (
                      <div
                        key={rep.id}
                        className="p-3 bg-white hover:bg-slate-50 rounded-xl border border-slate-200 transition-all shadow-xs"
                      >
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`text-xs font-bold px-2 py-0.5 rounded-full ${rep.is_hidden
                                ? "bg-slate-200 text-slate-600 border border-slate-300"
                                : isCleared
                                  ? "bg-emerald-100 text-emerald-700"
                                  : isReceding
                                    ? "bg-amber-100 text-amber-800"
                                    : isVer
                                      ? "bg-red-100 text-red-700"
                                      : "bg-orange-100 text-orange-800"
                                }`}
                            >
                              {rep.is_hidden
                                ? "Đã ẩn"
                                : isCleared
                                  ? "Đường đã thông"
                                  : isReceding
                                    ? "Nước đang rút"
                                    : isVer
                                      ? `Đã xác thực (+${rep.report_count})`
                                      : "Chờ xác thực"}
                            </span>
                            {rep.incident_wave > 1 && (
                              <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                                Đợt #{rep.incident_wave}
                              </span>
                            )}
                            {rep.remaining_minutes !== undefined && rep.remaining_minutes !== null && (
                              <span className="text-xs text-slate-700 font-semibold bg-slate-50 px-1.5 py-0.5 rounded border border-slate-200">
                                {rep.remaining_minutes <= 0 ? "Hết hạn" : `${rep.remaining_minutes}p`}
                              </span>
                            )}
                          </div>

                          <span className="text-xs text-slate-400">
                            {new Date(rep.updated_at || rep.created_at).toLocaleTimeString(
                              "vi-VN",
                              { hour: "2-digit", minute: "2-digit" }
                            )}
                          </span>
                        </div>

                        <div className="flex items-start gap-2.5">
                          {rep.image_url ? (
                            <img
                              src={rep.image_url}
                              alt="Hiện trường"
                              className="w-14 h-14 rounded-lg object-cover border border-slate-200 shrink-0"
                            />
                          ) : null}
                          <div className="flex-1 min-w-0">
                            <h4 className="font-bold text-slate-900 text-xs flex items-center gap-1">
                              <span>{HAZARD_ICON[rep.hazard_type] || "⚠️"}</span>
                              <span className="truncate">
                                {rep.hazard_display || rep.hazard_type}
                                {rep.water_level_cm > 0 ? ` — Ngập ${rep.water_level_cm}cm` : ""}
                              </span>
                            </h4>

                            <p className="text-xs text-slate-600 mt-0.5 line-clamp-1">
                              {" "}
                              {rep.address ||
                                `${Number(rep.location_lat).toFixed(4)}, ${Number(
                                  rep.location_lng
                                ).toFixed(4)}`}
                            </p>
                          </div>
                        </div>

                        {latestVote?.note ? (
                          <div className="mt-1.5 p-2 rounded-lg bg-slate-50 border border-slate-100 text-xs text-slate-600">
                            <span className="font-bold text-slate-700">
                              {latestVote.voter_name}:
                            </span>{" "}
                            “{latestVote.note}”
                          </div>
                        ) : rep.description ? (
                          <p className="text-xs text-slate-500 line-clamp-2 mt-1 bg-slate-50 p-1.5 rounded">
                            {rep.description}
                          </p>
                        ) : null}

                        <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                          <button
                            onClick={() => focusOnReport(rep)}
                            className="px-2.5 py-1 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition flex items-center gap-1 cursor-pointer"
                          >
                            <MapPin className="w-3 h-3 text-orange-500" />
                            <span>Định vị</span>
                          </button>

                          <button
                            onClick={() => setSelectedReport(rep)}
                            className="px-3 py-1 bg-slate-900 hover:bg-slate-800 text-white rounded text-xs font-bold transition flex items-center gap-1 cursor-pointer"
                          >
                            <MessageSquare className="w-3 h-3" />
                            <span>Ghi chú ({rep.votes?.length || 0}) & Duyệt</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* Tab 3: Rescue Teams Feed */}
          {activeTab === "teams" && (
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 p-2 space-y-2">
              {rescuers.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs">
                  Chưa có đội cứu hộ nào kích hoạt.
                </div>
              ) : (
                rescuers.map((team) => {
                  const isOnDuty = Boolean(team.rescuer_profile?.is_on_duty);
                  const coords = getRescuerCoords(team);

                  return (
                    <div
                      key={team.id}
                      className="p-3 bg-white hover:bg-slate-50 rounded-xl border border-slate-200 transition-all shadow-xs"
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded-full ${isOnDuty
                            ? "bg-green-100 text-green-700"
                            : "bg-slate-100 text-slate-500"
                            }`}
                        >
                          {isOnDuty ? "Đang trực chiến" : "Nghỉ ca"}
                        </span>

                        <span className="text-xs font-bold text-blue-700">
                          {team.rescuer_profile?.specialty || "Cứu hộ tổng hợp"}
                        </span>
                      </div>

                      <h4 className="font-bold text-slate-900 text-xs">
                        {team.rescuer_profile?.unit_name || team.full_name || "Đội cứu hộ"}
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Đội trưởng: <b>{team.full_name}</b>
                      </p>

                      <div className="flex items-center gap-1 text-xs text-blue-600 mt-1">
                        <Phone className="w-3 h-3" />
                        <span>{team.phone || "Chưa có SĐT"}</span>
                      </div>

                      <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                        <button
                          onClick={() => setSelectedTeam(team)}
                          className="px-2.5 py-1 text-xs font-bold bg-slate-100 text-slate-700 hover:bg-slate-200 rounded transition flex items-center gap-1 cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          <span>Chi tiết</span>
                        </button>

                        <button
                          onClick={() => focusOnRescuer(team)}
                          disabled={!coords}
                          className="px-2.5 py-1 text-xs font-bold bg-blue-50 text-blue-700 hover:bg-blue-100 rounded transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <MapPin className="w-3 h-3" />
                          <span>Định vị trên map</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* Tab 4: Zones Feed */}
          {activeTab === "zones" && (
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 p-2 space-y-2">
              {zones.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs">
                  Chưa có vùng sự cố nào đang hoạt động.
                </div>
              ) : (
                zones.map((zone) => {
                  const cfg = SEVERITY[zone.severity] || SEVERITY.MEDIUM;
                  const coords = getZoneCoords(zone);
                  const hasTeam = activeMissionZoneIds.has(String(zone.id));

                  return (
                    <div
                      key={zone.id}
                      className="p-3 bg-white hover:bg-slate-50 rounded-xl border border-slate-200 transition-all shadow-xs"
                    >
                      <div className="flex items-center justify-between mb-1.5">
                        <span className={`text-xs font-bold px-2 py-0.5 rounded-full border ${cfg.badge}`}>
                          {cfg.label}
                        </span>
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded-full ${hasTeam
                            ? "bg-blue-100 text-blue-800"
                            : "bg-slate-100 text-slate-700"
                            }`}
                        >
                          {hasTeam ? `${TEAM.icon} Đã có đội` : "Chưa có đội"}
                        </span>
                      </div>

                      <h4 className="font-bold text-slate-900 text-xs">{zone.name}</h4>

                      <div className="grid grid-cols-2 gap-1 text-xs text-slate-600 mt-2 bg-slate-50 p-2 rounded">
                        <p>
                          Nạn nhân: <b>{zone.people_affected || 0}</b>
                        </p>
                        <p>
                          SOS trong vùng: <b>{zone.sos_count || 0}</b>
                        </p>
                        <p>
                          Đội cần: <b>{missionCountByZone[String(zone.id)] || 0}/{zone.rescuers_needed || 0}</b>
                        </p>
                        <p>
                          Bán kính: <b>{zone.radius_meters || zone.radius || 600}m</b>
                        </p>
                      </div>

                      <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                        <button
                          onClick={() => focusOnZone(zone)}
                          disabled={!coords}
                          className="px-2 py-1 text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                        >
                          <MapPin className="w-3 h-3 text-amber-500" />
                          <span>Đến vùng</span>
                        </button>

                        <button
                          onClick={() => navigate(`/details-rescue-zone/${zone.id}`)}
                          className="px-2.5 py-1 text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 rounded transition flex items-center gap-1 cursor-pointer"
                        >
                          <span>Điều phối →</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>

      {/* Modals */}
      <SOSDetailModal
        sosId={selectedSosId}
        isOpen={Boolean(selectedSosId)}
        onClose={() => setSelectedSosId(null)}
        onUpdated={() => void fetchData(["sos"])}
      />

      <TeamDetailModal
        isOpen={Boolean(selectedTeam)}
        teamId={selectedTeam?.id}
        team={selectedTeam}
        onClose={() => setSelectedTeam(null)}
        onLocate={(t) => {
          focusOnRescuer(t);
          setSelectedTeam(null);
        }}
      />

      <FieldReportDetailModal
        reportId={activeReportId}
        initialReport={selectedReport}
        isOpen={Boolean(activeReportId)}
        onClose={closeFieldReport}
        onLocate={(rep) => {
          focusOnReport(rep);
          closeFieldReport();
        }}
        onUpdated={() => void fetchData(["fieldReports"])}
      />
    </AdminLayout>
  );
}
