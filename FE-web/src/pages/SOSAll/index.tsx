import BleBadge from "../../components/BleBadge";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useSosRealtime } from "../../hooks/useSosRealtime";
import { useAutoRefresh } from "../../hooks/useAutoRefresh";
import AdminLayout from "../../components/AdminLayout";
import { api } from "../../services/api";
import { EMERGENCY_TYPE, SEVERITY, SOS_STATUS, SOS_VERIFICATION, getEmergencyTypeLabel, getSosVerification } from "../../constants/symbols";
import SOSDetailModal from "../../components/SOSDetailModal";
import DataNotice from "../../components/DataNotice";
import { apiErrorMessage } from "../../utils/apiError";
import { getSosNote } from "../../utils/bleSos";
import { getSosOriginMeta } from "../../utils/sosSource";
import { isCriticalSos } from "../../utils/sosStats";
import {
  Search,
  Filter,
  Phone,
  Clock,
  MapPin,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Users,
  Eye,
  SlidersHorizontal,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";

// Loại cũ còn trong dữ liệu, không nằm trong bộ chuẩn
const LEGACY_EMERGENCY_TYPE: Record<string, { label: string }> = {
  FLOOD: { label: "Lũ lụt" },
  ACCIDENT: { label: "Tai nạn" },
};

const SEVERITY_ALIAS: Record<string, string> = { WARNING: "MEDIUM", NORMAL: "LOW" };

const ITEMS_PER_PAGE = 12;

export default function SOSAll() {
  const [sosList, setSosList] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const [lastUpdated, setLastUpdated] = useState("");

  const [searchParams] = useSearchParams();
  const initialVerify = searchParams.get("verify") || "ALL";

  // Filters
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [verifyFilter, setVerifyFilter] = useState(initialVerify);

  useEffect(() => {
    setVerifyFilter(searchParams.get("verify") || "ALL");
  }, [searchParams]);
  const [emergencyFilter, setEmergencyFilter] = useState("ALL");
  const [severityFilter, setSeverityFilter] = useState("ALL");
  const [originFilter, setOriginFilter] = useState("ALL");
  const [currentPage, setCurrentPage] = useState(1);

  // Modal
  const [selectedSosId, setSelectedSosId] = useState<string | null>(null);
  const mounted = useRef(false);
  const listRequest = useRef(0);

  const loadData = async (silent: boolean) => {
    const requestId = ++listRequest.current;
    if (!silent) {
      setLoading(true);
      setErrorMsg("");
    }
    try {
      const res = await api.sos.getAll({ limit: 1000 });
      const data = res?.data?.results || res?.data || [];
      if (mounted.current && requestId === listRequest.current) {
        setSosList(Array.isArray(data) ? data : []);
        setErrorMsg("");
        setLastUpdated(new Date().toLocaleTimeString("vi-VN"));
      }
    } catch (err) {
      if (mounted.current && requestId === listRequest.current) {
        setErrorMsg(apiErrorMessage(err));
      }
    } finally {
      if (mounted.current && requestId === listRequest.current) {
        setLoading(false);
      }
    }
  };

  const fetchData = () => loadData(false);

  useEffect(() => {
    mounted.current = true;
    const cached = api.sos.getAll.peek({ limit: 1000 });
    if (cached) setSosList(cached.results || []);
    fetchData();
    return () => {
      mounted.current = false;
    };
  }, []);

  useAutoRefresh(() => loadData(true));

  useSosRealtime(() => {
    void loadData(true);
  });

  const showAsSeen = (id: string) => {
    setSosList((items) => items.map((item) =>
      item.id === id ? { ...item, is_seen_by_admin: true } : item
    ));
  };

  // Filtered results
  const filteredSos = useMemo(() => {
    const normalizeText = (v: unknown) =>
      String(v || "")
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/g, "d");

    const query = searchTerm.trim().toLowerCase();
    const normQuery = normalizeText(query);
    const cleanIdQuery = query.replace(/^#/, "");

    const getSearchRank = (item: any): number => {
      if (!query) return 0;
      const nameList = [item.contact_name, item.user_full_name, item.citizen_name]
        .filter(Boolean)
        .map((n) => String(n).trim());
      const normNames = nameList.map(normalizeText);
      if (nameList.some((n) => n.toLowerCase() === query) || normNames.some((n) => n === normQuery)) {
        return 1; // Khớp chính xác tên
      }
      if (nameList.some((n) => n.toLowerCase().startsWith(query)) || normNames.some((n) => n.startsWith(normQuery))) {
        return 2; // Tên bắt đầu bằng từ khóa
      }
      if (nameList.some((n) => n.toLowerCase().includes(query)) || normNames.some((n) => n.includes(normQuery))) {
        return 3; // Tên chứa từ khóa
      }
      const phone = String(item.contact_phone || item.phone || "").toLowerCase();
      if (phone.includes(query)) return 4;
      const sosId = String(item.id || "").toLowerCase();
      if (cleanIdQuery && (sosId.startsWith(cleanIdQuery) || (cleanIdQuery.length >= 3 && sosId.includes(cleanIdQuery)))) {
        return 5;
      }
      const address = String(item.address || "");
      const note = getSosNote(item);
      if (
        address.toLowerCase().includes(query) ||
        normalizeText(address).includes(normQuery) ||
        note.toLowerCase().includes(query) ||
        normalizeText(note).includes(normQuery)
      ) {
        return 6;
      }
      return 0;
    };

    const list = sosList.filter((item) => {
      if (query && getSearchRank(item) === 0) {
        return false;
      }

      // Status
      if (statusFilter === "ACTIVE_RESCUE") {
        if (item.status !== "IN_PROGRESS" && item.status !== "ACKNOWLEDGED") return false;
      } else if (statusFilter !== "ALL" && item.status !== statusFilter) {
        return false;
      }

      // Verification
      if (verifyFilter !== "ALL") {
        const vStatus = item.verification_status || "UNVERIFIED";
        if (verifyFilter === "NEED_REVIEW") {
          const byHuman = item.verification_method === "ADMIN" || item.verification_method === "RESCUER";
          if (byHuman || !["UNVERIFIED", "CHECKING"].includes(vStatus) || ["RESOLVED", "CANCELLED"].includes(item.status)) {
            return false;
          }
        } else if (vStatus !== verifyFilter) {
          return false;
        }
      }

      // Emergency type
      if (emergencyFilter !== "ALL") {
        const eType = (item.emergency_type || item.type || "").toUpperCase();
        if (eType !== emergencyFilter) return false;
      }

      // Severity
      if (severityFilter === "CRITICAL") {
        if (!isCriticalSos(item)) return false;
      } else if (severityFilter !== "ALL") {
        const sev = (item.severity || "").toUpperCase();
        if (sev !== severityFilter) return false;
      }

      // Origin / Source (Account, Guest, Crowd, BLE Offline)
      if (originFilter !== "ALL") {
        if (originFilter === "BLE_OFFLINE") {
          if (item.location_source !== "BLE_OFFLINE") return false;
        } else {
          if (getSosOriginMeta(item).kind !== originFilter) return false;
        }
      }

      return true;
    });
    if (!query) return list;
    return [...list].sort((a, b) => getSearchRank(a) - getSearchRank(b));
  }, [sosList, searchTerm, statusFilter, verifyFilter, emergencyFilter, severityFilter, originFilter]);

  // Pagination
  const totalPages = Math.max(1, Math.ceil(filteredSos.length / ITEMS_PER_PAGE));
  const paginatedSos = useMemo(() => {
    const start = (currentPage - 1) * ITEMS_PER_PAGE;
    return filteredSos.slice(start, start + ITEMS_PER_PAGE);
  }, [filteredSos, currentPage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter, verifyFilter, emergencyFilter, severityFilter, originFilter]);

  // Quick KPI counts
  const kpis = useMemo(() => {
    const unverified = sosList.filter((s) => {
      const vStatus = s.verification_status || "UNVERIFIED";
      const byHuman = s.verification_method === "ADMIN" || s.verification_method === "RESCUER";
      return (
        !byHuman &&
        ["UNVERIFIED", "CHECKING"].includes(vStatus) &&
        !["RESOLVED", "CANCELLED"].includes(s.status)
      );
    }).length;
    const critical = sosList.filter(isCriticalSos).length;
    const inProgress = sosList.filter(
      (s) => s.status === "IN_PROGRESS" || s.status === "ACKNOWLEDGED"
    ).length;
    const resolved = sosList.filter((s) => s.status === "RESOLVED").length;

    return { total: sosList.length, unverified, critical, inProgress, resolved };
  }, [sosList]);

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Cập nhật danh sách */}
        <div className="flex justify-end">
          <div className="flex items-center gap-2">
            <button
              onClick={fetchData}
              disabled={loading}
              className="btn-secondary flex items-center gap-1.5"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              <span>Cập nhật</span>
            </button>
            {lastUpdated && (
              <span className="text-xs text-slate-400 hidden sm:inline">
                Cập nhật lúc: {lastUpdated}
              </span>
            )}
          </div>
        </div>

        {/* Notice */}
        <DataNotice loading={loading} error={errorMsg} onRetry={fetchData} hasData={sosList.length > 0} />

        {/* KPI Metrics */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <div
            onClick={() => {
              setSearchTerm("");
              setStatusFilter("ALL");
              setVerifyFilter("ALL");
              setEmergencyFilter("ALL");
              setSeverityFilter("ALL");
              setOriginFilter("ALL");
            }}
            className={`stat-card cursor-pointer hover:border-slate-300 transition-colors ${
              statusFilter === "ALL" && verifyFilter === "ALL" && severityFilter === "ALL"
                ? "ring-2 ring-slate-300"
                : ""
            }`}
          >
            <p className="text-xs font-semibold text-slate-500">Tổng số SOS</p>
            <p className="text-2xl font-bold text-slate-900 mt-1">{kpis.total}</p>
            <p className="text-xs text-slate-400 mt-1">Gồm cả đã hủy / tin giả</p>
          </div>

          <div
            onClick={() => {
              setStatusFilter("ALL");
              setSeverityFilter("ALL");
              setVerifyFilter(verifyFilter === "NEED_REVIEW" ? "ALL" : "NEED_REVIEW");
            }}
            className={`stat-card cursor-pointer hover:border-slate-300 transition-colors ${
              verifyFilter === "NEED_REVIEW" ? "ring-2 ring-slate-400" : ""
            }`}
          >
            <p className="text-xs font-semibold text-slate-500">Cần xác minh</p>
            <p className={`text-2xl font-bold mt-1 ${kpis.unverified > 0 ? "text-amber-800" : "text-slate-900"}`}>{kpis.unverified}</p>
            <p className="text-xs text-slate-400 mt-1">Cần gọi điện kiểm chứng</p>
          </div>

          <div
            onClick={() => {
              setStatusFilter("ALL");
              setVerifyFilter("ALL");
              setSeverityFilter(severityFilter === "CRITICAL" ? "ALL" : "CRITICAL");
            }}
            className={`stat-card cursor-pointer hover:border-slate-300 transition-colors ${
              severityFilter === "CRITICAL" ? "ring-2 ring-slate-400" : ""
            }`}
          >
            <p className="text-xs font-semibold text-slate-500">Khẩn cấp</p>
            <p className={`text-2xl font-bold mt-1 ${kpis.critical > 0 ? "text-red-800" : "text-slate-900"}`}>{kpis.critical}</p>
            <p className="text-xs text-slate-400 mt-1">Ưu tiên cứu nạn (≥ 3 người)</p>
          </div>

          <div
            onClick={() => {
              setVerifyFilter("ALL");
              setSeverityFilter("ALL");
              setStatusFilter(statusFilter === "ACTIVE_RESCUE" ? "ALL" : "ACTIVE_RESCUE");
            }}
            className={`stat-card cursor-pointer hover:border-slate-300 transition-colors ${
              statusFilter === "ACTIVE_RESCUE" ? "ring-2 ring-slate-400" : ""
            }`}
          >
            <p className="text-xs font-semibold text-slate-500">Đang cứu nạn</p>
            <p className="text-2xl font-bold text-slate-900 mt-1">{kpis.inProgress}</p>
            <p className="text-xs text-slate-400 mt-1">Đội đang xử lý</p>
          </div>

          <div
            onClick={() => {
              setVerifyFilter("ALL");
              setSeverityFilter("ALL");
              setStatusFilter(statusFilter === "RESOLVED" ? "ALL" : "RESOLVED");
            }}
            className={`stat-card cursor-pointer hover:border-slate-300 transition-colors ${
              statusFilter === "RESOLVED" ? "ring-2 ring-slate-400" : ""
            }`}
          >
            <p className="text-xs font-semibold text-slate-500">Đã an toàn</p>
            <p className="text-2xl font-bold text-slate-900 mt-1">{kpis.resolved}</p>
            <p className="text-xs text-slate-400 mt-1">Đã hoàn thành</p>
          </div>
        </div>

        {/* Filter Controls Bar */}
        <div className="card p-4 space-y-3">
          <div className="flex flex-col md:flex-row gap-3">
            {/* Search */}
            <div className="relative flex-1">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm theo mã SOS, tên người dân, SĐT, địa chỉ, ghi chú..."
                className="input-field w-full pl-10 text-sm"
              />
              {searchTerm && (
                <button
                  onClick={() => setSearchTerm("")}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-slate-400 hover:text-slate-600"
                >
                  Xóa
                </button>
              )}
            </div>

            {/* Status Filter */}
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="input-field text-sm md:w-44"
            >
              <option value="ALL">Mọi trạng thái cứu hộ</option>
              <option value="PENDING">Chờ xử lý</option>
              <option value="ACTIVE_RESCUE">Đang xử lý</option>
              <option value="RESOLVED">Đã giải quyết</option>
              <option value="CANCELLED">Đã hủy</option>
            </select>

            {/* Verification Filter */}
            <select
              value={verifyFilter}
              onChange={(e) => setVerifyFilter(e.target.value)}
              className="input-field text-sm md:w-44"
            >
              <option value="ALL">Mọi trạng thái xác minh</option>
              <option value="NEED_REVIEW">Cần admin xem</option>
              <option value="UNVERIFIED">{SOS_VERIFICATION.UNVERIFIED.label}</option>
              <option value="CHECKING">{SOS_VERIFICATION.CHECKING.label}</option>
              <option value="VERIFIED">{SOS_VERIFICATION.VERIFIED.label}</option>
              <option value="INCORRECT">{SOS_VERIFICATION.INCORRECT.label}</option>
            </select>

            {/* Severity Filter */}
            <select
              value={emergencyFilter}
              onChange={(e) => setEmergencyFilter(e.target.value)}
              className="input-field text-sm md:w-40"
            >
              <option value="ALL">Mọi loại khẩn cấp</option>
              <option value="RESCUE">Cứu hộ / Sơ tán</option>
              <option value="MEDICAL">Y tế / Cấp cứu</option>
              <option value="FOOD">Lương thực / Tiếp tế</option>
              <option value="OTHER">Khác</option>
            </select>

            {/* Origin Filter */}
            <select
              value={originFilter}
              onChange={(e) => setOriginFilter(e.target.value)}
              className="input-field text-sm md:w-44"
            >
              <option value="ALL">Mọi nguồn SOS</option>
              <option value="ACCOUNT">Có tài khoản</option>
              <option value="GUEST">Khách, chưa đăng nhập</option>
              <option value="CROWD">Cộng đồng</option>
              <option value="BLE_OFFLINE">Phao Bluetooth</option>
            </select>
          </div>

          {/* Quick Active Filter Badges */}
          <div className="flex items-center justify-between text-xs text-slate-500 pt-1">
            <span>
              Tìm thấy <strong className="text-slate-900">{filteredSos.length}</strong> yêu cầu phù hợp
            </span>
            {(searchTerm || statusFilter !== "ALL" || verifyFilter !== "ALL" || emergencyFilter !== "ALL" || severityFilter !== "ALL" || originFilter !== "ALL") && (
              <button
                onClick={() => {
                  setSearchTerm("");
                  setStatusFilter("ALL");
                  setVerifyFilter("ALL");
                  setEmergencyFilter("ALL");
                  setSeverityFilter("ALL");
                  setOriginFilter("ALL");
                }}
                className="text-brand hover:underline font-medium"
              >
                Đặt lại bộ lọc
              </button>
            )}
          </div>
        </div>

        {/* SOS Cards Grid */}
        {filteredSos.length === 0 && !loading ? (
          <div className="card p-12 text-center">
            <AlertTriangle className="w-10 h-10 text-slate-300 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-slate-800">Không tìm thấy yêu cầu SOS nào</h3>
            <p className="text-sm text-slate-500 mt-1 max-w-sm mx-auto">
              Không có dữ liệu phù hợp với điều kiện tìm kiếm hoặc bộ lọc hiện tại.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {paginatedSos.map((item) => {
              const vConfig = getSosVerification(item.verification_status);
              const sStatus = SOS_STATUS[item.status] || SOS_STATUS.PENDING;
              const typeKey = item.emergency_type?.toUpperCase();
              const eType = EMERGENCY_TYPE[typeKey] || LEGACY_EMERGENCY_TYPE[typeKey] || {
                label: getEmergencyTypeLabel(item.emergency_type),
              };
              return (
                <div
                  key={item.id}
                  onClick={() => setSelectedSosId(item.id)}
                  className={`card p-5 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between group ${
                    item.is_seen_by_admin === false ? "!border-slate-500" : "hover:border-slate-300"
                  }`}
                >
                  <div className="space-y-3">
                    {/* Tối đa 3 nhãn màu trên thẻ: khẩn cấp, xác minh và trạng thái (cuối thẻ) */}
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <BleBadge sos={item} />
                        {isCriticalSos(item) && (
                          <span className={`badge border ${SEVERITY.CRITICAL.badge}`}>Khẩn cấp</span>
                        )}
                        <span className={`badge border ${vConfig.badge}`}>
                          {vConfig.label}{item.verification_method === "AUTO" ? " (tự động)" : ""}
                        </span>
                        {item.is_seen_by_admin === false && (
                          <span className="text-xs font-semibold text-slate-700">Chưa xem</span>
                        )}
                      </div>
                      <span className="text-xs text-slate-400 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {item.sent_at
                          ? new Date(item.sent_at).toLocaleString("vi-VN", {
                            hour: "2-digit",
                            minute: "2-digit",
                            day: "2-digit",
                            month: "2-digit",
                          })
                          : "—"}
                      </span>
                    </div>

                    {/* Contact Person & Status */}
                    <div>
                      <div className="flex items-center justify-between">
                        <h3 className="text-base font-bold text-slate-900 group-hover:text-accent transition-colors truncate">
                          {item.contact_name || item.user_full_name || item.citizen_name || "Người dân ẩn danh"}
                        </h3>
                      </div>

                      {/* Phone */}
                      <div className="flex items-center gap-2 mt-1">
                        <span className="text-xs font-semibold text-slate-700 flex items-center gap-1">
                          <Phone className="w-3 h-3 text-slate-400" />
                          {item.contact_phone || item.phone || "Chưa có SĐT"}
                        </span>
                        {item.people_count && (
                          <span className="text-xs text-slate-500">
                            · <strong>{item.people_count}</strong> người
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-slate-500">
                      {[eType.label, getSosOriginMeta(item).label, `#${String(item.id || "").slice(0, 8).toUpperCase()}`].filter(Boolean).join(" · ")}
                    </p>

                    {/* Address */}
                    <div className="text-xs text-slate-600 flex items-start gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                      <span className="line-clamp-2 leading-relaxed">{item.address || "Chưa rõ địa chỉ cụ thể"}</span>
                    </div>

                    {/* Note */}
                    {getSosNote(item) && (
                      <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-100 text-xs text-slate-700 line-clamp-3 whitespace-pre-line leading-relaxed">
                        {getSosNote(item)}
                      </div>
                    )}

                    {/* Fake SOS Warning (chỉ hiển thị cho Admin & Cứu hộ khi Citizen >= 3 lần tin giả) */}
                    {item.fake_sos_warning && (
                      <div className="p-2.5 rounded-lg bg-red-50 border border-red-300 text-xs text-red-800 font-semibold flex items-start gap-2">
                        <ShieldAlert className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                        <span>{item.fake_sos_warning}</span>
                      </div>
                    )}
                  </div>

                  {/* Card Footer */}
                  <div className="pt-3 mt-4 border-t border-slate-100 flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5">
                      <span className={`w-2 h-2 rounded-full ${sStatus.dot}`} />
                      <span className={`font-semibold ${sStatus.text}`}>{sStatus.label}</span>
                    </div>
                    <span className="text-accent font-semibold flex items-center gap-1 group-hover:translate-x-0.5 transition-transform">
                      Xem chi tiết
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Pagination Controls */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between card p-3">
            <span className="text-xs text-slate-500">
              Trang <strong className="text-slate-800">{currentPage}</strong> / {totalPages} (Tổng{" "}
              {filteredSos.length} bản ghi)
            </span>
            <div className="flex items-center gap-1">
              <button
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => p - 1)}
                className="btn-secondary px-2.5 py-1.5 text-xs disabled:opacity-40"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => p + 1)}
                className="btn-secondary px-2.5 py-1.5 text-xs disabled:opacity-40"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Detail & Verification Modal */}
        <SOSDetailModal
          sosId={selectedSosId}
          isOpen={Boolean(selectedSosId)}
          onClose={() => setSelectedSosId(null)}
          onUpdated={fetchData}
          onViewed={showAsSeen}
        />
      </div>
    </AdminLayout>
  );
}
