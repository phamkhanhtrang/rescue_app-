export const NEED_NAMES: Record<string, string> = {
  RESCUE: 'Cứu hộ', MEDICAL: 'Y tế', EVACUATION: 'Sơ tán', SUPPLY: 'Tiếp tế',
};
const ENTITY_NAMES: Record<string, string> = {
  LOCATION: 'Địa điểm', PEOPLE_COUNT: 'Số người', VULNERABLE_GROUP: 'Nhóm dễ tổn thương', RESOURCE: 'Vật tư cần',
};

/** Bản dành cho admin: chỉ nêu kết quả cần kiểm tra, không có chi tiết kỹ thuật. */
export function DetectionSummary({ result }: { result: any }) {
  if (!result) return null;
  if (result.error) return <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-900">{result.error}</p>;
  const found = Object.keys(ENTITY_NAMES)
    .map((kind) => ({ kind, texts: [...new Set((result.entities || []).filter((e: any) => e.label === kind).map((e: any) => e.text))] }))
    .filter(({ texts }) => texts.length > 0);
  return <section className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm">
    <h3 className="font-semibold">Gợi ý tự động, cần kiểm tra</h3>
    {typeof result.is_request === 'boolean' && <p>{result.is_request ? 'Có vẻ là yêu cầu hỗ trợ' : 'Có vẻ không phải yêu cầu hỗ trợ'}{result.request_score != null && ` (điểm ${(result.request_score * 100).toFixed(0)}/100)`}</p>}
    {result.needs?.length > 0 && <p>Nhu cầu: {result.needs.map((n: string) => NEED_NAMES[n] || n).join(', ')}</p>}
    {found.map(({ kind, texts }) => <p key={kind}>{ENTITY_NAMES[kind]}: {texts.join('; ')}</p>)}
  </section>;
}

export default function ModelResults({ result }: { result: any }) {
  if (!result) return null;
  if (result.error) return <p role="alert" className="rounded-lg bg-amber-50 p-3 text-amber-900">{result.error}</p>;
  return <div className="space-y-4 text-sm" aria-live="polite">
    <div className="flex flex-wrap gap-3 text-xs text-slate-500">
      {result.elapsed_ms != null && <span>Thời gian: {(result.elapsed_ms / 1000).toFixed(2)} giây (gồm nạp model lần đầu)</span>}
      {result.chunks?.length > 1 && <span>Bài được phân tích thành {result.chunks.length} đoạn, giữ toàn bộ nội dung.</span>}
    </div>
    {result.decision_source && (
      <div className={`rounded-xl border p-4 text-sm ${
        result.decision_source === 'MODEL' 
          ? 'border-emerald-300 bg-emerald-50 text-emerald-950' 
          : result.decision_source === 'RULE_FALLBACK'
          ? 'border-amber-300 bg-amber-50 text-amber-950'
          : 'border-rose-300 bg-rose-50 text-rose-950'
      }`}>
        <div className="flex items-center justify-between font-bold">
          <span>
            {result.decision_source === 'MODEL' && '🤖 NGUỒN QUYẾT ĐỊNH: MODEL PHOBERT'}
            {result.decision_source === 'RULE_FALLBACK' && '🛡️ NGUỒN QUYẾT ĐỊNH: RULE FALLBACK (CỨU NGUY)'}
            {result.decision_source === 'RULE_FILTER' && '⛔ NGUỒN QUYẾT ĐỊNH: RULE CHẶN LỌC (TỪ THIỆN / BÁN HÀNG)'}
          </span>
          <span className="text-xs font-semibold px-2 py-0.5 rounded bg-white/70 border border-current">
            {result.decision_source === 'MODEL' ? 'Thuần AI (PhoBERT)' : 'Rule Can Thiệp'}
          </span>
        </div>
        <p className="mt-1.5 text-xs leading-relaxed">{result.decision_detail}</p>
        {result.raw_model_score != null && result.decision_source !== 'MODEL' && (
          <div className="mt-2 text-xs font-mono bg-white/60 p-2 rounded border border-black/5">
            📌 <b>Điểm PhoBERT gốc:</b> {(result.raw_model_score * 100).toFixed(1)}% | <b>PhoBERT dự đoán gốc:</b> {result.raw_model_is_request ? 'CÓ yêu cầu cứu trợ' : 'KHÔNG yêu cầu cứu trợ'}
          </div>
        )}
      </div>
    )}
    {typeof result.is_request === 'boolean' && <section className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3">
      <h3 className="font-semibold">Model A · Nhận diện yêu cầu và nhu cầu</h3>
      <p>{result.is_request ? 'Có yêu cầu hỗ trợ' : 'Không nhận diện yêu cầu hỗ trợ'} · Điểm mô hình: {(result.request_score * 100).toFixed(1)}%</p>
      <p>Nhu cầu: {result.needs?.length ? result.needs.map((n: string) => NEED_NAMES[n] || n).join(', ') : 'Chưa xác định'}</p>
      <div className="grid grid-cols-2 gap-2">
        {Object.entries(result.need_scores || {}).map(([name, score]) => <div key={name} className="rounded border bg-white p-2">
          {NEED_NAMES[name] || name}: {(Number(score) * 100).toFixed(1)}%
        </div>)}
      </div>
      <p className="text-xs text-slate-500">Các điểm trên là điểm dự đoán, không phải độ chính xác đã kiểm chứng.</p>
    </section>}
    {Array.isArray(result.entities) && <section className="rounded-xl border border-violet-200 bg-violet-50/40 p-4 space-y-3">
      <h3 className="font-semibold">Model B · Thông tin trích xuất</h3>
      {!result.entities.length ? <p>Không trích xuất được thông tin thuộc bốn loại nhãn.</p> : <div className="overflow-x-auto">
        <table className="w-full text-left"><thead><tr><th className="py-2">Loại thông tin</th><th>Cụm từ</th><th>Vị trí ký tự</th></tr></thead>
          <tbody>{result.entities.map((e: any, i: number) => <tr key={`${e.start}-${i}`} className="border-t border-violet-100">
            <td className="py-2 pr-3">{ENTITY_NAMES[e.label] || e.label}</td><td className="pr-3 font-medium">{e.text}</td><td>{e.start}–{e.end}</td>
          </tr>)}</tbody></table>
      </div>}
      <p className="text-xs text-slate-500">Vị trí tính từ 0 trong văn bản đã chuẩn hóa; ký tự kết thúc không nằm trong cụm.</p>
    </section>}
    {result.evaluation_domains?.includes('synthetic') && <p className="text-xs text-amber-800">Model hiện được đánh giá trên dữ liệu tổng hợp. Cần kiểm tra kết quả trước khi sử dụng.</p>}
    <details className="text-xs text-slate-500"><summary className="cursor-pointer">Phiên bản và kết quả đầy đủ</summary>
      <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words">{JSON.stringify(result, null, 2)}</pre>
    </details>
  </div>;
}
