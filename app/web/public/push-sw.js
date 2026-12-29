// Web push, imported by the generated service worker (vite.config.ts, workbox.importScripts).
// The payload is made by app/api/smartbell/notifications/channels/webpush.py.

self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // Unreadable: still show something, or the browser shows a warning of its own.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || 'Smartbell', {
      body: message.body || '',
      // The same message sent twice replaces itself instead of stacking.
      tag: message.tag || undefined,
      icon: '/icon-192.png',
      lang: 'es-MX',
      data: { url: message.url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification.data && event.notification.data.url));
});

/** Only one tab runs the app (src/offline/tabs.ts), so an open one is taken to the link. */
async function open(link) {
  let url = new URL('/', self.location.origin);
  try {
    const asked = new URL(link);
    // This app's own path, whatever address the server knows it by. Never another site.
    url = new URL(asked.pathname + asked.search, self.location.origin);
    if (url.origin !== self.location.origin) url = new URL('/', self.location.origin);
  } catch {
    // No link: the app's first screen.
  }
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const client = windows.find((one) => one.focused) || windows[0];
  if (client) {
    // First, as the tap allows it only for a moment. A window that can't be raised still moves.
    await client.focus().catch(() => undefined);
    try {
      if (await client.navigate(url.href)) return;
    } catch {
      // Not this worker's window, or the browser can't: open one.
    }
  }
  await self.clients.openWindow(url.href);
}
