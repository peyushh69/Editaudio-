import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Plus,
  Redo2,
  RotateCcw,
  Trash2,
  Undo2,
  Volume2,
  VolumeX,
  Wind,
  ArrowDownToLine,
  Eraser,
} from 'lucide-react';
import type { CutRange, GainPoint, ReviewLoop, Track } from '../types/studio';
import {
  ENV_MAX_DB,
  ENV_MIN_DB,
  TRACK_PALETTES,
  clamp,
  createId,
  evaluateEnvelopeDb,
  extractWaveformSlicePeaks,
  formatDb,
  formatTimeHundredths,
  sortGainPoints,
} from '../utils/audioUtils';

export interface GainEnvelopePanelProps {
  tracks: Track[];
  selectedTrack: Track | null;
  durationSec: number;
  playheadSec: number;
  cutRange: CutRange | null;
  reviewLoop: ReviewLoop | null;
  masterDb: number;
  masterMuted: boolean;
  signalL: number;
  signalR: number;
  canUndo: boolean;
  canRedo: boolean;
  compact?: boolean;
  onSelectTrack: (trackId: string) => void;
  onSeek: (sec: number) => void;
  onChangeTrackEnvelope: (trackId: string, points: GainPoint[]) => void;
  onToggleTrackEnvelopeEnabled: (trackId: string) => void;
  onChangeTrackVolumeDb: (trackId: string, db: number) => void;
  onChangeMasterDb: (db: number) => void;
  onToggleMasterMute: () => void;
  onAutoLevelEnvelope: (trackId: string) => void;
  onDuckBreathsEnvelope: (trackId: string) => void;
  onDipRangeEnvelope: (trackId: string, startSec: number, endSec: number) => void;
  onAutoLevelTrackPeak: () => void;
  onBeginEditHistory: () => void;
  onUndo: () => void;
  onRedo: () => void;
}

const DB_GRID_LINES = [12, 6, 0, -12, -24, -36] as const;
const RULER_H = 18;
const RIGHT_GUTTER = 34;

function dbToNormY(db: number): number {
  return (ENV_MAX_DB - clamp(db, ENV_MIN_DB, ENV_MAX_DB)) / (ENV_MAX_DB - ENV_MIN_DB);
}

function normYToDb(norm: number): number {
  const raw = ENV_MAX_DB - clamp(norm, 0, 1) * (ENV_MAX_DB - ENV_MIN_DB);
  // Magnetic snap near 0 dB for effortless reset while dragging
  if (Math.abs(raw) <= 0.8) return 0;
  if (raw <= ENV_MIN_DB + 0.6) return ENV_MIN_DB;
  return Number(raw.toFixed(1));
}

function formatEnvDb(db: number): string {
  if (db <= ENV_MIN_DB + 0.5) return '-∞';
  const sign = db > 0.05 ? '+' : '';
  return `${sign}${db.toFixed(1)}`;
}

export const GainEnvelopePanel: React.FC<GainEnvelopePanelProps> = ({
  tracks,
  selectedTrack,
  durationSec,
  playheadSec,
  cutRange,
  reviewLoop,
  masterDb,
  masterMuted,
  signalL,
  signalR,
  canUndo,
  canRedo,
  compact = false,
  onSelectTrack,
  onSeek,
  onChangeTrackEnvelope,
  onToggleTrackEnvelopeEnabled,
  onChangeTrackVolumeDb,
  onChangeMasterDb,
  onToggleMasterMute,
  onAutoLevelEnvelope,
  onDuckBreathsEnvelope,
  onDipRangeEnvelope,
  onAutoLevelTrackPeak,
  onBeginEditHistory,
  onUndo,
  onRedo,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 320, height: compact ? 136 : 210 });
  const [selectedPointId, setSelectedPointId] = useState<string | null>(null);
  const [windowSpanSec, setWindowSpanSec] = useState<number | null>(null); // null = Fit whole timeline
  const [viewStartSec, setViewStartSec] = useState(0);
  const [isDraggingNode, setIsDraggingNode] = useState(false);

  const dragRef = useRef<{
    pointId: string;
    historyPushed: boolean;
    lastTapTime: number;
    lastTapId: string | null;
  } | null>(null);
  const scrubRef = useRef(false);

  const track = selectedTrack;
  const points = useMemo(() => track?.gainEnvelope ?? [], [track]);
  const enabled = track?.envelopeEnabled ?? true;
  const accentHex = track ? TRACK_PALETTES[track.color].accentHex : '#38bdf8';

  // Measure container width/height responsively
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(200, Math.round(entry.contentRect.width));
        const h = Math.max(120, Math.round(entry.contentRect.height));
        setSize((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset selected point if track changes or point vanished via Undo/Cut
  useEffect(() => {
    if (selectedPointId && !points.some((p) => p.id === selectedPointId)) {
      setSelectedPointId(null);
    }
  }, [points, selectedPointId]);

  const effectiveDuration = Math.max(0.1, durationSec);
  const visibleSpan = windowSpanSec === null ? effectiveDuration : clamp(windowSpanSec, 0.5, effectiveDuration);
  const maxStart = Math.max(0, effectiveDuration - visibleSpan);
  const clampedStart = clamp(viewStartSec, 0, maxStart);
  const clampedEnd = clampedStart + visibleSpan;

  // Keep zoomed view clamped when audio is chopped/shortened
  useEffect(() => {
    if (viewStartSec > maxStart) {
      setViewStartSec(maxStart);
    }
  }, [maxStart, viewStartSec]);

  const plotW = Math.max(120, size.width - RIGHT_GUTTER);
  const plotH = Math.max(90, size.height - RULER_H);
  const zeroY = dbToNormY(0) * plotH;

  const timeToX = useCallback(
    (sec: number) => ((sec - clampedStart) / visibleSpan) * plotW,
    [clampedStart, visibleSpan, plotW],
  );
  const xToTime = useCallback(
    (x: number) => clamp(clampedStart + (x / plotW) * visibleSpan, 0, durationSec),
    [clampedStart, visibleSpan, plotW, durationSec],
  );
  const dbToY = useCallback((db: number) => dbToNormY(db) * plotH, [plotH]);
  const yToDb = useCallback((y: number) => normYToDb(y / plotH), [plotH]);

  // Draw dim real waveform behind automation curve for surgical alignment
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.max(1, Math.round(plotW * dpr));
    canvas.height = Math.max(1, Math.round(plotH * dpr));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, plotW, plotH);
    if (!track || durationSec <= 0) return;

    const barCount = Math.max(40, Math.min(360, Math.floor(plotW / 2.2)));
    const centerY = plotH * 0.5;
    const maxAmpH = plotH * 0.44;
    const envelopeActive = enabled && points.length > 0;

    ctx.fillStyle = `${accentHex}35`;
    const barW = Math.max(1.2, plotW / barCount - 0.6);

    for (const clip of track.clips) {
      const clipEnd = clip.startSec + clip.durationSec;
      const visStart = Math.max(clampedStart, clip.startSec);
      const visEnd = Math.min(clampedEnd, clipEnd);
      if (visEnd <= visStart) continue;

      const x0 = timeToX(visStart);
      const x1 = timeToX(visEnd);
      const sliceBars = Math.max(1, Math.round(((x1 - x0) / plotW) * barCount));
      const peaks = extractWaveformSlicePeaks(
        clip.buffer,
        visStart - clip.startSec,
        visEnd - clip.startSec,
        sliceBars,
      );

      for (let i = 0; i < sliceBars; i++) {
        const bx = x0 + (i / sliceBars) * (x1 - x0);
        const bt = xToTime(bx);
        const rawPeak = peaks[i];
        // Visually preview modulated waveform height while preserving ghost original
        const envDb = envelopeActive ? evaluateEnvelopeDb(points, bt) : 0;
        const envMult = envDb <= ENV_MIN_DB + 0.5 ? 0 : Math.pow(10, clamp(envDb, -36, 12) / 20);
        const hGhost = Math.max(1.5, rawPeak * maxAmpH);
        const hLive = Math.max(rawPeak > 0.01 ? 1 : 0, Math.min(maxAmpH * 1.08, rawPeak * maxAmpH * envMult));

        if (envelopeActive && Math.abs(envDb) > 0.3) {
          ctx.fillStyle = 'rgba(255,255,255,0.08)';
          ctx.fillRect(bx, centerY - hGhost, barW, hGhost * 2);
          ctx.fillStyle = envDb > 0 ? 'rgba(56,189,248,0.44)' : `${accentHex}55`;
          ctx.fillRect(bx, centerY - hLive, barW, hLive * 2);
        } else {
          ctx.fillStyle = `${accentHex}38`;
          ctx.fillRect(bx, centerY - hGhost, barW, hGhost * 2);
        }
      }
    }
  }, [track, durationSec, clampedStart, clampedEnd, plotW, plotH, accentHex, enabled, points, timeToX, xToTime]);

  // Build SVG polyline & area paths for the envelope curve
  const { linePath, areaPath, visiblePoints } = useMemo(() => {
    if (durationSec <= 0) {
      return { linePath: '', areaPath: '', visiblePoints: [] as Array<GainPoint & { x: number; y: number }> };
    }
    const sorted = sortGainPoints(points);
    const startDb = sorted.length > 0 ? evaluateEnvelopeDb(sorted, clampedStart) : 0;
    const endDb = sorted.length > 0 ? evaluateEnvelopeDb(sorted, clampedEnd) : 0;

    const polyPts: Array<{ x: number; y: number }> = [{ x: 0, y: dbToY(startDb) }];
    for (const p of sorted) {
      if (p.timeSec > clampedStart && p.timeSec < clampedEnd) {
        polyPts.push({ x: timeToX(p.timeSec), y: dbToY(p.gainDb) });
      }
    }
    polyPts.push({ x: plotW, y: dbToY(endDb) });

    const line = polyPts
      .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ');
    const area = `${line} L ${plotW.toFixed(1)} ${zeroY.toFixed(1)} L 0 ${zeroY.toFixed(1)} Z`;

    const vis = sorted
      .filter((p) => p.timeSec >= clampedStart - 0.02 && p.timeSec <= clampedEnd + 0.02)
      .map((p) => ({
        ...p,
        x: clamp(timeToX(p.timeSec), 0, plotW),
        y: dbToY(p.gainDb),
      }));

    return { linePath: line, areaPath: area, visiblePoints: vis };
  }, [points, durationSec, clampedStart, clampedEnd, plotW, zeroY, timeToX, dbToY]);

  const currentGainDb = useMemo(
    () => (enabled && points.length > 0 ? evaluateEnvelopeDb(points, playheadSec) : 0),
    [enabled, points, playheadSec],
  );
  const selectedPoint = useMemo(
    () => points.find((p) => p.id === selectedPointId) ?? null,
    [points, selectedPointId],
  );

  // Active Loop or Cut range for one-tap Dip Range action
  const dipTarget = useMemo(() => {
    if (cutRange && cutRange.endSec - cutRange.startSec >= 0.04) {
      return { label: 'Dip Cut', color: 'red', start: cutRange.startSec, end: cutRange.endSec };
    }
    if (reviewLoop && reviewLoop.endSec - reviewLoop.startSec >= 0.04) {
      return { label: 'Dip Loop', color: 'emerald', start: reviewLoop.startSec, end: reviewLoop.endSec };
    }
    return null;
  }, [cutRange, reviewLoop]);

  const playheadX = timeToX(playheadSec);
  const showPlayhead = durationSec > 0 && playheadX >= -2 && playheadX <= plotW + 2;
  const playheadDotY = dbToY(currentGainDb);

  // Pointer helpers inside SVG plot
  const getPlotCoords = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: clamp(e.clientX - rect.left, 0, plotW),
      y: clamp(e.clientY - rect.top - RULER_H, 0, plotH),
      rawY: e.clientY - rect.top,
    };
  };

  const handleSvgPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!track || durationSec <= 0) return;
    const { x, y, rawY } = getPlotCoords(e);

    // Top ruler scrub
    if (rawY <= RULER_H + 2) {
      scrubRef.current = true;
      e.currentTarget.setPointerCapture(e.pointerId);
      onSeek(xToTime(x));
      return;
    }

    // Hit-test existing visible nodes first (generous 22px mobile hit radius)
    let hit: (GainPoint & { x: number; y: number }) | null = null;
    let bestDist = 22;
    for (const vp of visiblePoints) {
      const dist = Math.hypot(vp.x - x, vp.y - y);
      if (dist <= bestDist) {
        bestDist = dist;
        hit = vp;
      }
    }

    if (hit) {
      const now = Date.now();
      const prevTap = dragRef.current;
      // Double-tap resets node cleanly to 0 dB
      if (prevTap && prevTap.lastTapId === hit.id && now - prevTap.lastTapTime < 300) {
        onBeginEditHistory();
        const resetPts = points.map((p) => (p.id === hit!.id ? { ...p, gainDb: 0 } : p));
        onChangeTrackEnvelope(track.id, resetPts);
        setSelectedPointId(hit.id);
        dragRef.current = null;
        return;
      }

      setSelectedPointId(hit.id);
      setIsDraggingNode(true);
      dragRef.current = {
        pointId: hit.id,
        historyPushed: false,
        lastTapTime: now,
        lastTapId: hit.id,
      };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }

    // Tap empty area -> create a new automation node right there & begin dragging it
    onBeginEditHistory();
    const newTime = Number(xToTime(x).toFixed(2));
    const newDb = yToDb(y);
    const newPt: GainPoint = { id: createId('gp'), timeSec: newTime, gainDb: newDb };
    onChangeTrackEnvelope(track.id, sortGainPoints([...points, newPt]));
    setSelectedPointId(newPt.id);
    setIsDraggingNode(true);
    dragRef.current = {
      pointId: newPt.id,
      historyPushed: true,
      lastTapTime: Date.now(),
      lastTapId: newPt.id,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!track || durationSec <= 0) return;
    const { x, y } = getPlotCoords(e);

    if (scrubRef.current) {
      onSeek(xToTime(x));
      return;
    }

    const drag = dragRef.current;
    if (!drag || !isDraggingNode) return;

    if (!drag.historyPushed) {
      onBeginEditHistory();
      drag.historyPushed = true;
    }

    const nextTime = Number(xToTime(x).toFixed(2));
    const nextDb = yToDb(y);
    const updated = sortGainPoints(
      points.map((p) => (p.id === drag.pointId ? { ...p, timeSec: nextTime, gainDb: nextDb } : p)),
    );
    onChangeTrackEnvelope(track.id, updated);
  };

  const handleSvgPointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    scrubRef.current = false;
    setIsDraggingNode(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore if not captured
    }
  };

  const handleAddNodeAtPlayhead = () => {
    if (!track || durationSec <= 0) return;
    onBeginEditHistory();
    const t = Number(clamp(playheadSec, 0, durationSec).toFixed(2));
    const existingNear = points.find((p) => Math.abs(p.timeSec - t) < 0.03);
    if (existingNear) {
      setSelectedPointId(existingNear.id);
      return;
    }
    const newPt: GainPoint = {
      id: createId('gp'),
      timeSec: t,
      gainDb: Number(evaluateEnvelopeDb(points, t).toFixed(1)),
    };
    onChangeTrackEnvelope(track.id, sortGainPoints([...points, newPt]));
    setSelectedPointId(newPt.id);
  };

  const handleDeleteSelectedPoint = () => {
    if (!track || !selectedPointId) return;
    onBeginEditHistory();
    onChangeTrackEnvelope(
      track.id,
      points.filter((p) => p.id !== selectedPointId),
    );
    setSelectedPointId(null);
  };

  const handleClearEnvelope = () => {
    if (!track || points.length === 0) return;
    onBeginEditHistory();
    onChangeTrackEnvelope(track.id, []);
    setSelectedPointId(null);
  };

  const handleZoomTo = (span: number | null) => {
    setWindowSpanSec(span);
    if (span === null) {
      setViewStartSec(0);
    } else {
      setViewStartSec(clamp(playheadSec - span * 0.5, 0, Math.max(0, effectiveDuration - span)));
    }
  };

  const handleZoomLoop = () => {
    if (!reviewLoop) return;
    const span = clamp((reviewLoop.endSec - reviewLoop.startSec) * 1.25, 0.5, effectiveDuration);
    setWindowSpanSec(span);
    const center = (reviewLoop.startSec + reviewLoop.endSec) / 2;
    setViewStartSec(clamp(center - span / 2, 0, Math.max(0, effectiveDuration - span)));
  };

  // Horizontal tick labels along top ruler
  const rulerTicks = useMemo(() => {
    const count = plotW < 340 ? 4 : 6;
    const step = visibleSpan / count;
    const ticks: Array<{ x: number; label: string }> = [];
    for (let i = 0; i <= count; i++) {
      const sec = clampedStart + i * step;
      ticks.push({
        x: (i / count) * plotW,
        label: formatTimeHundredths(sec).replace(/\.00$/, ''),
      });
    }
    return ticks;
  }, [plotW, visibleSpan, clampedStart]);

  const overPeak = signalL >= 0.96 || signalR >= 0.96;

  return (
    <div className="hardware-chassis rounded-xl p-2 sm:p-2.5 flex flex-col gap-2 min-w-0 h-full overflow-hidden">
      {/* Header: Title + Track Pills + Bypass + Undo/Redo */}
      <div className="flex items-center justify-between gap-1.5 shrink-0 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[10px] font-bold tracking-[0.14em] text-zinc-300 whitespace-nowrap">
            GAIN ENVELOPE
          </span>
          <span className="text-[9px] font-mono-tabular px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-400">
            {points.length} {points.length === 1 ? 'pt' : 'pts'}
          </span>
          <button
            type="button"
            disabled={!track}
            onClick={() => track && onToggleTrackEnvelopeEnabled(track.id)}
            className={`h-6 px-2 rounded-md text-[10px] font-bold tracking-wider border transition-colors cursor-pointer disabled:opacity-35 ${
              enabled
                ? 'bg-sky-500/20 border-sky-400/60 text-sky-200 shadow-[0_0_8px_rgba(56,189,248,0.2)]'
                : 'silicon-btn text-zinc-400'
            }`}
          >
            {enabled ? 'AUTO ON' : 'BYPASS'}
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            aria-label="Undo envelope edit"
            title="Undo"
            className="silicon-btn h-6 w-7 rounded flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer disabled:opacity-30"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            aria-label="Redo envelope edit"
            title="Redo"
            className="silicon-btn h-6 w-7 rounded flex items-center justify-center text-zinc-300 hover:text-white cursor-pointer disabled:opacity-30"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Track Switcher Pills (only when multi-track) */}
      {tracks.length > 1 && (
        <div className="flex items-center gap-1 overflow-x-auto studio-scroll pb-0.5 shrink-0">
          {tracks.map((t) => {
            const active = t.id === track?.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => onSelectTrack(t.id)}
                className={`h-6 px-2 rounded-md text-[10px] font-semibold border inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                  active
                    ? 'bg-white/[0.1] border-white/25 text-white'
                    : 'bg-[#0c0c10] border-white/[0.06] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: TRACK_PALETTES[t.color].accentHex }}
                />
                <span className="truncate max-w-[110px]">{t.name}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Interactive Waveform + Automation Curve Viewport */}
      <div
        ref={containerRef}
        className={`relative rounded-xl border border-white/[0.08] bg-[#0a0a0e] overflow-hidden select-none ${
          compact ? 'h-[136px] shrink-0' : 'flex-1 min-h-[168px]'
        }`}
      >
        {!track || durationSec <= 0 ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center gap-1.5">
            <Activity className="w-6 h-6 text-sky-400/70" />
            <p className="text-xs font-semibold text-zinc-300">No Audio Loaded</p>
            <p className="text-[11px] text-zinc-500 max-w-[260px]">
              Upload a voice or podcast track to draw custom Gain Envelope fades, duck breaths, or auto-level quiet words.
            </p>
          </div>
        ) : (
          <>
            {/* Dim waveform canvas underneath SVG curve */}
            <canvas
              ref={canvasRef}
              className="pointer-events-none absolute left-0"
              style={{ top: RULER_H, width: plotW, height: plotH }}
            />

            <svg
              width={size.width}
              height={size.height}
              onPointerDown={handleSvgPointerDown}
              onPointerMove={handleSvgPointerMove}
              onPointerUp={handleSvgPointerUp}
              onPointerCancel={handleSvgPointerUp}
              className="absolute inset-0 touch-none cursor-crosshair"
            >
              <defs>
                <clipPath id="env-clip-above-zero">
                  <rect x={0} y={0} width={plotW} height={Math.max(0, zeroY)} />
                </clipPath>
                <clipPath id="env-clip-below-zero">
                  <rect x={0} y={zeroY} width={plotW} height={Math.max(0, plotH - zeroY)} />
                </clipPath>
              </defs>

              {/* Top mini ruler strip */}
              <rect x={0} y={0} width={plotW} height={RULER_H} fill="rgba(16,16,22,0.92)" />
              <line x1={0} y1={RULER_H} x2={size.width} y2={RULER_H} stroke="rgba(255,255,255,0.08)" />
              {rulerTicks.map((tk, idx) => (
                <g key={idx}>
                  <line x1={tk.x} y1={RULER_H - 4} x2={tk.x} y2={RULER_H} stroke="rgba(255,255,255,0.22)" />
                  <text
                    x={idx === 0 ? 4 : idx === rulerTicks.length - 1 ? plotW - 4 : tk.x}
                    y={12}
                    textAnchor={idx === 0 ? 'start' : idx === rulerTicks.length - 1 ? 'end' : 'middle'}
                    className="fill-zinc-400 text-[9px] font-mono"
                  >
                    {tk.label}
                  </text>
                </g>
              ))}

              {/* Right dB gutter background */}
              <rect x={plotW} y={0} width={RIGHT_GUTTER} height={size.height} fill="#0e0e14" />
              <line x1={plotW} y1={0} x2={plotW} y2={size.height} stroke="rgba(255,255,255,0.08)" />

              {/* Plot group offset by ruler height */}
              <g transform={`translate(0, ${RULER_H})`}>
                {/* Active GREEN Loop & RED Cut backdrop bands */}
                {reviewLoop && reviewLoop.endSec > clampedStart && reviewLoop.startSec < clampedEnd && (
                  <rect
                    x={Math.max(0, timeToX(reviewLoop.startSec))}
                    y={0}
                    width={Math.max(
                      1,
                      Math.min(plotW, timeToX(reviewLoop.endSec)) - Math.max(0, timeToX(reviewLoop.startSec)),
                    )}
                    height={plotH}
                    fill="rgba(16,185,129,0.10)"
                    stroke="rgba(52,211,153,0.45)"
                    strokeWidth={1}
                    strokeDasharray="3 3"
                  />
                )}
                {cutRange && cutRange.endSec > clampedStart && cutRange.startSec < clampedEnd && (
                  <rect
                    x={Math.max(0, timeToX(cutRange.startSec))}
                    y={0}
                    width={Math.max(
                      1,
                      Math.min(plotW, timeToX(cutRange.endSec)) - Math.max(0, timeToX(cutRange.startSec)),
                    )}
                    height={plotH}
                    fill="rgba(239,68,68,0.12)"
                    stroke="rgba(248,113,113,0.55)"
                    strokeWidth={1}
                    strokeDasharray="3 2"
                  />
                )}

                {/* Horizontal dB gridlines & labels */}
                {DB_GRID_LINES.map((db) => {
                  const y = dbToY(db);
                  const isZero = db === 0;
                  return (
                    <g key={db}>
                      <line
                        x1={0}
                        y1={y}
                        x2={plotW}
                        y2={y}
                        stroke={isZero ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.07)'}
                        strokeDasharray={isZero ? '4 3' : undefined}
                        strokeWidth={isZero ? 1.1 : 1}
                      />
                      <text
                        x={plotW + RIGHT_GUTTER - 4}
                        y={clamp(y + 3, 9, plotH - 3)}
                        textAnchor="end"
                        className={`text-[8.5px] font-mono ${isZero ? 'fill-zinc-200 font-bold' : 'fill-zinc-500'}`}
                      >
                        {db > 0 ? `+${db}` : db === 0 ? '0dB' : db}
                      </text>
                    </g>
                  );
                })}

                {/* Gain curve boost/duck area fills */}
                {areaPath && (
                  <g opacity={enabled ? 1 : 0.25}>
                    <path
                      d={areaPath}
                      fill="rgba(56,189,248,0.22)"
                      clipPath="url(#env-clip-above-zero)"
                    />
                    <path
                      d={areaPath}
                      fill="rgba(245,158,11,0.20)"
                      clipPath="url(#env-clip-below-zero)"
                    />
                  </g>
                )}

                {/* Main Gain Envelope line */}
                {linePath && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke={enabled ? '#38bdf8' : '#71717a'}
                    strokeWidth={enabled ? 2.2 : 1.4}
                    strokeDasharray={enabled ? undefined : '4 4'}
                    strokeLinejoin="round"
                  />
                )}

                {/* Live white playhead + envelope value bead */}
                {showPlayhead && (
                  <g>
                    <line
                      x1={playheadX}
                      y1={-RULER_H}
                      x2={playheadX}
                      y2={plotH}
                      stroke="rgba(255,255,255,0.88)"
                      strokeWidth={1.5}
                    />
                    <circle
                      cx={playheadX}
                      cy={playheadDotY}
                      r={4}
                      fill="#ffffff"
                      stroke="#09090c"
                      strokeWidth={1.5}
                    />
                  </g>
                )}

                {/* Draggable automation nodes */}
                {visiblePoints.map((pt) => {
                  const sel = pt.id === selectedPointId;
                  const nodeColor = !enabled
                    ? '#71717a'
                    : pt.gainDb > 0.2
                      ? '#38bdf8'
                      : pt.gainDb < -0.2
                        ? '#f59e0b'
                        : '#e4e4e7';
                  return (
                    <g key={pt.id}>
                      {sel && (
                        <circle
                          cx={pt.x}
                          cy={pt.y}
                          r={12}
                          fill={`${nodeColor}33`}
                          stroke={nodeColor}
                          strokeWidth={1}
                        />
                      )}
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={sel ? 6.5 : 5}
                        fill={nodeColor}
                        stroke="#09090c"
                        strokeWidth={1.8}
                      />
                    </g>
                  );
                })}
              </g>
            </svg>

            {/* Floating tooltip badge for selected node while editing */}
            {selectedPoint && (
              <div
                className="pointer-events-none absolute top-5 left-2 px-1.5 py-0.5 rounded bg-black/80 border border-white/15 text-[10px] font-mono-tabular font-semibold text-zinc-100"
              >
                {formatTimeHundredths(selectedPoint.timeSec)} ·{' '}
                <span
                  className={
                    selectedPoint.gainDb > 0.2
                      ? 'text-sky-300'
                      : selectedPoint.gainDb < -0.2
                        ? 'text-amber-300'
                        : 'text-zinc-300'
                  }
                >
                  {formatEnvDb(selectedPoint.gainDb)} dB
                </span>
              </div>
            )}
          </>
        )}
      </div>

      {/* Zoom Presets + Scroll Bar */}
      {track && durationSec > 0 && (
        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
          <div className="flex items-center gap-1">
            {(
              [
                { label: 'Fit', span: null },
                { label: '10s', span: 10 },
                { label: '5s', span: 5 },
                { label: '2s', span: 2 },
              ] as const
            ).map((opt) => {
              const active =
                opt.span === null
                  ? windowSpanSec === null
                  : windowSpanSec !== null && Math.abs(windowSpanSec - opt.span) < 0.05;
              const disabled = opt.span !== null && opt.span >= durationSec;
              return (
                <button
                  key={opt.label}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleZoomTo(opt.span)}
                  className={`h-6 px-1.5 rounded text-[10px] font-semibold border cursor-pointer disabled:opacity-30 transition-colors ${
                    active
                      ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                      : 'bg-[#0c0c10] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
            {reviewLoop && (
              <button
                type="button"
                onClick={handleZoomLoop}
                className="h-6 px-1.5 rounded text-[10px] font-semibold border bg-emerald-500/15 border-emerald-400/45 text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
              >
                Loop
              </button>
            )}
          </div>

          {maxStart > 0.05 && (
            <input
              type="range"
              min={0}
              max={maxStart}
              step={0.02}
              value={clampedStart}
              onChange={(e) => setViewStartSec(Number(e.target.value))}
              aria-label="Scroll envelope timeline"
              className="studio-range flex-1 min-w-[70px]"
            />
          )}

          <div className="ml-auto flex items-center gap-1 text-[10px] font-mono-tabular whitespace-nowrap">
            <span className="text-zinc-500">{formatTimeHundredths(playheadSec)}</span>
            <span
              className={`font-bold px-1.5 py-0.5 rounded bg-black/45 border border-white/[0.07] ${
                currentGainDb > 0.2
                  ? 'text-sky-300'
                  : currentGainDb < -0.2
                    ? 'text-amber-300'
                    : 'text-zinc-300'
              }`}
            >
              {formatEnvDb(currentGainDb)} dB
            </span>
          </div>
        </div>
      )}

      {/* Selected Node Fine-Tune OR Track Base Gain Row */}
      <div className="rounded-lg bg-[#0d0d12] border border-white/[0.07] px-2.5 py-1.5 flex items-center gap-2 shrink-0 flex-wrap">
        {selectedPoint && track ? (
          <>
            <span className="text-[10px] font-mono-tabular text-sky-300 font-semibold whitespace-nowrap">
              Node {formatEnvDb(selectedPoint.gainDb)} dB
            </span>
            <input
              type="range"
              min={ENV_MIN_DB}
              max={ENV_MAX_DB}
              step={0.5}
              value={selectedPoint.gainDb}
              onPointerDown={() => onBeginEditHistory()}
              onChange={(e) => {
                const val = Number(e.target.value);
                const nextDb = Math.abs(val) <= 0.4 ? 0 : val;
                onChangeTrackEnvelope(
                  track.id,
                  points.map((p) => (p.id === selectedPoint.id ? { ...p, gainDb: nextDb } : p)),
                );
              }}
              aria-label="Selected automation point gain in dB"
              className="studio-range flex-1 min-w-[90px]"
            />
            <button
              type="button"
              onClick={() => {
                onBeginEditHistory();
                onChangeTrackEnvelope(
                  track.id,
                  points.map((p) => (p.id === selectedPoint.id ? { ...p, gainDb: 0 } : p)),
                );
              }}
              className="silicon-btn h-6 px-2 rounded text-[10px] font-mono-tabular text-zinc-200 inline-flex items-center gap-1 cursor-pointer"
              title="Reset node to 0 dB"
            >
              <RotateCcw className="w-3 h-3" />
              0 dB
            </button>
            <button
              type="button"
              onClick={handleDeleteSelectedPoint}
              className="h-6 w-7 rounded bg-red-500/20 border border-red-400/45 text-red-200 hover:bg-red-500/30 flex items-center justify-center cursor-pointer"
              aria-label="Delete selected node"
              title="Delete node"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </>
        ) : (
          <>
            <span className="text-[10px] font-semibold text-zinc-400 whitespace-nowrap">
              Base {track ? `${formatDb(track.volumeDb)} dB` : '0.0 dB'}
            </span>
            <input
              type="range"
              min={-24}
              max={12}
              step={0.5}
              disabled={!track}
              value={track ? clamp(track.volumeDb, -24, 12) : 0}
              onPointerDown={() => track && onBeginEditHistory()}
              onChange={(e) => track && onChangeTrackVolumeDb(track.id, Number(e.target.value))}
              aria-label="Track base volume in dB"
              className="studio-range flex-1 min-w-[80px] disabled:opacity-40"
            />
            <button
              type="button"
              disabled={tracks.length === 0}
              onClick={onAutoLevelTrackPeak}
              className="h-6 px-2 rounded bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-[10px] font-semibold hover:bg-emerald-500/25 cursor-pointer disabled:opacity-35 whitespace-nowrap"
            >
              Norm −1 dB
            </button>
          </>
        )}
      </div>

      {/* One-Tap Voice Automation Action Row */}
      <div className="flex items-center gap-1.5 overflow-x-auto studio-scroll pb-0.5 shrink-0">
        <button
          type="button"
          disabled={!track || durationSec <= 0.2}
          onClick={() => track && onAutoLevelEnvelope(track.id)}
          className="h-7 px-2.5 rounded-lg bg-sky-500/20 border border-sky-400/50 text-sky-200 hover:bg-sky-500/30 text-[10px] font-bold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-35 shrink-0"
        >
          <Activity className="w-3.5 h-3.5" />
          Auto Level
        </button>

        <button
          type="button"
          disabled={!track || durationSec <= 0.2}
          onClick={() => track && onDuckBreathsEnvelope(track.id)}
          className="h-7 px-2.5 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-200 hover:bg-amber-500/30 text-[10px] font-bold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-35 shrink-0"
        >
          <Wind className="w-3.5 h-3.5" />
          Duck Breaths
        </button>

        <button
          type="button"
          disabled={!track || !dipTarget}
          onClick={() => track && dipTarget && onDipRangeEnvelope(track.id, dipTarget.start, dipTarget.end)}
          title={dipTarget ? 'Smoothly dip selected range by −14 dB without cutting timing' : 'Select a Loop or Cut range first'}
          className={`h-7 px-2.5 rounded-lg border text-[10px] font-bold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-35 shrink-0 ${
            dipTarget?.color === 'red'
              ? 'bg-red-500/20 border-red-400/50 text-red-200 hover:bg-red-500/30'
              : 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/30'
          }`}
        >
          <ArrowDownToLine className="w-3.5 h-3.5" />
          {dipTarget ? dipTarget.label : 'Dip Range'}
        </button>

        <button
          type="button"
          disabled={!track || durationSec <= 0}
          onClick={handleAddNodeAtPlayhead}
          className="silicon-btn h-7 px-2.5 rounded-lg text-[10px] font-semibold text-zinc-200 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-35 shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Node
        </button>

        <button
          type="button"
          disabled={!track || points.length === 0}
          onClick={handleClearEnvelope}
          className="silicon-btn h-7 px-2 rounded-lg text-[10px] font-semibold text-zinc-400 hover:text-rose-200 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-35 ml-auto shrink-0"
        >
          <Eraser className="w-3.5 h-3.5" />
          Clear
        </button>
      </div>

      {/* Compact Master Output + Live Dual L/R Signal Meter Footer */}
      <div className="pt-1.5 border-t border-white/[0.06] flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onToggleMasterMute}
          className={`h-6 px-2 rounded text-[10px] font-bold border inline-flex items-center gap-1 cursor-pointer shrink-0 ${
            masterMuted
              ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
              : 'silicon-btn text-zinc-300'
          }`}
          aria-label="Toggle master mute"
        >
          {masterMuted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
          <span>OUT</span>
        </button>

        <input
          type="range"
          min={-40}
          max={12}
          step={0.5}
          value={masterDb}
          onChange={(e) => onChangeMasterDb(Number(e.target.value))}
          aria-label="Master output volume in dB"
          className="studio-range w-24 sm:w-32 shrink-0"
        />

        <span className="text-[10px] font-mono-tabular text-zinc-300 w-11 text-right shrink-0">
          {formatDb(masterDb)} dB
        </span>

        {/* Inline slim dual L/R peak meter */}
        <div className="flex-1 min-w-[60px] flex flex-col gap-[3px]">
          {[signalL, signalR].map((lvl, idx) => (
            <div key={idx} className="h-[5px] rounded-full bg-[#09090d] overflow-hidden border border-white/[0.06]">
              <div
                className="h-full rounded-full transition-[width] duration-75"
                style={{
                  width: `${Math.round(clamp(lvl, 0, 1) * 100)}%`,
                  background:
                    lvl >= 0.92
                      ? 'linear-gradient(90deg, #22c55e 0%, #f59e0b 70%, #ef4444 100%)'
                      : lvl >= 0.7
                        ? 'linear-gradient(90deg, #22c55e 0%, #f59e0b 100%)'
                        : '#22c55e',
                }}
              />
            </div>
          ))}
        </div>

        <span
          className={`text-[9px] font-mono-tabular font-bold px-1 rounded shrink-0 ${
            overPeak ? 'bg-red-500/25 text-red-300' : 'text-zinc-500'
          }`}
        >
          {overPeak ? 'OVER' : 'L/R'}
        </span>
      </div>
    </div>
  );
};
