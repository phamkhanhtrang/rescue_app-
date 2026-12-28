import { useEffect, useRef, type ReactNode } from "react";

interface ModalDialogProps {
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}

/** Thẻ <dialog> gốc: luôn nằm trên các modal khác, giữ focus bên trong và đóng được bằng Esc. */
export default function ModalDialog({ labelledBy, onClose, children, wide }: ModalDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className={`!m-auto w-[calc(100%-2rem)] ${wide ? "max-w-2xl" : "max-w-md"} rounded-card border border-slate-200 bg-white p-0 text-slate-900 shadow-xl backdrop:bg-black/50`}
    >
      {children}
    </dialog>
  );
}
