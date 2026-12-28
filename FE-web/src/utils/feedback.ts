import type { ReactNode } from "react";

export type ToastKind = "success" | "error" | "info";
export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

export interface ConfirmOptions {
  title: string;
  message?: ReactNode;
  /** Các dòng tóm tắt để người dùng kiểm tra lại trước khi bấm xác nhận. */
  details?: { label: string; value: ReactNode }[];
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

interface FeedbackState {
  toasts: ToastItem[];
  confirm: ConfirmOptions | null;
}

const TOAST_MS: Record<ToastKind, number> = { success: 4000, info: 5000, error: 8000 };
const MAX_TOASTS = 4;

let state: FeedbackState = { toasts: [], confirm: null };
let nextId = 1;
let resolveConfirm: ((accepted: boolean) => void) | null = null;
const listeners = new Set<() => void>();

function update(patch: Partial<FeedbackState>) {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export const feedbackStore = {
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: () => state,
};

export function dismissToast(id: number) {
  update({ toasts: state.toasts.filter((item) => item.id !== id) });
}

function show(kind: ToastKind, message: string) {
  const id = nextId++;
  // Cùng một thông báo bấm nhiều lần thì chỉ giữ bản mới nhất.
  const others = state.toasts.filter((item) => item.message !== message || item.kind !== kind);
  update({ toasts: [...others, { id, kind, message }].slice(-MAX_TOASTS) });
  setTimeout(() => dismissToast(id), TOAST_MS[kind]);
}

export const toast = {
  success: (message: string) => show("success", message),
  error: (message: string) => show("error", message),
  info: (message: string) => show("info", message),
};

/** Mở hộp xác nhận chung; trả về true khi người dùng đồng ý. */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  resolveConfirm?.(false);
  return new Promise((resolve) => {
    resolveConfirm = resolve;
    update({ confirm: options });
  });
}

export function settleConfirm(accepted: boolean) {
  const resolve = resolveConfirm;
  resolveConfirm = null;
  update({ confirm: null });
  resolve?.(accepted);
}
