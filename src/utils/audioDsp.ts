import { Mp3Encoder } from '@breezystack/lamejs';
import type { MasteringSettings, Mp3Bitrate, PresetKey, Track } from '../types/studio';
import { clamp, createStandaloneAudioBuffer, dbToGain, getTimelineDuration } from './audioUtils';

export interface PresetDefinition {
  key: PresetKey;
  label: string;
  settings: Pick<MasteringSettings, 'gainDb' | 'warmth' | 'clarity' | 'comp' | 'noise'>;
}

export const PODCAST_PRESETS: PresetDefinition[] = [
  {
    key: 'bypass',
    label: 'Bypass',
    settings: { gainDb: 0, warmth: 0, clarity: 0, comp: 0, noise: 0 },
  },
  {
    key: 'podcast_pro',
    label: 'Podcast Pro',
    settings: { gainDb: 1.5, warmth: 48, clarity: 58, comp: 54, noise: 38 },
  },
  {
    key: 'radio_voice',
    label: 'Radio Voice',
    settings: { gainDb: 2.5, warmth: 78, clarity: 62, comp: 76, noise: 45 },
  },
  {
    key: 'clean_speech',
    label: 'Clean Speech',
    settings: { gainDb: 0.5, warmth: 24, clarity: 46, comp: 34, noise: 62 },
  },
  {
    key: 'loud_crisp',
    label: 'Loud & Crisp',
    settings: { gainDb: 3.5, warmth: 36, clarity: 82, comp: 80, noise: 40 },
  },
];

export const DEFAULT_MASTERING: MasteringSettings = {
  gainDb: 1.5,
  warmth: 48,
  clarity: 58,
  comp: 54,
  noise: 38,
  fadeInSec: 0,
  fadeOutSec: 0,
  speed: 1.0,
  preservePitch: true,
  fxEnabled: true,
};

export interface MasteringGraphNodes {
  input: GainNode;
  output: GainNode;
  rumbleFilter: BiquadFilterNode;
  warmthShelf: BiquadFilterNode;
  mudCut: BiquadFilterNode;
  presencePeak: BiquadFilterNode;
  deEsser: BiquadFilterNode;
  airShelf: BiquadFilterNode;
  inputGain: GainNode;
  compressor: DynamicsCompressorNode;
  makeupGain: GainNode;
  limiter: DynamicsCompressorNode;
  masterGain: GainNode;
}

/**
 * Builds the shared mastering signal chain for both real-time preview and OfflineAudioContext export.
 */
export function buildMasteringGraph(ctx: BaseAudioContext): MasteringGraphNodes {
  const input = ctx.createGain();

  const rumbleFilter = ctx.createBiquadFilter();
  rumbleFilter.type = 'highpass';
  rumbleFilter.Q.value = 0.707;

  const warmthShelf = ctx.createBiquadFilter();
  warmthShelf.type = 'lowshelf';
  warmthShelf.frequency.value = 135;

  const mudCut = ctx.createBiquadFilter();
  mudCut.type = 'peaking';
  mudCut.frequency.value = 260;
  mudCut.Q.value = 1.4;

  const presencePeak = ctx.createBiquadFilter();
  presencePeak.type = 'peaking';
  presencePeak.frequency.value = 3100;
  presencePeak.Q.value = 1.1;

  const deEsser = ctx.createBiquadFilter();
  deEsser.type = 'peaking';
  deEsser.frequency.value = 6800;
  deEsser.Q.value = 2.8;

  const airShelf = ctx.createBiquadFilter();
  airShelf.type = 'highshelf';
  airShelf.frequency.value = 10500;

  const inputGain = ctx.createGain();

  const compressor = ctx.createDynamicsCompressor();
  compressor.attack.value = 0.012;
  compressor.release.value = 0.16;

  const makeupGain = ctx.createGain();

  // Final brickwall safety limiter (-1.0 dB, ratio 20:1, fast attack)
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.0;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.08;

  const masterGain = ctx.createGain();
  const output = ctx.createGain();

  input.connect(rumbleFilter);
  rumbleFilter.connect(warmthShelf);
  warmthShelf.connect(mudCut);
  mudCut.connect(presencePeak);
  presencePeak.connect(deEsser);
  deEsser.connect(airShelf);
  airShelf.connect(inputGain);
  inputGain.connect(compressor);
  compressor.connect(makeupGain);
  makeupGain.connect(limiter);
  limiter.connect(masterGain);
  masterGain.connect(output);

  return {
    input,
    output,
    rumbleFilter,
    warmthShelf,
    mudCut,
    presencePeak,
    deEsser,
    airShelf,
    inputGain,
    compressor,
    makeupGain,
    limiter,
    masterGain,
  };
}

/**
 * Applies MasteringSettings + master fader dB + master mute cleanly to the live or offline graph.
 */
export function applyMasteringSettings(
  nodes: MasteringGraphNodes,
  settings: MasteringSettings,
  masterDb: number,
  masterMuted: boolean,
  currentTime: number,
): void {
  const smooth = 0.025;
  const set = (param: AudioParam, value: number) => {
    try {
      param.cancelScheduledValues(currentTime);
      param.setTargetAtTime(value, currentTime, smooth);
    } catch {
      param.value = value;
    }
  };

  if (!settings.fxEnabled) {
    set(nodes.rumbleFilter.frequency, 20);
    set(nodes.warmthShelf.gain, 0);
    set(nodes.mudCut.gain, 0);
    set(nodes.presencePeak.gain, 0);
    set(nodes.deEsser.gain, 0);
    set(nodes.airShelf.gain, 0);
    set(nodes.inputGain.gain, 1);
    set(nodes.compressor.threshold, 0);
    set(nodes.compressor.ratio, 1);
    set(nodes.compressor.knee, 0);
    set(nodes.makeupGain.gain, 1);
  } else {
    const noiseNorm = clamp(settings.noise / 100, 0, 1);
    const warmthNorm = clamp(settings.warmth / 100, 0, 1);
    const clarityNorm = clamp(settings.clarity / 100, 0, 1);
    const compNorm = clamp(settings.comp / 100, 0, 1);

    // Rumble high-pass: 25 Hz to 100 Hz
    set(nodes.rumbleFilter.frequency, 25 + noiseNorm * 75);

    // Warmth low-shelf @ 135 Hz: up to +4.2 dB
    set(nodes.warmthShelf.gain, warmthNorm * 4.2);

    // Clarity chain
    set(nodes.mudCut.gain, -clarityNorm * 2.6); // cut boxiness @ 260 Hz
    set(nodes.presencePeak.gain, clarityNorm * 5.0); // boost vocal clarity @ 3.1 kHz
    set(nodes.deEsser.gain, -clarityNorm * 2.2); // gentle de-esser @ 6.8 kHz
    set(nodes.airShelf.gain, clarityNorm * 2.8); // air shelf @ 10.5 kHz

    // Input gain (-12 to +12 dB)
    set(nodes.inputGain.gain, dbToGain(clamp(settings.gainDb, -12, 12)));

    // Compressor: threshold -10 to -28 dB, ratio 1.4:1 to 6.5:1, soft knee, auto makeup
    if (compNorm < 0.01) {
      set(nodes.compressor.threshold, 0);
      set(nodes.compressor.ratio, 1);
      set(nodes.compressor.knee, 0);
      set(nodes.makeupGain.gain, 1);
    } else {
      set(nodes.compressor.threshold, -10 - compNorm * 18);
      set(nodes.compressor.ratio, 1.4 + compNorm * 5.1);
      set(nodes.compressor.knee, 18 + compNorm * 12);
      // Auto makeup gain proportional to compression intensity
      const makeupDb = compNorm * 5.4;
      set(nodes.makeupGain.gain, dbToGain(makeupDb));
    }
  }

  const outGain = masterMuted ? 0 : dbToGain(masterDb);
  set(nodes.masterGain.gain, outGain);
}

/**
 * Mixes all audible tracks (respecting Mute/Solo, per-track dB, stereo pan, clip offsets)
 * into a single stereo AudioBuffer using OfflineAudioContext.
 */
export async function mixTracksToAudioBuffer(
  tracks: Track[],
  sampleRate = 44100,
): Promise<AudioBuffer> {
  const duration = getTimelineDuration(tracks);
  if (tracks.length === 0 || duration <= 0.005) {
    return createStandaloneAudioBuffer(
      [new Float32Array(sampleRate), new Float32Array(sampleRate)],
      sampleRate,
    );
  }

  const totalFrames = Math.max(1, Math.ceil(duration * sampleRate));
  const offline = new OfflineAudioContext(2, totalFrames, sampleRate);
  const hasSolo = tracks.some((t) => t.solo);

  for (const track of tracks) {
    if (track.muted || (hasSolo && !track.solo)) continue;
    const trackGainVal = dbToGain(track.volumeDb);
    if (trackGainVal <= 0) continue;

    const gainNode = offline.createGain();
    gainNode.gain.value = trackGainVal;

    const panner =
      typeof offline.createStereoPanner === 'function' ? offline.createStereoPanner() : null;
    if (panner) {
      panner.pan.value = clamp(track.pan, -1, 1);
      gainNode.connect(panner);
      panner.connect(offline.destination);
    } else {
      gainNode.connect(offline.destination);
    }

    for (const clip of track.clips) {
      if (clip.durationSec <= 0.001) continue;
      const src = offline.createBufferSource();
      src.buffer = clip.buffer;
      src.connect(gainNode);
      src.start(Math.max(0, clip.startSec));
    }
  }

  return offline.startRendering();
}

/**
 * Gentle downward noise gate used during export when noise knob > 0.
 */
export function applyDownwardNoiseGate(buffer: AudioBuffer, noisePercent: number): AudioBuffer {
  const norm = clamp(noisePercent / 100, 0, 1);
  if (norm <= 0.02) return buffer;

  const sr = buffer.sampleRate;
  const len = buffer.length;
  const chCount = buffer.numberOfChannels;
  const threshold = dbToGain(-52 + norm * 16); // -52 dB up to -36 dB
  const floorGain = 1 - norm * 0.52; // gentle reduction (never harsh chopping)
  const attackCoeff = Math.exp(-1 / (0.008 * sr));
  const releaseCoeff = Math.exp(-1 / (0.095 * sr));

  const outChannels: Float32Array[] = [];
  const srcChannels: Float32Array[] = [];
  for (let ch = 0; ch < chCount; ch++) {
    srcChannels.push(buffer.getChannelData(ch));
    outChannels.push(new Float32Array(len));
  }

  let env = 0;
  let gain = 1;

  for (let i = 0; i < len; i++) {
    let peak = 0;
    for (let ch = 0; ch < chCount; ch++) {
      const v = Math.abs(srcChannels[ch][i]);
      if (v > peak) peak = v;
    }

    if (peak > env) {
      env = attackCoeff * env + (1 - attackCoeff) * peak;
    } else {
      env = releaseCoeff * env + (1 - releaseCoeff) * peak;
    }

    const targetGain = env < threshold ? Math.max(floorGain, (env / threshold) * (1 - floorGain) + floorGain) : 1;
    gain = targetGain > gain ? 0.02 * targetGain + 0.98 * gain : 0.004 * targetGain + 0.996 * gain;

    for (let ch = 0; ch < chCount; ch++) {
      outChannels[ch][i] = srcChannels[ch][i] * gain;
    }
  }

  return createStandaloneAudioBuffer(outChannels, sr);
}

/**
 * Custom WSOLA (Waveform Similarity Overlap-Add) pitch-preserving time-stretcher.
 * Keeps voice timbre and pitch completely natural across 0.50x - 2.00x export speeds.
 */
export async function wsolaTimeStretch(
  buffer: AudioBuffer,
  speed: number,
  onProgress?: (ratio: number) => void,
): Promise<AudioBuffer> {
  const safeSpeed = clamp(speed, 0.5, 2.0);
  if (Math.abs(safeSpeed - 1.0) < 0.005) return buffer;

  const sr = buffer.sampleRate;
  const numChannels = Math.min(2, buffer.numberOfChannels);
  const inLen = buffer.length;
  const outLen = Math.max(1, Math.round(inLen / safeSpeed));

  const windowSize = Math.max(512, Math.round(sr * 0.032)); // 32ms Hann window
  const synthesisHop = Math.round(windowSize / 2); // 50% overlap
  const analysisHop = synthesisHop * safeSpeed;
  const searchRadius = Math.round(sr * 0.012); // +/- 12ms similarity search window

  const hann = new Float32Array(windowSize);
  for (let i = 0; i < windowSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (windowSize - 1)));
  }

  const inChannels: Float32Array[] = [];
  const outChannels: Float32Array[] = [];
  const weightSum = new Float32Array(outLen + windowSize);

  for (let ch = 0; ch < numChannels; ch++) {
    inChannels.push(buffer.getChannelData(ch));
    outChannels.push(new Float32Array(outLen + windowSize));
  }

  let outPos = 0;
  let frameIndex = 0;
  let prevReadEnd = 0;

  while (outPos < outLen) {
    const nominalIn = Math.round(frameIndex * analysisHop);
    let bestIn = clamp(nominalIn, 0, Math.max(0, inLen - windowSize));

    if (frameIndex > 0 && inLen > windowSize + searchRadius * 2) {
      const refStart = clamp(prevReadEnd - synthesisHop, 0, inLen - synthesisHop);
      const searchStart = Math.max(0, nominalIn - searchRadius);
      const searchEnd = Math.min(inLen - windowSize, nominalIn + searchRadius);

      let bestCorr = -Infinity;
      const corrStep = 4; // Downsampled cross-correlation for fast real-time mobile speed
      const corrLen = Math.min(synthesisHop, windowSize);
      const in0 = inChannels[0];

      for (let cand = searchStart; cand <= searchEnd; cand += 2) {
        let corr = 0;
        for (let k = 0; k < corrLen; k += corrStep) {
          corr += in0[refStart + k] * in0[cand + k];
        }
        if (corr > bestCorr) {
          bestCorr = corr;
          bestIn = cand;
        }
      }
    }

    for (let i = 0; i < windowSize; i++) {
      const sIdx = bestIn + i;
      const oIdx = outPos + i;
      if (sIdx >= inLen) break;
      const w = hann[i];
      weightSum[oIdx] += w;
      for (let ch = 0; ch < numChannels; ch++) {
        outChannels[ch][oIdx] += inChannels[ch][sIdx] * w;
      }
    }

    prevReadEnd = bestIn + synthesisHop;
    outPos += synthesisHop;
    frameIndex++;

    // Yield periodically to keep UI responsive during long podcast exports
    if (frameIndex % 160 === 0) {
      onProgress?.(Math.min(1, outPos / outLen));
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  const finalChannels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    const out = new Float32Array(outLen);
    const src = outChannels[ch];
    for (let i = 0; i < outLen; i++) {
      const w = weightSum[i];
      out[i] = w > 0.001 ? src[i] / w : src[i];
    }
    finalChannels.push(out);
  }

  onProgress?.(1);
  return createStandaloneAudioBuffer(finalChannels, sr);
}

/**
 * Simple linear resample speed change (chipmunk/tape effect when preservePitch is OFF).
 */
export function resampleSpeed(buffer: AudioBuffer, speed: number): AudioBuffer {
  const safeSpeed = clamp(speed, 0.5, 2.0);
  if (Math.abs(safeSpeed - 1.0) < 0.005) return buffer;

  const numChannels = Math.min(2, buffer.numberOfChannels);
  const inLen = buffer.length;
  const outLen = Math.max(1, Math.round(inLen / safeSpeed));
  const outChannels: Float32Array[] = [];

  for (let ch = 0; ch < numChannels; ch++) {
    const src = buffer.getChannelData(ch);
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * safeSpeed;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = src[idx] ?? 0;
      const b = src[idx + 1] ?? a;
      out[i] = a + (b - a) * frac;
    }
    outChannels.push(out);
  }
  return createStandaloneAudioBuffer(outChannels, buffer.sampleRate);
}

/**
 * Applies smooth Fade In and Fade Out envelopes plus -0.6 dBFS export ceiling.
 */
function applyFadesAndCeiling(
  buffer: AudioBuffer,
  fadeInSec: number,
  fadeOutSec: number,
): AudioBuffer {
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const chCount = buffer.numberOfChannels;
  const fadeInSamples = Math.min(Math.floor(fadeInSec * sr), Math.floor(len / 2));
  const fadeOutSamples = Math.min(Math.floor(fadeOutSec * sr), Math.floor(len / 2));
  const ceiling = dbToGain(-0.6); // -0.6 dBFS true ceiling safety

  // Measure peak for hard ceiling protection
  let maxPeak = 0;
  for (let ch = 0; ch < chCount; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      let g = 1;
      if (fadeInSamples > 0 && i < fadeInSamples) {
        g = Math.min(g, i / fadeInSamples);
      }
      if (fadeOutSamples > 0 && i >= len - fadeOutSamples) {
        g = Math.min(g, (len - 1 - i) / fadeOutSamples);
      }
      const v = Math.abs(data[i] * g);
      if (v > maxPeak) maxPeak = v;
    }
  }

  const ceilingScale = maxPeak > ceiling ? ceiling / maxPeak : 1;

  const outChannels: Float32Array[] = [];
  for (let ch = 0; ch < chCount; ch++) {
    const src = buffer.getChannelData(ch);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      let g = ceilingScale;
      if (fadeInSamples > 0 && i < fadeInSamples) {
        g *= 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeInSamples);
      }
      if (fadeOutSamples > 0 && i >= len - fadeOutSamples) {
        const rem = len - 1 - i;
        g *= 0.5 - 0.5 * Math.cos((Math.PI * rem) / fadeOutSamples);
      }
      out[i] = clamp(src[i] * g, -0.999, 0.999);
    }
    outChannels.push(out);
  }
  return createStandaloneAudioBuffer(outChannels, sr);
}

export interface ExportProgress {
  percent: number;
  stage: string;
}

/**
 * Full client-side export pipeline:
 * 1. Mix all audible tracks
 * 2. Apply WSOLA pitch-preserving speed stretch (or tape resample)
 * 3. Apply gentle downward noise gate when enabled
 * 4. Run full OfflineAudioContext mastering graph + brickwall limiter
 * 5. Apply Fade In / Fade Out + -0.6 dBFS ceiling
 * 6. Chunked async MP3 encode via @breezystack/lamejs without freezing UI
 */
export async function exportProjectToMp3(
  tracks: Track[],
  settings: MasteringSettings,
  masterDb: number,
  masterMuted: boolean,
  bitrate: Mp3Bitrate,
  onProgress: (p: ExportProgress) => void,
): Promise<Blob> {
  const sampleRate = 44100;

  onProgress({ percent: 4, stage: 'Mixing tracks…' });
  let working = await mixTracksToAudioBuffer(tracks, sampleRate);

  if (Math.abs(settings.speed - 1.0) >= 0.005) {
    if (settings.preservePitch) {
      onProgress({ percent: 12, stage: 'Time-stretching voice…' });
      working = await wsolaTimeStretch(working, settings.speed, (ratio) => {
        onProgress({ percent: 12 + ratio * 22, stage: 'Time-stretching voice…' });
      });
    } else {
      onProgress({ percent: 24, stage: 'Resampling speed…' });
      working = resampleSpeed(working, settings.speed);
    }
  }

  if (settings.fxEnabled && settings.noise > 2) {
    onProgress({ percent: 38, stage: 'Applying noise gate…' });
    await new Promise((r) => setTimeout(r, 0));
    working = applyDownwardNoiseGate(working, settings.noise);
  }

  onProgress({ percent: 46, stage: 'Mastering audio…' });
  const offline = new OfflineAudioContext(2, Math.max(1, working.length), working.sampleRate);
  const src = offline.createBufferSource();
  src.buffer = working;
  const graph = buildMasteringGraph(offline);
  applyMasteringSettings(graph, settings, masterDb, masterMuted, 0);
  src.connect(graph.input);
  graph.output.connect(offline.destination);
  src.start(0);
  const mastered = await offline.startRendering();

  onProgress({ percent: 58, stage: 'Applying fades & ceiling…' });
  await new Promise((r) => setTimeout(r, 0));
  const finalBuffer = applyFadesAndCeiling(mastered, settings.fadeInSec, settings.fadeOutSec);

  // Chunked async MP3 encoding
  const numChannels = Math.min(2, finalBuffer.numberOfChannels);
  const encoder = new Mp3Encoder(numChannels, finalBuffer.sampleRate, bitrate);
  const leftFloat = finalBuffer.getChannelData(0);
  const rightFloat = numChannels > 1 ? finalBuffer.getChannelData(1) : leftFloat;
  const totalSamples = finalBuffer.length;

  const blockSize = 1152;
  const chunkBlocks = 16; // encode ~18,432 samples per async slice
  const chunkSamples = blockSize * chunkBlocks;

  const leftInt16 = new Int16Array(blockSize);
  const rightInt16 = new Int16Array(blockSize);
  const mp3Parts: BlobPart[] = [];

  for (let offset = 0; offset < totalSamples; offset += chunkSamples) {
    const chunkEnd = Math.min(totalSamples, offset + chunkSamples);
    for (let i = offset; i < chunkEnd; i += blockSize) {
      const len = Math.min(blockSize, totalSamples - i);
      const lView = len === blockSize ? leftInt16 : new Int16Array(len);
      const rView = len === blockSize ? rightInt16 : new Int16Array(len);

      for (let j = 0; j < len; j++) {
        const lv = Math.max(-1, Math.min(1, leftFloat[i + j]));
        lView[j] = lv < 0 ? lv * 0x8000 : lv * 0x7fff;
        if (numChannels > 1) {
          const rv = Math.max(-1, Math.min(1, rightFloat[i + j]));
          rView[j] = rv < 0 ? rv * 0x8000 : rv * 0x7fff;
        }
      }

      const encoded =
        numChannels > 1 ? encoder.encodeBuffer(lView, rView) : encoder.encodeBuffer(lView);
      if (encoded.length > 0) {
        mp3Parts.push(new Uint8Array(encoded));
      }
    }

    const ratio = chunkEnd / totalSamples;
    onProgress({
      percent: 60 + Math.round(ratio * 38),
      stage: `Encoding MP3 (${Math.round(ratio * 100)}%)…`,
    });
    await new Promise((r) => setTimeout(r, 0));
  }

  const tail = encoder.flush();
  if (tail.length > 0) {
    mp3Parts.push(new Uint8Array(tail));
  }

  onProgress({ percent: 100, stage: 'Export complete' });
  return new Blob(mp3Parts, { type: 'audio/mpeg' });
}
