import React from 'react';

export interface SignalMeterProps {
  /** Normalized live L level [0..1] */
  levelL: number;
  /** Normalized live R level [0..1] */
  levelR: number;
  /** Optional compact styling */
  compact?: boolean;
}

const ROWS = 16;

function getSegmentColor(rowFromBottom: number, lit: boolean): string {
  // Top 2 rows: red (over/clip)
  if (rowFromBottom >= ROWS - 2) {
    return lit ? '#ef4444' : '#2a1618';
  }
  // Next 3 rows: amber (hot)
  if (rowFromBottom >= ROWS - 5) {
    return lit ? '#f59e0b' : '#292013';
  }
  // Remaining: green (nominal)
  return lit ? '#22c55e' : '#122419';
}

export const SignalMeter: React.FC<SignalMeterProps> = ({ levelL, levelR, compact = false }) => {
  const litL = Math.round(Math.max(0, Math.min(1, levelL)) * ROWS);
  const litR = Math.round(Math.max(0, Math.min(1, levelR)) * ROWS);
  const isOver = litL >= ROWS || litR >= ROWS;

  return (
    <div className="flex flex-col items-center justify-between rounded-xl border border-white/[0.065] bg-[#121217] px-2.5 py-2.5 select-none shrink-0">
      <div className="flex items-center gap-1.5 mb-2">
        <span className="text-[9px] font-bold tracking-[0.14em] text-zinc-400">SIGNAL</span>
        <span
          className={`text-[8px] font-mono-tabular font-bold tracking-wide px-1 rounded ${
            isOver ? 'bg-red-500/25 text-red-300' : 'text-zinc-600'
          }`}
        >
          {isOver ? 'OVER' : 'dB'}
        </span>
      </div>

      <div className="flex items-stretch gap-1.5">
        {/* Left ladder */}
        <div className="flex flex-col-reverse gap-[3px]" aria-label="Left channel level">
          {Array.from({ length: ROWS }).map((_, idx) => {
            const lit = idx < litL;
            const color = getSegmentColor(idx, lit);
            return (
              <div
                key={idx}
                className={`${compact ? 'w-3 h-[6px]' : 'w-3.5 h-[8px]'} rounded-[2px] transition-colors duration-75`}
                style={{
                  backgroundColor: color,
                  boxShadow: lit ? `0 0 6px ${color}aa` : 'inset 0 1px 1px rgba(0,0,0,0.6)',
                }}
              />
            );
          })}
        </div>

        {/* Scale markers */}
        <div className="flex flex-col justify-between py-0.5 text-[7px] font-mono-tabular text-zinc-500 leading-none select-none">
          <span className={isOver ? 'text-red-400 font-bold' : ''}>0</span>
          <span>−6</span>
          <span>−12</span>
          <span>−24</span>
          <span>−40</span>
        </div>

        {/* Right ladder */}
        <div className="flex flex-col-reverse gap-[3px]" aria-label="Right channel level">
          {Array.from({ length: ROWS }).map((_, idx) => {
            const lit = idx < litR;
            const color = getSegmentColor(idx, lit);
            return (
              <div
                key={idx}
                className={`${compact ? 'w-3 h-[6px]' : 'w-3.5 h-[8px]'} rounded-[2px] transition-colors duration-75`}
                style={{
                  backgroundColor: color,
                  boxShadow: lit ? `0 0 6px ${color}aa` : 'inset 0 1px 1px rgba(0,0,0,0.6)',
                }}
              />
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between w-full px-1 mt-1.5 text-[8px] font-mono-tabular font-semibold text-zinc-500">
        <span>L</span>
        <span>R</span>
      </div>
    </div>
  );
};
