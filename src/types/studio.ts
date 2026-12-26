export type TrackColor = 'orange' | 'violet' | 'rose' | 'emerald' | 'sky';

export interface AudioClip {
  id: string;
  name: string;
  /** AudioBuffer belonging to this clip (immutable snapshot for safe Undo/Redo) */
  buffer: AudioBuffer;
  /** Start offset on the global timeline in seconds */
  startSec: number;
  /** Duration in seconds (buffer.duration) */
  durationSec: number;
  /** Number of splice seams merged into this clip */
  spliceCount?: number;
  /** Original uploaded File (present while unedited for zero-copy low-RAM playback) */
  sourceFile?: File;
}

export interface GainPoint {
  id: string;
  /** Global timeline position in seconds */
  timeSec: number;
  /** Automation gain offset in dB (-36 to +12 dB; <= -35.5 mutes cleanly to 0) */
  gainDb: number;
}

export interface Track {
  id: string;
  name: string;
  color: TrackColor;
  /** Channel fader volume in dB (-40 to +12) */
  volumeDb: number;
  /** Stereo pan (-1 full left to +1 full right) */
  pan: number;
  muted: boolean;
  solo: boolean;
  clips: AudioClip[];
  /** Per-track voice automation / gain envelope keyframes (sorted by timeSec) */
  gainEnvelope: GainPoint[];
  /** Enable/bypass this track's gain envelope automation without losing points */
  envelopeEnabled: boolean;
}

export interface MasteringSettings {
  /** Input gain in dB (-12 to +12) */
  gainDb: number;
  /** Low-shelf warmth at 135 Hz (0 to 100) */
  warmth: number;
  /** Presence + air clarity + de-esser (0 to 100) */
  clarity: number;
  /** Dynamic vocal compressor (0 to 100) */
  comp: number;
  /** Rumble high-pass + export downward gate (0 to 100) */
  noise: number;
  /** Fade in duration in seconds (0 to 3) */
  fadeInSec: number;
  /** Fade out duration in seconds (0 to 3) */
  fadeOutSec: number;
  /** Playback/export speed multiplier (0.50 to 2.00) */
  speed: number;
  /** Preserve natural voice pitch when changing speed */
  preservePitch: boolean;
  /** Master bypass toggle (true = FX ON, false = RAW) */
  fxEnabled: boolean;
  /** One-tap Voice & Volume Enhance toggle (Adobe Podcast style) */
  enhanceEnabled: boolean;
  /** Voice & Volume Enhance intensity (0 to 100) */
  enhanceStrength: number;
}

export type PresetKey = 'bypass' | 'podcast_pro' | 'radio_voice' | 'clean_speech' | 'loud_crisp';

export interface CutRange {
  startSec: number;
  endSec: number;
}

export interface ReviewLoop {
  startSec: number;
  endSec: number;
}

export interface UndoSnapshot {
  tracks: Track[];
  selectedTrackId: string | null;
  selectedClipId: string | null;
  playheadSec: number;
  cutRange: CutRange | null;
  reviewLoop: ReviewLoop | null;
}

export type MobileTab = 'timeline' | 'envelope' | 'dial' | 'export';

export type Mp3Bitrate = 128 | 192 | 320;
