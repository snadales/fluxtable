'use client';

import { useEffect, useRef } from 'react';

/**
 * Pie de la hoja de filtros, orden, grupo y campos en teléfono (#99). Solo se ve cuando la
 * hoja ocupa la pantalla; ajusta su alto al área visible para que el teclado no tape el campo.
 */
export function SheetApply({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const viewport = window.visualViewport;
    const sheet = ref.current?.parentElement;
    if (!viewport || !sheet) return;
    const fit = () => {
      if (getComputedStyle(sheet).position !== 'fixed') {
        sheet.style.top = sheet.style.height = '';
        return;
      }
      sheet.style.top = `${viewport.offsetTop}px`;
      sheet.style.height = `${viewport.height}px`;
      const active = document.activeElement;
      if (active instanceof HTMLElement && sheet.contains(active)) active.scrollIntoView({ block: 'nearest' });
    };
    fit();
    viewport.addEventListener('resize', fit);
    viewport.addEventListener('scroll', fit);
    return () => {
      viewport.removeEventListener('resize', fit);
      viewport.removeEventListener('scroll', fit);
    };
  }, []);

  return (
    <div ref={ref} className="sheet-apply hidden">
      <button type="button" onClick={onClose} className="w-full min-h-11 rounded-lg bg-accent text-sm font-semibold text-white">
        Aplicar
      </button>
    </div>
  );
}
