import { useState, useEffect, useRef } from "react";
import { useNavigate } from 'react-router-dom';
import AdminLayout from "../../components/AdminLayout";
import { useRefreshUnread } from "../../components/unreadContext";
import ActionMenu, { ActionMenuItem } from "../../components/ActionMenu";
import SOSModelPlayground from "../../components/SOSModelPlayground";
import SOSArticleReview, { reviewDefaults } from "../../components/SOSArticleReview";
import { api } from "../../services/api";
import { confirmDialog, toast } from "../../utils/feedback";
import { SEVERITY } from "../../constants/symbols";
import CrawlSourcesDialog from "../../components/CrawlSourcesDialog";
import ManualPostDialog from "../../components/ManualPostDialog";
import RejectArticleDialog from "../../components/RejectArticleDialog";
import DataNotice from "../../components/DataNotice";
import { apiErrorMessage } from "../../utils/apiError";
import {
  Bot,
  RefreshCw,
  CheckCircle,
  XCircle,
  Search,
  AlertTriangle,
  ExternalLink,
  Eye,
  ChevronDown,
  ChevronUp,
  MapPin,
  Phone,
  Users,
  Newspaper,
  X,
  Trash2,
} from "lucide-react";
import { FaFacebook, FaFlask } from "react-icons/fa";

const PAGE_SIZE = 20;

const timeText = (value: string) => new Date(value).toLocaleString('vi-VN', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});

const DAY_MS = 24 * 60 * 60 * 1000;

/** Giờ đăng ở nguồn. Bài đăng từ 2 ngày trước được tô nổi để không duyệt nhầm tin cũ. */
function PostedTime({ value }: { value?: string | null }) {
  if (!value) return <p className="text-xs text-slate-500">Không rõ giờ đăng</p>;
  const posted = new Date(value);
  const days = Math.floor((Date.now() - posted.getTime()) / DAY_MS);
  // Facebook chỉ ghi ngày: máy chủ lưu 23:59:59 giờ Việt Nam, tức 16:59:59 UTC.
  const text = posted.toISOString().slice(11, 19) === '16:59:59'
    ? posted.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' }) : timeText(value);
  return (
    <p className={`text-xs ${days >= 2 ? 'font-semibold text-amber-700' : 'text-slate-700'}`}>
      Đăng: {text}{days >= 2 && ` (${days} ngày trước)`}
    </p>
  );
}

function CrawlStatus({ job, error }: { job: any; error: boolean }) {
  if (error) return <p className="text-sm text-amber-700">Không lấy được trạng thái quét từ máy chủ.</p>;
  if (!job) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-slate-600" aria-live="polite">
      {job.running ? (
        <span className="font-semibold text-blue-700">Đang quét, bắt đầu lúc {timeText(job.last_started_at)}</span>
      ) : job.last_finished_at ? (
        <span>
          Lần quét cuối: <b>{timeText(job.last_finished_at)}</b>{' '}
          <span className={job.last_ok ? '' : 'font-semibold text-red-700'}>
            {job.last_ok ? '' : 'Thất bại. '}{job.last_message}
          </span>
        </span>
      ) : (
        <span>Chưa có lần quét nào được ghi nhận.</span>
      )}
      {!job.running && job.interval_minutes > 0 && (job.overdue ? (
        <span className="font-semibold text-red-700">
          Đã quá giờ quét ({timeText(job.next_run_at)}) mà máy chủ chưa chạy. Hãy khởi động lại máy chủ.
        </span>
      ) : (
        <span>Lần tới: <b>{timeText(job.next_run_at)}</b></span>
      ))}
    </div>
  );
}

export default function AICrawler() {
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Phân tách 2 luồng riêng biệt: Báo chí ('NEWS') hoặc Facebook SOS ('FACEBOOK')
  const [sourceTab, setSourceTab] = useState<'NEWS' | 'FACEBOOK'>('NEWS');

  const [articles, setArticles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const articleRequest = useRef(0);
  const [isCrawling, setIsCrawling] = useState(false);
  const [isFbCrawling, setIsFbCrawling] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [filterStatus, setFilterStatus] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [schedule, setSchedule] = useState<any>(null);
  const [scheduleError, setScheduleError] = useState(false);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [fbLookbackHours, setFbLookbackHours] = useState<number>(6);

  // Thống kê tổng hợp KPI theo từng luồng
  const [summary, setSummary] = useState<{
    total: number;
    pending: number;
    approved: number;
    created: number;
    rejected: number;
  }>({
    total: 0,
    pending: 0,
    approved: 0,
    created: 0,
    rejected: 0,
  });

  // Số chờ duyệt ở trang này đổi thì menu đếm lại ngay.
  const refreshUnread = useRefreshUnread();
  useEffect(() => refreshUnread("article"), [refreshUnread, summary.pending]);

  // PhoBERT Test Panel (Collapsible - màu sắc tối giản)
  const [showPhoBertTest, setShowPhoBertTest] = useState(false);
  const [reviewForm, setReviewForm] = useState<any>(reviewDefaults({}));
  const [analyzingArticle, setAnalyzingArticle] = useState(false);

  // Modal xem chi tiết bài viết
  const [selectedArticle, setSelectedArticle] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<any>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);

  // Số trang gắn với bộ lọc, nên đổi tab/trạng thái/từ khóa là tự về trang đầu.
  const [total, setTotal] = useState(0);
  const [newsSource, setNewsSource] = useState('');
  const [sourceOptions, setSourceOptions] = useState<{ code: string; name: string; total: number; pending: number }[]>([]);
  const [pageState, setPageState] = useState({ key: '', page: 0 });
  const pageKey = `${sourceTab}|${newsSource}|${filterStatus}|${searchQuery}`;
  const page = pageState.key === pageKey ? pageState.page : 0;
  const goToPage = (next: number) => setPageState({ key: pageKey, page: next });

  const articleQuery = () => ({
    status: filterStatus || undefined,
    platform: (sourceTab === 'NEWS' && newsSource) || sourceTab, // 'NEWS', 'FACEBOOK' hoặc mã một báo
    q: searchQuery.trim() || undefined,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
  });
  // Lượt quét có thể kéo dài; khi xong phải tải theo tab/bộ lọc/trang đang xem, không phải lúc bấm quét.
  const latestQuery = useRef(articleQuery);
  latestQuery.current = articleQuery;

  const fetchArticles = async () => {
    const request = ++articleRequest.current;
    setLoading(true);
    try {
      const res = await api.ai.getCrawledArticles(latestQuery.current());
      if (request !== articleRequest.current) return;
      setArticles(res.data.results || []);
      setTotal(res.data.total || 0);
      if (res.data.sources?.length) setSourceOptions(res.data.sources);
      setLoadError('');
      if (res.data.summary) {
        setSummary(res.data.summary);
      }
    } catch (err) {
      console.error("Lỗi lấy dữ liệu bài viết:", err);
      if (request === articleRequest.current) setLoadError(apiErrorMessage(err));
    } finally {
      if (request === articleRequest.current) setLoading(false);
    }
  };

  // Debounced fetch khi thay đổi luồng nguồn, bộ lọc trạng thái hoặc từ khóa tìm kiếm
  useEffect(() => {
    const cached = api.ai.getCrawledArticles.peek(articleQuery());
    if (cached) {
      setArticles(cached.results || []);
      setTotal(cached.total || 0);
      if (cached.summary) setSummary(cached.summary);
    }
    const timer = setTimeout(() => {
      fetchArticles();
    }, searchQuery ? 250 : 0);
    return () => { clearTimeout(timer); ++articleRequest.current; };
  }, [sourceTab, newsSource, filterStatus, searchQuery, page]);

  // Duyệt/xóa hết bài ở trang cuối thì lùi về trang còn bài.
  useEffect(() => {
    if (!loading && page > 0 && page * PAGE_SIZE >= total) goToPage(Math.max(0, Math.ceil(total / PAGE_SIZE) - 1));
  }, [loading, page, total]);

  // Lịch quét chạy trên máy chủ; trang này chỉ hiển thị trạng thái và đổi lịch.
  const lastFinished = useRef<{ news?: string; facebook?: string } | null>(null);
  const applySchedule = (data: any) => {
    setSchedule(data);
    setScheduleError(false);
    const finished = { news: data.news.last_finished_at, facebook: data.facebook.last_finished_at };
    const before = lastFinished.current;
    lastFinished.current = finished;
    // Có lượt quét vừa xong (tự động hoặc do người khác bấm) thì tải lại danh sách.
    if (before && (before.news !== finished.news || before.facebook !== finished.facebook)) fetchArticles();
  };
  const loadSchedule = async () => {
    try {
      applySchedule((await api.ai.getCrawlSchedule()).data);
    } catch (err) {
      console.error("Lỗi lấy lịch quét:", err);
      setScheduleError(true);
    }
  };
  useEffect(() => {
    loadSchedule();
    const id = setInterval(() => { if (!document.hidden) loadSchedule(); }, 15000);
    return () => clearInterval(id);
  }, []);

  const handleChangeInterval = async (minutes: number) => {
    setSavingSchedule(true);
    try {
      applySchedule((await api.ai.setCrawlInterval(minutes)).data);
      toast.success(minutes ? `Đã bật tự động quét báo chí, ${minutes} phút một lần.` : 'Đã tắt tự động quét báo chí.');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || 'Không lưu được lịch quét.');
    } finally { setSavingSchedule(false); }
  };

  const newsRunning = isCrawling || !!schedule?.news.running;
  const fbRunning = isFbCrawling || !!schedule?.facebook.running;

  const showScanWarnings = (stats: any) => {
    if (stats?.warnings?.length) toast.info(`Lưu ý khi quét:\n${stats.warnings.join('\n')}`);
  };

  const handleRunCrawler = async () => {
    setIsCrawling(true);
    try {
      const res = await api.ai.runCrawl();
      toast.success(`Đã quét xong báo chí!\n${res.data.message || 'Thành công'}`);
      showScanWarnings(res.data.stats);
      fetchArticles();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || "Lỗi khi quét báo chí");
      console.error(err);
    } finally {
      setIsCrawling(false);
      loadSchedule();
    }
  };

  const handleFbCrawl = async () => {
    setIsFbCrawling(true);
    try {
      const res = await api.ai.runFacebookCrawl({ lookback_hours: fbLookbackHours });
      const s = res.data.stats;
      toast.success(`Đã quét xong Facebook SOS (${fbLookbackHours} giờ qua): ${s.crawled} bài, ${s.saved} bài mới, ${s.duplicates} bài trùng, bỏ qua ${s.skipped_old || 0} bài cũ hơn.${s.unknown_time ? ` Có ${s.unknown_time} bài không rõ giờ đăng, hãy kiểm tra trước khi duyệt.` : ''}`);
      showScanWarnings(s);
      fetchArticles();
    } catch (err: any) {
      const msg = err?.response?.data?.error || "Lỗi khi quét Facebook";
      toast.error(msg);
    } finally {
      setIsFbCrawling(false);
      loadSchedule();
    }
  };

  const handleDeleteArticle = async (id: string, title?: string) => {
    const confirmText = title
      ? `Bạn có chắc chắn muốn xóa bài viết:\n"${title}"?`
      : "Bạn có chắc chắn muốn xóa bài viết này không?";

    if (!(await confirmDialog({ title: "Xóa bài viết", message: confirmText, confirmLabel: "Xóa bài", danger: true }))) return;

    setDeletingId(id);
    try {
      await api.ai.deleteCrawledArticle(id);
      if (selectedArticle && selectedArticle.id === id) {
        setSelectedArticle(null);
      }
      setArticles((prev) => prev.filter((item) => item.id !== id));
      fetchArticles();
    } catch (err: any) {
      toast.error(err?.response?.data?.error || "Lỗi khi xóa bài viết");
    } finally {
      setDeletingId(null);
    }
  };

  useEffect(() => { if (selectedArticle) setReviewForm(reviewDefaults(selectedArticle)); }, [selectedArticle]);

  const handleAnalyzeArticle = async () => {
    if (!selectedArticle || analyzingArticle) return;
    const id = selectedArticle.id;
    setAnalyzingArticle(true);
    try {
      await api.ai.analyzeCrawledArticle(id);
      const res = await api.ai.getCrawledArticle(id);
      setSelectedArticle((current: any) => current?.id === id ? res.data : current);
      fetchArticles();
    } catch (err: any) { toast.error(err.response?.data?.error || 'Không thể phân tích lại bài viết.'); }
    finally { setAnalyzingArticle(false); }
  };

  const handleOpenDetail = async (item: any) => {
    setSelectedArticle(item);
    setDetailLoading(true);
    try {
      const res = await api.ai.getCrawledArticle(item.id);
      setSelectedArticle((current: any) => current?.id === item.id ? res.data : current);
    } catch (err) {
      console.error("Lỗi lấy chi tiết bài viết:", err);
    } finally {
      setDetailLoading(false);
    }
  };

  const openReject = (item: any) => {
    if (reviewingId || analyzingArticle || detailLoading) return;
    setRejectTarget(item);
  };

  const submitReject = async (reason: string, not_a_request?: boolean) => {
    const id = rejectTarget.id;
    setReviewingId(id);
    try {
      await api.ai.reviewCrawledArticle(id, { action: 'reject', reason, not_a_request });
      setRejectTarget(null);
      setSelectedArticle((current: any) => current?.id === id ? null : current);
      toast.success('Đã từ chối bài viết.');
      fetchArticles();
    } finally { setReviewingId(null); }
  };

  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [bulkRejecting, setBulkRejecting] = useState(false);
  // Chỉ chọn được bài báo chờ duyệt đang hiện trên trang; đổi trang hay bộ lọc là tự bỏ các bài không còn thấy.
  const selectable = sourceTab === 'NEWS' ? articles.filter((item) => item.status === 'ANALYZED') : [];
  const checked = selectable.filter((item) => checkedIds.has(item.id));
  const toggleChecked = (id: string) => setCheckedIds((current) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  const submitBulkReject = async (reason: string) => {
    const { data } = await api.ai.bulkRejectArticles(checked.map((item) => item.id), reason);
    setBulkRejecting(false);
    setCheckedIds(new Set());
    toast.success(`Đã từ chối ${data.rejected} bài.${data.skipped ? ` Bỏ qua ${data.skipped} bài đã được xử lý trước đó.` : ''}`);
    fetchArticles();
  };

  const handleApprove = async (id: string) => {
    if (reviewingId || analyzingArticle || detailLoading) return;
    const item = selectedArticle?.id === id ? selectedArticle : articles.find((article) => article.id === id);
    if (item?.source_platform !== 'FACEBOOK' && !(await confirmDialog({
      title: 'Đưa bài này lên Bản tin?',
      message: 'Người dân sẽ thấy bài trong mục Tin tức trên app.',
      details: [
        { label: 'Tiêu đề', value: item?.raw_title },
        { label: 'Nguồn', value: item?.source_name || item?.source_platform },
        { label: 'Giờ đăng', value: <PostedTime value={item?.posted_at} /> },
      ],
      confirmLabel: 'Lên Bản tin',
    }))) return;
    const isFacebook = selectedArticle?.id === id && selectedArticle.source_platform === 'FACEBOOK';
    if (isFacebook && !reviewForm.is_request) {
      toast.info('Hãy xác nhận đây là yêu cầu đang cần hỗ trợ trong hồ sơ duyệt.'); return;
    }
    setReviewingId(id);
    try {
      const corrections = isFacebook ? {
        ...reviewForm,
        resources: reviewForm.resources.split(';').map((s: string) => s.trim()).filter(Boolean),
        vulnerable_groups: reviewForm.vulnerable_groups.split(';').map((s: string) => s.trim()).filter(Boolean),
      } : undefined;
      const res = await api.ai.reviewCrawledArticle(id, { action: 'approve', corrections });
      setSelectedArticle((current: any) => current?.id === id ? null : current);
      fetchArticles();
      toast.success(res.data.message || 'Đã duyệt bài viết.');
    } catch (err: any) { toast.error(err.response?.data?.error || 'Không duyệt được bài viết.'); }
    finally { setReviewingId(null); }
  };

  const handlePublication = async (item: any) => {
    if (reviewingId) return;
    if (item.is_published && !(await confirmDialog({
      title: 'Gỡ bài khỏi mục Tin tức trên app?',
      message: 'Cảnh báo liên quan vẫn giữ hiệu lực và được quản lý riêng tại Phát tin.',
      confirmLabel: 'Gỡ bài',
    }))) return;
    setReviewingId(item.id);
    try {
      await api.ai.setNewsPublication(item.id, item.is_published ? 'unpublish' : 'publish');
      if (selectedArticle?.id === item.id) {
        const detail = await api.ai.getCrawledArticle(item.id);
        setSelectedArticle(detail.data);
      }
      fetchArticles();
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Không cập nhật được trạng thái xuất bản.');
    } finally { setReviewingId(null); }
  };

  const isPublishedCardActive = filterStatus === "PUBLISHED" || (sourceTab === 'FACEBOOK' && filterStatus === "ALERT_CREATED");

  const newsActions = (item: any) => item.source_platform !== 'FACEBOOK' && ['APPROVED', 'ALERT_CREATED'].includes(item.status) ? (
    <div className="flex flex-wrap gap-2 justify-end">
      <button type="button" disabled={!!reviewingId} onClick={() => handlePublication(item)} className="px-2 py-1 border rounded-lg text-xs text-blue-700">
        {item.is_published ? 'Gỡ xuất bản' : 'Xuất bản lại'}
      </button>
      {item.linked_alert_id ? <button type="button" className="px-2 py-1 border rounded-lg text-xs text-red-700"
        onClick={() => navigate(`/notification-broadcast?alert=${item.linked_alert_id}`)}>Quản lý cảnh báo</button>
        : item.is_published && <button type="button" className="px-2 py-1 border rounded-lg text-xs text-red-700"
          onClick={() => navigate(`/notification-broadcast?article=${item.id}`)}>Tạo cảnh báo từ bài này</button>}
    </div>
  ) : null;

  return (
    <AdminLayout>
      <div className="space-y-6">
        <DataNotice loading={loading} error={loadError} onRetry={fetchArticles} hasData={articles.length > 0} />
        {/* PhoBERT Test Toggle */}
        <div className="flex justify-end">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowPhoBertTest(!showPhoBertTest)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${showPhoBertTest
                  ? "bg-slate-800 text-white border-slate-800"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                }`}
            >
              <FaFlask size={12} />
              <span>Thử nghiệm PhoBERT</span>
              {showPhoBertTest ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
          </div>
        </div>

        {showPhoBertTest && <SOSModelPlayground />}

        {/* 2 TAB TÁCH BIỆT: BÁO CHÍ THIÊN TAI vs FACEBOOK SOS (Bỏ hẳn "Tất cả") */}
        <div className="border-b border-slate-200">
          <div className="flex gap-4">
            <button
              type="button"
              onClick={() => {
                setSourceTab('NEWS');
                setFilterStatus('');
              }}
              className={`flex items-center gap-2 pb-3 px-1 border-b-2 font-semibold text-sm transition-all ${sourceTab === 'NEWS'
                  ? 'border-slate-900 text-slate-900'
                  : 'border-transparent text-slate-400 hover:text-slate-700'
                }`}
            >
              <Newspaper size={16} />
              <span>Báo chí Thiên tai</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setSourceTab('FACEBOOK');
                setFilterStatus('');
              }}
              className={`flex items-center gap-2 pb-3 px-1 border-b-2 font-semibold text-sm transition-all ${sourceTab === 'FACEBOOK'
                  ? 'border-blue-600 text-blue-700'
                  : 'border-transparent text-slate-400 hover:text-slate-700'
                }`}
            >
              <FaFacebook size={16} className={sourceTab === 'FACEBOOK' ? 'text-[#1877F2]' : 'text-slate-400'} />
              <span>Facebook SOS Khẩn cấp</span>
            </button>
          </div>
        </div>

        {/* Thanh công cụ hành động riêng biệt theo Tab đang chọn */}
        <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
          {sourceTab === 'NEWS' ? (
            /* Bộ điều khiển quét Báo chí */
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-semibold text-slate-500">Tự động quét định kỳ:</span>
              <select
                aria-label="Chu kỳ tự động quét báo chí"
                value={schedule?.news.interval_minutes ?? 0}
                disabled={!schedule || savingSchedule}
                onChange={(e) => handleChangeInterval(Number(e.target.value))}
                className="text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 outline-none"
              >
                <option value={0}>Tắt tự động</option>
                <option value={5}>5 phút / lần</option>
                <option value={15}>15 phút / lần</option>
                <option value={30}>30 phút / lần</option>
                <option value={60}>1 giờ / lần</option>
                <option value={180}>3 giờ / lần</option>
              </select>
              <button
                type="button"
                onClick={handleRunCrawler}
                disabled={newsRunning}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${newsRunning
                    ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                    : 'bg-slate-900 text-white hover:bg-slate-800'
                  }`}
              >
                <RefreshCw size={12} className={newsRunning ? "animate-spin" : ""} />
                {newsRunning ? "Đang quét báo chí..." : "Quét Báo chí ngay"}
              </button>
              <button type="button" onClick={() => setShowSources(true)} className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">
                Quản lý nguồn
              </button>
            </div>
          ) : (
            /* Bộ điều khiển quét Facebook SOS */
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs font-semibold text-slate-500">Phạm vi quét bài:</span>
              <select
                value={fbLookbackHours}
                onChange={(e) => setFbLookbackHours(Number(e.target.value))}
                disabled={fbRunning}
                className="text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5 outline-none"
              >
                <option value={1}>1 giờ qua</option>
                <option value={6}>6 giờ qua</option>
                <option value={12}>12 giờ qua</option>
                <option value={24}>24 giờ qua</option>
                <option value={48}>48 giờ qua</option>
              </select>
              <button
                type="button"
                onClick={handleFbCrawl}
                disabled={fbRunning}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${fbRunning
                    ? 'bg-blue-100 text-blue-400 border border-blue-200 cursor-not-allowed'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                  }`}
              >
                <FaFacebook size={12} className={fbRunning ? "animate-spin" : ""} />
                {fbRunning ? "Đang quét Facebook..." : "Quét Facebook SOS"}
              </button>
              <button type="button" onClick={() => setShowSources(true)} className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">
                Quản lý nguồn
              </button>
              <button type="button" onClick={() => setShowManual(true)} className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">
                Nhập bài thủ công
              </button>
            </div>
          )}

          {/* Ô tìm kiếm từ khóa */}
          <div className="relative w-full md:w-80">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-3.5 h-3.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={sourceTab === 'NEWS' ? "Tìm bài báo, địa phương, sự cố..." : "Tìm nội dung SOS, địa chỉ, SĐT..."}
              className="w-full pl-9 pr-8 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:bg-white focus:border-slate-400 outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>

        <CrawlStatus job={sourceTab === 'NEWS' ? schedule?.news : schedule?.facebook} error={scheduleError} />

        {/* 4 Thẻ KPI Tối giản (Click để lọc nhanh trạng thái) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {/* Thẻ 1: Tổng số */}
          <button
            type="button"
            onClick={() => setFilterStatus("")}
            className={`p-3.5 rounded-xl border text-left transition-all ${filterStatus === ""
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-800 border-slate-200 hover:border-slate-300"
              }`}
          >
            <div className="text-xs font-semibold opacity-60">
              {sourceTab === 'NEWS' ? "Tổng bài báo" : "Tổng bài SOS"}
            </div>
            <div className="text-xl font-bold mt-1">{summary.total || 0}</div>
            <div className="text-xs opacity-60 mt-0.5">Tất cả dữ liệu thu thập</div>
          </button>

          {/* Thẻ 2: Chờ duyệt */}
          <button
            type="button"
            onClick={() => setFilterStatus("ANALYZED")}
            className={`p-3.5 rounded-xl border text-left transition-all ${filterStatus === "ANALYZED"
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-800 border-slate-200 hover:border-slate-300"
              }`}
          >
            <div className={`text-xs font-semibold ${filterStatus === "ANALYZED" ? "text-white" : "text-slate-500"}`}>
              Chờ kiểm duyệt
            </div>
            <div className={`text-xl font-bold mt-1 ${filterStatus === "ANALYZED" ? "text-white" : summary.pending ? "text-amber-700" : "text-slate-900"}`}>{summary.pending || 0}</div>
            <div className={`text-xs mt-0.5 ${filterStatus === "ANALYZED" ? "text-white" : "text-slate-400"}`}>Cần thao tác phê duyệt</div>
          </button>

          {/* Thẻ 3: Đã lên Bản tin / Đã tạo SOS */}
          <button
            type="button"
            onClick={() => setFilterStatus(sourceTab === 'NEWS' ? "PUBLISHED" : "ALERT_CREATED")}
            className={`p-3.5 rounded-xl border text-left transition-all ${isPublishedCardActive
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-800 border-slate-200 hover:border-slate-300"
              }`}
          >
            <div className={`text-xs font-semibold ${isPublishedCardActive ? "text-white" : "text-slate-500"}`}>
              {sourceTab === 'NEWS' ? "Đã lên Bản tin" : "Đã tạo SOS Cứu hộ"}
            </div>
            <div className={`text-xl font-bold mt-1 ${isPublishedCardActive ? "text-white" : "text-slate-900"}`}>
              {sourceTab === 'NEWS' ? (summary.approved || 0) : (summary.created || 0)}
            </div>
            <div className={`text-xs mt-0.5 ${isPublishedCardActive ? "text-white" : "text-slate-400"}`}>
              {sourceTab === 'NEWS' ? "Hiển thị cho dân đọc" : "Chuyển cứu hộ xử lý"}
            </div>
          </button>

          {/* Thẻ 4: Đã từ chối */}
          <button
            type="button"
            onClick={() => setFilterStatus("REJECTED")}
            className={`p-3.5 rounded-xl border text-left transition-all ${filterStatus === "REJECTED"
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-800 border-slate-200 hover:border-slate-300"
              }`}
          >
            <div className={`text-xs font-semibold ${filterStatus === "REJECTED" ? "text-white" : "text-slate-500"}`}>
              Đã từ chối
            </div>
            <div className={`text-xl font-bold mt-1 ${filterStatus === "REJECTED" ? "text-white" : "text-slate-900"}`}>{summary.rejected || 0}</div>
            <div className={`text-xs mt-0.5 ${filterStatus === "REJECTED" ? "text-white" : "text-slate-400"}`}>Tin không phù hợp / Bỏ qua</div>
          </button>
        </div>

        {/* Trạng thái ít dùng, không có trong 4 thẻ trên */}
        <div className="flex flex-wrap items-center justify-end gap-3">
          {sourceTab === 'NEWS' && (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              Báo
              <select aria-label="Lọc theo báo" value={newsSource} onChange={(e) => setNewsSource(e.target.value)} className="input-field">
                <option value="">Tất cả các báo</option>
                {sourceOptions.map((option) => (
                  <option key={option.code} value={option.code}>{option.name} ({option.pending} chờ duyệt)</option>
                ))}
              </select>
            </label>
          )}
          {sourceTab === 'NEWS' && (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              Trạng thái khác
              <select
                value={["LINKED", "UNPUBLISHED"].includes(filterStatus) ? filterStatus : ""}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="input-field"
              >
                <option value="">Không chọn</option>
                <option value="LINKED">Đã phát cảnh báo ({summary.created || 0})</option>
                <option value="UNPUBLISHED">Đã gỡ xuất bản</option>
              </select>
            </label>
          )}
          <button type="button" onClick={fetchArticles} disabled={loading} className="btn-secondary text-sm">
            Tải lại
          </button>
        </div>

        {checked.length > 0 && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-300 bg-slate-100 px-4 py-3 text-sm" role="status">
            <span className="font-semibold">Đã chọn {checked.length} bài</span>
            <button type="button" className="btn-danger text-sm" onClick={() => setBulkRejecting(true)}>Từ chối các bài đã chọn</button>
            <button type="button" className="btn-secondary text-sm" onClick={() => setCheckedIds(new Set())}>Bỏ chọn</button>
          </div>
        )}

        {/* Bảng Dữ liệu Bài viết */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          {loading && articles.length === 0 ? (
            <div className="py-20 flex flex-col items-center justify-center gap-2">
              <div className="w-6 h-6 border-2 border-slate-300 border-t-slate-800 rounded-full animate-spin"></div>
              <p className="text-xs text-slate-400 font-medium">Đang tải dữ liệu...</p>
            </div>
          ) : articles.length === 0 ? (
            <div className="py-16 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-700">Không có bài viết nào phù hợp</p>
              <p className="text-xs text-slate-400">
                {sourceTab === 'NEWS'
                  ? "Bấm 'Quét Báo chí ngay' để cập nhật tin tức mới nhất từ các trang báo."
                  : "Bấm 'Quét Facebook SOS' để thu thập các tin cứu hộ mới nhất từ mạng xã hội."}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-500 font-semibold text-xs">
                    {sourceTab === 'NEWS' && (
                      <th className="py-3 pl-4 w-8">
                        <input
                          type="checkbox"
                          aria-label="Chọn mọi bài chờ duyệt trên trang này"
                          disabled={selectable.length === 0}
                          checked={selectable.length > 0 && checked.length === selectable.length}
                          onChange={(e) => setCheckedIds(new Set(e.target.checked ? selectable.map((item) => item.id) : []))}
                        />
                      </th>
                    )}
                    <th className="py-3 px-4 w-40">Nguồn & Thời gian</th>
                    <th className="py-3 px-4">Nội dung / Tiêu đề</th>
                    <th className="py-3 px-4 w-52">Thông tin tự nhận diện</th>
                    <th className="py-3 px-4 w-32 text-center">Trạng thái</th>

                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {articles.map((item: any) => {
                    const sev = SEVERITY[item.extracted_severity] || SEVERITY.LOW;
                    const confidence = Math.round(parseFloat(item.confidence_score || '0') * 100);

                    return (
                      <tr key={item.id} className="hover:bg-slate-50/60 transition-colors">
                        {sourceTab === 'NEWS' && (
                          <td className="py-4 pl-4 align-top">
                            {item.status === 'ANALYZED' && (
                              <input
                                type="checkbox"
                                aria-label={`Chọn bài ${item.raw_title}`}
                                checked={checkedIds.has(item.id)}
                                onChange={() => toggleChecked(item.id)}
                              />
                            )}
                          </td>
                        )}
                        {/* Nguồn & Thời gian */}
                        <td className="py-3.5 px-4 align-top whitespace-nowrap">
                          <div className="space-y-1">
                            {sourceTab === 'FACEBOOK' ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                                <FaFacebook size={11} className="text-[#1877F2]" /> Facebook SOS
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                                {item.source_name || item.source_platform}
                              </span>
                            )}
                            <PostedTime value={item.posted_at} />
                            <p className="text-xs text-slate-500">
                              Quét: {item.crawled_at ? new Date(item.crawled_at).toLocaleString('vi-VN', {
                                day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
                              }) : '---'}
                            </p>
                            {item.source_url && (
                              <a
                                href={item.source_url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-xs text-slate-500 hover:text-blue-600 hover:underline flex items-center gap-1"
                              >
                                Nguồn gốc <ExternalLink size={10} />
                              </a>
                            )}
                          </div>
                        </td>

                        {/* Nội dung / Tiêu đề */}
                        <td className="py-3.5 px-4 align-top">
                          <div className="space-y-1">
                            <button
                              type="button"
                              onClick={() => handleOpenDetail(item)}
                              className="text-left font-semibold text-slate-900 hover:text-blue-600 text-xs line-clamp-2 transition-colors cursor-pointer"
                              title="Bấm để xem chi tiết toàn văn"
                            >
                              {item.raw_title}
                            </button>

                            {/* Thông tin phụ trợ (Người đăng, SĐT, số người) */}
                            <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500">
                              {item.facebook_author && (
                                <span className="bg-slate-100 px-1.5 py-0.5 rounded text-slate-700">
                                  Người đăng: {item.facebook_author}
                                </span>
                              )}
                              {item.extracted_phone && (
                                <span className="flex items-center gap-1 text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded font-medium">
                                  <Phone size={10} /> {item.extracted_phone}
                                </span>
                              )}
                              {item.extracted_people_count > 0 && (
                                <span className="flex items-center gap-1 text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded font-medium">
                                  <Users size={10} /> {item.extracted_people_count} người
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Trích xuất AI */}
                        <td className="py-3.5 px-4 align-top">
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-semibold text-slate-800">
                                {item.extracted_incident_type || 'Thiên tai'}
                              </span>
                              <span className={`inline-block px-1.5 py-0.2 rounded text-xs font-medium border ${sev.badge}`}>
                                {sev.label}
                              </span>
                              {item.source_platform === 'FACEBOOK' && item.status === 'ANALYZED' && item.triage_level === 'URGENT' && (
                                <span className="inline-block px-1.5 py-0.2 rounded text-xs font-bold border border-red-300 bg-red-100 text-red-800">
                                  Ưu tiên duyệt
                                </span>
                              )}
                              {item.source_platform === 'FACEBOOK' && item.status === 'ANALYZED' && item.triage_level === 'LOW' && (
                                <span className="inline-block px-1.5 py-0.2 rounded text-xs font-medium border border-slate-200 bg-slate-50 text-slate-500">
                                  Ít khả năng là cầu cứu
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-1 text-slate-500 text-xs line-clamp-1">
                              <MapPin size={11} className="text-slate-400 shrink-0" />
                              <span>{item.extracted_location || item.extracted_address || 'Chưa rõ địa điểm'}</span>
                            </div>

                            <div className="flex items-center gap-2 text-xs text-slate-400">
                              <span>Độ tin cậy: {confidence}%</span>
                            </div>
                          </div>
                        </td>

                        {/* Trạng thái */}
                        <td className="py-3.5 px-4 align-top text-center whitespace-nowrap">
                          {item.source_platform !== 'FACEBOOK' && ['APPROVED', 'ALERT_CREATED'].includes(item.status) && (
                            <span className="inline-flex items-center gap-1 bg-blue-50 text-blue-700 px-2 py-0.5 rounded text-xs font-medium border border-blue-200">
                              <CheckCircle size={12} /> {item.is_published ? 'Đang xuất bản' : 'Đã gỡ xuất bản'}
                            </span>
                          )}
                          {(item.linked_alert_id || (item.source_platform === 'FACEBOOK' && item.status === 'ALERT_CREATED')) && (
                            <span className="inline-flex items-center gap-1 bg-emerald-50 text-emerald-700 px-2 py-0.5 rounded text-xs font-medium border border-emerald-200">
                              <CheckCircle size={12} /> {sourceTab === 'FACEBOOK' ? 'Đã tạo SOS' : !item.linked_alert__is_active ? 'Cảnh báo đã thu hồi' : item.linked_alert__expires_at && new Date(item.linked_alert__expires_at).getTime() <= Date.now() ? 'Cảnh báo hết hạn' : 'Cảnh báo đang hiệu lực'}
                            </span>
                          )}
                          {item.status === 'ANALYZED' && (
                            <span className="inline-flex items-center gap-1 bg-amber-50 text-amber-700 px-2 py-0.5 rounded text-xs font-medium border border-amber-200">
                              <AlertTriangle size={12} /> Chờ duyệt
                            </span>
                          )}
                          {item.status === 'REJECTED' && (
                            <span className="inline-flex items-center gap-1 bg-slate-100 text-slate-600 px-2 py-0.5 rounded text-xs font-medium border border-slate-200">
                              <XCircle size={12} /> Đã từ chối
                            </span>
                          )}
                        </td>

                        {/* Thao tác (Menu 3 chấm) */}
                        <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                          {(() => {
                            const menuItems: ActionMenuItem[] = [
                              {
                                key: "detail",
                                label: "Xem chi tiết",
                                icon: <Eye size={14} />,
                                onClick: () => handleOpenDetail(item),
                                className: "text-[#005FAF] hover:bg-blue-50",
                              },
                            ];

                            if (item.status === "ANALYZED") {
                              if (sourceTab === "FACEBOOK") {
                                menuItems.push({
                                  key: "approve-fb",
                                  label: reviewingId === item.id ? "Đang xử lý..." : "Duyệt SOS",
                                  icon: <CheckCircle size={14} />,
                                  disabled: reviewingId === item.id,
                                  onClick: () => handleOpenDetail(item),
                                  className: "text-emerald-700 hover:bg-emerald-50",
                                });
                              } else {
                                menuItems.push({
                                  key: "approve-news",
                                  label: reviewingId === item.id ? "Đang xử lý..." : "Lên Bản tin",
                                  icon: <CheckCircle size={14} />,
                                  disabled: reviewingId === item.id,
                                  onClick: () => handleApprove(item.id),
                                  className: "text-blue-700 hover:bg-blue-50",
                                });
                              }

                              menuItems.push({
                                key: "reject",
                                label: "Từ chối",
                                icon: <XCircle size={14} />,
                                disabled: reviewingId === item.id,
                                onClick: () => openReject(item),
                                className: "text-amber-700 hover:bg-amber-50",
                              });
                            }

                            if (
                              item.source_platform !== "FACEBOOK" &&
                              ["APPROVED", "ALERT_CREATED"].includes(item.status)
                            ) {
                              menuItems.push({
                                key: "publication",
                                label: item.is_published ? "Gỡ xuất bản" : "Xuất bản lại",
                                icon: <Newspaper size={14} />,
                                disabled: !!reviewingId,
                                onClick: () => handlePublication(item),
                                className: "text-blue-700 hover:bg-blue-50",
                              });

                              if (item.linked_alert_id) {
                                menuItems.push({
                                  key: "manage-alert",
                                  label: "Quản lý cảnh báo",
                                  icon: <AlertTriangle size={14} />,
                                  onClick: () =>
                                    navigate(`/notification-broadcast?alert=${item.linked_alert_id}`),
                                  className: "text-red-700 hover:bg-red-50",
                                });
                              } else if (item.is_published) {
                                menuItems.push({
                                  key: "create-alert",
                                  label: "Tạo cảnh báo từ bài này",
                                  icon: <AlertTriangle size={14} />,
                                  onClick: () =>
                                    navigate(`/notification-broadcast?article=${item.id}`),
                                  className: "text-red-700 hover:bg-red-50",
                                });
                              }
                            }

                            menuItems.push({
                              key: "delete",
                              label: deletingId === item.id ? "Đang xóa..." : "Xóa bài viết",
                              icon: (
                                <Trash2
                                  size={14}
                                  className={deletingId === item.id ? "animate-spin" : ""}
                                />
                              ),
                              dividerBefore: true,
                              disabled:
                                deletingId === item.id ||
                                (item.source_platform !== "FACEBOOK" &&
                                  ["APPROVED", "ALERT_CREATED"].includes(item.status)),
                              onClick: () => handleDeleteArticle(item.id, item.raw_title),
                              className: "text-red-600 hover:bg-red-50",
                            });

                            return <ActionMenu items={menuItems} menuWidthClass="w-52" />;
                          })()}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {total > PAGE_SIZE && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3 text-sm text-slate-600">
              <span>
                Hiển thị {Math.min(page * PAGE_SIZE + 1, total)}–{Math.min((page + 1) * PAGE_SIZE, total)} trong {total} bài
              </span>
              <div className="flex items-center gap-2">
                <button type="button" className="btn-secondary text-sm" disabled={loading || page === 0} onClick={() => goToPage(page - 1)}>
                  Trang trước
                </button>
                <span>Trang {page + 1}/{Math.ceil(total / PAGE_SIZE)}</span>
                <button type="button" className="btn-secondary text-sm" disabled={loading || (page + 1) * PAGE_SIZE >= total} onClick={() => goToPage(page + 1)}>
                  Trang sau
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {showSources && <CrawlSourcesDialog kind={sourceTab} onClose={() => setShowSources(false)} />}
      {showManual && (
        <ManualPostDialog
          onClose={() => setShowManual(false)}
          onDone={(id, { duplicate, analyzed }) => {
            setShowManual(false);
            if (duplicate) toast.info('Bài này đã có trong danh sách, đang mở bài đó.');
            else if (analyzed) toast.success('Đã đưa bài vào danh sách chờ duyệt.');
            else toast.info('Đã lưu bài, nhưng chưa phân tích tự động được. Hãy tự điền thông tin khi duyệt.');
            fetchArticles();
            handleOpenDetail({ id, source_platform: 'FACEBOOK' });
          }}
        />
      )}

      {/* Modal Xem Toàn Văn Chi Tiết Bài Viết (Thiết kế tối giản) */}
      {selectedArticle && (
        <div className="fixed inset-0 z-[9999] bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-3xl rounded-2xl shadow-xl border border-slate-200 overflow-hidden max-h-[90vh] flex flex-col">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                {selectedArticle.source_platform === 'FACEBOOK' ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                    <FaFacebook size={12} className="text-[#1877F2]" /> Facebook SOS
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded text-xs font-semibold bg-slate-200 text-slate-700">
                    {selectedArticle.source_name || selectedArticle.source_platform}
                  </span>
                )}
                <span className="text-xs text-slate-400">
                  {selectedArticle.crawled_at ? new Date(selectedArticle.crawled_at).toLocaleString('vi-VN') : ''}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedArticle(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-200/50 transition-colors"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Body: mọi nội dung phải nằm trong vùng cuộn này, chỉ header và footer đứng yên */}
            <div data-article-scroll className="flex-1 min-h-0 overflow-y-auto">
            <div className="p-5 space-y-4 text-xs">
              <div>
                <h2 className="text-base font-bold text-slate-900 leading-snug">
                  {selectedArticle.raw_title}
                </h2>
                {selectedArticle.source_url && (
                  <a
                    href={selectedArticle.source_url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1 mt-1"
                  >
                    Xem link gốc bài viết <ExternalLink size={11} />
                  </a>
                )}
              </div>

              {/* Grid 2 cột thông tin */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Thông tin trích xuất AI */}
                <div className="md:col-span-1 p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-2.5">
                  <p className="text-xs font-bold text-slate-400">Thông tin trích xuất</p>

                  <div>
                    <span className="text-slate-400 block text-xs">Sự cố:</span>
                    <span className="font-semibold text-slate-800">{selectedArticle.extracted_incident_type || 'Thiên tai'}</span>
                  </div>

                  <div>
                    <span className="text-slate-400 block text-xs">Mức độ:</span>
                    <span className="inline-block px-2 py-0.5 rounded text-xs font-semibold bg-slate-100 text-slate-700 border border-slate-200 mt-0.5">
                      {(SEVERITY[selectedArticle.extracted_severity] || SEVERITY.LOW).label}
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-400 block text-xs">Độ tin cậy (tự động):</span>
                    <span className="font-semibold text-slate-800">
                      {Math.round(parseFloat(selectedArticle.confidence_score || '0') * 100)}%
                    </span>
                  </div>

                  <div>
                    <span className="text-slate-400 block text-xs">Địa điểm:</span>
                    <span className="font-medium text-slate-700 flex items-start gap-1 mt-0.5">
                      <MapPin size={12} className="text-slate-400 shrink-0 mt-0.5" />
                      {selectedArticle.extracted_location || selectedArticle.extracted_address || 'Chưa xác định'}
                    </span>
                  </div>

                  {selectedArticle.facebook_author && (
                    <div>
                      <span className="text-slate-400 block text-xs">Người đăng:</span>
                      <span className="font-semibold text-blue-700">{selectedArticle.facebook_author}</span>
                    </div>
                  )}

                  {selectedArticle.extracted_phone && (
                    <div>
                      <span className="text-slate-400 block text-xs">Số điện thoại:</span>
                      <span className="font-semibold text-emerald-700">{selectedArticle.extracted_phone}</span>
                    </div>
                  )}

                  {selectedArticle.extracted_people_count > 0 && (
                    <div>
                      <span className="text-slate-400 block text-xs">Số người gặp nạn:</span>
                      <span className="font-semibold text-red-700">{selectedArticle.extracted_people_count} người</span>
                    </div>
                  )}
                </div>

                {/* Toàn văn nội dung */}
                <div className="md:col-span-2 flex flex-col space-y-1.5">
                  <p className="text-xs font-bold text-slate-400">Toàn văn nội dung</p>
                  <div className="flex-1 p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-slate-800 leading-relaxed whitespace-pre-wrap max-h-72 overflow-y-auto font-normal">
                    {detailLoading ? (
                      <div className="py-8 text-center text-slate-400">Đang tải toàn văn bài viết...</div>
                    ) : (
                      selectedArticle.raw_content || selectedArticle.raw_title || "Không có nội dung văn bản mở rộng."
                    )}
                  </div>
                  {selectedArticle.reject_reason && (
                    <div className="p-2.5 bg-red-50 rounded-lg border border-red-200 text-xs text-red-600">
                      Lý do từ chối: {selectedArticle.reject_reason}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {selectedArticle.source_platform !== 'FACEBOOK' && <div className="px-5 pb-4 text-xs text-slate-600 space-y-2">
              <PostedTime value={selectedArticle.posted_at} />
              <p>Thu thập: {new Date(selectedArticle.crawled_at).toLocaleString('vi-VN')}</p>
              <p>Xuất bản: {selectedArticle.published_at ? new Date(selectedArticle.published_at).toLocaleString('vi-VN') : 'Chưa có thời điểm ghi nhận'}</p>
              <p>{selectedArticle.is_published ? 'Bài đang có trên app' : 'Bài không hiển thị trên app'} · Gỡ bài không thu hồi cảnh báo liên quan.</p>
              {newsActions(selectedArticle)}
              <p className="font-bold">Lịch sử xuất bản</p>
              {(selectedArticle.publication_events || []).map((event: any, i: number) => <p key={i}>
                {new Date(event.created_at).toLocaleString('vi-VN')} · {event.actor__full_name || 'Quản trị viên'} ·
                {event.action === 'PUBLISHED' ? ' Xuất bản' : event.action === 'UNPUBLISHED' ? ' Gỡ xuất bản' : ' Tạo cảnh báo'}
              </p>)}
            </div>}
            {selectedArticle.source_platform === 'FACEBOOK' && !detailLoading && <SOSArticleReview
              article={selectedArticle} value={reviewForm} onChange={setReviewForm}
              busy={analyzingArticle || !!reviewingId} onAnalyze={handleAnalyzeArticle} />}
            </div>
            {/* Modal Footer */}
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              {/* Nút Xóa bài viết */}
              <button
                type="button"
                disabled={deletingId === selectedArticle.id || (selectedArticle.source_platform !== 'FACEBOOK' && ['APPROVED', 'ALERT_CREATED'].includes(selectedArticle.status))}
                onClick={() => handleDeleteArticle(selectedArticle.id, selectedArticle.raw_title)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 transition-colors text-xs font-medium"
              >
                <Trash2 size={13} />
                <span>{deletingId === selectedArticle.id ? 'Đang xóa...' : 'Xóa bài viết'}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedArticle(null)}
                  className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 transition-colors text-xs font-medium"
                >
                  Đóng
                </button>

                {selectedArticle.status === 'ANALYZED' ? (
                  <>
                    <button
                      type="button"
                      disabled={reviewingId === selectedArticle.id || analyzingArticle || detailLoading}
                      onClick={() => openReject(selectedArticle)}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 hover:text-red-600 hover:bg-red-50 transition-colors text-xs font-medium"
                    >
                      Từ chối
                    </button>

                    {selectedArticle.source_platform === 'FACEBOOK' ? (
                      <button
                        type="button"
                        disabled={reviewingId === selectedArticle.id || analyzingArticle || detailLoading}
                        onClick={() => handleApprove(selectedArticle.id)}
                        className="px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors text-xs font-medium"
                      >
                        Tạo tín hiệu SOS
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={reviewingId === selectedArticle.id || analyzingArticle || detailLoading}
                          onClick={() => handleApprove(selectedArticle.id)}
                          className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors text-xs font-medium"
                        >
                          Duyệt lên Bản tin
                        </button>

                      </>
                    )}
                  </>
                ) : (
                  <span className="text-xs text-slate-400 font-medium">
                    {selectedArticle.status === 'APPROVED' ? 'Đã duyệt lên Bản tin' : selectedArticle.status === 'ALERT_CREATED' ? 'Đã tạo Cảnh báo/SOS' : 'Đã từ chối'}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {bulkRejecting && checked.length > 0 && (
        <RejectArticleDialog
          title={`${checked.length} bài đã chọn sẽ cùng nhận một lý do.`}
          isFacebook={false}
          onClose={() => setBulkRejecting(false)}
          onSubmit={submitBulkReject}
        />
      )}
      {rejectTarget && (
        <RejectArticleDialog
          title={rejectTarget.raw_title}
          isFacebook={rejectTarget.source_platform === 'FACEBOOK'}
          onClose={() => setRejectTarget(null)}
          onSubmit={submitReject}
        />
      )}
    </AdminLayout>
  );
}
