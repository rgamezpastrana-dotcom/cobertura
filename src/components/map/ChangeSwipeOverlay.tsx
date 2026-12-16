import { useCallback, useEffect, useRef } from 'react';
import { MoveHorizontal } from 'lucide-react';
import { useAnalysis } from '../../context/AnalysisContext';

interface ChangeSwipeOverlayProps {
  containerRef: React.RefObject<HTMLDivElement | null>;
}

export function ChangeSwipeOverlay({ containerRef }: ChangeSwipeOverlayProps) {
  const { changeResult, swipePosition, setSwipePosition } = useAnalysis();
  const draggingRef = useRef(false);

  const updateFromClientX = useCallback(
    (clientX: number) => {
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      setSwipePosition(Math.max(4, Math.min(96, pct)));
    },
    [containerRef, setSwipePosition]
  );

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      e.preventDefault();
      updateFromClientX(e.clientX);
    };
    const handleTouchMove = (e: TouchEvent) => {
      if (!draggingRef.current || e.touches.length === 0) return;
      updateFromClientX(e.touches[0].clientX);
    };
    const handleEnd = () => {
      draggingRef.current = false;
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleEnd);
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', handleEnd);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleEnd);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleEnd);
    };
  }, [updateFromClientX]);

  if (!changeResult) return null;

  return (
    <div
      className="pointer-events-none absolute inset-0 z-[405] select-none"
      aria-label="Deslizador interactivo de comparación temporal antes y después"
    >
      {/* Top T1 / T2 labels */}
      <div className="pointer-events-none absolute left-3 top-3 border border-[#1B4332] bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-[#1B4332] shadow-xs">
        <span className="font-mono text-[10px] text-[#6C7D72]">ANTES (T1) · </span>
        {changeResult.t1Label}
      </div>

      <div className="pointer-events-none absolute right-14 top-3 border border-[#7A542E] bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-[#6E4518] shadow-xs">
        <span className="font-mono text-[10px] text-[#7A542E]">DESPUÉS (T2) · </span>
        {changeResult.t2Label}
      </div>

      {/* Vertical Divider Line + Handle */}
      <div
        className="pointer-events-none absolute inset-y-0"
        style={{ left: `${swipePosition}%` }}
      >
        <div className="h-full w-0.5 -translate-x-1/2 bg-[#1B4332] shadow-[0_0_0_1px_rgba(255,255,255,0.85)]" />

        <button
          type="button"
          aria-label="Arrastrar divisor antes y después"
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            draggingRef.current = true;
          }}
          onTouchStart={(e) => {
            e.stopPropagation();
            draggingRef.current = true;
          }}
          className="pointer-events-auto absolute top-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center border-2 border-[#1B4332] bg-white text-[#1B4332] shadow-md transition-colors hover:bg-[#E6F0EA]"
        >
          <MoveHorizontal className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
