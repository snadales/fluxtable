'use client';

import { useEffect, useState } from 'react';

/**
 * Aviso visible del ambiente («Prueba»). Se consulta al ejecutar, no al compilar,
 * para que producción y prueba usen la misma imagen (snadales/fluxtable#137).
 */
export function EnvBanner() {
  const [etiqueta, setEtiqueta] = useState('');
  useEffect(() => {
    fetch('/api/v1/version', { cache: 'no-store' })
      .then(res => res.json())
      .then(data => setEtiqueta(typeof data.etiqueta === 'string' ? data.etiqueta : ''))
      .catch(() => {});
  }, []);
  if (!etiqueta) return null;
  return (
    <div
      role="status"
      className="pointer-events-none fixed left-1/2 top-[env(safe-area-inset-top)] z-[1000] -translate-x-1/2 rounded-b-md bg-amber-400 px-3 py-0.5 text-xs font-bold uppercase tracking-wide text-black shadow"
    >
      {etiqueta}
    </div>
  );
}
