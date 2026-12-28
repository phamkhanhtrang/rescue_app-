import { useEffect, useState } from "react";
import ModalDialog from "./ModalDialog";
import { api } from "../services/api";
import { apiErrorMessage } from "../utils/apiError";
import { confirmDialog } from "../utils/feedback";

type Kind = "NEWS" | "FACEBOOK";

interface Source {
  id: number;
  kind: Kind;
  name: string;
  url: string;
  enabled: boolean;
  last_checked_at: string | null;
  last_ok: boolean | null;
  last_message: string;
}

interface Preview {
  url: string;
  name: string;
  total: number;
  related: number;
  samples: string[];
}

const TEXT = {
  NEWS: {
    title: "Nguồn báo chí",
    label: "Link RSS của báo",
    placeholder: "https://vov.vn/rss/xa-hoi.rss",
    hint: "Phải là link RSS, không phải trang chủ. Tìm “tên báo + RSS” để lấy link.",
    nameLabel: "Tên báo",
    empty: "Chưa có nguồn báo nào.",
  },
  FACEBOOK: {
    title: "Nhóm Facebook",
    label: "Link nhóm",
    placeholder: "https://www.facebook.com/groups/…",
    hint: "Nên chọn nhóm công khai. Nhóm kín chỉ đọc được khi tài khoản quét là thành viên.",
    nameLabel: "Tên nhóm (không bắt buộc)",
    empty: "Chưa có nhóm nào.",
  },
};

export default function CrawlSourcesDialog({ kind, onClose }: { kind: Kind; onClose: () => void }) {
  const text = TEXT[kind];
  const [sources, setSources] = useState<Source[] | null>(null);
  const [link, setLink] = useState("");
  const [name, setName] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(label);
    setError("");
    setNotice("");
    try {
      await action();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setBusy("");
    }
  };

  const load = async () => {
    const { data } = await api.ai.getSources();
    setSources(data.results.filter((source: Source) => source.kind === kind));
  };

  useEffect(() => {
    void run("load", load);
  }, []);

  // Báo chí phải đọc thử trước, để thấy đúng nguồn rồi mới lưu.
  const needsPreview = kind === "NEWS" && !preview;

  const submit = () => {
    if (!link.trim()) return setError("Hãy dán link vào ô bên trên.");
    if (needsPreview) {
      return void run("preview", async () => {
        const { data } = await api.ai.previewSource(link.trim());
        setPreview(data);
        setName((current) => current || data.name);
      });
    }
    void run("add", async () => {
      const { data } = await api.ai.addSource({ kind, url: link.trim(), name: name.trim() });
      setLink("");
      setName("");
      setPreview(null);
      await load();
      setNotice(`Đã thêm ${data.name}. Nguồn này sẽ được đọc từ lần quét tới.`);
    });
  };

  const toggle = (source: Source) =>
    run(`row-${source.id}`, async () => {
      const { data } = await api.ai.setSourceEnabled(source.id, !source.enabled);
      setSources((list) => list && list.map((item) => (item.id === source.id ? data : item)));
    });

  const remove = async (source: Source) => {
    const accepted = await confirmDialog({
      title: `Xóa nguồn ${source.name}?`,
      message: "Các bài đã thu thập vẫn được giữ. Nếu chỉ muốn tạm ngừng, hãy tắt nguồn.",
      confirmLabel: "Xóa nguồn",
      danger: true,
    });
    if (!accepted) return;
    await run(`row-${source.id}`, async () => {
      await api.ai.deleteSource(source.id);
      setSources((list) => list && list.filter((item) => item.id !== source.id));
    });
  };

  return (
    <ModalDialog labelledBy="sources-title" onClose={() => busy !== "add" && onClose()} wide>
      <div className="flex max-h-[85vh] flex-col">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 id="sources-title" className="text-base font-bold">{text.title}</h2>
          <button type="button" className="btn-secondary text-sm" onClick={onClose}>Đóng</button>
        </div>

        <div className="space-y-5 overflow-y-auto p-5">
          <form
            className="space-y-3 rounded-card border border-slate-200 bg-slate-50 p-4"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <label className="block text-sm font-medium">
              {text.label}
              <input
                value={link}
                maxLength={500}
                placeholder={text.placeholder}
                onChange={(event) => {
                  setLink(event.target.value);
                  setPreview(null);
                  setError("");
                }}
                className="input-field mt-1.5 w-full font-normal"
              />
              <span className="mt-1 block text-xs font-normal text-slate-500">{text.hint}</span>
            </label>

            {preview && (
              <div className="rounded-btn border border-slate-200 bg-white p-3 text-sm">
                <p className="font-semibold">Đọc được {preview.total} bài, {preview.related} bài liên quan thiên tai</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-slate-600">
                  {preview.samples.map((sample) => <li key={sample}>{sample}</li>)}
                </ul>
              </div>
            )}

            {!needsPreview && (
              <label className="block text-sm font-medium">
                {text.nameLabel}
                <input
                  value={name}
                  maxLength={100}
                  onChange={(event) => setName(event.target.value)}
                  className="input-field mt-1.5 w-full font-normal"
                />
              </label>
            )}

            <button type="submit" disabled={!!busy} className="btn-primary text-sm disabled:opacity-50">
              {busy === "preview" ? "Đang đọc thử..." : busy === "add" ? "Đang lưu..." : needsPreview ? "Đọc thử" : "Thêm nguồn"}
            </button>
          </form>

          {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
          {notice && <p role="status" className="text-sm text-emerald-700">{notice}</p>}

          {sources === null ? (
            busy === "load" && <p className="text-sm text-slate-500">Đang tải danh sách nguồn...</p>
          ) : sources.length === 0 ? (
            <p className="text-sm text-slate-500">{text.empty}</p>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-card border border-slate-200">
              {sources.map((source) => (
                <li key={source.id} className="flex items-start gap-3 p-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">{source.name}</p>
                    <a href={source.url} target="_blank" rel="noreferrer" className="block truncate text-xs text-slate-500 hover:underline">
                      {source.url}
                    </a>
                    <p className={`mt-0.5 text-xs ${source.last_ok === false ? "font-semibold text-red-700" : "text-slate-600"}`}>
                      {source.last_checked_at
                        ? `${new Date(source.last_checked_at).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}: ${source.last_message}`
                        : "Chưa quét lần nào."}
                    </p>
                  </div>
                  <label className="flex shrink-0 cursor-pointer items-center gap-2 py-1">
                    <input
                      type="checkbox"
                      checked={source.enabled}
                      disabled={!!busy}
                      onChange={() => void toggle(source)}
                      aria-label={`Quét nguồn ${source.name}`}
                    />
                    {source.enabled ? "Đang bật" : "Đã tắt"}
                  </label>
                  <button
                    type="button"
                    disabled={!!busy}
                    aria-label={`Xóa nguồn ${source.name}`}
                    onClick={() => void remove(source)}
                    className="shrink-0 rounded-btn px-2 py-1 text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    Xóa
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </ModalDialog>
  );
}
