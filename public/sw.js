// Shows publishing reminders, even when the dashboard is closed.
self.addEventListener('push', e => {
  const m = e.data ? e.data.json() : {};
  e.waitUntil(self.registration.showNotification(m.title || 'FIDEL MEDIA HQ', { body: m.body, tag: m.tag, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: m.url || '/calendar' }, requireInteraction: true }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.openWindow(e.notification.data.url));
});
