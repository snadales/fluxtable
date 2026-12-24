import React from 'react';

type IconButtonProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> & {
  /** Nombre accesible: verbo y objeto, con el dato cuando se repite en una lista. */
  label: string;
};

/** Botón que solo muestra un icono; el tipo obliga a nombrarlo. */
export const IconButton: React.FC<IconButtonProps> = ({ label, title = label, type = 'button', ...props }) => (
  <button {...props} type={type} title={title} aria-label={label} className={`icon-button ${props.className ?? ''}`} />
);
