import React, { useState } from 'react';
import { Download, Loader2, Trash2 } from 'lucide-react';
import type { Mp3Bitrate } from '../types/studio';
import { estimateMp3Bytes, formatFileSize, formatTimeHundredths } from '../utils/audioUtils';

export interface ExportRackProps {
  projectName: string;
  onChangeProjectName: (name: string) => void;
  bitrate: Mp3Bitrate;
  onChangeBitrate: (bitrate: Mp3Bitrate) => void;
  durationSec: number;
  speed: number;
  fxEnabled: boolean;
  trackCount: number;
  isExporting: boolean;
  exportProgress: number;
  exportStage: string;
  onExportMp3: () => void;
  onClearAllTracks: () => void;
}

const BITRATES: Array<{ rate: Mp3Bitrate; note: string }> = [
  { rate: 128, note: 'Voice' },
  { rate: 192, note: 'Podcast' },
  { rate: 320, note: 'Studio' },
];

export const ExportRack: React.FC<ExportRackProps> = ({
  projectName,
  onChangeProjectName,
  bitrate,
  onChangeBitrate,
  durationSec,
  speed,
  fxEnabled,
  trackCount,
  isExporting,
  exportProgress,
  exportStage,
  onExportMp3,
  onClearAllTracks,
}) => {
  const [confirmClear, setConfirmClear] = useState(false);

  const exportDurationSec = speed > 0 ? durationSec / speed : durationSec;
  const estBytes = estimateMp3Bytes(exportDurationSec, bitrate);

  return (
    <div className="hardware-chassis rounded-xl p-3.5 flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-bold tracking-[0.14em] text-zinc-300">
          MASTER EXPORT
        </span>
        <span className="font-mono-tabular text-[10px] text-zinc-400">
          MP3 · 44.1 kHz
        </span>
      </div>

      {/* Compact output specification strip */}
      <div className="grid grid-cols-3 divide-x divide-white/[0.07] rounded-lg bg-[#0a0a0f] border border-white/[0.07] py-2 text-center">
        <div className="px-1">
          <div className="text-[9px] text-zinc-500 font-medium">Duration</div>
          <div className="font-mono-tabular text-[11px] font-bold text-zinc-100 mt-0.5">
            {durationSec > 0 ? formatTimeHundredths(exportDurationSec) : '00:00.00'}
          </div>
        </div>
        <div className="px-1">
          <div className="text-[9px] text-zinc-500 font-medium">Mastering</div>
          <div
            className={`text-[11px] font-bold mt-0.5 ${
              fxEnabled ? 'text-emerald-300' : 'text-zinc-400'
            }`}
          >
            {fxEnabled ? 'FX ON' : 'RAW'}
          </div>
        </div>
        <div className="px-1">
          <div className="text-[9px] text-zinc-500 font-medium">Est. Size</div>
          <div className="font-mono-tabular text-[11px] font-bold text-amber-300 mt-0.5">
            {formatFileSize(estBytes)}
          </div>
        </div>
      </div>

      {/* Filename input */}
      <div className="flex flex-col gap-1">
        <label htmlFor="export-filename-input" className="text-[10px] font-medium text-zinc-400">
          Output filename
        </label>
        <div className="flex items-center bg-[#0a0a0f] border border-white/[0.09] focus-within:border-amber-400/60 rounded-lg overflow-hidden transition-colors">
          <input
            id="export-filename-input"
            type="text"
            value={projectName}
            onChange={(e) => onChangeProjectName(e.target.value)}
            placeholder="podcast-episode-mix"
            className="flex-1 bg-transparent px-2.5 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none min-w-0"
          />
          <span className="px-2.5 py-2 text-[11px] font-mono-tabular text-zinc-500 border-l border-white/[0.06]">
            .mp3
          </span>
        </div>
      </div>

      {/* Bitrate selector */}
      <div className="flex flex-col gap-1.5">
        <span className="text-[10px] font-medium text-zinc-400">Encoding Quality</span>
        <div className="grid grid-cols-3 gap-1 bg-[#0a0a0f] p-1 rounded-lg border border-white/[0.07]">
          {BITRATES.map(({ rate, note }) => {
            const active = bitrate === rate;
            return (
              <button
                key={rate}
                type="button"
                onClick={() => onChangeBitrate(rate)}
                className={`py-1.5 px-1 rounded-md flex flex-col items-center leading-tight transition-colors cursor-pointer ${
                  active
                    ? 'bg-zinc-100 text-zinc-950 shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-white/[0.04]'
                }`}
              >
                <span className="font-mono-tabular text-xs font-bold">{rate}k</span>
                <span className={`text-[9px] mt-0.5 ${active ? 'text-zinc-700' : 'text-zinc-500'}`}>
                  {note}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Progress bar */}
      {isExporting && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-amber-300 font-medium truncate">{exportStage}</span>
            <span className="font-mono-tabular font-semibold text-zinc-200">
              {Math.round(exportProgress)}%
            </span>
          </div>
          <div className="h-2 rounded-full bg-[#09090d] overflow-hidden border border-white/[0.06]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-400 transition-[width] duration-150"
              style={{ width: `${Math.max(3, Math.min(100, exportProgress))}%` }}
            />
          </div>
        </div>
      )}

      {/* Primary export button */}
      <button
        type="button"
        onClick={onExportMp3}
        disabled={trackCount === 0 || isExporting}
        className="w-full h-11 rounded-lg bg-gradient-to-b from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 active:scale-[0.99] text-zinc-950 font-bold text-xs tracking-wide flex items-center justify-center gap-2 shadow-[0_2px_14px_rgba(245,158,11,0.32)] transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
      >
        {isExporting ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Encoding MP3…</span>
          </>
        ) : (
          <>
            <Download className="w-4 h-4" />
            <span>Download Mixed MP3</span>
          </>
        )}
      </button>

      {/* Inline Clear All Tracks confirmation */}
      {trackCount > 0 && (
        <div className="pt-1 border-t border-white/[0.06]">
          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              disabled={isExporting}
              className="w-full h-8 rounded-lg text-[11px] font-medium text-zinc-400 hover:text-rose-300 hover:bg-rose-500/10 flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear All Tracks</span>
            </button>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setConfirmClear(false);
                  onClearAllTracks();
                }}
                className="flex-1 h-8 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer"
              >
                Confirm Clear ({trackCount})
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="px-3 h-8 rounded-lg silicon-btn text-zinc-300 text-[11px] font-medium cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
