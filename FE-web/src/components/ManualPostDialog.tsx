import { useState } from "react";
import axios from "axios";
import ModalDialog from "./ModalDialog";
import { api } from "../services/api";
import { apiErrorMessage } from "../utils/apiError";

interface ManualPostDialogProps {
  onClose: () => void;
  /** Mở hồ sơ duyệt của bài vừa nhập, hoặc của bài trùng đã có. */
  onDone: (id: string, result: { duplicate: boolean; analyzed: boolean }) => void;
}

export default function ManualPostDialog({ onClose, onDone }: ManualPostDialogProps) {
  const [form, setForm] = useState({ url: "", content: "", author: "", phone: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const field = (key: keyof typeof form) => ({
    value: form[key],
    onChange: (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }),
    className: "input-field mt-1.5 w-full font-normal",
  });

  const submit = async () => {
    if (!form.url.trim()) return setError("Hãy dán link bài viết.");
    if (form.content.trim().length < 10) return setError("Hãy dán nội dung bài (ít nhất 10 ký tự).");
    setBusy(true);
    setError("");
    try {
      const { data } = await api.ai.addManualPost(form);
      onDone(data.id, { duplicate: false, analyzed: data.analyzed });
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 409 && err.response.data?.id) {
        return onDone(err.response.data.id, { duplicate: true, analyzed: true });
      }
      setError(apiErrorMessage(err));
      setBusy(false);
    }
  };

  const close = () => {
    if (!busy) onClose();
  };

  return (
    <ModalDialog labelledBy="manual-title" onClose={close} wide>
      <form
        className="space-y-4 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div>
          <h2 id="manual-title" className="text-base font-bold">Nhập bài thủ công</h2>
          <p className="mt-1 text-sm text-slate-500">
            Dùng khi bạn thấy một bài cầu cứu mà hệ thống chưa quét được. Bài sẽ vào danh sách chờ duyệt.
          </p>
        </div>
        <fieldset disabled={busy} className="space-y-3">
          <label className="block text-sm font-medium">
            Link bài viết
            <input {...field("url")} maxLength={2000} placeholder="https://www.facebook.com/…" />
          </label>
          <label className="block text-sm font-medium">
            Nội dung bài
            <textarea {...field("content")} rows={6} maxLength={20000} placeholder="Chép nguyên văn nội dung bài vào đây" />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm font-medium">
              Người đăng (không bắt buộc)
              <input {...field("author")} maxLength={150} />
            </label>
            <label className="block text-sm font-medium">
              Số điện thoại (không bắt buộc)
              <input {...field("phone")} maxLength={20} inputMode="tel" />
            </label>
          </div>
        </fieldset>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} className="btn-secondary" onClick={close}>Hủy</button>
          <button type="submit" disabled={busy} className="btn-primary disabled:opacity-50">
            {busy ? "Đang phân tích..." : "Đưa vào chờ duyệt"}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
