import { useState } from "react";
import ModalDialog from "./ModalDialog";
import { apiErrorMessage } from "../utils/apiError";

const OTHER = "Lý do khác";
const NOT_A_REQUEST = "Không phải lời cầu cứu";

const NEWS_REASONS = [
  { label: "Không liên quan đến thiên tai" },
  { label: "Tin cũ" },
  { label: "Trùng với bài đã có" },
  { label: OTHER },
];
const FACEBOOK_REASONS: { label: string; hint?: string }[] = [
  { label: NOT_A_REQUEST, hint: "Quảng cáo, quyên góp, tin tức. Được lưu làm dữ liệu huấn luyện." },
  { label: "Tin cũ", hint: "Là lời cầu cứu nhưng đã qua." },
  { label: "Trùng với SOS đã có" },
  { label: "Thiếu thông tin để cứu hộ" },
  { label: OTHER },
];

interface RejectArticleDialogProps {
  title: string;
  isFacebook: boolean;
  onClose: () => void;
  onSubmit: (reason: string, notARequest?: boolean) => Promise<void>;
}

export default function RejectArticleDialog({ title, isFacebook, onClose, onSubmit }: RejectArticleDialogProps) {
  const [choice, setChoice] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    const detail = note.trim();
    if (!choice) return setError("Hãy chọn lý do từ chối.");
    if (choice === OTHER && !detail) return setError("Hãy ghi rõ lý do.");
    setBusy(true);
    setError("");
    try {
      const reason = choice === OTHER ? detail : detail ? `${choice}: ${detail}` : choice;
      await onSubmit(reason, isFacebook ? choice === NOT_A_REQUEST : undefined);
    } catch (err) {
      setError(apiErrorMessage(err));
      setBusy(false);
    }
  };

  const close = () => {
    if (!busy) onClose();
  };

  return (
    <ModalDialog labelledBy="reject-title" onClose={close}>
      <form
        className="space-y-4 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div>
          <h2 id="reject-title" className="text-base font-bold">Từ chối bài viết</h2>
          <p className="mt-1 line-clamp-2 text-sm text-slate-500">{title}</p>
        </div>
        <fieldset disabled={busy} className="space-y-2">
          <legend className="mb-2 text-sm font-medium">Lý do</legend>
          {(isFacebook ? FACEBOOK_REASONS : NEWS_REASONS).map(({ label, hint }: { label: string; hint?: string }) => (
            <label key={label} className="flex cursor-pointer items-start gap-2.5 rounded-btn border border-slate-200 p-2.5 text-sm hover:bg-slate-50">
              <input
                type="radio"
                name="reject-reason"
                className="mt-1"
                checked={choice === label}
                onChange={() => {
                  setChoice(label);
                  setError("");
                }}
              />
              <span>
                {label}
                {hint && <span className="block text-xs text-slate-500">{hint}</span>}
              </span>
            </label>
          ))}
          <label className="block pt-1 text-sm font-medium">
            Ghi chú {choice === OTHER ? "(bắt buộc)" : "(không bắt buộc)"}
            <textarea
              rows={2}
              maxLength={160}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              className="input-field mt-1.5 w-full resize-none font-normal"
            />
          </label>
        </fieldset>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} className="btn-secondary" onClick={close}>Hủy</button>
          <button type="submit" disabled={busy} className="btn-danger disabled:opacity-50">
            {busy ? "Đang xử lý..." : "Từ chối bài"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
