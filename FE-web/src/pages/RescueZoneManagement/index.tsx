import BleBadge from "../../components/BleBadge";
import React, { useEffect, useState, useMemo, useRef } from "react";
import { useSosRealtime } from "../../hooks/useSosRealtime";
import { useAutoMarkSeenOnScroll } from "../../hooks/useAutoMarkSeenOnScroll";
import AdminLayout from "../../components/AdminLayout";
import { api } from "../../services/api";
import { confirmDialog, toast } from "../../utils/feedback";
import { SEVERITY, SOS_VERIFICATION, TEAM, ZONE, getEmergencyTypeLabel, getSosVerification, getZoneSymbol } from "../../constants/symbols";
import { createSosDivIcon } from "../../utils/mapIcons";
import MapLayout from "../../components/MapCluster";
import type { MapPoint } from "../../utils/mapLayout";
import DataNotice from "../../components/DataNotice";
import { apiErrorMessage } from "../../utils/apiError";
import { useNavigate } from "react-router-dom";
import AssignTeamDialog from "../../components/AssignTeamDialog";
import SOSDetailModal from "../../components/SOSDetailModal";

// Leaflet & Icons
import { MapContainer, TileLayer, Marker, Popup, Circle, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";

import {
  Layers,
  Merge,
  Scissors,
  Edit,
  Trash2,
  Maximize2,
  Minimize2,
  Navigation,
  Eye,
  EyeOff,
  Search,
  Plus,
  Sparkles,
  AlertTriangle,
  Users,
  CheckCircle2,
  ChevronRight,
  X,
  Compass,
  MapPin,
  RefreshCw,
  ArrowRight,
  FolderInput,
  MoreVertical,
} from "lucide-react";
import { MdOutlineLocationOn, MdOutlineCrisisAlert } from "react-icons/md";

// Sửa lỗi Leaflet default icon khi build với Vite
delete (L.Icon.Default.prototype as any)._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
});

function severityPillClass(severity: string) {
  const { bg, border, text } = SEVERITY[severity] ?? SEVERITY.MEDIUM;
  return `cursor-pointer rounded-full border px-3 py-2 text-xs font-bold ${bg} ${border} ${text}`;
}

const STATUS_LABELS: Record<string, string> = {
  ACTIVE: "Đang hoạt động",
  STABILIZING: "Đang ổn định",
  RESOLVED: "Đã giải quyết",
  STANDBY: "Đang chờ",
};

const ZONE_TABS = [
  { value: "ACTIVE", label: "Đang có SOS" },
  { value: "ALL", label: "Tất cả" },
  { value: "SINGLE", label: "SOS đơn lẻ" },
  { value: "RESOLVED", label: "Đã giải quyết" },
] as const;

type ZoneTab = (typeof ZONE_TABS)[number]["value"];

function isUnread(item: { is_seen_by_admin?: boolean }) {
  return item.is_seen_by_admin === false;
}

function rescueRowClass(item: { is_seen_by_admin?: boolean }, selected = false) {
  const unread = isUnread(item);
  const border = unread ? "[&>td]:border-red-500" : "[&>td]:border-slate-200";
  const background = unread
    ? "[&>td]:bg-red-50 [&:hover>td]:bg-red-100/60"
    : selected ? "[&>td]:bg-blue-50" : "[&:hover>td]:bg-slate-50";
  return `[&>td]:border-y [&>td]:transition-colors
    [&>td:first-child]:rounded-l-xl [&>td:first-child]:border-l
    [&>td:last-child]:rounded-r-xl [&>td:last-child]:border-r ${border} ${background}`;
}

// Custom Marker Icon cho Vùng cứu hộ
const getZoneLabel = (zone: any): string => zone.sector_code || (zone.name ? zone.name.slice(0, 10) : "Vùng");

const createZoneDivIcon = (zone: any) => {
  const { hex: color, icon } = getZoneSymbol(zone, false);
  const label = getZoneLabel(zone);
  const count = zone.sos_count || 0;

  return L.divIcon({
    className: "custom-zone-marker",
    html: `
      <div style="transform: translate(-50%, -50%); display: inline-flex; align-items: center; gap: 4px; background-color: ${color}; color: white; padding: 4px 9px; border-radius: 9999px; font-size: 11px; font-weight: 800; white-space: nowrap; box-shadow: 0 3px 10px rgba(0,0,0,0.35); border: 2px solid white; cursor: pointer; user-select: none;">
        <span>${icon}</span>
        <span>${label}</span>
        ${count > 0 ? `<span style="background: rgba(255,255,255,0.3); padding: 1px 5px; border-radius: 9999px; font-size: 10px; font-weight: 900;">${count}</span>` : ""}
      </div>
    `,
    iconSize: [0, 0],
  });
};

// Component điều khiển bay (FlyTo) và fit bounds của Leaflet
function MapFlyController({
  center,
  zoom,
  fitBoundsPoints,
}: {
  center: [number, number] | null;
  zoom?: number;
  fitBoundsPoints: [number, number][] | null;
}) {
  const map = useMap();

  useEffect(() => {
    if (center) {
      map.flyTo(center, zoom || 14, { duration: 1.2 });
    }
  }, [center, zoom, map]);

  useEffect(() => {
    if (fitBoundsPoints && fitBoundsPoints.length > 0) {
      const bounds = L.latLngBounds(fitBoundsPoints);
      map.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
    }
  }, [fitBoundsPoints, map]);

  return null;
}

export default function RescueZoneManagementPage() {
  const [zones, setZones] = useState<any[]>([]);
  const [sosList, setSosList] = useState<any[]>([]);
  const [missionsList, setMissionsList] = useState<any[]>([]);
  const [supportRequests, setSupportRequests] = useState<any[]>([]);
  const [selectedHelpZone, setSelectedHelpZone] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [zoneUnreadRevision, setZoneUnreadRevision] = useState(0);
  const seenSosIds = useRef(new Set<string>());
  const seenZoneIds = useRef(new Set<string>());
  const loadPending = useRef(false);
  const refreshQueued = useRef(false);
  const mounted = useRef(false);
  const lastResponses = useRef<Record<string, any[]>>({});
  const [runningAI, setRunningAI] = useState(false);

  // Tab & Tìm kiếm
  const [activeTab, setActiveTab] = useState<ZoneTab>("ACTIVE");
  const [searchQuery, setSearchQuery] = useState("");

  // Menu thao tác 3 chấm trong bảng
  const [openMenu, setOpenMenu] = useState<{
    id: string;
    top: number;
    right: number;
    openUp: boolean;
  } | null>(null);

  useEffect(() => {
    if (!openMenu) return;
    const closeMenu = () => setOpenMenu(null);
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-action-menu]")) return;
      closeMenu();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMenu();
    };
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", closeMenu, true);
    window.addEventListener("resize", closeMenu);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", closeMenu, true);
      window.removeEventListener("resize", closeMenu);
    };
  }, [openMenu]);

  const toggleActionMenu = (menuId: string, e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (openMenu?.id === menuId) {
      setOpenMenu(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const openUp = window.innerHeight - rect.bottom < 220;
    setOpenMenu({
      id: menuId,
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      right: window.innerWidth - rect.right,
      openUp,
    });
  };

  // Map state
  const mapRef = useRef<HTMLDivElement>(null);
  const [isMapExpanded, setIsMapExpanded] = useState(true);
  const [showSingleOnMap, setShowSingleOnMap] = useState(true);
  const [showResolvedOnMap, setShowResolvedOnMap] = useState(false);
  const [flyCenter, setFlyCenter] = useState<[number, number] | null>(null);
  const [fitBoundsData, setFitBoundsData] = useState<[number, number][] | null>(null);

  // Modal Tạo vùng mới
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [addressInput, setAddressInput] = useState("");
  const [newZone, setNewZone] = useState({
    name: "",
    sector_code: "",
    location_lat: "10.76",
    location_lng: "106.66",
    severity: "MEDIUM",
    status: "ACTIVE",
  });

  // Modal Sửa vùng
  const [showEditModal, setShowEditModal] = useState(false);
  const [editingZone, setEditingZone] = useState<any>(null);
  const [editFormData, setEditFormData] = useState({
    name: "",
    sector_code: "",
    severity: "MEDIUM",
    status: "ACTIVE",
    location_lat: "10.76",
    location_lng: "106.66",
    rescuers_needed: 1,
    description: "",
  });
  const [editAddressInput, setEditAddressInput] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  // Modal Gộp vùng (Merge Zones)
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergeTargetZoneId, setMergeTargetZoneId] = useState("");
  const [mergeSourceZoneIds, setMergeSourceZoneIds] = useState<string[]>([]);
  const [merging, setMerging] = useState(false);

  // Modal Tách SOS / Tách vùng (Detach / Move SOS)
  const [showDetachModal, setShowDetachModal] = useState(false);
  const [detachZone, setDetachZone] = useState<any>(null);
  const [selectedDetachSosIds, setSelectedDetachSosIds] = useState<string[]>([]);
  const [detachActionType, setDetachActionType] = useState<"detach" | "move">("detach");
  const [detachTargetZoneId, setDetachTargetZoneId] = useState("");
  const [detaching, setDetaching] = useState(false);

  // Modal GỘP SOS ĐƠN LẺ VÀO VÙNG (DEDICATED MOVE SOS TO ZONE)
  const [showMoveSosModal, setShowMoveSosModal] = useState(false);
  const [moveSosTargetZoneId, setMoveSosTargetZoneId] = useState("");
  const [selectedSingleSosIds, setSelectedSingleSosIds] = useState<string[]>([]);
  const [moveSosSearchQuery, setMoveSosSearchQuery] = useState("");
  const [movingSos, setMovingSos] = useState(false);

  // Modal Điều phối SOS đơn lẻ (giao đội)
  const [selectedSingleSos, setSelectedSingleSos] = useState<any>(null);

  // SOS Detail Modal
  const [selectedSosDetailId, setSelectedSosDetailId] = useState<string | null>(null);

  const navigate = useNavigate();

  // Load danh sách dữ liệu
  const fetchZones = async (showLoader = true) => {
    if (loadPending.current) { refreshQueued.current = true; return; }
    loadPending.current = true;
    try {
      if (showLoader) setLoading(true);
      const requests = [
        api.zones.getAll(),
        api.sos.getAll(),
        api.missions.getAll({ active: true }),
        api.missions.getSupportRequests(),
      ];
      const names = ['zones', 'sos', 'missions', 'support'];
      const labels = ['vùng', 'SOS', 'nhiệm vụ', 'yêu cầu hỗ trợ'];
      const failures = new Map<number, string>();
      const applyData = () => {
        if (!mounted.current) return;
        const rawZones = lastResponses.current.zones || [];
        const rawSos = (lastResponses.current.sos || []).map((s) =>
          seenSosIds.current.has(s.id) && isUnread(s) ? { ...s, is_seen_by_admin: true } : s
        );
        const rawMissions = lastResponses.current.missions || [];

        // Tính toán số nhiệm vụ đang hoạt động tại từng zone
        const zonesWithMissions = rawZones.map((z: any) => {
          const activeMissions = rawMissions.filter(
            (m: any) =>
              m.zone === z.id &&
              ["PENDING_ACCEPTANCE", "ACCEPTED", "ACTIVE", "ON_MY_WAY", "NEEDS_HELP"].includes(m.status),
          );
          return {
            ...z,
            missionCount: activeMissions.length,
          };
        });

        setZones(zonesWithMissions);
        setSosList(rawSos);
        setMissionsList(rawMissions);
        setSupportRequests(lastResponses.current.support || []);
        setLoadError(failures.size ? `Không cập nhật được ${[...failures.values()].join('; ')}.` : '');
      };
      if (!Object.keys(lastResponses.current).length) {
        const cached = [
          api.zones.getAll.peek(),
          api.sos.getAll.peek(),
          api.missions.getAll.peek({ active: true }),
          api.missions.getSupportRequests.peek(),
        ];
        if (cached.every(Boolean)) {
          cached.forEach((data, index) => { lastResponses.current[names[index]] = data.results || []; });
          applyData();
        }
      }
      await Promise.all(requests.map(async (request, index) => {
        try {
          const response = await request;
          const rows = response?.data?.results || [];
          if (!Array.isArray(rows)) throw new Error('Dữ liệu không đúng định dạng');
          lastResponses.current[names[index]] = rows;
        } catch (error) {
          failures.set(index, `${labels[index]}: ${apiErrorMessage(error)}`);
        }
        applyData();
      }));
    } catch (error) {
      console.error("Lỗi khi tải dữ liệu vùng và SOS:", error);
      if (mounted.current) setLoadError(apiErrorMessage(error));
    } finally {
      loadPending.current = false;
      if (mounted.current && showLoader) setLoading(false);
      if (mounted.current && refreshQueued.current) {
        refreshQueued.current = false;
        void fetchZones(false);
      }
    }
  };

  useEffect(() => {
    mounted.current = true;
    fetchZones();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") fetchZones(false);
    }, 45000);
    return () => { mounted.current = false; window.clearInterval(timer); };
  }, []);

  useSosRealtime(() => {
    void fetchZones(false);
  });

  const showSosAsSeen = (id: string) => {
    seenSosIds.current.add(id);
    setSosList((items) => items.map((item) =>
      item.id === id ? { ...item, is_seen_by_admin: true } : item
    ));
  };

  const markZoneSeen = async (id: string) => {
    const zone = zones.find((item) => item.id === id);
    if (!zone || !isUnread(zone) || seenZoneIds.current.has(id)) return;
    try {
      await api.zones.markSeen(id);
      if (!mounted.current) return;
      seenZoneIds.current.add(id);
      setZones((items) => items.map((item) =>
        item.id === id ? { ...item, is_seen_by_admin: true } : item
      ));
      setZoneUnreadRevision((revision) => revision + 1);
    } catch {
      /* ignore */
    }
  };

  const registerZoneSeenRef = useAutoMarkSeenOnScroll(markZoneSeen);

  // Logic tính toán số liệu thống kê
  // So theo ngày địa phương; máy chủ trả giờ UTC nên không cắt chuỗi được
  const isSameDay = (value: string | undefined, daysAgo: number) => {
    const day = new Date();
    day.setDate(day.getDate() - daysAgo);
    return Boolean(value) && new Date(value!).toDateString() === day.toDateString();
  };
  const newZonesToday = zones.filter((z) => isSameDay(z.created_at, 0)).length;
  const sosToday = sosList.filter((s) => isSameDay(s.sent_at, 0)).length;
  const sosYesterday = sosList.filter((s) => isSameDay(s.sent_at, 1)).length;

  let sosTrend = "0";
  if (sosYesterday > 0) {
    const diff = ((sosToday - sosYesterday) / sosYesterday) * 100;
    sosTrend = (diff > 0 ? "+" : "") + diff.toFixed(0);
  }

  // Danh sách phân loại
  const activeWithSos = useMemo(
    () => zones.filter((z) => z.status !== "RESOLVED" && (z.sos_count || 0) > 0),
    [zones]
  );
  const singleSos = useMemo(
    () =>
      sosList.filter(
        (s) =>
          !s.zone &&
          !s.assigned_mission &&
          !["RESOLVED", "CANCELLED"].includes(s.status) &&
          s.verification_status !== "INCORRECT"
      ),
    [sosList]
  );
  const resolvedZones = useMemo(() => zones.filter((z) => z.status === "RESOLVED"), [zones]);
  const unreadCounts: Record<ZoneTab, number> = {
    ACTIVE: activeWithSos.filter(isUnread).length,
    ALL: zones.filter(isUnread).length,
    SINGLE: singleSos.filter(isUnread).length,
    RESOLVED: resolvedZones.filter(isUnread).length,
  };

  const filteredSingleSos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return singleSos.filter((s) => {
      return (
        !q ||
        [s.contact_name, s.citizen_name, s.address, s.note, s.emergency_type].some((val) =>
          String(val || "").toLowerCase().includes(q)
        )
      );
    });
  }, [singleSos, searchQuery]);

  const filteredZones = useMemo(() => {
    return zones.filter((z) => {
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const match = z.name?.toLowerCase().includes(q) || z.sector_code?.toLowerCase().includes(q);
        if (!match) return false;
      }
      if (activeTab === "ACTIVE") return z.status !== "RESOLVED" && (z.sos_count || 0) > 0;
      if (activeTab === "SINGLE") return false;
      if (activeTab === "RESOLVED") return z.status === "RESOLVED";
      return true; // ALL
    });
  }, [zones, activeTab, searchQuery]);

  // Các vùng và SOS có tọa độ hợp lệ trên bản đồ
  const mapZones = useMemo(() => {
    return zones.filter((z) => {
      if (!z.location_lat || !z.location_lng || isNaN(parseFloat(z.location_lat))) return false;
      if (!showResolvedOnMap && z.status === "RESOLVED") return false;
      return true;
    });
  }, [zones, showResolvedOnMap]);

  const mapSingleSos = useMemo(() => {
    if (!showSingleOnMap) return [];
    return singleSos.filter(
      (s) => s.location_lat && s.location_lng && !isNaN(parseFloat(s.location_lat))
    );
  }, [singleSos, showSingleOnMap]);

  const mapPoints = useMemo<MapPoint[]>(() => [
    ...mapZones.map((z) => ({
      id: String(z.id), kind: "zone", icon: ZONE.icon,
      lat: parseFloat(z.location_lat), lng: parseFloat(z.location_lng),
      color: getZoneSymbol(z, false).hex,
      rank: z.status === "RESOLVED" ? -1 : ["LOW", "MEDIUM", "HIGH", "CRITICAL"].indexOf(z.severity),
      anchored: true,
      width: 70 + getZoneLabel(z).length * 8, // bề ngang ước lượng của nhãn vùng
    })),
    ...mapSingleSos.map((s) => ({
      id: String(s.id), kind: "sos", icon: "🆘",
      lat: parseFloat(s.location_lat), lng: parseFloat(s.location_lng),
      color: getSosVerification(s.verification_status).hex,
      rank: ["VERIFIED", "CHECKING", "UNVERIFIED"].indexOf(s.verification_status || "UNVERIFIED"),
    })),
  ], [mapZones, mapSingleSos]);

  // Vị trí trung tâm ban đầu của bản đồ (ưu tiên vùng đầu tiên hoặc mặc định Đà Nẵng)
  const defaultCenter = useMemo<[number, number]>(() => {
    const firstZone = mapZones.find((z) => z.location_lat && z.location_lng);
    if (firstZone) {
      return [parseFloat(firstZone.location_lat), parseFloat(firstZone.location_lng)];
    }
    return [16.0544, 108.2022];
  }, [mapZones]);

  // Căn chỉnh toàn cảnh (Fit Bounds)
  const handleFitBounds = () => {
    const points: [number, number][] = [];
    mapZones.forEach((z) => points.push([parseFloat(z.location_lat), parseFloat(z.location_lng)]));
    mapSingleSos.forEach((s) => points.push([parseFloat(s.location_lat), parseFloat(s.location_lng)]));
    if (points.length > 0) {
      setFitBoundsData([...points]);
    } else {
      toast.info("Chưa có vị trí tọa độ nào trên bản đồ để căn chỉnh.");
    }
  };

  // Di chuyển bản đồ đến một vùng cụ thể
  const handleFlyToZone = (z: any) => {
    if (!z.location_lat || !z.location_lng) {
      toast.info("Vùng này chưa có tọa độ GPS để hiển thị trên bản đồ.");
      return;
    }
    const target: [number, number] = [parseFloat(z.location_lat), parseFloat(z.location_lng)];
    setFlyCenter(target);
    mapRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  // Điều hướng xem chi tiết vùng
  const handleViewDetail = (id: string) => {
    if (!id) {
      toast.info("Không tìm thấy ID vùng cứu hộ!");
      return;
    }
    navigate(`/details-rescue-zone/${id}`);
  };

  // AI Gom cụm
  const handleRunAIClustering = async () => {
    try {
      setRunningAI(true);
      await api.ai.runPipeline();
      toast.success("Đã gom SOS và cập nhật vùng thành công!");
      await fetchZones();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || "Không gom được SOS");
    } finally {
      setRunningAI(false);
    }
  };

  // ── XÓA VÙNG ──────────────────────────────────────────────────────────────
  const handleDeleteZone = async (id: string, name: string) => {
    if (
      !(await confirmDialog({
        title: `Xóa khu vực "${name}"?`,
        message: "Chỉ xóa được vùng không còn tín hiệu SOS hoặc nhiệm vụ đang thực hiện.",
        confirmLabel: "Xóa khu vực",
        danger: true,
      }))
    )
      return;
    try {
      await api.zones.delete(id);
      toast.success(`Đã xóa khu vực "${name}" thành công!`);
      await fetchZones(false);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || "Lỗi khi xóa khu vực");
    }
  };

  // ── TẠO VÙNG MỚI ──────────────────────────────────────────────────────────
  const handleCreateZone = async () => {
    try {
      if (!newZone.name.trim()) {
        toast.info("Vui lòng nhập tên khu vực.");
        return;
      }
      if (!addressInput.trim()) {
        toast.info("Vui lòng nhập địa chỉ để xác định đúng vị trí vùng.");
        return;
      }
      let lat = newZone.location_lat;
      let lng = newZone.location_lng;

      const address = `${addressInput}, Việt Nam`;
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(address)}`
      );
      const data = await res.json();
      if (data && data.length > 0) {
        lat = data[0].lat;
        lng = data[0].lon;
      } else {
        toast.info("Không tìm thấy tọa độ của địa chỉ này. Vui lòng kiểm tra và thử lại.");
        return;
      }

      await api.zones.create({
        ...newZone,
        location_lat: lat,
        location_lng: lng,
      });
      setShowCreateModal(false);
      setAddressInput("");
      setNewZone({
        name: "",
        sector_code: "",
        location_lat: "10.76",
        location_lng: "106.66",
        severity: "MEDIUM",
        status: "ACTIVE",
      });
      toast.success("Tạo khu vực cứu hộ mới thành công!");
      fetchZones();
    } catch (error) {
      toast.error("Lỗi khi tạo vùng mới");
    }
  };

  // ── SỬA / ĐIỀU CHỈNH VÙNG ──────────────────────────────────────────────────
  const openEditModal = (z: any) => {
    setEditingZone(z);
    setEditFormData({
      name: z.name || "",
      sector_code: z.sector_code || "",
      severity: z.severity || "MEDIUM",
      status: z.status || "ACTIVE",
      location_lat: z.location_lat ? String(z.location_lat) : "10.76",
      location_lng: z.location_lng ? String(z.location_lng) : "106.66",
      rescuers_needed: z.rescuers_needed || 1,
      description: z.description || "",
    });
    setEditAddressInput("");
    setShowEditModal(true);
  };

  const handleEditGeocode = async () => {
    if (!editAddressInput.trim()) {
      toast.info("Vui lòng nhập địa chỉ cần tìm kiếm tọa độ.");
      return;
    }
    try {
      const address = `${editAddressInput}, Việt Nam`;
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(address)}`
      );
      const data = await res.json();
      if (data && data.length > 0) {
        setEditFormData((prev) => ({
          ...prev,
          location_lat: String(data[0].lat),
          location_lng: String(data[0].lon),
        }));
        toast.success(`Đã tìm thấy tọa độ: ${data[0].lat}, ${data[0].lon}`);
      } else {
        toast.info("Không tìm thấy tọa độ cho địa chỉ này.");
      }
    } catch (err) {
      toast.error("Lỗi khi tra cứu địa chỉ.");
    }
  };

  const confirmCloseZone = (id: string) => {
    const openSos = sosList.filter(
      (s) => s.zone === id && !["RESOLVED", "CANCELLED"].includes(s.status) && s.verification_status !== "INCORRECT"
    ).length;
    return confirmDialog({
      title: "Đóng khu vực này?",
      message: "Chỉ đóng được khi mọi SOS đã xử lý xong và các đội đã hoàn thành nhiệm vụ.",
      details: [
        { label: "Khu vực", value: zones.find((z) => z.id === id)?.name },
        { label: "SOS còn mở", value: openSos },
      ],
      confirmLabel: "Đóng khu vực",
    });
  };

  const handleUpdateZoneSubmit = async () => {
    if (!editingZone) return;
    if (!editFormData.name.trim()) return toast.info("Tên vùng không được để trống.");
    if (
      editFormData.status === "RESOLVED" &&
      editingZone.status !== "RESOLVED" &&
      !(await confirmCloseZone(editingZone.id))
    )
      return;

    setSavingEdit(true);
    try {
      await api.zones.update(editingZone.id, {
        name: editFormData.name,
        sector_code: editFormData.sector_code,
        severity: editFormData.severity,
        status: editFormData.status,
        location_lat: editFormData.location_lat,
        location_lng: editFormData.location_lng,
        rescuers_needed: Number(editFormData.rescuers_needed) || 0,
        description: editFormData.description,
      });
      toast.success(`Đã cập nhật thông tin vùng "${editFormData.name}" thành công!`);
      setShowEditModal(false);
      setEditingZone(null);
      await fetchZones(false);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || "Lỗi khi cập nhật khu vực");
    } finally {
      setSavingEdit(false);
    }
  };

  // Cập nhật nhanh trạng thái hoặc mức độ trực tiếp trên bảng
  const handleQuickUpdate = async (id: string, data: any) => {
    if (data.status === "RESOLVED" && !(await confirmCloseZone(id))) return;
    try {
      await api.zones.update(id, data);
      await fetchZones(false);
    } catch (error: any) {
      toast.error(error?.response?.data?.error || error?.message || "Lỗi khi cập nhật");
    }
  };

  // ── GỘP VÙNG (MERGE ZONES) ─────────────────────────────────────────────────
  const openMergeModal = (preselectedZone?: any) => {
    const activeZones = zones.filter((z) => z.status !== "RESOLVED");
    if (activeZones.length < 2) {
      toast.info("Cần ít nhất 2 vùng đang hoạt động để thực hiện gộp vùng.");
      return;
    }
    if (preselectedZone) {
      setMergeTargetZoneId(preselectedZone.id);
      setMergeSourceZoneIds([]);
    } else {
      setMergeTargetZoneId(activeZones[0]?.id || "");
      setMergeSourceZoneIds([]);
    }
    setShowMergeModal(true);
  };

  const handleExecuteMerge = async () => {
    if (!mergeTargetZoneId) return toast.info("Vui lòng chọn Vùng đích.");
    if (mergeSourceZoneIds.length === 0) return toast.info("Vui lòng chọn ít nhất một Vùng nguồn để gộp.");

    const target = zones.find((z) => z.id === mergeTargetZoneId);
    const sourceNames = zones
      .filter((z) => mergeSourceZoneIds.includes(z.id))
      .map((z) => z.name)
      .join(", ");

    if (
      !(await confirmDialog({
        title: "Gộp vùng cứu hộ?",
        message: "Toàn bộ SOS của vùng nguồn sẽ chuyển sang vùng đích.",
        details: [
          { label: "Vùng nguồn", value: sourceNames },
          { label: "Vùng đích", value: target?.name },
        ],
        confirmLabel: "Gộp vùng",
      }))
    ) {
      return;
    }

    setMerging(true);
    try {
      const res = await api.zones.manage({
        action: "merge_zones",
        target_zone: mergeTargetZoneId,
        source_zone_ids: mergeSourceZoneIds,
      });
      toast.success(res.data?.message || "Đã gộp vùng thành công!");
      setShowMergeModal(false);
      setMergeSourceZoneIds([]);
      await fetchZones(false);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || "Lỗi khi gộp vùng cứu hộ");
    } finally {
      setMerging(false);
    }
  };

  // ── TÁCH SOS / TÁCH VÙNG (DETACH / MOVE SOS) ───────────────────────────────
  const openDetachModal = (zone: any) => {
    setDetachZone(zone);
    setSelectedDetachSosIds([]);
    setDetachActionType("detach");
    setDetachTargetZoneId("");
    setShowDetachModal(true);
  };

  // SOS thuộc vùng đang chọn tách
  const currentZoneSosList = useMemo(() => {
    if (!detachZone) return [];
    return sosList.filter((s) => s.zone === detachZone.id);
  }, [detachZone, sosList]);

  const handleExecuteDetach = async () => {
    if (!detachZone) return;
    if (selectedDetachSosIds.length === 0) {
      toast.info("Vui lòng tick chọn ít nhất một tín hiệu SOS cần thao tác.");
      return;
    }

    setDetaching(true);
    try {
      if (detachActionType === "detach") {
        await api.zones.manage({
          action: "detach_sos",
          sos_ids: selectedDetachSosIds,
        });
        toast.success(`Đã tách thành công ${selectedDetachSosIds.length} SOS ra khỏi vùng "${detachZone.name}".`);
      } else {
        if (!detachTargetZoneId) {
          toast.info("Vui lòng chọn vùng đích để chuyển SOS sang.");
          setDetaching(false);
          return;
        }
        const target = zones.find((z) => z.id === detachTargetZoneId);
        await api.zones.manage({
          action: "move_sos",
          target_zone: detachTargetZoneId,
          sos_ids: selectedDetachSosIds,
        });
        toast.success(
          `Đã chuyển thành công ${selectedDetachSosIds.length} SOS sang vùng "${target?.name}".`
        );
      }
      setShowDetachModal(false);
      setSelectedDetachSosIds([]);
      setDetachZone(null);
      await fetchZones(false);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || "Lỗi khi thực hiện tách/chuyển SOS");
    } finally {
      setDetaching(false);
    }
  };

  // ── GỘP SOS ĐƠN LẺ VÀO VÙNG (DEDICATED MOVE SOS MODAL) ────────────────────
  const openMoveSosModal = (preselectedSosIds?: string[]) => {
    if (singleSos.length === 0) {
      toast.info("Hiện không có tín hiệu SOS đơn lẻ nào để gộp vào vùng.");
      return;
    }
    const activeZones = zones.filter((z) => z.status !== "RESOLVED");
    if (activeZones.length === 0) {
      toast.info("Hiện chưa có Vùng cứu hộ nào đang mở. Vui lòng tạo Vùng mới trước.");
      return;
    }
    setMoveSosTargetZoneId(activeZones[0]?.id || "");
    if (preselectedSosIds && preselectedSosIds.length > 0) {
      setSelectedSingleSosIds(preselectedSosIds);
    } else if (selectedSingleSosIds.length === 0) {
      setSelectedSingleSosIds([singleSos[0].id]);
    }
    setMoveSosSearchQuery("");
    setShowMoveSosModal(true);
  };

  const handleExecuteMoveSos = async () => {
    if (!moveSosTargetZoneId) return toast.info("Vui lòng chọn Vùng tiếp nhận.");
    if (selectedSingleSosIds.length === 0) return toast.info("Vui lòng chọn ít nhất một tín hiệu SOS cần gộp.");

    const target = zones.find((z) => z.id === moveSosTargetZoneId);
    setMovingSos(true);
    try {
      await api.zones.manage({
        action: "move_sos",
        target_zone: moveSosTargetZoneId,
        sos_ids: selectedSingleSosIds,
      });
      toast.success(
        `Đã gộp thành công ${selectedSingleSosIds.length} tín hiệu SOS vào vùng "${target?.name}"!`
      );
      setShowMoveSosModal(false);
      setSelectedSingleSosIds([]);
      await fetchZones(false);
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || "Lỗi khi gộp SOS vào vùng");
    } finally {
      setMovingSos(false);
    }
  };


  return (
    <AdminLayout zoneUnreadRevision={zoneUnreadRevision}>
      <div className="space-y-6">
        <DataNotice loading={loading} error={loadError} onRetry={() => fetchZones(false)} hasData={Object.keys(lastResponses.current).length > 0} />
        {/* Metric Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <MetricCard
            label="SOS nhận hôm nay"
            val={sosToday}
            sub={sosYesterday > 0 ? `${sosTrend}% so với hôm qua` : "Hôm qua không có SOS"}
            color="#0F172A"
          />
          <MetricCard
            label="Tổng khu vực"
            val={zones.length}
            sub={
              newZonesToday > 0 ? `+${newZonesToday} mới trong ngày` : "Cập nhật thời gian thực"
            }
            color="#0F172A"
          />
          <MetricCard
            label="SOS đơn lẻ chưa vào vùng"
            val={singleSos.length}
            sub="Cần gộp vào vùng hoặc giao đội"
            color={singleSos.length > 0 ? "#D97706" : "#0F172A"}
          />
          <MetricCard
            label="Vùng đang hoạt động"
            val={activeWithSos.length}
            sub={`${resolvedZones.length} vùng đã hoàn thành`}
            color="#0F172A"
          />
        </div>

        {/* ══════════════════════════════════════════════════════════════════════
              Bản đồ tổng quan vùng cứu hộ & điểm SOS (INTERACTIVE OVERVIEW MAP)
              ══════════════════════════════════════════════════════════════════════ */}
        <div
          ref={mapRef}
          className="bg-white rounded-card shadow-sm border border-slate-200 overflow-hidden transition-all duration-300"
        >
          {/* Map Top Bar */}
          <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-slate-50/70">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center font-bold shrink-0">
                <MapPin className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 flex flex-wrap items-center gap-2">
                  <span>Bản đồ Vùng Cứu hộ & Điểm SOS</span>
                  <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200">
                    {mapZones.length} vùng hiển thị
                  </span>
                  {showSingleOnMap && mapSingleSos.length > 0 && (
                    <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                      {mapSingleSos.length} SOS đơn lẻ
                    </span>
                  )}
                </h2>
                <p className="text-xs text-slate-500">
                  Nhấp vào Vùng hoặc Điểm SOS để xem nhanh thông tin và thực hiện điều phối
                </p>
              </div>
            </div>

            {/* Map Controls */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                onClick={() => setShowSingleOnMap(!showSingleOnMap)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${showSingleOnMap
                  ? "bg-amber-100 text-amber-800 border border-amber-300"
                  : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                  }`}
                title="Bật/Tắt hiển thị các điểm SOS đơn lẻ chưa thuộc vùng"
              >
                {showSingleOnMap ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                <span>SOS đơn lẻ</span>
              </button>

              <button
                onClick={() => setShowResolvedOnMap(!showResolvedOnMap)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer ${showResolvedOnMap
                  ? "bg-slate-800 text-white"
                  : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
                  }`}
                title="Bật/Tắt hiển thị các vùng đã giải quyết (RESOLVED)"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Vùng đã đóng</span>
              </button>

              <button
                onClick={handleFitBounds}
                className="px-3 py-1.5 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm cursor-pointer"
                title="Căn chỉnh thu phóng vừa toàn bộ các điểm trên bản đồ"
              >
                <Compass className="w-3.5 h-3.5 text-blue-600" />
                <span>Toàn cảnh</span>
              </button>

              <button
                onClick={() => setIsMapExpanded(!isMapExpanded)}
                className="p-2 bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold transition-all shadow-sm cursor-pointer"
                title={isMapExpanded ? "Thu nhỏ bản đồ" : "Mở rộng bản đồ"}
              >
                {isMapExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {/* Sub-bar: Bộ 4 nút thao tác gắn liền với bản đồ */}
          <div className="px-4 sm:px-5 py-3 bg-white border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-slate-400" />
                <span>Công cụ quản trị vùng:</span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                onClick={() => openMoveSosModal()}
                className="btn-secondary flex items-center gap-1.5 text-xs"
                title="Gộp một hoặc nhiều tín hiệu SOS đơn lẻ vào một vùng cứu hộ"
              >
                <FolderInput className="w-3.5 h-3.5" />
                <span>Gộp SOS vào vùng</span>
              </button>

              <button
                onClick={() => openMergeModal()}
                className="btn-secondary flex items-center gap-1.5 text-xs"
                title="Gộp các vùng cứu hộ vào một vùng"
              >
                <Merge className="w-3.5 h-3.5" />
                <span>Gộp vùng</span>
              </button>

              <button
                onClick={() => {
                  const activeWithSosList = zones.filter((z) => (z.sos_count || 0) > 0);
                  if (activeWithSosList.length === 0) {
                    toast.info("Không có vùng nào đang chứa tín hiệu SOS để tách.");
                    return;
                  }
                  openDetachModal(activeWithSosList[0]);
                }}
                className="btn-secondary flex items-center gap-1.5 text-xs"
                title="Tách các tín hiệu SOS ra khỏi vùng"
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>Tách SOS</span>
              </button>

              <button
                onClick={() => setShowCreateModal(true)}
                className="btn-primary flex items-center gap-1.5 text-xs"
                title="Tạo khu vực cứu hộ mới"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm khu vực mới</span>
              </button>
            </div>
          </div>

          {/* Map Container View */}
          <div
            className={`w-full transition-all duration-300 relative ${isMapExpanded ? "h-[460px]" : "h-72"
              }`}
          >
            <MapContainer
              center={defaultCenter}
              zoom={13}
              scrollWheelZoom={true}
              className="h-full w-full z-0"
              attributionControl={false}
            >
              <TileLayer
                attribution='&copy; <a href="https://maps.google.com">Google Maps</a>'
                url="https://{s}.google.com/vt/lyrs=m&x={x}&y={y}&z={z}"
                subdomains={['mt0', 'mt1', 'mt2', 'mt3']}
                maxZoom={20}
              />
              <MapFlyController
                center={flyCenter}
                fitBoundsPoints={fitBoundsData}
              />

              <MapLayout points={mapPoints} labels={{ zone: "vùng", sos: "SOS đơn lẻ" }}>
              {(singles) => <>
              {/* Circles & Markers cho các Vùng */}
              {mapZones.map((z) => {
                const lat = parseFloat(z.location_lat);
                const lng = parseFloat(z.location_lng);
                const pin = singles.get(`zone:${z.id}`);
                const isResolved = z.status === "RESOLVED";
                const sevInfo = SEVERITY[z.severity] || SEVERITY.MEDIUM;
                const symbol = getZoneSymbol(z, (z.missionCount || 0) > 0);
                const color = symbol.hex;

                return (
                  <React.Fragment key={`zone-group-${z.id}`}>
                    {/* Vòng tròn bán kính vùng */}
                    <Circle
                      center={[lat, lng]}
                      radius={Number(z.radius_meters || z.radius) || 300}
                      pathOptions={{
                        color: isUnread(z) ? "#EF4444" : color,
                        fillColor: color,
                        fillOpacity: isResolved ? 0.08 : 0.18,
                        weight: isResolved ? 1.5 : 2,
                        dashArray: symbol.dash,
                      }}
                    />

                    {/* Marker tâm vùng */}
                    {pin && <Marker position={[pin.lat, pin.lng]} icon={createZoneDivIcon(z)}>
                      <Popup className="custom-zone-popup">
                        <div className="p-1 min-w-[220px] max-w-[260px] text-xs">
                          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1.5 mb-2">
                            <span className="font-bold text-slate-900 text-sm truncate">
                              {z.name}
                            </span>
                            <span
                              className={`text-xs font-bold px-2 py-0.5 rounded-full ${isResolved ? "bg-green-50 text-green-700" : sevInfo.bg + " " + sevInfo.text
                                }`}
                            >
                              {isResolved ? `${ZONE.resolvedIcon} Đã giải quyết` : sevInfo.label}
                            </span>
                          </div>

                          <div className="space-y-1 text-slate-600 mb-3">
                            <p className="flex justify-between">
                              <span className="text-slate-400">Mã Sector:</span>
                              <span className="font-bold text-slate-800">{z.sector_code || "N/A"}</span>
                            </p>
                            <p className="flex justify-between">
                              <span className="text-slate-400">Tín hiệu SOS:</span>
                              <span className="font-bold text-red-600">{z.sos_count || 0} yêu cầu</span>
                            </p>
                            <p className="flex justify-between">
                              <span className="text-slate-400">Nạn nhân:</span>
                              <span className="font-bold text-slate-800">
                                {z.people_affected || 0} người
                              </span>
                            </p>
                            <p className="flex justify-between">
                              <span className="text-slate-400">Đội có mặt:</span>
                              <span className="font-bold text-blue-600">
                                {z.missionCount || 0}/{z.rescuers_needed || 0} đội
                              </span>
                            </p>
                          </div>

                          {/* Action Buttons in Popup */}
                          <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-100">
                            <button
                              onClick={() => handleViewDetail(z.id)}
                              className="px-2 py-1.5 bg-[#005FAF] hover:bg-blue-700 text-white rounded-lg font-bold text-xs text-center cursor-pointer"
                            >
                              Chi tiết
                            </button>
                            <button
                              onClick={() => openEditModal(z)}
                              className="px-2 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-bold text-xs text-center cursor-pointer"
                            >
                              Sửa vùng
                            </button>
                            <button
                              onClick={() => openDetachModal(z)}
                              disabled={(z.sos_count || 0) === 0}
                              className="px-2 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 disabled:opacity-40 text-slate-700 rounded-lg font-bold text-xs text-center cursor-pointer"
                            >
                              Tách SOS
                            </button>
                            <button
                              onClick={() => openMergeModal(z)}
                              className="px-2 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-bold text-xs text-center cursor-pointer"
                            >
                              Gộp vùng
                            </button>
                          </div>
                        </div>
                      </Popup>
                    </Marker>}
                  </React.Fragment>
                );
              })}

              {/* Markers cho SOS đơn lẻ */}
              {mapSingleSos.map((s) => {
                const lat = parseFloat(s.location_lat);
                const lng = parseFloat(s.location_lng);
                const pin = singles.get(`sos:${s.id}`);
                if (!pin) return null;

                return (
                  <Marker
                    key={`single-sos-${s.id}`}
                    position={[pin.lat, pin.lng]}
                    icon={createSosDivIcon(s.verification_status)}
                  >
                    <Popup className="custom-sos-popup">
                      <div className="p-1 min-w-[220px] max-w-[260px] text-xs">
                        <div className="flex items-center justify-between border-b border-slate-100 pb-1 mb-1.5">
                          <span className="font-bold text-red-600 text-xs">
                            SOS đơn lẻ
                          </span>
                          <span
                            className={`text-xs font-bold px-2 py-0.5 rounded-full border ${getSosVerification(s.verification_status).badge}`}
                          >
                            {getSosVerification(s.verification_status).label}
                          </span>
                        </div>

                        <p className="font-bold text-slate-900">
                          <BleBadge sos={s} />{s.contact_name || s.citizen_name || "Người dân ẩn danh"}
                        </p>
                        <p className="text-slate-500 text-xs">
                          {s.people_count || 1} người · {s.contact_phone || "Không có SĐT"}
                        </p>
                        <p className="text-slate-600 text-xs mt-1 line-clamp-2">
                          {s.address || `${lat.toFixed(4)}, ${lng.toFixed(4)}`}
                        </p>
                        {s.emergency_type && (
                          <p className="text-red-700 font-bold text-xs mt-0.5">
                            {getEmergencyTypeLabel(s.emergency_type)}
                          </p>
                        )}

                        <div className="flex flex-col gap-1.5 mt-2.5 pt-2 border-t border-slate-100">
                          {/* Nút Gộp SOS vào vùng trực tiếp từ Bản đồ */}
                          <button
                            onClick={() => openMoveSosModal([s.id])}
                            className="w-full py-1.5 bg-[#005FAF] hover:bg-blue-700 text-white rounded-lg font-bold text-xs flex items-center justify-center gap-1 cursor-pointer shadow-sm"
                          >
                            <FolderInput className="w-3.5 h-3.5" />
                            <span>Gộp SOS này vào vùng</span>
                          </button>

                          <div className="flex gap-1.5">
                            <button
                              onClick={() => setSelectedSingleSos(s)}
                              className="flex-1 py-1 bg-red-50 text-[#B7131A] hover:bg-red-100 rounded-lg font-bold text-xs cursor-pointer"
                            >
                              {TEAM.icon} Giao đội
                            </button>
                            <button
                              onClick={() => setSelectedSosDetailId(s.id)}
                              className="flex-1 py-1 bg-slate-100 text-slate-700 hover:bg-slate-200 rounded-lg font-bold text-xs cursor-pointer"
                            >
                              Chi tiết
                            </button>
                          </div>
                        </div>
                      </div>
                    </Popup>
                  </Marker>
                );
              })}

              </>}
              </MapLayout>

              {/* Chú thích màu sắc (Legend) nổi trên bản đồ - đặt trong MapContainer để popup (z-1000) đè lên trên */}
              <div
                onMouseDown={(e) => e.stopPropagation()}
                className="absolute bottom-3 left-3 z-[450] bg-white/90 backdrop-blur-md px-3 py-2 rounded-2xl border border-slate-200/80 shadow-md flex flex-wrap items-center gap-x-3 gap-y-1 max-w-[calc(100%-1.5rem)] text-xs font-bold text-slate-700 pointer-events-auto"
              >
                <span>{ZONE.icon} Vùng:</span>
                {Object.values(SEVERITY).map((s) => (
                  <span key={s.label} className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: s.hex }} /> {s.label}
                  </span>
                ))}
                <span className="flex items-center gap-1">
                  <span className="w-3 h-3 rounded-full border-2 border-dashed border-slate-600" /> Đã có đội
                </span>
                <span className="text-green-700">{ZONE.resolvedIcon} Đã giải quyết</span>
                <span>SOS đơn lẻ:</span>
                {[SOS_VERIFICATION.UNVERIFIED, SOS_VERIFICATION.CHECKING, SOS_VERIFICATION.VERIFIED].map((v) => (
                  <span key={v.label} className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm rotate-45" style={{ backgroundColor: v.hex }} /> {v.label}
                  </span>
                ))}
              </div>
            </MapContainer>
          </div>
        </div>

        {/* ══════════════════════════════════════════════════════════════════════
              Bảng dữ liệu & bộ lọc quản trị vùng
              ══════════════════════════════════════════════════════════════════════ */}
        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
          {/* Toolbar: Tabs, Search, and AI Clustering */}
          <div className="flex flex-col items-start gap-4 px-4 pt-5 pb-3 sm:px-5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-3">
              {ZONE_TABS.map(({ value, label }) => {
                const selected = activeTab === value;
                const count = unreadCounts[value];

                return (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setActiveTab(value)}
                    className={`relative flex cursor-pointer items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${selected
                      ? "border-[#B7131A] bg-[#B7131A] text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <span>{label}</span>
                    <span
                      aria-label={`${count} chưa đọc`}
                      className={`min-w-5 rounded-full px-1.5 py-0.5 text-center text-xs font-bold ${selected
                        ? "bg-white/20 text-white"
                        : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {count}
                    </span>
                    {count > 0 && (
                      <span className={`absolute -right-2 -top-2 rounded-full px-1.5 py-0.5 text-xs font-bold leading-none shadow-sm ${selected
                        ? "bg-amber-300 text-amber-950"
                        : "bg-red-600 text-white"
                      }`}>
                        Mới
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Actions & Search */}
            <div className="flex w-full flex-wrap items-center gap-2.5">
              <input
                type="text"
                placeholder={
                  activeTab === "SINGLE" ? "Tìm người gửi, địa chỉ..." : "Tìm theo tên, mã sector..."
                }
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-2 focus:ring-[#B7131A]/30 w-full sm:w-52"
              />

              <button
                onClick={handleRunAIClustering}
                disabled={runningAI}
                className="btn-secondary flex shrink-0 items-center gap-1.5 text-xs disabled:opacity-50"
                title="Tự động gom các SOS ở gần nhau vào một vùng"
              >
                {runningAI ? (
                  <>
                    <div className="w-3 h-3 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Đang gom SOS…</span>
                  </>
                ) : (
                  <>
                    <span>Gom SOS gần nhau</span>
                  </>
                )}
              </button>
            </div>
          </div>


          {/* TAB: SOS ĐƠN LẺ */}
          {activeTab === "SINGLE" ? (
            <div className="p-4 sm:p-6 space-y-4">
              {/* Thanh tác vụ hàng loạt khi đã chọn ít nhất 1 SOS */}
              {selectedSingleSosIds.length > 0 && (
                <div className="p-4 bg-blue-50 border border-blue-200 rounded-2xl flex flex-wrap items-center justify-between gap-3 animate-fadeIn">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
                    <p className="text-xs font-bold text-blue-950">
                      Đang chọn <strong>{selectedSingleSosIds.length}</strong> tín hiệu SOS đơn lẻ
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => openMoveSosModal(selectedSingleSosIds)}
                      className="px-4 py-2 bg-[#005FAF] hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-md shadow-blue-900/10 cursor-pointer"
                    >
                      <FolderInput className="w-4 h-4" />
                      <span>Gộp {selectedSingleSosIds.length} SOS này vào Vùng</span>
                    </button>

                    <button
                      onClick={() => setSelectedSingleSosIds([])}
                      className="px-3 py-2 bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      Bỏ chọn tất cả
                    </button>
                  </div>
                </div>
              )}

              <div className="overflow-x-auto px-1 sm:px-2">
                <table className="w-full min-w-[730px] border-separate border-spacing-x-0 border-spacing-y-2 text-left">
                  <thead className="text-xs font-bold text-slate-400">
                    <tr>
                      <th className="px-4 py-4 w-10 text-center">
                        <input
                          type="checkbox"
                          checked={
                            filteredSingleSos.length > 0 &&
                            selectedSingleSosIds.length === filteredSingleSos.length
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedSingleSosIds(filteredSingleSos.map((s) => s.id));
                            } else {
                              setSelectedSingleSosIds([]);
                            }
                          }}
                          className="w-4 h-4 rounded text-[#005FAF] cursor-pointer"
                          title="Chọn tất cả SOS trên danh sách"
                        />
                      </th>
                      <th className="px-3 py-4 sm:px-4">Người cần hỗ trợ</th>
                      <th className="px-3 py-4 sm:px-4">Loại yêu cầu</th>
                      <th className="px-3 py-4 sm:px-4">Xác minh</th>
                      <th className="px-3 py-4 sm:px-4">Vị trí</th>
                      <th className="px-3 py-4 sm:px-4">Thời gian</th>
                      <th className="px-3 py-4 sm:px-4 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSingleSos.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-16 text-center text-sm font-bold text-slate-400">
                          Không có SOS đơn lẻ đang chờ xử lý.
                        </td>
                      </tr>
                    ) : (
                      filteredSingleSos.map((s: any) => {
                        const isChecked = selectedSingleSosIds.includes(s.id);

                        return (
                          <tr
                            key={s.id}
                            className={rescueRowClass(s, isChecked)}
                          >
                            <td className="px-4 py-4 text-center">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => {
                                  if (isChecked) {
                                    setSelectedSingleSosIds((prev) => prev.filter((id) => id !== s.id));
                                  } else {
                                    setSelectedSingleSosIds((prev) => [...prev, s.id]);
                                  }
                                }}
                                className="w-4 h-4 rounded text-[#005FAF] cursor-pointer"
                              />
                            </td>
                            <td className="px-3 py-4 sm:px-4">
                              <p className="text-sm font-bold text-slate-900">
                                <BleBadge sos={s} />{s.contact_name || s.citizen_name || "Người dân ẩn danh"}
                              </p>
                              <p className="text-xs text-slate-500">
                                {s.people_count || 1} người · {s.contact_phone || "Chưa có SĐT"}
                              </p>
                            </td>
                            <td className="px-3 py-4 sm:px-4 text-xs font-bold text-red-700">
                              {getEmergencyTypeLabel(s.emergency_type, "SOS")}
                            </td>
                            <td className="px-3 py-4 sm:px-4">
                              <span
                                className={`text-xs font-bold px-2 py-1 rounded-full border ${getSosVerification(s.verification_status).badge}`}
                              >
                                {getSosVerification(s.verification_status).label}
                              </span>
                            </td>
                            <td className="px-3 py-4 sm:px-4 max-w-xs">
                              <p className="text-xs font-bold text-slate-700 truncate">
                                {s.address || `${s.location_lat}, ${s.location_lng}`}
                              </p>
                            </td>
                            <td className="px-3 py-4 sm:px-4 text-xs text-slate-500">
                              {s.sent_at ? new Date(s.sent_at).toLocaleString("vi-VN") : "N/A"}
                            </td>
                            <td className="px-3 py-4 sm:px-4 text-right whitespace-nowrap">
                              <div className="inline-block relative" data-action-menu>
                                <button
                                  type="button"
                                  onClick={(e) => toggleActionMenu(`sos:${s.id}`, e)}
                                  className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                                  title="Thao tác"
                                  aria-label="Mở menu thao tác"
                                >
                                  <MoreVertical className="w-4 h-4" />
                                </button>

                                {openMenu?.id === `sos:${s.id}` && (
                                  <div
                                    style={{
                                      position: "fixed",
                                      top: openMenu.top,
                                      right: openMenu.right,
                                      transform: openMenu.openUp ? "translateY(-100%)" : undefined,
                                    }}
                                    className="z-50 w-48 bg-white rounded-2xl shadow-xl border border-slate-100 py-1.5 text-left"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenMenu(null);
                                        openMoveSosModal([s.id]);
                                      }}
                                      className="w-full px-4 py-2 text-xs font-bold text-[#005FAF] hover:bg-blue-50 flex items-center gap-2.5 cursor-pointer"
                                    >
                                      <FolderInput className="w-3.5 h-3.5" />
                                      <span>Gộp vào vùng</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenMenu(null);
                                        setSelectedSingleSos(s);
                                      }}
                                      className="w-full px-4 py-2 text-xs font-bold text-[#B7131A] hover:bg-red-50 flex items-center gap-2.5 cursor-pointer"
                                    >
                                      <Users className="w-3.5 h-3.5" />
                                      <span>Phân công đội</span>
                                    </button>
                                    <div className="my-1 border-t border-slate-100" />
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setOpenMenu(null);
                                        setSelectedSosDetailId(s.id);
                                      }}
                                      className="w-full px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                      <span>Chi tiết</span>
                                    </button>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            /* TAB: DANH SÁCH VÙNG CỨU HỘ */
            <div className="overflow-x-auto px-1 sm:px-2">
              <table className="w-full min-w-[730px] border-separate border-spacing-x-0 border-spacing-y-2 text-left">
                <thead className="text-xs font-bold text-slate-400">
                  <tr>
                    <th className="px-3 py-4 sm:px-4">Khu vực</th>
                    <th className="px-3 py-4 sm:px-4">Trạng thái</th>
                    <th className="px-3 py-4 sm:px-4">Mức độ</th>
                    <th className="px-3 py-4 sm:px-4">Số SOS</th>
                    <th className="px-3 py-4 sm:px-4">Nạn nhân</th>
                    <th className="px-3 py-4 sm:px-4">Đội có mặt</th>
                    <th className="px-3 py-4 sm:px-4">Cập nhật</th>
                    <th className="px-3 py-4 sm:px-4 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredZones.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-16 text-center">
                        <div className="max-w-md mx-auto space-y-3">
                          <div className="w-12 h-12 bg-slate-100 rounded-full flex items-center justify-center mx-auto text-xl text-slate-400">
                            <Search className="h-5 w-5" aria-hidden="true" />
                          </div>
                          <p className="text-sm font-bold text-slate-800">
                            {activeTab === "ACTIVE"
                              ? "Hiện không có khu vực nào có SOS chưa giải quyết."
                              : "Không tìm thấy khu vực nào phù hợp với bộ lọc."}
                          </p>
                          <p className="text-xs text-slate-400">
                            {activeTab === "ACTIVE" && (
                              <span>
                                Bạn có thể kiểm tra tab{" "}
                                <button
                                  onClick={() => setActiveTab("ALL")}
                                  className="text-[#005FAF] underline font-bold cursor-pointer"
                                >
                                  Tất cả
                                </button>{" "}
                                hoặc bấm "Gom SOS gần nhau" phía trên.
                              </span>
                            )}
                          </p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredZones.map((z) => (
                      <tr
                        key={z.id}
                        ref={registerZoneSeenRef(z.id, isUnread(z))}
                        className={rescueRowClass(z)}
                      >
                        <td className="px-3 py-4 sm:px-4">
                          <div className="flex items-center gap-2">
                            <div>
                              <p className="text-sm font-bold text-slate-900">{z.name}</p>
                              <p className="text-xs text-slate-400">{z.sector_code || "N/A"}</p>
                            </div>
                            {z.location_lat && z.location_lng && (
                              <button
                                onClick={() => handleFlyToZone(z)}
                                className="p-1 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors cursor-pointer"
                                title="Định vị vùng này trên bản đồ"
                              >
                                <Compass className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-4 sm:px-4">
                          <select
                            value={z.status}
                            onChange={(e) => handleQuickUpdate(z.id, { status: e.target.value })}
                            className="cursor-pointer rounded-full border border-slate-200 bg-slate-100 px-3 py-2 text-xs font-bold text-slate-700"
                          >
                            <option value="ACTIVE">{STATUS_LABELS.ACTIVE}</option>
                            <option value="STABILIZING">{STATUS_LABELS.STABILIZING}</option>
                            <option value="RESOLVED">{STATUS_LABELS.RESOLVED}</option>
                          </select>
                        </td>
                        <td className="px-3 py-4 sm:px-4">
                          <select
                            value={z.severity}
                            onChange={(e) => handleQuickUpdate(z.id, { severity: e.target.value })}
                            className={severityPillClass(z.severity)}
                          >
                            <option value="CRITICAL">Nguy cấp</option>
                            <option value="HIGH">Cao</option>
                            <option value="MEDIUM">Trung bình</option>
                            <option value="LOW">Thấp</option>
                          </select>
                        </td>
                        <td className="px-3 py-4 sm:px-4">
                          {(z.sos_count || 0) === 0 ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                              0 SOS (Trống)
                            </span>
                          ) : (
                            <span className="font-semibold text-slate-900 text-sm">
                              {z.sos_count} SOS
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-4 sm:px-4 font-semibold text-slate-900">
                          {z.people_affected || 0}
                        </td>
                        <td className="px-3 py-4 sm:px-4">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-900">
                              {`${z.missionCount}/${z.rescuers_needed || 0} Đội`}
                            </span>
                            {supportRequests.some(
                              (request: any) => request.zone === z.id && request.status === "OPEN"
                            ) && (
                                <button
                                  onClick={() => setSelectedHelpZone(z)}
                                  className="px-2.5 py-1 bg-red-50 hover:bg-red-100 text-[#B7131A] rounded-xl text-xs font-bold flex items-center gap-1 transition-all border border-red-200 cursor-pointer"
                                  title="Có đội cứu hộ yêu cầu chi viện"
                                >
                                  <span>Chi viện</span>
                                </button>
                              )}
                          </div>
                        </td>
                        <td className="px-3 py-4 sm:px-4 text-xs text-slate-500">
                          {z.updated_at ? new Date(z.updated_at).toLocaleString("vi-VN") : "N/A"}
                        </td>
                        <td className="px-3 py-4 sm:px-4 text-right whitespace-nowrap">
                          <div className="inline-block relative" data-action-menu>
                            <button
                              type="button"
                              onClick={(e) => toggleActionMenu(`zone:${z.id}`, e)}
                              className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                              title="Thao tác"
                              aria-label="Mở menu thao tác"
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>

                            {openMenu?.id === `zone:${z.id}` && (
                              <div
                                style={{
                                  position: "fixed",
                                  top: openMenu.top,
                                  right: openMenu.right,
                                  transform: openMenu.openUp ? "translateY(-100%)" : undefined,
                                }}
                                className="z-50 w-44 bg-white rounded-2xl shadow-xl border border-slate-100 py-1.5 text-left"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenu(null);
                                    handleViewDetail(z.id);
                                  }}
                                  className="w-full px-4 py-2 text-xs font-bold text-[#005FAF] hover:bg-blue-50 flex items-center gap-2.5 cursor-pointer"
                                >
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Chi tiết</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenu(null);
                                    openEditModal(z);
                                  }}
                                  className="w-full px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                                >
                                  <Edit className="w-3.5 h-3.5" />
                                  <span>Sửa</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenu(null);
                                    openDetachModal(z);
                                  }}
                                  className="w-full px-4 py-2 text-xs font-bold text-amber-700 hover:bg-amber-50 flex items-center gap-2.5 cursor-pointer"
                                >
                                  <Scissors className="w-3.5 h-3.5" />
                                  <span>Tách SOS</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenu(null);
                                    openMergeModal(z);
                                  }}
                                  className="w-full px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-2.5 cursor-pointer"
                                >
                                  <Merge className="w-3.5 h-3.5" />
                                  <span>Gộp</span>
                                </button>
                                <div className="my-1 border-t border-slate-100" />
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenMenu(null);
                                    handleDeleteZone(z.id, z.name);
                                  }}
                                  className="w-full px-4 py-2 text-xs font-bold text-red-600 hover:bg-red-50 flex items-center gap-2.5 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span>Xóa</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          Modals quản trị vùng
          ══════════════════════════════════════════════════════════════════════ */}

      {/* SOS Detail Modal */}
      <SOSDetailModal
        sosId={selectedSosDetailId}
        isOpen={!!selectedSosDetailId}
        onClose={() => setSelectedSosDetailId(null)}
        onUpdated={() => fetchZones(false)}
        onViewed={showSosAsSeen}
      />

      {/* Modal 1: GỘP SOS ĐƠN LẺ VÀO VÙNG (DEDICATED MODAL) */}
      {showMoveSosModal && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-fadeIn">
          <div className="bg-white rounded-modal w-full max-w-xl overflow-hidden shadow-2xl">
            <div className="p-6 bg-slate-900 text-white flex justify-between items-center">
              <div>
                <div className="flex items-center gap-2">
                  <FolderInput className="w-5 h-5 text-blue-400" />
                  <h2 className="text-xl font-bold">Gộp SOS Đơn Lẻ Vào Vùng Cứu Hộ</h2>
                </div>
                <p className="opacity-70 text-xs mt-1">
                  Đưa các tín hiệu SOS tự do vào một Vùng cứu hộ để điều phối lực lượng tập trung.
                </p>
              </div>
              <button
                onClick={() => setShowMoveSosModal(false)}
                className="text-white/60 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
              {/* Bước 1: Chọn Vùng tiếp nhận */}
              <div>
                <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-600" /> Bước 1: Chọn Vùng tiếp nhận
                </label>
                <select
                  value={moveSosTargetZoneId}
                  onChange={(e) => setMoveSosTargetZoneId(e.target.value)}
                  className="w-full mt-2 p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                >
                  <option value="">-- Chọn vùng tiếp nhận --</option>
                  {zones
                    .filter((z) => z.status !== "RESOLVED")
                    .map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.name} ({z.sector_code || "N/A"}) · Hiện có {z.sos_count || 0} SOS · Mức độ {SEVERITY[z.severity]?.label || z.severity}
                      </option>
                    ))}
                </select>
              </div>

              {/* Bước 2: Chọn các SOS đơn lẻ cần gộp */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-500" /> Bước 2: Chọn các SOS cần gộp ({selectedSingleSosIds.length}/{singleSos.length})
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedSingleSosIds.length === singleSos.length) {
                        setSelectedSingleSosIds([]);
                      } else {
                        setSelectedSingleSosIds(singleSos.map((s) => s.id));
                      }
                    }}
                    className="text-xs font-bold text-blue-600 hover:underline cursor-pointer"
                  >
                    {selectedSingleSosIds.length === singleSos.length ? "Bỏ chọn tất cả" : "Chọn tất cả"}
                  </button>
                </div>

                {/* Ô tìm kiếm nhanh trong modal */}
                <input
                  type="text"
                  placeholder="Lọc nhanh người gửi, địa chỉ..."
                  value={moveSosSearchQuery}
                  onChange={(e) => setMoveSosSearchQuery(e.target.value)}
                  className="w-full mb-2.5 p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                />

                <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
                  {singleSos
                    .filter((s) => {
                      const q = moveSosSearchQuery.trim().toLowerCase();
                      return (
                        !q ||
                        [s.contact_name, s.citizen_name, s.address, s.emergency_type].some((v) =>
                          String(v || "").toLowerCase().includes(q)
                        )
                      );
                    })
                    .map((s) => {
                      const isSelected = selectedSingleSosIds.includes(s.id);

                      return (
                        <div
                          key={s.id}
                          onClick={() => {
                            if (isSelected) {
                              setSelectedSingleSosIds((prev) => prev.filter((id) => id !== s.id));
                            } else {
                              setSelectedSingleSosIds((prev) => [...prev, s.id]);
                            }
                          }}
                          className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${isSelected
                            ? "bg-blue-50 border-blue-300 shadow-sm"
                            : "bg-slate-50/70 border-slate-200 hover:bg-slate-100"
                            }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => { }}
                              className="w-4 h-4 rounded text-blue-600 cursor-pointer shrink-0"
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                <BleBadge sos={s} />{s.contact_name || s.citizen_name || "Người dân ẩn danh"}
                              </p>
                              <p className="text-xs text-slate-500 truncate">
                                {s.people_count || 1} người · {s.contact_phone || "Không có SĐT"} · {s.address || "Chưa có địa chỉ"}
                              </p>
                            </div>
                          </div>
                          <span className="text-xs font-bold text-red-700 shrink-0 ml-2">
                            {getEmergencyTypeLabel(s.emergency_type, "SOS")}
                          </span>
                        </div>
                      );
                    })}
                </div>
              </div>

              {/* Tóm tắt */}
              {moveSosTargetZoneId && selectedSingleSosIds.length > 0 && (
                <div className="p-3.5 bg-blue-50/80 border border-blue-200 rounded-2xl text-xs space-y-1 text-blue-950">
                  <p className="font-bold flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 text-blue-600" />
                    <span>Xác nhận thông tin gộp:</span>
                  </p>
                  <p>
                    Sẽ gộp <strong>{selectedSingleSosIds.length} yêu cầu SOS</strong> vào vùng{" "}
                    <strong>{zones.find((z) => z.id === moveSosTargetZoneId)?.name}</strong>.
                  </p>
                </div>
              )}

              <div className="flex gap-3 pt-2 border-t border-slate-100">
                <button
                  onClick={() => setShowMoveSosModal(false)}
                  className="flex-1 py-3 font-bold text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  onClick={handleExecuteMoveSos}
                  disabled={movingSos || !moveSosTargetZoneId || selectedSingleSosIds.length === 0}
                  className="flex-1 py-3 bg-[#005FAF] hover:bg-blue-700 disabled:opacity-40 text-white font-bold rounded-xl shadow-md cursor-pointer flex items-center justify-center gap-2"
                >
                  {movingSos ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Đang gộp vào vùng...</span>
                    </>
                  ) : (
                    <>
                      <FolderInput className="w-4 h-4" />
                      <span>Xác nhận gộp vào vùng</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal 2: Tạo Vùng Mới */}
      {showCreateModal && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-modal w-full max-w-md overflow-hidden shadow-2xl">
            <div className="p-6 bg-[#B7131A] text-white">
              <h2 className="text-2xl font-bold">Tạo Vùng Mới</h2>
              <p className="opacity-75 text-sm mt-1">
                Xác định khu vực triển khai cứu hộ và điều phối lực lượng.
              </p>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-500">Tên khu vực</label>
                <input
                  className="w-full mt-1 p-3 bg-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-[#B7131A]/50 text-sm font-bold"
                  placeholder="VD: Rốn lũ Nam Hòa Xuân..."
                  value={newZone.name}
                  onChange={(e) => setNewZone({ ...newZone, name: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-500">Mã Sector</label>
                <input
                  className="w-full mt-1 p-3 bg-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-[#B7131A]/50 text-sm font-bold"
                  placeholder="VD: HC-01..."
                  value={newZone.sector_code}
                  onChange={(e) => setNewZone({ ...newZone, sector_code: e.target.value })}
                />
              </div>
              <div>
                <label className="text-xs font-bold text-slate-500">
                  Địa chỉ trung tâm (Hệ thống tự tìm tọa độ GPS)
                </label>
                <input
                  className="w-full mt-1 p-3 bg-slate-100 rounded-xl outline-none focus:ring-2 focus:ring-[#B7131A]/50 text-sm font-bold"
                  placeholder="VD: Hải Châu, Đà Nẵng..."
                  value={addressInput}
                  onChange={(e) => setAddressInput(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-500">Mức độ khẩn cấp</label>
                  <select
                    value={newZone.severity}
                    onChange={(e) => setNewZone({ ...newZone, severity: e.target.value })}
                    className="w-full mt-1 p-3 bg-slate-100 rounded-xl text-xs font-bold"
                  >
                    <option value="CRITICAL">Nguy cấp</option>
                    <option value="HIGH">Cao</option>
                    <option value="MEDIUM">Trung bình</option>
                    <option value="LOW">Thấp</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-500">Trạng thái</label>
                  <select
                    value={newZone.status}
                    onChange={(e) => setNewZone({ ...newZone, status: e.target.value })}
                    className="w-full mt-1 p-3 bg-slate-100 rounded-xl text-xs font-bold"
                  >
                    <option value="ACTIVE">Đang hoạt động</option>
                    <option value="STABILIZING">Đang ổn định</option>
                    <option value="STANDBY">Đang chờ</option>
                  </select>
                </div>
              </div>
              <div className="flex gap-3 pt-4">
                <button
                  onClick={() => setShowCreateModal(false)}
                  className="flex-1 py-3 font-bold text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  onClick={handleCreateZone}
                  className="flex-1 py-3 bg-[#B7131A] hover:bg-red-700 text-white font-bold rounded-xl shadow-lg shadow-red-900/20 cursor-pointer"
                >
                  Xác nhận tạo
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: Sửa / Điều chỉnh Vùng */}
      {showEditModal && editingZone && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-modal w-full max-w-lg overflow-hidden shadow-2xl">
            <div className="p-6 bg-slate-900 text-white flex justify-between items-center">
              <div>
                <h2 className="text-xl font-bold">Điều chỉnh Vùng Cứu hộ</h2>
                <p className="opacity-70 text-xs mt-0.5">{editingZone.name} · {editingZone.sector_code}</p>
              </div>
              <button
                onClick={() => setShowEditModal(false)}
                className="text-white/60 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
              <div>
                <label className="text-xs font-bold text-slate-500">Tên khu vực</label>
                <input
                  className="w-full mt-1 p-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 text-sm font-bold"
                  value={editFormData.name}
                  onChange={(e) => setEditFormData({ ...editFormData, name: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-500">Mã Sector</label>
                  <input
                    className="w-full mt-1 p-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 text-sm font-bold"
                    value={editFormData.sector_code}
                    onChange={(e) => setEditFormData({ ...editFormData, sector_code: e.target.value })}
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-500">Số đội cần</label>
                  <input
                    type="number"
                    min="0"
                    className="w-full mt-1 p-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 text-sm font-bold"
                    value={editFormData.rescuers_needed}
                    onChange={(e) =>
                      setEditFormData({ ...editFormData, rescuers_needed: Number(e.target.value) })
                    }
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-500">Mức độ khẩn cấp</label>
                  <select
                    value={editFormData.severity}
                    onChange={(e) => setEditFormData({ ...editFormData, severity: e.target.value })}
                    className="w-full mt-1 p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                  >
                    <option value="CRITICAL">Nguy cấp</option>
                    <option value="HIGH">Cao</option>
                    <option value="MEDIUM">Trung bình</option>
                    <option value="LOW">Thấp</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-500">Trạng thái</label>
                  <select
                    value={editFormData.status}
                    onChange={(e) => setEditFormData({ ...editFormData, status: e.target.value })}
                    className="w-full mt-1 p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                  >
                    <option value="ACTIVE">Đang hoạt động</option>
                    <option value="STABILIZING">Đang ổn định</option>
                    <option value="RESOLVED">Đã giải quyết (Đóng vùng)</option>
                  </select>
                </div>
              </div>

              {/* Tọa độ & Geocoding */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
                <span className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-blue-600" /> Tọa độ trung tâm vùng
                </span>
                <div className="flex gap-2">
                  <input
                    placeholder="Nhập địa chỉ mới để cập nhật tọa độ..."
                    value={editAddressInput}
                    onChange={(e) => setEditAddressInput(e.target.value)}
                    className="flex-1 p-2 bg-white border border-slate-200 rounded-xl text-xs font-bold"
                  />
                  <button
                    onClick={handleEditGeocode}
                    className="px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shrink-0 cursor-pointer"
                  >
                    Tìm GPS
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <label className="text-xs font-bold text-slate-400">Vĩ độ (Lat)</label>
                    <input
                      value={editFormData.location_lat}
                      onChange={(e) =>
                        setEditFormData({ ...editFormData, location_lat: e.target.value })
                      }
                      className="w-full mt-0.5 p-2 bg-white border border-slate-200 rounded-lg font-mono font-bold"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold text-slate-400">Kinh độ (Lng)</label>
                    <input
                      value={editFormData.location_lng}
                      onChange={(e) =>
                        setEditFormData({ ...editFormData, location_lng: e.target.value })
                      }
                      className="w-full mt-0.5 p-2 bg-white border border-slate-200 rounded-lg font-mono font-bold"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-500">Mô tả tình hình</label>
                <textarea
                  rows={2}
                  className="w-full mt-1 p-3 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-blue-500 text-xs font-bold"
                  placeholder="Ghi chú thêm về địa hình, thời tiết, khó khăn tiếp cận..."
                  value={editFormData.description}
                  onChange={(e) => setEditFormData({ ...editFormData, description: e.target.value })}
                />
              </div>

              <div className="flex gap-3 pt-3">
                <button
                  onClick={() => setShowEditModal(false)}
                  className="flex-1 py-3 font-bold text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  onClick={handleUpdateZoneSubmit}
                  disabled={savingEdit}
                  className="flex-1 py-3 bg-[#005FAF] hover:bg-blue-700 disabled:opacity-50 text-white font-bold rounded-xl shadow-md cursor-pointer"
                >
                  {savingEdit ? "Đang lưu..." : "Lưu thay đổi"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal 4: Gộp Vùng Cứu Hộ (Merge Zones) */}
      {showMergeModal && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-modal w-full max-w-lg overflow-hidden shadow-2xl">
            <div className="p-6 bg-slate-900 text-white flex justify-between items-center">
              <div>
                <div className="flex items-center gap-2">
                  <Merge className="w-5 h-5 text-blue-400" />
                  <h2 className="text-xl font-bold">Gộp Vùng Cứu hộ</h2>
                </div>
                <p className="opacity-70 text-xs mt-1">
                  Chuyển toàn bộ các tín hiệu SOS từ các vùng nguồn vào một vùng đích.
                </p>
              </div>
              <button
                onClick={() => setShowMergeModal(false)}
                className="text-white/60 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
              {/* Chọn Vùng đích */}
              <div>
                <label className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-blue-600" /> Chọn Vùng Đích (Target Zone)
                </label>
                <p className="text-xs text-slate-400 mb-1.5">
                  Vùng sẽ tiếp nhận toàn bộ các tín hiệu SOS được gộp.
                </p>
                <select
                  value={mergeTargetZoneId}
                  onChange={(e) => {
                    const tid = e.target.value;
                    setMergeTargetZoneId(tid);
                    setMergeSourceZoneIds((prev) => prev.filter((id) => id !== tid));
                  }}
                  className="w-full p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold"
                >
                  <option value="">-- Chọn vùng tiếp nhận --</option>
                  {zones
                    .filter((z) => z.status !== "RESOLVED")
                    .map((z) => (
                      <option key={z.id} value={z.id}>
                        {z.name} ({z.sector_code || "N/A"}) · {z.sos_count || 0} SOS
                      </option>
                    ))}
                </select>
              </div>

              {/* Chọn Các Vùng Nguồn */}
              <div>
                <label className="text-xs font-bold text-slate-600 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-500" /> Chọn Các Vùng Nguồn Cần Gộp (Source Zones)
                </label>
                <p className="text-xs text-slate-400 mb-2">
                  Các vùng này sẽ chuyển toàn bộ SOS sang vùng đích và tự động đóng/xóa nếu không còn nhiệm vụ.
                </p>

                <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                  {zones
                    .filter((z) => z.id !== mergeTargetZoneId && z.status !== "RESOLVED")
                    .map((z) => {
                      const isSelected = mergeSourceZoneIds.includes(z.id);
                      const hasActiveMissions = (z.missionCount || 0) > 0;

                      return (
                        <div
                          key={z.id}
                          onClick={() => {
                            if (isSelected) {
                              setMergeSourceZoneIds((prev) => prev.filter((id) => id !== z.id));
                            } else {
                              setMergeSourceZoneIds((prev) => [...prev, z.id]);
                            }
                          }}
                          className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${isSelected
                            ? "bg-blue-50 border-blue-300 shadow-sm"
                            : "bg-slate-50/70 border-slate-200 hover:bg-slate-100"
                            }`}
                        >
                          <div className="flex items-center gap-3">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => { }}
                              className="w-4 h-4 rounded text-blue-600 cursor-pointer"
                            />
                            <div>
                              <p className="text-xs font-bold text-slate-900">{z.name}</p>
                              <p className="text-xs text-slate-500">
                                {z.sector_code || "N/A"} · {z.sos_count || 0} SOS
                              </p>
                            </div>
                          </div>
                          <div className="text-right">
                            {hasActiveMissions ? (
                              <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                                {z.missionCount} đội đang hoạt động
                              </span>
                            ) : (
                              <span className="text-xs font-bold text-slate-400">Có thể gộp</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>

              {/* Tóm tắt thao tác */}
              {mergeTargetZoneId && mergeSourceZoneIds.length > 0 && (
                <div className="p-3.5 bg-amber-50 border border-amber-200 rounded-2xl text-xs space-y-1 text-amber-900">
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-700" />
                    <span>Lưu ý quan trọng:</span>
                  </p>
                  <p>
                    Hệ thống sẽ gộp <strong>{mergeSourceZoneIds.length} vùng</strong> vào{" "}
                    <strong>{zones.find((z) => z.id === mergeTargetZoneId)?.name}</strong>.
                  </p>
                  <p className="text-xs text-amber-800">
                    Nếu vùng nguồn còn đội đang thực hiện nhiệm vụ, hệ thống backend sẽ từ chối thao tác để bảo vệ an toàn điều phối.
                  </p>
                </div>
              )}

              <div className="flex gap-3 pt-2 border-t border-slate-100">
                <button
                  onClick={() => setShowMergeModal(false)}
                  className="flex-1 py-3 font-bold text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  onClick={handleExecuteMerge}
                  disabled={merging || !mergeTargetZoneId || mergeSourceZoneIds.length === 0}
                  className="flex-1 py-3 bg-[#005FAF] hover:bg-blue-700 disabled:opacity-40 text-white font-bold rounded-xl shadow-md cursor-pointer flex items-center justify-center gap-2"
                >
                  {merging ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Đang gộp vùng...</span>
                    </>
                  ) : (
                    <>
                      <Merge className="w-4 h-4" />
                      <span>Xác nhận gộp</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal 5: Tách SOS / Tách Vùng (Detach / Move SOS) */}
      {showDetachModal && detachZone && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-modal w-full max-w-xl overflow-hidden shadow-2xl">
            <div className="p-6 bg-slate-900 text-white flex justify-between items-center">
              <div>
                <div className="flex items-center gap-2">
                  <Scissors className="w-5 h-5 text-amber-400" />
                  <h2 className="text-xl font-bold">Tách SOS khỏi Vùng</h2>
                </div>
                <p className="opacity-70 text-xs mt-1">
                  Khu vực: <strong>{detachZone.name}</strong> ({detachZone.sector_code || "N/A"}) · {currentZoneSosList.length} SOS
                </p>
              </div>
              <button
                onClick={() => setShowDetachModal(false)}
                className="text-white/60 hover:text-white p-1 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5 max-h-[80vh] overflow-y-auto">
              {/* Lựa chọn phương án tách */}
              <div>
                <label className="text-xs font-bold text-slate-600">
                  Hình thức xử lý SOS sau khi tách:
                </label>
                <div className="grid grid-cols-2 gap-3 mt-2">
                  <button
                    type="button"
                    onClick={() => setDetachActionType("detach")}
                    className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${detachActionType === "detach"
                      ? "bg-amber-50 border-amber-400 shadow-sm text-amber-900"
                      : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                      }`}
                  >
                    <p className="text-xs font-bold">Tách thành SOS đơn lẻ</p>
                    <p className="text-xs opacity-75 mt-0.5">
                      SOS độc lập, không thuộc vùng nào
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setDetachActionType("move")}
                    className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${detachActionType === "move"
                      ? "bg-blue-50 border-blue-400 shadow-sm text-blue-900"
                      : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                      }`}
                  >
                    <p className="text-xs font-bold">Chuyển sang Vùng khác</p>
                    <p className="text-xs opacity-75 mt-0.5">
                      Gán các SOS đã chọn sang vùng mới
                    </p>
                  </button>
                </div>
              </div>

              {/* Nếu chọn chuyển sang vùng khác */}
              {detachActionType === "move" && (
                <div>
                  <label className="text-xs font-bold text-slate-600">
                    Chọn Vùng Đích mới
                  </label>
                  <select
                    value={detachTargetZoneId}
                    onChange={(e) => setDetachTargetZoneId(e.target.value)}
                    className="w-full mt-1.5 p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold"
                  >
                    <option value="">-- Chọn vùng tiếp nhận --</option>
                    {zones
                      .filter((z) => z.id !== detachZone.id && z.status !== "RESOLVED")
                      .map((z) => (
                        <option key={z.id} value={z.id}>
                          {z.name} · {z.sos_count || 0} SOS
                        </option>
                      ))}
                  </select>
                </div>
              )}

              {/* Danh sách SOS trong vùng */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-bold text-slate-600">
                    Chọn các tín hiệu SOS cần tách ({selectedDetachSosIds.length}/{currentZoneSosList.length}):
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      if (selectedDetachSosIds.length === currentZoneSosList.length) {
                        setSelectedDetachSosIds([]);
                      } else {
                        setSelectedDetachSosIds(currentZoneSosList.map((s) => s.id));
                      }
                    }}
                    className="text-xs font-bold text-blue-600 hover:underline cursor-pointer"
                  >
                    {selectedDetachSosIds.length === currentZoneSosList.length
                      ? "Bỏ chọn tất cả"
                      : "Chọn tất cả"}
                  </button>
                </div>

                {currentZoneSosList.length === 0 ? (
                  <p className="py-8 text-center text-xs font-bold text-slate-400 bg-slate-50 rounded-2xl">
                    Vùng này hiện không có tín hiệu SOS nào.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {currentZoneSosList.map((s) => {
                      const isSelected = selectedDetachSosIds.includes(s.id);
                      return (
                        <div
                          key={s.id}
                          onClick={() => {
                            if (isSelected) {
                              setSelectedDetachSosIds((prev) => prev.filter((id) => id !== s.id));
                            } else {
                              setSelectedDetachSosIds((prev) => [...prev, s.id]);
                            }
                          }}
                          className={`p-3 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${isSelected
                            ? "bg-amber-50 border-amber-300 shadow-sm"
                            : "bg-slate-50 border-slate-200 hover:bg-slate-100"
                            }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => { }}
                              className="w-4 h-4 rounded text-amber-600 cursor-pointer shrink-0"
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-slate-900 truncate">
                                <BleBadge sos={s} />{s.contact_name || s.citizen_name || "Người dân ẩn danh"}
                              </p>
                              <p className="text-xs text-slate-500 truncate">
                                {s.people_count || 1} người · {s.address || "Chưa có địa chỉ"}
                              </p>
                            </div>
                          </div>
                          <span
                            className={`text-xs font-bold px-2 py-0.5 rounded-full shrink-0 ml-2 ${s.status === "RESOLVED"
                              ? "bg-emerald-100 text-emerald-700"
                              : "bg-amber-100 text-amber-800"
                              }`}
                          >
                            {s.status === "RESOLVED" ? "Đã giải quyết" : "Đang chờ"}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex gap-3 pt-2 border-t border-slate-100">
                <button
                  onClick={() => setShowDetachModal(false)}
                  className="flex-1 py-3 font-bold text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  onClick={handleExecuteDetach}
                  disabled={
                    detaching ||
                    selectedDetachSosIds.length === 0 ||
                    (detachActionType === "move" && !detachTargetZoneId)
                  }
                  className="flex-1 py-3 bg-[#B7131A] hover:bg-red-700 disabled:opacity-40 text-white font-bold rounded-xl shadow-md cursor-pointer flex items-center justify-center gap-2"
                >
                  {detaching ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      <span>Đang xử lý...</span>
                    </>
                  ) : (
                    <>
                      <Scissors className="w-4 h-4" />
                      <span>
                        {detachActionType === "detach" ? "Tách thành SOS đơn lẻ" : "Chuyển sang Vùng mới"}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal 6: Điều phối SOS đơn lẻ (Phân công đội) */}
      {selectedSingleSos && (
        <AssignTeamDialog
          sos={selectedSingleSos}
          onClose={() => setSelectedSingleSos(null)}
          onAssigned={() => {
            setSelectedSingleSos(null);
            void fetchZones(false);
          }}
        >
          <button
            type="button"
            onClick={() => {
              setSelectedSingleSos(null);
              openMoveSosModal([selectedSingleSos.id]);
            }}
            className="btn-secondary w-full text-sm"
          >
            Hoặc đưa SOS này vào một vùng cứu hộ
          </button>
        </AssignTeamDialog>
      )}

      {/* Modal 7: Yêu cầu Chi viện */}
      {selectedHelpZone && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="bg-white rounded-modal w-full max-w-md overflow-hidden shadow-2xl">
            <div className="p-6 bg-[#B7131A] text-white">
              <h2 className="text-2xl font-bold">Chi Viện Cấp Bách</h2>
              <p className="opacity-75 text-sm mt-1">
                Các đội cứu hộ đang yêu cầu thêm lực lượng tại <strong>{selectedHelpZone.name}</strong>.
              </p>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-xs text-slate-400 font-bold">
                Danh sách đội yêu cầu hỗ trợ:
              </p>
              <div className="space-y-3 max-h-48 overflow-y-auto">
                {supportRequests
                  .filter((request: any) => request.zone === selectedHelpZone.id && request.status !== "CLOSED")
                  .map((request: any) => (
                    <div
                      key={request.id}
                      className="bg-red-50 p-4 rounded-2xl flex justify-between items-center border border-red-100"
                    >
                      <div className="min-w-0 flex-1 mr-2">
                        <p className="text-sm font-bold text-slate-800 truncate">
                          {request.rescuer_name || "Đội cứu hộ"}
                        </p>
                        <p className="text-xs text-[#B7131A] font-bold mt-0.5">
                          {request.resource_type} · số lượng {request.quantity}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">{request.note}</p>
                      </div>
                      <button
                        onClick={() => {
                          setSelectedHelpZone(null);
                          navigate(`/details-rescue-zone/${selectedHelpZone.id}`);
                        }}
                        className="px-3 py-2 bg-[#B7131A] text-white text-xs font-bold rounded-xl hover:bg-red-700 transition-all shadow-md shrink-0 cursor-pointer"
                      >
                        Mở điều phối
                      </button>
                    </div>
                  ))}
              </div>
              <div className="flex gap-4 pt-4 border-t border-slate-100">
                <button
                  onClick={() => setSelectedHelpZone(null)}
                  className="w-full py-3 font-bold text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  Đóng
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}

const MetricCard = ({ label, val, sub, color }: any) => (
  <div className="stat-card">
    <span className="text-xs font-semibold text-slate-400">{label}</span>
    <h2 className="text-2xl font-bold mt-1" style={{ color }}>
      {val}
    </h2>
    <p className="text-xs text-slate-400 font-medium mt-0.5">{sub}</p>
  </div>
);
