import { Mp3Encoder } from '@breezystack/lamejs';
import type { MasteringSettings, Mp3Bitrate, PresetKey, Track } from '../types/studio';
import {
  clamp,
  createStandaloneAudioBuffer,
  dbToGain,
  evaluateEnvelopeGain,
  getTimelineDuration,
} from './audioUtils';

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
    settings: { gainDb: 0, warmth: 32, clarity: 30, comp: 34, noise: 45 },
  },
  {
    key: 'radio_voice',
    label: 'Radio Voice',
    settings: { gainDb: 1.0, warmth: 58, clarity: 36, comp: 52, noise: 50 },
  },
  {
    key: 'clean_speech',
    label: 'Clean Speech',
    settings: { gainDb: 0, warmth: 18, clarity: 24, comp: 22, noise: 68 },
  },
  {
    key: 'loud_crisp',
    label: 'Loud & Crisp',
    settings: { gainDb: 1.5, warmth: 24, clarity: 48, comp: 56, noise: 52 },
  },
];

export const DEFAULT_MASTERING: MasteringSettings = {
  gainDb: 0,
  warmth: 32,
  clarity: 30,
  comp: 34,
  noise: 45,
  fadeInSec: 0,
  fadeOutSec: 0,
  speed: 1.0,
  preservePitch: true,
  fxEnabled: true,
  enhanceEnabled: false,
  enhanceStrength: 55,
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
  hissFilter: BiquadFilterNode;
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
  rumbleFilter.frequency.value = 20;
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
  presencePeak.frequency.value = 3000;
  presencePeak.Q.value = 1.0;

  // Targeted smooth de-esser centered on 6.2 kHz to tame harsh S/SH/CH spikes
  const deEsser = ctx.createBiquadFilter();
  deEsser.type = 'peaking';
  deEsser.frequency.value = 6200;
  deEsser.Q.value = 2.2;

  const airShelf = ctx.createBiquadFilter();
  airShelf.type = 'highshelf';
  airShelf.frequency.value = 10500;

  // Gentle real-time high-frequency hiss/fizz smoothing filter (active in BOTH preview & export)
  const hissFilter = ctx.createBiquadFilter();
  hissFilter.type = 'lowpass';
  hissFilter.frequency.value = 19500;
  hissFilter.Q.value = 0.65;

  const inputGain = ctx.createGain();

  const compressor = ctx.createDynamicsCompressor();
  compressor.attack.value = 0.015;
  compressor.release.value = 0.20;

  const makeupGain = ctx.createGain();

  // Soft-knee broadcast safety limiter (-1.5 dB, prevents crackle/clipping when peaks hit)
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -1.5;
  limiter.knee.value = 6;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.004;
  limiter.release.value = 0.14;

  const masterGain = ctx.createGain();
  const output = ctx.createGain();

  input.connect(rumbleFilter);
  rumbleFilter.connect(warmthShelf);
  warmthShelf.connect(mudCut);
  mudCut.connect(presencePeak);
  presencePeak.connect(deEsser);
  deEsser.connect(airShelf);
  airShelf.connect(hissFilter);
  hissFilter.connect(inputGain);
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
    hissFilter,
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
  immediate = false,
): void {
  const smooth = 0.025;
  const set = (param: AudioParam, value: number) => {
    if (immediate) {
      param.value = value;
      return;
    }
    try {
      // Avoid bare cancelScheduledValues() which resets the anchor and pops during knob drags
      const holdParam = param as AudioParam & { cancelAndHoldAtTime?: (t: number) => AudioParam };
      if (typeof holdParam.cancelAndHoldAtTime === 'function') {
        holdParam.cancelAndHoldAtTime(currentTime);
      }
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
    set(nodes.hissFilter.frequency, 20000);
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
    const enhNorm = settings.enhanceEnabled ? clamp(settings.enhanceStrength / 100, 0, 1) : 0;

    // Rumble high-pass: 25..105 Hz (smoothly clears AC hum & desk thumps)
    const baseHpf = 25 + noiseNorm * 70;
    const enhHpf = enhNorm > 0 ? 75 + enhNorm * 35 : 0;
    set(nodes.rumbleFilter.frequency, Math.max(baseHpf, enhHpf));

    // Real-time hiss/fizz low-pass smoothing (always active in preview AND export)
    const hissTarget = Math.min(
      19500 - noiseNorm * 7200, // down to 12.3 kHz at NOISE 100%
      enhNorm > 0 ? 16800 - enhNorm * 3000 : 19500, // gentle top sheen rolloff on Enhance
    );
    set(nodes.hissFilter.frequency, clamp(hissTarget, 11500, 19500));

    // Blend curves with soft max-dominant math so Clarity + Enhance never double-stack into hiss!
    const effWarmth = Math.min(1, Math.max(warmthNorm, enhNorm * 0.7) + Math.min(warmthNorm, enhNorm * 0.7) * 0.25);
    const effClarity = Math.min(1, Math.max(clarityNorm, enhNorm * 0.8) + Math.min(clarityNorm, enhNorm * 0.8) * 0.2);
    const effDeEss = Math.min(1, Math.max(clarityNorm, enhNorm, noiseNorm * 0.65));

    // Warmth low-shelf @ 135 Hz: max +3.5 dB (rich voice body, zero boom)
    set(nodes.warmthShelf.gain, clamp(effWarmth * 3.5, 0, 3.5));

    // Gentle mud cut @ 260 Hz (removes boxiness cleanly)
    set(nodes.mudCut.gain, clamp(-effClarity * 3.0 - enhNorm * 0.8, -4.0, 0));

    // Presence @ 3.0 kHz: capped strictly at +3.6 dB (zero harshness or hiss amplification)
    set(nodes.presencePeak.gain, clamp(effClarity * 3.2, 0, 3.6));

    // Strong, smooth de-esser @ 6.2 kHz (tames sharp S / SH / CH spikes)
    set(nodes.deEsser.gain, clamp(-effDeEss * 4.8, -5.2, 0));

    // Gentle air shelf @ 10.5 kHz: max +1.8 dB (attenuated further when NOISE knob is high)
    const airGain = effClarity * 1.8 * (1 - noiseNorm * 0.45);
    set(nodes.airShelf.gain, clamp(airGain, 0, 1.8));

    // Input gain (-12 to +12 dB)
    set(nodes.inputGain.gain, dbToGain(clamp(settings.gainDb, -12, 12)));

    // Calibrated vocal compressor + non-stacking makeup boost (prevents pumping room noise into limiter!)
    const combinedComp = Math.min(1, Math.max(compNorm, enhNorm * 0.85) + Math.min(compNorm, enhNorm) * 0.15);
    if (combinedComp < 0.01) {
      set(nodes.compressor.threshold, 0);
      set(nodes.compressor.ratio, 1);
      set(nodes.compressor.knee, 0);
      set(nodes.makeupGain.gain, 1);
    } else {
      const thresh = -10 - combinedComp * 12; // -10 dB down to -22 dB (never crushes to -36 dB!)
      const ratio = 1.5 + combinedComp * 2.7; // 1.5:1 up to 4.2:1 (smooth broadcast glue)
      const knee = 20 + combinedComp * 10;
      const makeupDb = clamp(Math.max(compNorm * 2.6, enhNorm * 4.5), 0, 4.8);
      set(nodes.compressor.threshold, clamp(thresh, -24, 0));
      set(nodes.compressor.ratio, clamp(ratio, 1, 5));
      set(nodes.compressor.knee, clamp(knee, 0, 36));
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
  forceChannels: 1 | 2 = 2,
  applyEnvelopes = true,
): Promise<AudioBuffer> {
  const duration = getTimelineDuration(tracks);
  if (tracks.length === 0 || duration <= 0.005) {
    return createStandaloneAudioBuffer(
      forceChannels === 1
        ? [new Float32Array(sampleRate)]
        : [new Float32Array(sampleRate), new Float32Array(sampleRate)],
      sampleRate,
    );
  }

  const totalFrames = Math.max(1, Math.ceil(duration * sampleRate));
  const offline = new OfflineAudioContext(forceChannels, totalFrames, sampleRate);
  const hasSolo = tracks.some((t) => t.solo);

  for (const track of tracks) {
    if (track.muted || (hasSolo && !track.solo)) continue;
    const trackGainVal = dbToGain(track.volumeDb);
    if (trackGainVal <= 0) continue;

    const gainNode = offline.createGain();
    const envPoints = track.gainEnvelope ?? [];
    if (applyEnvelopes && track.envelopeEnabled && envPoints.length > 0) {
      // Sample smooth dB-interpolated curve points onto Web Audio GainParam
      const stepSec = Math.max(0.02, Math.min(0.06, duration / 800));
      gainNode.gain.setValueAtTime(
        trackGainVal * evaluateEnvelopeGain(envPoints, 0, true),
        0,
      );
      for (let t = stepSec; t < duration; t += stepSec) {
        gainNode.gain.linearRampToValueAtTime(
          trackGainVal * evaluateEnvelopeGain(envPoints, t, true),
          t,
        );
      }
      gainNode.gain.linearRampToValueAtTime(
        trackGainVal * evaluateEnvelopeGain(envPoints, duration, true),
        duration,
      );
    } else {
      gainNode.gain.value = trackGainVal;
    }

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
 * Smooth, sample-rate-independent downward noise expander used during export when noise knob > 0.
 * Reduces quiet room hiss/breath tails gently without harsh gating clicks or pumping.
 */
export function applyDownwardNoiseGate(buffer: AudioBuffer, noisePercent: number): AudioBuffer {
  const norm = clamp(noisePercent / 100, 0, 1);
  if (norm <= 0.02) return buffer;

  const sr = buffer.sampleRate;
  const len = buffer.length;
  const chCount = buffer.numberOfChannels;
  const threshold = dbToGain(-56 + norm * 14); // -56 dB up to -42 dB (never cuts quiet words)
  const floorGain = dbToGain(-(4 + norm * 10)); // smooth -4 dB to -14 dB attenuation
  const envAttackCoeff = Math.exp(-1 / (0.006 * sr));
  const envReleaseCoeff = Math.exp(-1 / (0.14 * sr));
  const gainAttackCoeff = Math.exp(-1 / (0.005 * sr)); // fast open so speech starts cleanly
  const gainReleaseCoeff = Math.exp(-1 / (0.18 * sr)); // slow smooth close (zero choppy buzzing)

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
      env = envAttackCoeff * env + (1 - envAttackCoeff) * peak;
    } else {
      env = envReleaseCoeff * env + (1 - envReleaseCoeff) * peak;
    }

    // Soft quadratic expander curve below threshold
    let targetGain = 1;
    if (env < threshold) {
      const ratio = clamp(env / threshold, 0, 1);
      const smoothCurve = ratio * ratio;
      targetGain = floorGain + smoothCurve * (1 - floorGain);
    }

    if (targetGain > gain) {
      gain = gainAttackCoeff * gain + (1 - gainAttackCoeff) * targetGain;
    } else {
      gain = gainReleaseCoeff * gain + (1 - gainReleaseCoeff) * targetGain;
    }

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

  const windowSize = Math.max(512, Math.round(sr * 0.032) & ~1); // Even 32ms periodic Hann window (COLA-exact)
  const synthesisHop = windowSize >> 1; // Exact 50% overlap
  const analysisHop = synthesisHop * safeSpeed;
  const searchRadius = Math.round(sr * 0.015); // +/- 15ms covers pitch periods down to ~66 Hz

  // Periodic Hann window satisfies w[i] + w[i + synthesisHop] === 1.000000 identically
  const hann = new Float32Array(windowSize);
  for (let i = 0; i < windowSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / windowSize));
  }

  const inChannels: Float32Array[] = [];
  const outChannels: Float32Array[] = [];
  const weightSum = new Float32Array(outLen + windowSize);

  for (let ch = 0; ch < numChannels; ch++) {
    inChannels.push(buffer.getChannelData(ch));
    outChannels.push(new Float32Array(outLen + windowSize));
  }

  // Mono downmix reference for stereo-coherent phase matching (prevents L/R drift)
  const refSignal =
    numChannels > 1
      ? (() => {
          const mono = new Float32Array(inLen);
          const l = inChannels[0];
          const r = inChannels[1];
          for (let i = 0; i < inLen; i++) mono[i] = 0.5 * (l[i] + r[i]);
          return mono;
        })()
      : inChannels[0];

  let outPos = 0;
  let frameIndex = 0;
  let prevBestIn = 0;

  while (outPos < outLen) {
    const nominalIn = Math.round(frameIndex * analysisHop);
    const maxStart = Math.max(0, inLen - windowSize);
    let bestIn = clamp(nominalIn, 0, maxStart);

    if (frameIndex > 0 && inLen > windowSize + searchRadius * 2) {
      // CRITICAL WSOLA ALIGNMENT:
      // The FIRST half of the new frame [bestIn .. bestIn + synthesisHop] MUST match
      // the SECOND (natural continuation) half of the previous frame [prevBestIn + synthesisHop .. prevBestIn + windowSize]!
      const refStart = clamp(prevBestIn + synthesisHop, 0, maxStart);
      const searchStart = Math.max(0, nominalIn - searchRadius);
      const searchEnd = Math.min(maxStart, nominalIn + searchRadius);

      // Compute reference energy first; skip search in true silence to avoid random jumps
      const corrLen = synthesisHop;
      let refEnergy = 0;
      for (let k = 0; k < corrLen; k++) {
        const rv = refSignal[refStart + k];
        refEnergy += rv * rv;
      }

      if (refEnergy > 1e-6) {
        let bestCorr = -Infinity;
        // Full-sample search across the overlap region gives studio-clean phase lock with zero 20ms buzz
        for (let cand = searchStart; cand <= searchEnd; cand++) {
          let dot = 0;
          let candEnergy = 0;
          for (let k = 0; k < corrLen; k += 2) {
            const rv = refSignal[refStart + k];
            const cv = refSignal[cand + k];
            dot += rv * cv;
            candEnergy += cv * cv;
          }
          if (candEnergy <= 1e-7) continue;
          const corr = dot / Math.sqrt(candEnergy);
          if (corr > bestCorr) {
            bestCorr = corr;
            bestIn = cand;
          }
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

    prevBestIn = bestIn;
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

  const effectiveNoiseGate = settings.fxEnabled
    ? Math.max(settings.noise, settings.enhanceEnabled ? Math.round(settings.enhanceStrength * 0.8) : 0)
    : 0;
  if (effectiveNoiseGate > 2) {
    onProgress({ percent: 38, stage: 'Enhancing voice & gating noise…' });
    await new Promise((r) => setTimeout(r, 0));
    working = applyDownwardNoiseGate(working, effectiveNoiseGate);
  }

  onProgress({ percent: 46, stage: 'Mastering audio…' });
  const offline = new OfflineAudioContext(2, Math.max(1, working.length), working.sampleRate);
  const src = offline.createBufferSource();
  src.buffer = working;
  const graph = buildMasteringGraph(offline);
  applyMasteringSettings(graph, settings, masterDb, masterMuted, 0, true);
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
