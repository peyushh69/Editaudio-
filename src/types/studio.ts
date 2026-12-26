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
}

export type PresetKey = 'bypass' | 'podcast_pro' | 'radio_voice' | 'clean_speech' | 'loud_crisp';

export interface CutRange {
  startSec: number;
  endSec: number;
}

export interface ReviewLoop {
  startSec: number;
  endSec: number;
  centerSec: number;
  durationSec: 2 | 5 | 10;
  label?: string;
}

export interface UndoSnapshot {
  tracks: Track[];
  selectedTrackId: string | null;
  selectedClipId: string | null;
  playheadSec: number;
}

export type MobileTab = 'timeline' | 'mixer' | 'dial' | 'export';

export type Mp3Bitrate = 128 | 192 | 320;
