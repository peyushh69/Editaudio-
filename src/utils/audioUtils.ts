import type { GainPoint, Track, TrackColor } from '../types/studio';

export const TRACK_COLOR_ORDER: TrackColor[] = ['orange', 'violet', 'rose', 'emerald', 'sky'];

export interface TrackPalette {
  name: string;
  clipBg: string;
  clipBorder: string;
  clipSelectedBorder: string;
  waveBar: string;
  waveBarMuted: string;
  badgeBg: string;
  badgeText: string;
  accentHex: string;
  dimBgHex: string;
  meterHex: string;
}

export const TRACK_PALETTES: Record<TrackColor, TrackPalette> = {
  orange: {
    name: 'Orange',
    clipBg: 'bg-orange-950/55',
    clipBorder: 'border-orange-500/45',
    clipSelectedBorder: 'border-orange-400',
    waveBar: '#fb923c',
    waveBarMuted: '#7c4a25',
    badgeBg: 'bg-orange-500/20',
    badgeText: 'text-orange-200',
    accentHex: '#f97316',
    dimBgHex: 'rgba(249, 115, 22, 0.14)',
    meterHex: '#fb923c',
  },
  violet: {
    name: 'Violet',
    clipBg: 'bg-violet-950/55',
    clipBorder: 'border-violet-500/45',
    clipSelectedBorder: 'border-violet-400',
    waveBar: '#a78bfa',
    waveBarMuted: '#58447f',
    badgeBg: 'bg-violet-500/20',
    badgeText: 'text-violet-200',
    accentHex: '#8b5cf6',
    dimBgHex: 'rgba(139, 92, 246, 0.14)',
    meterHex: '#a78bfa',
  },
  rose: {
    name: 'Rose',
    clipBg: 'bg-rose-950/55',
    clipBorder: 'border-rose-500/45',
    clipSelectedBorder: 'border-rose-400',
    waveBar: '#fb7185',
    waveBarMuted: '#7e3b48',
    badgeBg: 'bg-rose-500/20',
    badgeText: 'text-rose-200',
    accentHex: '#f43f5e',
    dimBgHex: 'rgba(244, 63, 94, 0.14)',
    meterHex: '#fb7185',
  },
  emerald: {
    name: 'Emerald',
    clipBg: 'bg-emerald-950/55',
    clipBorder: 'border-emerald-500/45',
    clipSelectedBorder: 'border-emerald-400',
    waveBar: '#34d399',
    waveBarMuted: '#2a6f56',
    badgeBg: 'bg-emerald-500/20',
    badgeText: 'text-emerald-200',
    accentHex: '#10b981',
    dimBgHex: 'rgba(16, 185, 129, 0.14)',
    meterHex: '#34d399',
  },
  sky: {
    name: 'Sky',
    clipBg: 'bg-sky-950/55',
    clipBorder: 'border-sky-500/45',
    clipSelectedBorder: 'border-sky-400',
    waveBar: '#38bdf8',
    waveBarMuted: '#25607c',
    badgeBg: 'bg-sky-500/20',
    badgeText: 'text-sky-200',
    accentHex: '#0ea5e9',
    dimBgHex: 'rgba(14, 165, 233, 0.14)',
    meterHex: '#38bdf8',
  },
};

export function createId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 10)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function dbToGain(db: number): number {
  if (db <= -39.5) return 0;
  return Math.pow(10, db / 20);
}

export function gainToDb(gain: number): number {
  if (gain <= 0.00001) return -96;
  return 20 * Math.log10(gain);
}

export function formatDb(db: number, showPlus = true): string {
  if (db <= -39.5) return '-∞';
  const rounded = Math.abs(db) < 0.05 ? 0 : db;
  const sign = showPlus && rounded > 0 ? '+' : '';
  return `${sign}${rounded.toFixed(1)}`;
}

export function formatTimeHundredths(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100 + 1e-6);
  const adjustedSecs = cs >= 100 ? secs + 1 : secs;
  const adjustedMins = adjustedSecs >= 60 ? mins + 1 : mins;
  const finalMins = adjustedMins;
  const finalSecs = adjustedSecs % 60;
  const finalCs = cs % 100;
  if (finalMins >= 60) {
    const hrs = Math.floor(finalMins / 60);
    const remMins = finalMins % 60;
    return `${hrs}:${String(remMins).padStart(2, '0')}:${String(finalSecs).padStart(2, '0')}.${String(finalCs).padStart(2, '0')}`;
  }
  return `${String(finalMins).padStart(2, '0')}:${String(finalSecs).padStart(2, '0')}.${String(finalCs).padStart(2, '0')}`;
}

export function formatTimeRuler(seconds: number, showHundredths: boolean): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  if (!showHundredths) {
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  const cs = Math.round((safe - Math.floor(safe)) * 100);
  if (cs >= 100) {
    const ns = secs + 1;
    const nm = ns >= 60 ? mins + 1 : mins;
    return `${String(nm).padStart(2, '0')}:${String(ns % 60).padStart(2, '0')}.00`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function estimateMp3Bytes(durationSec: number, bitrateKbps: number): number {
  const safeDur = Math.max(0, durationSec);
  return Math.round((safeDur * bitrateKbps * 1000) / 8);
}

export function getTimelineDuration(tracks: Track[]): number {
  let maxEnd = 0;
  for (const track of tracks) {
    for (const clip of track.clips) {
      const end = clip.startSec + clip.durationSec;
      if (end > maxEnd) maxEnd = end;
    }
  }
  return maxEnd;
}

export function getTrackPeakDb(track: Track): number {
  let peak = 0;
  for (const clip of track.clips) {
    const channels = clip.buffer.numberOfChannels;
    const len = clip.buffer.length;
    const stride = Math.max(1, Math.floor(len / 4000));
    for (let ch = 0; ch < channels; ch++) {
      const data = clip.buffer.getChannelData(ch);
      for (let i = 0; i < len; i += stride) {
        const v = Math.abs(data[i]);
        if (v > peak) peak = v;
      }
    }
  }
  const effectivePeak = peak * dbToGain(track.volumeDb);
  return gainToDb(effectivePeak);
}

export function cleanTrackName(filename: string): string {
  const withoutExt = filename.replace(/\.[^.]+$/, '');
  const trimmed = withoutExt.replace(/[_-]+/g, ' ').trim();
  return trimmed || 'Audio Track';
}

export function getAudioContextConstructor(): typeof AudioContext {
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = win.AudioContext || win.webkitAudioContext;
  if (!Ctor) {
    throw new Error('Web Audio API is not supported in this browser.');
  }
  return Ctor;
}

/**
 * Safely decodes an uploaded audio file in desktop, mobile, and iframe environments:
 * - Reads raw ArrayBuffer and passes a detached slice to decodeAudioData
 * - Resumes suspended AudioContext when allowed
 * - Supports both Promise and legacy callback forms of decodeAudioData
 * - Always closes the temporary AudioContext in finally
 */
export async function decodeAudioFileSafely(file: File): Promise<AudioBuffer> {
  if (!file || file.size === 0) {
    throw new Error(`"${file?.name || 'File'}" is empty.`);
  }

  let raw: ArrayBuffer;
  try {
    raw = await file.arrayBuffer();
  } catch {
    throw new Error(`Could not read "${file.name}". Please re-select the file.`);
  }

  const Ctor = getAudioContextConstructor();
  const ctx = new Ctor();
  try {
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // Decoding still works in most browsers even if autoplay policy keeps context suspended.
      }
    }

    const buffer = await new Promise<AudioBuffer>((resolve, reject) => {
      let settled = false;
      const onSuccess = (decoded: AudioBuffer) => {
        if (!settled) {
          settled = true;
          resolve(decoded);
        }
      };
      const onError = (err: unknown) => {
        if (!settled) {
          settled = true;
          reject(err);
        }
      };

      try {
        const maybePromise = ctx.decodeAudioData(raw, onSuccess, onError);
        if (maybePromise && typeof (maybePromise as Promise<AudioBuffer>).then === 'function') {
          (maybePromise as Promise<AudioBuffer>).then(onSuccess, onError);
        }
      } catch (err) {
        onError(err);
      }
    });

    if (!buffer || buffer.length === 0 || !Number.isFinite(buffer.duration) || buffer.duration <= 0) {
      throw new Error(`"${file.name}" contains no playable audio samples.`);
    }

    return buffer;
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Unsupported or corrupted audio format.';
    throw new Error(`Could not decode "${file.name}": ${detail}`);
  } finally {
    try {
      await ctx.close();
    } catch {
      // Ignore close errors on already-closed contexts.
    }
  }
}

/**
 * Extracts exact peak amplitudes directly from AudioBuffer.getChannelData(0/1)
 * for ONLY the requested horizontal slice [startSec..endSec].
 * Returns Float32Array of length barCount with normalized [0..1] peak values.
 */
export function extractWaveformSlicePeaks(
  buffer: AudioBuffer,
  startSec: number,
  endSec: number,
  barCount: number,
): Float32Array {
  const count = Math.max(1, Math.floor(barCount));
  const peaks = new Float32Array(count);
  const sampleRate = buffer.sampleRate;
  const totalSamples = buffer.length;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;

  const s0 = clamp(Math.floor(startSec * sampleRate), 0, totalSamples);
  const s1 = clamp(Math.ceil(endSec * sampleRate), s0, totalSamples);
  const span = s1 - s0;
  if (span <= 0) return peaks;

  const samplesPerBar = span / count;

  for (let i = 0; i < count; i++) {
    const bStart = s0 + Math.floor(i * samplesPerBar);
    const bEnd = Math.min(totalSamples, Math.max(bStart + 1, s0 + Math.floor((i + 1) * samplesPerBar)));
    const step = bEnd - bStart > 1024 ? Math.ceil((bEnd - bStart) / 256) : 1;
    let maxAbs = 0;
    for (let j = bStart; j < bEnd; j += step) {
      let v = Math.abs(ch0[j]);
      if (ch1) {
        const v2 = Math.abs(ch1[j]);
        if (v2 > v) v = v2;
      }
      if (v > maxAbs) maxAbs = v;
    }
    peaks[i] = maxAbs > 1 ? 1 : maxAbs;
  }

  return peaks;
}

/**
 * Extracts a compact waveform summary for the minimap overview bar.
 */
export function extractMinimapPeaks(tracks: Track[], totalDuration: number, buckets = 260): Float32Array {
  const out = new Float32Array(buckets);
  if (totalDuration <= 0 || tracks.length === 0) return out;
  const hasSolo = tracks.some((t) => t.solo);

  for (const track of tracks) {
    if (track.muted || (hasSolo && !track.solo)) continue;
    const gain = dbToGain(track.volumeDb);
    if (gain <= 0) continue;

    for (const clip of track.clips) {
      const startIdx = clamp(Math.floor((clip.startSec / totalDuration) * buckets), 0, buckets - 1);
      const endIdx = clamp(Math.ceil(((clip.startSec + clip.durationSec) / totalDuration) * buckets), startIdx + 1, buckets);
      const sliceCount = endIdx - startIdx;
      const slicePeaks = extractWaveformSlicePeaks(clip.buffer, 0, clip.durationSec, sliceCount);
      for (let i = 0; i < sliceCount; i++) {
        const val = Math.min(1, slicePeaks[i] * gain);
        if (val > out[startIdx + i]) out[startIdx + i] = val;
      }
    }
  }
  return out;
}

/**
 * Encodes a stereo/mono AudioBuffer into a standard 16-bit PCM WAV Blob
 * for sample-accurate single-<audio> playback routed through real-time Web Audio DSP.
 */
export function audioBufferToWavBlob(buffer: AudioBuffer): Blob {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const numFrames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true); // bits per sample
  writeString(36, 'data');
  view.setUint32(40, dataSize, true);

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  let offset = 44;
  for (let i = 0; i < numFrames; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const s = Math.max(-1, Math.min(1, channels[ch][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

export function createStandaloneAudioBuffer(
  channels: Float32Array[],
  sampleRate: number,
): AudioBuffer {
  const numChannels = channels.length;
  const length = channels[0]?.length ?? 0;
  // Use AudioBuffer constructor when supported (works cleanly without leaving AudioContexts open)
  if (typeof AudioBuffer === 'function') {
    try {
      const buf = new AudioBuffer({ numberOfChannels: numChannels, length: Math.max(1, length), sampleRate });
      for (let ch = 0; ch < numChannels; ch++) {
        buf.copyToChannel(channels[ch] as Float32Array<ArrayBuffer>, ch, 0);
      }
      return buf;
    } catch {
      // Fallback below for older engines
    }
  }
  const off = new OfflineAudioContext(numChannels, Math.max(1, length), sampleRate);
  const buf = off.createBuffer(numChannels, Math.max(1, length), sampleRate);
  for (let ch = 0; ch < numChannels; ch++) {
    buf.copyToChannel(channels[ch] as Float32Array<ArrayBuffer>, ch, 0);
  }
  return buf;
}

/* ------------------------------------------------------------------ */
/* Voice Automation / Gain Envelope Utilities                         */
/* ------------------------------------------------------------------ */

export const ENV_MIN_DB = -36;
export const ENV_MAX_DB = 12;

export function sortGainPoints(points: GainPoint[]): GainPoint[] {
  return [...points].sort((a, b) => a.timeSec - b.timeSec);
}

/**
 * Converts an envelope gain value in dB (-36 .. +12) to linear gain.
 * Values at or below -35.5 dB smoothly reach true silence (0).
 */
export function envelopeDbToGain(db: number): number {
  if (db <= ENV_MIN_DB + 0.5) return 0;
  return Math.pow(10, clamp(db, ENV_MIN_DB, ENV_MAX_DB) / 20);
}

/**
 * Evaluates the interpolated envelope dB value at any timeline timestamp.
 * Uses linear interpolation in dB so fades sound smooth and musical.
 */
export function evaluateEnvelopeDb(points: GainPoint[], timeSec: number): number {
  if (!points || points.length === 0) return 0;
  if (points.length === 1) return clamp(points[0].gainDb, ENV_MIN_DB, ENV_MAX_DB);

  if (timeSec <= points[0].timeSec) {
    return clamp(points[0].gainDb, ENV_MIN_DB, ENV_MAX_DB);
  }
  const last = points[points.length - 1];
  if (timeSec >= last.timeSec) {
    return clamp(last.gainDb, ENV_MIN_DB, ENV_MAX_DB);
  }

  // Binary search for segment [points[lo], points[lo+1]]
  let lo = 0;
  let hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid].timeSec <= timeSec) lo = mid;
    else hi = mid;
  }

  const a = points[lo];
  const b = points[hi];
  const span = b.timeSec - a.timeSec;
  if (span <= 0.0001) return clamp(b.gainDb, ENV_MIN_DB, ENV_MAX_DB);
  const t = clamp((timeSec - a.timeSec) / span, 0, 1);
  return clamp(a.gainDb + (b.gainDb - a.gainDb) * t, ENV_MIN_DB, ENV_MAX_DB);
}

export function evaluateEnvelopeGain(
  points: GainPoint[],
  timeSec: number,
  enabled = true,
): number {
  if (!enabled || !points || points.length === 0) return 1;
  return envelopeDbToGain(evaluateEnvelopeDb(points, timeSec));
}

/**
 * Builds a compact string signature for envelope state so preview mixers rebuild only when changed.
 */
export function getEnvelopeSignature(points: GainPoint[], enabled: boolean): string {
  if (!enabled || points.length === 0) return 'off';
  return points.map((p) => `${p.timeSec.toFixed(2)}:${p.gainDb.toFixed(1)}`).join(',');
}

/**
 * Ripples Gain Envelope points cleanly when a segment [cutStartSec..cutEndSec] is removed
 * so automation stays locked to the spoken words after chopping or deleting clips.
 */
export function rippleEnvelopeForCut(
  points: GainPoint[],
  cutStartSec: number,
  cutEndSec: number,
  newDurationSec: number,
): GainPoint[] {
  if (!points || points.length === 0) return [];
  const s = Math.min(cutStartSec, cutEndSec);
  const e = Math.max(cutStartSec, cutEndSec);
  const cutLen = e - s;
  if (cutLen <= 0.001) return points;

  const next: GainPoint[] = [];
  for (const pt of points) {
    if (pt.timeSec < s) {
      next.push(pt);
    } else if (pt.timeSec > e) {
      next.push({
        ...pt,
        timeSec: clamp(pt.timeSec - cutLen, 0, Math.max(0, newDurationSec)),
      });
    }
    // Points strictly inside [s..e] are dropped cleanly with the cut audio
  }
  return sortGainPoints(next);
}

/**
 * Inserts 4 smooth ramp points to dip/duck a selected range [startSec..endSec] by `dipDb`
 * (e.g. -14 dB to soften a cough, breath, or background noise without changing timing).
 */
export function insertDipRangeEnvelope(
  existing: GainPoint[],
  startSec: number,
  endSec: number,
  totalDurationSec: number,
  dipDb = -14,
  rampSec = 0.08,
): GainPoint[] {
  const s = clamp(Math.min(startSec, endSec), 0, totalDurationSec);
  const e = clamp(Math.max(startSec, endSec), s + 0.04, totalDurationSec);
  const safeRamp = Math.min(rampSec, Math.max(0.02, (e - s) * 0.25));
  const outerStart = Math.max(0, s - safeRamp);
  const outerEnd = Math.min(totalDurationSec, e + safeRamp);
  const baselineStart = existing.length > 0 ? evaluateEnvelopeDb(existing, outerStart) : 0;
  const baselineEnd = existing.length > 0 ? evaluateEnvelopeDb(existing, outerEnd) : 0;

  const kept = existing.filter((p) => p.timeSec < outerStart - 0.01 || p.timeSec > outerEnd + 0.01);
  const inserted: GainPoint[] = [
    { id: createId('gp'), timeSec: outerStart, gainDb: Number(baselineStart.toFixed(1)) },
    { id: createId('gp'), timeSec: s, gainDb: clamp(dipDb, ENV_MIN_DB, ENV_MAX_DB) },
    { id: createId('gp'), timeSec: e, gainDb: clamp(dipDb, ENV_MIN_DB, ENV_MAX_DB) },
    { id: createId('gp'), timeSec: outerEnd, gainDb: Number(baselineEnd.toFixed(1)) },
  ];
  return sortGainPoints([...kept, ...inserted]);
}

/**
 * Scans actual AudioBuffer RMS energy to generate smooth Voice Automation points.
 * - `mode === 'level'`: Auto-levels quiet/loud spoken phrases smoothly (-8 dB .. +9 dB)
 * - `mode === 'duck'`: Keeps speech at 0 dB and smoothly ducks pauses/breaths down to -18 dB
 */
export function generateVoiceAutomation(
  track: Track,
  mode: 'level' | 'duck',
): GainPoint[] {
  const sortedClips = [...track.clips].sort((a, b) => a.startSec - b.startSec);
  if (sortedClips.length === 0) return [];
  const totalDur = Math.max(
    0,
    ...sortedClips.map((c) => c.startSec + c.durationSec),
  );
  if (totalDur <= 0.2) return [];

  // Target ~180–260 analysis frames across the track (cap point count so UI remains super responsive)
  const frameSec = clamp(totalDur / 220, 0.05, 0.25);
  const frameCount = Math.max(2, Math.ceil(totalDur / frameSec));
  const frameRmsDb = new Float32Array(frameCount);
  frameRmsDb.fill(-96);

  for (const clip of sortedClips) {
    const sr = clip.buffer.sampleRate;
    const len = clip.buffer.length;
    const ch0 = clip.buffer.getChannelData(0);
    const ch1 = clip.buffer.numberOfChannels > 1 ? clip.buffer.getChannelData(1) : null;

    const firstFrame = clamp(Math.floor(clip.startSec / frameSec), 0, frameCount - 1);
    const lastFrame = clamp(Math.ceil((clip.startSec + clip.durationSec) / frameSec), firstFrame, frameCount - 1);

    for (let f = firstFrame; f <= lastFrame; f++) {
      const fStartGlobal = f * frameSec;
      const localStartSec = clamp(fStartGlobal - clip.startSec, 0, clip.durationSec);
      const localEndSec = clamp(fStartGlobal + frameSec - clip.startSec, localStartSec, clip.durationSec);
      const s0 = clamp(Math.floor(localStartSec * sr), 0, len);
      const s1 = clamp(Math.ceil(localEndSec * sr), s0, len);
      if (s1 <= s0) continue;

      const stride = s1 - s0 > 2048 ? Math.ceil((s1 - s0) / 512) : 1;
      let sumSq = 0;
      let count = 0;
      for (let i = s0; i < s1; i += stride) {
        let v = ch0[i];
        if (ch1) {
          const v2 = ch1[i];
          if (Math.abs(v2) > Math.abs(v)) v = v2;
        }
        sumSq += v * v;
        count++;
      }
      if (count > 0) {
        const rms = Math.sqrt(sumSq / count);
        const db = rms > 0.00002 ? 20 * Math.log10(rms) : -96;
        if (db > frameRmsDb[f]) frameRmsDb[f] = db;
      }
    }
  }

  // Estimate speech median loudness using frames louder than -45 dB
  const speechDbs: number[] = [];
  for (let f = 0; f < frameCount; f++) {
    if (frameRmsDb[f] > -45 && frameRmsDb[f] < -1) speechDbs.push(frameRmsDb[f]);
  }
  if (speechDbs.length === 0) return [];
  speechDbs.sort((a, b) => a - b);
  const medianSpeechDb = speechDbs[Math.floor(speechDbs.length * 0.55)] ?? -20;

  // Compute raw target gain dB per frame
  const rawGainDb = new Float32Array(frameCount);
  if (mode === 'duck') {
    const breathFloorDb = Math.max(-50, medianSpeechDb - 19);
    const duckDepthDb = -18;
    for (let f = 0; f < frameCount; f++) {
      rawGainDb[f] = frameRmsDb[f] < breathFloorDb ? duckDepthDb : 0;
    }
  } else {
    // Auto Level: bring quiet speech up gently and tame loud peaks smoothly
    const noiseIgnoreDb = Math.max(-52, medianSpeechDb - 24);
    for (let f = 0; f < frameCount; f++) {
      const d = frameRmsDb[f];
      if (d < noiseIgnoreDb) {
        rawGainDb[f] = 0; // Don't boost room hiss/silence
      } else {
        const diff = (medianSpeechDb - d) * 0.72;
        rawGainDb[f] = clamp(diff, -8, 9);
      }
    }
  }

  // Smooth raw gains (3-tap weighted average)
  const smoothed = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    const prev = rawGainDb[Math.max(0, f - 1)];
    const cur = rawGainDb[f];
    const next = rawGainDb[Math.min(frameCount - 1, f + 1)];
    smoothed[f] = prev * 0.25 + cur * 0.5 + next * 0.25;
  }

  // Simplify keyframes (Douglas-Peucker-style delta filter, cap ~56 nodes for crisp touch dragging)
  const points: GainPoint[] = [];
  const minDeltaDb = mode === 'duck' ? 2.5 : 1.3;
  points.push({
    id: createId('gp'),
    timeSec: 0,
    gainDb: Number(smoothed[0].toFixed(1)),
  });

  let lastEmittedDb = smoothed[0];
  let lastEmittedFrame = 0;

  for (let f = 1; f < frameCount - 1; f++) {
    const val = smoothed[f];
    const nextVal = smoothed[f + 1];
    const changeFromLast = Math.abs(val - lastEmittedDb);
    const isTransitionEdge = Math.abs(nextVal - val) > minDeltaDb * 0.7 && f - lastEmittedFrame >= 1;
    if (changeFromLast >= minDeltaDb || (isTransitionEdge && Math.abs(val - lastEmittedDb) >= 0.8)) {
      points.push({
        id: createId('gp'),
        timeSec: Number((f * frameSec).toFixed(2)),
        gainDb: Number(clamp(val, ENV_MIN_DB, ENV_MAX_DB).toFixed(1)),
      });
      lastEmittedDb = val;
      lastEmittedFrame = f;
      if (points.length >= 58) break;
    }
  }

  points.push({
    id: createId('gp'),
    timeSec: Number(totalDur.toFixed(2)),
    gainDb: Number(smoothed[frameCount - 1].toFixed(1)),
  });

  return sortGainPoints(points);
}

