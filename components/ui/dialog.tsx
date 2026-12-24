'use client';

import React, { useId, useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';
import { twMerge } from 'tailwind-merge';
import { focusReturnTarget, nextFocusIndex, tabbable } from '@/lib/client/dialog-focus';

export interface DialogProps {
  open?: boolean;
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: React.ReactNode;
  variant?: 'centro' | 'lateral';
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  /** Con cambios sin guardar, cerrar pide confirmación. */
  dirty?: boolean;
  className?: string;
  headerClassName?: string;
  children: React.ReactNode;
}

/**
 * Diálogo modal común sobre `<dialog>` + `showModal()`: fondo inerte, foco
 * atrapado, Escape, clic afuera y retorno del foco (snadales/fluxtable#90).
 */
export function Dialog({ open = true, ...props }: DialogProps) {
  return open ? <OpenDialog {...props} /> : null;
}

function OpenDialog({
  onClose, title, description, icon, variant = 'centro', initialFocusRef, dirty,
  className, headerClassName, children,
}: Omit<DialogProps, 'open'>) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  const id = useId();

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (!dialog.open) dialog.showModal();
    (initialFocusRef?.current ?? dialog).focus();
    return () => {
      const back = focusReturnTarget(dialog);
      dialog.close();
      back?.focus();
    };
    // El foco inicial se decide una sola vez, al abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const requestClose = () => {
    if (dirty && !window.confirm('Hay cambios sin guardar. ¿Descartarlos?')) return;
    onClose();
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDialogElement>) => {
    // Los atajos de la página no actúan detrás de un modal.
    event.stopPropagation();
    if (event.key === 'Escape' && !event.defaultPrevented) {
      event.preventDefault();
      requestClose();
    } else if (event.key === 'Tab') {
      const items = tabbable(event.currentTarget);
      event.preventDefault();
      const next = nextFocusIndex(items.indexOf(document.activeElement as HTMLElement), items.length, event.shiftKey);
      items[next]?.focus();
    }
  };

  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      aria-labelledby={`${id}-title`}
      aria-describedby={description ? `${id}-description` : undefined}
      onKeyDown={onKeyDown}
      onCancel={(event) => { event.preventDefault(); requestClose(); }}
      onClose={(event) => { if (event.target === ref.current && !ref.current?.open) onClose(); }}
      onPointerDown={(event) => { pressedOutside.current = event.target === ref.current; }}
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === ref.current && pressedOutside.current) requestClose();
      }}
      className={twMerge(
        'app-dialog m-auto hidden open:flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-left text-slate-900 shadow-2xl outline-none backdrop:bg-black/40',
        'w-[min(32rem,calc(100vw-2rem))] max-h-[90dvh]',
        variant === 'lateral' && 'app-dialog-lateral mr-0 h-[100dvh] max-h-[100dvh] rounded-none',
        className,
      )}
    >
      <header className={twMerge('flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-5 py-3', headerClassName)}>
        <div className="flex min-w-0 items-center gap-2">
          {icon && <span aria-hidden="true" className="shrink-0">{icon}</span>}
          <div className="min-w-0">
            <h2 id={`${id}-title`} className="text-sm font-bold break-words">{title}</h2>
            {description && <p id={`${id}-description`} className="text-[11px] opacity-80">{description}</p>}
          </div>
        </div>
        <button
          type="button"
          aria-label="Cerrar"
          onClick={requestClose}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg opacity-70 hover:opacity-100"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>
      {children}
    </dialog>
  );
}
