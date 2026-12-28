/**
 * Âm báo SOS mới. Trình duyệt chỉ cho phát tiếng sau khi người dùng đã bấm vào trang,
 * nên AudioContext được mở ở lần bấm/gõ phím đầu tiên.
 */
const STORAGE_KEY = "sos_alert_sound";

let context: AudioContext | null = null;
let state = { enabled: localStorage.getItem(STORAGE_KEY) !== "off", unlocked: false };
const listeners = new Set<() => void>();

function update(patch: Partial<typeof state>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export const alertSoundStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: () => state,
};

async function unlock() {
  try {
    context ??= new AudioContext();
    await context.resume();
    const unlocked = context.state === "running";
    if (unlocked !== state.unlocked) update({ unlocked });
  } catch {
    // Trình duyệt không hỗ trợ âm thanh: vẫn còn thông báo trên màn hình.
  }
}

/** Gắn một lần ở khung trang admin; trả về hàm gỡ. */
export function listenForAudioUnlock() {
  const handle = () => {
    if (context?.state !== "running") void unlock();
  };
  // Dùng click thay vì pointerdown: mở khóa làm dòng nhắc trong popup biến mất, nếu xảy ra
  // lúc đang nhấn thì nút "Xem ngay" trượt khỏi con trỏ và cú bấm bị mất.
  window.addEventListener("click", handle, true);
  window.addEventListener("keydown", handle, true);
  return () => {
    window.removeEventListener("click", handle, true);
    window.removeEventListener("keydown", handle, true);
  };
}

export function playAlertSound() {
  if (!state.enabled || context?.state !== "running") return;
  [880, 660, 880].forEach((frequency, index) => {
    const start = context!.currentTime + index * 0.22;
    const oscillator = context!.createOscillator();
    const gain = context!.createGain();
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
    oscillator.connect(gain).connect(context!.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.21);
  });
}

/** Bật thì phát thử một lần để admin biết âm lượng. */
export async function setAlertSound(enabled: boolean) {
  localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
  update({ enabled });
  if (!enabled) return;
  await unlock();
  playAlertSound();
}
