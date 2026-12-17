'use client';

import { useState } from 'react';
import type { GridViewConfig, SavedGridView } from '@/lib/grid-view-config';

interface Props {
  selected?: SavedGridView;
  config: GridViewConfig;
  saving: boolean;
  save: (name: string, config: GridViewConfig, id?: string) => Promise<boolean>;
  onSaved: () => void;
}

export function SavedGridViewControls({ selected, config, saving, save, onSaved }: Props) {
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);

  return (
    <div className="space-y-1 border-t border-line px-3 py-2">
      {selected && (
        <button type="button" disabled={saving} className="block py-1 text-accent"
          onClick={async () => { if (await save(selected.name, config, selected.id)) onSaved(); }}>
          Actualizar vista seleccionada
        </button>
      )}
      {creating ? (
        <form className="flex gap-1" onSubmit={async (event) => {
          event.preventDefault();
          if (await save(name.trim(), config)) onSaved();
        }}>
          <input
            aria-label="Nombre de la nueva vista"
            placeholder="Nombre de la nueva vista"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={100}
            required
            autoFocus
            className="min-w-0 flex-1 rounded border border-line bg-surface px-2 py-1"
          />
          <button type="submit" disabled={saving || !name.trim()} className="px-1 text-accent">Guardar</button>
        </form>
      ) : (
        <button type="button" className="block py-1 text-accent" onClick={() => setCreating(true)}>
          Guardar como nueva vista
        </button>
      )}
    </div>
  );
}
