/** Lógica de foco del diálogo común (snadales/fluxtable#90). */

/** Índice que recibe el foco tras Tab o Mayús+Tab, dando la vuelta en los extremos. */
export function nextFocusIndex(current: number, total: number, backwards: boolean): number {
  if (total <= 0) return -1;
  if (current < 0) return backwards ? total - 1 : 0;
  return (current + (backwards ? total - 1 : 1)) % total;
}

/** Último control usado que todavía puede recibir el foco. */
export function pickReturnTarget<T>(history: readonly T[], usable: (item: T) => boolean): T | undefined {
  for (let i = history.length - 1; i >= 0; i--) if (usable(history[i])) return history[i];
  return undefined;
}

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';
const history: HTMLElement[] = [];

function remember(event: Event) {
  const target = event.target instanceof Element ? event.target.closest<HTMLElement>(FOCUSABLE) : null;
  if (!target || history.at(-1) === target) return;
  history.push(target);
  if (history.length > 12) history.shift();
}

// Safari no enfoca los botones al pulsarlos: se anota también el toque o clic.
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', remember, true);
  document.addEventListener('pointerdown', remember, true);
}

export function focusReturnTarget(closing: Element): HTMLElement | undefined {
  const active = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
    ? [document.activeElement] : [];
  return pickReturnTarget([...history, ...active], (el) => {
    const parent = el.closest('dialog');
    return el.isConnected && parent !== closing && (!parent || parent.open) && el.getClientRects().length > 0;
  });
}

export function tabbable(root: Element): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => {
    if (el.tabIndex < 0 || el.matches(':disabled') || !el.getClientRects().length) return false;
    // De un grupo de opciones solo se detiene en la marcada.
    if (el instanceof HTMLInputElement && el.type === 'radio' && !el.checked && el.name) {
      return !root.querySelector(`input[type="radio"][name="${CSS.escape(el.name)}"]:checked`);
    }
    return true;
  });
}
