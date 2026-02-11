// Service Worker for 고구마톡 Push Notifications
// Optimized for iOS Safari PWA (iOS 16.4+)

self.addEventListener('push', (event) => {
  console.log('[Service Worker] Push received');

  if (!event.data) {
    console.log('[Service Worker] Push event but no data');
    return;
  }

  // Defensive JSON parsing -- if payload is malformed, show a fallback
  let data;
  try {
    data = event.data.json();
  } catch (e) {
    console.warn('[Service Worker] Failed to parse push data:', e);
    data = { title: '고구마톡', body: '새 메시지가 있습니다' };
  }

  const { title, body, icon, conversationId, tag } = data;

  // Use a unique tag per individual message so each notification appears
  // separately. If the server provides a unique tag, use it. Otherwise
  // generate one from timestamp. Using conversationId alone would cause
  // all messages from the same chat to collapse into a single notification.
  const notificationTag = tag || `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const options = {
    body: body || '새 메시지가 있습니다',
    icon: icon || '/icon-192.png',
    badge: '/icon-192.png',
    // iOS does NOT support notification actions (buttons). Including them
    // causes no harm on iOS but they are silently ignored. We remove them
    // to keep the payload clean and avoid confusion in debug logs.
    // vibrate is also not supported on iOS but is harmless to include.
    vibrate: [200, 100, 200],
    data: { conversationId, url: conversationId ? `/#/chat/${conversationId}` : '/' },
    tag: notificationTag,
    renotify: true,  // REQUIRED: re-alert even when replacing a same-tag notification
    requireInteraction: false,
    // iOS ignores image but other platforms may use it
    silent: false,
  };

  event.waitUntil(
    self.registration.showNotification(title || '고구마톡', options)
  );
});

self.addEventListener('notificationclick', (event) => {
  console.log('[Service Worker] Notification clicked');

  event.notification.close();

  const conversationId = event.notification.data?.conversationId;
  const urlToOpen = conversationId
    ? `${self.location.origin}/#/chat/${conversationId}`
    : `${self.location.origin}/`;

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        // Check if there's already a window/tab open for this origin
        for (const client of clientList) {
          if (client.url.includes(self.location.origin) && 'focus' in client) {
            // Navigate to the conversation via postMessage
            client.postMessage({
              type: 'NAVIGATE',
              url: conversationId ? `#/chat/${conversationId}` : '#/'
            });
            return client.focus();
          }
        }

        // No window open, open a new one
        if (clients.openWindow) {
          return clients.openWindow(urlToOpen);
        }
      })
  );
});

// Handle messages from the main thread
self.addEventListener('message', (event) => {
  console.log('[Service Worker] Message received:', event.data);

  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Install: activate immediately (skip waiting)
self.addEventListener('install', (event) => {
  console.log('[Service Worker] Installing');
  self.skipWaiting();
});

// Activate: claim all clients immediately so push works without page reload
self.addEventListener('activate', (event) => {
  console.log('[Service Worker] Activating');
  event.waitUntil(clients.claim());
});
