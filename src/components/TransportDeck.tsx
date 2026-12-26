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
    <div className="shrink-0 hardware-chassis rounded-xl px-2 sm:px-3 py-1.5 sm:py-2 flex flex-col md:flex-row items-center justify-center md:justify-between gap-1.5 sm:gap-2">
      {/* Centered Timecode + Micro-nudge -.05s / +.05s */}
      <div className="flex items-center justify-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onNudge(-0.05)}
          disabled={!hasTracks}
          className="silicon-btn h-7 sm:h-8 px-2 rounded-lg text-[10px] sm:text-[11px] font-mono-tabular font-semibold text-zinc-200 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
          title="Nudge playhead back 0.05s"
        >
          −.05s
        </button>

        <div className="bg-[#09090d] border border-white/[0.08] rounded-lg px-2.5 py-0.5 sm:py-1 flex items-baseline gap-1.5 min-w-[96px] sm:min-w-[116px] justify-center">
          <span className="font-mono-tabular text-xs sm:text-base font-bold text-zinc-50 tracking-tight">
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
          className="silicon-btn h-7 sm:h-8 px-2 rounded-lg text-[10px] sm:text-[11px] font-mono-tabular font-semibold text-zinc-200 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
          title="Nudge playhead forward 0.05s"
        >
          +.05s
        </button>
      </div>

      {/* Centered Hardware Transport + Compact Mute/Undo/Redo row on mobile */}
      <div className="flex items-center justify-center gap-1 sm:gap-1.5 w-full md:w-auto">
        <button
          type="button"
          onClick={onToggleLoop}
          disabled={!hasTracks}
          className={`h-8 w-8 sm:h-9 sm:w-9 rounded-lg flex items-center justify-center border transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed shrink-0 ${
            isLooping
              ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.28)]'
              : 'silicon-btn text-zinc-400 hover:text-zinc-100'
          }`}
          title="Toggle Loop Playback"
          aria-label="Toggle Loop Playback"
        >
          <Repeat className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
        </button>

        <button
          type="button"
          onClick={() => onSkip(-5)}
          disabled={!hasTracks}
          className="silicon-btn h-8 w-8 sm:h-9 sm:w-9 rounded-lg flex items-center justify-center text-zinc-300 hover:text-white disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shrink-0"
          title="Back 5 seconds"
          aria-label="Back 5 seconds"
        >
          <ChevronLeft className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
        </button>

        <button
          type="button"
          onClick={onTogglePlay}
          disabled={!hasTracks}
          className="h-9 w-11 sm:h-10 sm:w-12 rounded-lg bg-zinc-100 hover:bg-white active:scale-[0.97] text-zinc-950 flex items-center justify-center shadow-[0_2px_10px_rgba(255,255,255,0.2)] transition disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shrink-0"
          title="Play / Pause (Space)"
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? (
            <Pause className="w-4 h-4 sm:w-5 sm:h-5 fill-current" />
          ) : (
            <Play className="w-4 h-4 sm:w-5 sm:h-5 fill-current ml-0.5" />
          )}
        </button>

        <button
          type="button"
          onClick={onStop}
          disabled={!hasTracks}
          className="silicon-btn h-8 w-8 sm:h-9 sm:w-9 rounded-lg flex items-center justify-center text-zinc-300 hover:text-white disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shrink-0"
          title="Stop & return to start"
          aria-label="Stop"
        >
          <Square className="w-3 h-3 sm:w-3.5 sm:h-3.5 fill-current" />
        </button>

        <button
          type="button"
          onClick={() => onSkip(5)}
          disabled={!hasTracks}
          className="silicon-btn h-8 w-8 sm:h-9 sm:w-9 rounded-lg flex items-center justify-center text-zinc-300 hover:text-white disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer shrink-0"
          title="Forward 5 seconds"
          aria-label="Forward 5 seconds"
        >
          <ChevronRight className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
        </button>

        {/* Inline compact Mute + Undo/Redo on mobile, separated cleanly on desktop */}
        <div className="flex items-center gap-1 md:hidden pl-1 border-l border-white/[0.08] ml-0.5">
          <button
            type="button"
            onClick={onToggleMute}
            className={`relative h-8 w-8 rounded-lg flex items-center justify-center border overflow-hidden cursor-pointer transition-colors shrink-0 ${
              masterMuted
                ? 'bg-[#1a1a22] border-zinc-600/60 text-zinc-400'
                : 'silicon-btn text-cyan-200 border-cyan-500/35'
            }`}
            title={masterMuted ? 'Unmute output' : 'Mute output'}
            aria-label={masterMuted ? 'Unmute output' : 'Mute output'}
          >
            <span
              className="absolute inset-x-1 bottom-0.5 h-[2px] rounded-full"
              style={{
                backgroundColor: masterMuted ? '#52525b' : '#22d3ee',
                boxShadow: masterMuted ? 'none' : '0 0 6px rgba(34,211,238,0.85)',
              }}
            />
            {masterMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            className="silicon-btn h-8 w-8 rounded-lg flex items-center justify-center text-zinc-300 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer shrink-0"
            title="Undo (Ctrl/Cmd+Z)"
            aria-label="Undo"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            className="silicon-btn h-8 w-8 rounded-lg flex items-center justify-center text-zinc-300 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer shrink-0"
            title="Redo (Ctrl/Cmd+Shift+Z)"
            aria-label="Redo"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Right (md+): Full labeled MUTE w/ glowing cyan LED bar + Undo/Redo */}
      <div className="hidden md:flex items-center gap-1.5 shrink-0">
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
