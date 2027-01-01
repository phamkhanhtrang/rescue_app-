import BleBadge from './BleBadge';
import React, { useState, useEffect } from 'react';
import { api, API_BASE_URL } from '../services/api';
import { toast } from '../utils/feedback';
import { useRefreshUnread } from './unreadContext';
import AssignTeamDialog from './AssignTeamDialog';
import { SOS_STATUS, getEmergencyTypeLabel, getSosVerification } from '../constants/symbols';
import { getSosOriginMeta } from '../utils/sosSource';
import { getSosNote, isBleMetaKey, isBleSos } from '../utils/bleSos';
import {
  X, Phone, MapPin, Users, AlertTriangle, CheckCircle,
  Clock, ShieldAlert, FileText, Image as ImageIcon,
  ExternalLink, ChevronRight, MessageSquare, Package
} from 'lucide-react';

interface SOSDetailModalProps {
  sosId: string | null;
  isOpen: boolean;
  onClose: () => void;
  onUpdated?: () => void;
  /** Gọi sau khi SOS đã được lưu là admin đã xem. */
  onViewed?: (id: string) => void;
}

const PRESET_FAKE_REASONS = [
  'Số điện thoại thuê bao / Không liên lạc được',
  'Tin quấy rối / Báo đùa',
  'Người dân báo nhầm / Đã tự an toàn',
  'Địa chỉ và tọa độ không có thật',
];
const SUPPLY_LABELS: Record<string, string> = {
  water: 'Nước uống', food: 'Thực phẩm', medicine: 'Thuốc men',
  life_jacket: 'Áo phao', rice: 'Gạo/muối',
};

const EDITABLE_SUPPLIES = ['food', 'life_jacket', 'medicine', 'water'] as const;
type EditableSupply = typeof EDITABLE_SUPPLIES[number];

type SupplyNeeds = string[] | Record<string, unknown>;

function readSupplyNeeds(needs?: SupplyNeeds | null) {
  const types = Array.isArray(needs) ? needs : needs?.supply_types;
  const items = new Map<string, number | null>();
  if (Array.isArray(types)) {
    for (const item of types) {
      if (typeof item === 'string') items.set(item, null);
    }
  }
  if (needs && !Array.isArray(needs)) {
    for (const [item, value] of Object.entries(needs)) {
      if (isBleMetaKey(item)) continue;
      if (value === null && EDITABLE_SUPPLIES.some(key => key === item)) {
        items.set(item, null);
      } else if ((typeof value === 'number' || typeof value === 'string') && Number(value) > 0) {
        items.set(item, Number(value));
      }
    }
  }
  return items;
}

const EVENT_KIND_META: Record<string, { label: string; cls: string }> = {
  UPDATE: { label: 'Bổ sung thông tin', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  AI_DUPLICATE_LINKED: { label: 'Gộp bài Facebook trùng', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  WORSENED: { label: 'Tình hình xấu đi', cls: 'bg-red-100 text-red-800 border-red-200' },
  CREATED: { label: 'Tiếp nhận SOS', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  ASSIGNED: { label: 'Đã gửi thông báo hỗ trợ', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  RESOLVED: { label: 'Đã cứu trợ xong', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  VERIFY: { label: 'Admin xác minh', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  CANCEL: { label: 'Đã hủy SOS', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
  REQUEST_INFO: { label: 'Yêu cầu bổ sung', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
};

const MISSION_NOTE: Record<string, string> = {
  PENDING_ACCEPTANCE: 'chờ đội xác nhận',
  ACCEPTED: 'đã nhận nhiệm vụ',
  ON_MY_WAY: 'đang di chuyển tới',
  ACTIVE: 'đang cứu hộ tại chỗ',
  NEEDS_HELP: 'đang cần chi viện',
  COMPLETED: 'đã hoàn thành',
};

const OPEN_STATUSES = ['PENDING', 'ACKNOWLEDGED', 'IN_PROGRESS'];

const STRIP_CLASS: Record<string, string> = {
  PENDING: 'border-amber-300 bg-amber-50',
  ACKNOWLEDGED: 'border-blue-200 bg-blue-50',
  IN_PROGRESS: 'border-blue-200 bg-blue-50',
  RESOLVED: 'border-emerald-200 bg-emerald-50',
};

export default function SOSDetailModal({ sosId, isOpen, onClose, onUpdated, onViewed }: SOSDetailModalProps) {
  const refreshUnread = useRefreshUnread();
  const [sos, setSos] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [selectedImage, setSelectedImage] = useState<string | null>(null);

  // Reject / Fake modal state
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectReason, setRejectReason] = useState(PRESET_FAKE_REASONS[0]);
  const [customReason, setCustomReason] = useState('');
  const [enforcementNotice, setEnforcementNotice] = useState('');
  const [assigning, setAssigning] = useState(false);

  // Mở chi tiết ở bất kỳ trang nào đều tính là đã xem.
  const markViewed = async (id: string) => {
    try {
      await api.sos.markSeen(id);
      refreshUnread('sos');
      onViewed?.(id);
    } catch {
      toast.error('Không thể đánh dấu SOS đã xem.');
    }
  };

  const fetchDetail = async (signal: AbortSignal) => {
    if (!sosId) return;
    setLoading(true);
    setError('');
    try {
      const res = await api.sos.getDetail(sosId);
      if (signal.aborted) return;
      setSos(res.data);
      void markViewed(sosId);
    } catch (err: any) {
      if (signal.aborted) return;
      setError(err?.response?.data?.error || err?.message || 'Không thể tải thông tin SOS');
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    if (isOpen && sosId) {
      void fetchDetail(controller.signal);
      setShowRejectModal(false);
      setRejectReason(PRESET_FAKE_REASONS[0]);
      setCustomReason('');
      setAssigning(false);
      setSelectedImage(null);
      setEnforcementNotice('');
    } else {
      setSos(null);
      setEnforcementNotice('');
    }
    return () => controller.abort();
  }, [isOpen, sosId]);

  if (!isOpen) return null;

  const handleVerify = async (status: 'CHECKING' | 'VERIFIED' | 'INCORRECT' | 'UNVERIFIED', message: string) => {
    if (!sosId) return;
    setSubmitting(true);
    try {
      const res = await api.sos.action(sosId, {
        action: 'verify',
        verification_status: status,
        message,
      });
      setSos(res.data);
      if (res.data?.fake_sos_enforcement?.message) {
        setEnforcementNotice(res.data.fake_sos_enforcement.message);
      }
      if (onUpdated) onUpdated();
      if (status === 'INCORRECT') {
        setShowRejectModal(false);
      }
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || 'Thao tác thất bại');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAssigned = async () => {
    setAssigning(false);
    onUpdated?.();
    try {
      const id = sosId;
      const res = await api.sos.getDetail(id!);
      setSos((current: any) => (current?.id === res.data.id ? res.data : current));
    } catch {
      toast.info('Đã giao đội. Mở lại chi tiết để xem trạng thái mới.');
    }
  };

  const vInfo = getSosVerification(sos?.verification_status);
  const typeLabel = getEmergencyTypeLabel(sos?.emergency_type);
  const note = getSosNote(sos);
  const ble = isBleSos(sos) ? sos.supplies_needed || {} : null;

  const supplyEntries = [...readSupplyNeeds(sos?.supplies_needed)];
  const delivered = Object.entries(sos?.supplies_delivered || {});
  const phone = sos?.contact_phone || sos?.phone;
  const isSosOpen = OPEN_STATUSES.includes(sos?.status);
  const verification = String(sos?.verification_status || 'UNVERIFIED').toUpperCase();
  const canAssign = isSosOpen && !sos?.assigned_mission && verification !== 'INCORRECT';
  const canReject = sos?.status !== 'RESOLVED' && verification !== 'INCORRECT';

  return (
    <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-fadeIn">
      <div className="bg-white rounded-3xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden">

        {/* Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50/70">
          <div className="flex items-center gap-3">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-slate-900">Chi tiết Yêu cầu SOS</h2>
                <BleBadge sos={sos} />
                <span className="text-xs font-mono text-slate-400 bg-white px-2 py-0.5 rounded-md border border-slate-200">
                  {sos?.id?.slice(0, 8) || '...'}
                </span>
              </div>
              <p className="text-xs text-slate-500">{typeLabel} · Gửi lúc {sos?.sent_at ? new Date(sos.sent_at).toLocaleString('vi-VN') : '...'}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Đóng"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Modal Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {loading ? (
            <div className="py-20 text-center space-y-3">
              <div className="w-9 h-9 border-4 border-[#B7131A] border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="text-sm font-bold text-slate-500">Đang tải dữ liệu SOS...</p>
            </div>
          ) : error ? (
            <div className="p-6 bg-red-50 text-red-700 rounded-2xl text-center">
              <AlertTriangle className="mx-auto mb-2 text-red-500" size={32} />
              <p className="font-bold">{error}</p>
            </div>
          ) : sos ? (
            <>
              {/* Một dải trạng thái duy nhất: tình trạng, xác minh, đội phụ trách */}
              <dl className={`grid gap-4 rounded-card border p-4 text-sm sm:grid-cols-3 ${STRIP_CLASS[sos.status] || 'border-slate-200 bg-slate-50'}`}>
                <div>
                  <dt className="text-xs text-slate-600">Tình trạng</dt>
                  <dd className="font-semibold text-slate-900">{(SOS_STATUS[sos.status] || SOS_STATUS.PENDING).label}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-600">Xác minh</dt>
                  <dd className={`font-semibold ${vInfo.text}`}>{vInfo.label}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs text-slate-600">Đội phụ trách</dt>
                  <dd className="break-words font-semibold text-slate-900">
                    {sos.assigned_rescuer ? sos.assigned_rescuer.name || 'Đội cứu hộ' : 'Chưa có đội'}
                  </dd>
                  {sos.assigned_rescuer && (
                    <dd className="text-xs text-slate-600">
                      {[MISSION_NOTE[sos.mission_status], sos.assigned_rescuer.phone].filter(Boolean).join(' · ')}
                    </dd>
                  )}
                </div>
              </dl>

              {/* Fake SOS History Warning (>= 3 lần gửi tin giả) */}
              {sos.fake_sos_warning && (
                <div className="flex items-start gap-3 p-4 rounded-2xl bg-red-50 border-2 border-red-300 text-red-900">
                  <AlertTriangle className="text-red-600 shrink-0 mt-0.5" size={20} />
                  <div>
                    <p className="text-sm font-bold">Cảnh báo lịch sử gửi SOS giả</p>
                    <p className="text-xs font-medium mt-0.5">{sos.fake_sos_warning}</p>
                  </div>
                </div>
              )}

              {/* Kết quả xử lý vi phạm tin giả sau khi Admin bấm đánh dấu INCORRECT */}
              {enforcementNotice && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-bold">
                  Xử lý tài khoản vi phạm: {enforcementNotice}
                </div>
              )}

              {/* Main Grid: Left = Contact & Location, Right = Verify Actions */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

                {/* Left 7 cols: Citizen Info */}
                <div className="lg:col-span-7 space-y-5">

                  {/* Citizen Contact Card */}
                  <div className="p-5 rounded-2xl border border-slate-200 bg-white space-y-4">
                    <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                      <Users size={14} /> Người cần cứu
                    </h3>

                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <p className="text-xs text-slate-400 font-bold">Họ và tên</p>
                        <p className="text-sm font-bold text-slate-900">{sos.contact_name || sos.citizen_name || 'Người dân ẩn danh'}</p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-400 font-bold">Số lượng người</p>
                        <p className="text-sm font-bold text-[#B7131A]">{sos.people_count || 1} người</p>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                      <div>
                        <p className="text-xs text-slate-400 font-bold">Số điện thoại liên hệ</p>
                        <p className="text-base font-bold text-slate-900 font-mono">{phone || 'Chưa cung cấp'}</p>
                      </div>
                      {phone && (
                        <a href={`tel:${phone}`} className="btn-secondary flex items-center gap-1.5 text-sm">
                          <Phone size={14} /> Gọi
                        </a>
                      )}
                    </div>

                    <div>
                      <p className="text-xs text-slate-400 font-bold flex items-center gap-1">
                        <MapPin size={12} /> Địa chỉ / Vị trí khai báo
                      </p>
                      <p className="text-xs font-bold text-slate-800 mt-1">{sos.address || 'Không có mô tả địa chỉ cụ thể'}</p>
                      {ble?.ble_home_address && ble.ble_home_address !== sos.address && (
                        <p className="mt-0.5 text-xs text-slate-500">Địa chỉ đăng ký tài khoản: {ble.ble_home_address}</p>
                      )}
                      <p className="text-xs text-slate-400 font-mono mt-0.5">
                        {sos.location_lat == null
                          ? 'Chưa rõ vị trí: phao Bluetooth chưa bắt được GPS'
                          : `Tọa độ: ${sos.location_lat}, ${sos.location_lng} (${ble ? (ble.ble_location === 'NEARBY' ? 'vị trí máy nghe được phao' : 'GPS của phao') : sos.location_source || 'GPS'})`}
                      </p>
                      {sos.supplies_needed?.ble_location === 'NEARBY' && (
                        <p className="text-xs text-amber-700 font-bold mt-0.5">
                          Vị trí gần đúng: lấy theo máy nghe được phao, người cần cứu ở quanh đó.
                        </p>
                      )}
                      <p className="mt-1 text-xs text-slate-500">Nguồn gửi: {getSosOriginMeta(sos).label}{sos.zone_name && ` · Vùng: ${sos.zone_name}`}</p>
                    </div>

                    {note && (
                      <div className="pt-2 border-t border-slate-100">
                        <p className="text-xs text-slate-400 font-bold flex items-center gap-1">
                          <FileText size={12} /> {ble ? 'Thông tin từ phao Bluetooth' : 'Ghi chú từ người gửi'}
                        </p>
                        <div className="p-3 bg-amber-50/60 border border-amber-100 rounded-xl text-xs text-slate-700 mt-1 whitespace-pre-line leading-relaxed font-medium">
                          {note}
                        </div>
                        {ble && (
                          <p className="mt-1 text-xs text-slate-500">
                            {[
                              ble.ble_observed_at && `Nghe được phao gần nhất: ${new Date(ble.ble_observed_at).toLocaleString('vi-VN')}`,
                              ble.ble_sos_id && `Mã phao: ${ble.ble_sos_id}`,
                            ].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </div>
                    )}

                    {/* AI đọc ghi chú: chỉ bổ sung thông tin và gắn cờ, không tự loại SOS */}
                    {sos.ai_analysis?.status === 'ok' && (() => {
                      const ai = sos.ai_analysis;
                      const NEED: Record<string, string> = { RESCUE: 'Cứu hộ', MEDICAL: 'Y tế', EVACUATION: 'Sơ tán', SUPPLY: 'Tiếp tế' };
                      const names = (list?: string[]) => (list || []).map(n => NEED[n] || n).join(', ');
                      const hasInfo = ai.needs?.length || ai.vulnerable_groups?.length || ai.resources?.length || ai.messages?.length;
                      if (!hasInfo) return null;
                      return (
                        <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/60 text-xs text-slate-700 space-y-1">
                          <p className="text-xs text-slate-700 font-bold">
                            {ai.source === 'admin_review' ? 'Thông tin admin đã duyệt từ bài Facebook' : 'Gợi ý tự động từ ghi chú, cần kiểm tra'}
                          </p>
                          {ai.needs?.length > 0 && <p>Nhu cầu phát hiện: <b>{names(ai.needs)}</b></p>}
                          {ai.suggested_needs?.length > 0 && <p className="text-amber-800">Có thể cần thêm: <b>{names(ai.suggested_needs)}</b> vì người dân chọn <b>{typeLabel}</b></p>}
                          {ai.vulnerable_groups?.length > 0 && <p>Người yếu thế: <b>{ai.vulnerable_groups.join('; ')}</b></p>}
                          {ai.resources?.length > 0 && <p>Vật tư cần: {ai.resources.join('; ')}</p>}
                          {(ai.messages || []).map((m: string, i: number) => <p key={i} className="text-amber-800">{m}</p>)}
                        </div>
                      );
                    })()}

                    {/* Điểm tin cậy & Xác minh bán tự động */}
                    {(sos.trust_score !== null && sos.trust_score !== undefined || sos.ai_analysis?.verification) && (() => {
                      const ver = sos.ai_analysis?.verification;
                      const score = ver?.score ?? sos.trust_score;
                      const methodLabel = sos.verification_method === 'AUTO' ? 'Tự động' : sos.verification_method === 'ADMIN' ? 'Admin chốt' : sos.verification_method === 'RESCUER' ? 'Đội cứu hộ' : 'Chưa chốt';
                      return (
                        <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-700 space-y-2">
                          <p className="font-semibold text-slate-800">
                            Điểm tin cậy: {score ?? '--'}/100
                            <span className="font-normal text-slate-500"> · Người xác minh: {methodLabel}</span>
                          </p>
                          {(ver?.flags || []).length > 0 && (
                            <div className="space-y-1">
                              {ver.flags.map((f: any, idx: number) => (
                                <p key={idx} className="text-red-700 font-semibold">
                                  {f.text} ({f.points} điểm)
                                </p>
                              ))}
                            </div>
                          )}
                          {(ver?.warnings || []).length > 0 && (
                            <div className="space-y-1">
                              {ver.warnings.map((w: string, idx: number) => (
                                <p key={idx} className="text-amber-700 font-semibold">
                                  {w}
                                </p>
                              ))}
                            </div>
                          )}
                          {(ver?.reasons || []).length > 0 && (
                            <details className="text-slate-600">
                              <summary className="cursor-pointer">Các điểm cộng ({ver.reasons.length})</summary>
                              <ul className="mt-1 space-y-0.5">
                                {ver.reasons.map((r: any, idx: number) => (
                                  <li key={idx}>+{r.points}: {r.text}</li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </div>
                      );
                    })()}

                    {/* Relief Supplies Needs & Delivered */}
                    {(supplyEntries.length > 0 || delivered.length > 0) && (
                      <div className="p-4 rounded-2xl border border-slate-200 bg-white space-y-3">
                        <h4 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                          <Package size={14} /> Tiếp tế
                        </h4>

                        {/* Needs */}
                        {supplyEntries.length > 0 && (
                          <div>
                            <p className="text-xs text-slate-500 font-bold mb-1">Nhu cầu cần hỗ trợ:</p>
                            <div className="flex flex-wrap gap-1.5">
                              {supplyEntries.map(([item, qty]) => (
                                <span key={item} className="px-2 py-0.5 bg-amber-50 border border-amber-200 text-amber-900 rounded-md text-xs font-bold">
                                  {SUPPLY_LABELS[item] || item}
                                  {qty !== null && `: cần ${qty} · còn ${Math.max(0, Number(qty) - Number(sos.supplies_delivered?.[item] || 0))}`}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Delivered */}
                        {delivered.length > 0 ? (
                          <div className="pt-2 border-t border-slate-100">
                            <p className="text-xs text-emerald-600 font-bold mb-1 flex items-center gap-1">
                              <CheckCircle size={12} /> Đã nhận hàng cứu trợ:
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {delivered.map(([item, qty]: any) => (
                                <span key={item} className="px-2 py-0.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-md text-xs font-bold">
                                  {SUPPLY_LABELS[item] || item}: {qty}
                                </span>
                              ))}
                            </div>
                            <p className="text-xs text-slate-400 italic mt-1.5">
                              Kiểm tra trước khi phát thêm để tránh trùng.
                            </p>
                          </div>
                        ) : (
                          <p className="text-xs text-slate-400 italic">Chưa có ghi nhận phát hàng tại điểm này.</p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Attached Images */}
                  {sos.images && sos.images.length > 0 && (
                    <div className="p-5 rounded-2xl border border-slate-200 bg-white space-y-3">
                      <h3 className="text-xs font-bold text-slate-400 flex items-center gap-1.5">
                        <ImageIcon size={14} /> Ảnh Hiện Trường ({sos.images.length})
                      </h3>
                      <div className="flex gap-3 overflow-x-auto pb-2">
                        {sos.images.map((img: any, idx: number) => {
                          const src = img.image.startsWith('http') ? img.image : `${API_BASE_URL}${img.image.startsWith('/') ? '' : '/'}${img.image}`;
                          return (
                            <img
                              key={img.id || idx}
                              src={src}
                              alt="Hiện trường"
                              onClick={() => setSelectedImage(src)}
                              className="w-24 h-24 object-cover rounded-xl border border-slate-200 hover:opacity-90 cursor-pointer shadow-sm transition-all"
                            />
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Một khu thao tác, chỉ hiện việc làm được ở trạng thái hiện tại */}
                <div className="lg:col-span-5 space-y-5">
                  {(isSosOpen || canReject || verification === 'INCORRECT') && (
                    <section aria-label="Thao tác" className="space-y-2.5 rounded-card border border-slate-200 bg-slate-50 p-5">
                      <h3 className="text-sm font-bold text-slate-900">Thao tác</h3>
                      {verification === 'CHECKING' && (
                        <p className="text-sm text-slate-600">Gọi xong thì xác nhận tin đúng hoặc báo tin sai.</p>
                      )}

                      {canAssign && verification === 'VERIFIED' && (
                        <button type="button" onClick={() => setAssigning(true)} disabled={submitting} className="btn-primary w-full">
                          Gửi thông báo hỗ trợ
                        </button>
                      )}

                      {isSosOpen && ['UNVERIFIED', 'CHECKING'].includes(verification) && (
                        <button
                          type="button"
                          onClick={() => handleVerify('VERIFIED', verification === 'CHECKING'
                            ? 'Admin đã liên hệ người dân, xác nhận đúng thông tin và vị trí cứu trợ.'
                            : 'Admin xác nhận thông tin chính xác.')}
                          disabled={submitting}
                          className="btn-primary w-full"
                        >
                          Xác nhận tin đúng
                        </button>
                      )}

                      {isSosOpen && ['UNVERIFIED', 'VERIFIED'].includes(verification) && (
                        <button
                          type="button"
                          onClick={() => handleVerify('CHECKING', 'Admin gọi điện đối chiếu thông tin với người dân.')}
                          disabled={submitting}
                          className="btn-secondary w-full"
                        >
                          {verification === 'VERIFIED' ? 'Kiểm tra lại thông tin' : 'Đánh dấu đang gọi kiểm tra'}
                        </button>
                      )}

                      {canAssign && verification !== 'VERIFIED' && (
                        <button type="button" onClick={() => setAssigning(true)} disabled={submitting} className="btn-secondary w-full">
                          Gửi thông báo hỗ trợ
                        </button>
                      )}

                      {canReject && (
                        <button type="button" onClick={() => setShowRejectModal(true)} disabled={submitting} className="btn-secondary w-full !text-red-700">
                          Báo tin sai hoặc hủy SOS
                        </button>
                      )}

                      {verification === 'INCORRECT' && (
                        <button
                          type="button"
                          onClick={() => handleVerify('UNVERIFIED', 'Admin phục hồi lại trạng thái chờ xác minh.')}
                          disabled={submitting}
                          className="btn-secondary w-full"
                        >
                          Khôi phục để xác minh lại
                        </button>
                      )}
                    </section>
                  )}

                  {/* Events Log */}
                  {sos.events && sos.events.length > 0 && (
                    <div className="p-5 rounded-2xl border border-slate-200 bg-white space-y-3">
                      <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                        <Clock size={14} /> Nhật ký xử lý
                      </h3>
                      <div className="space-y-2.5 max-h-72 overflow-y-auto divide-y divide-slate-100">
                        {sos.events.map((ev: any) => {
                          const meta = EVENT_KIND_META[ev.kind];
                          return (
                            <div key={ev.id} className="pt-2.5 first:pt-0 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-md border text-xs font-bold ${meta?.cls || 'bg-slate-100 text-slate-600 border-slate-200'
                                    }`}
                                >
                                  {meta?.label || ev.kind}
                                </span>
                                <span className="text-xs text-slate-400">
                                  {new Date(ev.created_at).toLocaleString('vi-VN')}
                                </span>
                              </div>
                              <p className="text-slate-700 mt-1 leading-relaxed">{ev.message}</p>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

              </div>
            </>
          ) : null}
        </div>

      </div>

      {/* Mini Reject / Fake Confirmation Modal */}
      {showRejectModal && (
        <div className="fixed inset-0 z-[10000] flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-3xl w-full max-w-md p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <AlertTriangle className="text-red-600" size={20} />
              Báo tin sai hoặc hủy SOS
            </h3>
            <p className="text-xs text-slate-500">
              SOS sẽ bị hủy, gỡ khỏi vùng và nhiệm vụ. Người gửi có tài khoản sẽ bị nhắc nhở; bị báo tin sai 4 lần thì tài khoản bị khóa.
            </p>

            <div className="space-y-2">
              {PRESET_FAKE_REASONS.map((r, i) => (
                <label key={i} className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-200 text-xs font-medium cursor-pointer hover:bg-slate-50">
                  <input
                    type="radio"
                    name="rejectReason"
                    value={r}
                    checked={rejectReason === r && !customReason}
                    onChange={() => { setRejectReason(r); setCustomReason(''); }}
                    className="text-red-600"
                  />
                  <span>{r}</span>
                </label>
              ))}
            </div>

            <div>
              <input
                type="text"
                placeholder="Hoặc nhập lý do khác..."
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                className="w-full text-xs p-3 rounded-xl border border-slate-200 focus:outline-none focus:border-red-500"
              />
            </div>

            <div className="flex gap-3 pt-2">
              <button
                onClick={() => setShowRejectModal(false)}
                className="flex-1 py-2.5 text-xs font-bold text-slate-500 hover:bg-slate-100 rounded-xl"
              >
                Quay lại
              </button>
              <button
                onClick={() => handleVerify('INCORRECT', customReason.trim() || rejectReason)}
                disabled={submitting}
                className="flex-1 py-2.5 text-xs font-bold bg-red-600 hover:bg-red-700 text-white rounded-xl shadow-sm disabled:opacity-50"
              >
                {submitting ? 'Đang xử lý...' : 'Xác nhận hủy SOS'}
              </button>
            </div>
          </div>
        </div>
      )}

      {assigning && sos && (
        <AssignTeamDialog sos={sos} onClose={() => setAssigning(false)} onAssigned={() => void handleAssigned()} />
      )}

      {/* Image Full View Modal */}
      {selectedImage && (
        <div
          className="fixed inset-0 z-[10010] flex items-center justify-center bg-black/80 p-4"
          onClick={() => setSelectedImage(null)}
        >
          <div className="relative max-w-3xl max-h-[85vh]">
            <img src={selectedImage} alt="Phóng to ảnh" className="max-w-full max-h-[85vh] object-contain rounded-2xl" />
            <button
              onClick={() => setSelectedImage(null)}
              className="absolute -top-3 -right-3 w-8 h-8 rounded-full bg-white text-slate-800 flex items-center justify-center font-bold shadow-lg"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
