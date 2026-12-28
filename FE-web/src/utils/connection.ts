/** Trạng thái kết nối máy chủ, suy ra từ kết quả các lần gọi API định kỳ của web admin. */
export type ConnectionStatus = "checking" | "online" | "offline";

let status: ConnectionStatus = "checking";
const listeners = new Set<() => void>();

function set(next: ConnectionStatus) {
  if (next === status) return;
  status = next;
  listeners.forEach((listener) => listener());
}

export const connectionStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: () => status,
};

export const reportReachable = () => set("online");

/** Chỉ coi là mất kết nối khi không nhận được phản hồi, hoặc cổng báo máy chủ không chạy. */
export function reportRequestError(error: any) {
  if (error?.code === "ERR_CANCELED") return;
  const httpStatus = error?.response?.status;
  if (httpStatus) {
    set([502, 503, 504].includes(httpStatus) ? "offline" : "online");
    return;
  }
  // Lệnh ghi như quét tin có thể chạy lâu hơn hạn chờ dù máy chủ vẫn sống.
  if (error?.code === "ECONNABORTED" && String(error.config?.method).toLowerCase() !== "get") return;
  if (error?.config) set("offline");
}
