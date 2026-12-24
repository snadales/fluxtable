import React from 'react';
import { Star } from 'lucide-react';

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
  );
};
