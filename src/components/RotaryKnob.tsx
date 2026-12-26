import React, { useCallback, useId, useRef } from 'react';
import { clamp } from '../utils/audioUtils';

export interface RotaryKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue: number;
  onChange: (value: number) => void;
  formatValue: (value: number) => string;
  /** Accent color hex for the LED arc and indicator */
  accentColor?: string;
  /** Whether LED arc originates from the center (bipolar e.g. GAIN/PAN) */
  bipolar?: boolean;
  /** Visual size in pixels */
  size?: number;
  /** Optional subtitle below label (e.g., frequency note) */
  sublabel?: string;
  /** Large precision dial styling for Analog Speed Dialer */
  variant?: 'encoder' | 'dialer';
  disabled?: boolean;
}

const START_ANGLE = -135;
const END_ANGLE = 135;
const ANGLE_SPAN = END_ANGLE - START_ANGLE;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  if (Math.abs(endAngle - startAngle) < 0.2) return '';
  const a1 = Math.min(startAngle, endAngle);
  const a2 = Math.max(startAngle, endAngle);
  const start = polarToCartesian(cx, cy, r, a1);
  const end = polarToCartesian(cx, cy, r, a2);
  const largeArc = a2 - a1 <= 180 ? '0' : '1';
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export const RotaryKnob: React.FC<RotaryKnobProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  onChange,
  formatValue,
  accentColor = '#38bdf8',
  bipolar = false,
  size = 64,
  sublabel,
  variant = 'encoder',
  disabled = false,
}) => {
  const gradId = useId();
  const dragStateRef = useRef<{ startY: number; startValue: number; pointerId: number } | null>(null);
  const lastTapRef = useRef<number>(0);

  const norm = clamp((value - min) / (max - min), 0, 1);
  const valueAngle = START_ANGLE + norm * ANGLE_SPAN;
  const zeroNorm = clamp((0 - min) / (max - min), 0, 1);
  const centerAngle = bipolar ? START_ANGLE + zeroNorm * ANGLE_SPAN : START_ANGLE;

  const quantize = useCallback(
    (raw: number) => {
      const clamped = clamp(raw, min, max);
      if (step <= 0) return clamped;
      const snapped = Math.round((clamped - min) / step) * step + min;
      return clamp(Number(snapped.toFixed(4)), min, max);
    },
    [min, max, step],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    // Double-tap support for touch screens
    const now = performance.now();
    if (e.pointerType === 'touch' && now - lastTapRef.current < 320) {
      lastTapRef.current = 0;
      onChange(quantize(defaultValue));
      return;
    }
    lastTapRef.current = now;

    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      startY: e.clientY,
      startValue: value,
      pointerId: e.pointerId,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId || disabled) return;
    e.preventDefault();
    const dy = drag.startY - e.clientY;
    const sensitivity = e.shiftKey ? 560 : variant === 'dialer' ? 200 : 150;
    const delta = (dy / sensitivity) * (max - min);
    onChange(quantize(drag.startValue + delta));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore release errors
    }
    dragStateRef.current = null;
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.preventDefault();
    e.stopPropagation();
    const dir = e.deltaY < 0 ? 1 : -1;
    const mult = e.shiftKey ? 0.25 : 1;
    const delta = step * mult * (variant === 'dialer' ? 1 : 2) * dir;
    onChange(quantize(value + delta));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const fine = e.shiftKey ? 1 : variant === 'dialer' ? 5 : 4;
    if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
      e.preventDefault();
      onChange(quantize(value + step * fine));
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
      e.preventDefault();
      onChange(quantize(value - step * fine));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onChange(quantize(min));
    } else if (e.key === 'End') {
      e.preventDefault();
      onChange(quantize(max));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onChange(quantize(defaultValue));
    }
  };

  const handleDoubleClick = () => {
    if (disabled) return;
    onChange(quantize(defaultValue));
  };

  const cx = 50;
  const cy = 50;
  const tickCount = variant === 'dialer' ? 31 : 17;
  const arcRadius = variant === 'dialer' ? 40 : 39;
  const capRadius = variant === 'dialer' ? 30 : 28;
  const trackArc = describeArc(cx, cy, arcRadius, START_ANGLE, END_ANGLE);
  const activeArc = describeArc(cx, cy, arcRadius, centerAngle, valueAngle);
  const pointerOuter = polarToCartesian(cx, cy, capRadius - 3, valueAngle);
  const pointerInner = polarToCartesian(cx, cy, capRadius * (variant === 'dialer' ? 0.34 : 0.42), valueAngle);

  return (
    <div
      className={`flex flex-col items-center select-none ${disabled ? 'opacity-45' : ''}`}
      onDoubleClick={handleDoubleClick}
    >
      <div
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={formatValue(value)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        onKeyDown={handleKeyDown}
        className={`relative rounded-full touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
          disabled ? 'cursor-not-allowed' : 'cursor-ns-resize'
        }`}
        style={{ width: size, height: size }}
        title={`${label}: ${formatValue(value)} (Drag up/down · Shift fine · Double-click reset)`}
      >
        <svg viewBox="0 0 100 100" className="w-full h-full overflow-visible">
          <defs>
            <radialGradient id={`${gradId}-bevel`} cx="35%" cy="28%" r="72%">
              <stop offset="0%" stopColor="#353540" />
              <stop offset="70%" stopColor="#1b1b22" />
              <stop offset="100%" stopColor="#0f0f14" />
            </radialGradient>
            <radialGradient id={`${gradId}-cap`} cx="38%" cy="30%" r="75%">
              <stop offset="0%" stopColor={variant === 'dialer' ? '#464654' : '#3a3a46'} />
              <stop offset="55%" stopColor="#21212a" />
              <stop offset="100%" stopColor="#131318" />
            </radialGradient>
            <linearGradient id={`${gradId}-ring`} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="rgba(255,255,255,0.2)" />
              <stop offset="100%" stopColor="rgba(0,0,0,0.45)" />
            </linearGradient>
          </defs>

          {/* Radial calibration ticks */}
          {Array.from({ length: tickCount }).map((_, idx) => {
            const t = idx / (tickCount - 1);
            const ang = START_ANGLE + t * ANGLE_SPAN;
            const isMajor =
              idx === 0 ||
              idx === tickCount - 1 ||
              idx === Math.floor(tickCount / 2) ||
              (variant === 'dialer' && idx % 5 === 0);
            const rOuter = 47.5;
            const rInner = isMajor ? 43.2 : 44.8;
            const p1 = polarToCartesian(cx, cy, rInner, ang);
            const p2 = polarToCartesian(cx, cy, rOuter, ang);
            const lit = bipolar
              ? (valueAngle >= centerAngle && ang >= centerAngle && ang <= valueAngle) ||
                (valueAngle < centerAngle && ang <= centerAngle && ang >= valueAngle)
              : ang <= valueAngle + 0.5;
            return (
              <line
                key={idx}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={lit ? accentColor : 'rgba(255,255,255,0.18)'}
                strokeWidth={isMajor ? 1.5 : 0.9}
                strokeLinecap="round"
                opacity={lit ? 0.95 : 0.75}
              />
            );
          })}

          {/* Track arc groove */}
          <path
            d={trackArc}
            fill="none"
            stroke="#09090d"
            strokeWidth={variant === 'dialer' ? 4.2 : 3.8}
            strokeLinecap="round"
          />

          {/* Glowing LED active arc */}
          {activeArc && (
            <path
              d={activeArc}
              fill="none"
              stroke={accentColor}
              strokeWidth={variant === 'dialer' ? 3.2 : 2.8}
              strokeLinecap="round"
              style={{
                filter: `drop-shadow(0 0 3px ${accentColor}99)`,
              }}
            />
          )}

          {/* Matte outer bevel */}
          <circle
            cx={cx}
            cy={cy}
            r={capRadius + 3.5}
            fill={`url(#${gradId}-bevel)`}
            stroke={`url(#${gradId}-ring)`}
            strokeWidth="0.9"
          />

          {/* Brushed metallic inner cap */}
          <circle
            cx={cx}
            cy={cy}
            r={capRadius}
            fill={`url(#${gradId}-cap)`}
            stroke="rgba(255,255,255,0.08)"
            strokeWidth="0.8"
          />

          {/* Knurled subtle inner ring on Speed Dialer */}
          {variant === 'dialer' && (
            <circle
              cx={cx}
              cy={cy}
              r={capRadius * 0.62}
              fill="none"
              stroke="rgba(255,255,255,0.06)"
              strokeWidth="1"
              strokeDasharray="2 3"
            />
          )}

          {/* Pointer notch */}
          <line
            x1={pointerInner.x}
            y1={pointerInner.y}
            x2={pointerOuter.x}
            y2={pointerOuter.y}
            stroke={accentColor}
            strokeWidth={variant === 'dialer' ? 2.6 : 2.3}
            strokeLinecap="round"
            style={{
              filter: `drop-shadow(0 0 2px ${accentColor})`,
            }}
          />

          {/* Center dimple dot */}
          {variant === 'dialer' && (
            <circle cx={cx} cy={cy} r={3.2} fill="#121216" stroke="rgba(255,255,255,0.09)" strokeWidth="0.8" />
          )}
        </svg>
      </div>

      <div className="mt-1.5 flex flex-col items-center leading-tight">
        <span
          className={`font-semibold tracking-wider text-zinc-300 ${
            variant === 'dialer' ? 'text-[11px]' : 'text-[10px]'
          }`}
        >
          {label}
        </span>
        {sublabel && <span className="text-[9px] text-zinc-500 mt-0.5">{sublabel}</span>}
        <span
          className={`mt-1 px-1.5 py-0.5 rounded bg-[#0c0c10] border border-white/[0.07] font-mono-tabular font-semibold ${
            variant === 'dialer' ? 'text-sm text-zinc-100 px-2.5' : 'text-[10px] text-zinc-200'
          }`}
        >
          {formatValue(value)}
        </span>
      </div>
    </div>
  );
};
