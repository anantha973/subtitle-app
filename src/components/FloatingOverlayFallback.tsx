import React, { useRef, useState } from "react";
import { GripHorizontal, X } from "lucide-react";

export interface SubtitleItem {
  id: number;
  de: string;
  en: string;
  latency_ms: number;
  time: string;
}

interface FloatingOverlayFallbackProps {
  visibleItems: SubtitleItem[];
  fontSize: number;
  showHistory5: boolean;
  blurEnglish: boolean;
  statusKind: "idle" | "loading" | "listening" | "transcribing" | "error";
  statusText: string;
  onFontDelta: (delta: number) => void;
  onToggleHistory: () => void;
  onToggleBlur: () => void;
  onClose: () => void;
}

export const FloatingOverlayFallback: React.FC<FloatingOverlayFallbackProps> = ({
  visibleItems,
  fontSize,
  showHistory5,
  blurEnglish,
  statusKind,
  statusText,
  onFontDelta,
  onToggleHistory,
  onToggleBlur,
  onClose,
}) => {
  const [position, setPosition] = useState({ x: 32, y: 32 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: position.x,
      origY: position.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPosition({
      x: Math.max(12, dragRef.current.origX - dx),
      y: Math.max(12, dragRef.current.origY - dy),
    });
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const statusDotClass =
    statusKind === "listening"
      ? "bg-emerald-500"
      : statusKind === "transcribing" || statusKind === "loading"
        ? "bg-amber-500"
        : statusKind === "error"
          ? "bg-red-500"
          : "bg-slate-500";

  const enSize = Math.max(13, Math.round(fontSize * 0.72));

  return (
    <div
      style={{
        right: `${position.x}px`,
        bottom: `${position.y}px`,
        backdropFilter: "blur(14px)",
        WebkitBackdropFilter: "blur(14px)",
      }}
      className="fixed z-50 w-[min(640px,calc(100vw-24px))] rounded-xl border border-white/12 bg-[#0b0e14]/82 shadow-2xl overflow-hidden"
      role="dialog"
      aria-label="Floating Subtitle Window"
    >
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-white/8 bg-white/[0.02] cursor-grab active:cursor-grabbing select-none"
      >
        <div className="flex items-center gap-2 min-w-0 text-xs text-slate-400">
          <GripHorizontal className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass}`} />
          <span className="truncate">{statusText}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onFontDelta(-2)}
            className="px-2 py-1 text-[11px] font-medium rounded-md border border-white/10 bg-white/[0.05] text-slate-200 hover:bg-white/10 transition-colors whitespace-nowrap"
          >
            A−
          </button>
          <button
            type="button"
            onClick={() => onFontDelta(2)}
            className="px-2 py-1 text-[11px] font-medium rounded-md border border-white/10 bg-white/[0.05] text-slate-200 hover:bg-white/10 transition-colors whitespace-nowrap"
          >
            A+
          </button>
          <button
            type="button"
            onClick={onToggleHistory}
            className={`px-2 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
              showHistory5
                ? "border-blue-500/50 bg-blue-500/20 text-blue-300"
                : "border-white/10 bg-white/[0.05] text-slate-300 hover:bg-white/10"
            }`}
          >
            5 Lines
          </button>
          <button
            type="button"
            onClick={onToggleBlur}
            className={`px-2 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
              blurEnglish
                ? "border-blue-500/50 bg-blue-500/20 text-blue-300"
                : "border-white/10 bg-white/[0.05] text-slate-300 hover:bg-white/10"
            }`}
          >
            Blur EN
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close floating subtitle window"
            className="p-1 text-slate-400 hover:text-white rounded-md hover:bg-white/10 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="max-h-64 overflow-y-auto px-5 py-4 space-y-3">
        {visibleItems.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">
            Waiting for German speech — start the live preview or tab capture to see frosted
            subtitles here.
          </div>
        ) : (
          visibleItems.map((item, idx) => {
            const isLatest = idx === visibleItems.length - 1;
            return (
              <div key={item.id} className={isLatest ? "opacity-100" : "opacity-45"}>
                <p
                  className="font-display font-semibold text-[#F8FAFC] leading-snug tracking-[0.01em]"
                  style={{ fontSize: `${isLatest ? fontSize : Math.max(14, fontSize - 5)}px` }}
                >
                  {item.de}
                </p>
                <p
                  title={blurEnglish ? "Hover to reveal English translation" : undefined}
                  className={`mt-1 text-[#A3B1C6] leading-relaxed transition-[filter,opacity] duration-150 ${
                    blurEnglish
                      ? "blur-[7px] opacity-60 hover:blur-none hover:opacity-100 select-none cursor-pointer"
                      : ""
                  }`}
                  style={{ fontSize: `${isLatest ? enSize : Math.max(12, enSize - 3)}px` }}
                >
                  {item.en}
                </p>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
