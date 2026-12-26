import React, { useEffect, useRef } from 'react';
import { clamp, extractWaveformSlicePeaks } from '../utils/audioUtils';

export interface ClipWaveformSliceProps {
  buffer: AudioBuffer;
  clipStartSec: number;
  clipDurationSec: number;
  pxPerSec: number;
  /** Scroll offset of the timeline track area in px */
  scrollLeftPx: number;
  /** Visible width of the timeline track area in px */
  viewportWidthPx: number;
  /** Height of the clip canvas container in px */
  heightPx: number;
  colorHex: string;
  mutedColorHex: string;
  isMuted: boolean;
  /** Amplitude visual gain multiplier (from track fader dB) */
  gainMultiplier: number;
}

const OVERSCAN_PX = 160;
const MAX_CANVAS_WIDTH_PX = 4096;

/**
 * Virtualized horizontal waveform slice canvas:
 * Allocates ONLY a canvas covering the visible clip window + overscan,
 * extracting exact peak bars directly from AudioBuffer.getChannelData(0/1).
 */
export const ClipWaveformSlice: React.FC<ClipWaveformSliceProps> = React.memo(
  ({
    buffer,
    clipStartSec,
    clipDurationSec,
    pxPerSec,
    scrollLeftPx,
    viewportWidthPx,
    heightPx,
    colorHex,
    mutedColorHex,
    isMuted,
    gainMultiplier,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    const clipLeftPx = clipStartSec * pxPerSec;
    const clipWidthPx = Math.max(1, clipDurationSec * pxPerSec);

    // Compute visible horizontal range in clip-local pixel coordinates
    const visStartGlobal = Math.max(0, scrollLeftPx - OVERSCAN_PX);
    const visEndGlobal = scrollLeftPx + viewportWidthPx + OVERSCAN_PX;
    const localStartPx = clamp(Math.floor(visStartGlobal - clipLeftPx), 0, clipWidthPx);
    const localEndPx = clamp(Math.ceil(visEndGlobal - clipLeftPx), localStartPx, clipWidthPx);
    const sliceWidthPx = Math.min(MAX_CANVAS_WIDTH_PX, Math.max(0, Math.round(localEndPx - localStartPx)));

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas || sliceWidthPx <= 0 || heightPx <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(1, Math.round(sliceWidthPx * dpr));
      const targetH = Math.max(1, Math.round(heightPx * dpr));

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, sliceWidthPx, heightPx);

      const midY = heightPx / 2;

      // Draw subtle horizontal centerline axis when zoomed deeply
      if (pxPerSec >= 40) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.12)';
        ctx.fillRect(0, Math.round(midY) - 0.5, sliceWidthPx, 1);
      }

      const startSec = clamp(localStartPx / pxPerSec, 0, clipDurationSec);
      const endSec = clamp((localStartPx + sliceWidthPx) / pxPerSec, startSec, clipDurationSec);
      if (endSec <= startSec) return;

      // Rounded vertical-bar pitch scales slightly when deeply zoomed
      const barStep = pxPerSec >= 240 ? 4 : 3;
      const barWidth = pxPerSec >= 240 ? 2.5 : 2;
      const barCount = Math.max(1, Math.floor(sliceWidthPx / barStep));

      const peaks = extractWaveformSlicePeaks(buffer, startSec, endSec, barCount);
      const maxAmp = Math.max(4, heightPx * 0.43);
      const visualGain = clamp(gainMultiplier, 0.08, 2.2);

      ctx.fillStyle = isMuted ? mutedColorHex : colorHex;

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
    }, [
      buffer,
      clipDurationSec,
      pxPerSec,
      localStartPx,
      sliceWidthPx,
      heightPx,
      colorHex,
      mutedColorHex,
      isMuted,
      gainMultiplier,
    ]);

    if (sliceWidthPx <= 0) return null;

    return (
      <canvas
        ref={canvasRef}
        className="absolute top-0 pointer-events-none"
        style={{
          left: localStartPx,
          width: sliceWidthPx,
          height: heightPx,
        }}
      />
    );
  },
);

ClipWaveformSlice.displayName = 'ClipWaveformSlice';
