import { useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

export function PairChevron({ up = false }: { up?: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden
      className={`size-[18px] shrink-0 text-ink/75 transition-transform duration-200 ${up ? "rotate-180" : ""}`}
    >
      <path
        d="M4.2 7.3 10 13.1 15.8 7.3"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PairFlyout({
  open,
  anchor,
  children,
}: {
  open: boolean;
  anchor: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const [box, setBox] = useState<{ top: number; left: number; maxH: number } | null>(null);
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = anchor.current?.getBoundingClientRect();
      if (!rect) return;
      const width = 208;
      const gap = 4;
      const margin = 8;
      let left = rect.left;
      if (left + width > window.innerWidth - margin) left = window.innerWidth - margin - width;
      if (left < margin) left = margin;
      const below = window.innerHeight - rect.bottom - gap - margin;
      const above = rect.top - gap - margin;
      const down = below >= 160 || below >= above;
      const maxH = Math.max(160, Math.min(down ? below : above, 512));
      const top = down ? rect.bottom + gap : Math.max(margin, rect.top - gap - maxH);
      setBox({ top, left, maxH });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, anchor]);
  if (!open || !box || typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fixed z-[80] w-52 touch-pan-y overflow-y-auto overscroll-contain border border-gold bg-card shadow-plate"
      style={{ top: box.top, left: box.left, maxHeight: box.maxH }}
    >
      {children}
    </div>,
    document.body,
  );
}
