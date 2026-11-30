import React, { useEffect, useRef, useState } from "react";
import { MoreVertical } from "lucide-react";

export interface ActionMenuItem {
  key: string;
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  dividerBefore?: boolean;
}

interface ActionMenuProps {
  items: ActionMenuItem[];
  menuWidthClass?: string;
  title?: string;
}

/**
 * Menu thao tác dạng nút 3 chấm dùng định vị fixed để không bị cắt bởi overflow-x-auto.
 */
export default function ActionMenu({
  items,
  menuWidthClass = "w-48",
  title = "Thao tác",
}: ActionMenuProps) {
  const [pos, setPos] = useState<{ top: number; right: number; openUp: boolean } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    const handleMouseDown = (e: MouseEvent) => {
      if (containerRef.current?.contains(e.target as Node)) return;
      close();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [pos]);

  const handleToggle = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (pos) {
      setPos(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const openUp = window.innerHeight - rect.bottom < 220;
    setPos({
      top: openUp ? rect.top - 6 : rect.bottom + 6,
      right: window.innerWidth - rect.right,
      openUp,
    });
  };

  if (items.length === 0) return null;

  return (
    <div ref={containerRef} className="inline-block relative">
      <button
        type="button"
        onClick={handleToggle}
        className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
        title={title}
        aria-label={title}
      >
        <MoreVertical className="w-4 h-4" />
      </button>

      {pos && (
        <div
          style={{
            position: "fixed",
            top: pos.top,
            right: pos.right,
            transform: pos.openUp ? "translateY(-100%)" : undefined,
          }}
          className={`z-[9999] ${menuWidthClass} bg-white rounded-2xl shadow-xl border border-slate-100 py-1.5 text-left`}
        >
          {items.map((item) => (
            <React.Fragment key={item.key}>
              {item.dividerBefore && <div className="my-1 border-t border-slate-100" />}
              <button
                type="button"
                disabled={item.disabled}
                onClick={(e) => {
                  e.stopPropagation();
                  setPos(null);
                  item.onClick();
                }}
                className={`w-full px-4 py-2 text-xs font-bold flex items-center gap-2.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  item.className || "text-slate-700 hover:bg-slate-50"
                }`}
              >
                {item.icon && <span className="shrink-0">{item.icon}</span>}
                <span>{item.label}</span>
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

