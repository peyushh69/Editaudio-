import type { Track, TrackColor } from '../types/studio';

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

    const copied = raw.slice(0);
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
        const maybePromise = ctx.decodeAudioData(copied, onSuccess, onError);
        if (maybePromise && typeof (maybePromise as Promise<AudioBuffer>).then === 'function') {
          (maybePromise as Promise<AudioBuffer>).then(onSuccess, onError);
        }
      } catch (err) {
        onError(err);
      }
    });

    if (!buffer || buffer.length === 0 || buffer.duration <= 0) {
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
