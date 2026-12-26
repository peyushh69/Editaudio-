import React, { useEffect, useRef } from 'react';
import { clamp, extractWaveformSlicePeaks } from '../utils/audioUtils';

export interface ClipWaveformSliceProps {
  buffer: AudioBuffer;
  clipStartSec: number;
  clipDurationSec: number;
  /** Left edge of the visible timeline camera in seconds */
  viewStartSec: number;
  /** Current horizontal zoom in pixels per second */
  pxPerSec: number;
  /** Visible width of the timeline track area in pixels */
  viewportWidthPx: number;
  /** Height of the clip canvas container in pixels */
  heightPx: number;
  colorHex: string;
  mutedColorHex: string;
  isMuted: boolean;
  /** Amplitude visual gain multiplier (from track fader dB) */
  gainMultiplier: number;
  /** Optional subtle inner highlight tint for dual-layer broadcast waveform look */
  coreAlpha?: number;
}

/**
 * Extracts both peak AND approximate RMS amplitude per bar for the visible slice,
 * giving the waveform a rich dual-layer professional DAW appearance (outer peaks + inner body).
 */
function extractSlicePeakAndRms(
  buffer: AudioBuffer,
  startSec: number,
  endSec: number,
  barCount: number,
): { peaks: Float32Array; rms: Float32Array } {
  const count = Math.max(1, Math.floor(barCount));
  const peaks = new Float32Array(count);
  const rms = new Float32Array(count);

  const sampleRate = buffer.sampleRate;
  const totalSamples = buffer.length;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;

  const s0 = clamp(Math.floor(startSec * sampleRate), 0, totalSamples);
  const s1 = clamp(Math.ceil(endSec * sampleRate), s0, totalSamples);
  const span = s1 - s0;
  if (span <= 0) return { peaks, rms };

  const samplesPerBar = span / count;

  for (let i = 0; i < count; i++) {
    const bStart = s0 + Math.floor(i * samplesPerBar);
    const bEnd = Math.min(totalSamples, Math.max(bStart + 1, s0 + Math.floor((i + 1) * samplesPerBar)));
    const blockLen = bEnd - bStart;
    const step = blockLen > 512 ? Math.ceil(blockLen / 192) : 1;

    let maxAbs = 0;
    let sumSq = 0;
    let samples = 0;
    for (let j = bStart; j < bEnd; j += step) {
      let v = Math.abs(ch0[j]);
      if (ch1) {
        const v2 = Math.abs(ch1[j]);
        if (v2 > v) v = v2;
      }
      if (v > maxAbs) maxAbs = v;
      sumSq += v * v;
      samples++;
    }
    peaks[i] = maxAbs > 1 ? 1 : maxAbs;
    rms[i] = samples > 0 ? Math.min(1, Math.sqrt(sumSq / samples)) : 0;
  }

  return { peaks, rms };
}

/**
 * Viewport-locked HiDPI waveform canvas for a single AudioClip.
 * Allocates ONLY a canvas covering the visible intersection of the clip and the timeline viewport,
 * allowing smooth ultra-deep zoom (up to 2,400 px/s) even on multi-hour podcasts.
 */
export const ClipWaveformSlice: React.FC<ClipWaveformSliceProps> = React.memo(
  ({
    buffer,
    clipStartSec,
    clipDurationSec,
    viewStartSec,
    pxPerSec,
    viewportWidthPx,
    heightPx,
    colorHex,
    mutedColorHex,
    isMuted,
    gainMultiplier,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    const viewEndSec = viewStartSec + viewportWidthPx / Math.max(0.001, pxPerSec);
    const clipEndSec = clipStartSec + clipDurationSec;

    // Intersect clip [clipStartSec..clipEndSec] with visible camera [viewStartSec..viewEndSec]
    const visStartSec = Math.max(clipStartSec, viewStartSec);
    const visEndSec = Math.min(clipEndSec, viewEndSec);
    const isVisible = visEndSec > visStartSec;

    const screenLeftPx = isVisible ? (visStartSec - viewStartSec) * pxPerSec : 0;
    const screenWidthPx = isVisible ? Math.max(1, (visEndSec - visStartSec) * pxPerSec) : 0;
    const canvasWidthPx = Math.min(Math.max(1, Math.ceil(viewportWidthPx + 4)), Math.ceil(screenWidthPx));

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas || !isVisible || canvasWidthPx <= 0 || heightPx <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(1, Math.round(canvasWidthPx * dpr));
      const targetH = Math.max(1, Math.round(heightPx * dpr));

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvasWidthPx, heightPx);

      const midY = heightPx / 2;
      const maxAmp = Math.max(6, heightPx * 0.44);

      // Subtle dB horizontal reference lines (-6 dB / -12 dB) + centerline when zoomed
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      const y6db = maxAmp * 0.501; // -6 dB
      ctx.fillRect(0, Math.round(midY - y6db) + 0.5, canvasWidthPx, 1);
      ctx.fillRect(0, Math.round(midY + y6db) + 0.5, canvasWidthPx, 1);

      ctx.fillStyle = pxPerSec >= 30 ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.09)';
      ctx.fillRect(0, Math.round(midY) + 0.5, canvasWidthPx, 1);

      const localStartSec = clamp(visStartSec - clipStartSec, 0, clipDurationSec);
      const localEndSec = clamp(visEndSec - clipStartSec, localStartSec, clipDurationSec);
      if (localEndSec <= localStartSec) return;

      const visualGain = clamp(gainMultiplier, 0.08, 2.5);
      const baseColor = isMuted ? mutedColorHex : colorHex;

      // Ultra-deep zoom (>= 900 px/s): draw crisp sample-level waveform line + subtle fill
      if (pxPerSec >= 900) {
        const sr = buffer.sampleRate;
        const ch0 = buffer.getChannelData(0);
        const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
        const totalSamples = buffer.length;
        const sStart = clamp(Math.floor(localStartSec * sr), 0, totalSamples - 1);
        const sEnd = clamp(Math.ceil(localEndSec * sr), sStart + 1, totalSamples);
        const span = sEnd - sStart;
        const pxSpan = Math.max(1, canvasWidthPx);

        if (span <= pxSpan * 8) {
          // Exact oscillating audio waveform trace (shows zero-crossings & breath transients)
          ctx.beginPath();
          ctx.moveTo(0, midY);
          const step = Math.max(1, Math.floor(span / (pxSpan * 2)));
          for (let j = sStart; j < sEnd; j += step) {
            const sample = ch1 ? (ch0[j] + ch1[j]) * 0.5 : ch0[j];
            const clamped = clamp(sample * visualGain, -1, 1);
            const x = ((j - sStart) / span) * pxSpan;
            const y = midY - clamped * maxAmp;
            ctx.lineTo(x, y);
          }
          ctx.strokeStyle = baseColor;
          ctx.lineWidth = 1.6;
          ctx.lineJoin = 'round';
          ctx.stroke();

          // Translucent body fill toward centerline
          ctx.lineTo(pxSpan, midY);
          ctx.closePath();
          ctx.globalAlpha = isMuted ? 0.14 : 0.22;
          ctx.fillStyle = baseColor;
          ctx.fill();
          ctx.globalAlpha = 1;
          return;
        }
      }

      // Standard / Deep zoom: rich dual-layer rounded bar waveform (outer peak + inner RMS core)
      const barStep = pxPerSec >= 180 ? 3.5 : pxPerSec >= 60 ? 3 : 2.5;
      const barWidth = pxPerSec >= 180 ? 2.2 : 1.8;
      const barCount = Math.max(1, Math.floor(canvasWidthPx / barStep));

      // Keep fast path fallback for very narrow slices
      if (barCount <= 2) {
        const p = extractWaveformSlicePeaks(buffer, localStartSec, localEndSec, barCount);
        ctx.fillStyle = baseColor;
        const h = Math.max(2, Math.min(1, p[0] * visualGain) * maxAmp * 2);
        ctx.fillRect(0, midY - h / 2, Math.max(1, canvasWidthPx), h);
        return;
      }

      const { peaks, rms } = extractSlicePeakAndRms(buffer, localStartSec, localEndSec, barCount);

      // Outer peak bars (slightly softer opacity)
      ctx.fillStyle = baseColor;
      ctx.globalAlpha = isMuted ? 0.45 : 0.68;
      for (let i = 0; i < barCount; i++) {
        const amp = Math.min(1, peaks[i] * visualGain);
        const h = Math.max(2, amp * maxAmp * 2);
        const x = i * barStep + (barStep - barWidth) / 2;
        const y = midY - h / 2;
        const r = Math.min(barWidth / 2, h / 2);
        if (typeof ctx.roundRect === 'function') {
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, h, r);
          ctx.fill();
        } else {
          ctx.fillRect(x, y, barWidth, h);
        }
      }

      // Inner dense RMS energy core (gives authentic DAW depth & shows speech vs breath)
      ctx.globalAlpha = isMuted ? 0.75 : 1;
      for (let i = 0; i < barCount; i++) {
        const rAmp = Math.min(1, rms[i] * visualGain * 1.15);
        if (rAmp < 0.015) continue;
        const h = Math.max(2, rAmp * maxAmp * 1.88);
        const x = i * barStep + (barStep - barWidth) / 2;
        const y = midY - h / 2;
        const r = Math.min(barWidth / 2, h / 2);
        if (typeof ctx.roundRect === 'function') {
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, h, r);
          ctx.fill();
        } else {
          ctx.fillRect(x, y, barWidth, h);
        }
      }
      ctx.globalAlpha = 1;
    }, [
      buffer,
      clipStartSec,
      clipDurationSec,
      visStartSec,
      visEndSec,
      isVisible,
      pxPerSec,
      canvasWidthPx,
      heightPx,
      colorHex,
      mutedColorHex,
      isMuted,
      gainMultiplier,
    ]);

    if (!isVisible || canvasWidthPx <= 0) return null;

    return (
      <canvas
        ref={canvasRef}
        className="absolute top-0 bottom-0 pointer-events-none"
        style={{
          left: screenLeftPx,
          width: canvasWidthPx,
          height: heightPx,
        }}
      />
    );
  },
);

ClipWaveformSlice.displayName = 'ClipWaveformSlice';
