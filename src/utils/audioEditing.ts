import type { AudioClip, Track } from '../types/studio';
import {
  clamp,
  createId,
  createStandaloneAudioBuffer,
  dbToGain,
  gainToDb,
  rippleEnvelopeForCut,
} from './audioUtils';

const DEFAULT_CROSSFADE_SEC = 0.009; // 9 ms cosine crossfade eliminates clicks/pops
const MIN_SPLIT_EDGE_SEC = 0.03;

/**
 * Slices a region [startSec..endSec] out of an AudioBuffer with optional micro edge fade.
 */
export function sliceAudioBuffer(
  source: AudioBuffer,
  startSec: number,
  endSec: number,
  microFadeSec = 0.002,
): AudioBuffer {
  const sr = source.sampleRate;
  const startIdx = clamp(Math.floor(startSec * sr), 0, source.length);
  const endIdx = clamp(Math.floor(endSec * sr), startIdx, source.length);
  const outLen = Math.max(1, endIdx - startIdx);
  const fadeSamples = Math.min(Math.floor(microFadeSec * sr), Math.floor(outLen / 4));

  const channels: Float32Array[] = [];
  for (let ch = 0; ch < source.numberOfChannels; ch++) {
    const srcData = source.getChannelData(ch);
    const out = new Float32Array(outLen);
    out.set(srcData.subarray(startIdx, Math.min(source.length, startIdx + outLen)));

    for (let i = 0; i < fadeSamples; i++) {
      const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeSamples);
      out[i] *= w;
      out[outLen - 1 - i] *= w;
    }
    channels.push(out);
  }
  return createStandaloneAudioBuffer(channels, sr);
}

/**
 * Concatenates multiple AudioBuffers seamlessly using a smooth 8-10ms equal-power cosine crossfade.
 */
export function concatAudioBuffers(
  buffers: AudioBuffer[],
  crossfadeSec = DEFAULT_CROSSFADE_SEC,
): AudioBuffer {
  if (buffers.length === 0) {
    throw new Error('Cannot concatenate empty buffer list.');
  }
  if (buffers.length === 1) return buffers[0];

  const targetRate = buffers[0].sampleRate;
  const targetChannels = Math.max(...buffers.map((b) => Math.min(2, b.numberOfChannels)));
  const fadeBase = Math.max(0, Math.floor(crossfadeSec * targetRate));

  // Normalize channel count per buffer (duplicate mono to stereo when needed)
  const getCh = (buf: AudioBuffer, ch: number): Float32Array => {
    const src = buf.getChannelData(Math.min(ch, buf.numberOfChannels - 1));
    if (buf.sampleRate === targetRate) return src;
    // Simple linear resample if two files had different sample rates
    const ratio = buf.sampleRate / targetRate;
    const outLen = Math.max(1, Math.round(src.length / ratio));
    const resampled = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = src[idx] ?? 0;
      const b = src[idx + 1] ?? a;
      resampled[i] = a + (b - a) * frac;
    }
    return resampled;
  };

  // Start with first buffer
  let outChannels: Float32Array[] = [];
  for (let ch = 0; ch < targetChannels; ch++) {
    outChannels.push(new Float32Array(getCh(buffers[0], ch)));
  }

  for (let bIdx = 1; bIdx < buffers.length; bIdx++) {
    const nextBuf = buffers[bIdx];
    const nextCh0 = getCh(nextBuf, 0);
    const prevLen = outChannels[0].length;
    const nextLen = nextCh0.length;
    const xfade = Math.min(fadeBase, Math.floor(prevLen / 3), Math.floor(nextLen / 3));
    const newLen = prevLen + nextLen - xfade;

    const mergedChannels: Float32Array[] = [];
    for (let ch = 0; ch < targetChannels; ch++) {
      const prevData = outChannels[ch];
      const nextData = ch === 0 ? nextCh0 : getCh(nextBuf, ch);
      const merged = new Float32Array(newLen);

      merged.set(prevData.subarray(0, prevLen - xfade), 0);

      for (let i = 0; i < xfade; i++) {
        const t = i / xfade;
        // Smooth cosine fade out / fade in
        const fadeOut = 0.5 + 0.5 * Math.cos(Math.PI * t);
        const fadeIn = 0.5 - 0.5 * Math.cos(Math.PI * t);
        merged[prevLen - xfade + i] = prevData[prevLen - xfade + i] * fadeOut + nextData[i] * fadeIn;
      }

      if (nextLen > xfade) {
        merged.set(nextData.subarray(xfade), prevLen);
      }
      mergedChannels.push(merged);
    }
    outChannels = mergedChannels;
  }

  return createStandaloneAudioBuffer(outChannels, targetRate);
}

/**
 * Removes [removeStartSec..removeEndSec] from a single AudioBuffer and stitches the
 * two outer edges seamlessly with an 8-10ms cosine crossfade.
 * Returns null if the entire buffer would be removed.
 */
export function removeSegmentFromBuffer(
  buffer: AudioBuffer,
  removeStartSec: number,
  removeEndSec: number,
  crossfadeSec = DEFAULT_CROSSFADE_SEC,
): AudioBuffer | null {
  const dur = buffer.duration;
  const s = clamp(removeStartSec, 0, dur);
  const e = clamp(removeEndSec, s, dur);
  if (e - s <= 0.001) return buffer;

  const hasLeft = s > 0.015;
  const hasRight = dur - e > 0.015;

  if (!hasLeft && !hasRight) return null;
  if (!hasLeft) return sliceAudioBuffer(buffer, e, dur);
  if (!hasRight) return sliceAudioBuffer(buffer, 0, s);

  const left = sliceAudioBuffer(buffer, 0, s, 0);
  const right = sliceAudioBuffer(buffer, e, dur, 0);
  return concatAudioBuffers([left, right], crossfadeSec);
}

/**
 * Clean flush split at playheadSec with zero dead gap (0.03s minimum edge margin).
 */
export function splitTrackAtTime(
  track: Track,
  playheadSec: number,
): { updatedTrack: Track; rightClipId: string | null; didSplit: boolean } {
  const newClips: AudioClip[] = [];
  let rightClipId: string | null = null;
  let didSplit = false;

  for (const clip of track.clips) {
    const clipEnd = clip.startSec + clip.durationSec;
    if (
      !didSplit &&
      playheadSec >= clip.startSec + MIN_SPLIT_EDGE_SEC &&
      playheadSec <= clipEnd - MIN_SPLIT_EDGE_SEC
    ) {
      const localCut = playheadSec - clip.startSec;
      const leftBuf = sliceAudioBuffer(clip.buffer, 0, localCut);
      const rightBuf = sliceAudioBuffer(clip.buffer, localCut, clip.durationSec);
      const leftClip: AudioClip = {
        ...clip,
        id: createId('clip'),
        buffer: leftBuf,
        startSec: clip.startSec,
        durationSec: leftBuf.duration,
        sourceFile: undefined,
      };
      const rightId = createId('clip');
      const rightClip: AudioClip = {
        ...clip,
        id: rightId,
        buffer: rightBuf,
        startSec: clip.startSec + leftBuf.duration, // Zero dead gap
        durationSec: rightBuf.duration,
        sourceFile: undefined,
      };
      newClips.push(leftClip, rightClip);
      rightClipId = rightId;
      didSplit = true;
    } else {
      newClips.push(clip);
    }
  }

  return {
    updatedTrack: didSplit ? { ...track, clips: newClips } : track,
    rightClipId,
    didSplit,
  };
}

/**
 * CHOP & JOIN across one clip or multiple split clips:
 * - Removes exact [cutStartSec..cutEndSec] from affected track(s)
 * - Ripples all subsequent clips left by the removed amount so ZERO gap remains
 * - Stitches any internal splice seams cleanly with 9ms cosine crossfades
 */
export function chopAndJoinTracks(
  tracks: Track[],
  cutStartSec: number,
  cutEndSec: number,
  targetTrackId: string | null,
): { tracks: Track[]; seamSec: number; didChop: boolean; affectedCount: number } {
  const s = Math.min(cutStartSec, cutEndSec);
  const e = Math.max(cutStartSec, cutEndSec);
  const cutLen = e - s;
  if (cutLen < 0.02) {
    return { tracks, seamSec: s, didChop: false, affectedCount: 0 };
  }

  let affectedCount = 0;

  const updatedTracks = tracks.map((track) => {
    // If targetTrackId is specified and matches, chop only that track; otherwise chop all tracks
    // (In podcast editing, when multiple speakers exist we chop all tracks in sync if no single-track lock,
    // OR the active track — let's chop all tracks in sync so multi-mic podcasts stay time-aligned!)
    const shouldEdit = targetTrackId === null ? true : track.id === targetTrackId;
    if (!shouldEdit) return track;

    const nextClips: AudioClip[] = [];
    let trackModified = false;

    const sorted = [...track.clips].sort((a, b) => a.startSec - b.startSec);

    // Check if cut spans across adjacent clips that touch each other
    for (let i = 0; i < sorted.length; i++) {
      const clip = sorted[i];
      const cs = clip.startSec;
      const ce = cs + clip.durationSec;

      if (ce <= s) {
        // Completely before cut
        nextClips.push(clip);
      } else if (cs >= e) {
        // Completely after cut: ripple left
        nextClips.push({ ...clip, startSec: Math.max(0, cs - cutLen) });
        trackModified = true;
      } else if (cs >= s && ce <= e) {
        // Completely inside cut: drop clip
        trackModified = true;
      } else if (cs < s && ce > e) {
        // Cut is strictly inside this clip: remove middle segment & cosine-crossfade splice
        const spliced = removeSegmentFromBuffer(clip.buffer, s - cs, e - cs, DEFAULT_CROSSFADE_SEC);
        if (spliced) {
          nextClips.push({
            ...clip,
            id: createId('clip'),
            buffer: spliced,
            startSec: cs,
            durationSec: spliced.duration,
            spliceCount: (clip.spliceCount ?? 0) + 1,
            sourceFile: undefined,
          });
        }
        trackModified = true;
      } else if (cs < s && ce > s && ce <= e) {
        // Right tail overlaps cut start: keep left portion
        const trimmed = sliceAudioBuffer(clip.buffer, 0, s - cs);
        if (trimmed.duration >= 0.02) {
          nextClips.push({
            ...clip,
            id: createId('clip'),
            buffer: trimmed,
            startSec: cs,
            durationSec: trimmed.duration,
            sourceFile: undefined,
          });
        }
        trackModified = true;
      } else if (cs >= s && cs < e && ce > e) {
        // Left head overlaps cut end: keep right portion rippled cleanly to `s`
        const trimmed = sliceAudioBuffer(clip.buffer, e - cs, clip.durationSec);
        if (trimmed.duration >= 0.02) {
          // If the previous kept clip ended right at `s`, crossfade-join them cleanly!
          const prev = nextClips[nextClips.length - 1];
          if (prev && Math.abs(prev.startSec + prev.durationSec - s) < 0.04) {
            const joined = concatAudioBuffers([prev.buffer, trimmed], DEFAULT_CROSSFADE_SEC);
            nextClips[nextClips.length - 1] = {
              ...prev,
              id: createId('clip'),
              buffer: joined,
              durationSec: joined.duration,
              spliceCount: (prev.spliceCount ?? 0) + 1,
              sourceFile: undefined,
            };
          } else {
            nextClips.push({
              ...clip,
              id: createId('clip'),
              buffer: trimmed,
              startSec: s,
              durationSec: trimmed.duration,
              spliceCount: (clip.spliceCount ?? 0) + 1,
              sourceFile: undefined,
            });
          }
        }
        trackModified = true;
      }
    }

    if (trackModified) {
      // Final ripple compaction guard if a full middle clip was removed leaving a seam right at s
      let prevEnd: number | null = null;
      const compacted: AudioClip[] = [];
      for (const c of nextClips) {
        if (prevEnd !== null && Math.abs(c.startSec - prevEnd) < 0.02 && c.startSec !== prevEnd) {
          compacted.push({ ...c, startSec: prevEnd });
          prevEnd = prevEnd + c.durationSec;
        } else {
          compacted.push(c);
          prevEnd = c.startSec + c.durationSec;
        }
      }
      affectedCount++;
      const newTrackDur = Math.max(0, ...compacted.map((c) => c.startSec + c.durationSec));
      return {
        ...track,
        clips: compacted,
        gainEnvelope: rippleEnvelopeForCut(track.gainEnvelope, s, e, newTrackDur),
      };
    }
    return track;
  });

  return {
    tracks: updatedTracks,
    seamSec: Math.max(0, s),
    didChop: affectedCount > 0,
    affectedCount,
  };
}

/**
 * Deletes the selected split clip and ripple-closes the gap left behind.
 */
export function deleteClipAndJoin(
  tracks: Track[],
  trackId: string,
  clipId: string,
): { tracks: Track[]; seamSec: number; didDelete: boolean } {
  let seamSec = 0;
  let didDelete = false;

  const updated = tracks.map((track) => {
    if (track.id !== trackId) return track;
    const sorted = [...track.clips].sort((a, b) => a.startSec - b.startSec);
    const targetIdx = sorted.findIndex((c) => c.id === clipId);
    if (targetIdx === -1) return track;

    const target = sorted[targetIdx];
    seamSec = target.startSec;
    const removedDur = target.durationSec;
    didDelete = true;

    const remaining: AudioClip[] = [];
    for (let i = 0; i < sorted.length; i++) {
      if (i === targetIdx) continue;
      const c = sorted[i];
      if (i > targetIdx) {
        const shiftedStart = Math.max(0, c.startSec - removedDur);
        const prev = remaining[remaining.length - 1];
        if (prev && Math.abs(prev.startSec + prev.durationSec - shiftedStart) < 0.025) {
          // Seamless crossfade join at seam
          const joined = concatAudioBuffers([prev.buffer, c.buffer], DEFAULT_CROSSFADE_SEC);
          remaining[remaining.length - 1] = {
            ...prev,
            id: createId('clip'),
            buffer: joined,
            durationSec: joined.duration,
            spliceCount: (prev.spliceCount ?? 0) + 1,
          };
        } else {
          remaining.push({ ...c, startSec: shiftedStart });
        }
      } else {
        remaining.push(c);
      }
    }
    const newTrackDur = Math.max(0, ...remaining.map((c) => c.startSec + c.durationSec));
    return {
      ...track,
      clips: remaining,
      gainEnvelope: rippleEnvelopeForCut(
        track.gainEnvelope,
        target.startSec,
        target.startSec + removedDur,
        newTrackDur,
      ),
    };
  });

  return { tracks: updated, seamSec, didDelete };
}

/**
 * Merges all clips on a track into one seamless clip with smooth crossfades.
 */
export function joinAllClipsOnTrack(track: Track): { updatedTrack: Track; didJoin: boolean } {
  if (track.clips.length <= 1) {
    return { updatedTrack: track, didJoin: false };
  }
  const sorted = [...track.clips].sort((a, b) => a.startSec - b.startSec);
  const firstStart = sorted[0].startSec;
  const mergedBuffer = concatAudioBuffers(
    sorted.map((c) => c.buffer),
    DEFAULT_CROSSFADE_SEC,
  );
  const totalSplices = sorted.reduce((acc, c) => acc + (c.spliceCount ?? 0), 0) + (sorted.length - 1);
  return {
    updatedTrack: {
      ...track,
      clips: [
        {
          id: createId('clip'),
          name: sorted[0].name,
          buffer: mergedBuffer,
          startSec: firstStart,
          durationSec: mergedBuffer.duration,
          spliceCount: totalSplices,
        },
      ],
    },
    didJoin: true,
  };
}

/**
 * Detects and removes long silences (> 0.65s below -40 dB) from a track,
 * keeping 0.16s of natural room breath around spoken phrases.
 */
export function removeSilencesFromTrack(
  track: Track,
  minSilenceSec = 0.65,
  thresholdDb = -40,
  keepBreathSec = 0.16,
): { updatedTrack: Track; removedSec: number; cutsCount: number } {
  const thresholdAmp = dbToGain(thresholdDb);
  let totalRemoved = 0;
  let totalCuts = 0;
  let cursorOffset = 0;

  const sorted = [...track.clips].sort((a, b) => a.startSec - b.startSec);
  const newClips: AudioClip[] = [];

  for (const clip of sorted) {
    const buf = clip.buffer;
    const sr = buf.sampleRate;
    const len = buf.length;
    const windowSize = Math.max(128, Math.floor(0.01 * sr)); // 10ms RMS windows
    const numWindows = Math.floor(len / windowSize);
    const ch0 = buf.getChannelData(0);
    const ch1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;

    // Identify silent runs
    const keepRanges: Array<{ start: number; end: number }> = [];
    let silenceStartWin = -1;
    let lastKeptEnd = 0;

    const minSilenceWins = Math.ceil(minSilenceSec / (windowSize / sr));
    const halfBreathSamples = Math.floor((keepBreathSec / 2) * sr);

    for (let w = 0; w < numWindows; w++) {
      const start = w * windowSize;
      const end = Math.min(len, start + windowSize);
      let peak = 0;
      for (let i = start; i < end; i += 2) {
        let v = Math.abs(ch0[i]);
        if (ch1) {
          const v2 = Math.abs(ch1[i]);
          if (v2 > v) v = v2;
        }
        if (v > peak) peak = v;
      }

      if (peak < thresholdAmp) {
        if (silenceStartWin === -1) silenceStartWin = w;
      } else {
        if (silenceStartWin !== -1) {
          const runWins = w - silenceStartWin;
          if (runWins >= minSilenceWins) {
            const cutStart = Math.min(len, silenceStartWin * windowSize + halfBreathSamples);
            const cutEnd = Math.max(cutStart, w * windowSize - halfBreathSamples);
            if (cutEnd - cutStart > Math.floor(0.08 * sr)) {
              if (cutStart > lastKeptEnd) {
                keepRanges.push({ start: lastKeptEnd, end: cutStart });
              }
              totalRemoved += (cutEnd - cutStart) / sr;
              totalCuts++;
              lastKeptEnd = cutEnd;
            }
          }
          silenceStartWin = -1;
        }
      }
    }

    // Handle trailing silence
    if (silenceStartWin !== -1 && numWindows - silenceStartWin >= minSilenceWins) {
      const cutStart = Math.min(len, silenceStartWin * windowSize + halfBreathSamples);
      if (len - cutStart > Math.floor(0.15 * sr)) {
        if (cutStart > lastKeptEnd) {
          keepRanges.push({ start: lastKeptEnd, end: cutStart });
        }
        totalRemoved += (len - cutStart) / sr;
        totalCuts++;
        lastKeptEnd = len;
      }
    }

    if (lastKeptEnd < len) {
      keepRanges.push({ start: lastKeptEnd, end: len });
    }

    if (keepRanges.length === 0) {
      // Keep original if entire clip is silent so user doesn't lose track accidentally
      newClips.push({ ...clip, startSec: Math.max(0, clip.startSec - cursorOffset) });
    } else if (keepRanges.length === 1 && keepRanges[0].start === 0 && keepRanges[0].end === len) {
      newClips.push({ ...clip, startSec: Math.max(0, clip.startSec - cursorOffset) });
    } else {
      const segments = keepRanges
        .filter((r) => r.end - r.start > Math.floor(0.02 * sr))
        .map((r) => sliceAudioBuffer(buf, r.start / sr, r.end / sr, 0.002));
      if (segments.length > 0) {
        const joined = concatAudioBuffers(segments, DEFAULT_CROSSFADE_SEC);
        const clipSaved = Math.max(0, clip.durationSec - joined.duration);
        newClips.push({
          ...clip,
          id: createId('clip'),
          buffer: joined,
          startSec: Math.max(0, clip.startSec - cursorOffset),
          durationSec: joined.duration,
          spliceCount: (clip.spliceCount ?? 0) + Math.max(0, segments.length - 1),
          sourceFile: undefined,
        });
        cursorOffset += clipSaved;
      }
    }
  }

  return {
    updatedTrack: totalCuts > 0 ? { ...track, clips: newClips } : track,
    removedSec: totalRemoved,
    cutsCount: totalCuts,
  };
}

/**
 * Computes per-track volumeDb adjustments so audible tracks normalize cleanly toward targetDb (-1 dB).
 */
export function computeAutoLevelTracks(tracks: Track[], targetDb = -1.0): Track[] {
  return tracks.map((track) => {
    if (track.clips.length === 0) return track;
    let maxPeak = 0;
    for (const clip of track.clips) {
      const channels = clip.buffer.numberOfChannels;
      const len = clip.buffer.length;
      const step = Math.max(1, Math.floor(len / 40000));
      for (let ch = 0; ch < channels; ch++) {
        const data = clip.buffer.getChannelData(ch);
        for (let i = 0; i < len; i += step) {
          const v = Math.abs(data[i]);
          if (v > maxPeak) maxPeak = v;
        }
      }
    }
    if (maxPeak < 0.0005) return track;
    const peakDb = gainToDb(maxPeak);
    const neededDb = clamp(targetDb - peakDb, -24, 12);
    return { ...track, volumeDb: Number(neededDb.toFixed(1)) };
  });
}
