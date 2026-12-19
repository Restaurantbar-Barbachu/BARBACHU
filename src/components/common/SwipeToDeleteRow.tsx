import React, { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import {
  SWIPE_DIRECTION_LOCK_PX,
  SWIPE_REVEAL_WIDTH,
  computeSwipeOffset,
  resolveSwipeRelease,
} from '../../utils/swipeGesture';

interface SwipeToDeleteRowProps {
  itemName: string;
  onDelete: () => void;
  disabled?: boolean;
  deleteLabel?: string;
  className?: string;
  children: React.ReactNode;
}

export const SwipeToDeleteRow: React.FC<SwipeToDeleteRowProps> = ({
  itemName,
  onDelete,
  disabled = false,
  deleteLabel = 'Eliminar',
  className = '',
  children,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [offsetX, setOffsetX] = useState<number>(0);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isRemoving, setIsRemoving] = useState<boolean>(false);

  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastTime: number;
    initialOffset: number;
    axisLock: 'none' | 'x' | 'y';
    velocity: number;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastTime: 0,
    initialOffset: 0,
    axisLock: 'none',
    velocity: 0,
  });

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    if (disabled) {
      setOffsetX(0);
      setIsDragging(false);
    }
  }, [disabled]);

  const triggerDelete = () => {
    if (disabled || isRemoving) return;
    setIsRemoving(true);
    setOffsetX(-320);
    const delay = prefersReducedMotion ? 0 : 170;
    window.setTimeout(() => {
      onDelete();
      // Reset in case caller cancels deletion (e.g. PIN confirmation dismissed)
      setIsRemoving(false);
      setOffsetX(0);
    }, delay);
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (disabled || isRemoving || e.touches.length !== 1) return;
    const touch = e.touches[0];
    dragRef.current = {
      active: true,
      startX: touch.clientX,
      startY: touch.clientY,
      lastX: touch.clientX,
      lastTime: performance.now(),
      initialOffset: offsetX,
      axisLock: 'none',
      velocity: 0,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state.active || disabled || isRemoving || e.touches.length !== 1) return;
    const touch = e.touches[0];
    const dx = touch.clientX - state.startX;
    const dy = touch.clientY - state.startY;

    if (state.axisLock === 'none') {
      if (Math.abs(dx) < SWIPE_DIRECTION_LOCK_PX && Math.abs(dy) < SWIPE_DIRECTION_LOCK_PX) {
        return;
      }
      if (Math.abs(dy) >= Math.abs(dx)) {
        state.axisLock = 'y';
        state.active = false;
        return;
      }
      // Don't start horizontal open if closed and swiping right
      if (state.initialOffset === 0 && dx > 0) {
        state.axisLock = 'y';
        state.active = false;
        return;
      }
      state.axisLock = 'x';
      setIsDragging(true);
    }

    if (state.axisLock === 'x') {
      const now = performance.now();
      const dt = Math.max(1, now - state.lastTime);
      state.velocity = (touch.clientX - state.lastX) / dt;
      state.lastX = touch.clientX;
      state.lastTime = now;
      setOffsetX(computeSwipeOffset(dx, state.initialOffset));
    }
  };

  const handleTouchEnd = () => {
    const state = dragRef.current;
    if (!state.active && !isDragging) return;
    const wasHorizontal = state.axisLock === 'x';
    state.active = false;
    state.axisLock = 'none';
    setIsDragging(false);

    if (!wasHorizontal) return;

    const width = containerRef.current?.offsetWidth || 320;
    const outcome = resolveSwipeRelease(offsetX, state.velocity, width);
    if (outcome === 'delete') {
      triggerDelete();
    } else if (outcome === 'open') {
      setOffsetX(-SWIPE_REVEAL_WIDTH);
    } else {
      setOffsetX(0);
    }
  };

  const isRevealed = offsetX < -4;

  return (
    <div
      ref={containerRef}
      className={`relative overflow-hidden rounded-2xl ${className}`}
      data-swipe-row="true"
    >
      {/* Revealed destructive tray behind row */}
      <div
        className={`absolute inset-y-0 right-0 flex items-stretch justify-end bg-[#e05252] transition-opacity duration-150 ${
          isRevealed ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden={!isRevealed}
      >
        <button
          type="button"
          onClick={triggerDelete}
          disabled={disabled}
          aria-label={`${deleteLabel} ${itemName}`}
          className="min-w-[88px] min-h-[44px] px-3 flex flex-col items-center justify-center gap-1 bg-[#e05252] hover:bg-[#c93b3b] active:bg-[#b53232] text-white text-[11px] font-bold transition-colors"
        >
          <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{deleteLabel}</span>
        </button>
      </div>

      {/* Sliding foreground content */}
      <div
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        onClickCapture={(e) => {
          if (offsetX <= -40 && !isDragging) {
            e.preventDefault();
            e.stopPropagation();
            setOffsetX(0);
          }
        }}
        className={`relative z-10 bg-[#141518] rounded-2xl touch-pan-y will-change-transform ${
          isDragging || prefersReducedMotion
            ? ''
            : 'transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]'
        }`}
        style={{
          transform: `translate3d(${offsetX}px, 0, 0)`,
          opacity: isRemoving ? 0 : 1,
        }}
      >
        {children}
      </div>
    </div>
  );
};
