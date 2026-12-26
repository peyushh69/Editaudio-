import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Combine,
  Lock,
  Minus,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import type { CutRange, ReviewLoop, Track } from '../types/studio';
import {
  TRACK_PALETTES,
  clamp,
  dbToGain,
  extractMinimapPeaks,
  formatDb,
  formatTimeHundredths,
  formatTimeRuler,
  getTrackPeakDb,
} from '../utils/audioUtils';
import { ClipWaveformSlice } from './ClipWaveformSlice';

export interface TimelineProps {
  tracks: Track[];
  durationSec: number;
  playheadSec: number;
  selectedTrackId: string | null;
  selectedClipId: string | null;
  cutRange: CutRange | null;
  reviewLoop: ReviewLoop | null;
  isDecoding: boolean;
  onSeek: (sec: number) => void;
  onSelectTrack: (trackId: string) => void;
  onSelectClip: (trackId: string, clipId: string) => void;
  onToggleTrackMute: (trackId: string) => void;
  onToggleTrackSolo: (trackId: string) => void;
  onRemoveTrack: (trackId: string) => void;
  onChangeCutRange: (range: CutRange | null) => void;
  onMarkIn: () => void;
  onMarkOut: () => void;
  onChopAndJoin: () => void;
  onSplit: () => void;
  onDeleteClipAndJoin: () => void;
  onJoinAll: () => void;
  onRemoveSilence: () => void;
  onToggleReviewLoop: () => void;
  onSetReviewLoopDuration: (dur: 2 | 5 | 10) => void;
  onSaveCutUnlock: () => void;
  onAutoLevel: () => void;
}

const RULER_STEPS = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60];
const TRACK_HEIGHT = 86;
const RULER_HEIGHT = 30;
const TRACK_HEADER_WIDTH_MOBILE = 88;
const TRACK_HEADER_WIDTH_DESKTOP = 148;
const DB_GUTTER_WIDTH = 44;

function pickRulerStep(pxPerSec: number): { major: number; minor: number; hundredths: boolean } {
  const minMajorPx = 76;
  for (const step of RULER_STEPS) {
    if (step * pxPerSec >= minMajorPx) {
      const minor = step <= 0.1 ? step / 2 : step <= 1 ? step / 4 : step / 5;
      return { major: step, minor, hundredths: step < 1 };
    }
  }
  return { major: 60, minor: 15, hundredths: false };
}

export const Timeline: React.FC<TimelineProps> = ({
  tracks,
  durationSec,
  playheadSec,
  selectedTrackId,
  selectedClipId,
  cutRange,
  reviewLoop,
  isDecoding,
  onSeek,
  onSelectTrack,
  onSelectClip,
  onToggleTrackMute,
  onToggleTrackSolo,
  onRemoveTrack,
  onChangeCutRange,
  onMarkIn,
  onMarkOut,
  onChopAndJoin,
  onSplit,
  onDeleteClipAndJoin,
  onJoinAll,
  onRemoveSilence,
  onToggleReviewLoop,
  onSetReviewLoopDuration,
  onSaveCutUnlock,
  onAutoLevel,
}) => {
  const outerContainerRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const minimapRef = useRef<HTMLDivElement | null>(null);

  const [containerWidth, setContainerWidth] = useState(640);
  const [scrollLeftPx, setScrollLeftPx] = useState(0);
  const [zoomPxPerSec, setZoomPxPerSec] = useState<number | null>(null); // null = Fit

  // Desktop vs mobile track header width
  const isCompactHeader = containerWidth < 680;
  const headerWidth = isCompactHeader ? TRACK_HEADER_WIDTH_MOBILE : TRACK_HEADER_WIDTH_DESKTOP;
  const viewportWidthPx = Math.max(120, containerWidth - headerWidth - DB_GUTTER_WIDTH);

  const safeDuration = Math.max(durationSec, 1);
  const minPxPerSec = viewportWidthPx / safeDuration;
  const maxPxPerSec = Math.max(1200, minPxPerSec * 250);
  const pxPerSec = zoomPxPerSec === null ? minPxPerSec : clamp(zoomPxPerSec, minPxPerSec, maxPxPerSec);
  const contentWidthPx = Math.max(viewportWidthPx, Math.ceil(safeDuration * pxPerSec));

  // Logarithmic slider normalization [0..1]
  const logMin = Math.log(Math.max(0.01, minPxPerSec));
  const logMax = Math.log(Math.max(0.02, maxPxPerSec));
  const zoomSliderVal = logMax > logMin ? clamp((Math.log(pxPerSec) - logMin) / (logMax - logMin), 0, 1) : 0;

  // Stability-guarded ResizeObserver (uses getBoundingClientRect().width inside rAF, >= 2px guard)
  useEffect(() => {
    const el = outerContainerRef.current;
    if (!el) return;
    let rafId = 0;

    const measure = () => {
      rafId = 0;
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) {
        setContainerWidth((prev) => (Math.abs(prev - next) >= 2 ? next : prev));
      }
    };

    measure();
    const ro = new ResizeObserver(() => {
      if (!rafId) {
        rafId = requestAnimationFrame(measure);
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  // rAF-throttled scroll handler (>= 1px guard)
  const scrollRafRef = useRef(0);
  const handleScroll = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (scrollRafRef.current) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      const next = Math.round(el.scrollLeft);
      setScrollLeftPx((prev) => (Math.abs(prev - next) >= 1 ? next : prev));
    });
  }, []);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  // Apply zoom anchored on reviewLoop center or playhead so the exact spot stays centered
  const applyZoom = useCallback(
    (nextPxPerSec: number | null) => {
      const scrollEl = scrollContainerRef.current;
      const anchorSec = reviewLoop ? reviewLoop.centerSec : playheadSec;

      if (nextPxPerSec === null) {
        setZoomPxPerSec(null);
        if (scrollEl) {
          requestAnimationFrame(() => {
            scrollEl.scrollLeft = 0;
            setScrollLeftPx(0);
          });
        }
        return;
      }

      const clampedNext = clamp(nextPxPerSec, minPxPerSec, maxPxPerSec);
      const oldAnchorOffset = scrollEl ? anchorSec * pxPerSec - scrollEl.scrollLeft : viewportWidthPx / 2;
      const keepOffset = clamp(oldAnchorOffset, viewportWidthPx * 0.15, viewportWidthPx * 0.85);

      setZoomPxPerSec(clampedNext);

      if (scrollEl) {
        requestAnimationFrame(() => {
          const targetScroll = Math.max(0, anchorSec * clampedNext - keepOffset);
          scrollEl.scrollLeft = targetScroll;
          setScrollLeftPx(Math.round(targetScroll));
        });
      }
    },
    [reviewLoop, playheadSec, minPxPerSec, maxPxPerSec, pxPerSec, viewportWidthPx],
  );

  // Auto-follow playhead slightly when zoomed in and playing outside viewport (only when not scrubbing)
  const autoScrollOnSeek = useCallback(
    (sec: number) => {
      const el = scrollContainerRef.current;
      if (!el || zoomPxPerSec === null) return;
      const x = sec * pxPerSec;
      const pad = viewportWidthPx * 0.15;
      if (x < el.scrollLeft + 8 || x > el.scrollLeft + viewportWidthPx - pad) {
        const next = Math.max(0, x - viewportWidthPx * 0.35);
        el.scrollLeft = next;
        setScrollLeftPx(Math.round(next));
      }
    },
    [pxPerSec, viewportWidthPx, zoomPxPerSec],
  );

  // Keep green review loop framed cleanly when activated
  const lastLoopKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (!reviewLoop) {
      lastLoopKeyRef.current = null;
      return;
    }
    const key = `${reviewLoop.startSec.toFixed(2)}_${reviewLoop.endSec.toFixed(2)}`;
    if (key === lastLoopKeyRef.current) return;
    lastLoopKeyRef.current = key;
    const el = scrollContainerRef.current;
    if (el && zoomPxPerSec !== null) {
      const centerX = reviewLoop.centerSec * pxPerSec;
      if (centerX < el.scrollLeft || centerX > el.scrollLeft + viewportWidthPx) {
        const target = Math.max(0, centerX - viewportWidthPx / 2);
        el.scrollLeft = target;
        setScrollLeftPx(Math.round(target));
      }
    }
  }, [reviewLoop, pxPerSec, viewportWidthPx, zoomPxPerSec]);

  // Ctrl/Cmd + Wheel zoom & two-finger touch pinch zoom
  const pinchStateRef = useRef<{ dist: number; startPxPerSec: number } | null>(null);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (tracks.length === 0) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.24 : 1 / 1.24;
      applyZoom(pxPerSec * factor);
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && tracks.length > 0) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStateRef.current = {
        dist: Math.max(10, Math.hypot(dx, dy)),
        startPxPerSec: pxPerSec,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStateRef.current && tracks.length > 0) {
      e.preventDefault();
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.max(10, Math.hypot(dx, dy));
      const ratio = dist / pinchStateRef.current.dist;
      applyZoom(pinchStateRef.current.startPxPerSec * ratio);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchStateRef.current = null;
    }
  };

  // Convert a clientX inside the scrollable timeline area to seconds
  const clientXToSec = useCallback(
    (clientX: number) => {
      const el = scrollContainerRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      const xInContent = clientX - rect.left + el.scrollLeft;
      return clamp(xInContent / pxPerSec, 0, safeDuration);
    },
    [pxPerSec, safeDuration],
  );

  // Ruler scrubbing
  const rulerDragRef = useRef<number | null>(null);
  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tracks.length === 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    rulerDragRef.current = e.pointerId;
    onSeek(clientXToSec(e.clientX));
  };
  const handleRulerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (rulerDragRef.current !== e.pointerId) return;
    onSeek(clientXToSec(e.clientX));
  };
  const handleRulerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (rulerDragRef.current !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    rulerDragRef.current = null;
  };

  // Desktop drag-to-paint cut range; Touch tap places playhead while 1-finger drag scrolls naturally
  const paintDragRef = useRef<{
    pointerId: number;
    startSec: number;
    startX: number;
    moved: boolean;
  } | null>(null);

  const handleLaneAreaPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tracks.length === 0) return;
    if (e.pointerType === 'touch') {
      // Do NOT capture on touch — let native horizontal scroll work smoothly!
      paintDragRef.current = {
        pointerId: e.pointerId,
        startSec: clientXToSec(e.clientX),
        startX: e.clientX,
        moved: false,
      };
      return;
    }
    if (e.button !== 0) return;
    const sec = clientXToSec(e.clientX);
    e.currentTarget.setPointerCapture(e.pointerId);
    paintDragRef.current = {
      pointerId: e.pointerId,
      startSec: sec,
      startX: e.clientX,
      moved: false,
    };
  };

  const handleLaneAreaPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = paintDragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (Math.abs(e.clientX - d.startX) > 6) {
      d.moved = true;
    }
    if (e.pointerType !== 'touch' && d.moved) {
      const curSec = clientXToSec(e.clientX);
      const s = Math.min(d.startSec, curSec);
      const en = Math.max(d.startSec, curSec);
      if (en - s >= 0.04) {
        onChangeCutRange({ startSec: s, endSec: en });
      }
    }
  };

  const handleLaneAreaPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = paintDragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (e.pointerType !== 'touch') {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    }
    if (!d.moved) {
      onSeek(d.startSec);
    }
    paintDragRef.current = null;
  };

  // Draggable yellow IN / OUT boundary pins
  const pinDragRef = useRef<{ edge: 'in' | 'out'; pointerId: number } | null>(null);
  const startPinDrag = (edge: 'in' | 'out') => (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    pinDragRef.current = { edge, pointerId: e.pointerId };
  };
  const movePinDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pinDragRef.current;
    if (!p || p.pointerId !== e.pointerId || !cutRange) return;
    e.stopPropagation();
    const sec = clientXToSec(e.clientX);
    if (p.edge === 'in') {
      onChangeCutRange({
        startSec: clamp(sec, 0, Math.max(0, cutRange.endSec - 0.03)),
        endSec: cutRange.endSec,
      });
    } else {
      onChangeCutRange({
        startSec: cutRange.startSec,
        endSec: clamp(sec, Math.min(safeDuration, cutRange.startSec + 0.03), safeDuration),
      });
    }
  };
  const endPinDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pinDragRef.current;
    if (!p || p.pointerId !== e.pointerId) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    pinDragRef.current = null;
  };

  // Minimap interaction
  const minimapDragRef = useRef<number | null>(null);
  const seekMinimap = (clientX: number) => {
    const el = minimapRef.current;
    if (!el || tracks.length === 0) return;
    const rect = el.getBoundingClientRect();
    const ratio = clamp((clientX - rect.left) / rect.width, 0, 1);
    const sec = ratio * safeDuration;
    onSeek(sec);
    autoScrollOnSeek(sec);
  };

  // Compute virtualized ruler ticks strictly within visible range
  const rulerTicks = useMemo(() => {
    if (tracks.length === 0) return [];
    const { major, minor, hundredths } = pickRulerStep(pxPerSec);
    const startSec = Math.max(0, Math.floor((scrollLeftPx - 120) / pxPerSec / minor) * minor);
    const endSec = Math.min(safeDuration, Math.ceil((scrollLeftPx + viewportWidthPx + 120) / pxPerSec / minor) * minor);
    const ticks: Array<{ sec: number; x: number; isMajor: boolean; label?: string }> = [];
    const maxTicks = 240;
    let count = 0;

    for (let s = startSec; s <= endSec + 0.0001 && count < maxTicks; s += minor) {
      const snapped = Number(s.toFixed(4));
      const rem = Math.abs(snapped / major - Math.round(snapped / major));
      const isMajor = rem < 0.001;
      ticks.push({
        sec: snapped,
        x: snapped * pxPerSec,
        isMajor,
        label: isMajor ? formatTimeRuler(snapped, hundredths) : undefined,
      });
      count++;
    }
    return ticks;
  }, [tracks.length, pxPerSec, scrollLeftPx, viewportWidthPx, safeDuration]);

  // Minimap summary peaks (recomputed only when tracks/duration change)
  const minimapPeaks = useMemo(() => {
    return extractMinimapPeaks(tracks, safeDuration, 260);
  }, [tracks, safeDuration]);

  // Track peak dB gut values (computed once per track buffer/volume change)
  const trackPeakMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of tracks) {
      map.set(t.id, getTrackPeakDb(t));
    }
    return map;
  }, [tracks]);

  const cutDur = cutRange ? Math.max(0, cutRange.endSec - cutRange.startSec) : 0;
  const hasSelectedClip = Boolean(selectedTrackId && selectedClipId);
  const selectedTrack = tracks.find((t) => t.id === selectedTrackId) ?? null;
  const canJoinAll = Boolean(selectedTrack && selectedTrack.clips.length > 1);
  const hasSolo = tracks.some((t) => t.solo);

  const visibleStartRatio = clamp(scrollLeftPx / contentWidthPx, 0, 1);
  const visibleWidthRatio = clamp(viewportWidthPx / contentWidthPx, 0.01, 1);

  return (
    <div ref={outerContainerRef} className="flex flex-col gap-2 min-w-0 flex-1 min-h-0">
      {/* GREEN Review Loop Bar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-xl border border-white/[0.07] bg-[#121217]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleReviewLoop}
            disabled={tracks.length === 0}
            className={`h-8 px-2.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 border transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap ${
              reviewLoop
                ? 'bg-emerald-500/20 border-emerald-400/75 text-emerald-200 shadow-[0_0_12px_rgba(16,185,129,0.28)]'
                : 'silicon-btn text-zinc-300 hover:text-emerald-200'
            }`}
            title="Lock green review loop centered on the playhead or last splice"
          >
            {reviewLoop ? <Lock className="w-3.5 h-3.5 text-emerald-300" /> : <Unlock className="w-3.5 h-3.5" />}
            <span>{reviewLoop ? 'Loop On' : 'Lock Loop'}</span>
          </button>

          {/* 2s | 5s | 10s window pills */}
          <div className="flex items-center bg-[#09090d] p-0.5 rounded-lg border border-white/[0.07]">
            {([2, 5, 10] as const).map((dur) => {
              const active = reviewLoop?.durationSec === dur;
              return (
                <button
                  key={dur}
                  type="button"
                  disabled={tracks.length === 0}
                  onClick={() => onSetReviewLoopDuration(dur)}
                  className={`h-7 px-2 rounded-md font-mono-tabular text-[11px] font-semibold transition-colors cursor-pointer disabled:opacity-35 ${
                    active
                      ? 'bg-emerald-500/30 text-emerald-200'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {dur}s
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {reviewLoop && (
            <span className="font-mono-tabular text-[10px] text-emerald-300 hidden sm:inline">
              {formatTimeHundredths(reviewLoop.startSec)} – {formatTimeHundredths(reviewLoop.endSec)}
            </span>
          )}
          <button
            type="button"
            onClick={onSaveCutUnlock}
            disabled={!reviewLoop}
            className="h-8 px-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed whitespace-nowrap"
            title="Approve cut seam and unlock review loop"
          >
            <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            <span>Save Cut</span>
          </button>
        </div>
      </div>

      {/* Prominent Chop Toolbar */}
      <div className="flex items-center gap-1.5 overflow-x-auto studio-scroll pb-0.5">
        <button
          type="button"
          onClick={onMarkIn}
          disabled={tracks.length === 0}
          className="silicon-btn h-8 px-2.5 rounded-lg text-[11px] font-semibold text-amber-200 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35"
        >
          Mark IN [
        </button>
        <button
          type="button"
          onClick={onMarkOut}
          disabled={tracks.length === 0}
          className="silicon-btn h-8 px-2.5 rounded-lg text-[11px] font-semibold text-amber-200 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35"
        >
          Mark OUT ]
        </button>

        <button
          type="button"
          onClick={onChopAndJoin}
          disabled={!cutRange || cutDur < 0.02}
          className="h-8 px-3 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1.5 shadow-[0_0_12px_rgba(225,29,72,0.28)] transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
        >
          <Scissors className="w-3.5 h-3.5" />
          <span>CHOP &amp; JOIN {cutRange ? `(${cutDur.toFixed(2)}s)` : ''}</span>
        </button>

        {cutRange && (
          <button
            type="button"
            onClick={() => onChangeCutRange(null)}
            className="silicon-btn h-8 w-8 rounded-lg flex items-center justify-center text-zinc-400 hover:text-zinc-100 shrink-0 cursor-pointer"
            title="Clear cut selection"
            aria-label="Clear cut selection"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}

        <div className="w-px h-5 bg-white/10 shrink-0 mx-0.5" />

        <button
          type="button"
          onClick={onSplit}
          disabled={tracks.length === 0}
          className="silicon-btn h-8 px-2.5 rounded-lg text-[11px] font-semibold text-zinc-200 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35"
          title="Clean flush split at playhead (S)"
        >
          Split
        </button>

        <button
          type="button"
          onClick={onDeleteClipAndJoin}
          disabled={!hasSelectedClip}
          className="silicon-btn h-8 px-2.5 rounded-lg text-[11px] font-semibold text-zinc-200 hover:text-rose-200 whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer disabled:opacity-35"
          title="Delete selected clip and ripple-close gap"
        >
          <Trash2 className="w-3 h-3" />
          <span>Delete &amp; Join</span>
        </button>

        <button
          type="button"
          onClick={onJoinAll}
          disabled={!canJoinAll}
          className="silicon-btn h-8 px-2.5 rounded-lg text-[11px] font-semibold text-zinc-200 whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer disabled:opacity-35"
          title="Merge all split clips on selected track"
        >
          <Combine className="w-3 h-3" />
          <span>Join All</span>
        </button>

        <button
          type="button"
          onClick={onRemoveSilence}
          disabled={tracks.length === 0}
          className="silicon-btn h-8 px-2.5 rounded-lg text-[11px] font-semibold text-sky-200 whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer disabled:opacity-35"
          title="Auto-remove silences >0.65s below -40 dB (keeps 0.16s room breath)"
        >
          <Sparkles className="w-3 h-3" />
          <span>Silence</span>
        </button>

        <button
          type="button"
          onClick={onAutoLevel}
          disabled={tracks.length === 0}
          className="silicon-btn h-8 px-2.5 rounded-lg text-[11px] font-semibold text-emerald-200 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35 hidden sm:inline-flex items-center"
          title="Peak-normalize tracks to -1 dB"
        >
          Auto-Level
        </button>
      </div>

      {/* Main Multi-Track Waveform Canvas Frame */}
      <div className="relative flex-1 min-h-[210px] rounded-xl border border-white/[0.08] bg-[#0e0e13] flex flex-col overflow-hidden">
        {tracks.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-4">
            <div className="w-14 h-14 rounded-2xl border border-white/10 bg-[#16161d] flex items-center justify-center text-amber-400">
              <Upload className="w-6 h-6" />
            </div>
            <div className="space-y-1 max-w-sm">
              <h2 className="text-base font-bold text-zinc-100">Drop audio tracks to start editing</h2>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Import one or more MP3, WAV, M4A, AAC, OGG, FLAC, or WebM voice recordings. Everything stays locally in your browser.
              </p>
            </div>
            <label
              htmlFor="studio-audio-file-input"
              className="h-11 px-5 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-xs tracking-wide inline-flex items-center gap-2 shadow-[0_2px_12px_rgba(255,255,255,0.18)] cursor-pointer transition active:scale-[0.98]"
            >
              <Upload className="w-4 h-4" />
              <span>{isDecoding ? 'Decoding Audio…' : 'Select Audio File'}</span>
            </label>
          </div>
        ) : (
          <div className="flex flex-1 min-h-0 overflow-hidden">
            {/* Sticky left track headers */}
            <div
              className="shrink-0 flex flex-col border-r border-white/[0.07] bg-[#121218] z-20"
              style={{ width: headerWidth }}
            >
              <div
                className="shrink-0 border-b border-white/[0.07] px-2 flex items-center text-[9px] font-bold tracking-[0.12em] text-zinc-500"
                style={{ height: RULER_HEIGHT }}
              >
                TRACKS ({tracks.length})
              </div>
              <div className="flex-1 overflow-y-auto studio-scroll">
                {tracks.map((track) => {
                  const pal = TRACK_PALETTES[track.color];
                  const isSelected = track.id === selectedTrackId;
                  return (
                    <div
                      key={track.id}
                      onClick={() => onSelectTrack(track.id)}
                      className={`border-b border-white/[0.06] px-2 py-2 flex flex-col justify-between transition-colors cursor-pointer ${
                        isSelected ? 'bg-[#1a1a23]' : 'bg-[#121218] hover:bg-[#171720]'
                      }`}
                      style={{ height: TRACK_HEIGHT }}
                    >
                      <div className="flex items-center justify-between gap-1 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: pal.accentHex }}
                          />
                          <span className="text-[11px] font-bold text-zinc-100 truncate">
                            {track.name}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onRemoveTrack(track.id);
                          }}
                          className="text-zinc-500 hover:text-rose-400 p-0.5 rounded cursor-pointer shrink-0"
                          title={`Remove ${track.name}`}
                          aria-label={`Remove ${track.name}`}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleTrackMute(track.id);
                          }}
                          className={`h-6 flex-1 rounded text-[10px] font-bold border cursor-pointer transition-colors ${
                            track.muted
                              ? 'bg-rose-500/25 border-rose-400/70 text-rose-200'
                              : 'bg-[#0c0c10] border-white/[0.08] text-zinc-400 hover:text-zinc-100'
                          }`}
                        >
                          M
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleTrackSolo(track.id);
                          }}
                          className={`h-6 flex-1 rounded text-[10px] font-bold border cursor-pointer transition-colors ${
                            track.solo
                              ? 'bg-amber-500/25 border-amber-400/70 text-amber-200'
                              : 'bg-[#0c0c10] border-white/[0.08] text-zinc-400 hover:text-zinc-100'
                          }`}
                        >
                          S
                        </button>
                      </div>

                      <div className="font-mono-tabular text-[9px] text-zinc-500 flex items-center justify-between">
                        <span>{formatDb(track.volumeDb)} dB</span>
                        {!isCompactHeader && (
                          <span>
                            {track.pan === 0
                              ? 'C'
                              : track.pan < 0
                                ? `L${Math.round(Math.abs(track.pan) * 100)}`
                                : `R${Math.round(track.pan * 100)}`}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Horizontally scrollable virtualized ruler + clip lanes */}
            <div
              ref={scrollContainerRef}
              onScroll={handleScroll}
              onWheel={handleWheel}
              onTouchStart={handleTouchStart}
              onTouchMove={handleTouchMove}
              onTouchEnd={handleTouchEnd}
              className="flex-1 overflow-x-auto overflow-y-auto studio-scroll relative min-w-0"
            >
              <div
                className="relative"
                style={{ width: contentWidthPx, minHeight: RULER_HEIGHT + tracks.length * TRACK_HEIGHT }}
              >
                {/* Virtualized dynamic time ruler */}
                <div
                  onPointerDown={handleRulerPointerDown}
                  onPointerMove={handleRulerPointerMove}
                  onPointerUp={handleRulerPointerUp}
                  onPointerCancel={handleRulerPointerUp}
                  className="sticky top-0 z-20 bg-[#14141b] border-b border-white/[0.08] select-none cursor-ew-resize touch-none"
                  style={{ height: RULER_HEIGHT, width: contentWidthPx }}
                >
                  {rulerTicks.map((tick) => (
                    <div
                      key={tick.sec}
                      className="absolute top-0 bottom-0 pointer-events-none"
                      style={{ left: tick.x }}
                    >
                      <div
                        className={`w-px absolute bottom-0 ${
                          tick.isMajor ? 'h-3.5 bg-zinc-400/70' : 'h-2 bg-zinc-600/50'
                        }`}
                      />
                      {tick.label && (
                        <span className="font-mono-tabular text-[9px] text-zinc-400 absolute top-1 left-1 whitespace-nowrap">
                          {tick.label}
                        </span>
                      )}
                    </div>
                  ))}
                </div>

                {/* Clip lanes container */}
                <div
                  onPointerDown={handleLaneAreaPointerDown}
                  onPointerMove={handleLaneAreaPointerMove}
                  onPointerUp={handleLaneAreaPointerUp}
                  onPointerCancel={handleLaneAreaPointerUp}
                  className="relative select-none"
                  style={{ height: tracks.length * TRACK_HEIGHT, width: contentWidthPx }}
                >
                  {tracks.map((track) => {
                    const pal = TRACK_PALETTES[track.color];
                    const isTrackMuted = track.muted || (hasSolo && !track.solo);
                    const gainMul = dbToGain(track.volumeDb);

                    return (
                      <div
                        key={track.id}
                        className="relative border-b border-white/[0.06]"
                        style={{ height: TRACK_HEIGHT }}
                      >
                        {track.clips.map((clip) => {
                          const leftPx = clip.startSec * pxPerSec;
                          const widthPx = Math.max(4, clip.durationSec * pxPerSec);
                          const isSelected = clip.id === selectedClipId;
                          return (
                            <div
                              key={clip.id}
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectClip(track.id, clip.id);
                              }}
                              className={`absolute top-1.5 bottom-1.5 rounded-lg border overflow-hidden transition-colors cursor-pointer ${
                                pal.clipBg
                              } ${
                                isSelected
                                  ? `${pal.clipSelectedBorder} ring-1 ring-white/40`
                                  : pal.clipBorder
                              }`}
                              style={{ left: leftPx, width: widthPx }}
                            >
                              <ClipWaveformSlice
                                buffer={clip.buffer}
                                clipStartSec={clip.startSec}
                                clipDurationSec={clip.durationSec}
                                pxPerSec={pxPerSec}
                                scrollLeftPx={scrollLeftPx}
                                viewportWidthPx={viewportWidthPx}
                                heightPx={TRACK_HEIGHT - 14}
                                colorHex={pal.waveBar}
                                mutedColorHex={pal.waveBarMuted}
                                isMuted={isTrackMuted}
                                gainMultiplier={gainMul}
                              />

                              {/* Pill clip badge */}
                              {widthPx > 46 && (
                                <div
                                  className={`relative z-10 inline-flex items-center gap-1 m-1 px-1.5 py-0.5 rounded-full text-[9px] font-semibold backdrop-blur-sm max-w-[calc(100%-8px)] ${pal.badgeBg} ${pal.badgeText}`}
                                >
                                  <span className="truncate">{clip.name}</span>
                                  {clip.spliceCount && clip.spliceCount > 0 ? (
                                    <span className="font-mono-tabular opacity-80 shrink-0">
                                      ·{clip.spliceCount}
                                    </span>
                                  ) : null}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}

                  {/* Glowing GREEN Review Loop overlay */}
                  {reviewLoop && (
                    <div
                      className="absolute top-0 bottom-0 pointer-events-none z-10 border-x-2 border-emerald-400/90 bg-emerald-500/12"
                      style={{
                        left: reviewLoop.startSec * pxPerSec,
                        width: Math.max(4, (reviewLoop.endSec - reviewLoop.startSec) * pxPerSec),
                        boxShadow: 'inset 0 0 18px rgba(16, 185, 129, 0.22)',
                      }}
                    >
                      <div className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-emerald-500/90 text-zinc-950 font-mono-tabular text-[9px] font-bold">
                        LOOP {reviewLoop.durationSec}s
                      </div>
                    </div>
                  )}

                  {/* Red Cut Range overlay with wide thumb-friendly yellow IN / OUT boundary pins */}
                  {cutRange && (
                    <div
                      className="absolute top-0 bottom-0 z-20 bg-rose-500/22 border-x border-rose-400/70 pointer-events-none"
                      style={{
                        left: cutRange.startSec * pxPerSec,
                        width: Math.max(2, (cutRange.endSec - cutRange.startSec) * pxPerSec),
                      }}
                    >
                      {/* Yellow IN pin */}
                      <div
                        onPointerDown={startPinDrag('in')}
                        onPointerMove={movePinDrag}
                        onPointerUp={endPinDrag}
                        onPointerCancel={endPinDrag}
                        className="pointer-events-auto touch-none cursor-ew-resize absolute top-0 bottom-0 -left-4 w-8 flex flex-col items-center justify-start group"
                        title="Drag to adjust IN point"
                      >
                        <div className="w-0.5 h-full bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.8)]" />
                        <div className="absolute top-0 px-1 py-0.5 rounded bg-amber-300 text-zinc-950 text-[8px] font-mono-tabular font-extrabold shadow">
                          IN
                        </div>
                      </div>

                      {/* Yellow OUT pin */}
                      <div
                        onPointerDown={startPinDrag('out')}
                        onPointerMove={movePinDrag}
                        onPointerUp={endPinDrag}
                        onPointerCancel={endPinDrag}
                        className="pointer-events-auto touch-none cursor-ew-resize absolute top-0 bottom-0 -right-4 w-8 flex flex-col items-center justify-start group"
                        title="Drag to adjust OUT point"
                      >
                        <div className="w-0.5 h-full bg-amber-300 shadow-[0_0_8px_rgba(252,211,77,0.8)]" />
                        <div className="absolute top-0 px-1 py-0.5 rounded bg-amber-300 text-zinc-950 text-[8px] font-mono-tabular font-extrabold shadow">
                          OUT
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Full-height Red Playhead with triangular top/bottom tips */}
                  <div
                    className="absolute top-0 bottom-0 w-px bg-red-500 z-30 pointer-events-none shadow-[0_0_6px_rgba(239,68,68,0.8)]"
                    style={{ left: playheadSec * pxPerSec }}
                  >
                    <div className="absolute -top-[1px] -left-[5px] w-0 h-0 border-l-[5px] border-r-[5px] border-t-[7px] border-l-transparent border-r-transparent border-t-red-500" />
                    <div className="absolute -bottom-[1px] -left-[5px] w-0 h-0 border-l-[5px] border-r-[5px] border-b-[7px] border-l-transparent border-r-transparent border-b-red-500" />
                  </div>
                </div>
              </div>
            </div>

            {/* Right-edge dB gutters */}
            <div
              className="shrink-0 flex flex-col border-l border-white/[0.07] bg-[#111116] z-20"
              style={{ width: DB_GUTTER_WIDTH }}
            >
              <div
                className="shrink-0 border-b border-white/[0.07] flex items-center justify-center text-[8px] font-mono-tabular text-zinc-500"
                style={{ height: RULER_HEIGHT }}
              >
                PK
              </div>
              <div className="flex-1 overflow-y-auto studio-scroll">
                {tracks.map((track) => {
                  const pk = trackPeakMap.get(track.id) ?? -96;
                  const isHot = pk > -0.8;
                  return (
                    <div
                      key={track.id}
                      className="border-b border-white/[0.06] flex flex-col items-center justify-between py-2 font-mono-tabular text-[8px]"
                      style={{ height: TRACK_HEIGHT }}
                    >
                      <span className="text-zinc-600">0</span>
                      <span className={`font-semibold ${isHot ? 'text-red-400' : 'text-emerald-400/90'}`}>
                        {pk <= -90 ? '−∞' : pk.toFixed(0)}
                      </span>
                      <span className="text-zinc-600">−∞</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Overview Minimap + Logarithmic Zoom Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
        {/* Minimap */}
        <div
          ref={minimapRef}
          onPointerDown={(e) => {
            if (tracks.length === 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            minimapDragRef.current = e.pointerId;
            seekMinimap(e.clientX);
          }}
          onPointerMove={(e) => {
            if (minimapDragRef.current !== e.pointerId) return;
            seekMinimap(e.clientX);
          }}
          onPointerUp={(e) => {
            if (minimapDragRef.current !== e.pointerId) return;
            try {
              e.currentTarget.releasePointerCapture(e.pointerId);
            } catch {
              // Ignore
            }
            minimapDragRef.current = null;
          }}
          className="relative flex-1 h-9 rounded-lg bg-[#0d0d12] border border-white/[0.07] overflow-hidden cursor-pointer select-none touch-none"
        >
          {/* Compressed overview waveform bars */}
          <div className="absolute inset-0 flex items-center px-0.5 gap-[1px]">
            {Array.from({ length: 130 }).map((_, idx) => {
              const p1 = minimapPeaks[idx * 2] ?? 0;
              const p2 = minimapPeaks[idx * 2 + 1] ?? 0;
              const amp = Math.max(p1, p2);
              return (
                <div
                  key={idx}
                  className="flex-1 rounded-full bg-zinc-500/45"
                  style={{ height: `${Math.max(8, amp * 82)}%` }}
                />
              );
            })}
          </div>

          {/* Review loop mirrored on minimap */}
          {reviewLoop && tracks.length > 0 && (
            <div
              className="absolute inset-y-0 bg-emerald-500/30 border-x border-emerald-400 pointer-events-none"
              style={{
                left: `${(reviewLoop.startSec / safeDuration) * 100}%`,
                width: `${Math.max(0.8, ((reviewLoop.endSec - reviewLoop.startSec) / safeDuration) * 100)}%`,
              }}
            />
          )}

          {/* Cut range mirrored on minimap */}
          {cutRange && tracks.length > 0 && (
            <div
              className="absolute inset-y-0 bg-rose-500/35 border-x border-amber-300/80 pointer-events-none"
              style={{
                left: `${(cutRange.startSec / safeDuration) * 100}%`,
                width: `${Math.max(0.5, ((cutRange.endSec - cutRange.startSec) / safeDuration) * 100)}%`,
              }}
            />
          )}

          {/* Active viewport indicator */}
          {tracks.length > 0 && (
            <div
              className="absolute inset-y-0 border border-white/40 bg-white/[0.06] pointer-events-none"
              style={{
                left: `${visibleStartRatio * 100}%`,
                width: `${visibleWidthRatio * 100}%`,
              }}
            />
          )}

          {/* Playhead line on minimap */}
          {tracks.length > 0 && (
            <div
              className="absolute inset-y-0 w-[2px] bg-red-500 pointer-events-none"
              style={{ left: `${(playheadSec / safeDuration) * 100}%` }}
            />
          )}
        </div>

        {/* Adaptive Logarithmic Zoom Controls */}
        <div className="flex items-center gap-1.5 bg-[#121217] border border-white/[0.07] rounded-lg px-2 h-9 shrink-0">
          <button
            type="button"
            disabled={tracks.length === 0}
            onClick={() => applyZoom(pxPerSec / 1.5)}
            className="h-6 w-6 rounded flex items-center justify-center text-zinc-300 hover:bg-white/10 cursor-pointer disabled:opacity-35"
            aria-label="Zoom out"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          <input
            type="range"
            min={0}
            max={1}
            step={0.005}
            value={zoomSliderVal}
            disabled={tracks.length === 0}
            onChange={(e) => {
              const t = Number(e.target.value);
              if (t <= 0.005) {
                applyZoom(null);
              } else {
                const next = Math.exp(logMin + t * (logMax - logMin));
                applyZoom(next);
              }
            }}
            aria-label="Timeline zoom"
            className="studio-range w-24 sm:w-28"
          />

          <button
            type="button"
            disabled={tracks.length === 0}
            onClick={() => applyZoom(pxPerSec * 1.5)}
            className="h-6 w-6 rounded flex items-center justify-center text-zinc-300 hover:bg-white/10 cursor-pointer disabled:opacity-35"
            aria-label="Zoom in"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            disabled={tracks.length === 0}
            onClick={() => applyZoom(null)}
            className={`h-6 px-2 rounded text-[10px] font-bold tracking-wide cursor-pointer disabled:opacity-35 transition-colors ${
              zoomPxPerSec === null
                ? 'bg-zinc-200 text-zinc-950'
                : 'text-zinc-300 hover:bg-white/10'
            }`}
          >
            Fit
          </button>
        </div>
      </div>
    </div>
  );
};
