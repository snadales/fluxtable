import type { ReactNode } from 'react';

export type ControlProps = {
  id: string;
  'aria-describedby': string;
  'aria-invalid': boolean;
  'aria-required': boolean | undefined;
};

/**
 * Campo de formulario con etiqueta, «Obligatorio», error y ayuda enlazados al control (#94).
 * Con `group` usa fieldset y legend para varias casillas u opciones.
 */
export function FormField({ id, label, required, help, error, group, children }: {
  id: string;
  label: string;
  required?: boolean;
  help?: string;
  error?: string;
  group?: boolean;
  children: (control: ControlProps) => ReactNode;
}) {
  const describedBy = [error && `${id}-error`, required && `${id}-req`, help && `${id}-help`].filter(Boolean).join(' ');
  const control: ControlProps = {
    id,
    'aria-describedby': describedBy,
    'aria-invalid': Boolean(error),
    'aria-required': required || undefined,
  };
  const notes = (
    <>
      {required && <p id={`${id}-req`} className="text-[11px] font-semibold text-ink-2">Obligatorio</p>}
      {error && <p id={`${id}-error`} role="alert" className="text-[11px] text-error">{error}</p>}
      {help && <p id={`${id}-help`} className="text-[11px] text-ink-3">{help}</p>}
    </>
  );

  if (group) {
    return (
      <fieldset aria-describedby={describedBy || undefined} className="space-y-1">
        <legend className="font-semibold text-ink">{label}</legend>
        {children(control)}
        {notes}
      </fieldset>
    );
  }
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block font-semibold text-ink">{label}</label>
      {children(control)}
      {notes}
    </div>
  );
}
