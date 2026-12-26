import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Redo2,
  Repeat,
  Square,
  Undo2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatTimeHundredths } from '../utils/audioUtils';

export interface TransportDeckProps {
  isPlaying: boolean;
  isLooping: boolean;
  masterMuted: boolean;
  playheadSec: number;
  durationSec: number;
  canUndo: boolean;
  canRedo: boolean;
  hasTracks: boolean;
  speed: number;
  onTogglePlay: () => void;
  onStop: () => void;
  onSkip: (deltaSec: number) => void;
  onNudge: (deltaSec: number) => void;
  onToggleLoop: () => void;
  onToggleMute: () => void;
  onUndo: () => void;
  onRedo: () => void;
}

export const TransportDeck: React.FC<TransportDeckProps> = ({
  isPlaying,
  isLooping,
  masterMuted,
  playheadSec,
  durationSec,
  canUndo,
  canRedo,
  hasTracks,
  speed,
  onTogglePlay,
  onStop,
  onSkip,
  onNudge,
  onToggleLoop,
  onToggleMute,
  onUndo,
  onRedo,
}) => {
  return (
    <div className="hardware-chassis rounded-xl px-2.5 sm:px-3 py-2 flex flex-wrap items-center justify-between gap-2">
      {/* Left: Centisecond readout + micro-nudge -.05s / +.05s */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onNudge(-0.05)}
          disabled={!hasTracks}
          className="silicon-btn h-8 px-2 rounded-lg text-[11px] font-mono-tabular font-semibold text-zinc-200 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
          title="Nudge playhead back 0.05s"
        >
          −.05s
        </button>

        <div className="bg-[#09090d] border border-white/[0.08] rounded-lg px-2.5 py-1 flex items-baseline gap-1.5 min-w-[116px] justify-center">
          <span className="font-mono-tabular text-sm sm:text-base font-bold text-zinc-50 tracking-tight">
            {formatTimeHundredths(playheadSec)}
          </span>
          <span className="font-mono-tabular text-[10px] text-zinc-500 hidden sm:inline">
            / {formatTimeHundredths(durationSec)}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onNudge(0.05)}
          disabled={!hasTracks}
          className="silicon-btn h-8 px-2 rounded-lg text-[11px] font-mono-tabular font-semibold text-zinc-200 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
          title="Nudge playhead forward 0.05s"
        >
          +.05s
        </button>
      </div>

      {/* Center: Silicon hardware transport buttons */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleLoop}
          disabled={!hasTracks}
          className={`h-9 w-9 rounded-lg flex items-center justify-center border transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
            isLooping
              ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.28)]'
              : 'silicon-btn text-zinc-400 hover:text-zinc-100'
          }`}
          title="Toggle Loop Playback"
          aria-label="Toggle Loop Playback"
        >
          <Repeat className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => onSkip(-5)}
          disabled={!hasTracks}
          className="silicon-btn h-9 w-9 rounded-lg flex items-center justify-center text-zinc-300 hover:text-white disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          title="Back 5 seconds"
          aria-label="Back 5 seconds"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={onTogglePlay}
          disabled={!hasTracks}
          className="h-10 w-12 rounded-lg bg-zinc-100 hover:bg-white active:scale-[0.97] text-zinc-950 flex items-center justify-center shadow-[0_2px_10px_rgba(255,255,255,0.2)] transition disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          title="Play / Pause (Space)"
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? <Pause className="w-5 h-5 fill-current" /> : <Play className="w-5 h-5 fill-current ml-0.5" />}
        </button>

        <button
          type="button"
          onClick={onStop}
          disabled={!hasTracks}
          className="silicon-btn h-9 w-9 rounded-lg flex items-center justify-center text-zinc-300 hover:text-white disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          title="Stop & return to start"
          aria-label="Stop"
        >
          <Square className="w-3.5 h-3.5 fill-current" />
        </button>

        <button
          type="button"
          onClick={() => onSkip(5)}
          disabled={!hasTracks}
          className="silicon-btn h-9 w-9 rounded-lg flex items-center justify-center text-zinc-300 hover:text-white disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
          title="Forward 5 seconds"
          aria-label="Forward 5 seconds"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Right: MUTE w/ glowing cyan LED bar + Undo/Redo */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleMute}
          className={`relative h-9 px-3 rounded-lg flex items-center gap-1.5 text-[11px] font-bold tracking-wider border overflow-hidden cursor-pointer transition-colors ${
            masterMuted
              ? 'bg-[#1a1a22] border-zinc-600/60 text-zinc-400'
              : 'silicon-btn text-cyan-200 border-cyan-500/35'
          }`}
          title={masterMuted ? 'Unmute output' : 'Mute output'}
        >
          <span
            className="absolute inset-x-1.5 bottom-0.5 h-[2px] rounded-full transition-opacity"
            style={{
              backgroundColor: masterMuted ? '#52525b' : '#22d3ee',
              boxShadow: masterMuted ? 'none' : '0 0 8px rgba(34,211,238,0.85)',
            }}
          />
          {masterMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          <span>MUTE</span>
        </button>

        <div className="flex items-center gap-1 ml-0.5">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="silicon-btn h-9 w-9 rounded-lg flex items-center justify-center text-zinc-300 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
            title="Undo (Ctrl/Cmd+Z)"
            aria-label="Undo"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="silicon-btn h-9 w-9 rounded-lg flex items-center justify-center text-zinc-300 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
            title="Redo (Ctrl/Cmd+Shift+Z)"
            aria-label="Redo"
          >
            <Redo2 className="w-4 h-4" />
          </button>
        </div>

        {Math.abs(speed - 1) >= 0.005 && (
          <span className="hidden 2xl:inline font-mono-tabular text-[10px] font-semibold text-amber-300 pl-1">
            {speed.toFixed(2)}x
          </span>
        )}
      </div>
    </div>
  );
};
