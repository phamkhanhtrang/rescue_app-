import { useSyncExternalStore } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import ModalDialog from "./ModalDialog";
import { dismissToast, feedbackStore, settleConfirm, type ToastKind } from "../utils/feedback";

const TOAST_ICON: Record<ToastKind, ReactIcon> = {
  success: { Icon: CheckCircle2, color: "text-emerald-600" },
  error: { Icon: AlertCircle, color: "text-red-600" },
  info: { Icon: Info, color: "text-slate-500" },
};
type ReactIcon = { Icon: typeof Info; color: string };

/** Nơi hiển thị toast và hộp xác nhận cho toàn bộ web admin. */
export default function FeedbackHost() {
  const { toasts, confirm } = useSyncExternalStore(feedbackStore.subscribe, feedbackStore.getSnapshot);

  return (
    <>
      <div className="fixed right-4 top-16 z-[11000] flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2 pointer-events-none">
        {toasts.map(({ id, kind, message }) => {
          const { Icon, color } = TOAST_ICON[kind];
          return (
            <div
              key={id}
              role={kind === "error" ? "alert" : "status"}
              className="pointer-events-auto flex items-start gap-3 rounded-card border border-slate-200 bg-white p-3.5 shadow-lg"
            >
              <Icon size={18} className={`mt-0.5 shrink-0 ${color}`} aria-hidden="true" />
              <p className="min-w-0 flex-1 whitespace-pre-line break-words text-sm text-slate-800">{message}</p>
              <button
                type="button"
                aria-label="Đóng thông báo"
                onClick={() => dismissToast(id)}
                className="shrink-0 rounded p-0.5 text-slate-400 hover:text-slate-700"
              >
                <X size={16} />
              </button>
            </div>
          );
        })}
      </div>

      {confirm && (
        <ModalDialog labelledBy="confirm-title" onClose={() => settleConfirm(false)}>
          <div className="space-y-4 p-5">
            <h2 id="confirm-title" className="text-base font-bold">{confirm.title}</h2>
            {confirm.message && <div className="whitespace-pre-line text-sm text-slate-600">{confirm.message}</div>}
            {confirm.details && (
              <dl className="max-h-72 space-y-2 overflow-y-auto rounded-btn border border-slate-200 bg-slate-50 p-3 text-sm">
                {confirm.details.map(({ label, value }) => (
                  <div key={label} className="flex gap-3">
                    <dt className="w-24 shrink-0 text-slate-500">{label}</dt>
                    <dd className="min-w-0 flex-1 whitespace-pre-line break-words font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <div className="flex justify-end gap-2">
              {/* Focus sẵn nút hủy để không xác nhận nhầm khi lỡ nhấn Enter. */}
              <button type="button" autoFocus className="btn-secondary" onClick={() => settleConfirm(false)}>
                {confirm.cancelLabel || "Hủy"}
              </button>
              <button
                type="button"
                className={confirm.danger ? "btn-danger" : "btn-primary"}
                onClick={() => settleConfirm(true)}
              >
                {confirm.confirmLabel || "Xác nhận"}
              </button>
            </div>
          </div>
        </ModalDialog>
      )}
    </>
  );
}
