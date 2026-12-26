import React from 'react';
import { Mic2, Sparkles, Volume2 } from 'lucide-react';
import { clamp } from '../utils/audioUtils';

export interface EnhanceVoiceCardProps {
  enabled: boolean;
  strength: number;
  fxEnabled: boolean;
  onToggleEnabled: () => void;
  onChangeStrength: (value: number) => void;
  compact?: boolean;
}

/**
 * Adobe Podcast-style one-control Voice & Volume Enhance card.
 * Drives real Web Audio DSP: HPF rumble removal, de-box mud cut, presence lift,
 * de-esser, auto-leveling vocal compressor, and loudness makeup boost capped at -1 dB.
 */
export const EnhanceVoiceCard: React.FC<EnhanceVoiceCardProps> = ({
  enabled,
  strength,
  fxEnabled,
  onToggleEnabled,
  onChangeStrength,
  compact = false,
}) => {
  const isActive = enabled && fxEnabled;
  const norm = clamp(strength / 100, 0, 1);
  const boostDb = norm * 4.5;

  return (
    <div
      className={`rounded-xl border transition-colors ${
        compact ? 'p-2.5' : 'p-3'
      } ${
        isActive
          ? 'bg-gradient-to-br from-sky-950/65 via-[#111520] to-[#121218] border-sky-400/50 shadow-[0_0_20px_rgba(56,189,248,0.12)]'
          : 'hardware-chassis border-white/[0.08]'
      }`}
    >
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
              isActive
                ? 'bg-sky-500/20 border-sky-400/60 text-sky-300 shadow-[0_0_12px_rgba(56,189,248,0.3)]'
                : 'bg-[#0b0b10] border-white/[0.08] text-zinc-400'
            }`}
          >
            <Mic2 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold tracking-tight text-zinc-100 truncate">
                Enhance Voice
              </span>
              {isActive && (
                <Sparkles className="w-3 h-3 text-sky-300 shrink-0" />
              )}
            </div>
            <p className="text-[10px] text-zinc-400 truncate">
              {isActive
                ? `Studio mic · +${boostDb.toFixed(1)} dB auto-boost`
                : 'De-noise, clarity & loudness boost'}
            </p>
          </div>
        </div>

        {/* Toggle Switch */}
        <button
          type="button"
          role="switch"
          aria-checked={isActive}
          aria-label="Toggle Enhance Voice"
          onClick={onToggleEnabled}
          className={`relative shrink-0 w-11 h-6 rounded-full border transition-colors cursor-pointer ${
            isActive
              ? 'bg-sky-500 border-sky-300/80 shadow-[0_0_12px_rgba(56,189,248,0.45)]'
              : 'bg-[#0b0b10] border-white/15'
          }`}
        >
          <span
            className={`absolute top-0.5 w-[18px] h-[18px] rounded-full bg-white shadow transition-transform ${
              isActive ? 'translate-x-[21px]' : 'translate-x-0.5'
            }`}
          />
        </button>
      </div>

      {/* Strength Slider + Quick A/B readout */}
      <div className="mt-2.5 flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-[10px]">
          <span className="inline-flex items-center gap-1 font-semibold text-zinc-300">
            <Volume2 className="w-3 h-3 text-sky-300/90" />
            <span>Strength</span>
          </span>
          <span
            className={`font-mono-tabular font-bold ${
              isActive ? 'text-sky-300' : 'text-zinc-500'
            }`}
          >
            {Math.round(strength)}%
          </span>
        </div>

        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={strength}
          onChange={(e) => onChangeStrength(Number(e.target.value))}
          aria-label="Enhance Voice strength"
          className="studio-range w-full"
        />

        <div className="flex items-center justify-between gap-1 pt-0.5">
          {[35, 65, 90].map((preset) => {
            const active = Math.abs(strength - preset) <= 4 && isActive;
            const label = preset === 35 ? 'Light' : preset === 65 ? 'Podcast' : 'Max';
            return (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  if (!enabled) onToggleEnabled();
                  onChangeStrength(preset);
                }}
                className={`flex-1 h-6 rounded-md text-[10px] font-semibold border transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-500/20 border-sky-400/60 text-sky-200'
                    : 'bg-[#0b0b10] border-white/[0.06] text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
