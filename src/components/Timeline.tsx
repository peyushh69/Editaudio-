import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Combine,
  Hand,
  LocateFixed,
  Minus,
  Pencil,
  Plus,
  Redo2,
  Repeat,
  Scissors,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Upload,
  X,
  ZoomIn,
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
  isPlaying?: boolean;
  selectedTrackId: string | null;
  selectedClipId: string | null;
  cutRange: CutRange | null;
  reviewLoop: ReviewLoop | null;
  fadeInSec?: number;
  fadeOutSec?: number;
  isDecoding: boolean;
  onSeek: (sec: number) => void;
  onSelectTrack: (trackId: string) => void;
  onSelectClip: (trackId: string, clipId: string) => void;
  onToggleTrackMute: (trackId: string) => void;
  onToggleTrackSolo: (trackId: string) => void;
  onRenameTrack?: (trackId: string, name: string) => void;
  onRemoveTrack: (trackId: string) => void;
  onChangeCutRange: (range: CutRange | null) => void;
  onChangeReviewLoop: (range: ReviewLoop | null) => void;
  onLoopIn: () => void;
  onLoopOut: () => void;
  onMarkIn: () => void;
  onMarkOut: () => void;
  onChopAndJoin: () => void;
  onSplit: () => void;
  onDeleteClipAndJoin: () => void;
  onJoinAll: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onUndo?: () => void;
  onRedo?: () => void;
  onBeginEditHistory?: () => void;
}

const RULER_STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];
const ZOOM_WINDOW_PRESETS = [
  { label: '10s', sec: 10 },
  { label: '5s', sec: 5 },
  { label: '2s', sec: 2 },
  { label: '1s', sec: 1 },
  { label: '0.5s', sec: 0.5 },
] as const;

const TRACK_HEIGHT_DESKTOP = 96;
const TRACK_HEIGHT_MOBILE = 104;
const RULER_HEIGHT = 38;
const TRACK_HEADER_WIDTH_MOBILE = 90;
const TRACK_HEADER_WIDTH_DESKTOP = 152;
const DB_GUTTER_WIDTH = 42;
const HARD_MAX_PX_PER_SEC = 2400; // 0.05s = 120px wide, 0.01s = 24px wide!

function pickRulerStep(pxPerSec: number): { major: number; minor: number; hundredths: boolean } {
  const minMajorPx = 88;
  for (const step of RULER_STEPS) {
    if (step * pxPerSec >= minMajorPx) {
      let minor: number;
      if (step <= 0.02) minor = step / 2;
      else if (step <= 0.1) minor = step / 5;
      else if (step <= 0.25) minor = step / 5;
      else if (step <= 1) minor = step / 5;
      else if (step <= 2) minor = 0.5;
      else if (step <= 5) minor = 1;
      else if (step <= 15) minor = step / 5;
      else minor = step / 4;
      return { major: step, minor, hundredths: step < 5 };
    }
  }
  return { major: 300, minor: 60, hundredths: false };
}

export const Timeline: React.FC<TimelineProps> = ({
  tracks,
  durationSec,
  playheadSec,
  isPlaying = false,
  selectedTrackId,
  selectedClipId,
  cutRange,
  reviewLoop,
  fadeInSec = 0,
  fadeOutSec = 0,
  isDecoding,
  onSeek,
  onSelectTrack,
  onSelectClip,
  onToggleTrackMute,
  onToggleTrackSolo,
  onRenameTrack,
  onRemoveTrack,
  onChangeCutRange,
  onChangeReviewLoop,
  onLoopIn,
  onLoopOut,
  onMarkIn,
  onMarkOut,
  onChopAndJoin,
  onSplit,
  onDeleteClipAndJoin,
  onJoinAll,
  canUndo = false,
  canRedo = false,
  onUndo,
  onRedo,
  onBeginEditHistory,
}) => {
  const outerContainerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const minimapRef = useRef<HTMLDivElement | null>(null);
  const trackScrollYRef = useRef<HTMLDivElement | null>(null);
  const actionBarRef = useRef<HTMLDivElement | null>(null);

  const [containerWidth, setContainerWidth] = useState(640);
  // Camera state: pxPerSec (null = Fit full timeline) + viewStartSec (always in [0..maxViewStart])
  const [customPxPerSec, setCustomPxPerSec] = useState<number | null>(null);
  const [viewStartSec, setViewStartSec] = useState(0);
  // Keep playhead anchored dead-center when zoomed (CapCut / Descript style precision cutting)
  const [centerPlayhead, setCenterPlayhead] = useState(true);
  // Explicit 3-way tool switcher: 'pan' moves waveform, 'loop' draws GREEN loop, 'cut' draws RED cut
  const [pointerMode, setPointerMode] = useState<'pan' | 'loop' | 'cut'>('pan');

  // Scroll the action strip back to the start whenever switching Loop <-> Cut so the active group sits first
  useEffect(() => {
    actionBarRef.current?.scrollTo({ left: 0, behavior: 'smooth' });
  }, [pointerMode]);
  const [editingTrackId, setEditingTrackId] = useState<string | null>(null);
  const [editingTrackName, setEditingTrackName] = useState('');

  const isCompactHeader = containerWidth < 680;
  const headerWidth = isCompactHeader ? TRACK_HEADER_WIDTH_MOBILE : TRACK_HEADER_WIDTH_DESKTOP;
  const trackHeight = isCompactHeader ? TRACK_HEIGHT_MOBILE : TRACK_HEIGHT_DESKTOP;
  const viewportWidthPx = Math.max(120, containerWidth - headerWidth - DB_GUTTER_WIDTH);

  const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 1;
  const minPxPerSec = viewportWidthPx / safeDuration;
  const maxPxPerSec = Math.max(HARD_MAX_PX_PER_SEC, minPxPerSec * 400);
  const pxPerSec =
    customPxPerSec === null ? minPxPerSec : clamp(customPxPerSec, minPxPerSec, maxPxPerSec);

  const visibleDurationSec = viewportWidthPx / Math.max(0.001, pxPerSec);
  const isZoomed = customPxPerSec !== null && pxPerSec > minPxPerSec * 1.01;
  // When centerPlayhead is ON and zoomed, allow half-viewport padding so even 00:00.00 & end sit dead-center
  const halfPadSec = centerPlayhead && isZoomed ? visibleDurationSec * 0.5 : 0;
  const minViewStartSec = -halfPadSec;
  const maxViewStartSec = centerPlayhead && isZoomed
    ? safeDuration - visibleDurationSec * 0.5
    : Math.max(0, safeDuration - visibleDurationSec);
  const clampedViewStartSec =
    customPxPerSec === null
      ? 0
      : centerPlayhead && isZoomed
        ? clamp(playheadSec - visibleDurationSec * 0.5, minViewStartSec, maxViewStartSec)
        : clamp(viewStartSec, 0, maxViewStartSec);
  const viewEndSec = clampedViewStartSec + visibleDurationSec;

  // Logarithmic zoom slider [0..1]
  const logMin = Math.log(Math.max(0.001, minPxPerSec));
  const logMax = Math.log(Math.max(0.002, maxPxPerSec));
  const zoomSliderVal =
    logMax > logMin ? clamp((Math.log(pxPerSec) - logMin) / (logMax - logMin), 0, 1) : 0;

  // Refs synced for native non-passive wheel & touch pinch listeners
  const camRef = useRef({
    pxPerSec,
    minPxPerSec,
    maxPxPerSec,
    viewStartSec: clampedViewStartSec,
    minViewStartSec,
    maxViewStartSec,
    visibleDurationSec,
    viewportWidthPx,
    safeDuration,
    playheadSec,
    reviewLoop,
    centerPlayhead,
    hasTracks: tracks.length > 0,
  });
  camRef.current = {
    pxPerSec,
    minPxPerSec,
    maxPxPerSec,
    viewStartSec: clampedViewStartSec,
    minViewStartSec,
    maxViewStartSec,
    visibleDurationSec,
    viewportWidthPx,
    safeDuration,
    playheadSec,
    reviewLoop,
    centerPlayhead,
    hasTracks: tracks.length > 0,
  };

  // Stability-guarded ResizeObserver (getBoundingClientRect().width inside rAF, >= 2px guard)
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
      if (!rafId) rafId = requestAnimationFrame(measure);
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, []);

  // Reset zoom gracefully when last track is removed
  useEffect(() => {
    if (tracks.length === 0) {
      setCustomPxPerSec(null);
      setViewStartSec(0);
    }
  }, [tracks.length]);

  // Core camera zoom anchored on an exact time (cursor, pinch midpoint, loop center, or playhead)
  const zoomAtAnchor = useCallback(
    (nextPxPerSec: number | null, anchorSecOverride?: number, anchorScreenRatio = 0.5) => {
      const c = camRef.current;
      if (!c.hasTracks) return;

      if (nextPxPerSec === null || nextPxPerSec <= c.minPxPerSec * 1.005) {
        setCustomPxPerSec(null);
        setViewStartSec(0);
        return;
      }

      const clampedNext = clamp(nextPxPerSec, c.minPxPerSec, c.maxPxPerSec);
      const nextVisibleDur = c.viewportWidthPx / clampedNext;
      const nextMaxStart = Math.max(0, c.safeDuration - nextVisibleDur);

      const defaultAnchor = c.reviewLoop
        ? (c.reviewLoop.startSec + c.reviewLoop.endSec) / 2
        : c.playheadSec >= c.viewStartSec && c.playheadSec <= c.viewStartSec + c.visibleDurationSec
          ? c.playheadSec
          : c.viewStartSec + c.visibleDurationSec * 0.5;

      const anchor = c.centerPlayhead
        ? clamp(c.playheadSec, 0, c.safeDuration)
        : clamp(anchorSecOverride ?? defaultAnchor, 0, c.safeDuration);
      const ratio = c.centerPlayhead ? 0.5 : clamp(anchorScreenRatio, 0.05, 0.95);
      const pad = c.centerPlayhead ? nextVisibleDur * 0.5 : 0;
      const nextStart = c.centerPlayhead
        ? clamp(anchor - nextVisibleDur * 0.5, -pad, c.safeDuration - pad)
        : clamp(anchor - nextVisibleDur * ratio, 0, nextMaxStart);

      setCustomPxPerSec(clampedNext);
      setViewStartSec(nextStart);
    },
    [],
  );

  // Instant window duration preset (e.g. "2s" fills screen with exactly 2 seconds centered on playhead)
  const zoomToWindowSeconds = useCallback(
    (windowSec: number) => {
      const c = camRef.current;
      if (!c.hasTracks) return;
      const targetPx = c.viewportWidthPx / Math.max(0.05, windowSec);
      const anchor = c.reviewLoop
        ? (c.reviewLoop.startSec + c.reviewLoop.endSec) / 2
        : c.playheadSec;
      const currentRatio = c.centerPlayhead
        ? 0.5
        : c.playheadSec >= c.viewStartSec && c.playheadSec <= c.viewStartSec + c.visibleDurationSec
          ? clamp((anchor - c.viewStartSec) / Math.max(0.001, c.visibleDurationSec), 0.15, 0.85)
          : 0.5;
      zoomAtAnchor(targetPx, anchor, currentRatio);
    },
    [zoomAtAnchor],
  );

  // One-tap zoom straight into the custom GREEN Loop so user can inspect noise & cut cleanly
  const zoomToLoop = useCallback(() => {
    const c = camRef.current;
    if (!c.reviewLoop || !c.hasTracks) return;
    const loopDur = Math.max(0.15, c.reviewLoop.endSec - c.reviewLoop.startSec);
    const paddedDur = loopDur * 1.25;
    const center = (c.reviewLoop.startSec + c.reviewLoop.endSec) / 2;
    const targetPx = c.viewportWidthPx / paddedDur;
    onSeek(center);
    const clampedNext = clamp(targetPx, c.minPxPerSec, c.maxPxPerSec);
    const nextVisibleDur = c.viewportWidthPx / clampedNext;
    const pad = c.centerPlayhead ? nextVisibleDur * 0.5 : 0;
    const nextStart = c.centerPlayhead
      ? clamp(center - nextVisibleDur * 0.5, -pad, c.safeDuration - pad)
      : clamp(center - nextVisibleDur * 0.5, 0, Math.max(0, c.safeDuration - nextVisibleDur));
    setCustomPxPerSec(clampedNext);
    setViewStartSec(nextStart);
  }, [onSeek]);

  const panBySeconds = useCallback(
    (deltaSec: number) => {
      const c = camRef.current;
      if (c.centerPlayhead && c.pxPerSec > c.minPxPerSec * 1.01) {
        onSeek(clamp(c.playheadSec + deltaSec, 0, c.safeDuration));
        return;
      }
      const next = clamp(c.viewStartSec + deltaSec, c.minViewStartSec, c.maxViewStartSec);
      setViewStartSec(next);
    },
    [onSeek],
  );

  // Auto-follow playhead during playback when zoomed in (free-camera mode only; centered mode is locked by derivation)
  useEffect(() => {
    if (!isPlaying || !isZoomed || centerPlayhead) return;
    if (playheadSec < clampedViewStartSec || playheadSec > viewEndSec - visibleDurationSec * 0.1) {
      const next = clamp(playheadSec - visibleDurationSec * 0.25, 0, maxViewStartSec);
      setViewStartSec(next);
    }
  }, [isPlaying, isZoomed, centerPlayhead, playheadSec, clampedViewStartSec, viewEndSec, visibleDurationSec, maxViewStartSec]);

  // Attach TRUE NON-PASSIVE wheel & two-finger touch pinch listeners directly on stageRef
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    let pinchStartDist = 0;
    let pinchStartPxPerSec = 0;
    let pinchAnchorSec = 0;
    let pinchRatio = 0.5;
    let isPinching = false;

    const onWheel = (e: WheelEvent) => {
      const c = camRef.current;
      if (!c.hasTracks) return;

      // Trackpad horizontal swipe or Shift+Wheel pans left/right smoothly
      if (e.shiftKey || (Math.abs(e.deltaX) > Math.abs(e.deltaY) && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        const deltaPx = e.shiftKey && Math.abs(e.deltaX) < 1 ? e.deltaY : e.deltaX;
        if (c.centerPlayhead && c.pxPerSec > c.minPxPerSec * 1.01) {
          onSeek(clamp(c.playheadSec + deltaPx / Math.max(0.001, c.pxPerSec), 0, c.safeDuration));
        } else {
          const nextStart = clamp(c.viewStartSec + deltaPx / Math.max(0.001, c.pxPerSec), c.minViewStartSec, c.maxViewStartSec);
          setViewStartSec(nextStart);
        }
        return;
      }

      // Vertical wheel / Ctrl+Wheel / Trackpad pinch zooms RIGHT UNDER the cursor!
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const xInStage = clamp(e.clientX - rect.left, 0, rect.width);
      const ratio = rect.width > 0 ? xInStage / rect.width : 0.5;
      const anchorSec = c.viewStartSec + ratio * c.visibleDurationSec;

      const factor = e.deltaY < 0 ? 1.28 : 1 / 1.28;
      // Stronger sensitivity for trackpad pinch (ctrlKey)
      const zoomFactor = e.ctrlKey || e.metaKey ? Math.exp(-e.deltaY * 0.01) : factor;
      zoomAtAnchor(c.pxPerSec * zoomFactor, anchorSec, ratio);
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2 && camRef.current.hasTracks) {
        const c = camRef.current;
        const rect = el.getBoundingClientRect();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        pinchStartDist = Math.max(12, Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY));
        pinchStartPxPerSec = c.pxPerSec;
        const midX = (t0.clientX + t1.clientX) / 2;
        pinchRatio = rect.width > 0 ? clamp((midX - rect.left) / rect.width, 0.05, 0.95) : 0.5;
        pinchAnchorSec = c.viewStartSec + pinchRatio * c.visibleDurationSec;
        isPinching = true;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length === 2 && isPinching && camRef.current.hasTracks) {
        e.preventDefault();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.max(12, Math.hypot(t0.clientX - t1.clientX, t0.clientY - t1.clientY));
        const scale = dist / pinchStartDist;
        zoomAtAnchor(pinchStartPxPerSec * scale, pinchAnchorSec, pinchRatio);
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) {
        isPinching = false;
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true });

    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [zoomAtAnchor, onSeek, tracks.length]);

  // Keyboard zoom shortcuts (+ / = zoom in, - zoom out, 0 / F fit)
  useEffect(() => {
    if (tracks.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.getAttribute('role') === 'slider' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === '=' || e.key === '+') {
        e.preventDefault();
        zoomAtAnchor(camRef.current.pxPerSec * 1.5);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        zoomAtAnchor(camRef.current.pxPerSec / 1.5);
      } else if ((e.key === '0' && (e.ctrlKey || e.metaKey)) || e.key.toLowerCase() === 'f') {
        e.preventDefault();
        zoomAtAnchor(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tracks.length, zoomAtAnchor]);

  // Convert clientX in stage to exact seconds
  const clientXToSec = useCallback((clientX: number) => {
    const el = stageRef.current;
    const c = camRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const x = clamp(clientX - rect.left, 0, rect.width);
    return clamp(c.viewStartSec + x / Math.max(0.001, c.pxPerSec), 0, c.safeDuration);
  }, []);

  // Ruler scrubbing
  const rulerDragRef = useRef<number | null>(null);
  const handleRulerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tracks.length === 0) return;
    e.stopPropagation();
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

  // Waveform lane pointer handler:
  // - Quick click/tap ALWAYS places red playhead at the exact millisecond!
  // - Desktop drag paints red cut range (or pans if Pan mode is selected)
  // - Touch drag pans smoothly left/right (or paints cut range if Cut mode is selected!)
  // Waveform lane pointer handler:
  // - Quick click/tap ALWAYS places playhead at the exact millisecond!
  // - Pan mode glides audio under centered playhead (or pans camera)
  // - Loop mode paints custom GREEN Loop range
  // - Cut mode paints custom RED Cut range
  const laneDragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startSec: number;
    startViewSec: number;
    mode: 'pan' | 'loop' | 'cut';
    moved: boolean;
    historyPushed: boolean;
  } | null>(null);

  const handleLanePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (tracks.length === 0) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const activeMode: 'pan' | 'loop' | 'cut' = e.altKey ? 'pan' : pointerMode;

    const sec = clientXToSec(e.clientX);
    e.currentTarget.setPointerCapture(e.pointerId);
    laneDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startSec: sec,
      startViewSec: camRef.current.viewStartSec,
      mode: activeMode,
      moved: false,
      historyPushed: false,
    };
  };

  const handleLanePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = laneDragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startClientX;
    if (Math.abs(dx) > 5) {
      d.moved = true;
    }
    if (!d.moved) return;

    if (d.mode === 'pan') {
      const c = camRef.current;
      if (c.centerPlayhead && c.pxPerSec > c.minPxPerSec * 1.01) {
        const nextPlayhead = clamp(
          d.startViewSec + c.visibleDurationSec * 0.5 - dx / Math.max(0.001, c.pxPerSec),
          0,
          c.safeDuration,
        );
        onSeek(nextPlayhead);
      } else {
        const nextStart = clamp(
          d.startViewSec - dx / Math.max(0.001, c.pxPerSec),
          c.minViewStartSec,
          c.maxViewStartSec,
        );
        setViewStartSec(nextStart);
      }
    } else if (d.mode === 'loop') {
      const curSec = clientXToSec(e.clientX);
      const s = Math.min(d.startSec, curSec);
      const en = Math.max(d.startSec, curSec);
      if (en - s >= 0.05) {
        if (!d.historyPushed) {
          d.historyPushed = true;
          onBeginEditHistory?.();
        }
        onChangeReviewLoop({ startSec: s, endSec: en });
      }
    } else {
      const curSec = clientXToSec(e.clientX);
      const s = Math.min(d.startSec, curSec);
      const en = Math.max(d.startSec, curSec);
      if (en - s >= 0.02) {
        if (!d.historyPushed) {
          d.historyPushed = true;
          onBeginEditHistory?.();
        }
        onChangeCutRange({ startSec: s, endSec: en });
      }
    }
  };

  const handleLanePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = laneDragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    if (!d.moved) {
      onSeek(d.startSec);
    }
    laneDragRef.current = null;
  };

  // Draggable boundary pins for BOTH GREEN Loop (loop-in/loop-out) and RED Cut (cut-in/cut-out)
  const pinDragRef = useRef<{
    target: 'loop' | 'cut';
    edge: 'in' | 'out';
    pointerId: number;
    historyPushed: boolean;
  } | null>(null);

  const startPinDrag =
    (target: 'loop' | 'cut', edge: 'in' | 'out') => (e: React.PointerEvent<HTMLDivElement>) => {
      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      pinDragRef.current = { target, edge, pointerId: e.pointerId, historyPushed: false };
    };

  const movePinDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = pinDragRef.current;
    if (!p || p.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const sec = clientXToSec(e.clientX);

    if (!p.historyPushed) {
      p.historyPushed = true;
      onBeginEditHistory?.();
    }

    if (p.target === 'loop' && reviewLoop) {
      if (p.edge === 'in') {
        onChangeReviewLoop({
          startSec: clamp(sec, 0, Math.max(0, reviewLoop.endSec - 0.05)),
          endSec: reviewLoop.endSec,
        });
      } else {
        onChangeReviewLoop({
          startSec: reviewLoop.startSec,
          endSec: clamp(sec, Math.min(safeDuration, reviewLoop.startSec + 0.05), safeDuration),
        });
      }
    } else if (p.target === 'cut' && cutRange) {
      if (p.edge === 'in') {
        onChangeCutRange({
          startSec: clamp(sec, 0, Math.max(0, cutRange.endSec - 0.02)),
          endSec: cutRange.endSec,
        });
      } else {
        onChangeCutRange({
          startSec: cutRange.startSec,
          endSec: clamp(sec, Math.min(safeDuration, cutRange.startSec + 0.02), safeDuration),
        });
      }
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

  // Minimap drag to pan or jump anywhere instantly
  const minimapDragRef = useRef<{ pointerId: number; dragOffsetRatio: number; isViewportDrag: boolean } | null>(null);
  const handleMinimapPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = minimapRef.current;
    if (!el || tracks.length === 0) return;
    const rect = el.getBoundingClientRect();
    const clickRatio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const vpStartRatio = clampedViewStartSec / safeDuration;
    const vpWidthRatio = Math.min(1, visibleDurationSec / safeDuration);
    const insideBox = isZoomed && clickRatio >= vpStartRatio && clickRatio <= vpStartRatio + vpWidthRatio;

    e.currentTarget.setPointerCapture(e.pointerId);
    minimapDragRef.current = {
      pointerId: e.pointerId,
      dragOffsetRatio: insideBox ? clickRatio - vpStartRatio : vpWidthRatio / 2,
      isViewportDrag: insideBox,
    };

    if (insideBox) {
      setViewStartSec(clamp((clickRatio - (clickRatio - vpStartRatio)) * safeDuration, 0, maxViewStartSec));
    } else {
      const targetSec = clickRatio * safeDuration;
      onSeek(targetSec);
      if (isZoomed) {
        setViewStartSec(clamp(targetSec - visibleDurationSec / 2, 0, maxViewStartSec));
      }
    }
  };
  const handleMinimapPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = minimapDragRef.current;
    const el = minimapRef.current;
    if (!d || d.pointerId !== e.pointerId || !el) return;
    const rect = el.getBoundingClientRect();
    const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    if (d.isViewportDrag || isZoomed) {
      const nextStartSec = (ratio - d.dragOffsetRatio) * safeDuration;
      setViewStartSec(clamp(nextStartSec, 0, maxViewStartSec));
      if (!d.isViewportDrag) {
        onSeek(ratio * safeDuration);
      }
    } else {
      onSeek(ratio * safeDuration);
    }
  };
  const handleMinimapPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = minimapDragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    minimapDragRef.current = null;
  };

  // Virtualized 3-tier ruler ticks strictly inside [clampedViewStartSec..viewEndSec]
  const rulerTicks = useMemo(() => {
    if (tracks.length === 0) return [];
    const { major, minor, hundredths } = pickRulerStep(pxPerSec);
    const startSec = Math.max(0, Math.floor(clampedViewStartSec / minor) * minor);
    const endSec = Math.min(safeDuration, Math.ceil(viewEndSec / minor) * minor);
    const ticks: Array<{ sec: number; x: number; tier: 'major' | 'mid' | 'minor'; label?: string }> = [];
    const maxTicks = 260;
    let count = 0;

    for (let s = startSec; s <= endSec + 1e-6 && count < maxTicks; s += minor) {
      const snapped = Number(s.toFixed(4));
      const remMajor = Math.abs(snapped / major - Math.round(snapped / major));
      const isMajor = remMajor < 0.002;
      const remMid = Math.abs(snapped / (major / 2) - Math.round(snapped / (major / 2)));
      const isMid = !isMajor && remMid < 0.002;
      ticks.push({
        sec: snapped,
        x: (snapped - clampedViewStartSec) * pxPerSec,
        tier: isMajor ? 'major' : isMid ? 'mid' : 'minor',
        label: isMajor ? formatTimeRuler(snapped, hundredths) : undefined,
      });
      count++;
    }
    return ticks;
  }, [tracks.length, pxPerSec, clampedViewStartSec, viewEndSec, safeDuration]);

  // Minimap overview waveform summary
  const minimapPeaks = useMemo(() => {
    return extractMinimapPeaks(tracks, safeDuration, 320);
  }, [tracks, safeDuration]);

  // Per-track peak dB gutter values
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

  // Convert global time to screen X inside stageRef
  const timeToX = (sec: number) => (sec - clampedViewStartSec) * pxPerSec;

  const playheadX = timeToX(playheadSec);
  const showPlayhead = tracks.length > 0 && playheadX >= -2 && playheadX <= viewportWidthPx + 2;

  const visibleStartRatio = clamp(clampedViewStartSec / safeDuration, 0, 1);
  const visibleWidthRatio = clamp(visibleDurationSec / safeDuration, 0.008, 1);

  const reviewLoopLeft = reviewLoop ? timeToX(reviewLoop.startSec) : 0;
  const reviewLoopRight = reviewLoop ? timeToX(reviewLoop.endSec) : 0;
  const cutLeft = cutRange ? timeToX(cutRange.startSec) : 0;
  const cutRight = cutRange ? timeToX(cutRange.endSec) : 0;

  return (
    <div ref={outerContainerRef} className="flex flex-col gap-1.5 sm:gap-2 min-w-0 flex-1 min-h-0 overflow-hidden">
      {/* Clean 3-Tool Bar: Pan | GREEN Loop | RED Cut */}
      <div className="shrink-0 flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-xl border border-white/[0.08] bg-[#121218] overflow-x-auto overflow-y-hidden studio-scroll">
        <div className="flex items-center bg-[#09090d] p-0.5 rounded-lg border border-white/[0.07] shrink-0">
          <button
            type="button"
            disabled={tracks.length === 0}
            onClick={() => setPointerMode('pan')}
            className={`h-8 px-3 rounded-md text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35 whitespace-nowrap ${
              pointerMode === 'pan'
                ? 'bg-zinc-200 text-zinc-950'
                : 'text-zinc-400 hover:text-zinc-100'
            }`}
            title="Pan: slide audio under the center playhead"
          >
            <Hand className="w-3.5 h-3.5" />
            <span>Pan</span>
          </button>

          <button
            type="button"
            disabled={tracks.length === 0}
            onClick={() => setPointerMode('loop')}
            className={`h-8 px-3 rounded-md text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35 whitespace-nowrap ${
              pointerMode === 'loop'
                ? 'bg-emerald-500 text-zinc-950 shadow-[0_0_10px_rgba(16,185,129,0.5)]'
                : 'text-emerald-300/80 hover:text-emerald-200'
            }`}
            title="Drag on waveform to draw your custom GREEN Loop region"
          >
            <Repeat className="w-3.5 h-3.5" />
            <span>Loop</span>
          </button>

          <button
            type="button"
            disabled={tracks.length === 0}
            onClick={() => setPointerMode('cut')}
            className={`h-8 px-3 rounded-md text-[11px] font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-35 whitespace-nowrap ${
              pointerMode === 'cut'
                ? 'bg-red-500 text-white shadow-[0_0_10px_rgba(239,68,68,0.5)]'
                : 'text-red-300/80 hover:text-red-200'
            }`}
            title="Drag on waveform to mark your RED Cut region to chop out"
          >
            <Scissors className="w-3.5 h-3.5" />
            <span>Cut</span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* Quick pro Undo / Redo right beside your thumb for Loop / Cut mistakes */}
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="silicon-btn h-8 px-2 rounded-lg flex items-center gap-1 text-[11px] font-bold text-amber-200 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer shrink-0 whitespace-nowrap"
            title="Undo last Loop / Cut / Edit (Ctrl+Z)"
            aria-label="Undo"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Undo</span>
          </button>

          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="silicon-btn h-8 w-8 rounded-lg flex items-center justify-center text-zinc-200 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer shrink-0"
            title="Redo (Ctrl+Shift+Z)"
            aria-label="Redo"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          {reviewLoop && (
            <button
              type="button"
              onClick={zoomToLoop}
              className="h-8 px-2.5 rounded-lg bg-emerald-500/20 border border-emerald-400/65 text-emerald-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer hover:bg-emerald-500/30 whitespace-nowrap shrink-0"
              title="Zoom straight into your GREEN Loop"
            >
              <ZoomIn className="w-3.5 h-3.5" />
              <span>Zoom</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setCenterPlayhead((v) => !v)}
            className={`h-8 w-8 rounded-lg flex items-center justify-center border transition-colors cursor-pointer shrink-0 ${
              centerPlayhead
                ? 'bg-white/15 border-white/55 text-white'
                : 'silicon-btn text-zinc-400 hover:text-zinc-100'
            }`}
            title={centerPlayhead ? 'Center playhead ON' : 'Center playhead OFF'}
            aria-label="Toggle centered playhead"
          >
            <LocateFixed className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Focused GREEN Loop & RED Chop Action Strip — active tool moves FIRST */}
      <div
        ref={actionBarRef}
        className="shrink-0 min-h-[38px] flex items-center gap-1.5 overflow-x-auto overflow-y-hidden studio-scroll py-0.5"
      >
        {(() => {
          const loopControlsGroup = (
            <React.Fragment key="loop-group">
              <button
                type="button"
                onClick={onLoopIn}
                disabled={tracks.length === 0}
                className="h-8 px-2.5 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35 bg-emerald-950/60 border border-emerald-400/45 text-emerald-200 hover:bg-emerald-500/25 transition-colors"
                title="Set GREEN Loop start at playhead"
              >
                Loop [
              </button>
              <button
                type="button"
                onClick={onLoopOut}
                disabled={tracks.length === 0}
                className="h-8 px-2.5 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35 bg-emerald-950/60 border border-emerald-400/45 text-emerald-200 hover:bg-emerald-500/25 transition-colors"
                title="Set GREEN Loop end at playhead"
              >
                Loop ]
              </button>

              {reviewLoop && (
                <div className="flex items-center gap-1 bg-emerald-950/70 border border-emerald-400/60 rounded-lg px-2 h-8 shrink-0">
                  <span className="font-mono-tabular text-[10px] font-semibold text-emerald-200 whitespace-nowrap">
                    {formatTimeHundredths(reviewLoop.startSec)} → {formatTimeHundredths(reviewLoop.endSec)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onBeginEditHistory?.();
                      onChangeReviewLoop(null);
                    }}
                    className="text-emerald-300 hover:text-white p-0.5 cursor-pointer"
                    title="Clear green loop"
                    aria-label="Clear green loop"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </React.Fragment>
          );

          const cutControlsGroup = (
            <React.Fragment key="cut-group">
              <button
                type="button"
                onClick={onMarkIn}
                disabled={tracks.length === 0}
                className="h-8 px-2.5 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35 bg-red-950/60 border border-red-400/45 text-red-200 hover:bg-red-500/25 transition-colors"
                title="Set RED Cut start at playhead"
              >
                Cut [
              </button>
              <button
                type="button"
                onClick={onMarkOut}
                disabled={tracks.length === 0}
                className="h-8 px-2.5 rounded-lg text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35 bg-red-950/60 border border-red-400/45 text-red-200 hover:bg-red-500/25 transition-colors"
                title="Set RED Cut end at playhead"
              >
                Cut ]
              </button>

              <button
                type="button"
                onClick={onChopAndJoin}
                disabled={!cutRange || cutDur < 0.02}
                className="h-8 px-3 rounded-lg bg-red-600 hover:bg-red-500 text-white text-[11px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1.5 shadow-[0_0_12px_rgba(239,68,68,0.4)] transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
                title="Remove RED selection and join smoothly"
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>CHOP {cutRange ? `(${cutDur.toFixed(2)}s)` : ''}</span>
              </button>

              {cutRange && (
                <div className="flex items-center gap-1 bg-red-950/70 border border-red-400/60 rounded-lg px-2 h-8 shrink-0">
                  <span className="font-mono-tabular text-[10px] font-semibold text-red-200 whitespace-nowrap">
                    {formatTimeHundredths(cutRange.startSec)} → {formatTimeHundredths(cutRange.endSec)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onBeginEditHistory?.();
                      onChangeCutRange(null);
                    }}
                    className="text-red-300 hover:text-white p-0.5 cursor-pointer"
                    title="Clear red cut selection"
                    aria-label="Clear red cut selection"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </React.Fragment>
          );

          return pointerMode === 'cut' ? (
            <>
              {cutControlsGroup}
              <div className="w-px h-5 bg-white/10 shrink-0 mx-0.5" />
              {loopControlsGroup}
            </>
          ) : (
            <>
              {loopControlsGroup}
              <div className="w-px h-5 bg-white/10 shrink-0 mx-0.5" />
              {cutControlsGroup}
            </>
          );
        })()}

        <div className="w-px h-5 bg-white/10 shrink-0 mx-0.5" />

        <button
          type="button"
          onClick={onSplit}
          disabled={tracks.length === 0}
          className="silicon-btn h-8 px-2.5 rounded-lg text-[11px] font-semibold text-zinc-200 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-35"
          title="Split at playhead (S)"
        >
          Split
        </button>

        <button
          type="button"
          onClick={onDeleteClipAndJoin}
          disabled={!hasSelectedClip}
          className="silicon-btn h-8 px-2.5 rounded-lg text-[11px] font-semibold text-zinc-200 hover:text-red-200 whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer disabled:opacity-35"
          title="Delete selected clip and close gap"
        >
          <Trash2 className="w-3 h-3" />
          <span>Delete</span>
        </button>

        {canJoinAll && (
          <button
            type="button"
            onClick={onJoinAll}
            className="silicon-btn h-8 px-2.5 rounded-lg text-[11px] font-semibold text-zinc-200 whitespace-nowrap shrink-0 flex items-center gap-1 cursor-pointer"
            title="Merge all split clips on selected track"
          >
            <Combine className="w-3 h-3" />
            <span>Join All</span>
          </button>
        )}
      </div>

      {/* Main Professional Multi-Track DAW Canvas Frame (viewport-locked camera!) */}
      <div className="relative flex-1 min-h-[140px] sm:min-h-[210px] rounded-xl border border-white/[0.1] bg-[#0c0c11] flex flex-col overflow-hidden shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
        {tracks.length === 0 ? (
          <div className="flex-1 studio-empty-grid flex flex-col items-center p-4 sm:p-8 text-center overflow-y-auto studio-scroll">
            <div className="my-auto w-full flex flex-col items-center gap-3.5 sm:gap-5">
              <div className="flex flex-col items-center gap-2 sm:gap-3 max-w-lg">
                <div className="w-11 h-11 sm:w-14 sm:h-14 rounded-2xl border border-amber-400/30 bg-gradient-to-b from-amber-500/20 to-amber-500/5 flex items-center justify-center text-amber-400 shadow-[0_0_24px_rgba(245,158,11,0.18)]">
                  <Upload className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
                <h2 className="text-base sm:text-xl font-extrabold tracking-tight text-zinc-50 text-balance">
                  Multi-Track Voice &amp; Podcast Studio
                </h2>
                <p className="text-[11px] sm:text-sm text-zinc-400 leading-relaxed max-w-md hidden sm:block">
                  Drop your recordings to zoom down to the millisecond, chop out mistakes with seamless crossfades, enhance your voice like a studio mic, and export MP3 in your browser.
                </p>
              </div>

              <div className="flex flex-col items-center gap-2">
                <label
                  htmlFor="studio-audio-file-input"
                  className="h-10 sm:h-11 px-5 sm:px-6 rounded-xl bg-gradient-to-b from-zinc-50 to-zinc-200 hover:from-white hover:to-zinc-100 text-zinc-950 font-bold text-xs sm:text-sm tracking-wide inline-flex items-center gap-2 shadow-[0_4px_18px_rgba(255,255,255,0.18)] cursor-pointer transition active:scale-[0.98]"
                >
                  <Upload className="w-4 h-4" />
                  <span>{isDecoding ? 'Decoding Audio…' : 'Select Audio File'}</span>
                </label>
                <span className="font-mono-tabular text-[9px] sm:text-[10px] text-zinc-500">
                  MP3 · WAV · M4A · AAC · OGG · FLAC · WebM
                </span>
              </div>

              <div className="hidden sm:grid grid-cols-3 gap-2.5 w-full max-w-2xl pt-2 border-t border-white/[0.06]">
                <div className="rounded-xl bg-[#121218]/85 border border-white/[0.06] px-3.5 py-3 text-left">
                  <div className="flex items-center gap-2 text-amber-300 text-xs font-bold">
                    <ZoomIn className="w-3.5 h-3.5 shrink-0" />
                    <span>2400 px/s Zoom</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-1 leading-snug">
                    Pinch, wheel, or tap 2s / 1s / 0.5s with a centered playhead cutter.
                  </p>
                </div>
                <div className="rounded-xl bg-[#121218]/85 border border-white/[0.06] px-3.5 py-3 text-left">
                  <div className="flex items-center gap-2 text-emerald-300 text-xs font-bold">
                    <Scissors className="w-3.5 h-3.5 shrink-0" />
                    <span>Chop &amp; Review Loop</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-1 leading-snug">
                    Auto-crossfade splices with a locked green loop to verify every cut.
                  </p>
                </div>
                <div className="rounded-xl bg-[#121218]/85 border border-white/[0.06] px-3.5 py-3 text-left">
                  <div className="flex items-center gap-2 text-sky-300 text-xs font-bold">
                    <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                    <span>Enhance Voice DSP</span>
                  </div>
                  <p className="text-[11px] text-zinc-400 mt-1 leading-snug">
                    Studio mic boost, EQ curve, noise gate, and 320k MP3 export.
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-1 min-h-0 overflow-hidden">
            {/* Sticky Left Track Headers */}
            <div
              className="shrink-0 flex flex-col border-r border-white/[0.08] bg-[#121218] z-20"
              style={{ width: headerWidth }}
            >
              <div
                className="shrink-0 border-b border-white/[0.09] px-2 flex flex-col justify-center bg-[#15151d]"
                style={{ height: RULER_HEIGHT }}
              >
                <span className="text-[9px] font-bold tracking-[0.12em] text-zinc-400">
                  TRACKS ({tracks.length})
                </span>
                <span className="font-mono-tabular text-[9px] text-amber-300/90 leading-tight mt-0.5 truncate">
                  {formatTimeHundredths(playheadSec)}
                </span>
              </div>
              <div
                className="flex-1 overflow-y-auto studio-scroll"
                onScroll={(e) => {
                  if (trackScrollYRef.current) {
                    trackScrollYRef.current.scrollTop = e.currentTarget.scrollTop;
                  }
                }}
              >
                {tracks.map((track) => {
                  const pal = TRACK_PALETTES[track.color];
                  const isSelected = track.id === selectedTrackId;
                  return (
                    <div
                      key={track.id}
                      onClick={() => onSelectTrack(track.id)}
                      className={`border-b border-white/[0.06] px-2 py-2 flex flex-col justify-between transition-colors cursor-pointer ${
                        isSelected ? 'bg-[#1b1b25]' : 'bg-[#121218] hover:bg-[#171720]'
                      }`}
                      style={{ height: trackHeight }}
                    >
                      <div className="flex items-center justify-between gap-1 min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0 flex-1">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: pal.accentHex }}
                          />
                          {editingTrackId === track.id ? (
                            <input
                              type="text"
                              autoFocus
                              value={editingTrackName}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => setEditingTrackName(e.target.value)}
                              onBlur={() => {
                                const trimmed = editingTrackName.trim();
                                if (trimmed && onRenameTrack) onRenameTrack(track.id, trimmed);
                                setEditingTrackId(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  const trimmed = editingTrackName.trim();
                                  if (trimmed && onRenameTrack) onRenameTrack(track.id, trimmed);
                                  setEditingTrackId(null);
                                } else if (e.key === 'Escape') {
                                  setEditingTrackId(null);
                                }
                              }}
                              className="w-full min-w-0 bg-[#09090d] border border-amber-400/60 rounded px-1 py-0.5 text-[10px] font-bold text-zinc-100 focus:outline-none"
                            />
                          ) : (
                            <span
                              className="text-[11px] font-bold text-zinc-100 truncate cursor-text"
                              title="Double-click to rename"
                              onDoubleClick={(e) => {
                                e.stopPropagation();
                                if (onRenameTrack) {
                                  setEditingTrackId(track.id);
                                  setEditingTrackName(track.name);
                                }
                              }}
                            >
                              {track.name}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center shrink-0">
                          {onRenameTrack && !isCompactHeader && editingTrackId !== track.id && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingTrackId(track.id);
                                setEditingTrackName(track.name);
                              }}
                              className="text-zinc-600 hover:text-zinc-200 p-0.5 rounded cursor-pointer"
                              title="Rename track"
                              aria-label={`Rename ${track.name}`}
                            >
                              <Pencil className="w-2.5 h-2.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRemoveTrack(track.id);
                            }}
                            className="text-zinc-500 hover:text-rose-400 p-0.5 rounded cursor-pointer"
                            title={`Remove ${track.name}`}
                            aria-label={`Remove ${track.name}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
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

                      <div className="font-mono-tabular text-[9px] text-zinc-400 flex items-center justify-between">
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

            {/* Viewport-locked Stage: Ruler + Grid + Virtualized Waveforms + Markers */}
            <div
              ref={stageRef}
              className="flex-1 min-w-0 flex flex-col relative overflow-hidden bg-[#0a0a0f]"
            >
              {/* 3-Tier Precision Time Ruler */}
              <div
                onPointerDown={handleRulerPointerDown}
                onPointerMove={handleRulerPointerMove}
                onPointerUp={handleRulerPointerUp}
                onPointerCancel={handleRulerPointerUp}
                className="shrink-0 relative bg-gradient-to-b from-[#191922] to-[#121218] border-b border-white/[0.12] select-none cursor-ew-resize touch-none overflow-hidden"
                style={{ height: RULER_HEIGHT }}
                title="Drag to scrub playhead · Scroll wheel to zoom at cursor"
              >
                {rulerTicks.map((tick) => (
                  <div
                    key={tick.sec}
                    className="absolute top-0 bottom-0 pointer-events-none"
                    style={{ left: tick.x }}
                  >
                    <div
                      className={`w-px absolute bottom-0 ${
                        tick.tier === 'major'
                          ? 'h-4 bg-zinc-300/80'
                          : tick.tier === 'mid'
                            ? 'h-2.5 bg-zinc-500/60'
                            : 'h-1.5 bg-zinc-600/45'
                      }`}
                    />
                    {tick.label && (
                      <span className="font-mono-tabular text-[10px] font-medium text-zinc-200 absolute top-1 left-1.5 whitespace-nowrap">
                        {tick.label}
                      </span>
                    )}
                  </div>
                ))}

                {/* Floating live playhead time flag inside ruler */}
                {showPlayhead && (
                  <div
                    className="absolute bottom-0 z-30 pointer-events-none -translate-x-1/2"
                    style={{ left: clamp(playheadX, 28, viewportWidthPx - 28) }}
                  >
                    <div className="px-1.5 py-0.5 rounded-t bg-red-600 text-white font-mono-tabular text-[9px] font-bold shadow-[0_0_8px_rgba(220,38,38,0.6)] whitespace-nowrap">
                      {formatTimeHundredths(playheadSec)}
                    </div>
                  </div>
                )}
              </div>

              {/* Vertical-scrollable Lanes Container (Horizontal position controlled by camera!) */}
              <div
                ref={trackScrollYRef}
                onPointerDown={handleLanePointerDown}
                onPointerMove={handleLanePointerMove}
                onPointerUp={handleLanePointerUp}
                onPointerCancel={handleLanePointerUp}
                className={`flex-1 overflow-y-auto overflow-x-hidden studio-scroll relative select-none touch-none ${
                  pointerMode === 'pan' ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'
                }`}
              >
                <div
                  className="relative w-full"
                  style={{ height: Math.max(tracks.length * trackHeight, 100) }}
                >
                  {/* Vertical Studio Time Gridlines aligned with major/mid ruler ticks */}
                  <div className="absolute inset-0 pointer-events-none z-0">
                    {rulerTicks.map((tick) =>
                      tick.tier === 'minor' ? null : (
                        <div
                          key={tick.sec}
                          className={`absolute top-0 bottom-0 w-px ${
                            tick.tier === 'major' ? 'bg-white/[0.065]' : 'bg-white/[0.028]'
                          }`}
                          style={{ left: tick.x }}
                        />
                      ),
                    )}
                  </div>

                  {/* Track Lanes & Virtualized Clip Waveforms */}
                  {tracks.map((track) => {
                    const pal = TRACK_PALETTES[track.color];
                    const isTrackMuted = track.muted || (hasSolo && !track.solo);
                    const gainMul = dbToGain(track.volumeDb);

                    return (
                      <div
                        key={track.id}
                        className="relative border-b border-white/[0.07] z-[1]"
                        style={{ height: trackHeight }}
                      >
                        {track.clips.map((clip) => {
                          const cStartX = timeToX(clip.startSec);
                          const cEndX = timeToX(clip.startSec + clip.durationSec);
                          if (cEndX < 0 || cStartX > viewportWidthPx) return null;

                          const boxLeft = Math.max(-2, cStartX);
                          const boxRight = Math.min(viewportWidthPx + 2, cEndX);
                          const boxWidth = Math.max(3, boxRight - boxLeft);
                          const isSelected = clip.id === selectedClipId;
                          const headerClipWidth = boxWidth;

                          return (
                            <React.Fragment key={clip.id}>
                              {/* Clip background region box */}
                              <div
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectClip(track.id, clip.id);
                                }}
                                className={`absolute top-1.5 bottom-1.5 rounded-lg border overflow-hidden transition-colors ${
                                  pal.clipBg
                                } ${
                                  isSelected
                                    ? `${pal.clipSelectedBorder} ring-1 ring-white/40`
                                    : pal.clipBorder
                                }`}
                                style={{
                                  left: boxLeft,
                                  width: boxWidth,
                                  borderLeftWidth: cStartX >= -2 ? 1.5 : 0,
                                  borderRightWidth: cEndX <= viewportWidthPx + 2 ? 1.5 : 0,
                                  borderTopLeftRadius: cStartX >= -2 ? 8 : 0,
                                  borderBottomLeftRadius: cStartX >= -2 ? 8 : 0,
                                  borderTopRightRadius: cEndX <= viewportWidthPx + 2 ? 8 : 0,
                                  borderBottomRightRadius: cEndX <= viewportWidthPx + 2 ? 8 : 0,
                                }}
                              >
                                {headerClipWidth > 54 && (
                                  <div className="relative z-10 flex items-center justify-between gap-2 px-1.5 pt-1 pointer-events-none">
                                    <span
                                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-semibold backdrop-blur-sm max-w-full ${pal.badgeBg} ${pal.badgeText}`}
                                    >
                                      <span className="truncate">{clip.name}</span>
                                      <span className="font-mono-tabular opacity-75 shrink-0">
                                        {formatTimeHundredths(clip.durationSec)}
                                      </span>
                                      {clip.spliceCount && clip.spliceCount > 0 ? (
                                        <span className="font-mono-tabular opacity-90 shrink-0">
                                          ·{clip.spliceCount}
                                        </span>
                                      ) : null}
                                    </span>
                                  </div>
                                )}
                              </div>

                              {/* Viewport-locked dual-layer waveform canvas */}
                              <div
                                className="absolute pointer-events-none z-[2]"
                                style={{ top: 10, bottom: 8, left: 0, right: 0 }}
                              >
                                <ClipWaveformSlice
                                  buffer={clip.buffer}
                                  clipStartSec={clip.startSec}
                                  clipDurationSec={clip.durationSec}
                                  viewStartSec={clampedViewStartSec}
                                  pxPerSec={pxPerSec}
                                  viewportWidthPx={viewportWidthPx}
                                  heightPx={trackHeight - 18}
                                  colorHex={pal.waveBar}
                                  mutedColorHex={pal.waveBarMuted}
                                  isMuted={isTrackMuted}
                                  gainMultiplier={gainMul}
                                />
                              </div>
                            </React.Fragment>
                          );
                        })}
                      </div>
                    );
                  })}

                  {/* Custom GREEN Loop Overlay with wide draggable GREEN handles */}
                  {reviewLoop && reviewLoopRight >= -18 && reviewLoopLeft <= viewportWidthPx + 18 && (
                    <>
                      <div
                        className="absolute top-0 bottom-0 pointer-events-none z-10 border-x-2 border-emerald-400 bg-emerald-500/16"
                        style={{
                          left: Math.max(-4, reviewLoopLeft),
                          width: Math.max(
                            4,
                            Math.min(viewportWidthPx + 4, reviewLoopRight) - Math.max(-4, reviewLoopLeft),
                          ),
                          boxShadow: 'inset 0 0 18px rgba(16, 185, 129, 0.25)',
                        }}
                      >
                        {reviewLoopLeft >= -10 && (
                          <div className="absolute top-6 left-1 px-1.5 py-0.5 rounded bg-emerald-500/90 text-zinc-950 font-mono-tabular text-[8px] font-extrabold shadow whitespace-nowrap">
                            LOOP {(reviewLoop.endSec - reviewLoop.startSec).toFixed(2)}s
                          </div>
                        )}
                      </div>

                      {/* Draggable GREEN Loop Start handle */}
                      {reviewLoopLeft >= -20 && reviewLoopLeft <= viewportWidthPx + 20 && (
                        <div
                          onPointerDown={startPinDrag('loop', 'in')}
                          onPointerMove={movePinDrag}
                          onPointerUp={endPinDrag}
                          onPointerCancel={endPinDrag}
                          className="touch-none cursor-ew-resize absolute top-0 bottom-0 z-25 w-9 -translate-x-1/2 flex flex-col items-center"
                          style={{ left: reviewLoopLeft }}
                          title={`Loop start: ${formatTimeHundredths(reviewLoop.startSec)} (Drag to adjust)`}
                        >
                          <div className="w-[2.5px] h-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                          <div className="absolute bottom-1 px-1.5 py-0.5 rounded bg-emerald-400 text-zinc-950 text-[8px] font-mono-tabular font-extrabold shadow whitespace-nowrap">
                            L [
                          </div>
                        </div>
                      )}

                      {/* Draggable GREEN Loop End handle */}
                      {reviewLoopRight >= -20 && reviewLoopRight <= viewportWidthPx + 20 && (
                        <div
                          onPointerDown={startPinDrag('loop', 'out')}
                          onPointerMove={movePinDrag}
                          onPointerUp={endPinDrag}
                          onPointerCancel={endPinDrag}
                          className="touch-none cursor-ew-resize absolute top-0 bottom-0 z-25 w-9 -translate-x-1/2 flex flex-col items-center"
                          style={{ left: reviewLoopRight }}
                          title={`Loop end: ${formatTimeHundredths(reviewLoop.endSec)} (Drag to adjust)`}
                        >
                          <div className="w-[2.5px] h-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
                          <div className="absolute bottom-1 px-1.5 py-0.5 rounded bg-emerald-400 text-zinc-950 text-[8px] font-mono-tabular font-extrabold shadow whitespace-nowrap">
                            L ]
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {/* Custom RED Cut Range Overlay with wide draggable RED IN / OUT handles */}
                  {cutRange && cutRight >= -18 && cutLeft <= viewportWidthPx + 18 && (
                    <>
                      <div
                        className="absolute top-0 bottom-0 z-20 bg-red-500/30 border-x-2 border-red-400 pointer-events-none"
                        style={{
                          left: Math.max(-4, cutLeft),
                          width: Math.max(2, Math.min(viewportWidthPx + 4, cutRight) - Math.max(-4, cutLeft)),
                          boxShadow: 'inset 0 0 18px rgba(239, 68, 68, 0.32)',
                        }}
                      />

                      {/* Draggable RED Cut Start handle */}
                      {cutLeft >= -20 && cutLeft <= viewportWidthPx + 20 && (
                        <div
                          onPointerDown={startPinDrag('cut', 'in')}
                          onPointerMove={movePinDrag}
                          onPointerUp={endPinDrag}
                          onPointerCancel={endPinDrag}
                          className="touch-none cursor-ew-resize absolute top-0 bottom-0 z-35 w-9 -translate-x-1/2 flex flex-col items-center"
                          style={{ left: cutLeft }}
                          title={`Cut start: ${formatTimeHundredths(cutRange.startSec)} (Drag to trim)`}
                        >
                          <div className="w-[2.5px] h-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.95)]" />
                          <div className="absolute top-0.5 px-1.5 py-0.5 rounded bg-red-500 text-white text-[8px] font-mono-tabular font-extrabold shadow whitespace-nowrap">
                            IN
                          </div>
                        </div>
                      )}

                      {/* Draggable RED Cut End handle */}
                      {cutRight >= -20 && cutRight <= viewportWidthPx + 20 && (
                        <div
                          onPointerDown={startPinDrag('cut', 'out')}
                          onPointerMove={movePinDrag}
                          onPointerUp={endPinDrag}
                          onPointerCancel={endPinDrag}
                          className="touch-none cursor-ew-resize absolute top-0 bottom-0 z-35 w-9 -translate-x-1/2 flex flex-col items-center"
                          style={{ left: cutRight }}
                          title={`Cut end: ${formatTimeHundredths(cutRange.endSec)} (Drag to trim)`}
                        >
                          <div className="w-[2.5px] h-full bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.95)]" />
                          <div className="absolute top-0.5 px-1.5 py-0.5 rounded bg-red-500 text-white text-[8px] font-mono-tabular font-extrabold shadow whitespace-nowrap">
                            OUT
                          </div>
                        </div>
                      )}
                    </>
                  )}

                  {/* Subtle Master Fade In / Fade Out envelope ramps */}
                  {fadeInSec > 0.05 && timeToX(fadeInSec) > 0 && (
                    <svg
                      className="absolute top-0 bottom-0 pointer-events-none z-[15]"
                      style={{ left: timeToX(0), width: Math.max(4, fadeInSec * pxPerSec), height: '100%' }}
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                    >
                      <polygon points="0,0 100,0 0,100" fill="rgba(9,9,12,0.52)" />
                      <line x1="0" y1="100" x2="100" y2="0" stroke="rgba(251,191,36,0.75)" strokeWidth="2" />
                    </svg>
                  )}
                  {fadeOutSec > 0.05 && timeToX(safeDuration) > 0 && timeToX(safeDuration - fadeOutSec) < viewportWidthPx && (
                    <svg
                      className="absolute top-0 bottom-0 pointer-events-none z-[15]"
                      style={{
                        left: timeToX(Math.max(0, safeDuration - fadeOutSec)),
                        width: Math.max(4, fadeOutSec * pxPerSec),
                        height: '100%',
                      }}
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                    >
                      <polygon points="0,0 100,0 100,100" fill="rgba(9,9,12,0.52)" />
                      <line x1="0" y1="0" x2="100" y2="100" stroke="rgba(251,191,36,0.75)" strokeWidth="2" />
                    </svg>
                  )}

                  {/* Bright WHITE Playhead so GREEN Loop & RED Cut stand out with 100% contrast */}
                  {showPlayhead && (
                    <div
                      className="absolute top-0 bottom-0 w-[2px] bg-white z-40 pointer-events-none shadow-[0_0_8px_rgba(255,255,255,0.85)]"
                      style={{ left: playheadX }}
                    >
                      <div className="absolute -top-[1px] -left-[5px] w-0 h-0 border-l-[6px] border-r-[6px] border-t-[7px] border-l-transparent border-r-transparent border-t-white" />
                      <div className="absolute -bottom-[1px] -left-[5px] w-0 h-0 border-l-[6px] border-r-[6px] border-b-[7px] border-l-transparent border-r-transparent border-b-white" />
                    </div>
                  )}
                </div>
              </div>

              {/* Precision Horizontal Pan Scrollbar when zoomed */}
              {isZoomed && (
                <div className="shrink-0 h-5 px-2 bg-[#111117] border-t border-white/[0.08] flex items-center gap-2">
                  <input
                    type="range"
                    min={0}
                    max={safeDuration}
                    step={Math.max(0.005, safeDuration / 1000)}
                    value={centerPlayhead ? playheadSec : clamp(clampedViewStartSec, 0, safeDuration)}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (centerPlayhead) {
                        onSeek(val);
                      } else {
                        setViewStartSec(clamp(val, minViewStartSec, maxViewStartSec));
                      }
                    }}
                    aria-label={centerPlayhead ? 'Scrub playhead position' : 'Pan timeline horizontally'}
                    className="studio-range flex-1"
                  />
                  <span className="font-mono-tabular text-[9px] text-zinc-400 whitespace-nowrap shrink-0">
                    {formatTimeHundredths(Math.max(0, clampedViewStartSec))}–{formatTimeHundredths(Math.min(safeDuration, viewEndSec))}
                  </span>
                </div>
              )}
            </div>

            {/* Right-edge dB Gutters */}
            <div
              className="shrink-0 flex flex-col border-l border-white/[0.08] bg-[#111116] z-20"
              style={{ width: DB_GUTTER_WIDTH }}
            >
              <div
                className="shrink-0 border-b border-white/[0.09] flex items-center justify-center text-[8px] font-mono-tabular font-bold text-zinc-400 bg-[#15151d]"
                style={{ height: RULER_HEIGHT }}
              >
                dB
              </div>
              <div className="flex-1 overflow-hidden">
                {tracks.map((track) => {
                  const pk = trackPeakMap.get(track.id) ?? -96;
                  const isHot = pk > -0.8;
                  return (
                    <div
                      key={track.id}
                      className="border-b border-white/[0.06] flex flex-col items-center justify-between py-2 font-mono-tabular text-[8px]"
                      style={{ height: trackHeight }}
                    >
                      <span className="text-zinc-500">0</span>
                      <span className="text-zinc-600">−6</span>
                      <span className={`font-bold ${isHot ? 'text-red-400' : 'text-emerald-400/95'}`}>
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

      {/* Overview Minimap + Professional Zoom Toolbar (shrink-0 so NEVER overlaps TransportDeck!) */}
      <div className="shrink-0 flex flex-col gap-1.5">
        {/* Interactive Overview Minimap */}
        <div
          ref={minimapRef}
          onPointerDown={handleMinimapPointerDown}
          onPointerMove={handleMinimapPointerMove}
          onPointerUp={handleMinimapPointerUp}
          onPointerCancel={handleMinimapPointerUp}
          className="relative h-7 sm:h-9 rounded-lg bg-[#0c0c11] border border-white/[0.08] overflow-hidden cursor-pointer select-none touch-none shrink-0"
          title="Drag box to pan · Tap anywhere to jump"
        >
          <div className="absolute inset-0 flex items-center px-0.5 gap-[1px]">
            {Array.from({ length: 160 }).map((_, idx) => {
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

          {reviewLoop && tracks.length > 0 && (
            <div
              className="absolute inset-y-0 bg-emerald-500/35 border-x border-emerald-400 pointer-events-none"
              style={{
                left: `${(reviewLoop.startSec / safeDuration) * 100}%`,
                width: `${Math.max(0.8, ((reviewLoop.endSec - reviewLoop.startSec) / safeDuration) * 100)}%`,
              }}
            />
          )}

          {cutRange && tracks.length > 0 && (
            <div
              className="absolute inset-y-0 bg-red-500/50 border-x border-red-400 pointer-events-none"
              style={{
                left: `${(cutRange.startSec / safeDuration) * 100}%`,
                width: `${Math.max(0.5, ((cutRange.endSec - cutRange.startSec) / safeDuration) * 100)}%`,
              }}
            />
          )}

          {/* Active camera viewport window */}
          {tracks.length > 0 && (
            <div
              className={`absolute inset-y-0 pointer-events-none ${
                isZoomed
                  ? 'border-2 border-amber-400/90 bg-amber-400/[0.12] rounded-sm shadow-[0_0_10px_rgba(251,191,36,0.25)]'
                  : 'border border-white/25 bg-white/[0.04]'
              }`}
              style={{
                left: `${visibleStartRatio * 100}%`,
                width: `${visibleWidthRatio * 100}%`,
              }}
            />
          )}

          {tracks.length > 0 && (
            <div
              className="absolute inset-y-0 w-[2px] bg-white pointer-events-none"
              style={{ left: `${(playheadSec / safeDuration) * 100}%` }}
            />
          )}
        </div>

        {/* Dedicated Studio Zoom Bar with One-Tap Precision Presets (clean non-overlapping layout) */}
        <div className="shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 bg-[#121218] border border-white/[0.08] rounded-xl px-2 py-1.5 overflow-hidden">
          {/* Quick window presets: Fit | 10s | 5s | 2s | 1s | 0.5s */}
          <div className="flex items-center gap-1 overflow-x-auto overflow-y-hidden studio-scroll min-w-0">
            <ZoomIn className="w-3.5 h-3.5 text-amber-400 shrink-0 mr-0.5" />
            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={() => zoomAtAnchor(null)}
              className={`h-7 px-2.5 rounded-md text-[10px] font-bold tracking-wide cursor-pointer disabled:opacity-35 transition-colors whitespace-nowrap ${
                !isZoomed
                  ? 'bg-amber-400 text-zinc-950'
                  : 'bg-[#09090d] text-zinc-300 border border-white/[0.07] hover:text-white'
              }`}
            >
              Fit
            </button>

            {ZOOM_WINDOW_PRESETS.map((preset) => {
              const targetPx = viewportWidthPx / preset.sec;
              const isPresetActive =
                isZoomed && Math.abs(pxPerSec - targetPx) / targetPx < 0.14;
              return (
                <button
                  key={preset.label}
                  type="button"
                  disabled={tracks.length === 0 || safeDuration <= preset.sec * 0.5}
                  onClick={() => zoomToWindowSeconds(preset.sec)}
                  className={`h-7 px-2 rounded-md font-mono-tabular text-[10px] font-semibold cursor-pointer disabled:opacity-30 transition-colors whitespace-nowrap ${
                    isPresetActive
                      ? 'bg-amber-400 text-zinc-950'
                      : 'bg-[#09090d] text-zinc-300 border border-white/[0.07] hover:text-white'
                  }`}
                  title={`Zoom so ${preset.label} fills the timeline`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Smooth Logarithmic Slider + -/+ Buttons + Live Scale Readout */}
          <div className="flex items-center gap-1.5 shrink-0 sm:ml-auto">
            {isZoomed && (
              <span className="font-mono-tabular text-[10px] text-amber-300 hidden md:inline mr-1 whitespace-nowrap">
                {visibleDurationSec < 10
                  ? `${visibleDurationSec.toFixed(2)}s view`
                  : `${visibleDurationSec.toFixed(1)}s view`}
                {' · '}
                {Math.round(pxPerSec)} px/s
              </span>
            )}

            <button
              type="button"
              disabled={tracks.length === 0 || !isZoomed}
              onClick={() => zoomAtAnchor(pxPerSec / 1.6)}
              className="silicon-btn h-7 w-7 rounded-md flex items-center justify-center text-zinc-200 cursor-pointer disabled:opacity-30 shrink-0"
              aria-label="Zoom out"
              title="Zoom out (-)"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>

            <input
              type="range"
              min={0}
              max={1}
              step={0.002}
              value={zoomSliderVal}
              disabled={tracks.length === 0}
              onChange={(e) => {
                const t = Number(e.target.value);
                if (t <= 0.005) {
                  zoomAtAnchor(null);
                } else {
                  const next = Math.exp(logMin + t * (logMax - logMin));
                  zoomAtAnchor(next);
                }
              }}
              aria-label="Timeline zoom"
              className="studio-range flex-1 sm:flex-none sm:w-28 md:w-32 min-w-0"
            />

            <button
              type="button"
              disabled={tracks.length === 0 || pxPerSec >= maxPxPerSec * 0.99}
              onClick={() => zoomAtAnchor(pxPerSec * 1.6)}
              className="silicon-btn h-7 w-7 rounded-md flex items-center justify-center text-zinc-200 cursor-pointer disabled:opacity-30"
              aria-label="Zoom in"
              title="Zoom in (+)"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>

            {isZoomed && (
              <button
                type="button"
                onClick={() =>
                  setViewStartSec(clamp(playheadSec - visibleDurationSec / 2, 0, maxViewStartSec))
                }
                className="silicon-btn h-7 w-7 rounded-md flex items-center justify-center text-amber-300 hover:text-amber-200 cursor-pointer"
                aria-label="Center on playhead"
                title="Center view on playhead"
              >
                <LocateFixed className="w-3.5 h-3.5" />
              </button>
            )}

            {/* Quick pan buttons when zoomed */}
            {isZoomed && (
              <div className="hidden md:flex items-center gap-0.5 ml-1 border-l border-white/10 pl-1.5">
                <button
                  type="button"
                  onClick={() => panBySeconds(-visibleDurationSec * 0.5)}
                  disabled={clampedViewStartSec <= 0.001}
                  className="silicon-btn h-7 px-1.5 rounded text-[10px] font-mono-tabular text-zinc-300 cursor-pointer disabled:opacity-30"
                  title="Pan left"
                >
                  ‹
                </button>
                <button
                  type="button"
                  onClick={() => panBySeconds(visibleDurationSec * 0.5)}
                  disabled={clampedViewStartSec >= maxViewStartSec - 0.001}
                  className="silicon-btn h-7 px-1.5 rounded text-[10px] font-mono-tabular text-zinc-300 cursor-pointer disabled:opacity-30"
                  title="Pan right"
                >
                  ›
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
