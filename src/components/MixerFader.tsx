import React, { useCallback, useRef } from 'react';
import { clamp, formatDb } from '../utils/audioUtils';

export interface MixerFaderProps {
  label: string;
  volumeDb: number;
  minDb?: number;
  maxDb?: number;
  onChangeDb: (db: number) => void;
  muted: boolean;
  onToggleMute: () => void;
  solo?: boolean;
  onToggleSolo?: () => void;
  accentColor?: string;
  isMaster?: boolean;
  /** Compact height mode for side-by-side desktop console */
  compact?: boolean;
  selected?: boolean;
  onSelect?: () => void;
  /** Optional level meter hint [0..1] for illuminated track glow */
  peakHint?: number;
}

const SCALE_TICKS = [12, 6, 0, -6, -12, -24, -40];

export const MixerFader: React.FC<MixerFaderProps> = ({
  label,
  volumeDb,
  minDb = -40,
  maxDb = 12,
  onChangeDb,
  muted,
  onToggleMute,
  solo = false,
  onToggleSolo,
  accentColor = '#22c55e',
  isMaster = false,
  compact = false,
  selected = false,
  onSelect,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef<number | null>(null);
  const lastTapRef = useRef<number>(0);

  const trackHeight = compact ? 136 : 196;
  const range = maxDb - minDb;
  const norm = clamp((volumeDb - minDb) / range, 0, 1);

  const valueFromClientY = useCallback(
    (clientY: number) => {
      const el = trackRef.current;
      if (!el) return volumeDb;
      const rect = el.getBoundingClientRect();
      const ratio = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
      let nextDb = minDb + ratio * range;
      // Soft magnetic detent around 0 dB
      if (Math.abs(nextDb) <= 0.7) {
        nextDb = 0;
      }
      return clamp(Number(nextDb.toFixed(1)), minDb, maxDb);
    },
    [minDb, maxDb, range, volumeDb],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    onSelect?.();

    const now = performance.now();
    if (e.pointerType === 'touch' && now - lastTapRef.current < 320) {
      lastTapRef.current = 0;
      onChangeDb(0);
      return;
    }
    lastTapRef.current = now;

    e.currentTarget.setPointerCapture(e.pointerId);
    draggingRef.current = e.pointerId;
    onChangeDb(valueFromClientY(e.clientY));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current !== e.pointerId) return;
    e.preventDefault();
    onChangeDb(valueFromClientY(e.clientY));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (draggingRef.current !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    draggingRef.current = null;
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.5 : 1.5;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      onChangeDb(clamp(Number((volumeDb + step).toFixed(1)), minDb, maxDb));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      onChangeDb(clamp(Number((volumeDb - step).toFixed(1)), minDb, maxDb));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onChangeDb(0);
    }
  };

  const fillGradient = muted
    ? 'linear-gradient(to top, #3f3f46, #52525b)'
    : 'linear-gradient(to top, #10b981 0%, #22c55e 52%, #f59e0b 78%, #ef4444 100%)';

  return (
    <div
      onClick={() => onSelect?.()}
      className={`flex flex-col items-center rounded-xl border px-2.5 py-2.5 transition-colors select-none shrink-0 ${
        isMaster ? 'w-[84px]' : 'w-[76px]'
      } ${
        selected
          ? 'bg-[#1d1d25] border-white/20'
          : isMaster
            ? 'bg-[#181417] border-rose-500/25'
            : 'bg-[#141419] border-white/[0.065]'
      }`}
    >
      {/* Top channel indicator bar */}
      <div
        className="w-8 h-0.5 rounded-full mb-1.5"
        style={{ backgroundColor: isMaster ? '#ef4444' : muted ? '#52525b' : accentColor }}
      />

      {/* Label */}
      <div
        className={`text-[10px] font-bold tracking-wide truncate max-w-full mb-1.5 ${
          isMaster ? 'text-rose-300' : 'text-zinc-200'
        }`}
        title={label}
      >
        {label}
      </div>

      {/* Live dB badge */}
      <div
        className={`font-mono-tabular text-[10px] font-semibold px-1.5 py-0.5 rounded bg-[#0c0c10] border mb-2 min-w-[46px] text-center ${
          volumeDb > 0.1 && !muted
            ? 'border-amber-500/40 text-amber-300'
            : 'border-white/[0.07] text-zinc-200'
        }`}
      >
        {formatDb(volumeDb)} dB
      </div>

      {/* Fader slot + scale */}
      <div className="relative flex items-center justify-center w-full mb-2.5" style={{ height: trackHeight }}>
        {/* dB tick labels on left */}
        <div className="absolute left-0 inset-y-0 flex flex-col justify-between pointer-events-none pr-1">
          {SCALE_TICKS.filter((t) => t >= minDb && t <= maxDb).map((tick) => {
            const tickPct = ((maxDb - tick) / range) * 100;
            return (
              <span
                key={tick}
                className={`font-mono-tabular text-[8px] leading-none absolute left-0 -translate-y-1/2 ${
                  tick === 0 ? 'text-zinc-200 font-bold' : 'text-zinc-500'
                }`}
                style={{ top: `${tickPct}%` }}
              >
                {tick === -40 ? '−∞' : tick > 0 ? `+${tick}` : tick}
              </span>
            );
          })}
        </div>

        {/* Interactive fader track */}
        <div
          ref={trackRef}
          role="slider"
          tabIndex={0}
          aria-label={`${label} volume`}
          aria-valuemin={minDb}
          aria-valuemax={maxDb}
          aria-valuenow={volumeDb}
          aria-valuetext={`${formatDb(volumeDb)} decibels`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onKeyDown={handleKeyDown}
          onDoubleClick={(e) => {
            e.stopPropagation();
            onChangeDb(0);
          }}
          className="relative ml-4 w-9 h-full flex items-center justify-center cursor-ns-resize touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 rounded"
        >
          {/* 0 dB hairline detent mark */}
          <div
            className="absolute left-0 right-0 h-px bg-white/30 pointer-events-none"
            style={{ top: `${((maxDb - 0) / range) * 100}%` }}
          />

          {/* Recessed vertical groove */}
          <div className="relative w-1.5 h-full rounded-full bg-[#09090d] shadow-[inset_0_1px_3px_rgba(0,0,0,0.9)] overflow-hidden">
            {/* Illuminated fill */}
            <div
              className="absolute left-0 right-0 bottom-0 rounded-full transition-[height] duration-75"
              style={{
                height: `${norm * 100}%`,
                background: fillGradient,
              }}
            />
          </div>

          {/* Physical metallic / crimson fader cap */}
          <div
            className="absolute left-1/2 -translate-x-1/2 translate-y-1/2 w-8 h-6 rounded-[5px] pointer-events-none border flex flex-col items-center justify-center gap-0.5 shadow-[0_3px_8px_rgba(0,0,0,0.75)]"
            style={{
              bottom: `${norm * 100}%`,
              background: isMaster
                ? 'linear-gradient(180deg, #dc2626 0%, #991b1b 48%, #7f1d1d 52%, #b91c1c 100%)'
                : 'linear-gradient(180deg, #e4e4e7 0%, #a1a1aa 48%, #71717a 52%, #d4d4d8 100%)',
              borderColor: isMaster ? 'rgba(254,202,202,0.35)' : 'rgba(255,255,255,0.45)',
            }}
          >
            <div
              className={`w-5 h-[2px] rounded-full ${
                isMaster ? 'bg-white/90' : 'bg-[#121216]/90'
              }`}
            />
          </div>
        </div>
      </div>

      {/* Silicon M / S LED buttons */}
      <div className="flex items-center gap-1.5 w-full justify-center">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleMute();
          }}
          className={`flex-1 h-7 rounded-md text-[10px] font-bold tracking-wider border transition-colors flex items-center justify-center cursor-pointer ${
            muted
              ? 'bg-rose-500/25 border-rose-400/70 text-rose-200 shadow-[0_0_8px_rgba(244,63,94,0.35)]'
              : 'silicon-btn text-zinc-400 hover:text-zinc-100'
          }`}
          title={isMaster ? 'Mute Master Output' : `Mute ${label}`}
        >
          M
        </button>

        {!isMaster && onToggleSolo && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSolo();
            }}
            className={`flex-1 h-7 rounded-md text-[10px] font-bold tracking-wider border transition-colors flex items-center justify-center cursor-pointer ${
              solo
                ? 'bg-amber-500/25 border-amber-400/70 text-amber-200 shadow-[0_0_8px_rgba(245,158,11,0.35)]'
                : 'silicon-btn text-zinc-400 hover:text-zinc-100'
            }`}
            title={`Solo ${label}`}
          >
            S
          </button>
        )}
      </div>
    </div>
  );
};
