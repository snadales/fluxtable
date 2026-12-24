import React, { useState } from 'react';
import { Star } from 'lucide-react';
import { Dialog } from './dialog';

interface RatingProps {
  /** Qué se califica; el valor se anuncia aparte. */
  label: string;
  value: number;
  max?: number;
  onChange?: (val: number) => void;
  readOnly?: boolean;
}

export const Rating: React.FC<RatingProps> = ({
  label,
  value = 0,
  max = 5,
  onChange,
  readOnly = false,
}) => {
  const editable = !readOnly && !!onChange;
  const current = Math.min(max, Math.max(0, Number(value) || 0));
  const text = `${current} de ${max}`;
  // Con puntero táctil, tocar abre un control grande: 14 px por estrella no se pueden apuntar (#101).
  const [picking, setPicking] = useState(false);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    const next = {
      ArrowRight: current + 1,
      ArrowUp: current + 1,
      ArrowLeft: current - 1,
      ArrowDown: current - 1,
      Home: 0,
      End: max,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    const clamped = Math.min(max, Math.max(0, Math.round(next)));
    if (clamped !== current) onChange?.(clamped);
  };

  return (
    <>
    <div
      {...(editable
        ? {
            role: 'slider',
            tabIndex: 0,
            'aria-label': label,
            'aria-valuemin': 0,
            'aria-valuemax': max,
            'aria-valuenow': current,
            'aria-valuetext': text,
            onKeyDown: handleKeyDown,
          }
        : { role: 'img', 'aria-label': `${label}: ${text}` })}
      className="inline-flex items-center gap-1 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      {Array.from({ length: max }, (_, i) => i + 1).map((starIndex) => (
        <span
          key={starIndex}
          aria-hidden="true"
          onClick={
            editable
              ? (e) => {
                  e.stopPropagation();
                  if (window.matchMedia('(pointer: coarse)').matches) return setPicking(true);
                  onChange?.(starIndex === current ? 0 : starIndex);
                }
              : undefined
          }
          className={`${editable ? 'cursor-pointer hover:scale-110' : ''} transition-transform`}
        >
          <Star
            className={`w-3.5 h-3.5 ${
              starIndex <= current ? 'fill-amber-400 text-amber-500' : 'text-gray-300 dark:text-gray-600'
            }`}
          />
        </span>
      ))}
    </div>
    {picking && (
      <span onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <Dialog title={label} onClose={() => setPicking(false)} className="whitespace-normal">
          <div className="flex flex-wrap justify-center gap-2 p-4">
            {Array.from({ length: max + 1 }, (_, n) => (
              <button
                key={n}
                type="button"
                aria-label={`${n} de ${max}`}
                aria-pressed={n === current}
                onClick={() => {
                  setPicking(false);
                  if (n !== current) onChange?.(n);
                }}
                className={`flex h-12 min-w-12 items-center justify-center gap-1 rounded-lg border px-3 text-sm font-semibold ${
                  n === current ? 'border-accent bg-accent-tint text-ink' : 'border-line text-ink-2'
                }`}
              >
                {n}
                <Star className="h-4 w-4 fill-amber-400 text-amber-500" aria-hidden="true" />
              </button>
            ))}
          </div>
        </Dialog>
      </span>
    )}
    </>
  );
};
