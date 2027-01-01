import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, Bell, CheckCheck, ChevronDown, MapPin, Search } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api } from "../services/api";
import {
  NOTIFICATIONS_READ_EVENT,
  NOTIFICATIONS_CHANGED_EVENT,
  type AdminNotification,
} from "../services/adminNotifications";
import DataNotice from "./DataNotice";

const FILTERS = [
  { value: "all", label: "Tất cả" },
  { value: "unread", label: "Chưa đọc" },
] as const;

const PAGE_SIZE = 10;
const relativeTime = new Intl.RelativeTimeFormat("vi", { numeric: "auto" });
const dateTime = new Intl.DateTimeFormat("vi-VN", { dateStyle: "short", timeStyle: "short" });

function timestampOf(value: string) {
  return Date.parse(value) || 0;
}

function timeLabel(timestamp: string) {
  const value = timestampOf(timestamp);
  if (!value) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - value) / 60_000));
  if (minutes === 0) return "Vừa xong";
  if (minutes < 60) return relativeTime.format(-minutes, "minute");
  if (minutes < 1440) return relativeTime.format(-Math.floor(minutes / 60), "hour");
  if (minutes < 2880) return relativeTime.format(-1, "day");
  return dateTime.format(value);
}

export default function NotificationFeed({ compact = false }: { compact?: boolean }) {
  const navigate = useNavigate();
  const [rows, setRows] = useState<AdminNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [writeError, setWriteError] = useState("");
  const [saving, setSaving] = useState(false);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["value"]>("all");
  const [query, setQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [expanded, setExpanded] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const savingRef = useRef(false);
  const confirmedRead = useRef(new Set<string>());

  const refresh = useCallback(async (showLoading = false) => {
    if (savingRef.current) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    if (showLoading) setLoading(true);

    try {
      const { data } = await api.notifications.getAll(controller.signal);
      if (controller.signal.aborted) return;
      setRows(data.results.map((item) =>
        confirmedRead.current.has(item.id) ? { ...item, is_read: true } : item
      ));
      setLoadError("");
    } catch {
      if (!controller.signal.aborted) setLoadError("Không tải được thông báo.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh(true);
    const refreshVisible = () => {
      if (!document.hidden) void refresh();
    };
    const timer = window.setInterval(refreshVisible, 60_000);
    window.addEventListener("focus", refreshVisible);
    window.addEventListener(NOTIFICATIONS_READ_EVENT, refreshVisible);
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, refreshVisible);
    return () => {
      request.current?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshVisible);
      window.removeEventListener(NOTIFICATIONS_READ_EVENT, refreshVisible);
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refreshVisible);
    };
  }, [refresh]);

  const unread = rows.filter((row) => !row.is_read);
  const search = query.trim().toLocaleLowerCase("vi");
  const visible = rows.filter((row) => {
    const matchesFilter = filter === "all" || !row.is_read;
    return matchesFilter && (!search || `${row.title} ${row.message}`.toLocaleLowerCase("vi").includes(search));
  });
  const totalPages = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginated = visible.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const markRead = async (items: AdminNotification[]) => {
    if (savingRef.current || !items.length) return;
    savingRef.current = true;
    setSaving(true);
    setWriteError("");
    let failed = 0;
    const batchSize = 8;
    try {
      for (let start = 0; start < items.length; start += batchSize) {
        await Promise.all(items.slice(start, start + batchSize).map(async (item) => {
          try {
            await api.notifications.markRead(item.id);
            confirmedRead.current.add(item.id);
          } catch {
            failed += 1;
          }
        }));
      }
      setRows((previous) => previous.map((item) =>
        confirmedRead.current.has(item.id) ? { ...item, is_read: true } : item
      ));
      if (failed < items.length) window.dispatchEvent(new Event(NOTIFICATIONS_READ_EVENT));
      if (failed) setWriteError(`Không thể đánh dấu đã đọc ${failed} thông báo. Bạn có thể thử lại.`);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <section className={`space-y-5 ${compact ? "p-4 sm:p-5" : ""}`} aria-label="Danh sách thông báo">
      {(!compact || unread.length > 0) && (
        <div className="min-w-0 max-w-lg">
          <div className="flex flex-wrap items-center gap-2.5">
            {!compact && <h2 className="text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">Thông báo</h2>}
            {unread.length > 0 && (
              <span className="rounded-full bg-red-100 px-2.5 py-1 text-xs font-semibold text-red-800">
                {unread.length} chưa đọc
              </span>
            )}
          </div>
          {!compact && <p className="mt-1.5 text-sm text-slate-600">Theo dõi báo cáo đường sá và cập nhật khu vực cứu hộ.</p>}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 sm:gap-3">
        <div className="flex shrink-0 gap-1.5 sm:gap-2" aria-label="Lọc thông báo">
          {FILTERS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => { setFilter(value); setCurrentPage(1); }}
              className={`whitespace-nowrap rounded-full border px-2.5 py-1.5 sm:px-3 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-800 ${filter === value
                ? "border-slate-950 bg-slate-950 text-white"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => void markRead(unread)}
          disabled={saving || loading || unread.length === 0}
          className="inline-flex min-w-0 items-center justify-center gap-1.5 rounded-lg bg-slate-950 px-2 py-2 sm:px-3 text-xs font-semibold text-white hover:bg-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-800 disabled:opacity-50"
        >
          <CheckCheck size={15} className="shrink-0" aria-hidden="true" />
          <span className="leading-tight">{saving ? "Đang đánh dấu…" : "Đánh dấu tất cả đã đọc"}</span>
        </button>
      </div>

      <DataNotice loading={loading} error={loadError} onRetry={() => void refresh(true)} hasData={rows.length > 0} />
      {writeError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-xs text-red-800">{writeError}</p>}

      {!loading && visible.length === 0 && (!loadError || rows.length > 0) && (
        <div className="grid min-h-48 place-items-center rounded-xl border border-slate-200 bg-white px-5 py-8 text-center">
          <div className="space-y-2">
            <Bell size={36} strokeWidth={1.5} className="mx-auto text-slate-400" aria-hidden="true" />
            <p className="text-sm font-semibold text-slate-800">
              {rows.length === 0 ? "Chưa có thông báo" : filter === "unread" && !search ? "Bạn đã đọc hết thông báo" : "Không tìm thấy thông báo phù hợp"}
            </p>
          </div>
        </div>
      )}

      <ul className="space-y-2">
        {paginated.map((item) => {
          const isUnread = !item.is_read;
          const isExpanded = expanded === item.id;
          const target = item.mission_id
            ? (item.zone_id ? `/details-rescue-zone/${encodeURIComponent(item.zone_id)}` : "/follow-the-rescue-team")
            : item.zone_id
              ? `/details-rescue-zone/${encodeURIComponent(item.zone_id)}`
              : item.report_id
                ? `/map?fieldReport=${encodeURIComponent(item.report_id)}`
                : null;
          const badgeLabel = item.mission_id ? "Chi viện" : item.zone_id ? "Khu vực" : "Đường sá";
          const badgeStyle = item.mission_id
            ? "bg-red-100 text-red-800"
            : "bg-emerald-100 text-emerald-900";
          const iconStyle = item.mission_id
            ? "bg-red-100 text-red-700"
            : "bg-emerald-100 text-emerald-800";
          return (
            <li key={item.id}>
              <article className={`overflow-hidden rounded-[10px] border ${isUnread ? "border-slate-200 bg-slate-50/90" : "border-slate-200 bg-white"}`}>
                <button
                  type="button"
                  aria-expanded={target ? undefined : isExpanded}
                  onClick={() => {
                    if (isUnread) void markRead([item]);
                    if (target) {
                      navigate(target);
                    } else {
                      setExpanded(isExpanded ? null : item.id);
                    }
                  }}
                  className="flex w-full items-start gap-2.5 px-3 py-3 text-left focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-slate-800 sm:items-center sm:gap-3 sm:px-4"
                >
                  <span aria-hidden="true" className={`mt-3 h-1.5 w-1.5 shrink-0 rounded-full sm:mt-0 ${isUnread ? "bg-slate-800" : "bg-transparent"}`} />
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${iconStyle}`}>
                    <MapPin size={17} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={`block text-sm leading-snug text-slate-950 ${isUnread ? "font-bold" : "font-semibold"}`}>{item.title}</span>
                    {!isExpanded && item.message && <span className="mt-1 line-clamp-1 text-xs text-slate-600">{item.message}</span>}
                    {isUnread && <span className="sr-only">Chưa đọc</span>}
                  </span>
                  <span className="shrink-0 space-y-1.5 text-right">
                    <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${badgeStyle}`}>{badgeLabel}</span>
                    <time dateTime={item.created_at} title={item.created_at} className="block text-xs text-slate-600">{timeLabel(item.created_at)}</time>
                  </span>
                  {target ? (
                    <ArrowUpRight size={13} aria-hidden="true" className="mt-2 hidden shrink-0 text-slate-500 sm:mt-0 sm:block" />
                  ) : (
                    <ChevronDown size={13} aria-hidden="true" className={`mt-2 hidden shrink-0 text-slate-500 transition-transform sm:mt-0 sm:block ${isExpanded ? "rotate-180" : ""}`} />
                  )}
                </button>
                {isExpanded && item.message && (
                  <p className="whitespace-pre-wrap border-t border-slate-200/80 px-4 py-3 text-sm text-slate-700 sm:pl-16">
                    {item.message}
                  </p>
                )}
              </article>
            </li>
          );
        })}
      </ul>

      {!loading && visible.length > 0 && (
        <div className="flex flex-col items-center justify-between gap-3 border-t border-slate-200 pt-3.5 text-xs text-slate-500 sm:flex-row">
          <span>
            Hiển thị{" "}
            <b className="text-slate-800">
              {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, visible.length)}
            </b>{" "}
            / <b className="text-slate-800">{visible.length}</b> thông báo
          </span>

          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Trước
              </button>
              {Array.from({ length: totalPages }, (_, idx) => idx + 1)
                .filter((page) => page === 1 || page === totalPages || Math.abs(page - safePage) <= 1)
                .reduce<(number | "...")[]>((acc, page, idx, arr) => {
                  if (idx > 0 && page - arr[idx - 1] > 1) acc.push("...");
                  acc.push(page);
                  return acc;
                }, [])
                .map((entry, idx) =>
                  entry === "..." ? (
                    <span key={`dots-${idx}`} className="px-1.5 text-slate-400">
                      ...
                    </span>
                  ) : (
                    <button
                      key={entry}
                      type="button"
                      onClick={() => setCurrentPage(entry)}
                      className={`h-[30px] min-w-[30px] cursor-pointer rounded-lg px-2 font-semibold transition-colors ${
                        entry === safePage
                          ? "bg-slate-900 text-white"
                          : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {entry}
                    </button>
                  )
                )}
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Sau
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
