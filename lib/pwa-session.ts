export function clearDrafts(storage: Storage) {
  for (const key of Object.keys(storage)) {
    if (key.startsWith('view:') && key.endsWith(':draft')) storage.removeItem(key);
  }
}

export async function clearSessionStorage() {
  try { clearDrafts(localStorage); } catch { /* Almacenamiento bloqueado. */ }
  if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
    const worker = navigator.serviceWorker.controller;
    await new Promise<void>(resolve => {
      const channel = new MessageChannel();
      const timeout = setTimeout(finish, 2000);
      function finish() {
        clearTimeout(timeout);
        channel.port1.close();
        resolve();
      }
      channel.port1.onmessage = finish;
      worker.postMessage('clear-shell', [channel.port2]);
    });
  }
  try {
    if ('caches' in window) {
      await Promise.all((await caches.keys()).map(key => caches.delete(key)));
    }
  } catch { /* Almacenamiento bloqueado. */ }
}

export async function logout(destination: string) {
  await clearSessionStorage();
  const response = await fetch('/api/auth/logout', { method: 'POST' });
  if (!response.ok) throw new Error('No se pudo cerrar la sesión. Reintenta.');
  window.location.replace(destination);
}
