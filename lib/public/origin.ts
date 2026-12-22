// Ambos orígenes los fija el operador. Nunca construir URLs firmadas desde Host o X-Forwarded-*.
function httpsOrigin(value?: string) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.hostname.endsWith('.') && url.href === url.origin + '/') return url;
  } catch { /* Configuración inválida: no servir adjuntos. */ }
}

export function attachmentOrigin() {
  const app = httpsOrigin(process.env.FLUXTABLE_PUBLIC_ORIGIN);
  const files = httpsOrigin(process.env.FLUXTABLE_PUBLIC_ATTACHMENTS_ORIGIN);
  if (app && files && app.hostname !== files.hostname) return files;
}
